# Servidor Docker Personal — Documentación

> **Servidor:** Ubuntu 24.04.4 LTS  
> **RAM:** 56 GB | **Disco:** 1 TB  
> **IP local:** 192.168.20.200  
> **Hostname:** docker-server  
> **Dominio público:** juanesdev.dpdns.org  

---

## 1. Sistema base

### Utilidades instaladas
```bash
sudo apt install -y curl wget git nano htop unzip ca-certificates gnupg lsb-release ufw net-tools
```

### Configuraciones aplicadas
```bash
sudo timedatectl set-timezone America/Bogota
sudo hostnamectl set-hostname docker-server
```

### Actualizaciones de seguridad automáticas
```bash
sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure unattended-upgrades
```

---

## 2. SSH

### Servidor SSH instalado y habilitado
```bash
sudo apt install -y openssh-server
sudo ufw allow OpenSSH
sudo systemctl enable --now ssh
```

### Autenticación por llave (sin contraseña)
- Llave generada en el PC cliente: `ssh-keygen -t ed25519`
- Llave copiada al servidor desde PowerShell (Windows):
```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh juanes@192.168.20.200 "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
```

### SSH endurecido — `/etc/ssh/sshd_config`
```
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
```

### Alias SSH en PC cliente — `~/.ssh/config`
```
Host servidor
    HostName 192.168.20.200
    User juanes
    Port 22
```
Entrada rápida: `ssh servidor`

---

## 3. Seguridad adicional

### fail2ban
```bash
sudo apt install -y fail2ban
sudo systemctl enable --now fail2ban
```
Banea automáticamente IPs con múltiples intentos fallidos.

---

## 4. IP estática en el servidor

Configurada vía **netplan** — `/etc/netplan/50-cloud-init.yaml`:
```yaml
network:
  version: 2
  renderer: networkd
  ethernets:
    enp3s0:
      dhcp4: no
      addresses:
        - 192.168.20.200/24
      routes:
        - to: default
          via: 192.168.20.1
      nameservers:
        addresses:
          - 1.1.1.1
          - 8.8.8.8
```
```bash
sudo chmod 600 /etc/netplan/*.yaml
sudo netplan try
```

---

## 5. Docker

### Instalación oficial
```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

### Usuario sin sudo
```bash
sudo usermod -aG docker $USER
```

---

## 6. Estructura de carpetas

```
~/docker/
├── docker-compose.yml
├── .env
├── datos/
│   ├── postgres/
│   ├── redis/
│   ├── n8n/
│   ├── npm/
│   ├── portainer/
│   ├── dozzle/
│   ├── uptime-kuma/
│   └── cloudflared/
└── apis/
    └── (aquí van tus APIs personalizadas)
