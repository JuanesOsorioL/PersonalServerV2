from fastapi import FastAPI, Security, HTTPException, Depends
from fastapi.security.api_key import APIKeyHeader
import httpx
import redis
import json
import os
import asyncpg

app = FastAPI(title="Admin Agent Backend")

# ── API Key auth ──────────────────────────────────────
INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "")
api_key_header  = APIKeyHeader(name="X-API-Key", auto_error=False)

async def verify_api_key(key: str = Security(api_key_header)):
    if not INTERNAL_API_KEY or key != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="API Key inválida o ausente")

# ── Configuración ─────────────────────────────────────────
GROQ_API_KEY  = os.getenv("GROQ_API_KEY", "")
REDIS_URL     = os.getenv("REDIS_URL", "redis://redis:6379/0")
DATABASE_URL  = os.getenv("DATABASE_URL", "")

CHAT_TTL   = 7200  # 2 horas en segundos
MAX_TURNS  = 20    # máximo mensajes en historial conversacional

# ── Redis ─────────────────────────────────────────────────
r = redis.Redis.from_url(REDIS_URL, decode_responses=True)

# ── PostgreSQL ────────────────────────────────────────────
db_pool = None

@app.on_event("startup")
async def startup():
    global db_pool
    if DATABASE_URL:
        db_pool = await asyncpg.create_pool(DATABASE_URL)
        await init_db()

