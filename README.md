# Agente IA Personal - WhatsApp Bot Unificado

Asistente personal inteligente conectado a WhatsApp con soporte dinámico para modo supermercado. Bot único que orquesta dos backends según el modo activo.

## Arquitectura

```
WhatsApp (número: 3215677174)
        ↓
admin-agent-frontend  (Node.js + Baileys + Docker API)
        ├─ Modo AGENTE (default)
        │    └─► admin-agent-backend:8002  [Groq llama-3.3-70b]
        │         supermercado-backend: DETENIDO
        │
        └─ Modo SUPERMERCADO (palabra clave: "supermercado")
             ├─► supermercado-backend:8000  [OCR Tesseract + OpenCV + precios]
             │    (se enciende automáticamente vía Docker API)
             └─► Palabra clave salida: "salir supermercado"
```

## Estructura de carpetas

```
~/docker/
├── docker-compose.yml              # Todos los servicios unificados
├── .env                            # Variables de entorno (no subir a git)
│
├── admin-agent-backend/            # Backend FastAPI
│   ├── main.py                     # Endpoint /api/chat + /health
│   ├── requirements.txt
│   └── Dockerfile
│
├── admin-agent-frontend/           # Bot WhatsApp UNIFICADO
│   ├── src/
│   │   ├── index.ts                # Inicializa WhatsAppHandler
│   │   └── whatsapp_handler.ts     # Lógica principal (1953 líneas + modo router)
│   ├── auth_info_baileys/          # Credenciales WhatsApp (volumen persistente)
│   ├── package.json
│   ├── tsconfig.json
│   └── Dockerfile
│
├── supermercado/                   # Clonado desde GitHub
│   └── backend/
│       ├── Dockerfile
│       ├── main.py
│       ├── requirements.txt
│       └── .env (OPENROUTER_API_KEY, etc.)
│
└── datos/                          # Volúmenes persistentes
    ├── postgres/                   # BD PostgreSQL 16
    ├── redis/
    ├── portainer/
    ├── npm/
    └── ...
```

## Variables de entorno (.env)

```env
# Agente IA
GROQ_API_KEY=gsk_xxxx...

# Supermercado (cuando se enciende)
OPENROUTER_API_KEY=sk-or-v1-xxxx...
OPENROUTER_MAX_MODELS=3

# Base de datos
POSTGRES_USER=admin
POSTGRES_PASSWORD=xxxx
POSTGRES_DB=supermercado

# PgAdmin
PGADMIN_EMAIL=admin@example.com
PGADMIN_PASSWORD=xxxx

# Cloudflare
CLOUDFLARE_TUNNEL_TOKEN=xxxx...
```

## Servicios en docker-compose.yml

| Servicio | Puerto | Estado inicio | Descripción |
|---------|--------|---|-------------|
| **admin-agent-frontend** | - | ✅ LEVANTA | Bot WhatsApp (único) |
| **admin-agent-backend** | 8002 | ✅ LEVANTA | Backend Groq (asistente) |
| portainer | 9000 | ⏸️ parado | Gestión visual de contenedores |
| npm | 80/443/81 | ⏸️ parado | Nginx Proxy Manager (SSL) |
| cloudflared | - | ⏸️ parado | Túnel Cloudflare |
| dozzle | 8080 | ⏸️ parado | Visor de logs de contenedores |
| uptime-kuma | 3001 | ⏸️ parado | Monitoreo de uptime |
| **postgres** | interno | ⏸️ parado | Base de datos (PRESERVE: tiene datos) |
| redis | interno | ⏸️ parado | Cache |
| pgadmin | 5050 | ⏸️ parado | Admin de PostgreSQL |
| n8n | 5678 | ⏸️ parado | Automatización |
| ollama | 11434 | ⏸️ parado | Modelo IA local |
| **supermercado-backend** | 8001 | ⏸️ parado | OCR + precios (se enciende bajo demanda) |

**Nota:** ✅ Se levanta automáticamente al iniciar servidor. ⏸️ Permanece parado (requiere `docker start` manual o se enciende desde el bot).

## Flujo de un mensaje

### Modo AGENTE (default)
```
1. Usuario escribe mensaje normal en WhatsApp
2. admin-agent-frontend recibe (Baileys)
3. Detecta modo = "agente"
4. Llama a admin-agent-backend:8002/api/chat
5. Backend envía a Groq API (llama-3.3-70b)
6. Groq responde en ~1-2s
7. Bot envía respuesta al usuario
```

