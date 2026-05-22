"""
Configuración centralizada del Trading Bot
Lee variables de .env y proporciona acceso tipado
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Cargar variables de .env
ENV_FILE = Path(__file__).parent / ".env"
if ENV_FILE.exists():
    load_dotenv(ENV_FILE)

# ============================================
# QUOTEX CREDENTIALS
# ============================================
TWELVE_DATA_KEY  = os.getenv("TWELVE_DATA_KEY", "")

# ============================================
# TRADE EXECUTION (Fase 2)
# ============================================
TRADE_AMOUNT     = float(os.getenv("TRADE_AMOUNT",    "5.0"))
TRADE_DURATION   = int(os.getenv("TRADE_DURATION",    "60"))
MIN_CONFIDENCE   = float(os.getenv("MIN_CONFIDENCE",  "0.7"))
MAX_OPEN_TRADES  = int(os.getenv("MAX_OPEN_TRADES",   "1"))

QUOTEX_EMAIL = os.getenv("QUOTEX_EMAIL", "")
QUOTEX_PASSWORD = os.getenv("QUOTEX_PASSWORD", "")
QUOTEX_DEMO = os.getenv("QUOTEX_DEMO", "true").lower() == "true"

# ============================================
# TELEGRAM
# ============================================
TELEGRAM_TOKEN = os.getenv("TELEGRAM_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")
TELEGRAM_ENABLED = os.getenv("TELEGRAM_ENABLED", "true").lower() == "true"

# ============================================
# TRADING PARAMETERS
# ============================================
SYMBOLS = os.getenv("SYMBOLS", "XAUUSD,EURUSD").split(",")
TIMEFRAME = os.getenv("TIMEFRAME", "5m")
RISK_PERCENT = float(os.getenv("RISK_PERCENT", "1.0"))
INITIAL_CAPITAL = float(os.getenv("INITIAL_CAPITAL", "100.0"))

# ============================================
# RISK MANAGEMENT
# ============================================
MAX_DAILY_LOSS = float(os.getenv("MAX_DAILY_LOSS", "5.0"))
MAX_TRADES_PER_DAY = int(os.getenv("MAX_TRADES_PER_DAY", "5"))
MAX_LOSS_PER_TRADE = float(os.getenv("MAX_LOSS_PER_TRADE", "3.0"))
TRADING_START_HOUR = int(os.getenv("TRADING_START_HOUR", "8"))
TRADING_END_HOUR = int(os.getenv("TRADING_END_HOUR", "17"))

# ============================================
# INDICATORS
# ============================================
EMA_FAST = int(os.getenv("EMA_FAST", "9"))
EMA_SLOW = int(os.getenv("EMA_SLOW", "21"))
RSI_PERIOD = int(os.getenv("RSI_PERIOD", "14"))
RSI_OVERBOUGHT = float(os.getenv("RSI_OVERBOUGHT", "70"))
RSI_OVERSOLD = float(os.getenv("RSI_OVERSOLD", "30"))

# ============================================
# DATABASE
# ============================================
DB_TYPE = os.getenv("DB_TYPE", "sqlite")
DB_PATH = os.getenv("DB_PATH", "./storage/trades.db")

# ============================================
# LOGGING
# ============================================
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
LOG_FILE = os.getenv("LOG_FILE", "./logs/trading_bot.log")
LOG_MAX_BYTES = int(os.getenv("LOG_MAX_BYTES", "10485760"))
LOG_BACKUP_COUNT = int(os.getenv("LOG_BACKUP_COUNT", "5"))

# ============================================
# DEBUG
# ============================================
DEBUG = os.getenv("DEBUG", "false").lower() == "true"
DRY_RUN = os.getenv("DRY_RUN", "false").lower() == "true"
VERBOSE = os.getenv("VERBOSE", "false").lower() == "true"

# ============================================
# Validaciones
# ============================================
def validate_config():
    """Valida que la configuración esté correcta"""
    errors = []

    # En modo demo, no es crítico
    if not QUOTEX_DEMO:
        if not QUOTEX_EMAIL:
            errors.append("QUOTEX_EMAIL es requerido para dinero real")
        if not QUOTEX_PASSWORD:
            errors.append("QUOTEX_PASSWORD es requerida para dinero real")

    if TELEGRAM_ENABLED:
        if not TELEGRAM_TOKEN:
            errors.append("TELEGRAM_TOKEN es requerido si TELEGRAM_ENABLED=true")
        if not TELEGRAM_CHAT_ID:
            errors.append("TELEGRAM_CHAT_ID es requerido si TELEGRAM_ENABLED=true")

    if RISK_PERCENT <= 0 or RISK_PERCENT > 5:
        errors.append("RISK_PERCENT debe estar entre 0.1 y 5.0")

    if MAX_TRADES_PER_DAY < 1:
        errors.append("MAX_TRADES_PER_DAY debe ser >= 1")

    if TRADING_START_HOUR >= TRADING_END_HOUR:
        errors.append("TRADING_START_HOUR debe ser menor que TRADING_END_HOUR")

    return errors

# Crear directorios necesarios
def create_directories():
    """Crea directorios necesarios"""
    Path("./logs").mkdir(exist_ok=True)
    Path("./storage").mkdir(exist_ok=True)
    Path("./test_data").mkdir(exist_ok=True)

# ============================================
# Información de configuración
# ============================================
def print_config():
    """Imprime la configuración activa (sin revelar credenciales)"""
    print("\n" + "="*50)
    print("TRADING BOT - CONFIGURACIÓN")
    print("="*50)
    print(f"Modo: {'DEMO' if QUOTEX_DEMO else 'DINERO REAL'}")
    print(f"Símbolos: {SYMBOLS}")
    print(f"Timeframe: {TIMEFRAME}")
    print(f"Riesgo por operación: {RISK_PERCENT}%")
    print(f"Capital inicial: ${INITIAL_CAPITAL}")
    print(f"Max pérdida diaria: {MAX_DAILY_LOSS}%")
    print(f"Max operaciones/día: {MAX_TRADES_PER_DAY}")
    print(f"Horario trading (GMT): {TRADING_START_HOUR}:00 - {TRADING_END_HOUR}:00")
    print(f"Telegram: {'Habilitado' if TELEGRAM_ENABLED else 'Deshabilitado'}")
    print(f"Debug: {DEBUG}")
    print("="*50 + "\n")

# Ejecutar validaciones al importar
if __name__ == "__main__":
    errors = validate_config()
    if errors:
        print("❌ ERRORES DE CONFIGURACIÓN:")
        for error in errors:
            print(f"   - {error}")
    else:
        print("✅ Configuración OK")
        print_config()
