"""
Fuentes de datos de mercado

Proveedores:
  1. Binance REST API  — crypto (gratis, sin key)
  2. Twelve Data API  — forex + oro + crypto (gratis con key, 800 calls/día)

Configuración en .env:
  TWELVE_DATA_KEY=tu_key  (obtener gratis en twelvedata.com)
"""

import logging
import os
import requests
from typing import List, Dict, Optional

logger = logging.getLogger(__name__)

BINANCE_URL   = "https://api.binance.com/api/v3/klines"
TWELVEDATA_URL = "https://api.twelvedata.com/time_series"

# Símbolos propios → ticker de Binance (solo crypto)
BINANCE_MAP = {
    "BTCUSD":  "BTCUSDT",
    "ETHUSD":  "ETHUSDT",
    "BNBUSD":  "BNBUSDT",
    "SOLUSD":  "SOLUSDT",
}

# Símbolos propios → ticker de Twelve Data
TWELVEDATA_MAP = {
    "XAUUSD": "XAU/USD",
    "EURUSD": "EUR/USD",
    "GBPUSD": "GBP/USD",
    "USDJPY": "USD/JPY",
    "BTCUSD": "BTC/USD",
    "ETHUSD": "ETH/USD",
}

# Timeframes → intervalos de Binance
BINANCE_TF = {
    "1m": "1m", "5m": "5m", "15m": "15m",
    "30m": "30m", "1h": "1h", "4h": "4h", "1d": "1d",
}

# Timeframes → intervalos de Twelve Data
TWELVEDATA_TF = {
    "1m": "1min", "5m": "5min", "15m": "15min",
    "30m": "30min", "1h": "1h", "4h": "4h", "1d": "1day",
}


class MarketFeed:
    """Descarga velas OHLCV usando Binance o Twelve Data"""

    def __init__(self):
        self.twelve_key = os.getenv("TWELVE_DATA_KEY", "")

    def get_candles(
        self,
        symbol: str,
        timeframe: str = "5m",
        limit: int = 100,
    ) -> List[Dict]:
        """
        Descarga velas OHLCV para un símbolo.
        Elige automáticamente el proveedor según el símbolo.
        """
        sym = symbol.upper().replace("-", "").replace("/", "").replace("_", "")

        # Crypto → Binance (sin key)
        if sym in BINANCE_MAP:
            return self._from_binance(sym, timeframe, limit)

        # Forex/Oro → Twelve Data (necesita key gratis)
        if sym in TWELVEDATA_MAP:
            if not self.twelve_key:
                logger.warning(
                    f"Para {sym} necesitas TWELVE_DATA_KEY en .env\n"
                    f"  → Regístrate gratis en https://twelvedata.com\n"
                    f"  → Agrega al .env: TWELVE_DATA_KEY=tu_key_aqui"
                )
                return []
            return self._from_twelvedata(sym, timeframe, limit)

        logger.error(f"Símbolo no soportado: {sym}")
        return []

    def _from_binance(
        self, symbol: str, timeframe: str, limit: int
    ) -> List[Dict]:
        """Descarga velas de Binance (crypto, sin autenticación)"""
        ticker   = BINANCE_MAP[symbol]
        interval = BINANCE_TF.get(timeframe, "5m")

        try:
            resp = requests.get(
                BINANCE_URL,
                params={"symbol": ticker, "interval": interval, "limit": limit},
                timeout=10,
            )
            resp.raise_for_status()
            raw = resp.json()
        except Exception as e:
            logger.error(f"Binance error para {symbol}: {e}")
            return []

        candles = []
        for k in raw:
            candles.append({
                "timestamp": str(k[0]),
                "open":      float(k[1]),
                "high":      float(k[2]),
                "low":       float(k[3]),
                "close":     float(k[4]),
                "volume":    float(k[5]),
            })

        logger.info(f"✅ Binance: {len(candles)} velas de {symbol} ({ticker})")
        return candles

    def _from_twelvedata(
        self, symbol: str, timeframe: str, limit: int
    ) -> List[Dict]:
        """Descarga velas de Twelve Data (forex, oro, crypto)"""
        ticker   = TWELVEDATA_MAP[symbol]
        interval = TWELVEDATA_TF.get(timeframe, "5min")

        try:
            resp = requests.get(
                TWELVEDATA_URL,
                params={
                    "symbol":     ticker,
                    "interval":   interval,
                    "outputsize": limit,
                    "apikey":     self.twelve_key,
                    "format":     "JSON",
                },
                timeout=10,
            )
            resp.raise_for_status()
            data = resp.json()
        except Exception as e:
            logger.error(f"Twelve Data error para {symbol}: {e}")
            return []

        if "values" not in data:
            msg = data.get("message", data.get("status", "sin datos"))
            logger.error(f"Twelve Data {symbol}: {msg}")
            return []

        candles = []
        for v in reversed(data["values"]):   # Twelve Data devuelve desc → invertir
            try:
                candles.append({
                    "timestamp": v["datetime"],
                    "open":      float(v["open"]),
                    "high":      float(v["high"]),
                    "low":       float(v["low"]),
                    "close":     float(v["close"]),
                    "volume":    float(v.get("volume", 0)),
                })
            except (KeyError, ValueError):
                continue

        logger.info(f"✅ TwelveData: {len(candles)} velas de {symbol} ({ticker})")
        return candles

    def get_current_price(self, symbol: str) -> Optional[float]:
        """Precio actual del símbolo"""
        candles = self.get_candles(symbol, timeframe="1m", limit=2)
        if candles:
            return candles[-1]["close"]
        return None
