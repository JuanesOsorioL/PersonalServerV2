"""
Cálculo seguro de tamaño de posiciones

Status: Desarrollo en Fase 1
"""

import logging
from typing import Dict, Optional

logger = logging.getLogger(__name__)


class PositionSizer:
    """
    Calcula tamaño de posición seguro basado en:
    - Capital disponible
    - Riesgo máximo por operación (%)
    - Stop Loss en pips
    - Relación Riesgo:Recompensa
    """

    @staticmethod
    def calculate_position_size(
        account_balance: float,
        risk_percent: float,
        entry_price: float,
        stop_loss_price: float,
        pip_value: float = 1.0  # Para XAUUSD, 1 pip = $0.10
    ) -> Dict:
        """
        Calcula el tamaño seguro de posición

        Args:
            account_balance: Balance de la cuenta ($)
            risk_percent: Riesgo máximo por operación (%)
            entry_price: Precio de entrada
            stop_loss_price: Precio de stop loss
            pip_value: Valor de 1 pip en dólares

        Returns:
            Dict con posición_size, riesgo_en_dolares, etc.

        Ejemplo:
            account_balance = 100
            risk_percent = 1.0  (1% = $1)
            entry_price = 2425.50
            stop_loss = 2415.00
            pips_de_riesgo = (2425.50 - 2415.00) / 0.01 = 1050 pips
            posición = $1 / 1050 = $0.00095 por pip
        """

        # Validaciones
        if account_balance <= 0:
            logger.error("Account balance debe ser > 0")
            return {}

        if risk_percent <= 0 or risk_percent > 5:
            logger.warning(f"Risk percent debe estar entre 0.1 y 5%, usando 1%")
            risk_percent = 1.0

        # Calcular riesgo en dólares
        risk_in_dollars = (account_balance * risk_percent) / 100

        # Calcular pips de riesgo
        pips_at_risk = abs(entry_price - stop_loss_price)

        if pips_at_risk == 0:
            logger.error("Stop loss igual a entry price")
            return {}

        # Tamaño de posición (en unidades)
        position_size = risk_in_dollars / pips_at_risk

        logger.info(f"Position Size: ${position_size:.2f}")
        logger.info(f"Risk: ${risk_in_dollars:.2f} ({risk_percent}%)")
        logger.info(f"Pips at Risk: {pips_at_risk:.2f}")

        return {
            "position_size": position_size,
            "risk_in_dollars": risk_in_dollars,
            "risk_percent": risk_percent,
            "pips_at_risk": pips_at_risk,
            "entry_price": entry_price,
            "stop_loss_price": stop_loss_price,
        }

    @staticmethod
    def calculate_kelly_criterion(
        win_rate: float,
        avg_win: float,
        avg_loss: float
    ) -> Optional[float]:
        """
        Calcula Kelly Criterion para optimal position sizing

        Formula: f = (bp - q) / b
        f = Kelly fraction
        b = odds (ganancia/pérdida ratio)
        p = probabilidad de ganar
        q = probabilidad de perder (1 - p)

        Args:
            win_rate: % de operaciones ganadoras (0.0 a 1.0)
            avg_win: Ganancia promedio por operación ganadora
            avg_loss: Pérdida promedio por operación perdida

        Returns:
            Kelly fraction (% del capital a arriesgar)

        Nota: Usar Kelly * 0.25 para ser más conservador
        """

        if avg_loss == 0:
            logger.error("Avg loss no puede ser 0")
            return None

        p = win_rate
        q = 1 - win_rate
        b = avg_win / avg_loss

        kelly = (b * p - q) / b

        # Kelly conservador (25%)
        kelly_conservative = kelly * 0.25

        logger.info(f"Kelly: {kelly:.2%}, Conservative: {kelly_conservative:.2%}")

        return kelly_conservative

    @staticmethod
    def validate_position_size(
        position_size: float,
        account_balance: float,
        max_position_percent: float = 5.0
    ) -> bool:
        """
        Valida que la posición no sea demasiado grande

        Args:
            position_size: Tamaño de la posición ($)
            account_balance: Balance de la cuenta
            max_position_percent: % máximo de la cuenta (default: 5%)

        Returns:
            True si la posición es segura
        """

        max_allowed = (account_balance * max_position_percent) / 100

        if position_size > max_allowed:
            logger.warning(
                f"Posición ${position_size:.2f} es demasiado grande "
                f"(máx ${max_allowed:.2f})"
            )
            return False

        return True

    @staticmethod
    def daily_loss_exceeded(
        current_loss: float,
        account_balance: float,
        max_daily_loss_percent: float = 5.0
    ) -> bool:
        """
        Verifica si la pérdida diaria excedió el límite

        Args:
            current_loss: Pérdida acumulada del día ($)
            account_balance: Balance original
            max_daily_loss_percent: % máximo diario (default: 5%)

        Returns:
            True si se excedió el límite
        """

        max_loss = (account_balance * max_daily_loss_percent) / 100

        if current_loss >= max_loss:
            logger.warning(
                f"⚠️ STOP: Pérdida diaria ${current_loss:.2f} >= ${max_loss:.2f}"
            )
            return True

        return False
