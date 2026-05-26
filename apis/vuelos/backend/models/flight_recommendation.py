from sqlalchemy import Column, Integer, Float, Boolean, DateTime, ForeignKey, Index
from datetime import datetime
from utils.database import Base

class FlightRecommendation(Base):
    __tablename__ = "flight_recommendations"

    id = Column(Integer, primary_key=True, index=True)
    search_id = Column(Integer, ForeignKey("flight_searches.id"), nullable=False, index=True)
    result_id = Column(Integer, ForeignKey("flight_results.id"), nullable=False)
    score = Column(Float, nullable=False)
    rank_position = Column(Integer)
    is_recommended = Column(Boolean, default=False, index=True)
    price_when_recommended = Column(Float)
    first_recommended_at = Column(DateTime)
    last_price_check = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("idx_recommended", "is_recommended"),
        Index("idx_rec_search", "search_id"),
    )

    def __repr__(self):
        return f"<FlightRecommendation(search_id={self.search_id}, score={self.score}, recommended={self.is_recommended})>"

    def to_dict(self):
        return {
            "id": self.id,
            "search_id": self.search_id,
            "result_id": self.result_id,
            "score": self.score,
            "rank_position": self.rank_position,
            "is_recommended": self.is_recommended,
            "price_when_recommended": self.price_when_recommended,
            "first_recommended_at": self.first_recommended_at.isoformat() if self.first_recommended_at else None,
            "last_price_check": self.last_price_check.isoformat() if self.last_price_check else None,
        }
