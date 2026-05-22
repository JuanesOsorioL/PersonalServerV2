# Trading Bot — Opciones Binarias

**Estado:** Fase 2 activa (Simulación demo)
**Última actualización:** 2026-05-13
**Objetivo:** Bot automático para trading de opciones binarias con análisis de velas japonesas

> **Advertencia de Riesgo:** Las opciones binarias son instrumentos de alto riesgo. Este bot NO garantiza ganancias. 90% de traders pierden. Usa con dinero que puedas perder.

---

## Estado Actual

El bot está en **Fase 2 — Simulación automática**:
- Descarga precios reales de Binance (crypto) y Twelve Data (forex/oro) en tiempo real
- Calcula RSI, EMA, MACD, ATR con la librería `ta`
- Genera señales BUY/SELL automáticamente
- Ejecuta trades en simulación local (WIN/LOSS basado en confianza de la señal)
- Guarda historial completo en SQLite
- Envía notificaciones a Telegram al ejecutar y al recibir resultado

> Python 3.11 no es compatible con pyquotex (requiere >=3.12), por eso opera en simulación local. Para conectar al broker real de Quotex se necesita Python 3.12.

---

## Fases del Proyecto

| Fase | Estado | Descripción |
|------|--------|-------------|
| Fase 0 | Completada | Aprender velas + indicadores |
| Fase 1 | Completada | Bot analizador — señales por Telegram sin auto-ejecución |
| Fase 2 | **Activa** | Auto-ejecución en simulación demo + historial + Telegram resultados |
| Fase 3 | Pendiente | Conectar a cuenta demo real de Quotex (requiere Python 3.12) |
| Fase 4 | Pendiente | Dinero real ($50 capital inicial) |

---

## Quick Start

### Requisitos
- Python 3.11+
- Cuenta Quotex (gratis, para demo)
- Bot de Telegram (token via @BotFather)

### Instalación
```bash
cd D:\trading-bot
python -m venv venv
venv\Scripts\activate

pip install numpy==1.26.0
pip install pandas==2.1.1
pip install -r requirements.txt
```

### Configuración
```bash
copy .env.example .env
# Editar .env con tus credenciales
```

### Ejecutar
```bash
# Correr el bot
python main.py

# Ver estadísticas de trades
python main.py --stats

# Borrar historial y empezar de cero
python main.py --reset
```

---

## Comandos disponibles

| Comando | Descripción |
|---------|-------------|
| `python main.py` | Inicia el bot en modo automático |
| `python main.py --stats` | Muestra estadísticas: ganadas, perdidas, P&L, racha |
| `python main.py --reset` | Borra el historial (pide confirmación) |

### Ejemplo de `--stats`
```
+------------------------------------------+
|   ESTADISTICAS DEL BOT                   |
+------------------------------------------+
|   Total trades:   23                     |
|   Ganadas:        14  (60.9%)            |
|   Perdidas:        9  (39.1%)            |
|   P&L neto:       +$12.35                |
|   Mejor trade:    +$4.25 (BTCUSD BUY)   |
|   Peor trade:     -$5.00 (ETHUSD SELL)  |
|   Racha actual:   3 WIN seguidas         |
+------------------------------------------+
|   Por simbolo:                           |
|     BTCUSD   12 trades  58% win  +$8.50  |
|     ETHUSD   11 trades  64% win  +$3.85  |
+------------------------------------------+
```

---

## Configuración (.env)

```env
# Broker
QUOTEX_EMAIL=tu@email.com
QUOTEX_PASSWORD=tucontraseña
QUOTEX_DEMO=true

# Telegram
TELEGRAM_TOKEN=123456789:ABC...
TELEGRAM_CHAT_ID=987654321

# Símbolos (Crypto via Binance, Forex/Oro via Twelve Data)
SYMBOLS=BTCUSD,ETHUSD
# SYMBOLS=XAUUSD,EURUSD,GBPUSD   (requiere TWELVE_DATA_KEY)
TWELVE_DATA_KEY=                  # gratis en twelvedata.com

# Timeframe
TIMEFRAME=1m   # 1m, 5m, 15m, 30m, 1h

# Indicadores — umbrales para señales
RSI_OVERBOUGHT=60   # SELL cuando RSI > este valor
RSI_OVERSOLD=40     # BUY  cuando RSI < este valor

# Ejecución de órdenes
TRADE_AMOUNT=5.0        # $ por operación
TRADE_DURATION=60       # segundos que dura cada trade
MIN_CONFIDENCE=0.6      # confianza mínima para entrar (0.6 = 60%)
MAX_OPEN_TRADES=1       # máx trades simultáneos

# Límites de riesgo
MAX_DAILY_LOSS=25.0     # $ máximo de pérdida en un día
MAX_TRADES_PER_DAY=5    # máximo de trades en un día
```

---

## Arquitectura

