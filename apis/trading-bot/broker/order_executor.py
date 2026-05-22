"""
Orquesta el ciclo completo de una operación:
  señal → ejecutar → esperar → verificar resultado → notificar → guardar
"""

import asyncio
import logging
from datetime import datetime
from typing import Optional

from broker.quotex_client import QuotexClient
from storage.database     import Database
from alerts.telegram_bot  import TelegramAlertBot
from analysis.signals     import TradingSignal

logger = logging.getLogger(__name__)


class OrderExecutor:
    """Ejecuta y rastrea operaciones en Quotex de forma automática"""

    def __init__(
        self,
        client:   QuotexClient,
        db:       Database,
        telegram: TelegramAlertBot,
    ):
        self.client   = client
        self.db       = db
        self.telegram = telegram

        self._daily_trades = 0
        self._daily_loss   = 0.0
        self._open_trades: set = set()   # símbolos con trade abierto

    def reset_daily_counters(self):
        """Llama esto cada día a las 00:00"""
        self._daily_trades = 0
        self._daily_loss   = 0.0
        logger.info("Contadores diarios reiniciados")

    def can_trade(
        self,
        symbol:          str,
        confidence:      float,
        max_trades:      int,
        max_daily_loss:  float,
        min_confidence:  float,
        max_open:        int,
    ) -> tuple[bool, str]:
        """
        Verifica si se puede operar.

        Returns:
            (puede_operar, motivo_si_no)
        """
        if confidence < min_confidence:
            return False, f"Confianza {confidence:.0%} < mínimo {min_confidence:.0%}"

        if self._daily_trades >= max_trades:
            return False, f"Límite diario alcanzado ({max_trades} trades)"

        if self._daily_loss >= max_daily_loss:
            return False, f"Pérdida diaria máxima alcanzada (${self._daily_loss:.2f})"

        if symbol in self._open_trades:
            return False, f"Ya hay un trade abierto para {symbol}"

        if len(self._open_trades) >= max_open:
            return False, f"Máximo {max_open} trade(s) simultáneo(s)"

        return True, ""

    async def execute_and_track(
        self,
        signal:   TradingSignal,
        amount:   float,
        duration: int,
    ) -> Optional[dict]:
        """
        Ejecuta la operación, espera expiración y devuelve el resultado.

        Returns:
            dict con resultado o None si falló la ejecución
        """
        symbol    = signal.symbol
        direction = "call" if signal.signal == "BUY" else "put"
        entry     = signal.entry_price

        # Notificar que se va a ejecutar
        self.telegram.send_trade_executing(
            symbol=symbol,
            direction=signal.signal,
            amount=amount,
            duration=duration,
            confidence=signal.confidence,
            reason=signal.reason,
        )

        # 1. Ejecutar orden
        ok, trade_id = await self.client.place_order(
            symbol=symbol,
            direction=direction,
            amount=amount,
            duration=duration,
            confidence=signal.confidence,
        )

        if not ok or trade_id is None:
            logger.error(f"No se pudo ejecutar orden para {symbol}")
            self.telegram.send_error_alert(f"❌ Orden rechazada: {symbol} {signal.signal}")
            return None

        self._open_trades.add(symbol)

        # 2. Guardar trade OPEN en BD
        trade_db_id = self.db.save_trade({
            "timestamp":  datetime.now().isoformat(),
            "symbol":     symbol,
            "direction":  signal.signal,
            "entry_price":entry,
            "stop_loss":  signal.stop_loss,
            "take_profit":signal.take_profit,
            "amount":     amount,
            "status":     "OPEN",
            "notes":      f"ID Quotex: {trade_id}",
        })

        logger.info(f"Trade guardado en BD (ID local: {trade_db_id}, Quotex: {trade_id})")

        # 3. Esperar que expire la operación
        logger.info(f"Esperando {duration}s a que expire la operación...")
        await asyncio.sleep(duration + 5)   # +5s de margen

        # 4. Verificar resultado
        result_data = await self.client.check_result(trade_id)
        result  = result_data.get("result", "unknown")
        profit  = result_data.get("profit", 0.0)

        # 5. Calcular P&L real
        if result == "win":
            profit_loss = abs(profit)
            self._daily_trades += 1
        elif result == "loss":
            profit_loss = -amount
            self._daily_loss  += amount
            self._daily_trades += 1
        else:
            profit_loss = 0.0

        # 6. Actualizar BD
        self.db.update_trade_result(
            trade_id    = trade_db_id,
            status      = "CLOSED",
            profit_loss = profit_loss,
        )

        # 7. Obtener balance actualizado
        balance = await self.client.get_balance()

        # 8. Notificar resultado
        self.telegram.send_trade_result(
            symbol      = symbol,
            direction   = signal.signal,
            result      = result,
            profit_loss = profit_loss,
            balance     = balance,
            duration    = duration,
        )

        self._open_trades.discard(symbol)

        logger.info(
            f"Trade completado: {symbol} {signal.signal} → "
            f"{result.upper()} ${profit_loss:+.2f}"
        )

        return {
            "symbol":      symbol,
            "direction":   signal.signal,
            "result":      result,
            "profit_loss": profit_loss,
            "balance":     balance,
        }
