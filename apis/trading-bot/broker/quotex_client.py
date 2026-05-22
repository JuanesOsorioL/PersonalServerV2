"""
Cliente Quotex — soporta 3 modos:
  1. quotexapi  (pip install quotexapi) — Python 3.11 compatible
  2. pyquotex   (requiere Python 3.12)
  3. SIMULATION — modo demo local sin broker real
"""

import asyncio
import logging
import random
from typing import Optional, Dict, Tuple

logger = logging.getLogger(__name__)

# Intentar importar librería del broker
_BROKER_MODE = "simulation"

try:
    from quotexapi.stable_api import Quotex as _QuotexLib
    _BROKER_MODE = "quotexapi"
    logger.info("✅ quotexapi disponible")
except ImportError:
    try:
        from pyquotex.stable_api import Quotex as _QuotexLib
        _BROKER_MODE = "pyquotex"
        logger.info("✅ pyquotex disponible")
    except ImportError:
        _QuotexLib = None
        logger.info("⚠️  Sin librería broker — usando modo SIMULACIÓN")

# Mapa de símbolos → ticker Quotex
QUOTEX_SYMBOLS = {
    "BTCUSD":  "BTCUSD_otc",
    "ETHUSD":  "ETHUSD_otc",
    "XAUUSD":  "XAUUSD_otc",
    "EURUSD":  "EURUSD_otc",
    "GBPUSD":  "GBPUSD_otc",
    "USDJPY":  "USDJPY_otc",
}


class QuotexClient:
    """
    Wrapper async para Quotex.
    Si no hay librería disponible, opera en modo SIMULACIÓN:
    - Simula balance demo inicial de $10,000
    - WIN/LOSS basado en confianza de la señal + probabilidad realista
    - Flujo completo (ejecutar → esperar → resultado) funciona igual
    """

    def __init__(self, email: str, password: str, demo: bool = True):
        self.email     = email
        self.password  = password
        self.demo      = demo
        self.api       = None
        self.connected = False
        self.mode      = _BROKER_MODE

        # Estado de simulación
        self._sim_balance  = 10_000.0
        self._sim_trade_id = 1000
        self._sim_pending: Dict[int, dict] = {}

    async def connect(self) -> bool:
        if self.mode == "simulation":
            self.connected = True
            logger.info(
                "🎮 Modo SIMULACIÓN activo\n"
                "   (instala quotexapi para conectar al broker real)"
            )
            return True

        try:
            self.api = _QuotexLib(
                email=self.email,
                password=self.password,
                lang="es",
            )
            check, reason = await self.api.connect()
            if not check:
                logger.error(f"Login Quotex fallido: {reason}")
                return False

            self.api.change_account("PRACTICE" if self.demo else "REAL")
            mode_label = "DEMO" if self.demo else "REAL ⚠️"
            logger.info(f"✅ Conectado a Quotex [{mode_label}] via {self.mode}")
            self.connected = True
            return True
        except Exception as e:
            logger.error(f"Error conectando a Quotex: {e}")
            logger.info("Fallback a modo SIMULACIÓN")
            self.mode = "simulation"
            self.connected = True
            return True

    async def get_balance(self) -> Optional[float]:
        if self.mode == "simulation":
            return round(self._sim_balance, 2)
        try:
            return float(await self.api.get_balance())
        except Exception as e:
            logger.error(f"Error obteniendo balance: {e}")
            return None

    async def place_order(
        self,
        symbol:    str,
        direction: str,   # "call" / "put" / "buy" / "sell"
        amount:    float,
        duration:  int = 60,
        confidence: float = 0.5,
    ) -> Tuple[bool, Optional[int]]:
        """
        Coloca una orden en Quotex o la simula localmente.
        Returns: (éxito, trade_id)
        """
        if not self.connected:
            return False, None

        dir_norm = {"buy": "call", "sell": "put"}.get(direction.lower(), direction.lower())

        if self.mode == "simulation":
            trade_id = self._sim_trade_id
            self._sim_trade_id += 1
            self._sim_pending[trade_id] = {
                "symbol":     symbol,
                "direction":  dir_norm,
                "amount":     amount,
                "duration":   duration,
                "confidence": confidence,
            }
            logger.info(f"🎮 SIM orden #{trade_id}: {dir_norm.upper()} {symbol} ${amount} ({duration}s)")
            return True, trade_id

        quotex_symbol = QUOTEX_SYMBOLS.get(symbol.upper(), symbol)
        try:
            status, trade_id = await self.api.buy(
                price=amount,
                asset=quotex_symbol,
                direction=dir_norm,
                duration=duration,
            )
            if status:
                logger.info(f"✅ Orden colocada — ID: {trade_id}")
                return True, trade_id
            logger.error("Orden rechazada por Quotex")
            return False, None
        except Exception as e:
            logger.error(f"Error colocando orden: {e}")
            return False, None

    async def check_result(self, trade_id: int) -> Dict:
        """
        Verifica resultado de una operación expirada.
        En simulación, WIN/LOSS se decide con la confianza de la señal.
        """
        if self.mode == "simulation":
            pending = self._sim_pending.pop(trade_id, {})
            confidence = pending.get("confidence", 0.55)
            amount     = pending.get("amount", 5.0)

            # Probabilidad de ganar = confianza + pequeño ruido de mercado
            win_prob = min(0.85, max(0.40, confidence + random.uniform(-0.15, 0.10)))
            win      = random.random() < win_prob

            if win:
                payout = round(amount * 0.85, 2)   # 85% es payout típico Quotex
                self._sim_balance += payout
                logger.info(f"🎮 SIM #{trade_id} → WIN +${payout:.2f}")
                return {"result": "win", "profit": payout}
            else:
                self._sim_balance -= amount
                logger.info(f"🎮 SIM #{trade_id} → LOSS -${amount:.2f}")
                return {"result": "loss", "profit": 0.0}

        try:
            win, profit = await self.api.check_win(trade_id)
            result = "win" if win else "loss"
            logger.info(f"Resultado trade {trade_id}: {result.upper()} ${float(profit):.2f}")
            return {"result": result, "profit": float(profit)}
        except Exception as e:
            logger.error(f"Error verificando resultado {trade_id}: {e}")
            return {"result": "unknown", "profit": 0}

    async def disconnect(self):
        if self.api:
            try:
                await self.api.close()
            except Exception:
                pass
        self.connected = False
        logger.info("Desconectado de Quotex")

    @property
    def is_simulation(self) -> bool:
        return self.mode == "simulation"
