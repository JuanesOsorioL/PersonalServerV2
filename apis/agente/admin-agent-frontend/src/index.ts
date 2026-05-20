import express from "express";
import { WhatsAppHandler } from "./whatsapp_handler";

const app = express();
app.use(express.json());

let whatsappHandler: WhatsAppHandler;

async function main() {
    whatsappHandler = new WhatsAppHandler();
    whatsappHandler.initSocket();

    // Webhook para WUD (notificaciones de actualizaciones disponibles)
    app.post("/webhook/wud", async (req, res) => {
        try {
            const { event, image, tag, registry } = req.body;
            const wudNumber = process.env.WUD_NOTIFICATION_NUMBER || "573174738789";

            if (!event) {
                return res.status(400).json({ error: "Missing event field" });
            }

            const message = `🐳 *Actualización disponible*\n\n📦 Imagen: ${image}\n🏷️ Nueva versión: ${tag}\n📚 Registry: ${registry}`;

            await whatsappHandler.sock?.sendMessage(wudNumber + "@s.whatsapp.net", {
                text: message,
            });

            res.json({ success: true, message: "Notification sent" });
        } catch (err) {
            console.error("❌ Error en webhook WUD:", err);
            res.status(500).json({ error: "Failed to send notification" });
        }
    });

    // Health check
    app.get("/health", (req, res) => {
        res.json({ status: "ok", bot: "running" });
    });

    const PORT = process.env.BOT_PORT || 3002;
    app.listen(PORT, () => {
        console.log(`✅ Express server escuchando en puerto ${PORT}`);
    });
}

main().catch((err) => {
    console.error("❌ Error en la función principal:", err);
    process.exit(1);
});
