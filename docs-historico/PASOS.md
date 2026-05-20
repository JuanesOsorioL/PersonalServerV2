# 📋 PASOS PARA MIGRAR A LA NUEVA ESTRUCTURA

## ⚠️ RESPALDO PREVIO (CRÍTICO)

**ANTES de hacer nada, hacer backup de todo:**

```bash
# En el servidor
cd ~/docker

# 1. Backup de la BD PostgreSQL
docker exec postgres pg_dump -U admin supermercado > ~/backup_db_$(date +%Y%m%d_%H%M%S).sql

# 2. Backup de credenciales WhatsApp
tar czf ~/backup_auth_$(date +%Y%m%d_%H%M%S).tar.gz ./admin-agent-frontend/auth_info_baileys/

# 3. Backup de TODOS los datos
tar czf ~/backup_datos_$(date +%Y%m%d_%H%M%S).tar.gz ./datos/

# Verificar backups
ls -lh ~/backup*
```

---

## 🔄 PASO 1: Renombrar carpeta actual (EN SERVIDOR)

```bash
# En el servidor, dentro de /home/usuario/
cd ~
mv docker docker_backup

# Verificar que se renombró
ls -la | grep docker
# output:
# docker_backup/
# (sin docker/)
```

---

## 📂 PASO 2: Crear estructura nueva LOCAL (Tu máquina Windows)

En `D:\servidor personal\`, ya creé la nueva estructura con:
```
docker/
├── apis/
│   ├── agente/
│   │   ├── admin-agent-backend/
│   │   └── admin-agent-frontend/
│   └── supermercado/
│       └── backend/
├── datos/
│   ├── postgres/
│   ├── redis/
│   └── (todas las carpetas vacías)
├── docker-compose.yml
├── .env.example
├── .gitignore
└── PASOS.md
```

---

## 📂 PASO 3: Mover APIs de docker_backup a docker nuevo

**EN SERVIDOR:**

```bash
# 1. Copiar admin-agent-backend a nueva estructura
cp -r ~/docker_backup/admin-agent-backend ~/docker/apis/agente/

# 2. Copiar admin-agent-frontend (incluyendo auth_info_baileys)
cp -r ~/docker_backup/admin-agent-frontend ~/docker/apis/agente/

