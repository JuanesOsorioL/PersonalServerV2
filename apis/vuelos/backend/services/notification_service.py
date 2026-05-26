import logging
from datetime import datetime
from typing import List, Optional
from utils.redis_client import redis_client
from .price_analyzer import price_analyzer

logger = logging.getLogger(__name__)

class NotificationService:
    def __init__(self):
        self.dedup_key_ttl = 3600  # 1 hour
        self.min_price_drop_percent = 5.0

    def publish_search_started(
        self,
        search_id: int,
        user_id: str,
        origin: str,
        destination: str,
        cheapest_flight: Optional[dict] = None,
    ) -> bool:
        """Notify user that search has been initiated"""

        try:
            message = f"🔍 Iniciando búsqueda de vuelos {origin} → {destination}"

            if cheapest_flight:
                message += f"\n💰 Más barato encontrado: {cheapest_flight['airline']} ${cheapest_flight['price']:,.0f}"

            notification = {
                "type": "search_started",
                "search_id": search_id,
                "user_id": user_id,
                "message": message,
                "timestamp": datetime.utcnow().isoformat(),
            }

            return redis_client.publish_notification(notification)
        except Exception as e:
            logger.error(f"Error publishing search_started notification: {e}")
            return False

    def publish_price_changes(
        self,
        search_id: int,
        user_id: str,
        origin: str,
        destination: str,
        new_flights: List[dict] = None,
        reduced_flights: List[dict] = None,
        increased_flights: List[dict] = None,
    ) -> bool:
        """Publish price change notifications"""

        try:
            new_flights = new_flights or []
            reduced_flights = reduced_flights or []

            # Don't notify about increased prices
            if not new_flights and not reduced_flights:
                return True

            message_lines = [f"✈️ *ACTUALIZACIÓN: {origin} → {destination}*\n"]

            # New flights
            if new_flights:
                message_lines.append("*NUEVOS VUELOS:*")
                for flight in new_flights[:3]:  # Limit to top 3
                    msg = price_analyzer.format_notification(flight, "new")
                    message_lines.append(f"  {msg}")

            # Reduced prices
            if reduced_flights:
                message_lines.append("\n*PRECIOS BAJARON:*")
                for flight in reduced_flights[:3]:  # Limit to top 3
                    msg = price_analyzer.format_notification(flight, "reduced")
                    message_lines.append(f"  {msg}")

            # Cheapest overall
            all_flights = new_flights + reduced_flights + (increased_flights or [])
            if all_flights:
                cheapest = min(all_flights, key=lambda x: x["price"])
                message_lines.append(f"\n🏆 *Más barato ahora:* {cheapest['airline']} ${cheapest['price']:,.0f}")

            message_lines.append(f"\n⏰ Última actualización: {datetime.utcnow().strftime('%H:%M')}")

            notification = {
                "type": "price_changes",
                "search_id": search_id,
                "user_id": user_id,
                "message": "\n".join(message_lines),
                "timestamp": datetime.utcnow().isoformat(),
                "new_count": len(new_flights),
                "reduced_count": len(reduced_flights),
            }

            return redis_client.publish_notification(notification)
        except Exception as e:
            logger.error(f"Error publishing price_changes notification: {e}")
            return False

    def publish_search_inactive(self, search_id: int, user_id: str) -> bool:
        """Notify user when search becomes inactive"""

        try:
            notification = {
                "type": "search_inactive",
                "search_id": search_id,
                "user_id": user_id,
                "message": f"⏸️ Búsqueda #{search_id} desactivada (más de 30 días sin cambios)",
                "timestamp": datetime.utcnow().isoformat(),
            }

            return redis_client.publish_notification(notification)
        except Exception as e:
            logger.error(f"Error publishing search_inactive notification: {e}")
            return False

    def publish_error(self, search_id: int, user_id: str, error_msg: str) -> bool:
        """Publish error notification"""

        try:
            notification = {
                "type": "error",
                "search_id": search_id,
                "user_id": user_id,
                "message": f"❌ Error en búsqueda #{search_id}: {error_msg}",
                "timestamp": datetime.utcnow().isoformat(),
            }

            return redis_client.publish_notification(notification)
        except Exception as e:
            logger.error(f"Error publishing error notification: {e}")
            return False

notification_service = NotificationService()
