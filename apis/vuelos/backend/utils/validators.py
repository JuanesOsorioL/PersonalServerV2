import re
from datetime import datetime, date
import logging

logger = logging.getLogger(__name__)

# Common IATA codes for Latin America
VALID_IATA_CODES = {
    "BOG", "MDE", "CTG", "BGA", "VUP",  # Colombia
    "MEX", "CUN", "PTY", "MTY",  # Mexico
    "BUE", "AEP", "MDQ", "COR",  # Argentina
    "EZE", "AEP",  # Buenos Aires
    "CCS", "BCC",  # Venezuela
    "SJO",  # Costa Rica
    "GUA",  # Guatemala
    "TPA", "MIA", "ATL", "DFW", "LAX", "ORD", "DEN",  # USA
    "LIM", "CUZ", "JUL",  # Peru
    "AMS", "MAD", "CDG", "LHR", "FCO", "MUC",  # Europe
    "RIO", "GIG", "GUE", "SDU", "CNF",  # Brazil
}

def validate_iata_code(code: str) -> bool:
    """Validate IATA airport code (3 uppercase letters)"""
    if not isinstance(code, str):
        return False
    code = code.upper().strip()

    # Check format: 3 letters
    if not re.match(r"^[A-Z]{3}$", code):
        return False

    return True

def validate_date(date_str: str, must_be_future: bool = True) -> bool:
    """Validate date string in YYYY-MM-DD format"""
    try:
        parsed_date = datetime.strptime(date_str, "%Y-%m-%d").date()

        if must_be_future:
            if parsed_date <= date.today():
                logger.warning(f"Date {date_str} is not in the future")
                return False

        # Check reasonable date range (not more than 2 years in advance)
        max_date = date.today().replace(year=date.today().year + 2)
        if parsed_date > max_date:
            logger.warning(f"Date {date_str} is too far in the future")
            return False

        return True
    except ValueError:
        logger.warning(f"Invalid date format: {date_str}")
        return False

def validate_flight_search(origin: str, destination: str, departure_date: str, return_date: str) -> tuple[bool, str]:
    """Validate complete flight search request"""

    if not validate_iata_code(origin):
        return False, f"Invalid origin airport code: {origin}"

    if not validate_iata_code(destination):
        return False, f"Invalid destination airport code: {destination}"

    if origin.upper() == destination.upper():
        return False, "Origin and destination cannot be the same"

    if not validate_date(departure_date, must_be_future=True):
        return False, f"Invalid departure date: {departure_date}"

    if not validate_date(return_date, must_be_future=True):
        return False, f"Invalid return date: {return_date}"

    try:
        dep_date = datetime.strptime(departure_date, "%Y-%m-%d").date()
        ret_date = datetime.strptime(return_date, "%Y-%m-%d").date()

        if ret_date <= dep_date:
            return False, "Return date must be after departure date"

        # Check maximum trip duration (180 days)
        if (ret_date - dep_date).days > 180:
            return False, "Trip duration cannot exceed 180 days"

    except ValueError:
        return False, "Invalid date format"

    return True, ""
