# 🧠 Contexto del proyecto — Servidor Personal Docker

**Fecha de última actualización:** 2026-05-27  
**Stack base:** Docker · PostgreSQL 16 · Redis 7 · Cloudflare Tunnel

---

## 📐 Arquitectura general

```
Internet
  └─ Cloudflare Tunnel → nginx-proxy-manager (NPM)
        ├─ admin-agent-frontend  :3002   ← Bot WhatsApp (Node/TypeScript)
        ├─ admin-agent-backend   :8002   ← IA Groq (FastAPI/Python)
        ├─ supermercado-backend  :8001   ← OCR + precios (FastAPI/Python)
        ├─ flights-backend       :8003   ← Vuelos + scheduler (FastAPI/Python)
        ├─ portainer             :9000
        ├─ pgadmin               :5050
        ├─ n8n                   :5678
        ├─ home-assistant        :8123
        ├─ mealie                :9925
        ├─ vaultwarden           :8081
        ├─ uptime-kuma           :3001
        ├─ wud                   :3000   ← What's Up Docker
        ├─ dozzle                :9999   ← Logs en tiempo real
        └─ adguard-home          :3004

Datos compartidos:
  postgres    ← BD centralizada (supermercado, mealie, vaultwarden, home-assistant, vuelos)
  redis       ← Cache + colas de notificaciones
```

---

## 📁 Estructura de archivos clave

```
D:\servidor personal\docker\
├── docker-compose.yml
├── .env                        ← GROQ_API_KEY, POSTGRES_*, OPENROUTER_*, WUD_*
├── CONTEXTO.md                 ← este archivo
│
├── apis/
│   ├── agente/
│   │   ├── admin-agent-backend/
│   │   │   └── main.py         ← FastAPI + Groq llama-3.3-70b
│   │   └── admin-agent-frontend/
│   │       └── src/
│   │           ├── index.ts
│   │           └── whatsapp_handler.ts   ← TODO el bot vive aquí
│   │
│   ├── supermercado/
│   │   └── backend/            ← OCR con OpenRouter + BBDD precios
│   │
│   └── vuelos/
│       ├── README.md           ← documentación completa del módulo
│       └── backend/
│           ├── main.py
│           ├── models/         ← ORM SQLAlchemy
│           ├── endpoints/      ← FastAPI routers
│           ├── services/       ← scraper, price_analyzer, notification
│           ├── schedulers/     ← APScheduler jobs
│           └── utils/          ← database, redis_client, validators
│
└── datos/                      ← volúmenes Docker (postgres, redis, npm, etc.)
```

---

## 🤖 Bot WhatsApp — `whatsapp_handler.ts`

El archivo central del proyecto. Usa **Baileys** (WhatsApp Web API) para recibir y enviar mensajes.

### Modos de usuario

Cada JID (número de WhatsApp) tiene un modo activo almacenado en `userMode`:

| Modo | Activación | Desactivación |
|---|---|---|
| `agent` | (por defecto) | — |
| `supermercado` | escribir `super` o `supermercado` | `salir super` |
| `vuelos` | escribir `vuelos` | `salir vuelos` |

### Propiedades de clase relevantes

```typescript
private userMode = new Map<string, "agent" | "supermercado" | "vuelos">();
private flightConvState = new Map<string, FlightConversationState>();
private readonly FLIGHT_CONV_TIMEOUT_MS = 5 * 60 * 1000;   // 5 min

private AGENT_BACKEND_URL   = process.env.AGENT_BACKEND_URL     || "http://admin-agent-backend:8002";
private FLIGHTS_BACKEND_URL = process.env.FLIGHTS_BACKEND_URL   || "http://flights-backend:8003";
private SUPERMERCADO_BACKEND_URL = process.env.SUPERMERCADO_BACKEND_URL || "http://supermercado-backend:8000";
private FLIGHTS_CONTAINER   = process.env.FLIGHTS_CONTAINER     || "flights-backend";
private SUPERMERCADO_CONTAINER = process.env.SUPERMERCADO_CONTAINER || "supermercado-backend";
private REDIS_URL           = process.env.REDIS_URL             || "redis://redis:6379/0";

private readonly CITY_TO_IATA: Record<string, string>   // 35+ ciudades Colombia + internacionales
```

### Flujo del router de mensajes

```
mensaje entra
  │
  ├─ ¿modo supermercado? → handleSupermercadoMode()
  │
  ├─ "vuelos" (agent) → dockerAction("start", flights) → wait 6s → setMode("vuelos")
  │    ├─ ¿hay búsquedas activas? → muestra lista + menú
  │    └─ no → startFlightConversation()
  │
  ├─ "salir vuelos" → setMode("agent") → dockerAction("stop", flights) si nadie más
  │
  ├─ modo vuelos → [ver sección vuelos]
  │
  └─ modo agent → handleFlightCommand() | IA Groq
```

