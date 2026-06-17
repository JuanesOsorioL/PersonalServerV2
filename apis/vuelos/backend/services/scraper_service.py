import httpx
import logging
import random
import re
import asyncio
from datetime import datetime, timedelta
from typing import List, Optional

logger = logging.getLogger(__name__)

# ── fast-flights (scraper de Google Flights, sin API key) ─────────────────────
# Import opcional: si la librería no está instalada o falla al importar,
# el sistema cae automáticamente al mock sin romperse.
try:
    from fast_flights import FlightData, Passengers, get_flights as _ff_get_flights
    FAST_FLIGHTS_AVAILABLE = True
except Exception as _e:  # pragma: no cover
    FAST_FLIGHTS_AVAILABLE = False
    logger.warning(f"fast-flights no disponible: {_e}")

# ── Aeropuertos colombianos (IATA) ────────────────────────────────────────────
# Usados para detectar si la ruta es doméstica o internacional
COLOMBIAN_AIRPORTS = {
    "MDE", "BOG", "CTG", "CLO", "BAQ", "BGA", "PEI", "ADZ",
    "CUC", "MZL", "AXM", "PSO", "NVA", "SMR", "MTR", "VVC",
    "IBE", "LET", "RCH", "VUP",
}

# ── Aerolíneas domésticas Colombia ────────────────────────────────────────────
# Operan rutas entre aeropuertos colombianos.
# Nota: Viva Air cesó operaciones el 28 mayo 2023 (quiebra).
DOMESTIC_AIRLINES = [
    # low-cost
    {"name": "JetSmart",  "base_price": 68_000,  "duration": 50,  "stops": 0},
    {"name": "Wingo",     "base_price": 79_000,  "duration": 55,  "stops": 0},
    # full service
    {"name": "Avianca",   "base_price": 88_000,  "duration": 50,  "stops": 0},
    {"name": "LATAM",     "base_price": 94_000,  "duration": 60,  "stops": 0},
    # regionales
    {"name": "EasyFly",   "base_price": 65_000,  "duration": 75,  "stops": 1},
    {"name": "Satena",    "base_price": 59_000,  "duration": 90,  "stops": 1},
]

# ── Aerolíneas internacionales desde/hacia Colombia ───────────────────────────
# Precios en COP (referencia 2026: 1 USD ≈ 4.200 COP).
# Los precios varían mucho según destino; estos son rangos base de ejemplo.
INTERNATIONAL_AIRLINES = [
    # Low-cost USA (operan rutas Colombia → Florida / Este USA)
    {"name": "Spirit",        "base_price": 1_260_000, "duration": 185, "stops": 0},
    {"name": "Frontier",      "base_price": 1_350_000, "duration": 200, "stops": 1},
    {"name": "JetBlue",       "base_price": 1_400_000, "duration": 190, "stops": 0},
    # Full service USA
    {"name": "American",      "base_price": 1_680_000, "duration": 185, "stops": 0},
    {"name": "Delta",         "base_price": 1_720_000, "duration": 190, "stops": 0},
    {"name": "United",        "base_price": 1_700_000, "duration": 195, "stops": 0},
    # Regional/Latinoamérica
    {"name": "Copa Airlines", "base_price": 1_050_000, "duration": 110, "stops": 1},
    {"name": "Aeromexico",    "base_price": 1_150_000, "duration": 260, "stops": 1},
    {"name": "Avianca",       "base_price": 1_400_000, "duration": 175, "stops": 0},
    {"name": "LATAM",         "base_price": 1_500_000, "duration": 180, "stops": 0},
    # Europa
    {"name": "Iberia",        "base_price": 2_940_000, "duration": 600, "stops": 1},
    {"name": "Air France",    "base_price": 3_360_000, "duration": 660, "stops": 1},
    {"name": "Air Europa",    "base_price": 2_800_000, "duration": 580, "stops": 1},
]


