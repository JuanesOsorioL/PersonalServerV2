import P from "pino";
import * as QRCode from "qrcode";
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  WASocket,
  AuthenticationState,
  getContentType,
  fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";

import { existsSync, rmSync } from "fs";
import { join } from "path";

import { userMode, flightConvState } from "./state/conversation_state";
import { dockerAction, FLIGHTS_CONTAINER } from "./utils/docker";
import { handleAgentMessage } from "./handlers/agent_handler";
import {
  handleImageMessage,
  handleSupermercadoText,
  handleListSelection,
} from "./handlers/supermercado_handler";
import {
  handleFlightCommand,
  handleFlightConversation,
  startFlightConversation,
  vuelosHelpText,
  scheduleFlightsScraping,
  startFlightNotificationsListener,
} from "./handlers/vuelos_handler";

const BACKEND_BASE_URL  = process.env.SUPERMERCADO_BACKEND_URL || "http://supermercado-backend:8000";
const FLIGHTS_BACKEND_URL = process.env.FLIGHTS_BACKEND_URL  || "http://flights-backend:8003";
const INTERNAL_API_KEY  = process.env.INTERNAL_API_KEY       || "";

// ═══════════════════════════════════════════════════════════════
// WHATSAPP HANDLER CLASS
// ═══════════════════════════════════════════════════════════════

class WhatsAppHandler {
  sock!: WASocket;
  private qrAttempts = 0;
  private readonly maxQrAttempts = 3;
  private saveCreds: () => Promise<void> | null;
  private authState: AuthenticationState | undefined;
  private promoCheckStarted = false;
  private flightsListenerStarted = false;

  constructor() {
    this.saveCreds = async () => {};
    this.onCredsUpdate = this.onCredsUpdate.bind(this);
    this.onMessagesUpsert = this.onMessagesUpsert.bind(this);
    this.onConnectionUpdate = this.onConnectionUpdate.bind(this);
  }

  // ─── Socket initialization ────────────────────────────────────────────────

  async initSocket() {
    console.log("Inicializando socket de WhatsApp...");
    const { state: newState, saveCreds: newSaveCreds } =
      await useMultiFileAuthState("auth_info_baileys");
    this.authState = newState;
    this.saveCreds = newSaveCreds;

    const { version } = await fetchLatestBaileysVersion();

    this.sock = makeWASocket({
      version,
      printQRInTerminal: false,
      auth: this.authState,
      browser: ["Ubuntu", "Chrome", "22.04.4"],
      syncFullHistory: false
    });

    this.sock.ev.on("creds.update", this.onCredsUpdate);
    this.sock.ev.on("messages.upsert", this.onMessagesUpsert);
    this.sock.ev.on("connection.update", this.onConnectionUpdate);
  }

  onCredsUpdate(_: any) {
    this.saveCreds?.();
  }

  // ─── Backend helper (for promo cron) ─────────────────────────────────────

  private async callBackend(endpoint: string, payload: any, method: string = "POST"): Promise<any> {
    const url = `${BACKEND_BASE_URL}${endpoint}`;
    const options: RequestInit = {
      method,
      headers: { "Content-Type": "application/json", "X-API-Key": INTERNAL_API_KEY },
    };
    if (method !== "GET") options.body = JSON.stringify(payload);

    const res = await fetch(url, options);
    const bodyText = await res.text();
    let json: any = null;
    try { json = JSON.parse(bodyText); } catch { json = { raw: bodyText }; }

    if (!res.ok) {
      const detail = json?.detail || json?.raw || bodyText;
      throw new Error(`Backend ${res.status}: ${detail}`);
    }
    return json;
  }

  // ─── Main message handler ─────────────────────────────────────────────────

