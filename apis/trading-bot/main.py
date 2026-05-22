#!/usr/bin/env python3
"""
Trading Bot — Fase 2: Auto-ejecución en demo Quotex

Loop:
  1. Conecta a Quotex (demo)
  2. Descarga velas (Binance / Twelve Data)
  3. Calcula indicadores (RSI, EMA, MACD, ATR)
  4. Genera señal (BUY / SELL / HOLD)
  5. Verifica límites de riesgo
  6. Ejecuta orden en demo Quotex
  7. Espera expiración
  8. Verifica resultado (WIN / LOSS)
  9. Notifica por Telegram + guarda en SQLite
 10. Repite
"""

import sys
import asyncio
import argparse
import logging
from pathlib import Path
from datetime import datetime, date

PROJECT_ROOT = Path(__file__).parent
sys.path.insert(0, str(PROJECT_ROOT))

import config
config.create_directories()

from storage.logger      import setup_logger
from data.feed           import MarketFeed
from analysis.indicators import IndicatorCalculator
from analysis.signals    import SignalGenerator
from storage.database    import Database
from alerts.telegram_bot import TelegramAlertBot
from broker.quotex_client  import QuotexClient
from broker.order_executor import OrderExecutor

logger = logging.getLogger(__name__)

INTERVAL = {
    "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600,
}


async def analysis_loop(
    feed:     MarketFeed,
    calc:     IndicatorCalculator,
    gen:      SignalGenerator,
    executor: OrderExecutor,
    db:       Database,
    telegram: TelegramAlertBot,
):
    """Analiza todos los símbolos y ejecuta órdenes si hay señales válidas"""
    signals_found = 0

    for symbol in config.SYMBOLS:
        logger.info(f"Analizando {symbol}...")

        candles = feed.get_candles(symbol, timeframe=config.TIMEFRAME, limit=100)
        if len(candles) < 30:
            logger.warning(f"Pocos datos para {symbol} ({len(candles)} velas)")
            continue

        current_price = candles[-1]["close"]

        indicators = calc.get_all_indicators(
            candles,
            ema_fast   = config.EMA_FAST,
            ema_slow   = config.EMA_SLOW,
            rsi_period = config.RSI_PERIOD,
        )

        rsi      = indicators.get("rsi")
        ema_fast = indicators.get("ema_fast")
        ema_slow = indicators.get("ema_slow")
        rsi_str  = f"{rsi:.1f}" if rsi else "N/A"
        trend    = ""
        if ema_fast and ema_slow:
            trend = " [↑ alcista]" if ema_fast > ema_slow else " [↓ bajista]"

        print(
            f"  {symbol:8} | precio={current_price:.2f} | "
            f"RSI={rsi_str:5}{trend}"
        )

        # Guardar señal en DB (incluso HOLD para historial)
        signal = gen.generate(symbol, current_price, indicators)

        db.save_signal({
            "timestamp":  datetime.now().isoformat(),
            "symbol":     symbol,
            "signal":     signal.signal if signal else "HOLD",
            "confidence": signal.confidence if signal else 0,
            "rsi":        rsi,
            "ema_fast":   ema_fast,
            "ema_slow":   ema_slow,
            "reason":     signal.reason if signal else "",
        })

        if signal is None:
            continue

        signals_found += 1

        # Verificar si se puede operar
        can, reason = executor.can_trade(
            symbol         = symbol,
            confidence     = signal.confidence,
            max_trades     = config.MAX_TRADES_PER_DAY,
            max_daily_loss = config.MAX_DAILY_LOSS,
            min_confidence = config.MIN_CONFIDENCE,
            max_open       = config.MAX_OPEN_TRADES,
        )

        if not can:
            print(f"  ⏸  {symbol}: señal ignorada — {reason}")
            logger.info(f"Trade bloqueado para {symbol}: {reason}")

            # Si es por pérdida máxima, avisar por Telegram
            if "máxima" in reason.lower():
                telegram.send_max_loss_alert(
                    executor._daily_loss,
                    config.MAX_DAILY_LOSS,
                )
            continue

        print(f"\n{'='*60}")
        print(signal)
        print(f"{'='*60}\n")

        # Ejecutar y rastrear la operación (async — no bloquea el loop)
        asyncio.create_task(
            executor.execute_and_track(
                signal   = signal,
                amount   = config.TRADE_AMOUNT,
                duration = config.TRADE_DURATION,
            )
        )

    return signals_found


