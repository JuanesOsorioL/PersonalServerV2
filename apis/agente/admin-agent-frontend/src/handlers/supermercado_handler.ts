import P from "pino";
import { WASocket, downloadMediaMessage } from "@whiskeysockets/baileys";
import { createWriteStream, existsSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

import {
  PriceExtractResponse,
  SessionProduct,
  ActiveSession,
  SessionEndResponse,
  EditableData,
  EditingField,
  PendingConfirmation,
  extractableToEditable,
} from "../types";
import {
  pendingConfirmations,
  activeSessions,
  shoppingListMode,
} from "../state/conversation_state";
import { STORE_ALIASES, detectStoreArrival, extractStore } from "../utils/stores";
import { numEmoji, formatPrice, parseIntent } from "../utils/formatters";

const BACKEND_BASE_URL = process.env.SUPERMERCADO_BACKEND_URL || "http://supermercado-backend:8000";
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || "";

// ─── Local helpers ──────────────────────────────────────────────────────────

function fileToBase64(path: string): string {
  return readFileSync(path).toString("base64");
}

async function callBackend(endpoint: string, payload: any, method: string = "POST"): Promise<any> {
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

function downloadAndSaveMedia(stream: any, filepath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const writeStream = createWriteStream(filepath);
    stream.pipe(writeStream);
    writeStream.on("finish", resolve);
    writeStream.on("error", reject);
  });
}

async function safeReply(sock: WASocket, jid: string, text: string): Promise<void> {
  await sock.sendMessage(jid, { text });
}

// ─── Session flow ────────────────────────────────────────────────────────────