  async onMessagesUpsert(message_array: any) {
    for (const msg of message_array.messages) {
      if (!msg.message) continue;
      if (msg.key.fromMe) continue;

      const jid = msg.key.remoteJid;
      const messageType = getContentType(msg.message);
      const rawText = (msg.message.conversation || msg.message.extendedTextMessage?.text || "").trim();
      const rawLower = rawText.toLowerCase();
      const messageText = msg.message.imageMessage?.caption || rawText;

      this.sock.readMessages([msg.key]);

      try {
        const mode = userMode.get(jid) || "agent";

        // ── SUPERMERCADO: activación ──────────────────────────────────────
        if (mode === "agent" && rawLower === "supermercado") {
          await this.sock.sendMessage(jid, { text: "🛒 Encendiendo supermercado, espera ~15s..." });
          await dockerAction("start");
          await new Promise(r => setTimeout(r, 15000));
          userMode.set(jid, "supermercado");
          await this.sock.sendMessage(jid, { text: "✅ Supermercado listo. Puedes fotografiar etiquetas o consultar precios.\nEscribe *salir supermercado* para volver al asistente." });
          continue;
        }

        // ── SUPERMERCADO: salida ──────────────────────────────────────────
        if (mode === "supermercado" && rawLower === "salir supermercado") {
          await this.sock.sendMessage(jid, { text: "🤖 Saliendo del supermercado..." });
          userMode.set(jid, "agent");
          await dockerAction("stop");
          await this.sock.sendMessage(jid, { text: "✅ Modo asistente activado. ¿En qué te ayudo?" });
          continue;
        }

        // ── VUELOS: activación ────────────────────────────────────────────
        if (mode === "agent" && rawLower === "vuelos") {
          await this.sock.sendMessage(jid, { text: "✈️ Activando modo vuelos, espera..." });
          await dockerAction("start", FLIGHTS_CONTAINER);
          await new Promise(r => setTimeout(r, 6000));
          userMode.set(jid, "vuelos");

          let searches: any[] = [];
          try {
            const axios = require("axios");
            const r = await axios.get(`${FLIGHTS_BACKEND_URL}/api/flights/search`, {
              params: { user_id: jid },
            });
            searches = r.data as any[];
          } catch {}

          if (searches.length > 0) {
            const lines = [`✈️ *MODO VUELOS ACTIVADO*\n`, `📋 *Búsquedas activas (${searches.length}):*\n`];
            searches.forEach((s: any) => {
              lines.push(`• #${s.id}: ${s.origin} → ${s.destination}`);
              lines.push(`  ${s.departure_date} → ${s.return_date}`);
            });
            lines.push("");
            lines.push(vuelosHelpText());
            await this.sock.sendMessage(jid, { text: lines.join("\n") });
          } else {
            await startFlightConversation(this.sock, jid);
          }
          continue;
        }

        // ── VUELOS: salida ────────────────────────────────────────────────
        if (mode === "vuelos" && rawLower === "salir vuelos") {
          flightConvState.delete(jid);
          userMode.set(jid, "agent");
          await this.sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
          const anyOtherInVuelos = [...userMode.entries()]
            .some(([k, v]) => k !== jid && v === "vuelos");
          if (!anyOtherInVuelos) {
            await dockerAction("stop", FLIGHTS_CONTAINER);
          }
          continue;
        }

        // ── VUELOS: routing ───────────────────────────────────────────────
        if (mode === "vuelos") {
          let rawLowerEff = rawLower;
          if (!flightConvState.has(jid)) {
            const numShortcuts: Record<string, string> = {
              "1": "nueva busqueda",
              "2": "mis_vuelos",
              "0": "salir vuelos",
              "6": "reset_vuelos",
            };
            if (numShortcuts[rawLower]) rawLowerEff = numShortcuts[rawLower];
            if (rawLower === "3") {
              await this.sock.sendMessage(jid, { text: "Escribe *ver_vuelos <id>*\n_(ej: ver_vuelos 1)_" });
              continue;
            }
            if (rawLower === "4") {
              await this.sock.sendMessage(jid, { text: "Escribe *historial_vuelos <id>*\n_(ej: historial_vuelos 1)_" });
              continue;
            }
            if (rawLower === "5") {
              await this.sock.sendMessage(jid, { text: "Escribe *limpiar_vuelo <id>*\n_(ej: limpiar_vuelo 1)_" });
              continue;
            }
          }
          if (rawLowerEff === "salir vuelos") {
            flightConvState.delete(jid);
            userMode.set(jid, "agent");
            await this.sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
            const anyOtherInVuelos = [...userMode.entries()]
              .some(([k, v]) => k !== jid && v === "vuelos");
            if (!anyOtherInVuelos) {
              await dockerAction("stop", FLIGHTS_CONTAINER);
            }
            continue;
          }
          if (await handleFlightConversation(this.sock, jid, rawText, rawLower)) continue;
          if (["nueva busqueda", "nueva búsqueda", "buscar", "nueva"].includes(rawLowerEff)) {
            await startFlightConversation(this.sock, jid);
            continue;
          }
          if (await handleFlightCommand(this.sock, jid, rawText, rawLowerEff, true)) continue;
          await this.sock.sendMessage(jid, { text: vuelosHelpText() });
          continue;
        }

        // ── AGENT ─────────────────────────────────────────────────────────
        if (mode === "agent") {
          if (await handleFlightCommand(this.sock, jid, rawText, rawLower)) continue;
          await handleAgentMessage(this.sock, jid, rawText);
          continue;
        }

        // ── SUPERMERCADO (falls through here) ─────────────────────────────
        if (messageType === "listResponseMessage") {
          const rowId = msg.message.listResponseMessage?.singleSelectReply?.selectedRowId;
          if (rowId) await handleListSelection(this.sock, jid, rowId);
          continue;
        }
        if (messageType === "imageMessage") {
          await handleImageMessage(this.sock, jid, msg, messageText);
          continue;
        }
        if (messageType === "audioMessage") {
          await this.sock.sendMessage(jid, { text: "🎙️ Por ahora solo proceso fotos de etiquetas." });
          continue;
        }
        await handleSupermercadoText(this.sock, jid, messageText);
      } catch (err: any) {
        console.error("Error procesando mensaje:", err?.message || err);
        await this.sock.sendMessage(jid, { text: `❌ Error: ${err?.message || "fallo desconocido"}` });
      }
    }
  }

