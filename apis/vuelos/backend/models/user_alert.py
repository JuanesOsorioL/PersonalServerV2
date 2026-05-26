from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey
from datetime import datetime
from utils.database import Base

class UserFlightAlert(Base):
    __tablename__ = "user_flight_alerts"

    id = Column(Integer, primary_key=True, index=True)
    search_id = Column(Integer, ForeignKey("flight_searches.id"), nullable=False)
    user_id = Column(String(50), nullable=False)
    price_threshold = Column(Float, nullable=True)
    last_notified_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    def __repr__(self):
        return f"<UserFlightAlert(search_id={self.search_id}, threshold={self.price_threshold})>"

    def to_dict(self):
        return {
            "id": self.id,
            "search_id": self.search_id,
            "user_id": self.user_id,
            "price_threshold": self.price_threshold,
            "last_notified_at": self.last_notified_at.isoformat() if self.last_notified_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