def build_booking_url(airline: str, origin: str, dest: str, dep_date: str, ret_date: str) -> str:
    """
    Genera URL de reserva directa para cada aerolínea.
    dep_date / ret_date en formato YYYY-MM-DD.
    Fallback universal: Skyscanner Colombia.
    """
    a = airline.lower().strip()
    o, d = origin.upper(), dest.upper()

    def sky():
        # Skyscanner Colombia usa formato YYMMDD
        dd = dep_date.replace("-", "")[2:]   # 2026-06-15 → 260615
        rd = ret_date.replace("-", "")[2:]
        return f"https://www.skyscanner.com.co/vuelos/{o.lower()}/{d.lower()}/{dd}/{rd}/"

    urls = {
        "jetsmart":      f"https://jetsmart.com/co/es/vuelos/{o.lower()}/{d.lower()}/{dep_date}/",
        "wingo":         f"https://www.wingo.com/es/vuelos?origin={o}&destination={d}&departureDate={dep_date}&returnDate={ret_date}&adults=1",
        "avianca":       sky(),
        "latam":         f"https://www.latamairlines.com/co/es/vuelos?origin={o}&destination={d}&outboundDate={dep_date}&returnDate={ret_date}&adt=1&inf=0&chd=0&cabin=Y&redemption=false&trip=RT",
        "easyfly":       sky(),
        "satena":        sky(),
        "copa airlines": f"https://www.copaair.com/es/web/co/buscar-vuelos?origin={o}&destination={d}&departureDate={dep_date}&returnDate={ret_date}&adult=1",
        "aeromexico":    f"https://aeromexico.com/es-co/vuelos?origin={o}&destination={d}&departureDate={dep_date}&returnDate={ret_date}&adults=1",
        "spirit":        f"https://www.spirit.com/book?origin={o}&destination={d}&departDate={dep_date}&returnDate={ret_date}&numAdults=1",
        "frontier":      f"https://www.flyfrontier.com/travel/trip-search?origin={o}&destination={d}&departDate={dep_date}&returnDate={ret_date}&adults=1&roundTrip=true",
        "jetblue":       f"https://www.jetblue.com/flights/{o}/{d}?depart={dep_date}&return={ret_date}&pax=1",
        "american":      f"https://www.aa.com/booking/find-flights?pax=1&adult=1&type=Roundtrip&outboundSearch.departDate={dep_date}&outboundSearch.origin={o}&outboundSearch.destination={d}&inboundSearch.departDate={ret_date}",
        "delta":         f"https://www.delta.com/us/en/booking/step1?departure={o}&arrival={d}&departureDate={dep_date}&returnDate={ret_date}&type=roundtrip&numPassengers=1",
        "united":        f"https://www.united.com/en/us/fsr/choose-flights?f={o}&t={d}&d={dep_date}&r={ret_date}&tt=1&sc=7&px=1&taxng=1",
        "iberia":        f"https://www.iberia.com/co/vuelos/?departure={o}&destination={d}&departureDate={dep_date}&returnDate={ret_date}&adults=1",
        "air france":    f"https://www.airfrance.com.co/co/es/common/searchboxtmp/search?origin={o}&destination={d}&depDate={dep_date}&retDate={ret_date}&pax=1",
        "air europa":    f"https://www.aireuropa.com/co/es/vuelos?origin={o}&destination={d}&departure={dep_date}&return={ret_date}&adults=1",
    }
    return urls.get(a, sky())


# ── Helpers de parseo para fast-flights ───────────────────────────────────────
# Los datos de Google Flights llegan como texto humano; hay que normalizarlos.

def _parse_price(price_raw) -> Optional[float]:
    """
    Convierte el precio de fast-flights a float (COP).
    Ejemplos: 'COP 350,000' → 350000.0 | '$120' → 120.0 | 350000 → 350000.0
    Retorna None si no hay dígitos (ej: 'Price unavailable').
    """
    if price_raw is None:
        return None
    if isinstance(price_raw, (int, float)):
        return float(price_raw)
    digits = re.sub(r"[^\d]", "", str(price_raw))
    return float(digits) if digits else None


