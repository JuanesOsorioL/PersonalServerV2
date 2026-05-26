from sqlalchemy import Column, Integer, String, DateTime, Float, ForeignKey, Index
from datetime import datetime
from utils.database import Base

class FlightResult(Base):
    __tablename__ = "flight_results"

    id = Column(Integer, primary_key=True, index=True)
    search_id = Column(Integer, ForeignKey("flight_searches.id"), nullable=False, index=True)
    airline = Column(String(50), nullable=False)
    departure_time = Column(DateTime, nullable=False)
    arrival_time = Column(DateTime, nullable=False)
    stops = Column(Integer, nullable=False)
    duration_minutes = Column(Integer, nullable=False)
    price = Column(Float, nullable=False)
    currency = Column(String(3), default="COP")
    scraped_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("idx_result_search", "search_id"),
    )

    def __repr__(self):
        return f"<FlightResult(airline={self.airline}, price={self.price}, stops={self.stops})>"

    def to_dict(self):
        return {
            "id": self.id,
            "search_id": self.search_id,
            "airline": self.airline,
            "departure_time": self.departure_time.isoformat() if self.departure_time else None,
            "arrival_time": self.arrival_time.isoformat() if self.arrival_time else None,
            "stops": self.stops,
            "duration_minutes": self.duration_minutes,
            "price": self.price,
            "currency": self.currency,
            "scraped_at": self.scraped_at.isoformat() if self.scraped_at else None,
        }
