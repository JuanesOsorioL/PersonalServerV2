import axios from "axios";
import { WASocket } from "@whiskeysockets/baileys";

const AGENT_BACKEND_URL  = process.env.AGENT_BACKEND_URL  || "http://admin-agent-backend:8002";
const INTERNAL_API_KEY   = process.env.INTERNAL_API_KEY   || "";

export async function handleAgentMessage(sock: WASocket, jid: string, rawText: string): Promise<void> {
  if (!rawText.trim()) return;
  try {
    const res = await axios.post(`${AGENT_BACKEND_URL}/api/chat`, null, {
      params: { message: rawText, user_id: jid },
      headers: { "X-API-Key": INTERNAL_API_KEY },
    });
    await sock.sendMessage(jid, { text: res.data.response });
  } catch {
    await sock.sendMessage(jid, { text: "❌ Error con el asistente. Intenta de nuevo." });
  }
}

export { AGENT_BACKEND_URL };
