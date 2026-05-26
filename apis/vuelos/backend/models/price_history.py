from sqlalchemy import Column, Integer, Float, DateTime, ForeignKey, Index
from datetime import datetime
from utils.database import Base

class PriceHistory(Base):
    __tablename__ = "price_history"

    id = Column(Integer, primary_key=True, index=True)
    result_id = Column(Integer, ForeignKey("flight_results.id"), nullable=False, index=True)
    price = Column(Float, nullable=False)
    checked_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("idx_history_result", "result_id"),
    )

    def __repr__(self):
        return f"<PriceHistory(result_id={self.result_id}, price={self.price}, at={self.checked_at})>"

    def to_dict(self):
        return {
            "id": self.id,
            "result_id": self.result_id,
            "price": self.price,
            "checked_at": self.checked_at.isoformat() if self.checked_at else None,
        }
