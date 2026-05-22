"""
Cálculo de indicadores técnicos usando 'ta' library
"""

import logging
from typing import List, Dict, Optional
import pandas as pd
import ta

logger = logging.getLogger(__name__)


class IndicatorCalculator:
    """
    Calcula indicadores técnicos:
    - RSI  (Relative Strength Index)
    - EMA  (Exponential Moving Average)
    - MACD (Moving Average Convergence Divergence)
    - Bollinger Bands
    - ATR  (Average True Range)
    """

    @staticmethod
    def calculate_rsi(prices: List[float], period: int = 14) -> Optional[float]:
        """RSI - valor 0-100. < 30 sobrevendido, > 70 sobrecomprado"""
        if len(prices) < period + 1:
            logger.warning(f"Insuficientes datos para RSI (need {period+1}, got {len(prices)})")
            return None
        series = pd.Series(prices, dtype=float)
        val = ta.momentum.RSIIndicator(close=series, window=period).rsi().iloc[-1]
        return float(val) if not pd.isna(val) else None

    @staticmethod
    def calculate_ema(prices: List[float], period: int = 9) -> Optional[float]:
        """EMA - Media móvil exponencial"""
        if len(prices) < period:
            logger.warning(f"Insuficientes datos para EMA{period}")
            return None
        series = pd.Series(prices, dtype=float)
        val = ta.trend.EMAIndicator(close=series, window=period).ema_indicator().iloc[-1]
        return float(val) if not pd.isna(val) else None

    @staticmethod
    def calculate_macd(
        prices: List[float],
        fast: int = 12,
        slow: int = 26,
        signal: int = 9
    ) -> Optional[Dict]:
        """MACD - divergencia/convergencia de medias móviles"""
        if len(prices) < slow + signal:
            logger.warning("Insuficientes datos para MACD")
            return None
        series = pd.Series(prices, dtype=float)
        macd_obj = ta.trend.MACD(
            close=series,
            window_fast=fast,
            window_slow=slow,
            window_sign=signal
        )
        macd_val  = macd_obj.macd().iloc[-1]
        sig_val   = macd_obj.macd_signal().iloc[-1]
        hist_val  = macd_obj.macd_diff().iloc[-1]
        return {
            "macd":      float(macd_val)  if not pd.isna(macd_val)  else None,
            "signal":    float(sig_val)   if not pd.isna(sig_val)   else None,
            "histogram": float(hist_val)  if not pd.isna(hist_val)  else None,
        }

    @staticmethod
    def calculate_bollinger_bands(
        prices: List[float],
        period: int = 20,
        std_dev: float = 2.0
    ) -> Optional[Dict]:
        """Bollinger Bands - bandas de volatilidad"""
        if len(prices) < period:
            return None
        series = pd.Series(prices, dtype=float)
        bb = ta.volatility.BollingerBands(
            close=series, window=period, window_dev=std_dev
        )
        return {
            "upper":  float(bb.bollinger_hband().iloc[-1]),
            "middle": float(bb.bollinger_mavg().iloc[-1]),
            "lower":  float(bb.bollinger_lband().iloc[-1]),
        }

    @staticmethod
    def calculate_atr(
        high: List[float],
        low: List[float],
        close: List[float],
        period: int = 14
    ) -> Optional[float]:
        """ATR - rango real promedio (útil para calcular Stop Loss)"""
        if len(high) < period + 1:
            return None
        val = ta.volatility.AverageTrueRange(
            high=pd.Series(high, dtype=float),
            low=pd.Series(low, dtype=float),
            close=pd.Series(close, dtype=float),
            window=period
        ).average_true_range().iloc[-1]
        return float(val) if not pd.isna(val) else None

    @classmethod
    def get_all_indicators(
        cls,
        candles: List[Dict],
        ema_fast: int = 9,
        ema_slow: int = 21,
        rsi_period: int = 14
    ) -> Dict:
        """
        Calcula todos los indicadores para un set de velas OHLC

        Args:
            candles: Lista de dicts con keys: open, high, low, close

        Returns:
            Dict con todos los indicadores calculados
        """
        if not candles:
            return {}

        close = [c["close"] for c in candles]
        high  = [c["high"]  for c in candles]
        low   = [c["low"]   for c in candles]

        result = {
            "rsi":       cls.calculate_rsi(close, rsi_period),
            "ema_fast":  cls.calculate_ema(close, ema_fast),
            "ema_slow":  cls.calculate_ema(close, ema_slow),
            "macd":      cls.calculate_macd(close),
            "atr":       cls.calculate_atr(high, low, close, rsi_period),
            "bollinger": cls.calculate_bollinger_bands(close),
        }

        if result["rsi"] is not None:
            ema_f = f"{result['ema_fast']:.2f}" if result["ema_fast"] else "N/A"
            ema_s = f"{result['ema_slow']:.2f}" if result["ema_slow"] else "N/A"
            logger.debug(
                f"RSI={result['rsi']:.1f} | EMA{ema_fast}={ema_f} | EMA{ema_slow}={ema_s}"
            )

        return result