### Gestión de containers Docker

```typescript
private async dockerAction(action: "start" | "stop", container?: string): Promise<void>
// Llama a la API de Docker vía socket Unix: /var/run/docker.sock
// Si container es undefined → usa SUPERMERCADO_CONTAINER (compatibilidad hacia atrás)
```

---

## ✈️ Módulo de Vuelos (detalle completo)

### Activación y menú

El usuario escribe **`vuelos`** en modo agente:
1. Bot inicia `flights-backend` container (si estaba apagado)
2. Espera **6 segundos** al arranque
3. Activa modo `vuelos`
4. Si hay búsquedas activas → muestra lista + menú numerado
5. Si no hay búsquedas → inicia flujo guiado directamente

**Menú mostrado (`vuelosHelpText()`):**
```
📖 MODO VUELOS — comandos disponibles:

1️⃣  nueva busqueda — iniciar búsqueda guiada paso a paso
2️⃣  mis_vuelos — ver búsquedas activas
3️⃣  ver_vuelos <id> — ver resultados
4️⃣  historial_vuelos <id> — historial de precios
5️⃣  limpiar_vuelo <id> — borrar una búsqueda
6️⃣  reset_vuelos — borrar TODAS

0️⃣  salir vuelos — volver al asistente IA
```

**Atajos numéricos:** escribir `1`–`6` o `0` ejecuta el comando correspondiente (solo si no hay conversación guiada activa). `3`, `4`, `5` muestran un tip con el formato correcto (`ver_vuelos <id>`).

### Flujo guiado conversacional

Máquina de estados en `flightConvState` (Map por JID):

```
step="origin"      → "¿De qué ciudad sales?"
step="destination" → "¿A qué ciudad vas?"
step="departure"   → "¿Cuándo sale el vuelo?"
step="return"      → "¿Cuándo regresas?"
step="confirm"     → resumen + 1️⃣sí / 2️⃣no / 0️⃣cancelar
```

**Resolución de ciudades:** `resolveCityToIATA(text)`
1. Busca match exacto en `CITY_TO_IATA` (normalizado, sin tildes)
2. Busca match parcial (permite "santa" → SMR, "mede" → MDE)
3. Acepta códigos IATA de 3 letras directamente
4. Fallback: llama a Groq vía `/api/chat` con prompt: `"Responde ÚNICAMENTE el código IATA de 3 letras para: \"${input}\""`

**Resolución de fechas:** `parseSingleDate(text)`
1. ISO directo: `2026-06-15`
2. Español: `15 de junio`, `15 jun`
3. Fallback: Groq con prompt: `"Responde ÚNICAMENTE la fecha ISO YYYY-MM-DD para: \"${input}\". Hoy es ${today}"`

**Timeout:** 5 minutos de inactividad cancela la conversación automáticamente.

**Cancelar:** escribir `cancelar`, `cancel` o `0` en cualquier paso.

### `executeFlightSearch()` — método central

Llamado tanto desde el flujo guiado (al confirmar) como desde búsquedas directas (`busca vuelos MDE CTG 2026-07-01 2026-07-10`).

```
1. Health check: GET /health (timeout 1500ms)
   → si falla: dockerAction("start") + espera 5s
2. Envía mensaje "🔍 Buscando..."
3. POST /api/flights/search → { user_id, origin, destination, departure_date, return_date }
4. Respuesta: search_id, found, cheapest
5. Mensaje de confirmación con search_id
6. Si el usuario no estaba en modo vuelos → lo activa + muestra menú
```

### Búsqueda directa (sin flujo guiado)

Funciona en ambos modos (`agent` y `vuelos`):
```
busca vuelos MDE CTG 2026-06-15 2026-06-22
busca vuelos de Medellín a Cartagena del 15 al 22 de junio
```
Parser: `parseFlightRequest()` → extrae origen, destino, fechas → llama `executeFlightSearch()`.

### Resultados — `formatFlightResults()`

Formatea la respuesta de `GET /api/flights/results/{id}`:

