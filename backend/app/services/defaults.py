"""Generic defaults for any new trip (no destination-specific content)."""
from datetime import time

DEFAULT_TAGS = [
    ("environment", "indoor", "Indoor", "sky"),
    ("environment", "outdoor", "Outdoor", "emerald"),
    ("environment", "mixed", "Indoor/outdoor", "teal"),
    ("distance", "local", "Local", "slate"),
    ("distance", "nearby", "Nearby", "amber"),
    ("distance", "daytrip", "Day trip", "orange"),
    ("weather_suitability", "dry_only", "Dry weather only", "yellow"),
    ("weather_suitability", "light_rain_ok", "Light rain OK", "cyan"),
    ("weather_suitability", "any_weather", "Any weather", "blue"),
    ("category", "history", "History", "stone"),
    ("category", "art", "Art", "fuchsia"),
    ("category", "nature", "Nature", "green"),
    ("category", "shopping", "Shopping", "pink"),
    ("category", "food", "Food", "red"),
    ("category", "entertainment", "Entertainment", "violet"),
    ("category", "social", "Social", "rose"),
    ("category", "neighborhood", "Neighborhood", "indigo"),
    ("category", "sightseeing", "Sightseeing", "lime"),
    ("category", "errand", "Errand", "zinc"),
]

STRUCTURED_DIMENSIONS = ("environment", "distance", "weather_suitability", "category")

DEFAULT_SLOTS = [
    ("Morning", "morning", time(9, 0), time(12, 0)),
    ("Afternoon", "afternoon", time(13, 0), time(17, 30)),
    ("Evening", "evening", time(18, 30), time(21, 30)),
]

ACTIVITY_TYPES = ["sightseeing", "walk", "museum", "shopping", "food", "day_trip", "errand", "gathering",
                  "transport", "entertainment", "other"]


def duration_class(dmin: int | None, dmax: int | None) -> str | None:
    if dmin is None and dmax is None:
        return None
    avg = ((dmin or dmax) + (dmax or dmin)) / 2
    if avg <= 150:
        return "quick"
    if avg <= 330:
        return "half_day"
    return "full_day"