  // ─── Connection handlers ──────────────────────────────────────────────────

  async onConnectionUpdateQR(qr: string) {
    this.qrAttempts++;
    if (this.qrAttempts > this.maxQrAttempts) {
      console.log("Demasiados intentos de QR. Cerrando...");
      await this.sock.logout();
      process.exit(1);
      return;
    }
    QRCode.toString(qr, { type: "terminal", small: true }, (err: Error | null | undefined, url: string) => {
      if (err) return;
      console.log(url);
      console.log(`Escanea el QR (${this.qrAttempts}/${this.maxQrAttempts})`);
    });
  }

  async onConnectionUpdateClose(lastDisconnect: { error: any } | undefined) {
    const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
    const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
    if (shouldReconnect) {
      await this.initSocket();
    } else {
      this.deleteAuthFolder("auth_info_baileys");
      process.exit(0);
    }
  }

  async onConnectionUpdate(update: { connection?: string; lastDisconnect?: { error: any }; qr?: string }) {
    const { connection, lastDisconnect, qr } = update;
    if (qr) await this.onConnectionUpdateQR(qr);
    if (connection === "open") {
      console.log("✅ Conectado a WhatsApp");
      this.qrAttempts = 0;
      if (!this.promoCheckStarted) {
        this.promoCheckStarted = true;
        this.scheduleDailyPromoCheck();
      }
      if (!this.flightsListenerStarted) {
        this.flightsListenerStarted = true;
        startFlightNotificationsListener(this.sock);
      }
      scheduleFlightsScraping(this.sock);
    }
    if (connection === "close") await this.onConnectionUpdateClose(lastDisconnect);
  }

  // ─── Cron: expired promo check ────────────────────────────────────────────

  private scheduleDailyPromoCheck(): void {
    try {
      const cron = require("node-cron");
      cron.schedule("0 6 * * *", async () => {
        console.log("[CRON] Chequeando promos vencidas...");
        try {
          const data = await this.callBackend("/api/price/expired-promos", null, "GET") as {
            expired: Array<{ id: number; user_id: string; product_raw: string; store: string }>;
          };
          for (const item of data.expired || []) {
            try {
              await this.callBackend("/api/price/confirm", {
                observation_id: item.id,
                user_id: item.user_id,
                confirmed_has_discount: false,
              });
              if (item.user_id) {
                await this.sock.sendMessage(item.user_id, {
                  text: `⚠️ Promo vencida: *${item.product_raw}* en ${item.store.toUpperCase()} — descuento eliminado.`,
                });
              }
            } catch (innerErr: any) {
              console.error(`[CRON] Error procesando obs ${item.id}:`, innerErr?.message);
            }
          }
          if (data.expired?.length) {
            console.log(`[CRON] ${data.expired.length} promo(s) vencidas limpiadas.`);
          }
        } catch (err: any) {
          console.error("[CRON] Error chequeando promos:", err?.message);
        }
      }, { timezone: "America/Bogota" });
      console.log("[CRON] Tarea diaria 6 AM programada.");
    } catch {
      console.warn("[CRON] node-cron no instalado — tarea diaria no programada.");
    }
  }

  // ─── Auth folder cleanup ──────────────────────────────────────────────────

  deleteAuthFolder(folderName: string) {
    const fullPath = join(process.cwd(), folderName);
    if (existsSync(fullPath)) {
      rmSync(fullPath, { recursive: true, force: true });
    }
  }
}

export { WhatsAppHandler };
