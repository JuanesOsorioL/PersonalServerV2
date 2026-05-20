# Contexto del Proyecto - Agente IA Personal WhatsApp

**Resumen ejecutivo:** Un único bot de WhatsApp que orquesta dos backends: Groq (asistente) y supermercado (OCR de precios). El supermercado se enciende bajo demanda vía Docker API para ahorrar RAM.

---

## Estado actual del proyecto

✅ **COMPLETADO:**
- Bot unificado en `admin-agent-frontend` (retirado `supermercado-frontend`)
- Router de modo agente/supermercado integrado
- Docker API para control dinámico de contenedores
- Auto-arranque selectivo (solo 2 contenedores al iniciar servidor)
- README y documentación completa

---

## Arquitectura rápida

```
WhatsApp → admin-agent-frontend (Node.js + Baileys)
              ├─ Modo AGENTE (default) → admin-agent-backend:8002 (Groq)
              └─ Modo SUPERMERCADO ("supermercado") → supermercado-backend:8000 (OCR)
```

---

## Archivos clave

### Bot (Frontend único)
- `admin-agent-frontend/src/whatsapp_handler.ts` (1953 líneas + modo router)
- `admin-agent-frontend/src/index.ts` (inicialización)
- `admin-agent-frontend/package.json` (deps: baileys, axios, node-cron)

### Backends (SIN CAMBIOS)
- `admin-agent-backend/main.py` (FastAPI, Groq)
- `supermercado/backend/main.py` (FastAPI, OCR, PostgreSQL)

### Configuración
- `docker-compose.yml` (11 servicios, restart policies)
- `.env` (GROQ_API_KEY, OPENROUTER_API_KEY, DB credenciales)

---

## Palabras clave

| Comando | Acción | Backend destino |
|---|---|---|
| Mensaje normal | Procesa en modo actual | Groq (si agente) o OCR (si supermercado) |
| `supermercado` | Enciende supermercado-backend vía Docker API | supermercado-backend:8000 |
| `salir supermercado` | Apaga supermercado-backend, vuelve a agente | admin-agent-backend:8002 |

---

## Datos importantes

### Números WhatsApp
- Bot: **3215677174**
- Admin: 3174738789

### Puertos
- Backend Groq: **8002**
- Backend Supermercado: **8001** (interno 8000)
- Dozzle (logs): **8080**
- Portainer (UI): **9000**

### BD Crítica
- **PostgreSQL**: No eliminar `./datos/postgres/` (contiene datos supermercado)
- Usuario: `${POSTGRES_USER}` (ver `.env`)

---

## Flujos principales

### Activar supermercado
```
User: "supermercado"
  → whatsapp_handler.ts detecta palabra clave
  → axios.post(socketPath: /docker.sock, /containers/supermercado-backend/start)
  → espera 15s (Tesseract startup)
  → userMode.set(jid, "supermercado")
  → próximos mensajes → supermercado-backend
```

### Volver a agente
```
User: "salir supermercado"
  → whatsapp_handler.ts detecta palabra clave
  → userMode.set(jid, "agent")
  → axios.post(socketPath: /docker.sock, /containers/supermercado-backend/stop)
  → próximos mensajes → admin-agent-backend (Groq)
```

### Mensaje normal en modo agente
```
User: "¿Cuál es la capital de Francia?"
  → whatsapp_handler.ts recibe
  → axios.post(admin-agent-backend:8002/api/chat, message, user_id)
  → backend llama Groq (llama-3.3-70b)
  → Groq responde en ~1-2s
  → bot envía respuesta
```

---

## Cambios recientes (última sesión)

### 1. Implementación unificada
- ✅ Copiar `whatsapp_handler.ts` del supermercado (1953 líneas) a admin-agent-frontend
- ✅ Agregar propiedades: `userMode Map`, `AGENT_BACKEND_URL`, `SUPERMERCADO_CONTAINER`
- ✅ Agregar método: `dockerAction(action: "start"|"stop")`
- ✅ Agregar router de modo en `onMessagesUpsert` (líneas que procesan mensaje)

