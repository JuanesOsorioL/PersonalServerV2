"""
Notificaciones por Telegram usando HTTP requests
"""

import html
import logging
import requests
from typing import Optional
from datetime import datetime

logger = logging.getLogger(__name__)

TELEGRAM_API = "https://api.telegram.org/bot{token}/sendMessage"


class TelegramAlertBot:
    """Envía alertas y notificaciones por Telegram"""

    def __init__(self, token: str = "", chat_id: str = ""):
        self.token   = token
        self.chat_id = chat_id
        self.enabled = bool(token and chat_id
                            and token != "123456789:ABCDefGHIJKLmnoPQRstUVWxyz")
        if self.enabled:
            logger.info("✅ Telegram bot configurado")
        else:
            logger.info("⚠️  Telegram deshabilitado (configura TELEGRAM_TOKEN en .env)")

    def _send(self, text: str) -> bool:
        """Envía un mensaje de texto al chat"""
        if not self.enabled:
            logger.info(f"[TELEGRAM-MOCK] {text[:80]}...")
            return True
        url = TELEGRAM_API.format(token=self.token)
        try:
            resp = requests.post(url, json={
                "chat_id":    self.chat_id,
                "text":       text,
                "parse_mode": "HTML",
            }, timeout=10)
            if resp.status_code == 200:
                return True
            logger.error(f"Telegram error {resp.status_code}: {resp.text[:200]}")
        except requests.RequestException as e:
            logger.error(f"Telegram request failed: {e}")
        return False

    def send_signal_alert(
        self,
        symbol: str,
        signal: str,
        confidence: float,
        entry_price: float,
        stop_loss: float,
        take_profit: float,
        reason: str,
        risk_reward: float = 2.0,
    ) -> bool:
        """Envía alerta de señal de trading"""
        emoji = "🟢 COMPRA" if signal == "BUY" else "🔴 VENTA"
        msg = (
            f"<b>{emoji} — {symbol}</b>\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"💰 <b>Entrada:</b>  {entry_price:.2f}\n"
            f"🛑 <b>Stop Loss:</b> {stop_loss:.2f}\n"
            f"🎯 <b>Take Profit:</b> {take_profit:.2f}\n"
            f"📊 <b>R:R:</b> 1:{risk_reward:.1f}\n"
            f"🔮 <b>Confianza:</b> {confidence:.0%}\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"📝 {html.escape(reason)}\n"
            f"🕐 {datetime.now().strftime('%Y-%m-%d %H:%M')}\n"
            f"\n⚠️ <i>Solo señal — ejecuta manualmente</i>"
        )
        return self._send(msg)

    def send_daily_summary(
        self,
        date: str,
        total_trades: int,
        winning_trades: int,
        total_profit: float,
        daily_profit_percent: float,
    ) -> bool:
        """Envía resumen diario"""
        win_rate = (winning_trades / total_trades * 100) if total_trades else 0
        emoji = "✅" if total_profit >= 0 else "❌"
        msg = (
            f"<b>📈 Resumen Diario — {date}</b>\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"Operaciones: {total_trades}\n"
            f"Ganadoras:   {winning_trades} ({win_rate:.0f}%)\n"
            f"P&amp;L:         {emoji} ${total_profit:.2f} ({daily_profit_percent:.1f}%)"
        )
        return self._send(msg)

    def send_error_alert(self, error_message: str) -> bool:
        """Envía alerta de error crítico"""
        msg = f"🚨 <b>ERROR</b>\n{error_message}"
        return self._send(msg)

    def send_max_loss_alert(self, current_loss: float, max_loss: float) -> bool:
        """Alerta cuando se alcanza pérdida máxima diaria"""
        msg = (
            f"🛑 <b>STOP — PÉRDIDA MÁXIMA ALCANZADA</b>\n"
            f"Pérdida actual: ${current_loss:.2f}\n"
            f"Límite:         ${max_loss:.2f}\n"
            f"<b>Bot detenido automáticamente.</b>"
        )
        return self._send(msg)

    def send_trade_executing(
        self,
        symbol:     str,
        direction:  str,
        amount:     float,
        duration:   int,
        confidence: float,
        reason:     str,
    ) -> bool:
        """Notifica que se está ejecutando una operación"""
        emoji = "🟢" if direction == "BUY" else "🔴"
        dir_text = "COMPRA (CALL)" if direction == "BUY" else "VENTA (PUT)"
        msg = (
            f"{emoji} <b>Ejecutando: {dir_text} — {symbol}</b>\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"💵 Monto: ${amount:.2f}\n"
            f"⏱ Duración: {duration}s ({duration//60}m {duration%60}s)\n"
            f"🔮 Confianza: {confidence:.0%}\n"
            f"📝 {html.escape(reason)}\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"⏳ <i>Esperando resultado...</i>"
        )
        return self._send(msg)

    def send_trade_result(
        self,
        symbol:      str,
        direction:   str,
        result:      str,  # "win", "loss", "unknown"
        profit_loss: float,
        balance:     Optional[float] = None,
        duration:    int = 60,
    ) -> bool:
        """Envía resultado de la operación (WIN / LOSS)"""
        if result == "win":
            emoji    = "✅"
            result_text = "WIN — Ganaste!"
            pl_text  = f"+${profit_loss:.2f}"
        elif result == "loss":
            emoji    = "❌"
            result_text = "LOSS — Perdiste"
            pl_text  = f"-${abs(profit_loss):.2f}"
        else:
            emoji    = "❓"
            result_text = "Resultado desconocido"
            pl_text  = "$0.00"

        balance_line = f"💰 Balance demo: ${balance:.2f}\n" if balance else ""

        msg = (
            f"{emoji} <b>{result_text} — {symbol}</b>\n"
            f"━━━━━━━━━━━━━━━━━━━━\n"
            f"Dirección: {direction}\n"
            f"P&amp;L: <b>{pl_text}</b>\n"
            f"{balance_line}"
            f"🕐 {datetime.now().strftime('%H:%M:%S')}"
        )
        return self._send(msg)

    def send_startup(self, mode: str, symbols: list) -> bool:
        """Notifica cuando el bot inicia"""
        msg = (
            f"🤖 <b>Trading Bot iniciado</b>\n"
            f"Modo: <b>{mode}</b>\n"
            f"Símbolos: {', '.join(symbols)}\n"
            f"🕐 {datetime.now().strftime('%Y-%m-%d %H:%M')}"
        )
        return self._send(msg)