### Activar Modo SUPERMERCADO
```
1. Usuario escribe: "supermercado"
2. Bot responde: "🛒 Encendiendo supermercado, espera ~15s..."
3. Bot llama Docker API: POST /containers/supermercado-backend/start
4. Espera 15s (Tesseract/OpenCV startup)
5. Bot establece userMode["jid"] = "supermercado"
6. Bot responde: "✅ Supermercado listo..."
7. Próximos mensajes van a supermercado-backend:8000
```

### Salir de Modo SUPERMERCADO
```
1. Usuario escribe: "salir supermercado"
2. Bot establece userMode["jid"] = "agente"
3. Bot llama Docker API: POST /containers/supermercado-backend/stop
4. Bot responde: "✅ Modo asistente activado"
5. Próximos mensajes van a Groq nuevamente
```

## Palabras clave

| Palabra clave | Acción | Resultado |
|---|---|---|
| `supermercado` | Enciende supermercado-backend (Docker API) | Bot entra modo supermercado |
| `salir supermercado` | Apaga supermercado-backend (Docker API) | Bot vuelve a modo agente |

## Números de WhatsApp

| Número | Rol |
|--------|-----|
| 3215677174 | Número del bot (cuenta del servidor) |
| 3174738789 | Admin principal |

## Cambios implementados (última actualización)

### 1. Bot Unificado
- ✅ `admin-agent-frontend` es el ÚNICO bot conectado a WhatsApp
- ✅ `supermercado-frontend` retirado permanentemente
- ✅ Lógica de supermercado (1953 líneas) integrada en `whatsapp_handler.ts`
- ✅ Router de modo (`agent` vs `supermercado`) implementado

### 2. Control Dinámico de Contenedores
- ✅ Bot monta `/var/run/docker.sock` (Docker API)
- ✅ Enciende `supermercado-backend` escribiendo "supermercado"
- ✅ Apaga `supermercado-backend` escribiendo "salir supermercado"
- ✅ Ahorra RAM: supermercado solo corre cuando se necesita

### 3. Auto-arranque Selectivo
- ✅ Solo 2 contenedores se levanten al iniciar servidor:
  - `admin-agent-frontend` (bot)
  - `admin-agent-backend` (Groq)
- ✅ Todos los demás permanecen parados (requieren manual o desde bot)
- ✅ `restart: "no"` en 11 servicios, `restart: unless-stopped` en los 2 del agente

### 4. Archivos modificados
- ✅ `docker-compose.yml` — agregar supermercado-backend + Docker socket + restart policies
- ✅ `admin-agent-frontend/src/whatsapp_handler.ts` — NUEVO (copia + modo router + Docker API)
- ✅ `admin-agent-frontend/src/index.ts` — reemplazado (supermercado-style init)
- ✅ `admin-agent-frontend/package.json` — agregado node-cron, pino, qrcode
- ✅ `admin-agent-frontend/tsconfig.json` — actualizado a ES2024

## Comandos útiles

### Gestión de contenedores

```bash
# Ver qué contenedores están corriendo
docker ps

# Ver todos (incluyendo parados)
docker ps -a

# Levantar solo el agente (bot + backend)
docker compose up -d admin-agent-frontend admin-agent-backend

# Parar todos (excepto uno específico)
docker stop portainer npm cloudflared dozzle uptime-kuma redis pgadmin n8n ollama-server supermercado-backend

# Levantar postgres y redis (necesarios para supermercado)
docker start postgres redis

# Levantar todos EXCEPTO postgres (preserva datos)
docker start portainer npm cloudflared dozzle uptime-kuma redis pgadmin n8n ollama-server supermercado-backend admin-agent-frontend admin-agent-backend
```

### Logs y monitoreo

```bash
# Ver logs del bot (tiempo real)
docker logs -f admin-agent-frontend

# Ver logs del backend
docker logs -f admin-agent-backend

# Ver logs de supermercado (cuando está corriendo)
docker logs -f supermercado-backend

# Ver todos los logs en Dozzle
# Navegar a http://ip-servidor:8080
# (primero: docker start dozzle)
```

### Vincular WhatsApp (si se desvincula)

```bash
# 1. Ver QR en logs
docker logs -f admin-agent-frontend

# 2. Escanear QR con WhatsApp en número 3215677174
#    Dispositivos vinculados → Vincular dispositivo

# 3. Credenciales se guardan en:
./admin-agent-frontend/auth_info_baileys/
```

## Flujo de deployment en servidor Ubuntu

### Primera vez