def _parse_duration(duration_raw) -> int:
    """
    Convierte la duración a minutos.
    Ejemplos: '1 hr 5 min' → 65 | '2 hr' → 120 | '45 min' → 45
    """
    if duration_raw is None:
        return 0
    if isinstance(duration_raw, (int, float)):
        return int(duration_raw)
    text = str(duration_raw).lower()
    hours = re.search(r"(\d+)\s*hr", text)
    mins = re.search(r"(\d+)\s*min", text)
    total = 0
    if hours:
        total += int(hours.group(1)) * 60
    if mins:
        total += int(mins.group(1))
    return total


def _parse_departure_dt(departure_raw, base_date: str) -> datetime:
    """
    Construye un datetime de salida combinando la hora detectada con la fecha base.
    fast-flights da algo como '10:30 AM on Wed, Jun 18'.
    Si no se puede parsear la hora, usa las 08:00 de la fecha base.
    """
    try:
        base = datetime.fromisoformat(base_date)
    except (ValueError, TypeError):
        base = datetime.utcnow()

    if departure_raw:
        m = re.search(r"(\d{1,2}):(\d{2})\s*(AM|PM)?", str(departure_raw), re.IGNORECASE)
        if m:
            hour = int(m.group(1))
            minute = int(m.group(2))
            meridiem = (m.group(3) or "").upper()
            if meridiem == "PM" and hour != 12:
                hour += 12
            elif meridiem == "AM" and hour == 12:
                hour = 0
            return base.replace(hour=hour, minute=minute, second=0, microsecond=0)

    return base.replace(hour=8, minute=0, second=0, microsecond=0)


