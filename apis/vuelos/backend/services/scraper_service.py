import httpx
import logging
import random
from datetime import datetime, timedelta
from typing import List, Optional

logger = logging.getLogger(__name__)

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
        "jetsmart":      f"https://booking.jetsmart.com/Select?o1={o}&d1={d}&dd1={dep_date}&r={ret_date}&s=1&a=1&c=0&i=0",
        "wingo":         f"https://www.wingo.com/es/vuelos?origin={o}&destination={d}&departureDate={dep_date}&returnDate={ret_date}&adults=1",
        "avianca":       f"https://www.avianca.com/co/es/booking/select-flight/choose/?from={o}&to={d}&departureDate={dep_date}&returnDate={ret_date}&adults=1",
        "latam":         f"https://www.latamairlines.com/co/es/vuelos-baratos?origin={o}&destination={d}&outboundDate={dep_date}&returnDate={ret_date}&adt=1",
        "easyfly":       f"https://booking.easyfly.com.co/vuelos/{o.lower()}/{d.lower()}/{dep_date}/{ret_date}/1/0/0",
        "satena":        f"https://www.satena.com/vuelos/?origen={o}&destino={d}&ida={dep_date}&regreso={ret_date}&adultos=1",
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


class ScraperService:
    def __init__(self):
        self.timeout = 10
        self.mock_data = True  # Para MVP, usar datos de prueba

    async def scrape_multi_source(
        self, origin: str, destination: str, departure_date: str, return_date: str
    ) -> List[dict]:
        """Scrape flights from multiple sources with fallbacks"""

        # Try Aviasales API first
        flights = await self._aviasales_scraper(origin, destination, departure_date, return_date)
        if flights:
            logger.info(f"Found {len(flights)} flights from Aviasales")
            return flights

        # Fallback to Amadeus API
        flights = await self._amadeus_scraper(origin, destination, departure_date)
        if flights:
            logger.info(f"Found {len(flights)} flights from Amadeus")
            return flights

        # Fallback to mock data (for MVP)
        if self.mock_data:
            logger.info("Using mock data for MVP")
            return self._mock_flights(origin, destination, departure_date, return_date)

        logger.warning("No flights found from any source")
        return []

    async def _aviasales_scraper(self, origin: str, destination: str, departure_date: str, return_date: str) -> Optional[List[dict]]:
        """Scrape from Aviasales API (free)"""
        try:
            async with httpx.AsyncClient() as client:
                # Aviasales doesn't have a public free API, so we skip for MVP
                # In production, you'd use a proxy or paid API
                logger.info(f"Aviasales API not available for {origin}-{destination}")
                return None
        except Exception as e:
            logger.error(f"Aviasales scraper error: {e}")
            return None

    async def _amadeus_scraper(self, origin: str, destination: str, departure_date: str) -> Optional[List[dict]]:
        """Scrape from Amadeus Inspiration API (limited free tier)"""
        try:
            # Amadeus has limited free tier, but requires authentication
            # For MVP, we'll skip
            logger.info(f"Amadeus API not available for MVP")
            return None
        except Exception as e:
            logger.error(f"Amadeus scraper error: {e}")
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
