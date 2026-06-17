export const STORE_ALIASES: Record<string, string> = {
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

export function detectStore(text: string): string | null {
  const t = text.toLowerCase().trim();
  for (const [alias, canonical] of Object.entries(STORE_ALIASES)) {
    if (t.includes(alias)) return canonical;
  }
  return null;
}

export function detectStoreArrival(text: string): string | null {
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

export function extractStore(text: string): string {
  const t = (text || "").trim().toLowerCase();
  const m = t.match(/store\s*:\s*([a-z0-9_-]+)/i);
  if (m?.[1]) return STORE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase();

  const first = t.split(/\s+/)[0];
  if (first && STORE_ALIASES[first]) return STORE_ALIASES[first];

  return "desconocido";
}
