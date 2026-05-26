from pydantic import BaseModel, Field, validator
from datetime import date
from typing import Optional

class FlightSearchRequest(BaseModel):
    user_id: str = Field(..., description="WhatsApp user ID")
    origin: str = Field(..., min_length=3, max_length=3, description="IATA origin code")
    destination: str = Field(..., min_length=3, max_length=3, description="IATA destination code")
    departure_date: date = Field(..., description="Departure date (YYYY-MM-DD)")
    return_date: date = Field(..., description="Return date (YYYY-MM-DD)")

    @validator("origin", "destination", pre=True)
    def to_upper(cls, v):
        return v.upper() if isinstance(v, str) else v

    class Config:
        schema_extra = {
            "example": {
                "user_id": "573174738789@s.whatsapp.net",
                "origin": "MDE",
                "destination": "BOG",
                "departure_date": "2026-06-15",
                "return_date": "2026-06-22"
            }
        }

class FlightSearchResponse(BaseModel):
    search_id: int
    status: str
    found: int
    cheapest: Optional[dict] = None
    next_check: Optional[str] = None

    class Config:
        schema_extra = {
            "example": {
                "search_id": 42,
                "status": "searching",
                "found": 3,
                "cheapest": {
                    "airline": "Viva Air",
                    "price": 89500,
                    "departure": "2026-06-15T07:45:00",
                    "arrival": "2026-06-15T08:30:00"
                },
                "next_check": "2026-05-26T20:00:00"
            }
        }
