# Guía de Setup - Servidor Personal con Docker

Instrucciones para clonar, configurar y actualizar el proyecto desde GitHub manteniendo tus datos.

---

## 🚀 Setup inicial (Primera vez)

### 1. Clonar el repositorio

```bash
git clone https://github.com/TU_USUARIO/servidor-personal.git ~/docker
cd ~/docker
```

### 2. Crear archivo `.env` con tus credenciales

```bash
# Copiar plantilla
cp .env.example .env

# Editar con tus valores
nano .env

# Llenar:
# GROQ_API_KEY=tu_clave
# POSTGRES_PASSWORD=tu_contraseña
# OPENROUTER_API_KEY=tu_clave
# WUD_DISCORD_WEBHOOK=tu_webhook
# etc.
```

### 3. Crear estructura de volúmenes (BD y datos)

```bash
# Crear carpeta de datos (si no existe)
mkdir -p datos/{postgres,redis,portainer,npm,n8n,mealie,vaultwarden,wud,home-assistant}

# Asignar permisos
chmod -R 755 datos/
```

### 4. Iniciar todos los servicios

```bash
# Opción A: Solo los 2 contenedores del agente
docker compose up -d admin-agent-frontend admin-agent-backend

# Opción B: Todo (incluyendo BD, Home Assistant, etc.)
docker compose up -d

# Verificar
docker ps
```

### 5. Primera configuración

**Crear bases de datos en PostgreSQL:**
```bash
docker exec -it postgres psql -U admin -d supermercado

# Dentro de psql:
CREATE DATABASE mealie;
CREATE DATABASE vaultwarden;
\q
```

**Escanear QR de WhatsApp:**
```bash
docker logs -f admin-agent-frontend
# Escanear QR con WhatsApp en número 3215677174
```

---

## 📦 Actualizar desde GitHub (Mantiene tus datos)

### El flujo seguro:

```bash
cd ~/docker

# 1. Descargar cambios (NO aplica aún)
git pull origin main

# 2. Reconstruir servicios que cambiaron
docker compose up -d --build

# 3. Verificar
docker ps
docker logs -f admin-agent-frontend
```

**¿Y mis datos?** ✅ **Están seguros:**
- `./datos/postgres/` → NO se toca (está en .gitignore)
- `./datos/mealie/`, `./datos/vaultwarden/`, etc. → NO se tocan
- Archivos en `./admin-agent-frontend/auth_info_baileys/` → NO se tocan
- `.env` → NO se toca (está en .gitignore)

Git **solo actualiza** código y configuración de contenedores, no datos.

---

## 🔄 Casos comunes de actualización

### Cambió el código de admin-agent-frontend

```bash
git pull
docker compose up -d --build admin-agent-frontend
docker logs -f admin-agent-frontend
```

### Cambió docker-compose.yml (nuevo servicio o puerto)

```bash
git pull
docker compose up -d
docker ps
```

### Cambió solo README o documentación

```bash
git pull
# No requiere reconstruir contenedores
```

### Cambió .env.example (nueva variable)

```bash
git pull
nano .env  # Agregar la nueva variable manualmente
docker restart admin-agent-frontend  # Si es crítico
```

---

## 🛑 Parar servicios sin perder datos

```bash
# Parar solo el bot
docker stop admin-agent-frontend

# Parar todo excepto PostgreSQL (preserva BD)
docker compose stop --no-deps portainer npm dozzle home-assistant mealie vaultwarden

# Parar TODO (incluyendo PostgreSQL, pero sin borrar datos)
docker compose stop

# Reanudar después
docker compose start
```

---

## 🗑️ Limpiar (sin perder datos)

```bash
# Eliminar imágenes no usadas
docker image prune -a

# Eliminar volúmenes huérfanos
docker volume prune

# Rebuild completo (mantiene datos)
docker compose down --remove-orphans
docker compose up -d --build
```

---

## ⚠️ Operaciones PELIGROSAS (Datos en riesgo)

**NUNCA hagas esto sin backup:**

```bash
# ❌ Elimina TODOS los datos
docker compose down -v

# ❌ Borra volumen de PostgreSQL
docker volume rm docker_postgres_data

# ❌ Borra carpeta de datos (irreversible)
rm -rf ./datos/
```

**Si necesitas hacer limpieza, SIEMPRE haz backup primero:**
```bash
# Backup de BD
docker exec postgres pg_dump -U admin supermercado > ~/backup_supermercado.sql

# Backup de volúmenes
tar czf ~/datos_backup.tar.gz ./datos/
```

---

## 📊 Ver estado y logs

```bash
# Ver todos los contenedores
docker ps -a

# Ver logs del bot en tiempo real
docker logs -f admin-agent-frontend

# Ver logs de un servicio específico
docker logs -f mealie
docker logs -f vaultwarden
docker logs -f home-assistant

# Ver últimas 50 líneas
docker logs --tail 50 admin-agent-frontend

# Seguir solo errores
docker logs -f admin-agent-frontend | grep -i error
```

---

## 🔐 Seguridad

### Antes de subir a GitHub

✅ Verificar que `.gitignore` incluye:
- `.env` (archivo real)
- `datos/` (BD)
- `auth_info_baileys/`
- `node_modules/`, `__pycache__/`

✅ Verificar que NO hay secretos en:
- README.md (no poner URLs de ejemplo con datos reales)
- docker-compose.yml (no poner contraseñas)
- Código fuente (no hardcodear API keys)

### En el servidor

```bash
# Antes de usar:
chmod 600 .env        # Solo tú puedes leer
chmod 700 ./datos/    # Solo tú puedes acceder
```

---

## 🆘 Troubleshooting

### "database mealie does not exist"
```bash
docker exec -it postgres psql -U admin -d supermercado
CREATE DATABASE mealie;
\q
docker restart mealie
```

### "Can't connect to postgres"
```bash
docker ps | grep postgres  # ¿Está corriendo?
docker logs -f postgres     # Ver error
```

### "Port 8080 is already in use"
```bash
# Encontrar qué lo usa
sudo lsof -i :8080

# O cambiar en docker-compose.yml
# 8080:80 → 8081:80
```

### Quiero volver a una versión anterior
```bash
git log --oneline           # Ver commits
git checkout abc123         # Volver a commit abc123
docker compose up -d --build
```

---

## 📝 Flujo de trabajo recomendado

```bash
# Cada mañana
cd ~/docker
git pull                    # Traer cambios de GitHub
docker compose up -d        # Levantar servicios

# Ver que todo está bien
docker ps
docker logs -f admin-agent-frontend

# Si hay problema, diagnosticar
docker logs admin-agent-frontend | tail -20
```

---

## 🚀 Variables de entorno importantes

Mantener actualizado en `.env`:

| Variable | Dónde obtenerla | Vigencia |
|----------|---|---|
| `GROQ_API_KEY` | https://console.groq.com | Indefinida |
| `OPENROUTER_API_KEY` | https://openrouter.ai/keys | Indefinida |
| `POSTGRES_PASSWORD` | Crear propia | Indefinida |
| `CLOUDFLARE_TUNNEL_TOKEN` | https://dash.cloudflare.com | Según configuración |
| `WUD_DISCORD_WEBHOOK` | Discord servidor → canal | Indefinida (hasta que borres webhook) |

---

## 📞 Soporte

Si algo no funciona:

1. **Ver logs:** `docker logs -f [contenedor]`
2. **Verificar BD:** `docker exec -it postgres psql -U admin -d supermercado`
3. **Reconstruir:** `docker compose up -d --build`
4. **Reset:** `docker compose restart`

---

**Última actualización:** Mayo 2026  
**Versión:** 1.0