### 2. Docker compose
- ✅ Agregar servicio `supermercado-backend`
- ✅ Montar `/var/run/docker.sock` en `admin-agent-frontend`
- ✅ Cambiar `restart: unless-stopped` → `restart: "no"` en 11 servicios (excepto 2 del agente)

### 3. Archivos actualizados
- `admin-agent-frontend/package.json` (agregado: node-cron, pino, qrcode)
- `admin-agent-frontend/tsconfig.json` (target ES2024)
- `admin-agent-frontend/src/index.ts` (supermercado-style init)

---

## Comandos esenciales (Ubuntu server)

```bash
# Estado de contenedores
docker ps                    # Solo corriendo
docker ps -a                 # Todos

# Levantando/parando
docker start admin-agent-frontend admin-agent-backend
docker stop supermercado-backend

# Logs
docker logs -f admin-agent-frontend
docker logs -f admin-agent-backend

# Reconstruir (si cambió código)
docker compose up -d --build admin-agent-frontend

# Parar TODOS excepto postgres (preserva BD)
docker stop portainer npm cloudflared dozzle uptime-kuma redis pgadmin n8n ollama-server supermercado-backend admin-agent-frontend admin-agent-backend
```

---

## Decisiones de arquitectura

### ¿Por qué un solo bot (no dos simultáneos)?
- Baileys permite UNA SOLA sesión activa por número WhatsApp
- Ejecutar dos instancias del mismo número causa conflicto de autenticación
- **Solución:** Router en memoria `userMode` que enruta mensajes según contexto

### ¿Por qué supermercado se enciende bajo demanda?
- supermercado-backend es heavy: Tesseract OCR, OpenCV, 40+ endpoints
- ~500MB RAM en idle, startup ~15s
- **Solución:** `restart: "no"` + Docker API para encender cuando necesita, apagar cuando termina

### ¿Por qué auto-arranque selectivo (solo 2 contenedores)?
- Servidor con 2-4GB RAM, necesita eficiencia
- Solo bot + backend Groq son críticos (siempre necesarios)
- postgres, redis, portainer se activan manualmente cuando se usan
- **Solución:** `restart: unless-stopped` en 2, `restart: "no"` en 11

---

## Próximos pasos posibles

1. **Persistencia de contexto**: Guardar historial conversacional en PostgreSQL
2. **Control de servicios**: Comandos WhatsApp para encender/apagar otros servicios ("levanta portainer")
3. **Integración domótica**: Controlar luces, temperatura desde WhatsApp
4. **Backup automático**: Sincronizar datos a Google Drive

---

## Contactos y referencias

- **Bot WhatsApp**: 3215677174
- **Admin**: 3174738789
- **Modelos IA**: 
  - Groq llama-3.3-70b (1-2s latencia, gratuito)
  - OpenRouter (cuando supermercado está activo)
  - Tesseract OCR (detección de precios)

---

**Última actualización:** Mayo 2026  
**Responsable:** Usuario  
**Versión:** 2.0 (Unificación + auto-arranque selectivo)

---

## Para otro desarrollador

Si necesitas trabajar en este proyecto:

1. **Clonar**: `git clone <repo>` + `git clone https://github.com/.../supermercado supermercado/`
2. **Instalar deps**: 
   - `cd admin-agent-frontend && npm install`
   - `cd admin-agent-backend && pip install -r requirements.txt`
3. **Variables**: Copiar `.env.example` → `.env`, llenar `GROQ_API_KEY`, `OPENROUTER_API_KEY`
4. **Levantar**: `docker compose up -d admin-agent-frontend admin-agent-backend`
5. **QR**: `docker logs -f admin-agent-frontend`, escanear en WhatsApp

**Archivos críticos:**
- `admin-agent-frontend/src/whatsapp_handler.ts` — router de modo (buscar `this.userMode`)
- `docker-compose.yml` — configuración de servicios
- `.env` — credenciales (nunca commitear)