```
trading-bot/
├── main.py                  # Punto de entrada + CLI (--stats, --reset)
├── config.py                # Configuración global desde .env
├── requirements.txt
├── .env                     # Credenciales (NO subir a git)
├── .env.example             # Template
│
├── broker/
│   ├── quotex_client.py     # Cliente Quotex (3 modos: quotexapi / pyquotex / SIMULACION)
│   └── order_executor.py    # Ciclo completo: señal → ejecutar → esperar → resultado
│
├── analysis/
│   ├── indicators.py        # RSI, EMA, MACD, ATR, Bollinger (librería ta)
│   ├── patterns.py          # Hammer, Doji, cruces EMA
│   └── signals.py           # Lógica BUY/SELL/HOLD + scoring de confianza
│
├── data/
│   └── feed.py              # Binance REST API (crypto) + Twelve Data (forex/oro)
│
├── storage/
│   ├── database.py          # SQLite: trades, signals, performance
│   └── trades.db            # Historial de operaciones
│
├── alerts/
│   ├── telegram_bot.py      # Notificaciones: inicio, señal, ejecutando, resultado, error
│   └── logger.py            # Logging a archivo + consola
│
└── tests/
    ├── test_indicators.py
    └── test_signals.py
```

---

## Estrategia de señales

| Señal | Condición | Confianza base |
|-------|-----------|----------------|
| BUY   | RSI < RSI_OVERSOLD (40) | 50% base |
| SELL  | RSI > RSI_OVERBOUGHT (60) | 50% base |
| HOLD  | RSI entre 40-60 | — no opera |

Bonos de confianza (acumulables):
- RSI extremo (< 30 o > 65): +20%
- EMA confirma dirección: +15%
- Separación EMA > 0.1%: +10%
- MACD confirma: +10%

Solo entra al trade si confianza >= MIN_CONFIDENCE (60% por defecto).

---

## Flujo de Telegram

```
Al iniciar el bot:
  🤖 Trading Bot iniciado | Modo: DEMO | Símbolos: BTCUSD, ETHUSD

Al detectar señal y ejecutar:
  🔴 Ejecutando: VENTA (PUT) — ETHUSD
  💵 Monto: $5.00 | Duración: 60s | Confianza: 70%
  📝 RSI=61.2 (sobrecomprado > 60)
  ⏳ Esperando resultado...

60 segundos después:
  ✅ WIN — ETHUSD
  Dirección: SELL | P&L: +$4.25
  💰 Balance demo: $104.25

  — o —

  ❌ LOSS — ETHUSD
  Dirección: SELL | P&L: -$5.00
  💰 Balance demo: $95.00
```

---

## Fuentes de datos

| Activo | Fuente | API Key |
|--------|--------|---------|
| BTCUSD, ETHUSD, BNBUSD, SOLUSD | Binance REST | No requerida |
| XAUUSD, EURUSD, GBPUSD, USDJPY | Twelve Data | Gratis en twelvedata.com (800 req/día) |

---

## Reglas de riesgo

- Max pérdida diaria: $25 (configurable via MAX_DAILY_LOSS)
- Max trades por día: 5 (configurable via MAX_TRADES_PER_DAY)
- Max trades simultáneos: 1 (configurable via MAX_OPEN_TRADES)
- Confianza mínima para entrar: 60%
- Un solo trade por símbolo a la vez

---

## Tech Stack

| Componente | Librería |
|------------|----------|
| Indicadores técnicos | `ta==0.11.0` |
| Datos de mercado | `requests` (Binance/Twelve Data REST) |
| Base de datos | `sqlite3` (built-in) |
| Alertas | `python-telegram-bot==20.3` |
| Configuración | `python-dotenv==1.0.0` |
| Análisis | `pandas==2.1.1`, `numpy==1.26.0` |

---

## Advertencias importantes

1. **90% de traders pierden** en opciones binarias
2. La simulación local NO es igual que ejecutar en el broker real
3. Backtesting no garantiza resultados futuros
4. Nunca operar con dinero que no puedas perder
5. Objetivo realista: 1-2% mensual (no 50%)

---

## Changelog

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 0.1.0 | 2025-05-13 | Setup inicial, estructura base, Fase 0 |
| 0.1.3 | 2025-05-13 | Fix imports, 5/5 tests pasados |
| 0.2.0 | 2025-05-13 | Fase 1: señales RSI+EMA, Telegram, Binance feed |
| 0.3.0 | 2025-05-13 | Fase 2: simulación automática, historial SQLite, resultado Telegram |
| 0.3.1 | 2026-05-13 | Fix HTML en Telegram, ajuste RSI thresholds (40/60), MAX_DAILY_LOSS=25 |
| 0.3.2 | 2026-05-13 | CLI: `--stats` y `--reset` para gestión del historial |

---

**Autor:** Pjer
**Python:** 3.11 (Windows)
**Status:** Fase 2 activa — simulación automática con historial y Telegram