```
✈️ VUELOS: MDE → CTG
📅 2026-06-15 → 2026-06-22
🔢 Total encontrados: 6

🏆 RECOMENDADOS:
🥇 JetSmart $68.000
   📊 Directo | ⏱ 50min | Score: 89.2/100
   📈 Historial: $79.000 → $68.000 ↓ $11.000
   🔗 https://booking.jetsmart.com/Select?o1=MDE&d1=CTG...

🥈 Wingo $79.000
   📊 Directo | ⏱ 55min | Score: 82.5/100
   🔗 https://www.wingo.com/es/vuelos?origin=MDE...

📋 TODOS LOS VUELOS (6):
1. *JetSmart* $68.000 (0 esc, 50min)
   🔗 https://booking.jetsmart.com/...
2. *Wingo* $79.000 (0 esc, 55min)
   🔗 https://www.wingo.com/...
...

⏰ Actualización: 14:32:15
💡 historial_vuelos 3 — ver historial
🗑 limpiar_vuelo 3 — borrar esta búsqueda
```

### Links de reserva (`booking_url`)

La función `build_booking_url(airline, origin, dest, dep_date, ret_date)` en `scraper_service.py` genera URLs directas para 16 aerolíneas:

| Aerolínea | URL base |
|---|---|
| JetSmart | `booking.jetsmart.com/Select` |
| Wingo | `wingo.com/es/vuelos` |
| Avianca | `avianca.com/co/es/booking/...` |
| LATAM | `latamairlines.com/co/es/vuelos-baratos` |
| EasyFly | `booking.easyfly.com.co/vuelos` |
| Satena | `satena.com/vuelos` |
| Copa Airlines | `copaair.com/es/web/co/buscar-vuelos` |
| Aeromexico | `aeromexico.com/es-co/vuelos` |
| Spirit | `spirit.com/book` |
| Frontier | `flyfrontier.com/travel/trip-search` |
| JetBlue | `jetblue.com/flights` |
| American | `aa.com/booking/find-flights` |
| Delta | `delta.com/us/en/booking/step1` |
| United | `united.com/en/us/fsr/choose-flights` |
| Iberia | `iberia.com/co/vuelos` |
| Air France | `airfrance.com.co/...` |
| Air Europa | `aireuropa.com/co/es/vuelos` |
| *(resto)* | Skyscanner Colombia: `skyscanner.com.co/vuelos/{orig}/{dest}/{YYMMDD}/{YYMMDD}/` |

### Auto-gestión del container

| Evento | Acción |
|---|---|
| Usuario escribe `vuelos` | `dockerAction("start")` + 6s wait |
| Usuario escribe `salir vuelos` | `dockerAction("stop")` si nadie más en vuelos mode |
| `reset_vuelos` (vuelos mode) | borra BD + `dockerAction("stop")` |
| Cron `58 1,4,7,10,13,16,19,22 *` (Colombia) | Si Redis flag `flights:has_active_searches = "1"` → `dockerAction("start")` |
| Cron `15 2,5,8,11,14,17,20,23 *` (Colombia) | Si nadie en vuelos mode → `dockerAction("stop")` |

---

## 🗄️ Backend de Vuelos — `flights-backend` (:8003)

### Tecnologías
FastAPI · APScheduler · SQLAlchemy async · PostgreSQL 16 · Redis 7

### Endpoints

```
POST   /api/flights/search                  Crear búsqueda + scraping inicial
GET    /api/flights/search?user_id=<id>     Listar búsquedas activas del usuario
GET    /api/flights/search/<id>             Detalle de una búsqueda
DELETE /api/flights/search/<id>             Borrar búsqueda específica
DELETE /api/flights/search/all?user_id=<id> Borrar todas las búsquedas del usuario
GET    /api/flights/results/<id>            Resultados + recomendados + booking_url
GET    /api/flights/recommendations/<id>    Historial de precios + booking_url
GET    /health                              Estado + jobs del scheduler
```

### Tablas PostgreSQL

```sql
flight_searches        -- user_id, origin, destination, departure_date, return_date, is_active
flight_results         -- search_id, airline, departure_time, arrival_time, stops, duration_minutes, price
price_history          -- result_id, price, checked_at
flight_recommendations -- search_id, result_id, score(0-100), rank_position, is_recommended, price_when_recommended
user_flight_alerts     -- search_id, user_id, price_threshold
```

### Scraper (`scraper_service.py`)

- **MVP actual:** datos simulados (`mock_data=True`) — precios varían ±15% en cada consulta
- **Aerolíneas domésticas** (ambos IATA colombianos): JetSmart, Wingo, Avianca, LATAM, EasyFly, Satena
- **Aerolíneas internacionales**: Spirit, Frontier, JetBlue, American, Delta, United, Copa, Aeromexico, Avianca, LATAM, Iberia, Air France, Air Europa
- Cada vuelo incluye `booking_url` generado por `build_booking_url()`

### Scoring (`price_analyzer.py`)

```
SCORE = 50% × precio_normalizado
      + 30% × escalas_normalizado
      + 20% × duración_normalizada

RECOMENDADO = score > 75
```

