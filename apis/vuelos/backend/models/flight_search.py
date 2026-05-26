from sqlalchemy import Column, Integer, String, Date, Boolean, DateTime, func, Index
from datetime import datetime
from utils.database import Base

class FlightSearch(Base):
    __tablename__ = "flight_searches"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String(50), nullable=False, index=True)
    origin = Column(String(3), nullable=False)
    destination = Column(String(3), nullable=False)
    departure_date = Column(Date, nullable=False)
    return_date = Column(Date, nullable=False)
    is_active = Column(Boolean, default=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    expires_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("idx_search_user", "user_id"),
        Index("idx_search_active", "is_active"),
    )

    def __repr__(self):
        return f"<FlightSearch(id={self.id}, origin={self.origin}, dest={self.destination}, user={self.user_id})>"

    def mark_expired(self):
        self.is_active = False
        self.expires_at = datetime.utcnow()

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "origin": self.origin,
            "destination": self.destination,
            "departure_date": self.departure_date.isoformat(),
            "return_date": self.return_date.isoformat(),
            "is_active": self.is_active,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
