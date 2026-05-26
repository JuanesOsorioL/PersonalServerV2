import logging
from typing import List, Tuple, Optional
from datetime import datetime

logger = logging.getLogger(__name__)

class PriceAnalyzer:
    # Weights for scoring algorithm
    WEIGHT_PRICE = 0.5
    WEIGHT_STOPS = 0.3
    WEIGHT_DURATION = 0.2
    RECOMMENDATION_THRESHOLD = 75.0

    @staticmethod
    def calculate_score(
        price: float,
        stops: int,
        duration_minutes: int,
        min_price: float,
        max_price: float,
        max_stops: int = 5,
        max_duration: int = 1440,  # 24 hours
    ) -> float:
        """
        Calculate flight score (0-100) based on price, stops, and duration.

        Normalized values:
        - price: lower is better
        - stops: fewer is better
        - duration: shorter is better
        """

        # Avoid division by zero
        if max_price == min_price:
            normalized_price = 100.0 if price == min_price else 0.0
        else:
            normalized_price = (
                (max_price - price) / (max_price - min_price) * 100
            )

        normalized_stops = ((max_stops - stops) / max_stops) * 100 if max_stops > 0 else 50.0
        normalized_duration = ((max_duration - duration_minutes) / max_duration) * 100 if max_duration > 0 else 50.0

        score = (
            PriceAnalyzer.WEIGHT_PRICE * normalized_price +
            PriceAnalyzer.WEIGHT_STOPS * normalized_stops +
            PriceAnalyzer.WEIGHT_DURATION * normalized_duration
        )

        return max(0.0, min(100.0, score))

    @staticmethod
    def score_flights(flights: List[dict]) -> List[dict]:
        """
        Score all flights and add score field.
        Returns flights sorted by score descending.
        """

        if not flights:
            return []

        # Find min/max values for normalization
        prices = [f["price"] for f in flights]
        min_price = min(prices)
        max_price = max(prices)
        max_stops = max([f["stops"] for f in flights])
        max_duration = max([f["duration_minutes"] for f in flights])

        # Calculate scores
        scored_flights = []
        for flight in flights:
            score = PriceAnalyzer.calculate_score(
                price=flight["price"],
                stops=flight["stops"],
                duration_minutes=flight["duration_minutes"],
                min_price=min_price,
                max_price=max_price,
                max_stops=max_stops,
                max_duration=max_duration,
            )

            flight["score"] = round(score, 2)
            flight["is_recommended"] = score >= PriceAnalyzer.RECOMMENDATION_THRESHOLD
            scored_flights.append(flight)

        # Sort by score descending
        scored_flights.sort(key=lambda x: x["score"], reverse=True)

        # Add rank positions for recommended flights
        rank = 1
        for flight in scored_flights:
            if flight["is_recommended"]:
                flight["rank_position"] = rank
                rank += 1

        return scored_flights

    @staticmethod
    def detect_price_changes(
        old_flights: List[dict],
        new_flights: List[dict],
        min_change_percent: float = 5.0,
    ) -> Tuple[List[dict], List[dict], List[dict]]:
        """
        Compare old and new flights to detect changes.
        Returns (new_flights, reduced_price_flights, increased_price_flights)
        """

        new_airlines = set(f["airline"] for f in new_flights)
        old_airlines_dict = {f["airline"]: f for f in old_flights}

        new = []
        reduced = []
        increased = []

        for new_flight in new_flights:
            airline = new_flight["airline"]

            if airline not in old_airlines_dict:
                new.append(new_flight)
            else:
                old_flight = old_airlines_dict[airline]
                old_price = old_flight["price"]
                new_price = new_flight["price"]

                change_percent = ((old_price - new_price) / old_price) * 100

                if abs(change_percent) >= min_change_percent:
                    if change_percent > 0:
                        reduced.append({
                            **new_flight,
                            "old_price": old_price,
                            "price_change": change_percent,
                        })
                    else:
                        increased.append({
                            **new_flight,
                            "old_price": old_price,
                            "price_change": change_percent,
                        })

        return new, reduced, increased

    @staticmethod
    def format_notification(
        flight: dict,
        change_type: str = "new",
    ) -> str:
        """Format flight info for WhatsApp notification"""

        airline = flight.get("airline", "Unknown")
        price = flight.get("price", 0)
        stops = flight.get("stops", 0)
        duration = flight.get("duration_minutes", 0)
        score = flight.get("score", 0)

        duration_str = f"{duration // 60}h {duration % 60}m"
        stops_str = "Directo" if stops == 0 else f"{stops} escala(s)"

        if change_type == "new":
            return f"✨ NUEVO: {airline} ${price:,.0f} ({stops_str}, {duration_str}) Score: {score:.1f}/100"
        elif change_type == "reduced":
            old_price = flight.get("old_price", price)
            change = flight.get("price_change", 0)
            return f"📉 BAJÓ: {airline} ${price:,.0f} (era ${old_price:,.0f}) ↓ {change:.1f}%"
        elif change_type == "increased":
            old_price = flight.get("old_price", price)
            change = abs(flight.get("price_change", 0))
            return f"📈 SUBIÓ: {airline} ${price:,.0f} (era ${old_price:,.0f}) ↑ {change:.1f}%"
        else:
            return f"{airline} ${price:,.0f} ({stops_str}, {duration_str})"

price_analyzer = PriceAnalyzer()
