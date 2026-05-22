"""
Generador de señales de trading
"""

import logging
from typing import Dict, Optional, List
from dataclasses import dataclass, field
from datetime import datetime

logger = logging.getLogger(__name__)


@dataclass
class TradingSignal:
    """Representa una señal de trading"""
    timestamp: datetime
    symbol: str
    signal: str           # "BUY", "SELL", "HOLD"
    confidence: float     # 0.0 a 1.0
    reason: str
    entry_price: float
    stop_loss: float
    take_profit: float
    risk_reward_ratio: float
    indicators: Dict = field(default_factory=dict)

    def to_dict(self) -> Dict:
        return {
            "timestamp":        self.timestamp.isoformat(),
            "symbol":           self.symbol,
            "signal":           self.signal,
            "confidence":       round(self.confidence, 2),
            "reason":           self.reason,
            "entry_price":      round(self.entry_price, 4),
            "stop_loss":        round(self.stop_loss, 4),
            "take_profit":      round(self.take_profit, 4),
            "risk_reward_ratio":round(self.risk_reward_ratio, 2),
        }

    def __str__(self) -> str:
        emoji = "🟢" if self.signal == "BUY" else ("🔴" if self.signal == "SELL" else "⚪")
        return (
            f"{emoji} {self.signal} {self.symbol} @ {self.entry_price:.2f}\n"
            f"   SL: {self.stop_loss:.2f}  TP: {self.take_profit:.2f}  "
            f"R:R {self.risk_reward_ratio:.1f}  Conf: {self.confidence:.0%}\n"
            f"   {self.reason}"
        )


class SignalGenerator:
    """
    Genera señales de trading basadas en indicadores técnicos

    Estrategia de Fase 1 (RSI + EMA cruce):
    ─────────────────────────────────────────
    BUY  cuando: RSI < RSI_OVERSOLD  +  EMA_fast > EMA_slow  (tendencia alcista + oversold)
    SELL cuando: RSI > RSI_OVERBOUGHT + EMA_fast < EMA_slow  (tendencia bajista + overbought)
    HOLD en cualquier otro caso

    Confianza (0–1):
      base 0.5 → +0.2 si señal RSI es fuerte (< 25 o > 75)
                → +0.2 si la diferencia EMA es amplia (> 0.1%)
                → +0.1 si MACD confirma la dirección
    """

    def __init__(
        self,
        rsi_oversold:   float = 35,
        rsi_overbought: float = 65,
        atr_sl_mult:    float = 1.5,   # stop_loss = entry ± ATR × mult
        rr_ratio:       float = 2.0,   # take_profit = entry ± riesgo × rr_ratio
    ):
        self.rsi_oversold   = rsi_oversold
        self.rsi_overbought = rsi_overbought
        self.atr_sl_mult    = atr_sl_mult
        self.rr_ratio       = rr_ratio

    def generate(
        self,
        symbol: str,
        current_price: float,
        indicators: Dict,
    ) -> Optional[TradingSignal]:
        """
        Evalúa indicadores y devuelve señal (o None si es HOLD)

        Args:
            symbol:        Símbolo del activo
            current_price: Precio actual
            indicators:    Salida de IndicatorCalculator.get_all_indicators()

        Returns:
            TradingSignal si hay señal de BUY o SELL, None si es HOLD
        """
        rsi      = indicators.get("rsi")
        ema_fast = indicators.get("ema_fast")
        ema_slow = indicators.get("ema_slow")
        macd     = indicators.get("macd") or {}
        atr      = indicators.get("atr")

        # No generar señal si faltan indicadores clave
        if rsi is None or ema_fast is None or ema_slow is None:
            logger.debug("Indicadores incompletos — HOLD")
            return None

        signal     = "HOLD"
        reasons    = []
        confidence = 0.5

        ema_diff_pct = abs(ema_fast - ema_slow) / ema_slow * 100  # % diferencia EMAs

        # ─── BUY ──────────────────────────────────────────
        # RSI sobrevendido dispara la señal; EMA y MACD suman confianza
        if rsi < self.rsi_oversold:
            signal = "BUY"
            reasons.append(f"RSI={rsi:.1f} (sobrevendido < {self.rsi_oversold})")

            if rsi < 30:
                confidence += 0.2
                reasons.append("RSI extremo (<30)")
            if ema_fast > ema_slow:
                confidence += 0.15
                reasons.append("EMA alcista confirma")
            if ema_diff_pct > 0.1:
                confidence += 0.1
            macd_hist = macd.get("histogram")
            if macd_hist is not None and macd_hist > 0:
                confidence += 0.1
                reasons.append("MACD confirma alcista")

        # ─── SELL ─────────────────────────────────────────
        # RSI sobrecomprado dispara la señal; EMA y MACD suman confianza
        elif rsi > self.rsi_overbought:
            signal = "SELL"
            reasons.append(f"RSI={rsi:.1f} (sobrecomprado > {self.rsi_overbought})")

            if rsi > 65:
                confidence += 0.2
                reasons.append("RSI alto (>65)")
            if ema_fast < ema_slow:
                confidence += 0.15
                reasons.append("EMA bajista confirma")
            if ema_diff_pct > 0.1:
                confidence += 0.1
            macd_hist = macd.get("histogram")
            if macd_hist is not None and macd_hist < 0:
                confidence += 0.1
                reasons.append("MACD confirma bajista")

        if signal == "HOLD":
            return None

        confidence = min(confidence, 1.0)

        # ─── Stop Loss y Take Profit ───────────────────────
        sl_distance = (atr * self.atr_sl_mult) if atr else (current_price * 0.005)
        tp_distance = sl_distance * self.rr_ratio

        if signal == "BUY":
            stop_loss   = current_price - sl_distance
            take_profit = current_price + tp_distance
        else:
            stop_loss   = current_price + sl_distance
            take_profit = current_price - tp_distance

        rr = tp_distance / sl_distance if sl_distance > 0 else self.rr_ratio

        return TradingSignal(
            timestamp        = datetime.now(),
            symbol           = symbol,
            signal           = signal,
            confidence       = confidence,
            reason           = " | ".join(reasons),
            entry_price      = current_price,
            stop_loss        = round(stop_loss, 4),
            take_profit      = round(take_profit, 4),
            risk_reward_ratio= round(rr, 2),
            indicators       = {
                "rsi":      round(rsi, 2),
                "ema_fast": round(ema_fast, 4),
                "ema_slow": round(ema_slow, 4),
            }
        )

    @staticmethod
    def filter_by_confidence(
        signals: List[TradingSignal],
        min_confidence: float = 0.7
    ) -> List[TradingSignal]:
        """Filtra señales por confianza mínima"""
        return [s for s in signals if s.confidence >= min_confidence]
