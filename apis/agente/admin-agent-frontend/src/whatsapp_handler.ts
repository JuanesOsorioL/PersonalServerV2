import P from "pino";
import * as QRCode from "qrcode";
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  WASocket,
  AuthenticationState,
  downloadMediaMessage,
  getContentType,
  fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";

import { createWriteStream, readFileSync, existsSync, rmSync, unlinkSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import axios from "axios";

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

interface PriceExtractResponse {
  store: string;
  product_raw?: string;
  price?: number;
  unit_price?: number;
  unit_type?: string;
  quantity?: number;
  volume_ml?: number;
  barcode?: string;
  plu?: string;
  is_promo: boolean;
  has_discount: boolean;
  original_price?: number;
  discounted_price?: number;
  ocr_confidence: number;
  needs_confirmation: boolean;
  confirmation_fields: string[];
  saved: boolean;
  observation_id?: number;
  extraction_method: string;
  product_source: string;
  promo_start_date?: string;
  promo_end_date?: string;
  barcode_llm?: string;
  barcode_ocr?: string;
  barcode_conflict?: boolean;
}

interface SessionProduct {
  observation_id: number;
  position: number;
  product_normalized: string;
  product_raw?: string;
  price?: number;
  has_discount: boolean;
  original_price?: number;
  discounted_price?: number;
  days_ago: number;
  promo_end_date?: string;
  barcode?: string;
  volume_ml?: number;
}

type SessionEditField = "nombre" | "precio" | "descuento" | null;

interface ActiveSession {
  session_id: number;
  store: string;
  products: SessionProduct[];
  viewingProduct?: number;
  editingSessionField?: SessionEditField;
  reviewingExpired?: boolean;
}

interface SessionEndResponse {
  success: boolean;
  updated_count: number;
  total_count: number;
  unverified: string[];
  expired_products: SessionProduct[];
}

interface EditableData {
  store: string;
  product_raw: string;
  price?: number;
  has_discount: boolean;
  original_price?: number;
  discounted_price?: number;
  barcode?: string;
  volume_ml?: number;
  promo_end_date?: string;
}

type EditingField = "price" | "discount" | "product" | "barcode" | "store" | "promo_date" | null;

interface PendingConfirmation {
  observation_id?: number;
  fields: string[];
  extracted: PriceExtractResponse;
  timestamp: number;
  currentData: EditableData;
  editingField: EditingField;
  lastPromptMsgKey?: { remoteJid: string; fromMe: boolean; id: string };
  awaitingBarcodeSelection?: boolean;
  barcodeOptions?: [string | null, string | null];
}

interface FlightConversationState {
  step: "origin" | "destination" | "departure" | "return" | "confirm";
  origin?: string;
  originDisplay?: string;
  destination?: string;
  destinationDisplay?: string;
  departure?: string;
  returnDate?: string;
  startedAt: number;
}

function extractableToEditable(r: PriceExtractResponse): EditableData {
  return {
    store: r.store,
    product_raw: r.product_raw ?? "No detectado",
    price: r.price,
    has_discount: r.has_discount,
    original_price: r.original_price,
    discounted_price: r.discounted_price,
    barcode: r.barcode,
    volume_ml: r.volume_ml,
    promo_end_date: r.promo_end_date,
  };
}

function numEmoji(n: number): string {
  const e = ["1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣","🔟"];
  return n >= 1 && n <= 10 ? e[n - 1] : `${n}.`;
}

// ═══════════════════════════════════════════════════════════════
// KNOWN STORES
// ═══════════════════════════════════════════════════════════════

const STORE_ALIASES: Record<string, string> = {
  "la2000": "la2000", "2000": "la2000",
  "exito": "exito", "éxito": "exito", "exito express": "exito",
  "d1": "d1",
  "ara": "ara",
  "jumbo": "jumbo",
  "olimpica": "olimpica", "olímpica": "olimpica",
  "makro": "makro",
  "carulla": "carulla",
  "metro": "metro",
  "surtimax": "surtimax",
  "alkosto": "alkosto",
  "ktronix": "ktronix",
  "pricesmart": "pricesmart",
  "or": "or", "mercados or": "or", "or supermercados": "or",
  "euro": "euro", "supermercados euro": "euro", "euro supermercados": "euro",
};

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

function fileToBase64(path: string): string {
  return readFileSync(path).toString("base64");
}

function detectStore(text: string): string | null {
  const t = text.toLowerCase().trim();
  for (const [alias, canonical] of Object.entries(STORE_ALIASES)) {
    if (t.includes(alias)) return canonical;
  }
  return null;
}

function detectStoreArrival(text: string): string | null {
  const t = text.toLowerCase().trim();
  const arrivalPhrases = [
    /(?:estoy en|llegué al?|llegue al?|vine al?|fui al?|estoy yendo al?)\s+(?:el\s+|la\s+)?([a-z0-9\s]+)/i,
    /(?:en el|en la)\s+([a-z0-9\s]+)\s+(?:ahora|ya)/i,
  ];

  for (const pattern of arrivalPhrases) {
    const match = t.match(pattern);
    if (match) {
      const candidate = match[1].trim().split(/\s+/).slice(0, 2).join(" ");
      const store = detectStore(candidate) || detectStore(match[1].trim());
      if (store) return store;
    }
  }

  const m = t.match(/tienda\s*:\s*([a-z0-9_-]+)/i);
  if (m?.[1]) return STORE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase();

  return null;
}

function extractStore(text: string): string {
  const t = (text || "").trim().toLowerCase();
  const m = t.match(/store\s*:\s*([a-z0-9_-]+)/i);
  if (m?.[1]) return STORE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase();

  const first = t.split(/\s+/)[0];
  if (first && STORE_ALIASES[first]) return STORE_ALIASES[first];

  return "desconocido";
}

function parseIntent(text: string): { intent: string; query: string; store?: string } {
  const t = (text || "").trim().toLowerCase();

  if (/^(listo|fin|terminé|termine|sali|salí|cerrar)$/.test(t)) {
    return { intent: "session_end", query: "" };
  }

  if (/^ver productos?$/i.test(t) || /^(ver\s+)?cat[aá]logo$/i.test(t)) return { intent: "ver_productos", query: "" };

  if (/^(quiero mercar|hacer mercado|mercado|mi lista de compras|recomendar)/.test(t)) {
    return { intent: "shopping_recommend", query: "" };
  }
  if (/^agregar?\s+(.+)/.test(t)) {
    const match = t.match(/^agregar?\s+(.+)/);
    return { intent: "list_add", query: match?.[1] || "" };
  }
  if (/^quitar\s+(.+)/.test(t)) {
    const match = t.match(/^quitar\s+(.+)/);
    return { intent: "list_remove", query: match?.[1] || "" };
  }
  if (/^(mi lista|ver lista|lista)$/.test(t)) {
    return { intent: "list_get", query: "" };
  }
  if (/^limpiar\s+lista$/i.test(t)) {
    return { intent: "list_clear", query: "" };
  }

  if (t.includes("comparar") || t.includes("compare") || t.includes(" vs ")) {
    const query = t.replace(/comparar|compare|\bvs\b|precio|precios|de/gi, "").trim();
    return { intent: "compare", query };
  }

  if (t.includes("más barato") || t.includes("mas barato") || t.includes("barato") || t.includes("mejor precio")) {
    const query = t.replace(/más barato|mas barato|barato|mejor precio|dónde|donde|está|esta/gi, "").trim();
    return { intent: "cheapest", query };
  }

  if (t.includes("buscar") || t.includes("busca") || t.includes("precio de") || t.includes("cuánto cuesta") || t.includes("cuanto cuesta")) {
    const query = t.replace(/buscar|busca|precio de|cuánto cuesta|cuanto cuesta/gi, "").trim();
    return { intent: "search", query };
  }

  if (/^(limpiar todo|borrar bd|borrar todo|reset bd|clear all)$/i.test(t)) return { intent: "admin_clear", query: "" };
  if (/^(ver catalogo|catalogo|catálogo)$/i.test(t)) return { intent: "admin_catalog", query: "" };

  if (/^(ayuda|help|\?|comandos)$/.test(t)) return { intent: "help", query: "" };

  if (/^(stats|estadísticas|estadisticas|resumen)$/.test(t)) return { intent: "stats", query: "" };

  if (/^(si|sí|yes|ok|confirmar)$/.test(t)) return { intent: "confirm_yes", query: "" };
  if (/^(no|cancelar|cancel)$/.test(t)) return { intent: "confirm_no", query: "" };

  const editBoth = t.match(/^precio\s+(\d{3,7})\s+producto\s+(.+)$/i);
  if (editBoth) return { intent: "edit_both", query: `${editBoth[1]}|${editBoth[2].trim()}` };

  const editPrice = t.match(/^precio\s+(\d{3,7})$/i);
  if (editPrice) return { intent: "edit_price", query: editPrice[1] };

  const editProduct = t.match(/^producto\s+(.+)$/i);
  if (editProduct) return { intent: "edit_product", query: editProduct[1].trim() };

  const editBarcode = t.match(/^c[oó]digo\s+(\d{8,14})$/i);
  if (editBarcode) return { intent: "edit_barcode", query: editBarcode[1] };

  const editStore = t.match(/^tienda\s+([a-z0-9\s]+)$/i);
  if (editStore) return { intent: "edit_store", query: editStore[1].trim() };

  const editDiscount = t.match(/^descuento\s+(\d{3,7})$/i);
  if (editDiscount) return { intent: "edit_discount", query: editDiscount[1] };

  if (/^sin descuento$/i.test(t)) return { intent: "edit_no_discount", query: "" };

  const editVolume = t.match(/^(?:volumen|ml|litros?)\s+(\d{2,5})$/i);
  if (editVolume) return { intent: "edit_volume", query: editVolume[1] };

  const priceMatch = t.match(/^\$?\s*(\d{1,3}(?:[.,]\d{3})*|\d{4,7})$/);
  if (priceMatch) {
    return { intent: "confirm_price", query: priceMatch[1].replace(/[^\d]/g, "") };
  }

  return { intent: "unknown", query: t };
}

function formatPrice(price: number | undefined): string {
  if (!price) return "No detectado";
  return `$${price.toLocaleString("es-CO")}`;
}

// ═══════════════════════════════════════════════════════════════
// WHATSAPP HANDLER CLASS
// ═══════════════════════════════════════════════════════════════

class WhatsAppHandler {
  private BACKEND_BASE_URL: string = process.env.SUPERMERCADO_BACKEND_URL || "http://supermercado-backend:8000";
  private AGENT_BACKEND_URL: string = process.env.AGENT_BACKEND_URL || "http://admin-agent-backend:8002";
  private SUPERMERCADO_CONTAINER: string = process.env.SUPERMERCADO_CONTAINER || "supermercado-backend";
  private FLIGHTS_BACKEND_URL: string = process.env.FLIGHTS_BACKEND_URL || "http://flights-backend:8003";
  private REDIS_URL: string = process.env.REDIS_URL || "redis://redis:6379/0";

  sock!: WASocket;
  private qrAttempts = 0;
  private readonly maxQrAttempts = 3;
  private saveCreds: () => Promise<void> | null;
  private authState: AuthenticationState | undefined;

  private pendingConfirmations: Map<string, PendingConfirmation> = new Map();
  private activeSessions: Map<string, ActiveSession> = new Map();
  private shoppingListMode: Map<string, string[]> = new Map();
  private promoCheckStarted = false;
  private flightsListenerStarted = false;
  private userMode = new Map<string, "agent" | "supermercado" | "vuelos">();
  private flightConvState = new Map<string, FlightConversationState>();
  private FLIGHTS_CONTAINER: string = process.env.FLIGHTS_CONTAINER || "flights-backend";
  private flightScrapingStarted = false;
  private readonly FLIGHT_CONV_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutos

  private readonly CITY_TO_IATA: Record<string, string> = {
    // Colombia
    "medellin": "MDE", "medellín": "MDE", "mde": "MDE",
    "bogota": "BOG", "bogotá": "BOG", "bog": "BOG",
    "cartagena": "CTG", "ctg": "CTG",
    "cali": "CLO", "clo": "CLO",
    "barranquilla": "BAQ", "baq": "BAQ",
    "bucaramanga": "BGA", "bga": "BGA",
    "pereira": "PEI", "pei": "PEI",
    "san andres": "ADZ", "san andrés": "ADZ", "adz": "ADZ",
    "cucuta": "CUC", "cúcuta": "CUC", "cuc": "CUC",
    "manizales": "MZL", "mzl": "MZL",
    "armenia": "AXM", "axm": "AXM",
    "pasto": "PSO", "pso": "PSO",
    "neiva": "NVA", "nva": "NVA",
    "santa marta": "SMR", "smr": "SMR",
    "monteria": "MTR", "montería": "MTR", "mtr": "MTR",
    "villavicencio": "VVC", "vvc": "VVC",
    "ibague": "IBE", "ibagué": "IBE", "ibe": "IBE",
    "leticia": "LET", "let": "LET",
    "riohacha": "RCH", "rch": "RCH",
    "valledupar": "VUP", "vup": "VUP",
    // Internacional frecuente
    "miami": "MIA", "mia": "MIA",
    "cancun": "CUN", "cancún": "CUN", "cun": "CUN",
    "madrid": "MAD", "mad": "MAD",
    "lima": "LIM", "lim": "LIM",
    "buenos aires": "EZE", "eze": "EZE",
    "mexico": "MEX", "méxico": "MEX", "ciudad de mexico": "MEX", "ciudad de méxico": "MEX", "mex": "MEX",
    "new york": "JFK", "nueva york": "JFK", "jfk": "JFK",
    "panama": "PTY", "panamá": "PTY", "pty": "PTY",
    "quito": "UIO", "uio": "UIO",
    "guayaquil": "GYE", "gye": "GYE",
    "orlando": "MCO", "mco": "MCO",
    "new york jfk": "JFK", "nueva york jfk": "JFK",
    "new york ewr": "EWR", "ewr": "EWR",
    "fort lauderdale": "FLL", "fll": "FLL",
    "barcelona": "BCN", "bcn": "BCN",
    "paris": "CDG", "cdg": "CDG",
    "amsterdam": "AMS", "ams": "AMS",
    "london": "LHR", "londres": "LHR", "lhr": "LHR",
    "toronto": "YYZ", "yyz": "YYZ",
    "sao paulo": "GRU", "são paulo": "GRU", "gru": "GRU",
    "santiago": "SCL", "scl": "SCL",
    "caracas": "CCS", "ccs": "CCS",
  };

  constructor() {
    this.saveCreds = async () => {};
    this.onCredsUpdate = this.onCredsUpdate.bind(this);
    this.onMessagesUpsert = this.onMessagesUpsert.bind(this);
    this.onConnectionUpdate = this.onConnectionUpdate.bind(this);
  }

  // ═══════════════════════════════════════════════════════════════
  // SOCKET INITIALIZATION
  // ═══════════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════════
  // DOCKER API (encender/apagar supermercado-backend)
  // ═══════════════════════════════════════════════════════════════

  private async dockerAction(action: "start" | "stop", container?: string): Promise<void> {
    const target = container ?? this.SUPERMERCADO_CONTAINER;
    await axios({
      method: "post",
      socketPath: "/var/run/docker.sock",
      url: `http://unix/containers/${target}/${action}`,
      timeout: 10000,
    }).catch(() => {});
  }

  // ═══════════════════════════════════════════════════════════════
  // MEDIA HANDLING
  // ═══════════════════════════════════════════════════════════════

  private downloadAndSaveMedia(stream: any, filepath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const writeStream = createWriteStream(filepath);
      stream.pipe(writeStream);
      writeStream.on("finish", resolve);
      writeStream.on("error", reject);
    });
  }

  // ═══════════════════════════════════════════════════════════════
  // BACKEND API CALLS
  // ═══════════════════════════════════════════════════════════════

  private async safeReply(jid: string, text: string) {
    await this.sock.sendMessage(jid, { text });
  }

  private async callBackend(endpoint: string, payload: any, method: string = "POST"): Promise<any> {
    const url = `${this.BACKEND_BASE_URL}${endpoint}`;
    const options: RequestInit = {
      method,
      headers: { "Content-Type": "application/json" },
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

  // ═══════════════════════════════════════════════════════════════
  // SESSION FLOW
  // ═══════════════════════════════════════════════════════════════

  private async handleStoreArrival(jid: string, store: string) {
    try {
      const result = await this.callBackend("/api/session/start", {
        user_id: jid,
        store,
      });

      const session: ActiveSession = {
        session_id: result.session_id,
        store: result.store,
        products: result.products || [],
      };
      this.activeSessions.set(jid, session);
      await this.sendSessionProductList(jid, session);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error iniciando sesión: ${err?.message || "fallo desconocido"}`);
    }
  }

  private async sendSessionProductList(jid: string, session: ActiveSession): Promise<void> {
    if (session.reviewingExpired) {
      let msg = `⚠️ *${session.store.toUpperCase()} — Descuentos a verificar*\n`;
      msg += `_Estos productos tienen descuento vencido o sin fecha registrada:_\n\n`;
      for (const p of session.products) {
        const name = (p.product_normalized || p.product_raw || "?").toUpperCase();
        const priceStr = p.has_discount && p.discounted_price
          ? `${formatPrice(p.discounted_price)} ⚡`
          : formatPrice(p.price);
        const vencio = p.promo_end_date ? ` _(venció ${p.promo_end_date})_` : ` _(sin fecha)_`;
        msg += `${numEmoji(p.position)} ${name} — ${priceStr}${vencio}\n`;
      }
      msg += `\nSelecciona un número para editar.\n*listo* para terminar sin cambios.`;
      await this.safeReply(jid, msg);
      return;
    }

    let msg = `🛒 *${session.store.toUpperCase()}*\n\n`;
    if (!session.products.length) {
      msg += `Sin productos registrados.\nEnvía fotos para agregar.\n\n*listo* para terminar.`;
    } else {
      for (const p of session.products) {
        const priceStr = p.has_discount && p.discounted_price
          ? `${formatPrice(p.discounted_price)} ⚡`
          : formatPrice(p.price);
        msg += `${numEmoji(p.position)} ${p.product_normalized} — ${priceStr}\n`;
      }
      msg += `\nEscribe un número para ver el detalle.\n*listo* para terminar.`;
    }
    await this.safeReply(jid, msg);
  }

  private async sendProductDetailView(jid: string, session: ActiveSession, product: SessionProduct): Promise<void> {
    let msg = `📦 *${product.product_normalized}*\n`;
    if (product.volume_ml) msg += `🥤 ${product.volume_ml} ML\n`;
    if (product.has_discount && product.discounted_price) {
      msg += `💲 Original: ${formatPrice(product.original_price ?? product.price)}\n`;
      msg += `⚡ Descuento: ${formatPrice(product.discounted_price)}\n`;
    } else if (product.price) {
      msg += `💲 Precio: ${formatPrice(product.price)}\n`;
    }
    if (product.promo_end_date) {
      msg += `🗓 Válido hasta: ${product.promo_end_date}\n`;
    }
    if (product.barcode) msg += `🔢 ${product.barcode}\n`;
    msg += `\n1️⃣ nombre\n2️⃣ precio\n3️⃣ descuento\n4️⃣ sin descuento\n5️⃣ volver`;
    await this.safeReply(jid, msg);
  }

  private async handleProductDetailDigit(jid: string, session: ActiveSession, digit: number): Promise<void> {
    if (digit === 5) {
      session.viewingProduct = undefined;
      session.editingSessionField = undefined;
      await this.sendSessionProductList(jid, session);
      return;
    }
    if (digit === 4) {
      const product = session.products.find(p => p.position === session.viewingProduct);
      if (!product) return;
      try {
        await this.callBackend("/api/price/confirm", {
          observation_id: product.observation_id,
          user_id: jid,
          confirmed_has_discount: false,
        });
        product.has_discount = false;
        product.discounted_price = undefined;
        product.original_price = undefined;

        if (session.reviewingExpired) {
          session.products = session.products.filter(p => p.observation_id !== product.observation_id);
          session.products.forEach((p, i) => { p.position = i + 1; });
          session.viewingProduct = undefined;
          if (session.products.length === 0) {
            this.activeSessions.delete(jid);
            await this.safeReply(jid, "✅ Todos los descuentos verificados. ¡Hasta luego!");
          } else {
            await this.sendSessionProductList(jid, session);
          }
        } else {
          await this.sendProductDetailView(jid, session, product);
        }
      } catch (err: any) {
        await this.safeReply(jid, `❌ Error: ${err?.message}`);
      }
      return;
    }

    const fieldMap: Record<number, SessionEditField> = { 1: "nombre", 2: "precio", 3: "descuento" };
    const field = fieldMap[digit];
    if (!field) return;

    session.editingSessionField = field;
    const prompts: Record<string, string> = {
      nombre: "¿Cuál es el nombre?",
      precio: "¿Cuál es el precio?",
      descuento: "¿Cuál es el precio con descuento?",
    };
    await this.safeReply(jid, prompts[field]);
  }

  private async handleSessionFieldInput(jid: string, text: string, session: ActiveSession): Promise<void> {
    const field = session.editingSessionField!;
    session.editingSessionField = null;

    const product = session.products.find(p => p.position === session.viewingProduct);
    if (!product) {
      session.viewingProduct = undefined;
      await this.sendSessionProductList(jid, session);
      return;
    }

    const t = text.trim();
    const payload: Record<string, any> = { observation_id: product.observation_id, user_id: jid };

    switch (field) {
      case "nombre": {
        if (t.length < 2) {
          await this.safeReply(jid, "❌ Nombre muy corto.");
          session.editingSessionField = field;
          return;
        }
        const name = t.toUpperCase();
        payload.confirmed_product = name;
        product.product_normalized = name;
        product.product_raw = name;
        break;
      }
      case "precio": {
        const price = parseInt(t.replace(/[^\d]/g, ""), 10);
        if (isNaN(price) || price < 100) {
          await this.safeReply(jid, "❌ Precio inválido.");
          session.editingSessionField = field;
          return;
        }
        payload.confirmed_price = price;
        product.price = price;
        break;
      }
      case "descuento": {
        const dp = parseInt(t.replace(/[^\d]/g, ""), 10);
        if (isNaN(dp) || dp < 100) {
          await this.safeReply(jid, "❌ Precio inválido.");
          session.editingSessionField = field;
          return;
        }
        payload.confirmed_has_discount = true;
        payload.confirmed_discounted_price = dp;
        product.has_discount = true;
        product.discounted_price = dp;
        if (!product.original_price && product.price) {
          product.original_price = product.price;
        }
        break;
      }
    }

    try {
      await this.callBackend("/api/price/confirm", payload);
      await this.sendProductDetailView(jid, session, product);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleSessionEnd(jid: string) {
    const session = this.activeSessions.get(jid);
    if (!session) {
      await this.safeReply(jid, "No tienes una sesión activa.");
      return;
    }

    try {
      const result = await this.callBackend("/api/session/end", {
        session_id: session.session_id,
        user_id: jid,
      }) as SessionEndResponse;

      const summary = `✅ *Sesión ${session.store.toUpperCase()} cerrada.*\nActualizaste ${result.updated_count} de ${result.total_count} productos.`;
      await this.safeReply(jid, summary);

      if (result.expired_products && result.expired_products.length > 0) {
        const reviewSession: ActiveSession = {
          session_id: session.session_id,
          store: session.store,
          products: result.expired_products,
          reviewingExpired: true,
        };
        this.activeSessions.set(jid, reviewSession);
        await this.sendSessionProductList(jid, reviewSession);
      } else {
        this.activeSessions.delete(jid);
      }
    } catch (err: any) {
      this.activeSessions.delete(jid);
      await this.safeReply(jid, `✅ Sesión cerrada.`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // BARCODE CONFLICT RESOLUTION
  // ═══════════════════════════════════════════════════════════════

  private async sendBarcodeSelectionMenu(jid: string, pending: PendingConfirmation): Promise<void> {
    const d = pending.currentData;
    const [bLlm, bOcr] = pending.barcodeOptions ?? [];
    let msg = `🔢 *Dos códigos detectados — ¿Cuál es el correcto?*\n\n`;
    msg += `1️⃣  \`${bLlm}\` — IA\n`;
    msg += `2️⃣  \`${bOcr}\` — Escáner\n`;
    msg += `3️⃣  Ingresar manualmente\n\n`;
    msg += `📦 ${d.product_raw}\n`;
    if (d.has_discount && d.discounted_price) {
      msg += `💲 ${formatPrice(d.original_price ?? d.price)} → ⚡ ${formatPrice(d.discounted_price)}`;
    } else {
      msg += `💲 ${formatPrice(d.price)}`;
    }
    await this.safeReply(jid, msg);
  }

  private async handleBarcodeSelection(jid: string, digit: number, pending: PendingConfirmation): Promise<void> {
    const [bLlm, bOcr] = pending.barcodeOptions ?? [];

    pending.awaitingBarcodeSelection = false;
    pending.barcodeOptions = undefined;

    if (digit === 1 || digit === 2) {
      const chosen = digit === 1 ? bLlm : bOcr;
      pending.currentData.barcode = chosen ?? undefined;
      if (chosen) {
        await this.patchConfirmation(jid, pending, { confirmed_barcode: chosen });
      }
      await this.sendEditMenu(jid, pending);
    } else {
      pending.editingField = "barcode";
      const key = await this.safeReplyWithKey(jid, this.buildPromptForField(pending));
      pending.lastPromptMsgKey = key;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // IMAGE MESSAGE
  // ═══════════════════════════════════════════════════════════════

  private async handleImageMessage(jid: string, msg: any, caption: string) {
    const mime_type = msg.message.imageMessage.mimetype || "image/jpeg";
    const ext = mime_type.split("/")[1] || "jpg";
    const filename = join(tmpdir(), `img-${Date.now()}.${ext}`);

    try {
      const stream = await downloadMediaMessage(
        msg, "stream", {},
        { logger: P({ level: "silent" }), reuploadRequest: this.sock.updateMediaMessage }
      );
      await this.downloadAndSaveMedia(stream, filename);

      const captionStore = extractStore(caption);
      const store = captionStore !== "desconocido" ? captionStore : undefined;

      const payload = {
        user_id: jid,
        store,
        message: caption || null,
        mime_type,
        file_base64: fileToBase64(filename),
      };

      const result: PriceExtractResponse = await this.callBackend("/api/price/extract", payload);

      if (result.product_raw || result.price || result.barcode) {
        const pending: PendingConfirmation = {
          observation_id: result.observation_id,
          fields: result.confirmation_fields,
          extracted: result,
          timestamp: Date.now(),
          currentData: extractableToEditable(result),
          editingField: null,
        };
        if (result.barcode_conflict && result.barcode_llm && result.barcode_ocr) {
          pending.awaitingBarcodeSelection = true;
          pending.barcodeOptions = [result.barcode_llm, result.barcode_ocr];
        }
        this.pendingConfirmations.set(jid, pending);
        if (pending.awaitingBarcodeSelection) {
          await this.sendBarcodeSelectionMenu(jid, pending);
        } else {
          await this.sendEditMenu(jid, pending);
        }
      } else {
        await this.safeReply(jid, this.buildEditableResultMessage(result));
      }
    } finally {
      if (filename && existsSync(filename)) {
        try { unlinkSync(filename); } catch {}
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // TEXT MESSAGE
  // ═══════════════════════════════════════════════════════════════

  private async handleTextMessage(jid: string, text: string) {
    const pendingEdit = this.pendingConfirmations.get(jid);
    if (pendingEdit) {
      if (pendingEdit.awaitingBarcodeSelection) {
        const dm = text.trim().match(/^([123])$/);
        if (dm) {
          await this.handleBarcodeSelection(jid, parseInt(dm[1], 10), pendingEdit);
        } else {
          await this.safeReply(jid, "Escribe *1*, *2* o *3* para elegir el código.");
        }
        return;
      }
      if (pendingEdit.editingField !== null) {
        await this.handleEditStep(jid, text);
        return;
      }
      const digitMatch = text.trim().match(/^([1-9])$/);
      if (digitMatch) {
        await this.handleTextMenuDigit(jid, parseInt(digitMatch[1], 10), pendingEdit);
        return;
      }
    }

    if (this.shoppingListMode.has(jid) && !this.activeSessions.has(jid)) {
      const listItems = this.shoppingListMode.get(jid)!;
      const dList = text.trim().match(/^(\d{1,2})$/);
      if (dList) {
        const num = parseInt(dList[1], 10);
        const clearNum = listItems.length + 1;
        if (num === clearNum) {
          this.shoppingListMode.delete(jid);
          await this.handleListClear(jid);
          return;
        }
        if (num >= 1 && num <= listItems.length) {
          const removed = listItems[num - 1];
          try {
            await this.callBackend("/api/shopping/list/remove", { user_id: jid, product: removed });
          } catch (_) {}
          listItems.splice(num - 1, 1);
          if (listItems.length === 0) {
            this.shoppingListMode.delete(jid);
            await this.safeReply(jid, "✅ Lista vacía.");
          } else {
            this.shoppingListMode.delete(jid);
            await this.handleListGet(jid);
          }
          return;
        }
      }
      this.shoppingListMode.delete(jid);
    }

    const session = this.activeSessions.get(jid);
    if (session) {
      if (session.editingSessionField) {
        await this.handleSessionFieldInput(jid, text, session);
        return;
      }
      if (session.reviewingExpired && /^(listo|fin|terminé|termine|sali|salí|cerrar)$/i.test(text.trim())) {
        this.activeSessions.delete(jid);
        await this.safeReply(jid, "👍 Revisión finalizada.");
        return;
      }
      if (session.viewingProduct !== undefined) {
        const d = text.trim().match(/^([1-5])$/);
        if (d) {
          await this.handleProductDetailDigit(jid, session, parseInt(d[1], 10));
          return;
        }
      } else {
        const d = text.trim().match(/^(\d{1,2})$/);
        if (d) {
          const num = parseInt(d[1], 10);
          const product = session.products.find(p => p.position === num);
          if (product) {
            session.viewingProduct = num;
            await this.sendProductDetailView(jid, session, product);
            return;
          }
        }
      }
    }

    const arrivalStore = detectStoreArrival(text);
    if (arrivalStore) {
      await this.handleStoreArrival(jid, arrivalStore);
      return;
    }

    const { intent, query } = parseIntent(text);

    switch (intent) {
      case "session_end":
        await this.handleSessionEnd(jid);
        break;
      case "ver_productos":
        await this.handleVerProductos(jid);
        break;
      case "shopping_recommend":
        await this.handleShoppingRecommend(jid);
        break;
      case "list_add":
        await this.handleListAdd(jid, query);
        break;
      case "list_remove":
        await this.handleListRemove(jid, query);
        break;
      case "list_get":
        await this.handleListGet(jid);
        break;
      case "list_clear":
        await this.handleListClear(jid);
        break;
      case "help":
        await this.safeReply(jid, this.getHelpMessage());
        break;
      case "search":
        await this.handleSearch(jid, query);
        break;
      case "compare":
        await this.handleCompare(jid, query);
        break;
      case "cheapest":
        await this.handleCheapest(jid, query);
        break;
      case "confirm_yes":
        await this.handleConfirmYes(jid);
        break;
      case "confirm_no":
        await this.handleConfirmNo(jid);
        break;
      case "confirm_price":
        await this.handleConfirmPrice(jid, query);
        break;
      case "edit_price":
        await this.handleEditPrice(jid, query);
        break;
      case "edit_product":
        await this.handleEditProduct(jid, query);
        break;
      case "edit_both":
        await this.handleEditBoth(jid, query);
        break;
      case "edit_barcode":
        await this.handleEditField(jid, { confirmed_barcode: query });
        await this.safeReply(jid, `✅ Código corregido a \`${query}\` y guardado en catálogo.`);
        break;
      case "edit_store":
        await this.handleEditField(jid, { confirmed_store: query.toLowerCase() });
        await this.safeReply(jid, `✅ Tienda corregida a *${query.toUpperCase()}*.`);
        break;
      case "edit_discount":
        await this.handleEditField(jid, {
          confirmed_has_discount: true,
          confirmed_discounted_price: parseInt(query, 10),
        });
        await this.safeReply(jid, `✅ Descuento registrado: precio con descuento ${formatPrice(parseInt(query, 10))}.`);
        break;
      case "edit_no_discount":
        await this.handleEditField(jid, { confirmed_has_discount: false });
        await this.safeReply(jid, `✅ Marcado sin descuento.`);
        break;
      case "edit_volume":
        await this.handleEditField(jid, { confirmed_volume_ml: parseInt(query, 10) });
        await this.safeReply(jid, `✅ Volumen corregido a ${query} ML.`);
        break;
      case "stats":
        await this.handleStats(jid);
        break;
      case "admin_clear":
        await this.handleAdminClear(jid);
        break;
      case "admin_catalog":
        await this.handleAdminCatalog(jid);
        break;
      default:
        if (this.pendingConfirmations.has(jid)) {
          await this.handleConfirmText(jid, text);
        } else if (session) {
          await this.safeReply(jid,
            `Sesión activa en *${session.store.toUpperCase()}*.\n` +
            `Escribe un número para ver un producto o *listo* para terminar.`
          );
        } else {
          await this.safeReply(jid, this.getHelpMessage());
        }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SHOPPING LIST HANDLERS
  // ═══════════════════════════════════════════════════════════════

  private async handleShoppingRecommend(jid: string) {
    try {
      const url = `/api/shopping/recommend?user_id=${encodeURIComponent(jid)}`;
      const result = await this.callBackend(url, null, "GET");

      if (!result.items || result.items.length === 0) {
        await this.safeReply(jid,
          `❌ Tu lista de compras está vacía o no hay precios en la BD.\n` +
          `Agrega productos con: *agregar leche, arroz, aceite*`
        );
        return;
      }

      let msg = `🛒 *Lista de compras optimizada:*\n`;
      const grouped: Record<string, any[]> = result.grouped_by_store || {};
      for (const [store, items] of Object.entries(grouped)) {
        msg += `\n🏪 *${store.toUpperCase()}*\n`;
        for (const item of items as any[]) {
          if (item.has_discount && item.discounted_price) {
            msg += `  • ${item.product}: ${formatPrice(item.discounted_price)} ⚡ (antes ${formatPrice(item.price)})\n`;
          } else {
            msg += `  • ${item.product}: ${formatPrice(item.effective_price)}\n`;
          }
          if (item.discount_unverified) {
            msg += `    ⚠️ Verifica si el descuento sigue vigente\n`;
          }
        }
      }

      if (result.not_found && result.not_found.length > 0) {
        msg += `\n❓ *Sin precio en BD:*\n`;
        for (const p of result.not_found) msg += `  • ${p}\n`;
      }

      if (result.total_estimated > 0) {
        msg += `\n💰 *Total estimado: ${formatPrice(result.total_estimated)}*`;
      }

      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleListAdd(jid: string, query: string) {
    if (!query) {
      await this.safeReply(jid, "¿Qué productos quieres agregar?\nEjemplo: *agregar leche, arroz, aceite*");
      return;
    }

    const products = query.split(/[,;]+/).map(p => p.trim()).filter(Boolean);

    try {
      await this.callBackend("/api/shopping/list/add", { user_id: jid, products });
      await this.safeReply(jid, `✅ Agregué ${products.length} producto(s) a tu lista:\n${products.map(p => `• ${p}`).join("\n")}`);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleListRemove(jid: string, query: string) {
    if (!query) {
      await this.safeReply(jid, "¿Qué producto quieres quitar? Ejemplo: *quitar leche*");
      return;
    }

    try {
      await this.callBackend("/api/shopping/list/remove", { user_id: jid, product: query });
      await this.safeReply(jid, `✅ Eliminé *${query}* de tu lista.`);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleListGet(jid: string) {
    try {
      const url = `/api/shopping/list?user_id=${encodeURIComponent(jid)}`;
      const result = await this.callBackend(url, null, "GET");

      if (!result.products || result.products.length === 0) {
        await this.safeReply(jid,
          `Tu lista de compras está vacía.\n` +
          `Agrega con: *agregar leche, arroz, aceite*`
        );
        return;
      }

      const items = result.products as string[];
      this.shoppingListMode.set(jid, [...items]);

      const clearNum = items.length + 1;
      let msg = `📋 *Tu lista de compras — ${result.count} item${result.count !== 1 ? "s" : ""}*\n\n`;
      items.forEach((p: string, i: number) => {
        msg += `${numEmoji(i + 1)} ${p.toUpperCase()}\n`;
      });
      msg += `${numEmoji(clearNum)} 🗑️ Limpiar toda la lista\n`;
      msg += `\nEscribe un número para eliminar.\n`;
      msg += `*quiero mercar* para ver precios.`;
      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleListClear(jid: string) {
    try {
      await this.callBackend("/api/shopping/list/clear", { user_id: jid });
      this.shoppingListMode.delete(jid);
      await this.safeReply(jid, "✅ Lista de compras limpiada.");
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleVerProductos(jid: string): Promise<void> {
    const session = this.activeSessions.get(jid);
    try {
      const result = await this.callBackend(
        `/api/price/all-products?user_id=${encodeURIComponent(jid)}`,
        null, "GET"
      );
      let grouped: Record<string, any[]> = (result?.stores as Record<string, any[]>) ?? {};

      if (session && Object.keys(grouped).length > 1) {
        const storeData = grouped[session.store];
        if (storeData) grouped = { [session.store]: storeData };
      }

      if (!Object.keys(grouped).length) {
        await this.safeReply(jid, "No tienes productos registrados aún.\nEnvía fotos de etiquetas para empezar.");
        return;
      }

      let totalCount = 0;
      for (const prods of Object.values(grouped)) totalCount += prods.length;
      let msg = `📦 *Catálogo — ${totalCount} producto${totalCount !== 1 ? "s" : ""}*\n`;

      for (const [store, products] of Object.entries(grouped)) {
        msg += `\n🏪 *${store.toUpperCase()}*\n`;
        msg += `──────────────────\n`;
        products.forEach((p: any, idx: number) => {
          const name = (p.product_normalized ?? p.product_raw ?? "?").toUpperCase();
          msg += `\n${numEmoji(idx + 1)} *${name}*\n`;
          if (p.barcode) msg += `   🔢 ${p.barcode}\n`;
          if (p.has_discount && p.discounted_price) {
            const regular = p.original_price && p.original_price !== p.discounted_price ? p.original_price : null;
            if (regular) {
              msg += `   💲 ${formatPrice(regular)} → ⚡ ${formatPrice(p.discounted_price)}\n`;
            } else {
              msg += `   💲 ${formatPrice(p.discounted_price)} ⚡\n`;
            }
            if (p.promo_end_date) msg += `   🗓 válido hasta: ${p.promo_end_date}\n`;
          } else {
            msg += `   💲 ${formatPrice(p.price)}\n`;
          }
        });
      }

      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SEARCH / COMPARE HANDLERS
  // ═══════════════════════════════════════════════════════════════

  private async handleSearch(jid: string, query: string) {
    if (!query) {
      await this.safeReply(jid, "🔍 ¿Qué producto quieres buscar?\nEjemplo: *buscar leche alquería*");
      return;
    }
    try {
      const result = await this.callBackend("/api/price/search", { user_id: jid, query, limit: 5 });

      if (!result.results?.length) {
        await this.safeReply(jid, `❌ No encontré "${query}" en la base de datos.`);
        return;
      }

      let msg = `🔍 *Resultados para "${query}":*\n\n`;
      for (const r of result.results) {
        msg += `📦 ${r.product_name}\n`;
        if (r.has_discount && r.discounted_price) {
          msg += `   🏪 ${r.store}: ${formatPrice(r.discounted_price)} ⚡ (antes ${formatPrice(r.price)})\n\n`;
        } else {
          msg += `   🏪 ${r.store}: ${formatPrice(r.price)}\n\n`;
        }
      }
      if (result.cheapest_store) {
        msg += `💰 *Más barato:* ${result.cheapest_store} (${formatPrice(result.cheapest_price)})`;
      }
      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error buscando: ${err?.message}`);
    }
  }

  private async handleCompare(jid: string, query: string) {
    if (!query) {
      await this.safeReply(jid, "📊 Ejemplo: *comparar leche alquería*");
      return;
    }
    try {
      const result = await this.callBackend("/api/price/compare", { user_id: jid, product_name: query });

      if (!result.stores?.length) {
        await this.safeReply(jid, `❌ No encontré "${query}" en múltiples tiendas.`);
        return;
      }

      let msg = `📊 *Comparación: ${result.product_name}*\n\n`;
      for (const s of result.stores) {
        const isCheapest = s.store === result.cheapest?.store;
        const emoji = isCheapest ? "✅" : "🏪";
        if (s.has_discount && s.discounted_price) {
          msg += `${emoji} ${s.store}: ${formatPrice(s.discounted_price)} ⚡ (antes ${formatPrice(s.price)})\n`;
        } else {
          msg += `${emoji} ${s.store}: ${formatPrice(s.price)}\n`;
        }
      }
      if (result.savings && result.savings > 0) {
        msg += `\n💰 *Ahorras ${formatPrice(result.savings)}* comprando en ${result.cheapest?.store}`;
      }
      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error comparando: ${err?.message}`);
    }
  }

  private async handleCheapest(jid: string, query: string) {
    if (!query) {
      await this.safeReply(jid, "💰 Ejemplo: *más barato leche*");
      return;
    }
    try {
      const url = `/api/price/cheapest?product=${encodeURIComponent(query)}`;
      const result = await this.callBackend(url, null, "GET");

      if (!result.found) {
        await this.safeReply(jid, `❌ No encontré "${query}" en la base de datos.`);
        return;
      }

      let msg = `💰 *Mejor precio:*\n\n📦 ${result.product}\n🏪 ${result.store}\n`;
      if (result.has_discount && result.discounted_price) {
        msg += `💲 ${formatPrice(result.discounted_price)} ⚡ (antes ${formatPrice(result.price)})`;
      } else {
        msg += `💲 ${formatPrice(result.price)}`;
      }
      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // CONFIRMATION HANDLERS
  // ═══════════════════════════════════════════════════════════════

  private async handleEditField(jid: string, fields: Record<string, any>) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
    try {
      await this.callBackend("/api/price/confirm", {
        observation_id: pending.observation_id,
        user_id: jid,
        confirmed_barcode: pending.extracted.barcode,
        ...fields,
      });
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleEditPrice(jid: string, priceStr: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
    const price = parseInt(priceStr, 10);
    if (isNaN(price) || price < 100) {
      await this.safeReply(jid, "❌ Precio inválido. Ejemplo: *precio 43100*"); return;
    }
    await this.handleEditField(jid, { confirmed_price: price });
    await this.safeReply(jid, `✅ Precio → ${formatPrice(price)}. Sigue corrigiendo o di *si* para guardar.`);
  }

  private async handleEditProduct(jid: string, productName: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
    if (!productName || productName.length < 2) {
      await this.safeReply(jid, "❌ Nombre muy corto. Ejemplo: *producto Alquería Sixpack 1800ml*"); return;
    }
    const name = productName.toUpperCase();
    await this.handleEditField(jid, { confirmed_product: name });
    await this.safeReply(jid, `✅ Producto → "${name}" 📚. Sigue corrigiendo o di *si*.`);
  }

  private async handleEditBoth(jid: string, query: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
    const [priceStr, productName] = query.split("|");
    const price = parseInt(priceStr, 10);
    if (isNaN(price) || price < 100 || !productName) {
      await this.safeReply(jid, "❌ Formato: *precio 43100 producto Alquería Sixpack*"); return;
    }
    const name = productName.toUpperCase();
    await this.handleEditField(jid, { confirmed_price: price, confirmed_product: name });
    await this.safeReply(jid, `✅ Precio → ${formatPrice(price)} | Producto → "${name}" 📚. Di *si* para guardar.`);
  }

  private async handleConfirmYes(jid: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente por confirmar."); return; }
    try {
      await this.callBackend("/api/price/confirm", {
        observation_id: pending.observation_id,
        user_id: jid,
        confirmed_barcode: pending.extracted.barcode,
      });
      this.pendingConfirmations.delete(jid);
      const barcode = pending.extracted.barcode;
      await this.safeReply(jid,
        `✅ *Guardado.*` +
        (barcode ? `\n📚 Código ${barcode} en catálogo para próximas fotos.` : "")
      );
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error confirmando: ${err?.message}`);
    }
  }

  private async handleConfirmNo(jid: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente."); return; }
    this.pendingConfirmations.delete(jid);
    await this.safeReply(jid, "❌ Cancelado. Puedes enviar otra foto.");
  }

  private async handleConfirmPrice(jid: string, priceStr: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) { await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
    const price = parseInt(priceStr, 10);
    if (isNaN(price) || price < 100) {
      await this.safeReply(jid, "❌ Precio inválido. Escribe el precio sin puntos.\nEjemplo: *35350*");
      return;
    }
    try {
      await this.callBackend("/api/price/confirm", { observation_id: pending.observation_id, user_id: jid, confirmed_price: price });
      this.pendingConfirmations.delete(jid);
      await this.safeReply(jid, `✅ Precio corregido a ${formatPrice(price)} y guardado.`);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleConfirmText(jid: string, text: string) {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending || !pending.fields.includes("product") || text.length <= 3) return;
    const name = text.toUpperCase();
    try {
      await this.callBackend("/api/price/confirm", { observation_id: pending.observation_id, user_id: jid, confirmed_product: name });
      this.pendingConfirmations.delete(jid);
      await this.safeReply(jid, `✅ Producto actualizado a "${name}" y guardado.`);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleStats(jid: string) {
    await this.safeReply(jid, "📊 *Estadísticas*\n\nFunción próximamente.");
  }

  private async handleAdminClear(jid: string) {
    try {
      await this.callBackend("/api/admin/clear", {}, "DELETE");
      this.pendingConfirmations.clear();
      this.activeSessions.clear();
      await this.safeReply(jid, "🗑️ *Todos los registros eliminados.*\nLa BD está limpia para volver a probar.");
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  private async handleAdminCatalog(jid: string) {
    try {
      const result = await this.callBackend("/api/admin/catalog", null, "GET");
      if (!result.count) {
        await this.safeReply(jid, "📚 El catálogo está vacío.\nGuarda productos enviando fotos y confirmando con *si*.");
        return;
      }

      const limit = 20;
      const entries = result.catalog.slice(0, limit);
      let msg = `📚 *Catálogo — ${result.count} producto${result.count !== 1 ? "s" : ""}*\n`;
      msg += `─────────────────────\n`;

      entries.forEach((e: any, i: number) => {
        const store = (e.store || "todas").toUpperCase();
        const vol = e.volume_ml ? ` · ${e.volume_ml} ML` : "";
        let priceLine = "💲 Sin precio aún";
        if (e.price) {
          if (e.has_discount && e.discounted_price) {
            priceLine = `💲 $${e.price.toLocaleString("es-CO")} → ⚡ $${e.discounted_price.toLocaleString("es-CO")}`;
          } else {
            priceLine = `💲 $${e.price.toLocaleString("es-CO")}`;
          }
        }
        const lastSeen = e.last_seen ? `· visto ${e.last_seen.slice(0, 10)}` : "";
        msg += `\n*${i + 1}. ${e.product_name}${vol}*\n`;
        msg += `   🏪 ${store} · 🔢 ${e.barcode}\n`;
        msg += `   ${priceLine} ${lastSeen}\n`;
      });

      if (result.count > limit) {
        msg += `\n─────────────────────\n`;
        msg += `_...y ${result.count - limit} más. Máx ${limit} mostrados._`;
      }

      await this.safeReply(jid, msg);
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error: ${err?.message}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // INTERACTIVE MENU
  // ═══════════════════════════════════════════════════════════════

  private async sendEditMenu(jid: string, pending: PendingConfirmation): Promise<void> {
    const d = pending.currentData;
    const fromCatalog = pending.extracted.product_source === "catalog";
    const needsPrice = !d.price || pending.fields.includes("price");

    let msg = `🛒 *${d.store.toUpperCase()} · ${d.product_raw}${fromCatalog ? " 📚" : ""}*\n`;
    if (d.has_discount && d.discounted_price) {
      msg += `💲 ${formatPrice(d.original_price ?? d.price)} → ⚡ ${formatPrice(d.discounted_price)}\n`;
      if (d.promo_end_date) msg += `🗓 Válido hasta: ${d.promo_end_date}\n`;
    } else {
      msg += `💲 ${needsPrice ? "⚠️ Sin precio" : formatPrice(d.price)}\n`;
    }
    if (d.barcode) msg += `🔢 ${d.barcode}\n`;

    msg += `\n*¿Qué corrijo?*\n`;
    msg += `1️⃣  ✅ Guardar así\n`;
    msg += `2️⃣  💲 Precio\n`;
    if (d.has_discount) {
      msg += `3️⃣  ⚡ Descuento\n`;
      msg += `4️⃣  🚫 Sin descuento\n`;
      msg += `5️⃣  🗓 Fecha promo\n`;
      msg += `6️⃣  📦 Nombre\n`;
      msg += `7️⃣  🔢 Código\n`;
      msg += `8️⃣  ❌ Descartar\n`;
    } else {
      msg += `3️⃣  ⚡ Agregar descuento\n`;
      msg += `4️⃣  📦 Nombre\n`;
      msg += `5️⃣  🔢 Código\n`;
      msg += `6️⃣  ❌ Descartar\n`;
    }
    await this.safeReply(jid, msg);
  }

  private async handleTextMenuDigit(jid: string, digit: number, pending: PendingConfirmation): Promise<void> {
    const withDiscount = pending.currentData.has_discount;
    const actionMap: Record<number, string> = withDiscount
      ? { 1: "save", 2: "price", 3: "discount", 4: "no_discount", 5: "promo_date", 6: "product", 7: "barcode", 8: "discard" }
      : { 1: "save", 2: "price", 3: "discount", 4: "product", 5: "barcode", 6: "discard" };

    const action = actionMap[digit];
    if (!action) return;

    if (action === "save") {
      await this.handleConfirmYesFromMenu(jid, pending);
    } else if (action === "discard") {
      this.pendingConfirmations.delete(jid);
      await this.safeReply(jid, "❌ Cancelado. Puedes enviar otra foto.");
    } else if (action === "no_discount") {
      pending.currentData.has_discount = false;
      pending.currentData.discounted_price = undefined;
      pending.currentData.original_price = undefined;
      await this.sendEditMenu(jid, pending);
    } else {
      const field = action as EditingField;
      pending.editingField = field;
      const key = await this.safeReplyWithKey(jid, this.buildPromptForField(pending));
      pending.lastPromptMsgKey = key;
    }
  }

  private buildPromptForField(pending: PendingConfirmation): string {
    const d = pending.currentData;
    switch (pending.editingField) {
      case "price":
        return `💲 *¿Cuál es el precio?*\nActual: ${formatPrice(d.price)}\nEscribe solo el número, ej: *43100*`;
      case "discount":
        return `⚡ *¿Cuál es el precio final con descuento?*\nActual: ${formatPrice(d.discounted_price)}\nEscribe solo el número, ej: *38000*`;
      case "product":
        return `📦 *¿Cómo se llama el producto?*\nActual: *${d.product_raw}*\nEscribe el nombre completo`;
      case "barcode":
        return `🔢 *¿Cuál es el código de barras?*\nActual: ${d.barcode ?? "no detectado"}\nEscribe los 8-14 dígitos`;
      case "store":
        return `🏪 *¿En qué tienda estás?*\nActual: *${d.store.toUpperCase()}*\nEscribe el nombre, ej: *exito*`;
      case "promo_date":
        return `🗓 *¿Fecha de fin de promo?*\nActual: ${d.promo_end_date ?? "no registrada"}\nFormato DD/MM/YYYY, ej: *30/05/2026*`;
      default:
        return "¿Cuál es el valor?";
    }
  }

  private async safeReplyWithKey(
    jid: string,
    text: string
  ): Promise<{ remoteJid: string; fromMe: boolean; id: string }> {
    const sent = await this.sock.sendMessage(jid, { text });
    return { remoteJid: jid, fromMe: true, id: sent!.key.id! };
  }

  private async patchConfirmation(
    jid: string,
    pending: PendingConfirmation,
    fields: Record<string, any>
  ): Promise<void> {
    try {
      await this.callBackend("/api/price/confirm", {
        observation_id: pending.observation_id,
        user_id: jid,
        confirmed_barcode: pending.currentData.barcode ?? pending.extracted.barcode,
        ...fields,
      });
    } catch (err: any) {
      console.error("[patchConfirmation]", err?.message);
    }
  }

  private async handleListSelection(jid: string, rowId: string): Promise<void> {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending) {
      await this.safeReply(jid, "No hay nada pendiente. Envía una foto de etiqueta.");
      return;
    }

    switch (rowId) {
      case "save":
        await this.handleConfirmYesFromMenu(jid, pending);
        break;
      case "discard":
        this.pendingConfirmations.delete(jid);
        await this.safeReply(jid, "❌ Cancelado. Puedes enviar otra foto.");
        break;
      case "no_discount":
        pending.currentData.has_discount = false;
        pending.currentData.discounted_price = undefined;
        pending.currentData.original_price = undefined;
        await this.sendEditMenu(jid, pending);
        break;
      case "edit_price":
      case "edit_discount":
      case "edit_product":
      case "edit_barcode":
      case "edit_store": {
        const fieldMap: Record<string, EditingField> = {
          edit_price: "price",
          edit_discount: "discount",
          edit_product: "product",
          edit_barcode: "barcode",
          edit_store: "store",
        };
        pending.editingField = fieldMap[rowId];
        const key = await this.safeReplyWithKey(jid, this.buildPromptForField(pending));
        pending.lastPromptMsgKey = key;
        break;
      }
      default:
        await this.safeReply(jid, "Opción no reconocida.");
    }
  }

  private async handleEditStep(jid: string, text: string): Promise<void> {
    const pending = this.pendingConfirmations.get(jid);
    if (!pending || pending.editingField === null) return;

    const field = pending.editingField;
    pending.editingField = null;
    pending.lastPromptMsgKey = undefined;

    const t = text.trim();

    const reEnter = async () => {
      pending.editingField = field;
      const key = await this.safeReplyWithKey(jid, this.buildPromptForField(pending));
      pending.lastPromptMsgKey = key;
    };

    switch (field) {
      case "price": {
        const price = parseInt(t.replace(/[^\d]/g, ""), 10);
        if (isNaN(price) || price < 100) {
          await this.safeReply(jid, "❌ Precio inválido. Escribe solo números, ej: *43100*");
          await reEnter(); return;
        }
        pending.currentData.price = price;
        break;
      }
      case "discount": {
        const dp = parseInt(t.replace(/[^\d]/g, ""), 10);
        if (isNaN(dp) || dp < 100) {
          await this.safeReply(jid, "❌ Precio inválido. Escribe solo números, ej: *38000*");
          await reEnter(); return;
        }
        pending.currentData.has_discount = true;
        pending.currentData.original_price = pending.currentData.price;
        pending.currentData.discounted_price = dp;
        break;
      }
      case "product": {
        if (t.length < 2) {
          await this.safeReply(jid, "❌ Nombre muy corto. Escribe el nombre completo del producto.");
          await reEnter(); return;
        }
        pending.currentData.product_raw = t.toUpperCase();
        break;
      }
      case "barcode": {
        if (!/^\d{8,14}$/.test(t)) {
          await this.safeReply(jid, "❌ Código inválido. Debe tener entre 8 y 14 dígitos.");
          await reEnter(); return;
        }
        pending.currentData.barcode = t;
        break;
      }
      case "store": {
        const canonical = STORE_ALIASES[t.toLowerCase()] ?? t.toLowerCase();
        pending.currentData.store = canonical;
        break;
      }
      case "promo_date": {
        if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(t)) {
          await this.safeReply(jid, "❌ Formato inválido. Usa DD/MM/YYYY, ej: *30/05/2026*");
          await reEnter(); return;
        }
        pending.currentData.promo_end_date = t;
        break;
      }
    }

    await this.sendEditMenu(jid, pending);
  }

  private async handleConfirmYesFromMenu(jid: string, pending: PendingConfirmation): Promise<void> {
    try {
      const d = pending.currentData;
      await this.callBackend("/api/price/save", {
        user_id: jid,
        store: d.store,
        product_raw: d.product_raw,
        price: d.has_discount ? (d.original_price ?? d.price) : d.price,
        has_discount: d.has_discount,
        original_price: d.original_price,
        discounted_price: d.has_discount ? d.discounted_price : undefined,
        barcode: d.barcode,
        volume_ml: d.volume_ml,
        promo_end_date: d.promo_end_date,
        extraction_method: pending.extracted.extraction_method,
        ocr_confidence: pending.extracted.ocr_confidence,
      });
      this.pendingConfirmations.delete(jid);
      const barcode = d.barcode;
      await this.safeReply(
        jid,
        `✅ *Guardado.*` +
        (barcode ? `\n📚 Código ${barcode} en catálogo para próximas fotos.` : "")
      );
    } catch (err: any) {
      await this.safeReply(jid, `❌ Error guardando: ${err?.message}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // MESSAGE BUILDERS
  // ═══════════════════════════════════════════════════════════════

  private buildEditableResultMessage(result: PriceExtractResponse): string {
    const fromCatalog = result.product_source === "catalog" || result.extraction_method === "catalog";

    if (fromCatalog && !result.price) {
      let msg = `📚 *Producto en catálogo — ¿Cuánto cuesta hoy?*\n\n`;
      msg += `🏪 ${result.store.toUpperCase()}\n`;
      msg += `📦 ${result.product_raw} 📚\n`;
      if (result.barcode) msg += `🔢 ${result.barcode}\n`;
      if (result.volume_ml) msg += `🥤 ${result.volume_ml} ML\n`;
      msg += `\nResponde con el precio:\n`;
      msg += `• *precio 43100* → precio normal\n`;
      msg += `• *descuento 38000* → tiene descuento (precio final)\n`;
      msg += `• *no* → cancelar`;
      return msg;
    }

    if (fromCatalog && result.price) {
      let msg = `📚 *Producto reconocido — ¿Actualizamos el precio?*\n\n`;
      msg += `🏪 ${result.store.toUpperCase()}\n`;
      msg += `📦 ${result.product_raw} 📚\n`;
      if (result.has_discount && result.discounted_price) {
        msg += `💲 Regular: ${formatPrice(result.original_price || result.price)} → ⚡ ${formatPrice(result.discounted_price)}\n`;
      } else {
        msg += `💲 Precio detectado hoy: ${formatPrice(result.price)}\n`;
      }
      if (result.barcode) msg += `🔢 ${result.barcode}\n`;
      if (result.volume_ml) msg += `🥤 ${result.volume_ml} ML\n`;
      msg += `\n• *si* → guardar este precio\n`;
      msg += `• *precio 45000* → el precio es otro\n`;
      msg += `• *descuento 38000* → tiene descuento\n`;
      msg += `• *no* → cancelar`;
      return msg;
    }

    const method = result.extraction_method === "llm_vision" ? "IA" : "OCR";
    const productLabel = `${result.product_raw || "No detectado"} (${method})`;

    let msg = `🛒 *Precio registrado — ¿Correcto?*\n\n`;
    msg += `🏪 ${result.store.toUpperCase()}\n`;
    msg += `📦 ${productLabel}\n`;

    if (result.has_discount && result.discounted_price) {
      msg += `💲 Regular: ${formatPrice(result.original_price || result.price)} → ⚡ ${formatPrice(result.discounted_price)}\n`;
    } else {
      msg += `💲 Precio: ${formatPrice(result.price)}\n`;
    }

    if (result.barcode) msg += `🔢 Código: ${result.barcode}\n`;
    if (result.volume_ml) msg += `🥤 ${result.volume_ml} ML\n`;

    if (result.confirmation_fields.includes("price")) {
      msg += `\n⚠️ *Precio no claro* — corrígelo con: _precio 43100_\n`;
    }
    if (result.confirmation_fields.includes("product")) {
      msg += `\n⚠️ *Nombre no claro* — corrígelo con: _producto Alquería Sixpack_\n`;
    }

    msg += `\nEdita lo que esté mal y di *si* cuando esté correcto:\n`;
    msg += `• *precio 43100* → precio\n`;
    msg += `• *producto Alquería Sixpack* → nombre 📚\n`;
    msg += `• *precio 43100 producto Alquería* → ambos\n`;
    msg += `• *codigo 7702177022764* → código de barras\n`;
    msg += `• *tienda exito* → tienda\n`;
    msg += `• *descuento 38000* → precio con descuento\n`;
    msg += `• *sin descuento* → quitar descuento\n`;
    msg += `• *volumen 1800* → volumen en ML\n`;
    msg += `• *si* → confirmar | *no* → descartar`;
    return msg;
  }

  private getHelpMessage(): string {
    return (
      `🤖 *Asistente Personal* — escribe cualquier pregunta para hablar con Jarvis.\n\n` +
      `🛒 *Modo supermercado:*\n` +
      `   Escribe *supermercado* para activarlo\n` +
      `   Escribe *salir supermercado* para volver aquí\n\n` +
      `En modo supermercado:\n` +
      `📍 *Llegar a una tienda:* _estoy en el exito_ / _llegué al d1_\n` +
      `📸 *Escanear etiqueta:* envía foto → editar → confirmar\n` +
      `🔍 *Consultar:* _buscar leche_ / _comparar arroz_ / _más barato aceite_\n` +
      `📋 *Lista de compras:* _agregar leche, arroz_ / _quiero mercar_\n` +
      `🏪 *Tiendas:* exito, d1, ara, jumbo, olimpica, makro, carulla, or, euro`
    );
  }

  // ═══════════════════════════════════════════════════════════════
  // MAIN MESSAGE HANDLER
  // ═══════════════════════════════════════════════════════════════

  async onMessagesUpsert(message_array: any) {
    for (const msg of message_array.messages) {
      if (!msg.message) continue;
      if (msg.key.fromMe) continue;

      const jid = msg.key.remoteJid;
      const messageType = getContentType(msg.message);
      const messageText =
        msg.message.imageMessage?.caption ||
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        "";

      this.sock.readMessages([msg.key]);

      try {
        // ── MODE ROUTER ─────────────────────────────────────────────
        const mode = this.userMode.get(jid) || "agent";
        const rawText = (msg.message.conversation || msg.message.extendedTextMessage?.text || "").trim();
        const rawLower = rawText.toLowerCase();

        // ── SUPERMERCADO ─────────────────────────────────────────────
        if (mode === "agent" && rawLower === "supermercado") {
          await this.sock.sendMessage(jid, { text: "🛒 Encendiendo supermercado, espera ~15s..." });
          await this.dockerAction("start");
          await new Promise(r => setTimeout(r, 15000));
          this.userMode.set(jid, "supermercado");
          await this.sock.sendMessage(jid, { text: "✅ Supermercado listo. Puedes fotografiar etiquetas o consultar precios.\nEscribe *salir supermercado* para volver al asistente." });
          continue;
        }

        if (mode === "supermercado" && rawLower === "salir supermercado") {
          await this.sock.sendMessage(jid, { text: "🤖 Saliendo del supermercado..." });
          this.userMode.set(jid, "agent");
          await this.dockerAction("stop");
          await this.sock.sendMessage(jid, { text: "✅ Modo asistente activado. ¿En qué te ayudo?" });
          continue;
        }

        // ── VUELOS: activación ────────────────────────────────────────
        if (mode === "agent" && rawLower === "vuelos") {
          await this.sock.sendMessage(jid, { text: "✈️ Activando modo vuelos, espera..." });
          await this.dockerAction("start", this.FLIGHTS_CONTAINER);
          await new Promise(r => setTimeout(r, 6000));
          this.userMode.set(jid, "vuelos");

          let searches: any[] = [];
          try {
            const r = await axios.get(`${this.FLIGHTS_BACKEND_URL}/api/flights/search`, {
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
            lines.push(this.vuelosHelpText());
            await this.sock.sendMessage(jid, { text: lines.join("\n") });
          } else {
            await this.startFlightConversation(jid);
          }
          continue;
        }

        // ── VUELOS: salida ────────────────────────────────────────────
        if (mode === "vuelos" && rawLower === "salir vuelos") {
          this.flightConvState.delete(jid);
          this.userMode.set(jid, "agent");
          await this.sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
          const anyOtherInVuelos = [...this.userMode.entries()]
            .some(([k, v]) => k !== jid && v === "vuelos");
          if (!anyOtherInVuelos) {
            await this.dockerAction("stop", this.FLIGHTS_CONTAINER);
          }
          continue;
        }

        // ── VUELOS: routing ───────────────────────────────────────────
        if (mode === "vuelos") {
          // Atajos numéricos (solo si no hay conversación guiada activa)
          let rawLowerEff = rawLower;
          if (!this.flightConvState.has(jid)) {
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
          // Aplicar salir vuelos si vino de atajo numérico
          if (rawLowerEff === "salir vuelos") {
            this.flightConvState.delete(jid);
            this.userMode.set(jid, "agent");
            await this.sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
            const anyOtherInVuelos = [...this.userMode.entries()]
              .some(([k, v]) => k !== jid && v === "vuelos");
            if (!anyOtherInVuelos) {
              await this.dockerAction("stop", this.FLIGHTS_CONTAINER);
            }
            continue;
          }
          // 1. Conversación activa tiene prioridad
          if (await this.handleFlightConversation(jid, rawText, rawLower)) continue;
          // 2. "nueva busqueda" inicia flujo guiado
          if (["nueva busqueda", "nueva búsqueda", "buscar", "nueva"].includes(rawLowerEff)) {
            await this.startFlightConversation(jid);
            continue;
          }
          // 3. Comandos de vuelos (con o sin /)
          if (await this.handleFlightCommand(jid, rawText, rawLowerEff, true)) continue;
          // 4. Fallback: mostrar ayuda
          await this.sock.sendMessage(jid, { text: this.vuelosHelpText() });
          continue;
        }

        // ── AGENT ─────────────────────────────────────────────────────
        if (mode === "agent") {
          // Comandos de vuelos en modo agente (requieren / salvo triggers naturales)
          if (await this.handleFlightCommand(jid, rawText, rawLower)) continue;

          if (rawText.trim()) {
            try {
              const res = await axios.post(`${this.AGENT_BACKEND_URL}/api/chat`, null, {
                params: { message: rawText, user_id: jid },
              });
              await this.sock.sendMessage(jid, { text: res.data.response });
            } catch {
              await this.sock.sendMessage(jid, { text: "❌ Error con el asistente. Intenta de nuevo." });
            }
          }
          continue;
        }
        // ── END MODE ROUTER (mode === "supermercado" cae aquí) ───────

        if (messageType === "listResponseMessage") {
          const rowId = msg.message.listResponseMessage?.singleSelectReply?.selectedRowId;
          if (rowId) await this.handleListSelection(jid, rowId);
          continue;
        }
        if (messageType === "imageMessage") {
          await this.handleImageMessage(jid, msg, messageText);
          continue;
        }
        if (messageType === "audioMessage") {
          await this.safeReply(jid, "🎙️ Por ahora solo proceso fotos de etiquetas.");
          continue;
        }
        await this.handleTextMessage(jid, messageText);
      } catch (err: any) {
        console.error("Error procesando mensaje:", err?.message || err);
        await this.safeReply(jid, `❌ Error: ${err?.message || "fallo desconocido"}`);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // CONNECTION HANDLERS
  // ═══════════════════════════════════════════════════════════════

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
        this.startFlightNotificationsListener();
      }
      this.scheduleFlightsScraping(); // guard inside; safe to call on every reconnect
    }
    if (connection === "close") await this.onConnectionUpdateClose(lastDisconnect);
  }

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

  deleteAuthFolder(folderName: string) {
    const fullPath = join(process.cwd(), folderName);
    if (existsSync(fullPath)) {
      rmSync(fullPath, { recursive: true, force: true });
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // VUELOS - FLIGHT SEARCH INTEGRATION
  // ═══════════════════════════════════════════════════════════════

  private parseFlightRequest(text: string): { origin: string; destination: string; departure: string; returnDate: string } | null {

    // ── 1. Extraer fechas ──────────────────────────────────────────
    const monthMap: Record<string, string> = {
      enero: "01", febrero: "02", marzo: "03", abril: "04",
      mayo: "05", junio: "06", julio: "07", agosto: "08",
      septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
    };
    const year = new Date().getFullYear();

    const extractDates = (t: string): [string, string] | null => {
      // Formato ISO: 2026-06-05
      const iso = t.match(/(\d{4}-\d{2}-\d{2})/g);
      if (iso && iso.length >= 2) return [iso[0], iso[1]];

      // Formato español: "5 de junio" / "5 junio"
      const mKeys = Object.keys(monthMap).join("|");
      const dateRe = new RegExp(`(\\d{1,2})\\s+(?:de\\s+)?(${mKeys})`, "gi");
      const matches = [...t.matchAll(dateRe)];
      if (matches.length >= 2) {
        const build = (m: RegExpMatchArray) =>
          `${year}-${monthMap[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
        return [build(matches[0]), build(matches[1])];
      }
      return null;
    };

    // ── 3. Extraer origen y destino ────────────────────────────────
    let origin: string | null = null;
    let destination: string | null = null;

    // Patrón "de [ciudad/IATA] a [ciudad/IATA]"
    // Nota: NO incluir \s en la clase de caracteres — rompe el parser cuando hay
    // palabras de fecha después (ej: "cartagena del 5 junio" se captura entero).
    // La búsqueda parcial en resolveCityToIATA maneja ciudades de 2 palabras (ej: "santa"→SMR).
    const cityRe = /(?:de|desde)\s+([\wÀ-ɏ]{2,25})\s+(?:a|hasta|hacia)\s+([\wÀ-ɏ]{2,25})/i;
    const cityMatch = text.match(cityRe);
    if (cityMatch) {
      origin = this.resolveCityToIATA(cityMatch[1]);
      destination = this.resolveCityToIATA(cityMatch[2]);
    }

    // Si no hubo match de ciudades, intentar códigos IATA directos
    if (!origin || !destination) {
      const NON_IATA = new Set(["DEL", "LOS", "LAS", "POR", "CON", "QUE", "MAS", "UNA", "DOS", "TRES", "AL", "DEL", "EL"]);
      const codes = (text.toUpperCase().match(/\b([A-Z]{3})\b/g) || []).filter(c => !NON_IATA.has(c));
      if (codes.length >= 2) {
        origin = origin || codes[0];
        destination = destination || codes[1];
      }
    }

    if (!origin || !destination) return null;

    // ── 4. Ensamblar resultado ─────────────────────────────────────
    const dates = extractDates(text);
    if (!dates) return null;

    return { origin, destination, departure: dates[0], returnDate: dates[1] };
  }

  private formatFlightResults(data: any): string {
    const lines: string[] = [];
    const search = data;
    const recommended: any[] = search.recommended_flights || [];
    const all: any[] = search.all_flights || [];

    lines.push(`✈️ *VUELOS: ${search.origin} → ${search.destination}*`);
    lines.push(`📅 ${search.departure_date} → ${search.return_date}`);
    lines.push(`🔢 Total encontrados: ${search.total_found || 0}`);
    lines.push(`_⚠️ Precios estimados — el precio real aparece al abrir el link_\n`);

    if (recommended.length > 0) {
      lines.push("🏆 *RECOMENDADOS:*");
      recommended.slice(0, 3).forEach((f: any, i: number) => {
        const duration = `${Math.floor(f.duration_minutes / 60)}h ${f.duration_minutes % 60}m`;
        const stops = f.stops === 0 ? "Directo" : `${f.stops} escala(s)`;
        const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : "🥉";
        lines.push(`${medal} *${f.airline}* $${f.price.toLocaleString()}`);
        lines.push(`   📊 ${stops} | ⏱ ${duration} | Score: ${f.score?.toFixed(1)}/100`);
        if (f.price_history?.length > 1) {
          const first = f.price_history[0];
          const last = f.price_history[f.price_history.length - 1];
          const diff = first.price - last.price;
          const trend = diff > 0 ? `↓ $${diff.toLocaleString()}` : diff < 0 ? `↑ $${Math.abs(diff).toLocaleString()}` : "Sin cambios";
          lines.push(`   📈 Historial: $${first.price.toLocaleString()} → $${last.price.toLocaleString()} ${trend}`);
        }
        if (f.booking_url) lines.push(`   🔗 ${f.booking_url}`);
      });
    } else {
      lines.push("⚠️ Aún no hay recomendados (el sistema está analizando)");
    }

    if (all.length > 0) {
      lines.push(`\n📋 *TODOS LOS VUELOS (${all.length}):*`);
      all.slice(0, 8).forEach((f: any, i: number) => {
        const duration = `${Math.floor(f.duration_minutes / 60)}h ${f.duration_minutes % 60}m`;
        const stops = f.stops === 0 ? "0 esc" : `${f.stops} esc`;
        const url = f.booking_url ? `\n   🔗 ${f.booking_url}` : "";
        lines.push(`${i + 1}. *${f.airline}* $${f.price.toLocaleString()} (${stops}, ${duration})${url}`);
      });
      if (all.length > 8) lines.push(`   ... y ${all.length - 8} más`);
    }

    lines.push(`\n⏰ Actualización: ${new Date().toLocaleTimeString("es-CO")}`);
    lines.push(`💡 *historial_vuelos ${search.search_id}* — ver historial de precios`);
    lines.push(`🗑 *limpiar_vuelo ${search.search_id}* — borrar esta búsqueda`);

    return lines.join("\n");
  }

  async handleFlightCommand(jid: string, rawText: string, rawLower: string, inVuelosMode = false): Promise<boolean> {
    // cmdActive: non-search commands require / in agent mode; vuelos mode accepts both
    const hasSlash = rawLower.startsWith("/");
    const cmdText = hasSlash ? rawLower.slice(1) : rawLower;
    const cmdActive = hasSlash || inVuelosMode;

    // ── SEARCH: "buscar vuelos" / "busca vuelos" ─────────────────────────
    const flightTriggers = ["buscar vuelo", "busca vuelo", "busca vuelos", "buscar vuelos", "vuelos de ", "vuelo de "];
    if (flightTriggers.some(t => rawLower.startsWith(t))) {
      const parsed = this.parseFlightRequest(rawText);
      if (!parsed) {
        if (inVuelosMode) {
          await this.startFlightConversation(jid);
        } else {
          await this.sock.sendMessage(jid, {
            text: "✈️ No pude entender la búsqueda. Usa el formato:\n\n*busca vuelos MDE CTG 2026-06-05 2026-06-07*\n\no en español:\n*busca vuelos de Medellín a Cartagena del 5 de junio al 7 de junio*",
          });
        }
        return true;
      }
      await this.executeFlightSearch(
        jid,
        parsed.origin, parsed.origin,
        parsed.destination, parsed.destination,
        parsed.departure, parsed.returnDate,
      );
      return true;
    }

    if (!cmdActive) return false;

    // ── VIEW RESULTS: "ver_vuelos 42" / "/ver_vuelos 42" ─────────────────
    const verMatch = cmdText.match(/^ver_vuelos\s+(\d+)$/);
    if (verMatch) {
      const searchId = verMatch[1];
      try {
        const res = await axios.get(`${this.FLIGHTS_BACKEND_URL}/api/flights/results/${searchId}`);
        await this.sock.sendMessage(jid, { text: this.formatFlightResults(res.data) });
      } catch {
        await this.sock.sendMessage(jid, { text: `❌ No se encontró la búsqueda #${searchId}.` });
      }
      return true;
    }

    // ── HISTORY: "historial_vuelos 42" / "/historial_vuelos 42" ──────────
    const histMatch = cmdText.match(/^historial_vuelos\s+(\d+)$/);
    if (histMatch) {
      const searchId = histMatch[1];
      try {
        const res = await axios.get(`${this.FLIGHTS_BACKEND_URL}/api/flights/recommendations/${searchId}`);
        const recs: any[] = res.data.recommendations || [];
        if (!recs.length) {
          await this.sock.sendMessage(jid, { text: `📊 Sin recomendados aún para búsqueda #${searchId}.` });
          return true;
        }
        const lines = [`📈 *HISTORIAL DE PRECIOS - Búsqueda #${searchId}*\n`];
        recs.forEach((r: any) => {
          lines.push(`${r.rank_position}. *${r.airline}* (Score: ${r.score?.toFixed(1)})`);
          r.price_history?.slice(-5).forEach((h: any) => {
            lines.push(`   ${h.date}: $${h.price.toLocaleString()}`);
          });
          lines.push("");
        });
        await this.sock.sendMessage(jid, { text: lines.join("\n") });
      } catch {
        await this.sock.sendMessage(jid, { text: `❌ Error obteniendo historial #${searchId}.` });
      }
      return true;
    }

    // ── LIST SEARCHES: "mis_vuelos" / "/mis_vuelos" ───────────────────────
    if (cmdText === "mis_vuelos") {
      try {
        const res = await axios.get(`${this.FLIGHTS_BACKEND_URL}/api/flights/search`, {
          params: { user_id: jid },
        });
        const searches: any[] = res.data || [];
        if (!searches.length) {
          await this.sock.sendMessage(jid, {
            text: "✈️ No tienes búsquedas activas.\n\nEscribe *nueva busqueda* para iniciar una.",
          });
          return true;
        }
        const lines = [`✈️ *TUS BÚSQUEDAS ACTIVAS (${searches.length}):*\n`];
        searches.forEach((s: any) => {
          lines.push(`• #${s.id}: ${s.origin} → ${s.destination} (${s.departure_date} - ${s.return_date})`);
          lines.push(`  Ver: *ver_vuelos ${s.id}* | Borrar: *limpiar_vuelo ${s.id}*`);
        });
        await this.sock.sendMessage(jid, { text: lines.join("\n") });
      } catch {
        await this.sock.sendMessage(jid, { text: "❌ Error listando búsquedas." });
      }
      return true;
    }

    // ── DELETE SINGLE: "limpiar_vuelo 42" / "/limpiar_vuelo 42" ─────────
    const limpiarMatch = cmdText.match(/^limpiar_vuelo\s+(\d+)$/);
    if (limpiarMatch) {
      const searchId = limpiarMatch[1];
      try {
        await axios.delete(`${this.FLIGHTS_BACKEND_URL}/api/flights/search/${searchId}`);
        await this.sock.sendMessage(jid, {
          text: `✅ Búsqueda #${searchId} eliminada.\n\nEscribe *nueva busqueda* para iniciar otra.`,
        });
      } catch {
        await this.sock.sendMessage(jid, { text: `❌ Error al eliminar búsqueda #${searchId}.` });
      }
      return true;
    }

    // ── DELETE ALL: "reset_vuelos" / "/reset_vuelos" ──────────────────────
    if (cmdText === "reset_vuelos") {
      try {
        const res = await axios.delete(`${this.FLIGHTS_BACKEND_URL}/api/flights/search/all`, {
          params: { user_id: jid },
        });
        await this.sock.sendMessage(jid, {
          text: `🗑 ${res.data.count || 0} búsqueda(s) eliminadas.`,
        });
        // En vuelos mode: salir a agent y apagar container
        if (inVuelosMode) {
          this.flightConvState.delete(jid);
          this.userMode.set(jid, "agent");
          await this.sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
          await this.dockerAction("stop", this.FLIGHTS_CONTAINER);
        }
      } catch {
        await this.sock.sendMessage(jid, { text: "❌ Error al limpiar búsquedas." });
      }
      return true;
    }

    return false;
  }

  // ═══════════════════════════════════════════════════════════════
  // VUELOS — HELPER METHODS (normalizer, resolver, date parser, AI)
  // ═══════════════════════════════════════════════════════════════

  private normalizeStr(s: string): string {
    return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  }

  private resolveCityToIATA(name: string): string | null {
    const n = this.normalizeStr(name.trim());
    for (const [k, v] of Object.entries(this.CITY_TO_IATA)) {
      if (this.normalizeStr(k) === n) return v;
    }
    for (const [k, v] of Object.entries(this.CITY_TO_IATA)) {
      if (n.includes(this.normalizeStr(k)) || this.normalizeStr(k).includes(n)) return v;
    }
    if (/^[a-z]{3}$/i.test(n)) return n.toUpperCase();
    return null;
  }

  private parseSingleDate(text: string): string | null {
    const iso = text.match(/(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
    const monthMap: Record<string, string> = {
      enero: "01", febrero: "02", marzo: "03", abril: "04",
      mayo: "05", junio: "06", julio: "07", agosto: "08",
      septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
    };
    const mKeys = Object.keys(monthMap).join("|");
    const m = text.match(new RegExp(`(\\d{1,2})\\s+(?:de\\s+)?(${mKeys})`, "i"));
    if (m) {
      const year = new Date().getFullYear();
      return `${year}-${monthMap[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
    }
    return null;
  }

  private formatDateDisplay(iso: string): string {
    try {
      return new Date(iso + "T12:00:00").toLocaleDateString("es-CO", {
        weekday: "short", day: "numeric", month: "short", year: "numeric",
      });
    } catch { return iso; }
  }

  private async resolveWithAI(prompt: string): Promise<string | null> {
    try {
      const res = await axios.post(`${this.AGENT_BACKEND_URL}/api/chat`, null, {
        params: { message: prompt, user_id: "__flight_parser__" },
      });
      return (res.data.response as string)?.trim() || null;
    } catch { return null; }
  }

  private vuelosHelpText(): string {
    return [
      "📖 *MODO VUELOS* — comandos disponibles:",
      "",
      "1️⃣  *nueva busqueda* — iniciar búsqueda guiada paso a paso",
      "2️⃣  *mis_vuelos* — ver búsquedas activas",
      "3️⃣  *ver_vuelos <id>* — ver resultados",
      "4️⃣  *historial_vuelos <id>* — historial de precios",
      "5️⃣  *limpiar_vuelo <id>* — borrar una búsqueda",
      "6️⃣  *reset_vuelos* — borrar TODAS",
      "",
      "0️⃣  *salir vuelos* — volver al asistente IA",
    ].join("\n");
  }

  // ═══════════════════════════════════════════════════════════════
  // VUELOS — EXECUTE SEARCH (shared between direct & guided flow)
  // ═══════════════════════════════════════════════════════════════

  private async executeFlightSearch(
    jid: string,
    origin: string, originDisplay: string,
    destination: string, destinationDisplay: string,
    departure: string, returnDate: string,
  ): Promise<void> {
    // Garantizar que el container está vivo antes de la llamada API
    try {
      await axios.get(`${this.FLIGHTS_BACKEND_URL}/health`, { timeout: 1500 });
    } catch {
      await this.dockerAction("start", this.FLIGHTS_CONTAINER);
      await new Promise(r => setTimeout(r, 5000));
    }
    await this.sock.sendMessage(jid, {
      text: `🔍 Buscando vuelos *${originDisplay} (${origin})* → *${destinationDisplay} (${destination})*...`,
    });
    try {
      const res = await axios.post(`${this.FLIGHTS_BACKEND_URL}/api/flights/search`, {
        user_id: jid,
        origin,
        destination,
        departure_date: departure,
        return_date: returnDate,
      });
      const searchId = res.data.search_id;
      try {
        const resultsRes = await axios.get(`${this.FLIGHTS_BACKEND_URL}/api/flights/results/${searchId}`);
        await this.sock.sendMessage(jid, { text: this.formatFlightResults(resultsRes.data) });
      } catch {
        const found = res.data.found || 0;
        let msg = `✅ Búsqueda #${searchId} creada. *${found} vuelos* encontrados.`;
        if (res.data.cheapest) {
          const c = res.data.cheapest;
          msg += `\n💰 Más barato: *${c.airline}* $${c.price?.toLocaleString?.() || c.price} COP`;
        }
        msg += `\n\n🔄 Búsquedas automáticas: 2, 5, 8, 11, 14, 17, 20 y 23h.`;
        msg += `\n\n📊 *ver_vuelos ${searchId}* — ver todos los resultados`;
        await this.sock.sendMessage(jid, { text: msg });
      }
      // Auto-entrar en modo vuelos si no estaba ya
      if (this.userMode.get(jid) !== "vuelos") {
        this.userMode.set(jid, "vuelos");
        await this.sock.sendMessage(jid, {
          text: "✈️ *Modo Vuelos activado.*\n\n" + this.vuelosHelpText(),
        });
      }
    } catch (err: any) {
      await this.sock.sendMessage(jid, {
        text: `❌ Error al buscar vuelos: ${err?.response?.data?.detail || err.message}`,
      });
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // VUELOS — GUIDED CONVERSATION FLOW (step machine)
  // ═══════════════════════════════════════════════════════════════

  private async startFlightConversation(jid: string): Promise<void> {
    this.flightConvState.set(jid, { step: "origin", startedAt: Date.now() });
    await this.sock.sendMessage(jid, {
      text: [
        "✈️ *Nueva búsqueda de vuelos*",
        "",
        "¿De qué ciudad o aeropuerto sales?",
        "_Ej: Medellín, Bogotá, MDE, BOG, Cartagena, Miami_",
        "",
        "Escribe *cancelar* en cualquier momento para salir.",
      ].join("\n"),
    });
  }

  private async convStepCity(
    jid: string, rawText: string,
    state: FlightConversationState, isOrigin: boolean,
  ): Promise<boolean> {
    let iata = this.resolveCityToIATA(rawText);
    if (!iata) {
      const aiPrompt = `Responde ÚNICAMENTE el código IATA de 3 letras para el aeropuerto/ciudad: "${rawText}". Si no existe o no reconoces, responde null`;
      const aiResp = await this.resolveWithAI(aiPrompt);
      if (aiResp) {
        const m = aiResp.match(/\b([A-Z]{3})\b/);
        if (m) iata = m[1];
      }
    }
    if (!iata) {
      await this.sock.sendMessage(jid, {
        text: `❓ No reconocí la ciudad *"${rawText}"*.\n\nIntenta con:\n• Nombre completo (Medellín, Cartagena, Miami)\n• Código IATA (MDE, CTG, MIA)\n• O escribe *cancelar* para salir`,
      });
      return true;
    }
    if (isOrigin) {
      state.origin = iata;
      state.originDisplay = rawText;
      state.step = "destination";
      this.flightConvState.set(jid, state);
      await this.sock.sendMessage(jid, {
        text: `✅ Origen: *${rawText}* (${iata})\n\n¿A qué ciudad vas?\n_Ej: Cartagena, CTG, Miami, Bogotá_`,
      });
    } else {
      state.destination = iata;
      state.destinationDisplay = rawText;
      state.step = "departure";
      this.flightConvState.set(jid, state);
      await this.sock.sendMessage(jid, {
        text: `✅ Destino: *${rawText}* (${iata})\n\n¿Cuándo sale el vuelo?\n_Ej: 15 de junio, 15 jun, 2026-06-15_`,
      });
    }
    return true;
  }

  private async convStepDate(
    jid: string, rawText: string,
    state: FlightConversationState, isDeparture: boolean,
  ): Promise<boolean> {
    let date = this.parseSingleDate(rawText);
    if (!date) {
      const today = new Date().toISOString().split("T")[0];
      const aiPrompt = `Responde ÚNICAMENTE la fecha en formato ISO YYYY-MM-DD para: "${rawText}". Hoy es ${today}. Si no puedes determinarla, responde null`;
      const aiResp = await this.resolveWithAI(aiPrompt);
      if (aiResp) {
        const m = aiResp.match(/\d{4}-\d{2}-\d{2}/);
        if (m) date = m[0];
      }
    }
    if (!date) {
      await this.sock.sendMessage(jid, {
        text: `❓ No reconocí la fecha *"${rawText}"*.\n\nUsa:\n• Español: _15 de junio_, _15 jun_\n• ISO: _2026-06-15_\n• O escribe *cancelar*`,
      });
      return true;
    }
    const today = new Date().toISOString().split("T")[0];
    if (isDeparture) {
      if (date < today) {
        await this.sock.sendMessage(jid, {
          text: `⚠️ La fecha *${this.formatDateDisplay(date)}* ya pasó. Elige una fecha futura.`,
        });
        return true;
      }
      state.departure = date;
      state.step = "return";
      this.flightConvState.set(jid, state);
      await this.sock.sendMessage(jid, {
        text: `✅ Ida: *${this.formatDateDisplay(date)}*\n\n¿Cuándo regresas?\n_Ej: 22 de junio, 22 jun_`,
      });
    } else {
      if (state.departure && date < state.departure) {
        await this.sock.sendMessage(jid, {
          text: `⚠️ La fecha de regreso debe ser después de la salida (${this.formatDateDisplay(state.departure)}). Intenta de nuevo.`,
        });
        return true;
      }
      state.returnDate = date;
      state.step = "confirm";
      this.flightConvState.set(jid, state);
      await this.sock.sendMessage(jid, {
        text: [
          "📋 *Confirmando búsqueda:*",
          "",
          `✈️  ${state.origin} (${state.originDisplay}) → ${state.destination} (${state.destinationDisplay})`,
          `📅 Ida:     ${this.formatDateDisplay(state.departure!)}`,
          `📅 Regreso: ${this.formatDateDisplay(date)}`,
          "",
          "1️⃣  sí — buscar ahora",
          "2️⃣  no — empezar de nuevo",
          "0️⃣  cancelar — salir",
        ].join("\n"),
      });
    }
    return true;
  }

  private async convStepConfirm(
    jid: string, rawLower: string,
    state: FlightConversationState,
  ): Promise<boolean> {
    const YES = ["sí", "si", "yes", "confirmar", "confirmo", "ok", "dale", "listo", "1"];
    const NO  = ["no", "cambiar", "editar", "volver", "2"];
    if (YES.includes(rawLower)) {
      this.flightConvState.delete(jid);
      await this.executeFlightSearch(
        jid,
        state.origin!, state.originDisplay!,
        state.destination!, state.destinationDisplay!,
        state.departure!, state.returnDate!,
      );
    } else if (NO.includes(rawLower)) {
      state.step = "origin";
      state.origin = undefined;
      state.destination = undefined;
      state.departure = undefined;
      state.returnDate = undefined;
      state.startedAt = Date.now();
      this.flightConvState.set(jid, state);
      await this.sock.sendMessage(jid, { text: "↩️ Empezando de nuevo.\n\n¿De qué ciudad sales?" });
    } else {
      await this.sock.sendMessage(jid, {
        text: "Responde *1* (sí), *2* (no) o *0* (cancelar).",
      });
    }
    return true;
  }

  private async handleFlightConversation(
    jid: string, rawText: string, rawLower: string,
  ): Promise<boolean> {
    const state = this.flightConvState.get(jid);
    if (!state) return false;
    // Timeout
    if (Date.now() - state.startedAt > this.FLIGHT_CONV_TIMEOUT_MS) {
      this.flightConvState.delete(jid);
      await this.sock.sendMessage(jid, {
        text: "⏱️ Búsqueda cancelada por inactividad. Escribe *nueva busqueda* para intentar de nuevo.",
      });
      return true;
    }
    // Cancelar
    if (["cancelar", "cancel", "salir", "0"].includes(rawLower)) {
      this.flightConvState.delete(jid);
      await this.sock.sendMessage(jid, { text: "❌ Búsqueda cancelada." });
      return true;
    }
    switch (state.step) {
      case "origin":      return this.convStepCity(jid, rawText, state, true);
      case "destination": return this.convStepCity(jid, rawText, state, false);
      case "departure":   return this.convStepDate(jid, rawText, state, true);
      case "return":      return this.convStepDate(jid, rawText, state, false);
      case "confirm":     return this.convStepConfirm(jid, rawLower, state);
      default:            return false;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // VUELOS — CONTAINER AUTO-MANAGEMENT (Redis flag + cron)
  // ═══════════════════════════════════════════════════════════════

  private async hasActiveFlightSearches(): Promise<boolean> {
    const redisLib = (() => { try { return require("redis"); } catch { return null; } })();
    if (!redisLib) return false;
    const client = redisLib.createClient({ url: this.REDIS_URL });
    try {
      await client.connect();
      const val = await client.get("flights:has_active_searches");
      await client.disconnect();
      return val === "1";
    } catch {
      return false;
    }
  }

  private scheduleFlightsScraping(): void {
    if (this.flightScrapingStarted) return;
    this.flightScrapingStarted = true;
    try {
      const cron = require("node-cron");
      // Despertar el container 2 min antes del scraping (APScheduler corre a las :00)
      cron.schedule("58 1,4,7,10,13,16,19,22 * * *", async () => {
        const active = await this.hasActiveFlightSearches();
        if (active) {
          console.log("[FLIGHTS CRON] Despertando flights-backend para scraping...");
          await this.dockerAction("start", this.FLIGHTS_CONTAINER);
        } else {
          console.log("[FLIGHTS CRON] Sin búsquedas activas, container no necesario.");
        }
      }, { timezone: "America/Bogota" });
      // Dormir el container 15 min después del scraping si nadie está en modo vuelos
      cron.schedule("15 2,5,8,11,14,17,20,23 * * *", async () => {
        const anyInVuelosMode = [...this.userMode.values()].some(m => m === "vuelos");
        if (!anyInVuelosMode) {
          console.log("[FLIGHTS CRON] Durmiendo flights-backend...");
          await this.dockerAction("stop", this.FLIGHTS_CONTAINER);
        } else {
          console.log("[FLIGHTS CRON] Usuario en modo vuelos, container permanece activo.");
        }
      }, { timezone: "America/Bogota" });
      console.log("[FLIGHTS CRON] Jobs registrados: wake 1:58,4:58... | sleep 2:15,5:15...");
    } catch {
      console.warn("[FLIGHTS CRON] node-cron no disponible — scheduling de vuelos no activo.");
    }
  }

  private startFlightNotificationsListener(): void {
    const redisLib = (() => {
      try { return require("redis"); } catch { return null; }
    })();

    if (!redisLib) {
      console.warn("[FLIGHTS] redis npm not installed — notifications disabled.");
      return;
    }

    const client = redisLib.createClient({ url: this.REDIS_URL });

    client.on("error", (err: any) => console.error("[FLIGHTS REDIS]", err?.message));

    const listen = async () => {
      try {
        await client.connect();
        console.log("[FLIGHTS] Redis notifications listener started");

        while (true) {
          try {
            const item = await client.blPop("flight_notifications", 10);
            if (!item) continue;

            const notification = JSON.parse(item.element);
            const userId: string = notification.user_id;
            const message: string = notification.message;

            if (userId && message && this.sock) {
              await this.sock.sendMessage(userId, { text: message });
              console.log(`[FLIGHTS] Notification sent to ${userId.split("@")[0]}`);
            }
          } catch (innerErr: any) {
            console.error("[FLIGHTS] Notification error:", innerErr?.message);
            await new Promise(r => setTimeout(r, 3000));
          }
        }
      } catch (err: any) {
        console.error("[FLIGHTS] Redis connection failed:", err?.message);
      }
    };

    listen();
  }
}

export { WhatsAppHandler };
