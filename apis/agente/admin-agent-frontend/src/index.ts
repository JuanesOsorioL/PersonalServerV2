import { WhatsAppHandler } from "./whatsapp_handler";

async function main() {
    const handler = new WhatsAppHandler();
    handler.initSocket();
}

main().catch((err) => {
    console.error("❌ Error en la función principal:", err);
    process.exit(1);
});