```bash
# 1. Clonar repo de supermercado
cd ~/docker
git clone <URL_REPO_SUPERMERCADO> supermercado

# 2. Migrar credenciales WhatsApp (evita escanear QR)
cp -r ~/supermercado/frontend/auth_info_baileys/* ~/docker/admin-agent-frontend/auth_info_baileys/

# 3. Agregar variables a .env
echo "OPENROUTER_API_KEY=sk-or-v1-..." >> .env
echo "OPENROUTER_MAX_MODELS=3" >> .env

# 4. Detener supermercado-frontend (ya no se usa)
docker stop supermercado-frontend
docker rm supermercado-frontend

# 5. Crear todos los contenedores (primera y única vez)
docker compose up -d

# 6. Parar todos excepto los 2 del agente
docker stop portainer npm cloudflared dozzle uptime-kuma postgres redis pgadmin n8n ollama-server supermercado-backend

# 7. Verificar
docker ps  # Solo admin-agent-frontend y admin-agent-backend deberían estar corriendo
```

### Actualizaciones futuras

```bash
# Subir cambios (ej: docker-compose.yml)
scp "D:/servidor personal/docker-compose.yml" user@ip:~/docker/docker-compose.yml

# Reconstruir solo el bot (si cambia código TypeScript)
docker compose up -d --build admin-agent-frontend

# Reconstruir solo el backend Groq (si cambia código Python)
docker compose up -d --build admin-agent-backend

# Reconstruir supermercado (si cambia su código)
docker compose up -d --build supermercado-backend
```

## Modelos de IA

### Modo AGENTE
- **Proveedor**: Groq API (gratuito)
- **Modelo**: `llama-3.3-70b-versatile`
- **Velocidad**: ~1-2 segundos por respuesta
- **Límite gratuito**: 14,400 tokens/min
- **Sistema prompt**: Asistente personal inteligente llamado Jarvis

### Modo SUPERMERCADO
- **Proveedor**: OpenRouter (cuando se enciende supermercado-backend)
- **OCR**: Tesseract + OpenCV (detecta precio/producto en foto)
- **DB**: PostgreSQL (precios, historial, descuentos)
- **Startup**: ~15 segundos (Tesseract es heavy)

## Pendiente / Futuro

- [ ] Historial de conversación persistente (PostgreSQL + admin-agent-backend)
- [ ] Comandos Docker por WhatsApp ("levanta portainer", "baja redis")
- [ ] Integración con supermercado (sincronizar precios en tiempo real)
- [ ] Domótica del hogar (controlar luces, temperatura, etc. vía WhatsApp)
- [ ] Interfaz de voz (transcripción audio → Groq)
- [ ] Backup automático de datos a Google Drive

## Notas

- **Supermercado**: Proyecto independiente en `~/docker/supermercado/`. Solo el backend se usa; frontend retirado.
- **Ollama**: Instalado pero parado. Modelos `phi3` y `qwen2` descargados. Reactivar si se necesita modelo IA local.
- **Red Docker**: Todos los servicios en `red-principal` (bridge). Comunicación interna: `http://admin-agent-backend:8002`, `http://supermercado-backend:8000`.
- **Datos persistentes**: En `./datos/` para postgres, redis, portainer, npm, etc. **NUNCA eliminar** `./datos/postgres/` si quieres preservar la BD.
- **Docker Socket**: `admin-agent-frontend` monta `/var/run/docker.sock` para controlar otros contenedores vía API REST.

## Troubleshooting

### El bot no responde

```bash
# Verificar que está corriendo
docker ps | grep admin-agent-frontend

# Ver logs
docker logs -f admin-agent-frontend

# Verificar backend
docker ps | grep admin-agent-backend

# Probar conectividad backend
docker exec admin-agent-frontend curl http://admin-agent-backend:8002/health
```

### Supermercado no se enciende

```bash
# Verificar que existe el contenedor
docker ps -a | grep supermercado-backend

# Ver logs del bot
docker logs -f admin-agent-frontend | grep -i docker

# Verificar Docker socket
ls -la /var/run/docker.sock
```

### Perdí las credenciales WhatsApp

```bash
# Borrar credenciales guardadas
rm -rf ./admin-agent-frontend/auth_info_baileys/*

# Reiniciar bot
docker compose restart admin-agent-frontend

# Ver QR en logs
docker logs -f admin-agent-frontend

# Escanear con WhatsApp nuevamente
```

---

**Última actualización:** Mayo 2026  
**Versión:** 2.0 (Bot unificado + auto-arranque selectivo)