export async function handleStoreArrival(sock: WASocket, jid: string, store: string): Promise<void> {
  try {
    const result = await callBackend("/api/session/start", {
      user_id: jid,
      store,
    });

    const session: ActiveSession = {
      session_id: result.session_id,
      store: result.store,
      products: result.products || [],
    };
    activeSessions.set(jid, session);
    await sendSessionProductList(sock, jid, session);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error iniciando sesión: ${err?.message || "fallo desconocido"}`);
  }
}

export async function sendSessionProductList(sock: WASocket, jid: string, session: ActiveSession): Promise<void> {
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
    await safeReply(sock, jid, msg);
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
  await safeReply(sock, jid, msg);
}

export async function sendProductDetailView(sock: WASocket, jid: string, session: ActiveSession, product: SessionProduct): Promise<void> {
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
  await safeReply(sock, jid, msg);
}

export async function handleProductDetailDigit(sock: WASocket, jid: string, session: ActiveSession, digit: number): Promise<void> {
  if (digit === 5) {
    session.viewingProduct = undefined;
    session.editingSessionField = undefined;
    await sendSessionProductList(sock, jid, session);
    return;
  }
  if (digit === 4) {
    const product = session.products.find(p => p.position === session.viewingProduct);
    if (!product) return;
    try {
      await callBackend("/api/price/confirm", {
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
          activeSessions.delete(jid);
          await safeReply(sock, jid, "✅ Todos los descuentos verificados. ¡Hasta luego!");
        } else {
          await sendSessionProductList(sock, jid, session);
        }
      } else {
        await sendProductDetailView(sock, jid, session, product);
      }
    } catch (err: any) {
      await safeReply(sock, jid, `❌ Error: ${err?.message}`);
    }
    return;
  }

  const fieldMap: Record<number, "nombre" | "precio" | "descuento"> = { 1: "nombre", 2: "precio", 3: "descuento" };
  const field = fieldMap[digit];
  if (!field) return;

  session.editingSessionField = field;
  const prompts: Record<string, string> = {
    nombre: "¿Cuál es el nombre?",
    precio: "¿Cuál es el precio?",
    descuento: "¿Cuál es el precio con descuento?",
  };
  await safeReply(sock, jid, prompts[field]);
}

export async function handleSessionFieldInput(sock: WASocket, jid: string, text: string, session: ActiveSession): Promise<void> {
  const field = session.editingSessionField!;
  session.editingSessionField = null;

  const product = session.products.find(p => p.position === session.viewingProduct);
  if (!product) {
    session.viewingProduct = undefined;
    await sendSessionProductList(sock, jid, session);
    return;
  }

  const t = text.trim();
  const payload: Record<string, any> = { observation_id: product.observation_id, user_id: jid };

  switch (field) {
    case "nombre": {
      if (t.length < 2) {
        await safeReply(sock, jid, "❌ Nombre muy corto.");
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
        await safeReply(sock, jid, "❌ Precio inválido.");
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
        await safeReply(sock, jid, "❌ Precio inválido.");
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
    await callBackend("/api/price/confirm", payload);
    await sendProductDetailView(sock, jid, session, product);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleSessionEnd(sock: WASocket, jid: string): Promise<void> {
  const session = activeSessions.get(jid);
  if (!session) {
    await safeReply(sock, jid, "No tienes una sesión activa.");
    return;
  }

  try {
    const result = await callBackend("/api/session/end", {
      session_id: session.session_id,
      user_id: jid,
    }) as SessionEndResponse;

    const summary = `✅ *Sesión ${session.store.toUpperCase()} cerrada.*\nActualizaste ${result.updated_count} de ${result.total_count} productos.`;
    await safeReply(sock, jid, summary);

    if (result.expired_products && result.expired_products.length > 0) {
      const reviewSession: ActiveSession = {
        session_id: session.session_id,
        store: session.store,
        products: result.expired_products,
        reviewingExpired: true,
      };
      activeSessions.set(jid, reviewSession);
      await sendSessionProductList(sock, jid, reviewSession);
    } else {
      activeSessions.delete(jid);
    }
  } catch (err: any) {
    activeSessions.delete(jid);
    await safeReply(sock, jid, `✅ Sesión cerrada.`);
  }
}

// ─── Barcode conflict resolution ─────────────────────────────────────────────

export async function sendBarcodeSelectionMenu(sock: WASocket, jid: string, pending: PendingConfirmation): Promise<void> {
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
  await safeReply(sock, jid, msg);
}

export async function handleBarcodeSelection(sock: WASocket, jid: string, digit: number, pending: PendingConfirmation): Promise<void> {
  const [bLlm, bOcr] = pending.barcodeOptions ?? [];

  pending.awaitingBarcodeSelection = false;
  pending.barcodeOptions = undefined;

  if (digit === 1 || digit === 2) {
    const chosen = digit === 1 ? bLlm : bOcr;
    pending.currentData.barcode = chosen ?? undefined;
    if (chosen) {
      await patchConfirmation(sock, jid, pending, { confirmed_barcode: chosen });
    }
    await sendEditMenu(sock, jid, pending);
  } else {
    pending.editingField = "barcode";
    const key = await safeReplyWithKey(sock, jid, buildPromptForField(pending));
    pending.lastPromptMsgKey = key;
  }
}

// ─── Image message ───────────────────────────────────────────────────────────

export async function handleImageMessage(sock: WASocket, jid: string, msg: any, caption: string): Promise<void> {
  const mime_type = msg.message.imageMessage.mimetype || "image/jpeg";
  const ext = mime_type.split("/")[1] || "jpg";
  const filename = join(tmpdir(), `img-${Date.now()}.${ext}`);

  try {
    const stream = await downloadMediaMessage(
      msg, "stream", {},
      { logger: P({ level: "silent" }), reuploadRequest: sock.updateMediaMessage }
    );
    await downloadAndSaveMedia(stream, filename);

    const captionStore = extractStore(caption);
    const store = captionStore !== "desconocido" ? captionStore : undefined;

    const payload = {
      user_id: jid,
      store,
      message: caption || null,
      mime_type,
      file_base64: fileToBase64(filename),
    };

    const result: PriceExtractResponse = await callBackend("/api/price/extract", payload);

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
      pendingConfirmations.set(jid, pending);
      if (pending.awaitingBarcodeSelection) {
        await sendBarcodeSelectionMenu(sock, jid, pending);
      } else {
        await sendEditMenu(sock, jid, pending);
      }
    } else {
      await safeReply(sock, jid, buildEditableResultMessage(result));
    }
  } finally {
    if (filename && existsSync(filename)) {
      try { unlinkSync(filename); } catch {}
    }
  }
}

// ─── Text message (supermercado router) ─────────────────────────────────────

export async function handleSupermercadoText(sock: WASocket, jid: string, text: string): Promise<void> {
  const pendingEdit = pendingConfirmations.get(jid);
  if (pendingEdit) {
    if (pendingEdit.awaitingBarcodeSelection) {
      const dm = text.trim().match(/^([123])$/);
      if (dm) {
        await handleBarcodeSelection(sock, jid, parseInt(dm[1], 10), pendingEdit);
      } else {
        await safeReply(sock, jid, "Escribe *1*, *2* o *3* para elegir el código.");
      }
      return;
    }
    if (pendingEdit.editingField !== null) {
      await handleEditStep(sock, jid, text);
      return;
    }
    const digitMatch = text.trim().match(/^([1-9])$/);
    if (digitMatch) {
      await handleTextMenuDigit(sock, jid, parseInt(digitMatch[1], 10), pendingEdit);
      return;
    }
  }

  if (shoppingListMode.has(jid) && !activeSessions.has(jid)) {
    const listItems = shoppingListMode.get(jid)!;
    const dList = text.trim().match(/^(\d{1,2})$/);
    if (dList) {
      const num = parseInt(dList[1], 10);
      const clearNum = listItems.length + 1;
      if (num === clearNum) {
        shoppingListMode.delete(jid);
        await handleListClear(sock, jid);
        return;
      }
      if (num >= 1 && num <= listItems.length) {
        const removed = listItems[num - 1];
        try {
          await callBackend("/api/shopping/list/remove", { user_id: jid, product: removed });
        } catch (_) {}
        listItems.splice(num - 1, 1);
        if (listItems.length === 0) {
          shoppingListMode.delete(jid);
          await safeReply(sock, jid, "✅ Lista vacía.");
        } else {
          shoppingListMode.delete(jid);
          await handleListGet(sock, jid);
        }
        return;
      }
    }
    shoppingListMode.delete(jid);
  }

  const session = activeSessions.get(jid);
  if (session) {
    if (session.editingSessionField) {
      await handleSessionFieldInput(sock, jid, text, session);
      return;
    }
    if (session.reviewingExpired && /^(listo|fin|terminé|termine|sali|salí|cerrar)$/i.test(text.trim())) {
      activeSessions.delete(jid);
      await safeReply(sock, jid, "👍 Revisión finalizada.");
      return;
    }
    if (session.viewingProduct !== undefined) {
      const d = text.trim().match(/^([1-5])$/);
      if (d) {
        await handleProductDetailDigit(sock, jid, session, parseInt(d[1], 10));
        return;
      }
    } else {
      const d = text.trim().match(/^(\d{1,2})$/);
      if (d) {
        const num = parseInt(d[1], 10);
        const product = session.products.find(p => p.position === num);
        if (product) {
          session.viewingProduct = num;
          await sendProductDetailView(sock, jid, session, product);
          return;
        }
      }
    }
  }

  const arrivalStore = detectStoreArrival(text);
  if (arrivalStore) {
    await handleStoreArrival(sock, jid, arrivalStore);
    return;
  }

  const { intent, query } = parseIntent(text);

  switch (intent) {
    case "session_end":
      await handleSessionEnd(sock, jid);
      break;
    case "ver_productos":
      await handleVerProductos(sock, jid);
      break;
    case "shopping_recommend":
      await handleShoppingRecommend(sock, jid);
      break;
    case "list_add":
      await handleListAdd(sock, jid, query);
      break;
    case "list_remove":
      await handleListRemove(sock, jid, query);
      break;
    case "list_get":
      await handleListGet(sock, jid);
      break;
    case "list_clear":
      await handleListClear(sock, jid);
      break;
    case "help":
      await safeReply(sock, jid, getHelpMessage());
      break;
    case "search":
      await handleSearch(sock, jid, query);
      break;
    case "compare":
      await handleCompare(sock, jid, query);
      break;
    case "cheapest":
      await handleCheapest(sock, jid, query);
      break;
    case "confirm_yes":
      await handleConfirmYes(sock, jid);
      break;
    case "confirm_no":
      await handleConfirmNo(sock, jid);
      break;
    case "confirm_price":
      await handleConfirmPrice(sock, jid, query);
      break;
    case "edit_price":
      await handleEditPrice(sock, jid, query);
      break;
    case "edit_product":
      await handleEditProduct(sock, jid, query);
      break;
    case "edit_both":
      await handleEditBoth(sock, jid, query);
      break;
    case "edit_barcode":
      await handleEditField(sock, jid, { confirmed_barcode: query });
      await safeReply(sock, jid, `✅ Código corregido a \`${query}\` y guardado en catálogo.`);
      break;
    case "edit_store":
      await handleEditField(sock, jid, { confirmed_store: query.toLowerCase() });
      await safeReply(sock, jid, `✅ Tienda corregida a *${query.toUpperCase()}*.`);
      break;
    case "edit_discount":
      await handleEditField(sock, jid, {
        confirmed_has_discount: true,
        confirmed_discounted_price: parseInt(query, 10),
      });
      await safeReply(sock, jid, `✅ Descuento registrado: precio con descuento ${formatPrice(parseInt(query, 10))}.`);
      break;
    case "edit_no_discount":
      await handleEditField(sock, jid, { confirmed_has_discount: false });
      await safeReply(sock, jid, `✅ Marcado sin descuento.`);
      break;
    case "edit_volume":
      await handleEditField(sock, jid, { confirmed_volume_ml: parseInt(query, 10) });
      await safeReply(sock, jid, `✅ Volumen corregido a ${query} ML.`);
      break;
    case "stats":
      await handleStats(sock, jid);
      break;
    case "admin_clear":
      await handleAdminClear(sock, jid);
      break;
    case "admin_catalog":
      await handleAdminCatalog(sock, jid);
      break;
    default:
      if (pendingConfirmations.has(jid)) {
        await handleConfirmText(sock, jid, text);
      } else if (session) {
        await safeReply(sock, jid,
          `Sesión activa en *${session.store.toUpperCase()}*.\n` +
          `Escribe un número para ver un producto o *listo* para terminar.`
        );
      } else {
        await safeReply(sock, jid, getHelpMessage());
      }
  }
}