### Scheduler (`flight_scheduler.py`)

APScheduler con timezone `America/Bogota`:

| Job | Horario | Descripción |
|---|---|---|
| `scrape_flights` | 2,5,8,11,14,17,20,23h `:00` | Busca vuelos para todas las búsquedas activas |
| `cleanup_searches` | 00:05 | Desactiva búsquedas con >30 días |

### Notificaciones (`notification_service.py`)

Publica en cola Redis `flight_notifications` cuando:
- Se encontraron vuelos nuevos en una búsqueda existente
- Un precio bajó >5% desde la última revisión

El bot escucha con `BLPOP("flight_notifications")` (background listener iniciado al conectarse).

---

## 🔑 Redis — Keys usadas

| Key | Tipo | TTL | Descripción |
|---|---|---|---|
| `flight_notifications` | Lista | — | Cola RPUSH (backend) / BLPOP (bot) |
| `flights:has_active_searches` | String | — | `"1"` si hay búsquedas activas; ausente = no hay |
| `flights:dedup:<key>` | String | 1h | Deduplicación de notificaciones |

---

## 🤖 Backend IA — `admin-agent-backend` (:8002)

```
FastAPI · Groq API (llama-3.3-70b-versatile)

POST /api/chat?message=<msg>&user_id=<id>
  → Responde como "Jarvis", asistente personal en español
  → max_tokens=500, temperature=0.7

Uso especial:
  user_id="__flight_parser__" → fallback IA para ciudades/fechas ambiguas en flujo guiado
```

---

## 🛒 Supermercado Backend — `supermercado-backend` (:8001)

OCR de tickets de supermercado con extracción de precios vía OpenRouter (múltiples modelos).  
Guarda historial de precios por producto en PostgreSQL.  
El bot activa/desactiva este container igual que flights-backend.

---

## 🐛 Debugging rápido

```bash
# Estado de todos los containers
docker compose ps

# Logs del bot en tiempo real
docker logs admin-agent-frontend --follow

# Logs del scheduler de vuelos
docker logs flights-backend --follow

# Ver si hay búsquedas activas en Redis
docker exec redis redis-cli GET flights:has_active_searches

# Ver cola de notificaciones pendientes
docker exec redis redis-cli LRANGE flight_notifications 0 -1

# Forzar scraping manual
docker exec flights-backend python -c "
from schedulers.flight_scheduler import job_scrape_all
job_scrape_all()
"

# Reconstruir y reiniciar el bot
docker compose up -d --build admin-agent-frontend

# Reconstruir vuelos
docker compose up -d --build flights-backend
```

---

## 📦 Variables de entorno (`.env`)

```env
# IA
GROQ_API_KEY=...
OPENROUTER_API_KEY=...
OPENROUTER_MAX_MODELS=3

# PostgreSQL
POSTGRES_USER=...
POSTGRES_PASSWORD=...
POSTGRES_DB=...

# Cloudflare
CLOUDFLARE_TUNNEL_TOKEN=...

# pgAdmin
PGADMIN_EMAIL=...
PGADMIN_PASSWORD=...

# WUD (What's Up Docker)
WUD_DISCORD_WEBHOOK=...
WUD_NOTIFICATION_NUMBER=...   # número WhatsApp que recibe alertas de actualizaciones
```

---

## 🚀 Estado actual del proyecto (2026-05-27)

### ✅ Completado

- **Infraestructura Docker** completa (13 servicios)
- **Bot WhatsApp** con 3 modos: agent, supermercado, vuelos
- **Modo agente**: IA conversacional vía Groq (Jarvis)
- **Modo supermercado**: OCR de tickets, rastreo de precios
- **Modo vuelos**: flujo guiado conversacional + búsqueda directa + comandos numerados
- **flights-backend**: FastAPI + APScheduler + mock scraper + scoring + notificaciones
- **Redis flag**: coordinación de ciclo de vida del container entre Python y TypeScript
- **Auto-gestión de containers**: dockerAction flexible, crons de wake/sleep
- **Links de reserva**: `booking_url` por cada vuelo encontrado (16 aerolíneas + Skyscanner fallback)
- **Fixes post-deploy**: EAI_AGAIN guard, menú numerado, reset sin confirmación, confirmación numerada

### 🔄 Pendiente / futuro

- Reemplazar mock scraper por APIs reales (Aviasales / Amadeus)
- Persistir `booking_url` en BD (actualmente se regenera en cada response)
- Testing end-to-end completo (task #11)
- Posibles mejoras: alertas de precio por umbral configurado por usuario (`user_flight_alerts`)
