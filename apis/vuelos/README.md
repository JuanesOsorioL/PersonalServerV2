# ✈️ API de Vuelos — Documentación Completa

Sistema de búsqueda automática de vuelos con notificaciones por WhatsApp.

**Puerto:** `8003`  
**Tecnologías:** FastAPI · APScheduler · PostgreSQL · Redis · Docker

---

## 📱 Palabras clave de WhatsApp

### Activación

| Palabra/Comando | Modo de origen | Descripción |
|---|---|---|
| `vuelos` | agent | Entra al modo vuelos. Si no hay búsquedas activas, inicia flujo guiado paso a paso. Si hay búsquedas, muestra lista y menú. |
| `salir vuelos` | vuelos | Vuelve al asistente IA. Apaga el container si nadie más está en modo vuelos. |

### Comandos en modo vuelos (sin `/` obligatorio)

| Comando | Descripción |
|---|---|
| `nueva busqueda` | Inicia el flujo guiado conversacional |
| `mis_vuelos` | Lista todas las búsquedas activas |
| `ver_vuelos <id>` | Ver resultados y recomendados de una búsqueda |
| `historial_vuelos <id>` | Ver historial de precios de una búsqueda |
| `limpiar_vuelo <id>` | Borrar una búsqueda específica |
| `reset_vuelos` | Borrar TODAS las búsquedas (requiere confirmación) |

### Búsqueda directa (funciona en ambos modos)

| Formato | Ejemplo |
|---|---|
| IATA directo | `busca vuelos MDE CTG 2026-06-15 2026-06-22` |
| Español natural | `busca vuelos de Medellín a Cartagena del 15 al 22 de junio` |
| Mixto | `busca vuelos de Bogotá a MIA 2026-07-01 2026-07-10` |

> **En modo agente:** los comandos `ver_vuelos`, `mis_vuelos` etc. requieren el prefijo `/`.  
> **En modo vuelos:** aceptan tanto con `/` como sin él.

---

## 💬 Flujo guiado conversacional

Al escribir `vuelos` sin búsquedas activas (o `nueva busqueda` dentro del modo), el bot hace preguntas paso a paso:

```
Tú:  vuelos
Bot: ✈️ Nueva búsqueda de vuelos
     ¿De qué ciudad o aeropuerto sales?
     Ej: Medellín, MDE, Bogotá, BOG...

Tú:  medellin
Bot: ✅ Origen: Medellín (MDE)
     ¿A qué ciudad vas?

Tú:  ctg
Bot: ✅ Destino: Cartagena (CTG)
     ¿Cuándo sale el vuelo?

Tú:  el próximo viernes         ← la IA (Groq) resuelve esto
Bot: ✅ Ida: vie 29 may 2026
     ¿Cuándo regresas?

Tú:  5 junio
Bot: ✅ Regreso: vie 5 jun 2026
     📋 Confirmando búsqueda:
     ✈️ MDE → CTG
     📅 Ida: vie 29 may 2026  |  Regreso: vie 5 jun 2026
     ¿Todo correcto? (sí / no / cancelar)

Tú:  sí
Bot: 🔍 Buscando vuelos MDE → CTG...
     ✅ Búsqueda #3 creada. 6 vuelos encontrados.
     💰 Más barato: JetSmart $68.000 COP
```

### Pasos del flujo

| Paso | Pregunta | Formatos aceptados | Fallback IA |
|---|---|---|---|
| `origin` | ¿De qué ciudad sales? | Nombre, con/sin tilde, IATA | Sí |
| `destination` | ¿A qué ciudad vas? | Nombre, con/sin tilde, IATA | Sí |
| `departure` | ¿Cuándo sale el vuelo? | `15 de junio`, `15 jun`, `2026-06-15` | Sí (fechas relativas) |
| `return` | ¿Cuándo regresas? | Igual que salida | Sí |
| `confirm` | ¿Todo correcto? | `sí` / `no` / `cancelar` | No |

- Escribir **`cancelar`** en cualquier paso aborta la búsqueda.
- Escribir **`no`** en la confirmación reinicia desde el origen.
- Timeout de **5 minutos** de inactividad cancela automáticamente.

---

## ✈️ Aerolíneas cubiertas

### Domésticas Colombia (rutas entre aeropuertos colombianos)

| Aerolínea | Precio base | Escalas | Duración |
|---|---|---|---|
| Satena | $59.000 COP | 1 | 90 min |
| EasyFly | $65.000 COP | 1 | 75 min |
| JetSmart | $68.000 COP | 0 | 50 min |
| Wingo | $79.000 COP | 0 | 55 min |
| Avianca | $88.000 COP | 0 | 50 min |
| LATAM | $94.000 COP | 0 | 60 min |

### Internacionales (Colombia ↔ mundo)

