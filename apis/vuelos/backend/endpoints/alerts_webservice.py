from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from typing import Optional
import logging

from utils.database import get_db
from models import FlightSearch, UserFlightAlert

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/flights", tags=["alerts"])

class AlertRequest(BaseModel):
    search_id: int
    user_id: str
    price_threshold: Optional[float] = None

@router.post("/alert")
async def create_alert(
    request: AlertRequest,
    db: AsyncSession = Depends(get_db),
):
    """Create or update a price alert for a search"""

    try:
        # Verify search exists
        result = await db.execute(
            select(FlightSearch).where(FlightSearch.id == request.search_id)
        )
        search = result.scalar_one_or_none()

        if not search:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Search {request.search_id} not found",
            )

        # Check if alert already exists
        existing = await db.execute(
            select(UserFlightAlert).where(
                UserFlightAlert.search_id == request.search_id,
                UserFlightAlert.user_id == request.user_id,
            )
        )
        alert = existing.scalar_one_or_none()

        if alert:
            alert.price_threshold = request.price_threshold
        else:
            alert = UserFlightAlert(
                search_id=request.search_id,
                user_id=request.user_id,
                price_threshold=request.price_threshold,
            )
            db.add(alert)

        await db.commit()

        return {
            "message": "Alert configured",
            "search_id": request.search_id,
            "price_threshold": request.price_threshold,
        }

    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Error creating alert: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error configuring alert",
        )
