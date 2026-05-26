from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime

class FlightInfo(BaseModel):
    airline: str
    price: float
    currency: str = "COP"
    departure_time: datetime
    arrival_time: datetime
    stops: int
    duration_minutes: int
    score: Optional[float] = None
    is_recommended: bool = False

class RecommendedFlight(FlightInfo):
    rank_position: int
    price_when_recommended: float
    first_recommended_at: datetime
    price_history: Optional[List[dict]] = None

class FlightsResultResponse(BaseModel):
    search_id: int
    origin: str
    destination: str
    departure_date: str
    return_date: str
    total_found: int
    recommended_flights: List[RecommendedFlight]
    all_flights: List[FlightInfo]
    last_updated: datetime

    class Config:
        schema_extra = {
            "example": {
                "search_id": 42,
                "origin": "MDE",
                "destination": "BOG",
                "departure_date": "2026-06-15",
                "return_date": "2026-06-22",
                "total_found": 12,
                "recommended_flights": [
                    {
                        "airline": "Viva Air",
                        "price": 84500,
                        "currency": "COP",
                        "departure_time": "2026-06-15T07:45:00",
                        "arrival_time": "2026-06-15T08:30:00",
                        "stops": 0,
                        "duration_minutes": 45,
                        "score": 89.5,
                        "is_recommended": True,
                        "rank_position": 1,
                        "price_when_recommended": 89500,
                        "first_recommended_at": "2026-05-26T14:35:00",
                        "price_history": [
                            {"date": "2026-05-26 14:35", "price": 89500},
                            {"date": "2026-05-26 17:45", "price": 87000},
                            {"date": "2026-05-26 20:30", "price": 84500}
                        ]
                    }
                ],
                "all_flights": [],
                "last_updated": "2026-05-26T20:30:00"
            }
        }
