export function numEmoji(n: number): string {
  const e = ["1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣","🔟"];
  return n >= 1 && n <= 10 ? e[n - 1] : `${n}.`;
}

export function formatPrice(price: number | undefined): string {
  if (!price) return "No detectado";
  return `$${price.toLocaleString("es-CO")}`;
}

export function parseIntent(text: string): { intent: string; query: string; store?: string } {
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
