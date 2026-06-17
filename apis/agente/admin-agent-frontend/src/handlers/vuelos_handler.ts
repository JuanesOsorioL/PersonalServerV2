import axios from "axios";
import { WASocket } from "@whiskeysockets/baileys";

import { FlightConversationState } from "../types";
import { userMode, flightConvState } from "../state/conversation_state";
import { dockerAction, FLIGHTS_CONTAINER } from "../utils/docker";

const FLIGHTS_BACKEND_URL = process.env.FLIGHTS_BACKEND_URL || "http://flights-backend:8003";
const AGENT_BACKEND_URL   = process.env.AGENT_BACKEND_URL   || "http://admin-agent-backend:8002";
const REDIS_URL           = process.env.REDIS_URL           || "redis://redis:6379/0";
const INTERNAL_API_KEY    = process.env.INTERNAL_API_KEY    || "";

// Header compartido para todas las llamadas a backends
const apiHeaders = () => ({ "X-API-Key": INTERNAL_API_KEY });
const FLIGHT_CONV_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutos

export const CITY_TO_IATA: Record<string, string> = {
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

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function normalizeStr(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function resolveCityToIATA(name: string): string | null {
  const n = normalizeStr(name.trim());
  for (const [k, v] of Object.entries(CITY_TO_IATA)) {
    if (normalizeStr(k) === n) return v;
  }
  for (const [k, v] of Object.entries(CITY_TO_IATA)) {
    if (n.includes(normalizeStr(k)) || normalizeStr(k).includes(n)) return v;
  }
  if (/^[a-z]{3}$/i.test(n)) return n.toUpperCase();
  return null;
}

export function parseSingleDate(text: string): string | null {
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

export function formatDateDisplay(iso: string): string {
  try {
    return new Date(iso + "T12:00:00").toLocaleDateString("es-CO", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
    });
  } catch { return iso; }
}

export async function resolveWithAI(prompt: string): Promise<string | null> {
  try {
    const res = await axios.post(`${AGENT_BACKEND_URL}/api/chat`, null, {
      params: { message: prompt, user_id: "__flight_parser__" },
      headers: apiHeaders(),
    });
    return (res.data.response as string)?.trim() || null;
  } catch { return null; }
}

export function vuelosHelpText(): string {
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

export function parseFlightRequest(text: string): { origin: string; destination: string; departure: string; returnDate: string } | null {
  const monthMap: Record<string, string> = {
    enero: "01", febrero: "02", marzo: "03", abril: "04",
    mayo: "05", junio: "06", julio: "07", agosto: "08",
    septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
  };
  const year = new Date().getFullYear();

  const extractDates = (t: string): [string, string] | null => {
    const iso = t.match(/(\d{4}-\d{2}-\d{2})/g);
    if (iso && iso.length >= 2) return [iso[0], iso[1]];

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

  let origin: string | null = null;
  let destination: string | null = null;

  const cityRe = /(?:de|desde)\s+([\wÀ-ɏ]{2,25})\s+(?:a|hasta|hacia)\s+([\wÀ-ɏ]{2,25})/i;
  const cityMatch = text.match(cityRe);
  if (cityMatch) {
    origin = resolveCityToIATA(cityMatch[1]);
    destination = resolveCityToIATA(cityMatch[2]);
  }

  if (!origin || !destination) {
    const NON_IATA = new Set(["DEL", "LOS", "LAS", "POR", "CON", "QUE", "MAS", "UNA", "DOS", "TRES", "AL", "DEL", "EL"]);
    const codes = (text.toUpperCase().match(/\b([A-Z]{3})\b/g) || []).filter(c => !NON_IATA.has(c));
    if (codes.length >= 2) {
      origin = origin || codes[0];
      destination = destination || codes[1];
    }
  }

  if (!origin || !destination) return null;

  const dates = extractDates(text);
  if (!dates) return null;

  return { origin, destination, departure: dates[0], returnDate: dates[1] };
}

export function formatFlightResults(data: any): string {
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

// ─── Execute flight search ────────────────────────────────────────────────────

export async function executeFlightSearch(
  sock: WASocket,
  jid: string,
  origin: string, originDisplay: string,
  destination: string, destinationDisplay: string,
  departure: string, returnDate: string,
): Promise<void> {
  try {
    await axios.get(`${FLIGHTS_BACKEND_URL}/health`, { timeout: 1500, headers: apiHeaders() });
  } catch {
    await dockerAction("start", FLIGHTS_CONTAINER);
    await new Promise(r => setTimeout(r, 5000));
  }
  await sock.sendMessage(jid, {
    text: `🔍 Buscando vuelos *${originDisplay} (${origin})* → *${destinationDisplay} (${destination})*...`,
  });
  try {
    const res = await axios.post(`${FLIGHTS_BACKEND_URL}/api/flights/search`, {
      user_id: jid,
      origin,
      destination,
      departure_date: departure,
      return_date: returnDate,
    }, { headers: apiHeaders() });
    const searchId = res.data.search_id;
    try {
      const resultsRes = await axios.get(`${FLIGHTS_BACKEND_URL}/api/flights/results/${searchId}`, { headers: apiHeaders() });
      await sock.sendMessage(jid, { text: formatFlightResults(resultsRes.data) });
    } catch {
      const found = res.data.found || 0;
      let msg = `✅ Búsqueda #${searchId} creada. *${found} vuelos* encontrados.`;
      if (res.data.cheapest) {
        const c = res.data.cheapest;
        msg += `\n💰 Más barato: *${c.airline}* $${c.price?.toLocaleString?.() || c.price} COP`;
      }
      msg += `\n\n🔄 Búsquedas automáticas: 2, 5, 8, 11, 14, 17, 20 y 23h.`;
      msg += `\n\n📊 *ver_vuelos ${searchId}* — ver todos los resultados`;
      await sock.sendMessage(jid, { text: msg });
    }
    if (userMode.get(jid) !== "vuelos") {
      userMode.set(jid, "vuelos");
      await sock.sendMessage(jid, {
        text: "✈️ *Modo Vuelos activado.*\n\n" + vuelosHelpText(),
      });
    }
  } catch (err: any) {
    await sock.sendMessage(jid, {
      text: `❌ Error al buscar vuelos: ${err?.response?.data?.detail || err.message}`,
    });
  }
}

// ─── Guided conversation flow ─────────────────────────────────────────────────

export async function startFlightConversation(sock: WASocket, jid: string): Promise<void> {
  flightConvState.set(jid, { step: "origin", startedAt: Date.now() });
  await sock.sendMessage(jid, {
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

export async function convStepCity(
  sock: WASocket,
  jid: string, rawText: string,
  state: FlightConversationState, isOrigin: boolean,
): Promise<boolean> {
  let iata = resolveCityToIATA(rawText);
  if (!iata) {
    const aiPrompt = `Responde ÚNICAMENTE el código IATA de 3 letras para el aeropuerto/ciudad: "${rawText}". Si no existe o no reconoces, responde null`;
    const aiResp = await resolveWithAI(aiPrompt);
    if (aiResp) {
      const m = aiResp.match(/\b([A-Z]{3})\b/);
      if (m) iata = m[1];
    }
  }
  if (!iata) {
    await sock.sendMessage(jid, {
      text: `❓ No reconocí la ciudad *"${rawText}"*.\n\nIntenta con:\n• Nombre completo (Medellín, Cartagena, Miami)\n• Código IATA (MDE, CTG, MIA)\n• O escribe *cancelar* para salir`,
    });
    return true;
  }
  if (isOrigin) {
    state.origin = iata;
    state.originDisplay = rawText;
    state.step = "destination";
    flightConvState.set(jid, state);
    await sock.sendMessage(jid, {
      text: `✅ Origen: *${rawText}* (${iata})\n\n¿A qué ciudad vas?\n_Ej: Cartagena, CTG, Miami, Bogotá_`,
    });
  } else {
    state.destination = iata;
    state.destinationDisplay = rawText;
    state.step = "departure";
    flightConvState.set(jid, state);
    await sock.sendMessage(jid, {
      text: `✅ Destino: *${rawText}* (${iata})\n\n¿Cuándo sale el vuelo?\n_Ej: 15 de junio, 15 jun, 2026-06-15_`,
    });
  }
  return true;
}

export async function convStepDate(
  sock: WASocket,
  jid: string, rawText: string,
  state: FlightConversationState, isDeparture: boolean,
): Promise<boolean> {
  let date = parseSingleDate(rawText);
  if (!date) {
    const today = new Date().toISOString().split("T")[0];
    const aiPrompt = `Responde ÚNICAMENTE la fecha en formato ISO YYYY-MM-DD para: "${rawText}". Hoy es ${today}. Si no puedes determinarla, responde null`;
    const aiResp = await resolveWithAI(aiPrompt);
    if (aiResp) {
      const m = aiResp.match(/\d{4}-\d{2}-\d{2}/);
      if (m) date = m[0];
    }
  }
  if (!date) {
    await sock.sendMessage(jid, {
      text: `❓ No reconocí la fecha *"${rawText}"*.\n\nUsa:\n• Español: _15 de junio_, _15 jun_\n• ISO: _2026-06-15_\n• O escribe *cancelar*`,
    });
    return true;
  }
  const today = new Date().toISOString().split("T")[0];
  if (isDeparture) {
    if (date < today) {
      await sock.sendMessage(jid, {
        text: `⚠️ La fecha *${formatDateDisplay(date)}* ya pasó. Elige una fecha futura.`,
      });
      return true;
    }
    state.departure = date;
    state.step = "return";
    flightConvState.set(jid, state);
    await sock.sendMessage(jid, {
      text: `✅ Ida: *${formatDateDisplay(date)}*\n\n¿Cuándo regresas?\n_Ej: 22 de junio, 22 jun_`,
    });
  } else {
    if (state.departure && date < state.departure) {
      await sock.sendMessage(jid, {
        text: `⚠️ La fecha de regreso debe ser después de la salida (${formatDateDisplay(state.departure)}). Intenta de nuevo.`,
      });
      return true;
    }
    state.returnDate = date;
    state.step = "confirm";
    flightConvState.set(jid, state);
    await sock.sendMessage(jid, {
      text: [
        "📋 *Confirmando búsqueda:*",
        "",
        `✈️  ${state.origin} (${state.originDisplay}) → ${state.destination} (${state.destinationDisplay})`,
        `📅 Ida:     ${formatDateDisplay(state.departure!)}`,
        `📅 Regreso: ${formatDateDisplay(date)}`,
        "",
        "1️⃣  sí — buscar ahora",
        "2️⃣  no — empezar de nuevo",
        "0️⃣  cancelar — salir",
      ].join("\n"),
    });
  }
  return true;
}

export async function convStepConfirm(
  sock: WASocket,
  jid: string, rawLower: string,
  state: FlightConversationState,
): Promise<boolean> {
  const YES = ["sí", "si", "yes", "confirmar", "confirmo", "ok", "dale", "listo", "1"];
  const NO  = ["no", "cambiar", "editar", "volver", "2"];
  if (YES.includes(rawLower)) {
    flightConvState.delete(jid);
    await executeFlightSearch(
      sock, jid,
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
    flightConvState.set(jid, state);
    await sock.sendMessage(jid, { text: "↩️ Empezando de nuevo.\n\n¿De qué ciudad sales?" });
  } else {
    await sock.sendMessage(jid, {
      text: "Responde *1* (sí), *2* (no) o *0* (cancelar).",
    });
  }
  return true;
}

export async function handleFlightConversation(
  sock: WASocket,
  jid: string, rawText: string, rawLower: string,
): Promise<boolean> {
  const state = flightConvState.get(jid);
  if (!state) return false;
  if (Date.now() - state.startedAt > FLIGHT_CONV_TIMEOUT_MS) {
    flightConvState.delete(jid);
    await sock.sendMessage(jid, {
      text: "⏱️ Búsqueda cancelada por inactividad. Escribe *nueva busqueda* para intentar de nuevo.",
    });
    return true;
  }
  if (["cancelar", "cancel", "salir", "0"].includes(rawLower)) {
    flightConvState.delete(jid);
    await sock.sendMessage(jid, { text: "❌ Búsqueda cancelada." });
    return true;
  }
  switch (state.step) {
    case "origin":      return convStepCity(sock, jid, rawText, state, true);
    case "destination": return convStepCity(sock, jid, rawText, state, false);
    case "departure":   return convStepDate(sock, jid, rawText, state, true);
    case "return":      return convStepDate(sock, jid, rawText, state, false);
    case "confirm":     return convStepConfirm(sock, jid, rawLower, state);
    default:            return false;
  }
}

// ─── Flight command handler ───────────────────────────────────────────────────

export async function handleFlightCommand(sock: WASocket, jid: string, rawText: string, rawLower: string, inVuelosMode = false): Promise<boolean> {
  const hasSlash = rawLower.startsWith("/");
  const cmdText = hasSlash ? rawLower.slice(1) : rawLower;
  const cmdActive = hasSlash || inVuelosMode;

  const flightTriggers = ["buscar vuelo", "busca vuelo", "busca vuelos", "buscar vuelos", "vuelos de ", "vuelo de "];
  if (flightTriggers.some(t => rawLower.startsWith(t))) {
    const parsed = parseFlightRequest(rawText);
    if (!parsed) {
      if (inVuelosMode) {
        await startFlightConversation(sock, jid);
      } else {
        await sock.sendMessage(jid, {
          text: "✈️ No pude entender la búsqueda. Usa el formato:\n\n*busca vuelos MDE CTG 2026-06-05 2026-06-07*\n\no en español:\n*busca vuelos de Medellín a Cartagena del 5 de junio al 7 de junio*",
        });
      }
      return true;
    }
    await executeFlightSearch(
      sock, jid,
      parsed.origin, parsed.origin,
      parsed.destination, parsed.destination,
      parsed.departure, parsed.returnDate,
    );
    return true;
  }

  if (!cmdActive) return false;

  const verMatch = cmdText.match(/^ver_vuelos\s+(\d+)$/);
  if (verMatch) {
    const searchId = verMatch[1];
    try {
      const res = await axios.get(`${FLIGHTS_BACKEND_URL}/api/flights/results/${searchId}`, { headers: apiHeaders() });
      await sock.sendMessage(jid, { text: formatFlightResults(res.data) });
    } catch {
      await sock.sendMessage(jid, { text: `❌ No se encontró la búsqueda #${searchId}.` });
    }
    return true;
  }

  const histMatch = cmdText.match(/^historial_vuelos\s+(\d+)$/);
  if (histMatch) {
    const searchId = histMatch[1];
    try {
      const res = await axios.get(`${FLIGHTS_BACKEND_URL}/api/flights/recommendations/${searchId}`, { headers: apiHeaders() });
      const recs: any[] = res.data.recommendations || [];
      if (!recs.length) {
        await sock.sendMessage(jid, { text: `📊 Sin recomendados aún para búsqueda #${searchId}.` });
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
      await sock.sendMessage(jid, { text: lines.join("\n") });
    } catch {
      await sock.sendMessage(jid, { text: `❌ Error obteniendo historial #${searchId}.` });
    }
    return true;
  }

  if (cmdText === "mis_vuelos") {
    try {
      const res = await axios.get(`${FLIGHTS_BACKEND_URL}/api/flights/search`, {
        params: { user_id: jid },
        headers: apiHeaders(),
      });
      const searches: any[] = res.data || [];
      if (!searches.length) {
        await sock.sendMessage(jid, {
          text: "✈️ No tienes búsquedas activas.\n\nEscribe *nueva busqueda* para iniciar una.",
        });
        return true;
      }
      const lines = [`✈️ *TUS BÚSQUEDAS ACTIVAS (${searches.length}):*\n`];
      searches.forEach((s: any) => {
        lines.push(`• #${s.id}: ${s.origin} → ${s.destination} (${s.departure_date} - ${s.return_date})`);
        lines.push(`  Ver: *ver_vuelos ${s.id}* | Borrar: *limpiar_vuelo ${s.id}*`);
      });
      await sock.sendMessage(jid, { text: lines.join("\n") });
    } catch {
      await sock.sendMessage(jid, { text: "❌ Error listando búsquedas." });
    }
    return true;
  }

  const limpiarMatch = cmdText.match(/^limpiar_vuelo\s+(\d+)$/);
  if (limpiarMatch) {
    const searchId = limpiarMatch[1];
    try {
      await axios.delete(`${FLIGHTS_BACKEND_URL}/api/flights/search/${searchId}`, { headers: apiHeaders() });
      await sock.sendMessage(jid, {
        text: `✅ Búsqueda #${searchId} eliminada.\n\nEscribe *nueva busqueda* para iniciar otra.`,
      });
    } catch {
      await sock.sendMessage(jid, { text: `❌ Error al eliminar búsqueda #${searchId}.` });
    }
    return true;
  }

  if (cmdText === "reset_vuelos") {
    try {
      const res = await axios.delete(`${FLIGHTS_BACKEND_URL}/api/flights/search/all`, {
        params: { user_id: jid },
        headers: apiHeaders(),
      });
      await sock.sendMessage(jid, {
        text: `🗑 ${res.data.count || 0} búsqueda(s) eliminadas.`,
      });
      if (inVuelosMode) {
        flightConvState.delete(jid);
        userMode.set(jid, "agent");
        await sock.sendMessage(jid, { text: "🤖 Modo asistente activado." });
        await dockerAction("stop", FLIGHTS_CONTAINER);
      }
    } catch {
      await sock.sendMessage(jid, { text: "❌ Error al limpiar búsquedas." });
    }
    return true;
  }

  return false;
}

// ─── Container auto-management ────────────────────────────────────────────────

export async function hasActiveFlightSearches(): Promise<boolean> {
  const redisLib = (() => { try { return require("redis"); } catch { return null; } })();
  if (!redisLib) return false;
  const client = redisLib.createClient({ url: REDIS_URL });
  try {
    await client.connect();
    const val = await client.get("flights:has_active_searches");
    await client.disconnect();
    return val === "1";
  } catch {
    return false;
  }
}

let flightScrapingStarted = false;

export function scheduleFlightsScraping(sock: WASocket): void {
  if (flightScrapingStarted) return;
  flightScrapingStarted = true;
  try {
    const cron = require("node-cron");
    cron.schedule("58 1,4,7,10,13,16,19,22 * * *", async () => {
      const active = await hasActiveFlightSearches();
      if (active) {
        console.log("[FLIGHTS CRON] Despertando flights-backend para scraping...");
        await dockerAction("start", FLIGHTS_CONTAINER);
      } else {
        console.log("[FLIGHTS CRON] Sin búsquedas activas, container no necesario.");
      }
    }, { timezone: "America/Bogota" });
    cron.schedule("15 2,5,8,11,14,17,20,23 * * *", async () => {
      const anyInVuelosMode = [...userMode.values()].some(m => m === "vuelos");
      if (!anyInVuelosMode) {
        console.log("[FLIGHTS CRON] Durmiendo flights-backend...");
        await dockerAction("stop", FLIGHTS_CONTAINER);
      } else {
        console.log("[FLIGHTS CRON] Usuario en modo vuelos, container permanece activo.");
      }
    }, { timezone: "America/Bogota" });
    console.log("[FLIGHTS CRON] Jobs registrados: wake 1:58,4:58... | sleep 2:15,5:15...");
  } catch {
    console.warn("[FLIGHTS CRON] node-cron no disponible — scheduling de vuelos no activo.");
  }
}

export function startFlightNotificationsListener(sock: WASocket): void {
  const redisLib = (() => {
    try { return require("redis"); } catch { return null; }
  })();

  if (!redisLib) {
    console.warn("[FLIGHTS] redis npm not installed — notifications disabled.");
    return;
  }

  const client = redisLib.createClient({ url: REDIS_URL });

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

          if (userId && message && sock) {
            await sock.sendMessage(userId, { text: message });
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