```

Creación:
```bash
mkdir -p ~/docker/datos/{postgres,redis,n8n,npm,portainer,dozzle,uptime-kuma,cloudflared}
mkdir -p ~/docker/apis
```

---

## 7. Stack de servicios — docker-compose.yml

Red compartida: **red-principal** (todas las APIs nuevas se conectan con `external: true`)

### Servicios activos

| Servicio | Puerto local | Descripción |
|---|---|---|
| Portainer | 9000 | Gestión visual de contenedores |
| Nginx Proxy Manager (NPM) | 81 (admin), 80, 443 | Proxy reverso |
| Cloudflared | — | Túnel Cloudflare |
| Dozzle | 8080 | Logs de contenedores en tiempo real |
| Uptime Kuma | 3001 | Monitoreo de servicios |
| PostgreSQL | 5432 (interno) | Base de datos principal |
| Redis | 6379 (interno) | Cache y colas |
| pgAdmin | 5050 | Administrador visual de postgres |
| n8n | 5678 | Automatizaciones y workflows |

### Acceso local

| Servicio | URL local |
|---|---|
| Portainer | http://192.168.20.200:9000 |
| NPM | http://192.168.20.200:81 |
| n8n | http://192.168.20.200:5678 |
| Uptime Kuma | http://192.168.20.200:3001 |
| pgAdmin | http://192.168.20.200:5050 |
| Dozzle | http://192.168.20.200:8080 |

### Variables de entorno — .env
```env
POSTGRES_USER=postgresJuan
POSTGRES_PASSWORD=***
POSTGRES_DB=misApis
PGADMIN_EMAIL=***
PGADMIN_PASSWORD=***
CLOUDFLARE_TUNNEL_TOKEN=***
```

### Comandos útiles
```bash
cd ~/docker
docker compose up -d       # levantar todo
docker compose stop        # detener (sin eliminar)
docker compose start       # volver a levantar
docker compose ps          # ver estado
docker compose logs -f     # ver logs en tiempo real
docker system prune        # limpiar imágenes/contenedores viejos
```

---

## 8. Base de datos

- **Motor:** PostgreSQL 16
- **Usuario:** postgresJuan
- **Base de datos:** misApis
- **Host interno (entre contenedores):** `postgres:5432`
- La base de datos se creó manualmente al inicio:
```bash
docker exec -it postgres psql -U postgresJuan -c "CREATE DATABASE misApis;"
```

---

## 9. Dominio y túnel público

### Dominio
- **Registrador:** DigitalPlat FreeDomain (dash.domain.digitalplat.org)
- **Dominio:** `juanesdev.dpdns.org`
- **DNS gestionado por:** Cloudflare

### Cloudflare Tunnel
- **Nombre del túnel:** túnel-Personal
- **ID:** 132e794b-11fd-443f-bcb1-85ba95ce9891
- **Tipo:** nuboso (cloudflare managed)
- **Token:** guardado en `.env` como `CLOUDFLARE_TUNNEL_TOKEN`

### Rutas configuradas (Public Hostnames)

| URL pública | Servicio interno |
|---|---|
| https://n8n.juanesdev.dpdns.org | http://n8n:5678 |
| https://status.juanesdev.dpdns.org | http://uptime-kuma:3001 |
| https://portainer.juanesdev.dpdns.org | http://portainer:9000 |
| https://pgadmin.juanesdev.dpdns.org | http://pgadmin:80 |

> ⚠️ El certificado SSL está en **Pending Validation** — puede tardar hasta 2 horas en activarse.

---

## 10. Agregar una API propia

### Estructura
```
~/docker/apis/mi-api/
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
└── app/
    └── main.py
```

### Dockerfile (Python/FastAPI)
```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### docker-compose.yml de la API
```yaml
services:
  mi-api:
    build: .
    container_name: mi-api
    restart: unless-stopped
    networks:
      - red-principal

networks:
  red-principal:
    external: true
```

### Subir código al servidor
```bash
# Desde PC (PowerShell)
scp -r "C:\ruta\mi-api" juanes@192.168.20.200:~/docker/apis/

# O con git en el servidor
cd ~/docker/apis
git clone https://github.com/usuario/mi-api.git
```

### Levantar la API
```bash
cd ~/docker/apis/mi-api
docker compose up -d --build
```

### Exponer la API públicamente
En Cloudflare Zero Trust → túnel-Personal → Rutas → Published Application:
- Subdominio: `mi-api`
- Dominio: `juanesdev.dpdns.org`
- Servicio: `http://mi-api:8000`

Resultado: `https://mi-api.juanesdev.dpdns.org`

---

## 11. Notas importantes

- **CGNAT:** El router tiene IP `100.117.73.6` — no hay IP pública directa. Por eso se usa Cloudflare Tunnel.
- **UFW + Docker:** Docker bypasea UFW. Los contenedores que no deben ser públicos NO se publican con `-p`. Solo se accede a ellos por el túnel.
- **Swap:** No necesario con 56 GB de RAM.
- **Datos persistentes:** Siempre en `~/docker/datos/` — sobreviven a `docker compose down`.
- **Script de URLs:** `~/docker/ver-urls.sh` para ver URLs activas de quick tunnels.

