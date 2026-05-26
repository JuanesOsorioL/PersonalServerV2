import logging
import asyncio
from datetime import datetime, timedelta
from sqlalchemy import select, and_

from utils.database import SessionLocal
from models import FlightSearch, FlightResult, PriceHistory, FlightRecommendation
from services import scraper_service, price_analyzer, notification_service

logger = logging.getLogger(__name__)

def _run_async(coro):
    """Helper to run async code in sync context (APScheduler)"""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()

async def _scrape_all_active_searches():
    """Scrape flights for all active searches"""

    logger.info("Starting scheduled scraping of all active searches")
    scraped_count = 0

    async with SessionLocal() as db:
        try:
            result = await db.execute(
                select(FlightSearch).where(FlightSearch.is_active == True)
            )
            searches = result.scalars().all()

            logger.info(f"Found {len(searches)} active searches")

            for search in searches:
                try:
                    await _scrape_single_search(db, search)
                    scraped_count += 1
                except Exception as e:
                    logger.error(f"Error scraping search {search.id}: {e}")
                    continue

            logger.info(f"Completed scraping {scraped_count}/{len(searches)} searches")

        except Exception as e:
            logger.error(f"Error in scrape job: {e}", exc_info=True)

async def _scrape_single_search(db, search: FlightSearch):
    """Scrape a single search and update results"""

    logger.info(f"Scraping search {search.id}: {search.origin} -> {search.destination}")

    # Get new flights
    new_flights_data = await scraper_service.scrape_multi_source(
        search.origin,
        search.destination,
        search.departure_date.isoformat(),
        search.return_date.isoformat(),
    )

    if not new_flights_data:
        logger.warning(f"No flights found for search {search.id}")
        return

    # Score new flights
    scored_new = price_analyzer.score_flights(new_flights_data)

    # Get existing results for comparison
    existing_result = await db.execute(
        select(FlightResult).where(FlightResult.search_id == search.id)
        .order_by(FlightResult.scraped_at.desc())
    )
    existing_flights = existing_result.scalars().all()
    existing_dicts = [f.to_dict() for f in existing_flights]

    # Detect changes
    new_found, reduced, increased = price_analyzer.detect_price_changes(
        existing_dicts, scored_new
    )

    # Save new results
    new_result_objs = []
    for flight in scored_new:
        flight_result = FlightResult(
            search_id=search.id,
            airline=flight["airline"],
            departure_time=datetime.fromisoformat(flight["departure_time"]),
            arrival_time=datetime.fromisoformat(flight["arrival_time"]),
            stops=flight["stops"],
            duration_minutes=flight["duration_minutes"],
            price=flight["price"],
        )
        new_result_objs.append(flight_result)
        db.add(flight_result)

    await db.flush()

    # Save price history for all
    for flight_obj, scored_flight in zip(new_result_objs, scored_new):
        db.add(PriceHistory(result_id=flight_obj.id, price=scored_flight["price"]))

        if scored_flight.get("is_recommended"):
            existing_rec = await db.execute(
                select(FlightRecommendation).where(
                    and_(
                        FlightRecommendation.search_id == search.id,
                        FlightRecommendation.result_id == flight_obj.id,
                    )
                )
            )
            rec = existing_rec.scalar_one_or_none()

            if not rec:
                db.add(FlightRecommendation(
                    search_id=search.id,
                    result_id=flight_obj.id,
                    score=scored_flight["score"],
                    rank_position=scored_flight.get("rank_position"),
                    is_recommended=True,
                    price_when_recommended=scored_flight["price"],
                    first_recommended_at=datetime.utcnow(),
                ))
            else:
                rec.score = scored_flight["score"]
                rec.last_price_check = datetime.utcnow()

    await db.commit()

    # Notify if changes
    if new_found or reduced:
        notification_service.publish_price_changes(
            search_id=search.id,
            user_id=search.user_id,
            origin=search.origin,
            destination=search.destination,
            new_flights=new_found,
            reduced_flights=reduced,
            increased_flights=increased,
        )

    logger.info(
        f"Search {search.id}: {len(scored_new)} flights, "
        f"{len(new_found)} new, {len(reduced)} reduced, {len(increased)} increased"
    )

async def _cleanup_old_searches():
    """Deactivate searches older than 30 days"""

    logger.info("Running cleanup of old searches")
    cutoff_date = datetime.utcnow() - timedelta(days=30)

    async with SessionLocal() as db:
        try:
            result = await db.execute(
                select(FlightSearch).where(
                    and_(
                        FlightSearch.is_active == True,
                        FlightSearch.created_at < cutoff_date,
                    )
                )
            )
            old_searches = result.scalars().all()

            for search in old_searches:
                search.mark_expired()
                notification_service.publish_search_inactive(search.id, search.user_id)

            await db.commit()
            logger.info(f"Deactivated {len(old_searches)} old searches")

        except Exception as e:
            logger.error(f"Error in cleanup job: {e}")

def job_scrape_all():
    """APScheduler job: scrape all active searches"""
    _run_async(_scrape_all_active_searches())

def job_cleanup():
    """APScheduler job: cleanup old searches"""
    _run_async(_cleanup_old_searches())

def setup_scheduler(scheduler):
    """Register all APScheduler jobs"""

    # Scrape every 3 hours at fixed times covering madrugada and day
    scheduler.add_job(
        job_scrape_all,
        trigger="cron",
        hour="2,5,8,11,14,17,20,23",
        minute=0,
        id="scrape_flights",
        name="Scrape all active searches",
        replace_existing=True,
        misfire_grace_time=300,
    )

    # Cleanup daily at midnight
    scheduler.add_job(
        job_cleanup,
        trigger="cron",
        hour=0,
        minute=5,
        id="cleanup_searches",
        name="Deactivate old searches",
        replace_existing=True,
    )

    logger.info("Scheduler jobs registered: scrape (8x/day at 2,5,8,11,14,17,20,23h), cleanup (daily midnight)")