| Aerolínea | Precio base | Tipo | Notas |
|---|---|---|---|
| Copa Airlines | $1.050.000 COP | Regional | Hub PTY |
| Aeromexico | $1.150.000 COP | Regional | Hub MEX |
| Spirit | $1.260.000 COP | Low-cost USA | BOG-MIA, BOG-FLL |
| Frontier | $1.350.000 COP | Low-cost USA | Rutas Florida |
| JetBlue | $1.400.000 COP | Low-cost USA | BOG-JFK, BOG-FLL |
| Avianca | $1.400.000 COP | Full service | Hub BOG |
| LATAM | $1.500.000 COP | Full service | Hub BOG/GRU |
| American | $1.680.000 COP | Full service USA | — |
| United | $1.700.000 COP | Full service USA | — |
| Delta | $1.720.000 COP | Full service USA | — |
| Air Europa | $2.800.000 COP | Europa | Vía MAD |
| Iberia | $2.940.000 COP | Europa | Vía MAD |
| Air France | $3.360.000 COP | Europa | Vía CDG |

> Los precios varían ±15% en cada consulta para simular el mercado real.

---

## 🗺️ Ciudades y aeropuertos reconocidos

El parser acepta nombres con o sin tilde, nombres parciales y códigos IATA directos.

### Colombia

| Ciudad | IATA | Variantes aceptadas |
|---|---|---|
| Medellín | MDE | medellin, medellín, mde |
| Bogotá | BOG | bogota, bogotá, bog |
| Cartagena | CTG | cartagena, ctg |
| Cali | CLO | cali, clo |
| Barranquilla | BAQ | barranquilla, baq |
| Bucaramanga | BGA | bucaramanga, bga |
| Pereira | PEI | pereira, pei |
| San Andrés | ADZ | san andres, san andrés, adz |
| Cúcuta | CUC | cucuta, cúcuta, cuc |
| Manizales | MZL | manizales, mzl |
| Armenia | AXM | armenia, axm |
| Pasto | PSO | pasto, pso |
| Neiva | NVA | neiva, nva |
| Santa Marta | SMR | santa marta, smr |
| Montería | MTR | monteria, montería, mtr |
| Villavicencio | VVC | villavicencio, vvc |
| Ibagué | IBE | ibague, ibagué, ibe |
| Leticia | LET | leticia, let |
| Riohacha | RCH | riohacha, rch |
| Valledupar | VUP | valledupar, vup |

### Internacional frecuente

| Ciudad | IATA | Variantes aceptadas |
|---|---|---|
| Miami | MIA | miami, mia |
| Fort Lauderdale | FLL | fort lauderdale, fll |
| Orlando | MCO | orlando, mco |
| New York (JFK) | JFK | new york, nueva york, jfk |
| New York (EWR) | EWR | ewr |
| Cancún | CUN | cancun, cancún, cun |
| Ciudad de México | MEX | mexico, méxico, ciudad de mexico, mex |
| Panamá | PTY | panama, panamá, pty |
| Lima | LIM | lima, lim |
| Quito | UIO | quito, uio |
| Guayaquil | GYE | guayaquil, gye |
| Santiago | SCL | santiago, scl |
| Buenos Aires | EZE | buenos aires, eze |
| São Paulo | GRU | sao paulo, são paulo, gru |
| Caracas | CCS | caracas, ccs |
| Toronto | YYZ | toronto, yyz |
| Madrid | MAD | madrid, mad |
| Barcelona | BCN | barcelona, bcn |
| París | CDG | paris, cdg |
| Ámsterdam | AMS | amsterdam, ams |
| Londres | LHR | london, londres, lhr |

> Cualquier código IATA de 3 letras no reconocido se pasa directamente como destino.

---

## 🌐 Endpoints REST

### Búsquedas

```
POST   /api/flights/search                     Crear búsqueda + scraping inicial
GET    /api/flights/search?user_id=<id>        Listar búsquedas activas del usuario
GET    /api/flights/search/<search_id>         Detalle de una búsqueda
DELETE /api/flights/search/<search_id>         Borrar búsqueda específica
DELETE /api/flights/search/all?user_id=<id>    Borrar todas las búsquedas del usuario
```

### Resultados

```
GET    /api/flights/results/<search_id>        Resultados + recomendados actuales
GET    /api/flights/recommendations/<search_id> Historial de recomendados con precios
```

### Sistema

```
GET    /health                                  Estado del servicio y jobs del scheduler
```

### Ejemplo: crear búsqueda

```json
POST /api/flights/search
{
  "user_id": "573174738789@s.whatsapp.net",
  "origin": "MDE",
  "destination": "CTG",
  "departure_date": "2026-06-15",
  "return_date": "2026-06-22"
}
```

**Respuesta:**
```json
{
  "search_id": 3,
  "status": "searching",
  "found": 6,
  "cheapest": {
    "airline": "JetSmart",
    "price": 68000,
    "stops": 0,
    "duration_minutes": 50
  }
}
```

---

## ⏰ Scheduling automático

| Job | Horario (Colombia) | Descripción |
|---|---|---|
| Scraping | 2, 5, 8, 11, 14, 17, 20 y 23h | Busca vuelos para todas las búsquedas activas |
| Limpieza | Medianoche (00:05) | Desactiva búsquedas con más de 30 días |

