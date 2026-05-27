import httpx
import logging
from datetime import datetime
from typing import List, Optional
import asyncio

logger = logging.getLogger(__name__)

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
            return self._mock_flights(origin, destination)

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

    def _mock_flights(self, origin: str, destination: str) -> List[dict]:
        """Return mock flight data for MVP testing"""

        now = datetime.utcnow()
        # Aerolíneas que operan rutas domésticas en Colombia
        mock_airlines = [
            {"name": "JetSmart",  "base_price": 68000,  "duration": 50,  "stops": 0},
            {"name": "Viva Air",  "base_price": 72000,  "duration": 45,  "stops": 0},
            {"name": "Wingo",     "base_price": 79000,  "duration": 55,  "stops": 0},
            {"name": "Avianca",   "base_price": 88000,  "duration": 50,  "stops": 0},
            {"name": "LATAM",     "base_price": 94000,  "duration": 60,  "stops": 1},
        ]
        flights = []

        for i, airline in enumerate(mock_airlines):
            flights.append({
                "airline": airline["name"],
                "departure_time": f"2026-06-15T{7 + i:02d}:45:00",
                "arrival_time": f"2026-06-15T{8 + i:02d}:{35 + (i * 5) % 60:02d}:00",
                "stops": airline["stops"],
                "duration_minutes": airline["duration"],
                "price": airline["base_price"],
                "currency": "COP",
            })

        return flights

    async def get_flight_urls(self, origin: str, destination: str, departure_date: str) -> dict:
        """Generate search URLs for manual verification"""
        urls = {
            "skyscanner": f"https://www.skyscanner.com.co/transport/flights/{origin}/{destination}/{departure_date}",
            "kayak": f"https://www.kayak.com.co/flights/{origin}-{destination}/{departure_date}",
            "aviasales": f"https://www.aviasales.com/?marker=227&currency=COP&origin={origin}&destination={destination}&departure_date={departure_date}",
            "jetsmart": f"https://jetsmart.com/co/es/vuelos/{origin.lower()}/{destination.lower()}/{departure_date}/",
            "wingo": f"https://www.wingo.com/es/vuelos/{origin}/{destination}/{departure_date}/",
        }
        return urls

scraper_service = ScraperService()