// ─── Shopping list handlers ──────────────────────────────────────────────────

export async function handleShoppingRecommend(sock: WASocket, jid: string): Promise<void> {
  try {
    const url = `/api/shopping/recommend?user_id=${encodeURIComponent(jid)}`;
    const result = await callBackend(url, null, "GET");

    if (!result.items || result.items.length === 0) {
      await safeReply(sock, jid,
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

    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleListAdd(sock: WASocket, jid: string, query: string): Promise<void> {
  if (!query) {
    await safeReply(sock, jid, "¿Qué productos quieres agregar?\nEjemplo: *agregar leche, arroz, aceite*");
    return;
  }

  const products = query.split(/[,;]+/).map(p => p.trim()).filter(Boolean);

  try {
    await callBackend("/api/shopping/list/add", { user_id: jid, products });
    await safeReply(sock, jid, `✅ Agregué ${products.length} producto(s) a tu lista:\n${products.map(p => `• ${p}`).join("\n")}`);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleListRemove(sock: WASocket, jid: string, query: string): Promise<void> {
  if (!query) {
    await safeReply(sock, jid, "¿Qué producto quieres quitar? Ejemplo: *quitar leche*");
    return;
  }

  try {
    await callBackend("/api/shopping/list/remove", { user_id: jid, product: query });
    await safeReply(sock, jid, `✅ Eliminé *${query}* de tu lista.`);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleListGet(sock: WASocket, jid: string): Promise<void> {
  try {
    const url = `/api/shopping/list?user_id=${encodeURIComponent(jid)}`;
    const result = await callBackend(url, null, "GET");

    if (!result.products || result.products.length === 0) {
      await safeReply(sock, jid,
        `Tu lista de compras está vacía.\n` +
        `Agrega con: *agregar leche, arroz, aceite*`
      );
      return;
    }

    const items = result.products as string[];
    shoppingListMode.set(jid, [...items]);

    const clearNum = items.length + 1;
    let msg = `📋 *Tu lista de compras — ${result.count} item${result.count !== 1 ? "s" : ""}*\n\n`;
    items.forEach((p: string, i: number) => {
      msg += `${numEmoji(i + 1)} ${p.toUpperCase()}\n`;
    });
    msg += `${numEmoji(clearNum)} 🗑️ Limpiar toda la lista\n`;
    msg += `\nEscribe un número para eliminar.\n`;
    msg += `*quiero mercar* para ver precios.`;
    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleListClear(sock: WASocket, jid: string): Promise<void> {
  try {
    await callBackend("/api/shopping/list/clear", { user_id: jid });
    shoppingListMode.delete(jid);
    await safeReply(sock, jid, "✅ Lista de compras limpiada.");
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleVerProductos(sock: WASocket, jid: string): Promise<void> {
  const session = activeSessions.get(jid);
  try {
    const result = await callBackend(
      `/api/price/all-products?user_id=${encodeURIComponent(jid)}`,
      null, "GET"
    );
    let grouped: Record<string, any[]> = (result?.stores as Record<string, any[]>) ?? {};

    if (session && Object.keys(grouped).length > 1) {
      const storeData = grouped[session.store];
      if (storeData) grouped = { [session.store]: storeData };
    }

    if (!Object.keys(grouped).length) {
      await safeReply(sock, jid, "No tienes productos registrados aún.\nEnvía fotos de etiquetas para empezar.");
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

    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

// ─── Search / compare handlers ───────────────────────────────────────────────

export async function handleSearch(sock: WASocket, jid: string, query: string): Promise<void> {
  if (!query) {
    await safeReply(sock, jid, "🔍 ¿Qué producto quieres buscar?\nEjemplo: *buscar leche alquería*");
    return;
  }
  try {
    const result = await callBackend("/api/price/search", { user_id: jid, query, limit: 5 });

    if (!result.results?.length) {
      await safeReply(sock, jid, `❌ No encontré "${query}" en la base de datos.`);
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
    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error buscando: ${err?.message}`);
  }
}

export async function handleCompare(sock: WASocket, jid: string, query: string): Promise<void> {
  if (!query) {
    await safeReply(sock, jid, "📊 Ejemplo: *comparar leche alquería*");
    return;
  }
  try {
    const result = await callBackend("/api/price/compare", { user_id: jid, product_name: query });

    if (!result.stores?.length) {
      await safeReply(sock, jid, `❌ No encontré "${query}" en múltiples tiendas.`);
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
    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error comparando: ${err?.message}`);
  }
}

export async function handleCheapest(sock: WASocket, jid: string, query: string): Promise<void> {
  if (!query) {
    await safeReply(sock, jid, "💰 Ejemplo: *más barato leche*");
    return;
  }
  try {
    const url = `/api/price/cheapest?product=${encodeURIComponent(query)}`;
    const result = await callBackend(url, null, "GET");

    if (!result.found) {
      await safeReply(sock, jid, `❌ No encontré "${query}" en la base de datos.`);
      return;
    }

    let msg = `💰 *Mejor precio:*\n\n📦 ${result.product}\n🏪 ${result.store}\n`;
    if (result.has_discount && result.discounted_price) {
      msg += `💲 ${formatPrice(result.discounted_price)} ⚡ (antes ${formatPrice(result.price)})`;
    } else {
      msg += `💲 ${formatPrice(result.price)}`;
    }
    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

// ─── Confirmation handlers ───────────────────────────────────────────────────

export async function handleEditField(sock: WASocket, jid: string, fields: Record<string, any>): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
  try {
    await callBackend("/api/price/confirm", {
      observation_id: pending.observation_id,
      user_id: jid,
      confirmed_barcode: pending.extracted.barcode,
      ...fields,
    });
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleEditPrice(sock: WASocket, jid: string, priceStr: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
  const price = parseInt(priceStr, 10);
  if (isNaN(price) || price < 100) {
    await safeReply(sock, jid, "❌ Precio inválido. Ejemplo: *precio 43100*"); return;
  }
  await handleEditField(sock, jid, { confirmed_price: price });
  await safeReply(sock, jid, `✅ Precio → ${formatPrice(price)}. Sigue corrigiendo o di *si* para guardar.`);
}

export async function handleEditProduct(sock: WASocket, jid: string, productName: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
  if (!productName || productName.length < 2) {
    await safeReply(sock, jid, "❌ Nombre muy corto. Ejemplo: *producto Alquería Sixpack 1800ml*"); return;
  }
  const name = productName.toUpperCase();
  await handleEditField(sock, jid, { confirmed_product: name });
  await safeReply(sock, jid, `✅ Producto → "${name}" 📚. Sigue corrigiendo o di *si*.`);
}

export async function handleEditBoth(sock: WASocket, jid: string, query: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
  const [priceStr, productName] = query.split("|");
  const price = parseInt(priceStr, 10);
  if (isNaN(price) || price < 100 || !productName) {
    await safeReply(sock, jid, "❌ Formato: *precio 43100 producto Alquería Sixpack*"); return;
  }
  const name = productName.toUpperCase();
  await handleEditField(sock, jid, { confirmed_price: price, confirmed_product: name });
  await safeReply(sock, jid, `✅ Precio → ${formatPrice(price)} | Producto → "${name}" 📚. Di *si* para guardar.`);
}

export async function handleConfirmYes(sock: WASocket, jid: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente por confirmar."); return; }
  try {
    await callBackend("/api/price/confirm", {
      observation_id: pending.observation_id,
      user_id: jid,
      confirmed_barcode: pending.extracted.barcode,
    });
    pendingConfirmations.delete(jid);
    const barcode = pending.extracted.barcode;
    await safeReply(sock, jid,
      `✅ *Guardado.*` +
      (barcode ? `\n📚 Código ${barcode} en catálogo para próximas fotos.` : "")
    );
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error confirmando: ${err?.message}`);
  }
}

export async function handleConfirmNo(sock: WASocket, jid: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente."); return; }
  pendingConfirmations.delete(jid);
  await safeReply(sock, jid, "❌ Cancelado. Puedes enviar otra foto.");
}

export async function handleConfirmPrice(sock: WASocket, jid: string, priceStr: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) { await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta."); return; }
  const price = parseInt(priceStr, 10);
  if (isNaN(price) || price < 100) {
    await safeReply(sock, jid, "❌ Precio inválido. Escribe el precio sin puntos.\nEjemplo: *35350*");
    return;
  }
  try {
    await callBackend("/api/price/confirm", { observation_id: pending.observation_id, user_id: jid, confirmed_price: price });
    pendingConfirmations.delete(jid);
    await safeReply(sock, jid, `✅ Precio corregido a ${formatPrice(price)} y guardado.`);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleConfirmText(sock: WASocket, jid: string, text: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending || !pending.fields.includes("product") || text.length <= 3) return;
  const name = text.toUpperCase();
  try {
    await callBackend("/api/price/confirm", { observation_id: pending.observation_id, user_id: jid, confirmed_product: name });
    pendingConfirmations.delete(jid);
    await safeReply(sock, jid, `✅ Producto actualizado a "${name}" y guardado.`);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleStats(sock: WASocket, jid: string): Promise<void> {
  await safeReply(sock, jid, "📊 *Estadísticas*\n\nFunción próximamente.");
}

export async function handleAdminClear(sock: WASocket, jid: string): Promise<void> {
  try {
    await callBackend("/api/admin/clear", {}, "DELETE");
    pendingConfirmations.clear();
    activeSessions.clear();
    await safeReply(sock, jid, "🗑️ *Todos los registros eliminados.*\nLa BD está limpia para volver a probar.");
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

export async function handleAdminCatalog(sock: WASocket, jid: string): Promise<void> {
  try {
    const result = await callBackend("/api/admin/catalog", null, "GET");
    if (!result.count) {
      await safeReply(sock, jid, "📚 El catálogo está vacío.\nGuarda productos enviando fotos y confirmando con *si*.");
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

    await safeReply(sock, jid, msg);
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error: ${err?.message}`);
  }
}

// ─── Interactive menu ────────────────────────────────────────────────────────

export async function sendEditMenu(sock: WASocket, jid: string, pending: PendingConfirmation): Promise<void> {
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
  await safeReply(sock, jid, msg);
}

export async function handleTextMenuDigit(sock: WASocket, jid: string, digit: number, pending: PendingConfirmation): Promise<void> {
  const withDiscount = pending.currentData.has_discount;
  const actionMap: Record<number, string> = withDiscount
    ? { 1: "save", 2: "price", 3: "discount", 4: "no_discount", 5: "promo_date", 6: "product", 7: "barcode", 8: "discard" }
    : { 1: "save", 2: "price", 3: "discount", 4: "product", 5: "barcode", 6: "discard" };

  const action = actionMap[digit];
  if (!action) return;

  if (action === "save") {
    await handleConfirmYesFromMenu(sock, jid, pending);
  } else if (action === "discard") {
    pendingConfirmations.delete(jid);
    await safeReply(sock, jid, "❌ Cancelado. Puedes enviar otra foto.");
  } else if (action === "no_discount") {
    pending.currentData.has_discount = false;
    pending.currentData.discounted_price = undefined;
    pending.currentData.original_price = undefined;
    await sendEditMenu(sock, jid, pending);
  } else {
    const field = action as EditingField;
    pending.editingField = field;
    const key = await safeReplyWithKey(sock, jid, buildPromptForField(pending));
    pending.lastPromptMsgKey = key;
  }
}

export function buildPromptForField(pending: PendingConfirmation): string {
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

export async function safeReplyWithKey(
  sock: WASocket,
  jid: string,
  text: string
): Promise<{ remoteJid: string; fromMe: boolean; id: string }> {
  const sent = await sock.sendMessage(jid, { text });
  return { remoteJid: jid, fromMe: true, id: sent!.key.id! };
}

export async function patchConfirmation(
  sock: WASocket,
  jid: string,
  pending: PendingConfirmation,
  fields: Record<string, any>
): Promise<void> {
  try {
    await callBackend("/api/price/confirm", {
      observation_id: pending.observation_id,
      user_id: jid,
      confirmed_barcode: pending.currentData.barcode ?? pending.extracted.barcode,
      ...fields,
    });
  } catch (err: any) {
    console.error("[patchConfirmation]", err?.message);
  }
}

export async function handleListSelection(sock: WASocket, jid: string, rowId: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending) {
    await safeReply(sock, jid, "No hay nada pendiente. Envía una foto de etiqueta.");
    return;
  }

  switch (rowId) {
    case "save":
      await handleConfirmYesFromMenu(sock, jid, pending);
      break;
    case "discard":
      pendingConfirmations.delete(jid);
      await safeReply(sock, jid, "❌ Cancelado. Puedes enviar otra foto.");
      break;
    case "no_discount":
      pending.currentData.has_discount = false;
      pending.currentData.discounted_price = undefined;
      pending.currentData.original_price = undefined;
      await sendEditMenu(sock, jid, pending);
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
      const key = await safeReplyWithKey(sock, jid, buildPromptForField(pending));
      pending.lastPromptMsgKey = key;
      break;
    }
    default:
      await safeReply(sock, jid, "Opción no reconocida.");
  }
}

export async function handleEditStep(sock: WASocket, jid: string, text: string): Promise<void> {
  const pending = pendingConfirmations.get(jid);
  if (!pending || pending.editingField === null) return;

  const field = pending.editingField;
  pending.editingField = null;
  pending.lastPromptMsgKey = undefined;

  const t = text.trim();

  const reEnter = async () => {
    pending.editingField = field;
    const key = await safeReplyWithKey(sock, jid, buildPromptForField(pending));
    pending.lastPromptMsgKey = key;
  };

  switch (field) {
    case "price": {
      const price = parseInt(t.replace(/[^\d]/g, ""), 10);
      if (isNaN(price) || price < 100) {
        await safeReply(sock, jid, "❌ Precio inválido. Escribe solo números, ej: *43100*");
        await reEnter(); return;
      }
      pending.currentData.price = price;
      break;
    }
    case "discount": {
      const dp = parseInt(t.replace(/[^\d]/g, ""), 10);
      if (isNaN(dp) || dp < 100) {
        await safeReply(sock, jid, "❌ Precio inválido. Escribe solo números, ej: *38000*");
        await reEnter(); return;
      }
      pending.currentData.has_discount = true;
      pending.currentData.original_price = pending.currentData.price;
      pending.currentData.discounted_price = dp;
      break;
    }
    case "product": {
      if (t.length < 2) {
        await safeReply(sock, jid, "❌ Nombre muy corto. Escribe el nombre completo del producto.");
        await reEnter(); return;
      }
      pending.currentData.product_raw = t.toUpperCase();
      break;
    }
    case "barcode": {
      if (!/^\d{8,14}$/.test(t)) {
        await safeReply(sock, jid, "❌ Código inválido. Debe tener entre 8 y 14 dígitos.");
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
        await safeReply(sock, jid, "❌ Formato inválido. Usa DD/MM/YYYY, ej: *30/05/2026*");
        await reEnter(); return;
      }
      pending.currentData.promo_end_date = t;
      break;
    }
  }

  await sendEditMenu(sock, jid, pending);
}

export async function handleConfirmYesFromMenu(sock: WASocket, jid: string, pending: PendingConfirmation): Promise<void> {
  try {
    const d = pending.currentData;
    await callBackend("/api/price/save", {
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
    pendingConfirmations.delete(jid);
    const barcode = d.barcode;
    await safeReply(
      sock, jid,
      `✅ *Guardado.*` +
      (barcode ? `\n📚 Código ${barcode} en catálogo para próximas fotos.` : "")
    );
  } catch (err: any) {
    await safeReply(sock, jid, `❌ Error guardando: ${err?.message}`);
  }
}

// ─── Message builders ────────────────────────────────────────────────────────

export function buildEditableResultMessage(result: PriceExtractResponse): string {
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

export function getHelpMessage(): string {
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
