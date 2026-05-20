from fastapi import FastAPI
import httpx
import os

app = FastAPI(title="Admin Agent Backend")

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")

SYSTEM_PROMPT = """Eres un asistente personal inteligente llamado Jarvis.
Responde siempre en español, de forma concisa y útil.
Ayudas con tareas del hogar, preguntas generales y lo que el usuario necesite."""


@app.post("/api/chat")
async def chat(message: str, user_id: str):
    if not GROQ_API_KEY:
        return {"response": "❌ GROQ_API_KEY no configurada."}

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                json={
                    "model": "llama-3.3-70b-versatile",
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": message},
                    ],
                    "max_tokens": 500,
                    "temperature": 0.7,
                },
            )
        if r.status_code == 200:
            return {"response": r.json()["choices"][0]["message"]["content"].strip()}

        return {"response": f"❌ Error Groq: {r.status_code}"}

    except Exception as e:
        print(f"Error: {e}")
        return {"response": "❌ No pude procesar tu mensaje. Intenta de nuevo."}


@app.get("/health")
async def health():
    return {"status": "ok"}