async def main():
    setup_logger()
    logger.info("=" * 60)
    logger.info("🤖 TRADING BOT — FASE 2 (AUTO DEMO)")
    logger.info("=" * 60)

    errors = config.validate_config()
    if errors:
        for e in errors:
            logger.error(f"  Config: {e}")
        return False

    config.print_config()

    # Inicializar módulos
    feed     = MarketFeed()
    calc     = IndicatorCalculator()
    gen      = SignalGenerator(
        rsi_oversold   = config.RSI_OVERSOLD,
        rsi_overbought = config.RSI_OVERBOUGHT,
    )
    db       = Database(config.DB_PATH)
    telegram = TelegramAlertBot(config.TELEGRAM_TOKEN, config.TELEGRAM_CHAT_ID)

    # Conectar a Quotex
    quotex = QuotexClient(
        email    = config.QUOTEX_EMAIL,
        password = config.QUOTEX_PASSWORD,
        demo     = config.QUOTEX_DEMO,
    )
    connected = await quotex.connect()
    if not connected:
        logger.warning(
            "No se pudo conectar a Quotex. "
            "El bot generará señales pero NO ejecutará órdenes."
        )

    executor = OrderExecutor(quotex, db, telegram)

    mode = "DEMO" if config.QUOTEX_DEMO else "REAL ⚠️"
    telegram.send_startup(mode, config.SYMBOLS)

    interval = INTERVAL.get(config.TIMEFRAME, 300)
    current_day = date.today()
    iteration   = 0

    print("\n" + "=" * 60)
    broker_status = (
        f"✅ conectado ({mode})"        if connected and not quotex.is_simulation
        else f"🎮 SIMULACIÓN ({mode})"  if connected and quotex.is_simulation
        else "⚠️  sin conexión (solo señales)"
    )
    print(f"  Quotex: {broker_status}")
    print(f"  Símbolos: {', '.join(config.SYMBOLS)}")
    print(f"  Timeframe: {config.TIMEFRAME}  |  Intervalo: {interval}s")
    print(f"  Monto/operación: ${config.TRADE_AMOUNT}  |  Duración: {config.TRADE_DURATION}s")
    print(f"  Confianza mínima: {config.MIN_CONFIDENCE:.0%}")
    print("  Presiona CTRL+C para detener")
    print("=" * 60 + "\n")

    try:
        while True:
            # Reiniciar contadores al inicio de un nuevo día
            if date.today() != current_day:
                executor.reset_daily_counters()
                current_day = date.today()

            iteration += 1
            now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            print(f"\n[{now}] — Iteración #{iteration}")
            print("-" * 60)

            found = await analysis_loop(
                feed, calc, gen, executor, db, telegram
            )

            if found == 0:
                print(f"\n  ⚪ Sin señales — próximo análisis en {interval}s")
            else:
                print(f"\n  🔔 {found} señal(es) procesada(s)")

            await asyncio.sleep(interval)

    except KeyboardInterrupt:
        print("\n\n✋ Bot detenido por usuario")
        logger.info("Bot detenido por usuario")
    except Exception as e:
        logger.exception(f"Error no manejado: {e}")
        telegram.send_error_alert(str(e))
    finally:
        await quotex.disconnect()
        db.close()

    return True


def _parse_args():
    parser = argparse.ArgumentParser(description="Trading Bot — Opciones Binarias")
    parser.add_argument("--stats", action="store_true", help="Ver estadísticas de operaciones")
    parser.add_argument("--reset", action="store_true", help="Borrar historial y empezar de cero")
    return parser.parse_args()


def handle_stats():
    from storage.database import Database
    db = Database(config.DB_PATH)
    stats = db.get_stats()
    db.close()

    W = 42
    line = "+" + "-" * W + "+"
    def row(text):
        return f"| {text:<{W-1}}|"

    print(line)
    print(row("  ESTADISTICAS DEL BOT"))
    print(line)

    if not stats:
        print(row("  Sin trades registrados aun."))
        print(line)
        return

    t      = stats["total"]
    wins   = stats["wins"]
    losses = stats["losses"]
    wr     = stats["win_rate"] * 100
    pnl    = stats["net_pnl"]
    best   = stats["best"]
    worst  = stats["worst"]
    sv     = stats["streak_val"]
    st     = stats["streak_type"]

    pnl_str = f"+${pnl:.2f}" if pnl >= 0 else f"-${abs(pnl):.2f}"
    best_str  = f"+${best['pnl']:.2f} ({best['symbol']} {best['direction']})"
    worst_str = f"-${abs(worst['pnl']):.2f} ({worst['symbol']} {worst['direction']})"

    print(row(f"  Total trades:   {t}"))
    print(row(f"  Ganadas:        {wins}  ({wr:.1f}%)"))
    print(row(f"  Perdidas:       {losses}  ({100-wr:.1f}%)"))
    print(row(f"  P&L neto:       {pnl_str}"))
    print(row(f"  Mejor trade:    {best_str}"))
    print(row(f"  Peor trade:     {worst_str}"))
    print(row(f"  Racha actual:   {sv} {st} seguidas"))
    print(line)
    print(row("  Por simbolo:"))

    for sym, d in stats["per_symbol"].items():
        sym_wr  = d["wins"] / d["trades"] * 100 if d["trades"] else 0
        sym_pnl = f"+${d['net']:.2f}" if d["net"] >= 0 else f"-${abs(d['net']):.2f}"
        print(row(f"    {sym:<8} {d['trades']} trades  {sym_wr:.0f}% win  {sym_pnl}"))

    print(line)


def handle_reset():
    from storage.database import Database
    db = Database(config.DB_PATH)
    stats = db.get_stats()
    count = stats.get("total", 0) if stats else 0
    db.close()

    if count == 0:
        print("No hay historial que borrar.")
        return

    confirm = input(
        f"  Esto borrara {count} trade(s) y todas las senales. Continuar? [s/N]: "
    ).strip().lower()

    if confirm != "s":
        print("  Cancelado.")
        return

    db = Database(config.DB_PATH)
    deleted = db.clear_history()
    db.close()
    print(f"  Historial borrado: {deleted} trade(s) eliminados.")


if __name__ == "__main__":
    args = _parse_args()
    if args.stats:
        config.create_directories()
        handle_stats()
    elif args.reset:
        config.create_directories()
        handle_reset()
    else:
        asyncio.run(main())