async def init_db():
    """Crea la tabla user_profiles si no existe."""
    async with db_pool.acquire() as conn:
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id      TEXT PRIMARY KEY,
                user_name    TEXT,
                bot_name     TEXT DEFAULT 'Jarvis',
                city         TEXT,
                preferences  TEXT,
                created_at   TIMESTAMP DEFAULT NOW(),
                updated_at   TIMESTAMP DEFAULT NOW()
            )
        """)

# ── Helpers de perfil ─────────────────────────────────────
async def get_profile(user_id: str) -> dict:
    """Obtiene el perfil persistente del usuario desde PostgreSQL."""
    if not db_pool:
        return {}
    async with db_pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT * FROM user_profiles WHERE user_id = $1", user_id
        )
        return dict(row) if row else {}

async def save_profile(user_id: str, field: str, value: str):
    """Guarda o actualiza un campo del perfil del usuario."""
    if not db_pool:
        return
    async with db_pool.acquire() as conn:
        await conn.execute(f"""
            INSERT INTO user_profiles (user_id, {field}, updated_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (user_id) DO UPDATE
            SET {field} = $2, updated_at = NOW()
        """, user_id, value)

def build_system_prompt(profile: dict) -> str:
    """Construye el system prompt dinámico con los datos del perfil."""
    bot_name  = profile.get("bot_name") or "Jarvis"
    user_name = profile.get("user_name")
    city      = profile.get("city")
    prefs     = profile.get("preferences")

    prompt = f"Eres un asistente personal inteligente llamado {bot_name}.\n"
    prompt += "Responde siempre en español, de forma concisa y útil.\n"
    prompt += "Ayudas con tareas del hogar, preguntas generales y lo que el usuario necesite.\n"

    if user_name:
        prompt += f"El usuario se llama {user_name}. Llámalo por su nombre ocasionalmente.\n"
    if city:
        prompt += f"El usuario vive en {city}.\n"
    if prefs:
        prompt += f"Preferencias del usuario: {prefs}\n"

    prompt += (
        "\nSi el usuario te dice su nombre, cómo llamarte, su ciudad u otras preferencias, "
        "responde confirmando y usa la herramienta update_profile para guardarlos. "
        "Ejemplo de frases que activan esto: 'me llamo X', 'llámame X', 'llámate X', 'vivo en X'."
    )

    return prompt

def detect_profile_update(message: str, response: str) -> dict | None:
    """
    Detecta si el usuario mencionó datos de perfil en su mensaje.
    Retorna un dict con los campos a actualizar o None.
    """
    updates = {}
    msg = message.lower()

    # Nombre del usuario
    for phrase in ["me llamo ", "llámame ", "mi nombre es ", "soy "]:
        if phrase in msg:
            name = msg.split(phrase)[-1].split()[0].strip(".,!?")
            if len(name) > 1:
                updates["user_name"] = name.capitalize()
                break

    # Nombre del bot
    for phrase in ["llámate ", "te llamas ", "tu nombre es "]:
        if phrase in msg:
            name = msg.split(phrase)[-1].split()[0].strip(".,!?")
            if len(name) > 1:
                updates["bot_name"] = name.capitalize()
                break

    # Ciudad
    for phrase in ["vivo en ", "soy de ", "estoy en "]:
        if phrase in msg:
            city = msg.split(phrase)[-1].split(".")[0].strip(".,!?").title()
            if len(city) > 2:
                updates["city"] = city
                break

    return updates if updates else None

# ── Helpers de historial ──────────────────────────────────
def get_history(user_id: str) -> list:
    data = r.get(f"chat:{user_id}")
    return json.loads(data) if data else []

def save_history(user_id: str, history: list):
    r.setex(f"chat:{user_id}", CHAT_TTL, json.dumps(history))

# ── Endpoints ─────────────────────────────────────────────
@app.post("/api/chat", dependencies=[Depends(verify_api_key)])
async def chat(message: str, user_id: str):
    if not GROQ_API_KEY:
        return {"response": "❌ GROQ_API_KEY no configurada."}

    try:
        # 1. Cargar perfil persistente y historial conversacional
        profile = await get_profile(user_id)
        history = get_history(user_id)

        # 2. Agregar mensaje del usuario al historial
        history.append({"role": "user", "content": message})

        # 3. Recortar historial si excede el límite
        if len(history) > MAX_TURNS:
            history = history[-MAX_TURNS:]

        # 4. Construir system prompt con datos del perfil
        system_prompt = build_system_prompt(profile)

        # 5. Llamar a Groq con historial completo
        messages = [{"role": "system", "content": system_prompt}] + history

        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                json={
                    "model": "llama-3.3-70b-versatile",
                    "messages": messages,
                    "max_tokens": 500,
                    "temperature": 0.7,
                },
            )

        if resp.status_code != 200:
            return {"response": f"❌ Error Groq: {resp.status_code}"}

        reply = resp.json()["choices"][0]["message"]["content"].strip()

        # 6. Guardar respuesta en historial
        history.append({"role": "assistant", "content": reply})
        save_history(user_id, history)

        # 7. Detectar y guardar datos de perfil si el usuario los mencionó
        updates = detect_profile_update(message, reply)
        if updates:
            for field, value in updates.items():
                await save_profile(user_id, field, value)

        return {"response": reply}

    except Exception as e:
        print(f"Error: {e}")
        return {"response": "❌ No pude procesar tu mensaje. Intenta de nuevo."}


@app.get("/api/profile/{user_id}", dependencies=[Depends(verify_api_key)])
async def get_user_profile(user_id: str):
    """Ver el perfil persistente de un usuario."""
    profile = await get_profile(user_id)
    return profile if profile else {"message": "Sin perfil guardado aún"}


@app.delete("/api/profile/{user_id}", dependencies=[Depends(verify_api_key)])
async def reset_profile(user_id: str):
    """Borra el perfil persistente y el historial conversacional."""
    if db_pool:
        async with db_pool.acquire() as conn:
            await conn.execute(
                "DELETE FROM user_profiles WHERE user_id = $1", user_id
            )
    r.delete(f"chat:{user_id}")
    return {"message": "Perfil e historial eliminados"}


@app.delete("/api/history/{user_id}", dependencies=[Depends(verify_api_key)])
async def reset_history(user_id: str):
    """Borra solo el historial conversacional (Redis), mantiene el perfil."""
    r.delete(f"chat:{user_id}")
    return {"message": "Historial borrado, perfil conservado"}


@app.get("/health")
async def health():
    return {"status": "ok"}
