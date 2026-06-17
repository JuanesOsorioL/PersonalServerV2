import { ActiveSession, PendingConfirmation, FlightConversationState } from "../types";

export const userMode = new Map<string, "agent" | "supermercado" | "vuelos">();
export const pendingConfirmations = new Map<string, PendingConfirmation>();
export const activeSessions = new Map<string, ActiveSession>();
export const shoppingListMode = new Map<string, string[]>();
export const flightConvState = new Map<string, FlightConversationState>();
