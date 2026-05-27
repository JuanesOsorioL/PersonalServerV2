import redis
import json
import logging
import os

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")

class RedisClient:
    def __init__(self, url: str = REDIS_URL):
        self.url = url
        self.client = None

    def connect(self):
        try:
            self.client = redis.from_url(self.url, decode_responses=True)
            self.client.ping()
            logger.info("Connected to Redis")
        except Exception as e:
            logger.error(f"Failed to connect to Redis: {e}")
            raise

    def disconnect(self):
        if self.client:
            self.client.close()
            logger.info("Disconnected from Redis")

    def publish_notification(self, notification: dict) -> bool:
        try:
            message = json.dumps(notification)
            self.client.rpush("flight_notifications", message)
            logger.info(f"Published notification: {notification['type']}")
            return True
        except Exception as e:
            logger.error(f"Error publishing notification: {e}")
            return False

    def get_notification(self):
        try:
            message = self.client.lpop("flight_notifications")
            if message:
                return json.loads(message)
            return None
        except Exception as e:
            logger.error(f"Error getting notification: {e}")
            return None

    def cache_set(self, key: str, value: dict, ttl: int = 3600) -> bool:
        try:
            self.client.setex(key, ttl, json.dumps(value))
            return True
        except Exception as e:
            logger.error(f"Error setting cache: {e}")
            return False

    def cache_get(self, key: str):
        try:
            value = self.client.get(key)
            if value:
                return json.loads(value)
            return None
        except Exception as e:
            logger.error(f"Error getting cache: {e}")
            return None

    def cache_delete(self, key: str) -> bool:
        try:
            self.client.delete(key)
            return True
        except Exception as e:
            logger.error(f"Error deleting cache: {e}")
            return False

    def set_active_flag(self) -> None:
        """Señaliza al bot que hay búsquedas activas — el bot puede despertar el container."""
        try:
            self.client.set("flights:has_active_searches", "1")
            logger.info("Redis flag: flights active")
        except Exception as e:
            logger.warning(f"Could not set active flag: {e}")

    def clear_active_flag(self) -> None:
        """Limpia el flag cuando no quedan búsquedas activas."""
        try:
            self.client.delete("flights:has_active_searches")
            logger.info("Redis flag: flights cleared")
        except Exception as e:
            logger.warning(f"Could not clear active flag: {e}")

redis_client = RedisClient()