class ScraperService:
    def __init__(self):
        self.timeout = 10
        self.mock_data = True  # Fallback de emergencia si fast-flights falla

    async def scrape_multi_source(
        self, origin: str, destination: str, departure_date: str, return_date: str
    ) -> List[dict]:
        """Scrape flights from multiple sources with fallbacks"""

        # Fuente principal: fast-flights (Google Flights, datos reales, sin API key)
        flights = await self._fast_flights_scraper(origin, destination, departure_date, return_date)
        if flights:
            logger.info(f"Found {len(flights)} flights from fast-flights (Google Flights)")
            return flights

        # Fallback de emergencia: datos simulados (si Google rompió el scraper)
        if self.mock_data:
            logger.warning("fast-flights sin resultados — usando mock como respaldo")
            return self._mock_flights(origin, destination, departure_date, return_date)

        logger.warning("No flights found from any source")
        return []

    async def _fast_flights_scraper(
        self, origin: str, destination: str, departure_date: str, return_date: str
    ) -> Optional[List[dict]]:
        """
        Obtiene vuelos reales de Google Flights vía fast-flights.

        - No requiere API key, registro ni tarjeta.
        - get_flights() es síncrono → se ejecuta en un thread aparte para no
          bloquear el event loop de FastAPI.
        - fetch_mode='fallback' usa Playwright serverless si el HTTP directo falla.
        - Cualquier excepción retorna None para que caiga al mock.
        """
        if not FAST_FLIGHTS_AVAILABLE:
            return None

        try:
            flight_data = [
                FlightData(date=departure_date, from_airport=origin.upper(), to_airport=destination.upper()),
            ]
            trip = "one-way"
            if return_date:
                flight_data.append(
                    FlightData(date=return_date, from_airport=destination.upper(), to_airport=origin.upper())
                )
                trip = "round-trip"

            def _blocking_call():
                return _ff_get_flights(
                    flight_data=flight_data,
                    trip=trip,
                    seat="economy",
                    passengers=Passengers(adults=1),
                    fetch_mode="fallback",
                )

            result = await asyncio.wait_for(
                asyncio.to_thread(_blocking_call),
                timeout=60.0,
            )

            raw_flights = getattr(result, "flights", None) or []
            if not raw_flights:
                logger.info(f"fast-flights devolvió 0 vuelos para {origin}->{destination}")
                return None

            parsed: List[dict] = []
            for f in raw_flights:
                price = _parse_price(getattr(f, "price", None))
                if price is None or price <= 0:
                    continue  # descartar vuelos sin precio

                airline = (getattr(f, "name", None) or "Desconocida").strip()
                stops = int(getattr(f, "stops", 0) or 0)
                duration_min = _parse_duration(getattr(f, "duration", None))
                dep_dt = _parse_departure_dt(getattr(f, "departure", None), departure_date)
                arr_dt = dep_dt + timedelta(minutes=duration_min or 60)

                parsed.append({
                    "airline": airline,
                    "departure_time": dep_dt.strftime("%Y-%m-%dT%H:%M:%S"),
                    "arrival_time": arr_dt.strftime("%Y-%m-%dT%H:%M:%S"),
                    "stops": stops,
                    "duration_minutes": duration_min or 60,
                    "price": float(price),
                    "currency": "COP",
                    "booking_url": build_booking_url(
                        airline, origin, destination,
                        departure_date, return_date or departure_date,
                    ),
                })

            if not parsed:
                logger.info("fast-flights: ningún vuelo con precio válido")
                return None

            return parsed

        except asyncio.TimeoutError:
            logger.error("fast-flights: timeout (>60s) — fallback a mock")
            return None
        except Exception as e:
            logger.error(f"fast-flights scraper error: {e} — fallback a mock")
            return None

    def _mock_flights(self, origin: str, destination: str, departure_date: str = "2026-06-15", return_date: str = "") -> List[dict]:
        """
        Retorna vuelos simulados para pruebas.

        Lógica de selección de aerolíneas:
        - Si AMBOS aeropuertos son colombianos → aerolíneas domésticas
        - Si al menos uno está fuera de Colombia → aerolíneas internacionales

        Los precios varían ±15% en cada consulta para simular cambios reales.
        """
        is_domestic = (
            origin.upper() in COLOMBIAN_AIRPORTS
            and destination.upper() in COLOMBIAN_AIRPORTS
        )
        pool = DOMESTIC_AIRLINES if is_domestic else INTERNATIONAL_AIRLINES

        # Parsear fecha de salida
        try:
            base_date = datetime.fromisoformat(departure_date)
        except ValueError:
            base_date = datetime.utcnow()

        flights = []
        for i, airline in enumerate(pool):
            # Distribuir horarios a lo largo del día: 05:30, 07:00, 09:15, ...
            dep_minutes_offset = (i * 135 + 30) % (16 * 60)  # entre 00:30 y 16:30
            dep_dt = base_date.replace(hour=0, minute=0, second=0) + timedelta(minutes=300 + dep_minutes_offset)
            arr_dt = dep_dt + timedelta(minutes=airline["duration"])

            # Variación de precio ±15% para simular cambios de mercado
            variance = random.uniform(0.85, 1.15)
            price = round(airline["base_price"] * variance, -2)  # redondear a centenas

            flights.append({
                "airline": airline["name"],
                "departure_time": dep_dt.strftime("%Y-%m-%dT%H:%M:%S"),
                "arrival_time": arr_dt.strftime("%Y-%m-%dT%H:%M:%S"),
                "stops": airline["stops"],
                "duration_minutes": airline["duration"],
                "price": float(price),
                "currency": "COP",
                "booking_url": build_booking_url(
                    airline["name"], origin, destination,
                    departure_date, return_date or departure_date,
                ),
            })

        logger.info(
            f"Mock: {'doméstica' if is_domestic else 'internacional'} "
            f"{origin}→{destination} — {len(flights)} aerolíneas"
        )
        return flights

    async def get_flight_urls(self, origin: str, destination: str, departure_date: str) -> dict:
        """Generate search URLs for manual verification"""
        urls = {
            "skyscanner": f"https://www.skyscanner.com.co/transport/flights/{origin}/{destination}/{departure_date}",
            "kayak": f"https://www.kayak.com.co/flights/{origin}-{destination}/{departure_date}",
            "aviasales": f"https://www.aviasales.com/?marker=227&currency=COP&origin={origin}&destination={destination}&departure_date={departure_date}",
            "jetsmart": f"https://jetsmart.com/co/es/vuelos/{origin.lower()}/{destination.lower()}/{departure_date}/",
            "wingo": f"https://www.wingo.com/es/vuelos/{origin}/{destination}/{departure_date}/",
            "copa": f"https://www.copaair.com/es/web/co/buscar-vuelos?origin={origin}&destination={destination}&departureDate={departure_date}",
        }
        return urls


scraper_service = ScraperService()