# 3. Copiar supermercado backend
mkdir -p ~/docker/apis/supermercado/backend
cp -r ~/docker_backup/supermercado/backend/* ~/docker/apis/supermercado/backend/

# Verificar que están
ls -la ~/docker/apis/agente/
# output: admin-agent-backend/ admin-agent-frontend/

ls -la ~/docker/apis/agente/admin-agent-frontend/
# output: src/ auth_info_baileys/ package.json Dockerfile ...
```

---

## 📊 PASO 4: Mover datos (BD + persistencia)

**EN SERVIDOR:**

```bash
# 1. Copiar todos los datos (incluyendo postgres)
cp -r ~/docker_backup/datos/* ~/docker/datos/

# 2. Verificar que postgres está completo
du -sh ~/docker/datos/postgres/
# output: debe mostrar tamaño (ej: 256M) - NO debe ser vacío

# 3. Copiar .env original (tiene tus claves)
cp ~/docker_backup/.env ~/docker/.env

# Verificar contenido de .env
grep GROQ_API_KEY ~/docker/.env
# output: debe mostrar tu clave, no xxxxx
```

---

## ✅ PASO 5: Verificar que todo está en lugar

**EN SERVIDOR:**

```bash
# Verificar estructura
tree ~/docker 2>/dev/null || find ~/docker -type d | head -20

# Verificar que los datos están
ls -la ~/docker/datos/
# output:
# cloudflared/
# dozzle/
# home-assistant/
# mealie/
# n8n/
# npm/
# portainer/
# postgres/  ← CRÍTICO, debe tener contenido
# redis/
# uptime-kuma/
# vaultwarden/
# wud/

# Verificar que .env tiene valores reales
grep -E "GROQ_API_KEY|POSTGRES_PASSWORD" ~/docker/.env
# output: debe mostrar valores, no xxxxx

# Verificar auth_info_baileys
ls -la ~/docker/apis/agente/admin-agent-frontend/auth_info_baileys/
# output: debe mostrar archivos WhatsApp
```

---

## 🧪 PASO 6: Prueba con docker-compose.yml nuevo

**EN SERVIDOR:**

```bash
# 1. Entrar a la nueva carpeta
cd ~/docker

# 2. Ver el docker-compose.yml
head -20 docker-compose.yml
# Debe mostrar servicios con paths tipo: ./apis/agente/...

# 3. Validar que el archivo es válido
docker-compose config --quiet
# Si no hay output = OK
# Si hay error = revisar sintaxis

# 4. Ver imágenes disponibles
docker images | head
```

---

## 🚀 PASO 7: Levantar SOLO los 2 del agente (PRUEBA 1)

**EN SERVIDOR:**

```bash
cd ~/docker

# Levantar SOLO estos dos (no todo)
docker compose up -d admin-agent-backend admin-agent-frontend

# Esperar 10 segundos
sleep 10

# Verificar que arrancaron
docker ps | grep -E "admin-agent"
# output:
# admin-agent-backend  Up X seconds
# admin-agent-frontend Up X seconds

# Ver logs del bot
docker logs -f admin-agent-frontend

# Si ves "Setup complete" o mensajes, presiona Ctrl+C y continúa
```

**Si hay error:**
```bash
# Ver el error completo
docker logs admin-agent-frontend
docker logs admin-agent-backend

# Volver a intentar (puede tardar mientras se construye la imagen)
docker compose up -d admin-agent-frontend admin-agent-backend
```

---

## 📊 PASO 8: Verificar que PostgreSQL sigue intacto

**EN SERVIDOR:**

```bash
# Levantar postgres para chequear
docker compose up -d postgres

# Esperar 5 segundos
sleep 5

# Conectar a la BD
docker exec -it postgres psql -U admin -d supermercado

# Dentro de psql, ejecutar:
\dt
# output: debe mostrar tablas (supermercado, mealie, vaultwarden, etc.)

\q
# Salir
```

**Si postgres está vacío:**
```bash
# Restaurar del backup
docker exec -i postgres psql -U admin -d supermercado < ~/backup_db_*.sql
```

---

## 🏠 PASO 9: Levantar servicio por servicio (PRUEBA 2)

Ahora levantar servicios gradualmente para verificar que todo funciona:

```bash
cd ~/docker

# 1. Levantar Home Assistant
docker compose up -d home-assistant
docker logs -f home-assistant | grep -i "setup complete"
# Presionar Ctrl+C cuando vea "Setup complete"

# 2. Levantar Mealie
docker compose up -d mealie
sleep 5
docker ps | grep mealie
# Debe estar "Up X seconds"

# 3. Levantar Vaultwarden
docker compose up -d vaultwarden
sleep 5
docker ps | grep vaultwarden

# 4. Levantar WUD
docker compose up -d wud
sleep 5
docker ps | grep wud

# Ver todos corriendo
docker ps
```

---

## 🔗 PASO 10: Prueba de conectividad entre contenedores

```bash
cd ~/docker

# Test 1: ¿Puede el bot conectar con el backend?
docker exec admin-agent-frontend curl http://admin-agent-backend:8002/health

# Test 2: ¿Puede el backend conectar con PostgreSQL?
docker exec admin-agent-backend python -c "import psycopg2; print('OK')" 2>/dev/null || echo "Falta psycopg2"

# Test 3: ¿Puede Mealie conectar con PostgreSQL?
docker logs mealie | grep -i "database\|connected" | head -5

# Test 4: Ver que WUD ve los contenedores
docker logs wud | grep -i "found\|container" | head -5
```

---

## 📱 PASO 11: Verificar que el bot funciona

```bash
# Ver los logs del bot en tiempo real
cd ~/docker
docker logs -f admin-agent-frontend

# Prueba: envía un mensaje por WhatsApp al número del bot (3215677174)
# Escribe: "hola"
# 
# En los logs deberías ver:
# 📱 3174738789@s.whatsapp.net: hola
# (el bot procesando el mensaje)

# Presionar Ctrl+C para salir de los logs
```

---

## 🧹 PASO 12: Limpiar (después de verificar todo)

**Cuando TODO funciona correctamente:**

```bash
# Parar servicios que no necesitas ahora
docker compose stop portainer npm dozzle uptime-kuma redis n8n

# Verificar que solo están corriendo los 2 del agente + lo que levantaste
docker ps

# Si todo está bien, DESPUÉS puedes borrar el backup
# (pero NO lo hagas inmediatamente, espera 24 horas)
ls -lh ~/backup*
# Cuando estés seguro:
# rm ~/backup*
```

---

## ✅ CHECKLIST FINAL

Antes de subir a GitHub, verifica:

```bash
cd ~/docker

# ✅ Estructura correcta
[ -d apis/agente/admin-agent-backend ] && echo "✅ Backend" || echo "❌ Backend"
[ -d apis/agente/admin-agent-frontend ] && echo "✅ Frontend" || echo "❌ Frontend"
[ -d apis/supermercado/backend ] && echo "✅ Supermercado" || echo "❌ Supermercado"
[ -d datos/postgres ] && echo "✅ Datos postgres" || echo "❌ Datos postgres"

# ✅ Archivos críticos
[ -f docker-compose.yml ] && echo "✅ docker-compose.yml" || echo "❌ docker-compose.yml"
[ -f .env ] && echo "✅ .env" || echo "❌ .env"
[ -f .env.example ] && echo "✅ .env.example" || echo "❌ .env.example"
[ -f .gitignore ] && echo "✅ .gitignore" || echo "❌ .gitignore"

# ✅ Contenedores corriendo
docker ps | grep admin-agent-frontend && echo "✅ Bot corriendo" || echo "❌ Bot no corriendo"

# ✅ BD intacta
docker exec -i postgres psql -U admin -d supermercado -c "\dt" | wc -l | grep -v "^0$" && echo "✅ BD con tablas" || echo "❌ BD vacía"

# ✅ auth_info_baileys
[ -d apis/agente/admin-agent-frontend/auth_info_baileys ] && echo "✅ WhatsApp creds" || echo "❌ WhatsApp creds"
```

---

## 📤 PASO 13: Subir a GitHub (cuando TODO está verificado)

```bash
cd ~/docker

# 1. Inicializar git
git init
git add .
git status  # Ver qué se agregará

# 2. Crear commit
git commit -m "Reorganize: new apis/ and datos/ structure with unified bot"

# 3. Agregar remote
git branch -M main
git remote add origin https://github.com/TU_USUARIO/servidor-personal.git

# 4. Push
git push -u origin main
```

---

## 🆘 TROUBLESHOOTING

### "Can't find docker-compose.yml"
```bash
cd ~/docker
# Verificar que estás en la carpeta correcta
pwd
ls docker-compose.yml
```

### "database mealie does not exist"
```bash
cd ~/docker
docker exec -it postgres psql -U admin -d supermercado
CREATE DATABASE mealie;
CREATE DATABASE vaultwarden;
\q
docker restart mealie vaultwarden
```

### "Permission denied: ./datos/postgres"
```bash
cd ~/docker
sudo chown -R 999:999 ./datos/postgres/
sudo chmod -R 755 ./datos/postgres/
```

### "Port 8080 is already in use"
```bash
# Dozzle está usando 9999 ahora, no 8080
# Si hay conflicto con 9999:
sudo lsof -i :9999
# Cambiar en docker-compose.yml si es necesario
```

---

## 🎯 Próximo paso

Cuando hayas completado TODOS los pasos:
- El docker nuevo funciona igual que el docker_backup
- Los datos están seguros en `./datos/`
- El bot sigue conectado a WhatsApp
- Git está listo para push

**Avísame cuando termine cada PASO para que verifiquemos juntos.**
