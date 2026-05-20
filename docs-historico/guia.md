~/docker/apis/
└── mi-api/
    ├── Dockerfile
    ├── docker-compose.yml
    ├── requirements.txt
    └── app/
        └── main.py


FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]




services:
  mi-api:
    build: .
    container_name: mi-api
    restart: unless-stopped
    networks:
      - red-principal

networks:
  red-principal:
    external: true   # ← se conecta a la red principal que ya existe





    ¿Cómo subes el código al servidor?
Opción 1 — SCP (para subir directo desde tu PC, bueno para pruebas):
powershell# Desde PowerShell en tu PC
scp -r C:\ruta\mi-api juanes@192.168.20.200:~/docker/apis/
Opción 2 — Git (recomendada para desarrollo continuo):
bash# En el servidor, dentro de ~/docker/apis/
git clone https://github.com/tu-usuario/mi-api.git

# Para actualizar cuando hagas cambios:
cd ~/docker/apis/mi-api
git pull
docker compose up -d --build

Para levantar la API
bashcd ~/docker/apis/mi-api
docker compose up -d --build
El --build reconstruye la imagen con el código nuevo cada vez que hagas cambios.

El flujo completo resumido
Tu PC  →  git push  →  GitHub
                          ↓
               servidor: git pull
                          ↓
               docker compose up --build
                          ↓
               API corriendo en red-principal
                          ↓
               NPM enruta api.tudominio.com → mi-api:8000
¿Tienes ya una API en Python o en qué lenguaje vas a trabajar? Así te armo el Dockerfile exacto para tu caso.




pasar archivos:


powershellscp "D:\servidor personal\docker-compose.yml" juanes@192.168.20.200:~/docker/
scp "D:\servidor personal\.env" juanes@192.168.20.200:~/docker/
Si sigue fallando, la alternativa más fácil es pararte en esa carpeta primero:
powershellcd "D:\servidor personal"
scp docker-compose.yml juanes@192.168.20.200:~/docker/
scp .env juanes@192.168.20.200:~/docker/