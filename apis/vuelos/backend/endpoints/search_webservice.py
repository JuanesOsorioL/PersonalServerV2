from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, and_, func
from datetime import datetime, date
import logging

from utils.database import get_db
from utils.validators import validate_flight_search
from dto.search_request import FlightSearchRequest, FlightSearchResponse
from models import FlightSearch, FlightResult, FlightRecommendation, PriceHistory
from services import scraper_service, price_analyzer, notification_service
from utils.redis_client import redis_client

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/flights", tags=["flights"])

@router.post("/search", response_model=FlightSearchResponse)
async def create_flight_search(
    request: FlightSearchRequest,
    db: AsyncSession = Depends(get_db),
):
    """Create a new flight search"""

    # Validate input
    is_valid, error_msg = validate_flight_search(
        request.origin,
        request.destination,
        request.departure_date.isoformat(),
        request.return_date.isoformat(),
    )

    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error_msg,
        )

    try:
        # Create search record
        flight_search = FlightSearch(
            user_id=request.user_id,
            origin=request.origin,
            destination=request.destination,
            departure_date=request.departure_date,
            return_date=request.return_date,
            is_active=True,
        )

        db.add(flight_search)
        await db.flush()  # Get the ID without committing
        search_id = flight_search.id

        logger.info(f"Created search {search_id} for {request.origin}->{request.destination}")

        # Trigger initial scraping (async in background)
        flights = await scraper_service.scrape_multi_source(
            request.origin,
            request.destination,
            request.departure_date.isoformat(),
            request.return_date.isoformat(),
        )

        # Score flights
        scored_flights = price_analyzer.score_flights(flights)

        # Save flight results
        flight_objs = []
        for flight in scored_flights:
            flight_result = FlightResult(
                search_id=search_id,
                airline=flight["airline"],
                departure_time=datetime.fromisoformat(flight["departure_time"]),
                arrival_time=datetime.fromisoformat(flight["arrival_time"]),
                stops=flight["stops"],
                duration_minutes=flight["duration_minutes"],
                price=flight["price"],
            )
            flight_objs.append(flight_result)
            db.add(flight_result)

        await db.flush()

        # Save recommendations and price history
        for flight_obj, scored_flight in zip(flight_objs, scored_flights):
            if scored_flight.get("is_recommended"):
                recommendation = FlightRecommendation(
                    search_id=search_id,
                    result_id=flight_obj.id,
                    score=scored_flight["score"],
                    rank_position=scored_flight.get("rank_position"),
                    is_recommended=True,
                    price_when_recommended=scored_flight["price"],
                    first_recommended_at=datetime.utcnow(),
                )
                db.add(recommendation)

            # Save initial price history
            price_history = PriceHistory(
                result_id=flight_obj.id,
                price=scored_flight["price"],
            )
            db.add(price_history)

        await db.commit()

        # Señalizar que hay búsquedas activas (bot puede despertar el container)
        redis_client.set_active_flag()

        # Notify user
        cheapest = min(scored_flights, key=lambda x: x["price"]) if scored_flights else None
        notification_service.publish_search_started(
            search_id,
            request.user_id,
            request.origin,
            request.destination,
            cheapest,
        )

        return FlightSearchResponse(
            search_id=search_id,
            status="searching",
            found=len(scored_flights),
            cheapest=cheapest,
            next_check=datetime.utcnow().isoformat(),
        )

    except Exception as e:
        await db.rollback()
        logger.error(f"Error creating flight search: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error creating flight search",
        )

@router.get("/search/{search_id}")
async def get_search_details(
    search_id: int,
    db: AsyncSession = Depends(get_db),
):
    """Get details of a flight search"""

    try:
        result = await db.execute(
            select(FlightSearch).where(FlightSearch.id == search_id)
        )
        search = result.scalar_one_or_none()

        if not search:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Search {search_id} not found",
            )

        return search.to_dict()
    except Exception as e:
        logger.error(f"Error getting search details: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error retrieving search",
        )

@router.get("/search")
async def list_searches(
    user_id: str,
    db: AsyncSession = Depends(get_db),
):
    """List all active searches for a user"""

    try:
        result = await db.execute(
            select(FlightSearch).where(
                and_(
                    FlightSearch.user_id == user_id,
                    FlightSearch.is_active == True,
                )
            ).order_by(FlightSearch.created_at.desc())
        )
        searches = result.scalars().all()

        return [search.to_dict() for search in searches]
    except Exception as e:
        logger.error(f"Error listing searches: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error retrieving searches",
        )

@router.delete("/search/all")
async def delete_all_searches(
    user_id: str,
    db: AsyncSession = Depends(get_db),
):
    """Delete all searches for a user — MUST be defined before /search/{search_id}"""

    try:
        # Get all search IDs for this user
        result = await db.execute(
            select(FlightSearch.id).where(FlightSearch.user_id == user_id)
        )
        search_ids = result.scalars().all()

        if not search_ids:
            return {"message": "No searches found", "count": 0}

        # Delete price histories → recommendations → results → searches (order matters)
        result_ids_q = await db.execute(
            select(FlightResult.id).where(FlightResult.search_id.in_(search_ids))
        )
        result_ids = result_ids_q.scalars().all()

        if result_ids:
            await db.execute(delete(PriceHistory).where(PriceHistory.result_id.in_(result_ids)))

        await db.execute(delete(FlightRecommendation).where(FlightRecommendation.search_id.in_(search_ids)))
        await db.execute(delete(FlightResult).where(FlightResult.search_id.in_(search_ids)))
        await db.execute(delete(FlightSearch).where(FlightSearch.id.in_(search_ids)))
        await db.commit()

        # Limpiar flag Redis si no quedan búsquedas activas en todo el sistema
        remaining = await db.execute(
            select(func.count(FlightSearch.id)).where(FlightSearch.is_active == True)
        )
        if remaining.scalar_one() == 0:
            redis_client.clear_active_flag()

        return {"message": f"All searches deleted", "count": len(search_ids)}

    except Exception as e:
        await db.rollback()
        logger.error(f"Error deleting all searches: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error deleting searches",
        )

@router.delete("/search/{search_id}")
async def delete_search(
    search_id: int,
    db: AsyncSession = Depends(get_db),
):
    """Delete a specific search and all related data"""

    try:
        result = await db.execute(
            select(FlightSearch).where(FlightSearch.id == search_id)
        )
        search = result.scalar_one_or_none()

        if not search:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Search {search_id} not found",
            )

        # Get result IDs first
        result_ids_q = await db.execute(
            select(FlightResult.id).where(FlightResult.search_id == search_id)
        )
        result_ids = result_ids_q.scalars().all()

        # Delete in order: price_history → recommendations → results → search
        if result_ids:
            await db.execute(delete(PriceHistory).where(PriceHistory.result_id.in_(result_ids)))

        await db.execute(delete(FlightRecommendation).where(FlightRecommendation.search_id == search_id))
        await db.execute(delete(FlightResult).where(FlightResult.search_id == search_id))
        await db.delete(search)
        await db.commit()

        # Limpiar flag Redis si no quedan búsquedas activas en todo el sistema
        remaining = await db.execute(
            select(func.count(FlightSearch.id)).where(FlightSearch.is_active == True)
        )
        if remaining.scalar_one() == 0:
            redis_client.clear_active_flag()

        return {"message": f"Search {search_id} deleted successfully"}

    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Error deleting search: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error deleting search",
        )
