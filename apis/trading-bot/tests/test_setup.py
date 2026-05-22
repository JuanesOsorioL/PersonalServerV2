"""
Test simple para verificar que el proyecto esté configurado correctamente
"""

import sys
from pathlib import Path

# Agregar raíz del proyecto
PROJECT_ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(PROJECT_ROOT))


def test_imports():
    """Verifica que todos los módulos se puedan importar"""
    print("\n" + "="*60)
    print("TEST: Verificando imports...")
    print("="*60)

    modules = [
        ("config", "Configuración"),
        ("broker.quotex_client", "Cliente Quotex"),
        ("analysis.indicators", "Indicadores"),
        ("analysis.signals", "Señales"),
        ("risk.position_size", "Position Sizer"),
        ("storage.database", "Database"),
        ("storage.logger", "Logger"),
        ("alerts.telegram_bot", "Telegram Bot"),
    ]

    failed = []
    for module_name, display_name in modules:
        try:
            __import__(module_name)
            print(f"  ✅ {display_name}: {module_name}")
        except ImportError as e:
            print(f"  ❌ {display_name}: {module_name}")
            print(f"      Error: {e}")
            failed.append(module_name)

    print("="*60)
    if not failed:
        print("✅ Todos los módulos se importaron correctamente\n")
        return True
    else:
        print(f"❌ {len(failed)} módulos fallaron\n")
        return False


def test_config():
    """Verifica configuración"""
    print("\n" + "="*60)
    print("TEST: Verificando configuración...")
    print("="*60)

    try:
        import config

        errors = config.validate_config()
        if errors:
            print("⚠️ Advertencias de configuración:")
            for error in errors:
                print(f"   - {error}")
        else:
            print("✅ Configuración validada")

        config.print_config()
        return True

    except Exception as e:
        print(f"❌ Error: {e}")
        return False


def test_database():
    """Verifica que la BD se pueda crear"""
    print("\n" + "="*60)
    print("TEST: Verificando Database...")
    print("="*60)

    try:
        from storage.database import Database

        # Crear BD en memoria para test
        db = Database(":memory:")
        print("✅ Database creada correctamente")

        # Test: guardar un trade de prueba
        test_trade = {
            "symbol": "XAUUSD",
            "direction": "BUY",
            "entry_price": 2425.50,
            "stop_loss": 2415.00,
            "take_profit": 2445.00,
            "amount": 0.5,
            "status": "OPEN",
        }
        db.save_trade(test_trade)
        print("✅ Trade de prueba guardado")

        # Test: obtener trades
        trades = db.get_trades("XAUUSD")
        print(f"✅ Se recuperaron {len(trades)} trades")

        db.close()
        return True

    except Exception as e:
        print(f"❌ Error: {e}")
        return False


def test_indicators():
    """Verifica calculadora de indicadores"""
    print("\n" + "="*60)
    print("TEST: Verificando Indicadores...")
    print("="*60)

    try:
        from analysis.indicators import IndicatorCalculator

        # Datos de prueba
        prices = [100, 101, 102, 101, 100, 99, 98, 99, 100, 101] * 5

        rsi = IndicatorCalculator.calculate_rsi(prices)
        ema = IndicatorCalculator.calculate_ema(prices)

        print(f"✅ Calculadora de indicadores funcionando")
        print(f"   RSI: {rsi}")
        print(f"   EMA: {ema}")

        return True

    except Exception as e:
        print(f"❌ Error: {e}")
        return False


def test_position_sizer():
    """Verifica position sizer"""
    print("\n" + "="*60)
    print("TEST: Verificando Position Sizer...")
    print("="*60)

    try:
        from risk.position_size import PositionSizer

        # Calcular posición segura
        result = PositionSizer.calculate_position_size(
            account_balance=100.0,
            risk_percent=1.0,
            entry_price=2425.50,
            stop_loss_price=2415.00,
        )

        if result:
            print("✅ Position sizer funcionando")
            print(f"   Posición: ${result['position_size']:.2f}")
            print(f"   Riesgo: ${result['risk_in_dollars']:.2f}")
            return True
        else:
            print("❌ No se pudo calcular posición")
            return False

    except Exception as e:
        print(f"❌ Error: {e}")
        return False


def main():
    """Ejecuta todos los tests"""
    print("\n")
    print("╔" + "="*58 + "╗")
    print("║" + " "*10 + "TRADING BOT - TEST SETUP" + " "*23 + "║")
    print("╚" + "="*58 + "╝")

    results = {
        "Imports": test_imports(),
        "Config": test_config(),
        "Database": test_database(),
        "Indicators": test_indicators(),
        "Position Sizer": test_position_sizer(),
    }

    # Resumen
    print("\n" + "="*60)
    print("RESUMEN DE TESTS")
    print("="*60)
    for test_name, passed in results.items():
        status = "✅ PASS" if passed else "❌ FAIL"
        print(f"{test_name:.<40} {status}")

    total = len(results)
    passed = sum(results.values())
    print("="*60)
    print(f"Total: {passed}/{total} tests pasados\n")

    if passed == total:
        print("🎉 ¡Todo está listo para Fase 1!")
        print("\nPróximos pasos:")
        print("1. Registrate en https://quotex.io/es/")
        print("2. Lee README.md para entender la arquitectura")
        print("3. Estudia velas japonesas y indicadores")
        print("4. Ejecuta: python main.py\n")
        return 0
    else:
        print(f"⚠️  {total - passed} test(s) fallaron. Revisa los errores arriba.\n")
        return 1


if __name__ == "__main__":
    exit_code = main()
    sys.exit(exit_code)
