from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from datetime import datetime
import logging

from utils.database import get_db
from models import FlightSearch, FlightResult, FlightRecommendation, PriceHistory
from services.scraper_service import build_booking_url

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/flights", tags=["results"])

@router.get("/results/{search_id}")
async def get_flight_results(
    search_id: int,
    db: AsyncSession = Depends(get_db),
):
    """Get all flight results for a search, with recommendations highlighted"""

    try:
        # Get search
        result = await db.execute(
            select(FlightSearch).where(FlightSearch.id == search_id)
        )
        search = result.scalar_one_or_none()

        if not search:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Search {search_id} not found",
            )

        # Get all flight results
        result = await db.execute(
            select(FlightResult).where(FlightResult.search_id == search_id)
            .order_by(FlightResult.price.asc())
        )
        all_results = result.scalars().all()

        # Get recommendations
        rec_result = await db.execute(
            select(FlightRecommendation).where(
                FlightRecommendation.search_id == search_id,
                FlightRecommendation.is_recommended == True,
            ).order_by(FlightRecommendation.rank_position.asc())
        )
        recommendations = rec_result.scalars().all()
        recommended_result_ids = {r.result_id: r for r in recommendations}

        # Build response
        all_flights_data = []
        recommended_flights_data = []

        for flight in all_results:
            flight_dict = flight.to_dict()

            if flight.id in recommended_result_ids:
                rec = recommended_result_ids[flight.id]

                # Get price history for recommended
                ph_result = await db.execute(
                    select(PriceHistory).where(PriceHistory.result_id == flight.id)
                    .order_by(PriceHistory.checked_at.asc())
                )
                history = ph_result.scalars().all()

                recommended_flights_data.append({
                    **flight_dict,
                    "score": rec.score,
                    "rank_position": rec.rank_position,
                    "is_recommended": True,
                    "price_when_recommended": rec.price_when_recommended,
                    "first_recommended_at": rec.first_recommended_at.isoformat() if rec.first_recommended_at else None,
                    "price_history": [
                        {"date": h.checked_at.strftime("%Y-%m-%d %H:%M"), "price": h.price}
                        for h in history
                    ],
                    "booking_url": build_booking_url(
                        flight.airline,
                        search.origin, search.destination,
                        search.departure_date.isoformat(),
                        search.return_date.isoformat(),
                    ),
                })
            else:
                all_flights_data.append({
                    **flight_dict,
                    "is_recommended": False,
                    "booking_url": build_booking_url(
                        flight.airline,
                        search.origin, search.destination,
                        search.departure_date.isoformat(),
                        search.return_date.isoformat(),
                    ),
                })

        return {
            "search_id": search_id,
            "origin": search.origin,
            "destination": search.destination,
            "departure_date": search.departure_date.isoformat(),
            "return_date": search.return_date.isoformat(),
            "total_found": len(all_results),
            "recommended_flights": recommended_flights_data,
            "all_flights": all_flights_data,
            "last_updated": datetime.utcnow().isoformat(),
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting flight results: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error retrieving flight results",
        )

@router.get("/recommendations/{search_id}")
async def get_recommendations_history(
    search_id: int,
    db: AsyncSession = Depends(get_db),
):
    """Get price history for recommended flights"""

    try:
        # Get search metadata (needed for booking URLs)
        search_result = await db.execute(
            select(FlightSearch).where(FlightSearch.id == search_id)
        )
        search = search_result.scalar_one_or_none()

        rec_result = await db.execute(
            select(FlightRecommendation).where(
                FlightRecommendation.search_id == search_id,
                FlightRecommendation.is_recommended == True,
            ).order_by(FlightRecommendation.rank_position.asc())
        )
        recommendations = rec_result.scalars().all()

        if not recommendations:
            return {"search_id": search_id, "recommendations": []}

        results_data = []
        for rec in recommendations:
            flight_result = await db.execute(
                select(FlightResult).where(FlightResult.id == rec.result_id)
            )
            flight = flight_result.scalar_one_or_none()

            if not flight:
                continue

            # Get full price history
            ph_result = await db.execute(
                select(PriceHistory).where(PriceHistory.result_id == rec.result_id)
                .order_by(PriceHistory.checked_at.asc())
            )
            history = ph_result.scalars().all()

            history_lines = [
                f"  - {h.checked_at.strftime('%Y-%m-%d %H:%M')}: ${h.price:,.0f}"
                for h in history
            ]

            results_data.append({
                "rank_position": rec.rank_position,
                "airline": flight.airline,
                "current_price": flight.price,
                "price_when_recommended": rec.price_when_recommended,
                "stops": flight.stops,
                "duration_minutes": flight.duration_minutes,
                "score": rec.score,
                "price_history": [
                    {"date": h.checked_at.strftime("%Y-%m-%d %H:%M"), "price": h.price}
                    for h in history
                ],
                "history_text": f"{flight.airline} - Visto {len(history)} vez(ces):\n" + "\n".join(history_lines),
                "booking_url": build_booking_url(
                    flight.airline,
                    search.origin if search else "",
                    search.destination if search else "",
                    search.departure_date.isoformat() if search else "",
                    search.return_date.isoformat() if search else "",
                ) if search else None,
            })

        return {"search_id": search_id, "recommendations": results_data}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting recommendations history: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error retrieving recommendations",
        )
