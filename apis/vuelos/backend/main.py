from fastapi import FastAPI, Security, HTTPException, Depends
from fastapi.security.api_key import APIKeyHeader
from contextlib import asynccontextmanager
import os

INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "")
api_key_header  = APIKeyHeader(name="X-API-Key", auto_error=False)

async def verify_api_key(key: str = Security(api_key_header)):
    if not INTERNAL_API_KEY or key != INTERNAL_API_KEY:
        raise HTTPException(status_code=401, detail="API Key inválida o ausente")
from apscheduler.schedulers.background import BackgroundScheduler
from pytz import timezone as pytz_timezone
import logging

from utils.database import init_db, close_db
from models import FlightSearch, FlightResult, PriceHistory, FlightRecommendation, UserFlightAlert
from schedulers.flight_scheduler import setup_scheduler
from endpoints.search_webservice import router as search_router
from endpoints.results_webservice import router as results_router
from endpoints.alerts_webservice import router as alerts_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

scheduler = BackgroundScheduler(timezone=pytz_timezone("America/Bogota"))

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    logger.info("Initializing database...")
    try:
        await init_db()
        logger.info("Database initialized successfully")
    except Exception as e:
        logger.error(f"Failed to initialize database: {e}")

    logger.info("Registering scheduler jobs...")
    setup_scheduler(scheduler)

    logger.info("Starting APScheduler...")
    if not scheduler.running:
        scheduler.start()
    logger.info("APScheduler started")

    yield

    # Shutdown
    logger.info("Shutting down APScheduler...")
    if scheduler.running:
        scheduler.shutdown()
    logger.info("APScheduler stopped")

    logger.info("Closing database connection...")
    await close_db()
    logger.info("Database connection closed")

app = FastAPI(
    title="Flights API",
    description="Flight search and price monitoring API",
    version="1.0.0",
    lifespan=lifespan
)

app.include_router(search_router, dependencies=[Depends(verify_api_key)])
app.include_router(results_router, dependencies=[Depends(verify_api_key)])
app.include_router(alerts_router, dependencies=[Depends(verify_api_key)])

@app.get("/health")
async def health_check():
    jobs = [{"id": j.id, "name": j.name, "next_run": str(j.next_run_time)} for j in scheduler.get_jobs()]
    return {
        "status": "healthy",
        "service": "flights-backend",
        "scheduler_running": scheduler.running,
        "jobs": jobs,
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8003)
