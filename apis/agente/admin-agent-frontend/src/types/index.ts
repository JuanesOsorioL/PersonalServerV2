// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface PriceExtractResponse {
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

export interface SessionProduct {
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

export type SessionEditField = "nombre" | "precio" | "descuento" | null;

export interface ActiveSession {
  session_id: number;
  store: string;
  products: SessionProduct[];
  viewingProduct?: number;
  editingSessionField?: SessionEditField;
  reviewingExpired?: boolean;
}

export interface SessionEndResponse {
  success: boolean;
  updated_count: number;
  total_count: number;
  unverified: string[];
  expired_products: SessionProduct[];
}

export interface EditableData {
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

export type EditingField = "price" | "discount" | "product" | "barcode" | "store" | "promo_date" | null;

export interface PendingConfirmation {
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

export interface FlightConversationState {
  step: "origin" | "destination" | "departure" | "return" | "confirm";
  origin?: string;
  originDisplay?: string;
  destination?: string;
  destinationDisplay?: string;
  departure?: string;
  returnDate?: string;
  startedAt: number;
}

export function extractableToEditable(r: PriceExtractResponse): EditableData {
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
