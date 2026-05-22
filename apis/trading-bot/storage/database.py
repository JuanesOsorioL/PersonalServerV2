"""
Almacenamiento de datos de trading

Status: Desarrollo en Fase 1
"""

import logging
import sqlite3
from pathlib import Path
from datetime import datetime
from typing import List, Dict, Optional

logger = logging.getLogger(__name__)


class Database:
    """
    Gestiona base de datos SQLite para almacenar:
    - Operaciones ejecutadas
    - Análisis históricos
    - Performance del bot
    """

    def __init__(self, db_path: str = "./storage/trades.db"):
        """
        Inicializa BD

        Args:
            db_path: Ruta a archivo SQLite
        """
        self.db_path = db_path
        self.conn: Optional[sqlite3.Connection] = None
        self._init_db()

    def _init_db(self):
        """Crea tablas si no existen"""
        try:
            self.conn = sqlite3.connect(self.db_path)
            cursor = self.conn.cursor()

            # Tabla: trades
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS trades (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    direction TEXT,  -- BUY, SELL
                    entry_price REAL,
                    exit_price REAL,
                    stop_loss REAL,
                    take_profit REAL,
                    amount REAL,
                    status TEXT,  -- OPEN, CLOSED, CANCELLED
                    profit_loss REAL,
                    profit_loss_percent REAL,
                    notes TEXT
                )
            """)

            # Tabla: signals
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS signals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    signal TEXT,  -- BUY, SELL, HOLD
                    confidence REAL,
                    rsi REAL,
                    ema_fast REAL,
                    ema_slow REAL,
                    macd REAL,
                    reason TEXT
                )
            """)

            # Tabla: performance
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS performance (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    date TEXT NOT NULL,
                    total_trades INTEGER,
                    winning_trades INTEGER,
                    losing_trades INTEGER,
                    win_rate REAL,
                    total_profit REAL,
                    total_loss REAL,
                    profit_factor REAL,
                    max_drawdown REAL
                )
            """)

            self.conn.commit()
            logger.info(f"BD inicializada: {self.db_path}")

        except sqlite3.Error as e:
            logger.error(f"Error inicializando BD: {e}")
            raise

    def save_trade(self, trade_data: Dict) -> int:
        """
        Guarda información de una operación y devuelve el ID insertado.
        """
        try:
            cursor = self.conn.cursor()
            cursor.execute("""
                INSERT INTO trades (
                    timestamp, symbol, direction, entry_price,
                    exit_price, stop_loss, take_profit, amount,
                    status, profit_loss, profit_loss_percent, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                trade_data.get("timestamp", datetime.now().isoformat()),
                trade_data.get("symbol"),
                trade_data.get("direction"),
                trade_data.get("entry_price"),
                trade_data.get("exit_price"),
                trade_data.get("stop_loss"),
                trade_data.get("take_profit"),
                trade_data.get("amount"),
                trade_data.get("status", "OPEN"),
                trade_data.get("profit_loss", 0),
                trade_data.get("profit_loss_percent", 0),
                trade_data.get("notes", "")
            ))
            self.conn.commit()
            row_id = cursor.lastrowid
            logger.info(f"Trade guardado ID={row_id}: {trade_data.get('symbol')}")
            return row_id
        except sqlite3.Error as e:
            logger.error(f"Error guardando trade: {e}")
            return -1

    def update_trade_result(
        self,
        trade_id:    int,
        status:      str,
        profit_loss: float,
    ) -> bool:
        """Actualiza el resultado de un trade cerrado"""
        try:
            cursor = self.conn.cursor()
            cursor.execute("""
                UPDATE trades
                SET status = ?, profit_loss = ?
                WHERE id = ?
            """, (status, profit_loss, trade_id))
            self.conn.commit()
            logger.info(f"Trade {trade_id} actualizado → {status} ${profit_loss:+.2f}")
            return True
        except sqlite3.Error as e:
            logger.error(f"Error actualizando trade {trade_id}: {e}")
            return False

    def save_signal(self, signal_data: Dict) -> bool:
        """Guarda una señal de trading"""
        try:
            cursor = self.conn.cursor()
            cursor.execute("""
                INSERT INTO signals (
                    timestamp, symbol, signal, confidence,
                    rsi, ema_fast, ema_slow, macd, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                signal_data.get("timestamp", datetime.now().isoformat()),
                signal_data.get("symbol"),
                signal_data.get("signal"),
                signal_data.get("confidence"),
                signal_data.get("rsi"),
                signal_data.get("ema_fast"),
                signal_data.get("ema_slow"),
                signal_data.get("macd"),
                signal_data.get("reason", "")
            ))
            self.conn.commit()
            return True
        except sqlite3.Error as e:
            logger.error(f"Error guardando signal: {e}")
            return False

    def get_trades(self, symbol: str = None, limit: int = 100) -> List[Dict]:
        """Obtiene histórico de trades"""
        try:
            cursor = self.conn.cursor()
            query = "SELECT * FROM trades"
            params = []

            if symbol:
                query += " WHERE symbol = ?"
                params.append(symbol)

            query += f" ORDER BY timestamp DESC LIMIT {limit}"
            cursor.execute(query, params)

            columns = [description[0] for description in cursor.description]
            return [dict(zip(columns, row)) for row in cursor.fetchall()]

        except sqlite3.Error as e:
            logger.error(f"Error obteniendo trades: {e}")
            return []

    def get_daily_performance(self, date: str) -> Dict:
        """Obtiene performance diaria"""
        try:
            cursor = self.conn.cursor()
            cursor.execute(
                "SELECT * FROM performance WHERE date = ?",
                (date,)
            )
            row = cursor.fetchone()
            if row:
                columns = [description[0] for description in cursor.description]
                return dict(zip(columns, row))
            return {}
        except sqlite3.Error as e:
            logger.error(f"Error obteniendo performance: {e}")
            return {}

    def clear_history(self) -> int:
        """Borra todo el historial. Retorna número de trades eliminados."""
        try:
            cursor = self.conn.cursor()
            cursor.execute("SELECT COUNT(*) FROM trades")
            count = cursor.fetchone()[0]
            cursor.execute("DELETE FROM trades")
            cursor.execute("DELETE FROM signals")
            cursor.execute("DELETE FROM performance")
            self.conn.commit()
            logger.info(f"Historial borrado: {count} trades eliminados")
            return count
        except sqlite3.Error as e:
            logger.error(f"Error borrando historial: {e}")
            return -1

    def get_stats(self) -> dict:
        """Calcula estadísticas de todos los trades cerrados."""
        try:
            cursor = self.conn.cursor()
            cursor.execute(
                "SELECT symbol, direction, amount, profit_loss FROM trades "
                "WHERE status = 'CLOSED' ORDER BY id ASC"
            )
            rows = cursor.fetchall()

            if not rows:
                return {}

            total   = len(rows)
            wins    = sum(1 for _, _, _, pl in rows if pl is not None and pl > 0)
            losses  = total - wins
            net_pnl = sum(pl for _, _, _, pl in rows if pl is not None)

            best  = max(rows, key=lambda r: r[3] or 0)
            worst = min(rows, key=lambda r: r[3] or 0)

            # Racha actual
            streak_val, streak_type = 0, ""
            for _, _, _, pl in reversed(rows):
                t = "WIN" if (pl or 0) > 0 else "LOSS"
                if streak_val == 0:
                    streak_val, streak_type = 1, t
                elif t == streak_type:
                    streak_val += 1
                else:
                    break

            # Por símbolo
            symbols: dict = {}
            for sym, direction, amount, pl in rows:
                if sym not in symbols:
                    symbols[sym] = {"trades": 0, "wins": 0, "net": 0.0}
                symbols[sym]["trades"] += 1
                symbols[sym]["net"]    += pl or 0
                if (pl or 0) > 0:
                    symbols[sym]["wins"] += 1

            return {
                "total":       total,
                "wins":        wins,
                "losses":      losses,
                "win_rate":    wins / total if total else 0,
                "net_pnl":     net_pnl,
                "best":        {"symbol": best[0], "direction": best[1], "pnl": best[3]},
                "worst":       {"symbol": worst[0], "direction": worst[1], "pnl": worst[3]},
                "streak_val":  streak_val,
                "streak_type": streak_type,
                "per_symbol":  symbols,
            }
        except sqlite3.Error as e:
            logger.error(f"Error calculando stats: {e}")
            return {}

    def close(self):
        """Cierra la conexión"""
        if self.conn:
            self.conn.close()
            logger.info("Conexión BD cerrada")