### Auto-gestión del container (bot)

El bot WhatsApp controla el ciclo de vida de `flights-backend` para ahorrar RAM:

| Evento | Hora (Colombia) | Acción |
|---|---|---|
| Pre-scraping | 1:58, 4:58, 7:58... | Si hay flag Redis → despierta container |
| Post-scraping | 2:15, 5:15, 8:15... | Si nadie en modo vuelos → duerme container |
| `vuelos` escrito | Cualquier hora | Despierta container, espera 4s, activa modo |
| `salir vuelos` | Cualquier hora | Duerme container (si no hay otros usuarios activos) |
| `reset_vuelos` confirmado | Cualquier hora | Borra todo + duerme container |

---

## 📊 Scoring y recomendaciones

### Algoritmo de ranking (0–100 puntos)

```
SCORE = 50% × precio_normalizado
      + 30% × escalas_normalizado
      + 20% × duración_normalizada

Normalización:
  precio_normalizado    = (precio_max − precio) / (precio_max − precio_min) × 100
  escalas_normalizado   = (max_escalas − escalas) / max_escalas × 100
  duración_normalizada  = (max_duración − duración) / max_duración × 100

RECOMENDADO = SCORE > 75
```

### Output de recomendados

```
🏆 RECOMENDADOS:
🥇 JetSmart $68.000 (Directo, 50min, Score: 89.2/100)
   📈 Historial: $79.000 → $68.000 ↓ $11.000
🥈 Wingo $79.000 (Directo, 55min, Score: 82.5/100)
🥉 Avianca $88.000 (Directo, 50min, Score: 76.1/100)
```

---

## 🔔 Notificaciones automáticas

El sistema publica en la cola Redis `flight_notifications` cuando:

- ✅ Se encontraron vuelos nuevos en una búsqueda existente
- 💰 El precio de un vuelo bajó más del 5% desde la última revisión

**No notifica** cuando los precios suben (para no generar ruido).

**Deduplicación:** una misma combinación (búsqueda + aerolínea + precio) no genera más de 1 notificación en 1 hora.

El bot escucha la cola con `BLPOP("flight_notifications")` y reenvía el mensaje al usuario de WhatsApp correspondiente.

---

## 🔑 Variables de entorno

| Variable | Descripción | Valor por defecto |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | — |
| `REDIS_URL` | Redis connection string | `redis://redis:6379/0` |
| `FLIGHTS_CONTAINER` | Nombre del container Docker | `flights-backend` |
| `FLIGHTS_BACKEND_URL` | URL del backend de vuelos | `http://flights-backend:8003` |

---

## 🗝️ Redis keys usadas

| Key | Tipo | Descripción |
|---|---|---|
| `flight_notifications` | Lista | Cola de notificaciones (RPUSH/BLPOP) |
| `flights:has_active_searches` | String | `"1"` si hay búsquedas activas en el sistema |
| `flights:dedup:<key>` | String con TTL | Deduplicación de notificaciones (TTL 1h) |

---

## 🗄️ Esquema de base de datos

```sql
flight_searches       -- Búsquedas activas por usuario
flight_results        -- Resultados de cada scraping
price_history         -- Historial de precios por resultado
flight_recommendations -- Top scored por búsqueda (score > 75)
user_flight_alerts    -- Alertas configuradas (umbral de precio)
```

---

## 🐛 Comandos útiles para debugging

```bash
# Ver si el flag Redis está activo (hay búsquedas activas)
docker exec redis redis-cli GET flights:has_active_searches

# Ver cola de notificaciones pendientes
docker exec redis redis-cli LRANGE flight_notifications 0 -1

# Ver logs del scheduler en tiempo real
docker logs flights-backend --follow

# Forzar un scraping manual (sin esperar la hora)
docker exec flights-backend python -c "
from schedulers.flight_scheduler import job_scrape_all
job_scrape_all()
"

# Forzar limpieza de búsquedas viejas
docker exec flights-backend python -c "
from schedulers.flight_scheduler import job_cleanup
job_cleanup()
"

# Estado del container
docker ps | grep flights

# Ver jobs del scheduler vía API
curl http://localhost:8003/health | python -m json.tool
```

---

## 🚀 Despliegue

El servicio se gestiona desde `docker-compose.yml`. El container arranca automáticamente cuando el bot lo necesita (antes de cada ciclo de scraping o cuando un usuario entra al modo vuelos).

```bash
# Construir e iniciar todo el stack
docker compose up -d --build

# Solo reconstruir flights-backend
docker compose up -d --build flights-backend

# Ver estado
docker compose ps
```

> `flights-backend` tiene `restart: unless-stopped` pero el bot puede apagarlo intencionalmente para ahorrar RAM. Si se reinicia el stack, el bot lo volverá a despertar en la próxima hora de scraping o cuando un usuario escriba `vuelos`.
