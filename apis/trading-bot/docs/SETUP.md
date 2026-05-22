# Setup - Instalación paso a paso

## Requisitos Previos

- **Windows 10+** (o Linux/Mac)
- **Python 3.10+** - [Descargar](https://www.python.org/downloads/)
- **pip** (se instala con Python)
- **Git** (opcional) - [Descargar](https://git-scm.com/)

## Paso 1: Verificar Python

```bash
python --version
# Esperado: Python 3.10.x o superior

pip --version
# Esperado: pip 23.x o superior
```

Si no funciona, reinstala Python asegurándote de marcar "Add Python to PATH".

## Paso 2: Clonar / Descargar el Proyecto

### Opción A: Con Git (Recomendado)
```bash
cd D:\
git clone https://github.com/tuuser/trading-bot.git
cd trading-bot
```

### Opción B: Descargar ZIP
1. Descarga el zip del proyecto
2. Extrae en `D:\trading-bot`
3. Abre PowerShell o CMD en esa carpeta

## Paso 3: Crear Entorno Virtual

```bash
# Windows
python -m venv venv
venv\Scripts\activate

# Linux/Mac
python3 -m venv venv
source venv/bin/activate
```

**Nota:** El prompt debe cambiar a `(venv) ...` indicando que el entorno virtual está activo.

## Paso 4: Instalar Dependencias

```bash
pip install -r requirements.txt
```

Esto instalará:
- `pandas` - Análisis de datos
- `ta-lib` - Indicadores técnicos
- `websocket-client` - Conexión WebSocket
- `python-telegram-bot` - Notificaciones
- Y más...

⏳ Esto puede tardar 2-3 minutos.

## Paso 5: Configurar Variables de Entorno

```bash
# Copiar archivo de ejemplo
copy .env.example .env          # Windows
# cp .env.example .env          # Linux/Mac

# Editar .env con tus datos
# En Windows:
# - Abre .env con Notepad
# - Completa QUOTEX_EMAIL y QUOTEX_PASSWORD
# - Guarda
```

**IMPORTANTE:** No compartir .env con tus credenciales reales.

## Paso 6: Crear Directorios Necesarios

```bash
# Windows
mkdir logs
mkdir storage
mkdir test_data

# Linux/Mac
mkdir -p logs storage test_data
```

## Paso 7: Verificar Instalación

```bash
python tests/test_setup.py
```

**Esperado:**
```
✅ Todos los módulos se importaron correctamente
✅ Configuración validada
✅ Position sizer funcionando
...
🎉 ¡Todo está listo para Fase 1!
```

Si ves errores, sigue las instrucciones de debugging abajo.

## Paso 8: Registrarse en Quotex (Demo)

1. Ir a https://quotex.io/es/
2. Crear cuenta (email/contraseña)
3. Verificar email
4. Ir a "Demo Trading"
5. Recibir $10,000 virtuales
6. Practicar manualmente 50+ operaciones

## Paso 9: Ejecutar Bot (Fase 1)

```bash
python main.py
```

Esperado:
```
=====================================
🤖 TRADING BOT INICIADO
=====================================
Timestamp: 2025-05-13T10:30:45
Versión: 0.1.0 (Fase 1 - Analizador)
Modo: DEMO
✅ Configuración validada
...
```

Presiona `CTRL+C` para detener.

---

## 🔧 Debugging

### Error: "ModuleNotFoundError: No module named 'ta-lib'"

```bash
# Reinstalar ta-lib
pip uninstall ta-lib -y
pip install ta-lib --upgrade
```

Si sigue fallando, es un problema conocido en Windows. Alternativa:
```bash
pip install pandas-ta
# (cambiar en indicators.py)
```

### Error: "Python no se reconoce"

Python no está en el PATH. Soluciones:
1. Reinstala Python marcando "Add Python to PATH"
2. O usa la ruta completa:
   ```bash
   C:\Users\TuUsuario\AppData\Local\Programs\Python\Python310\python.exe main.py
   ```

### Error: "dotenv not found"

Falta instalar dependencias:
```bash
pip install -r requirements.txt
```

### Error: "venv\Scripts\activate: no such file"

El entorno virtual no se creó:
```bash
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

### Error: "QUOTEX_EMAIL is missing"

Falta configurar .env:
```bash
# Copiar y editar
copy .env.example .env
# Editar .env y agregar credenciales
```

---

## 📋 Checklist Post-Instalación

- [ ] Python 3.10+ instalado
- [ ] Entorno virtual creado y activado
- [ ] Dependencias instaladas (`pip install -r requirements.txt`)
- [ ] Archivo `.env` configurado
- [ ] Directorios creados (`logs/`, `storage/`)
- [ ] `test_setup.py` ejecutado exitosamente
- [ ] Cuenta Quotex demo creada
- [ ] Bot ejecutado sin errores (`python main.py`)

---

## 📱 Siguientes Pasos

1. **Aprender Velas Japonesas** (1 semana)
   - Ver videos en YouTube
   - Practicar identificar patrones
   - Operar manualmente en demo

2. **Implementar Fase 1** (1 semana)
   - Conectar con Quotex WebSocket
   - Implementar indicadores
   - Generar señales por Telegram

3. **Backtesting** (3 días)
   - Probar estrategia con datos históricos
   - Alcanzar win rate > 55%

4. **Demo Automático** (1 semana)
   - Bot ejecuta órdenes en demo
   - 100 operaciones de prueba

5. **Dinero Real** (opcional)
   - Solo después de éxito consistente
   - Comenzar con capital pequeño ($50)

---

## 💡 Tips

- **Mantén activado el virtual env:** Siempre que trabajes en el proyecto, activa el venv primero
- **Actualiza dependencias:** `pip install -r requirements.txt --upgrade`
- **Lee los logs:** `logs/trading_bot.log` tiene información detallada
- **Commiteq cambios:** Si usas Git, haz commit regularmente

---

## 📞 Soporte

Si tienes errores durante la instalación:
1. Lee el mensaje de error completo
2. Copia el error
3. Busca en Google: "[error] + trading bot python"
4. Revisa `logs/trading_bot.log` para más detalles

---

**¡Éxito con la instalación!**
