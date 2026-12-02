"""Weather classification and activity/weather fit. Pure functions."""
from .types import GOOD, INFO, WARN, ActivityFacts, Reason, WeatherFacts

C = "weather"
SNOW_CODES = {71, 73, 75, 77, 85, 86}
LABELS = {
    "clear": "clear",
    "cloudy": "cloudy",
    "dry": "dry",
    "light_rain": "light rain",
    "rain": "rain",
    "snow": "snow",
    "unknown": "unknown",
}


def classify_hours(hours: list[dict]) -> dict:
    """Summarize hourly forecast rows into one planning condition.

    Each row may have: precipitation_probability (%), precipitation (mm), temperature_2m (C),
    wind_speed_10m (km/h), weather_code (WMO), cloud_cover (%).
    """
    if not hours:
        return {"condition": "unknown"}

    def values(key):
        return [h[key] for h in hours if h.get(key) is not None]

    probs, precip, temps = values("precipitation_probability"), values("precipitation"), values("temperature_2m")
    winds, codes, clouds = values("wind_speed_10m"), values("weather_code"), values("cloud_cover")
    prob_max = max(probs) if probs else None
    precip_sum = sum(precip) if precip else 0.0

    # Trace amounts with a low probability are not "rain" for planning purposes.
    likely = prob_max is None or prob_max >= 20
    wet = (precip_sum >= 2.0 and likely) or (prob_max is not None and prob_max >= 60)
    damp = (precip_sum >= 0.5 and likely) or (prob_max is not None and prob_max >= 35)
    if (wet or damp) and any(c in SNOW_CODES for c in codes):
        condition = "snow"
    elif wet:
        condition = "rain"
    elif damp:
        condition = "light_rain"
    elif clouds and sum(clouds) / len(clouds) >= 60:
        condition = "cloudy"
    elif codes and max(codes) <= 1:
        condition = "clear"
    else:
        condition = "dry"
    return {
        "condition": condition,
        "precip_prob_max": prob_max,
        "precip_sum": round(precip_sum, 1),
        "temp_min": min(temps) if temps else None,
        "temp_max": max(temps) if temps else None,
        "wind_max": max(winds) if winds else None,
    }


def effective_suitability(activity: ActivityFacts) -> str:
    if activity.weather_suitability:
        return activity.weather_suitability
    if activity.environments == frozenset({"indoor"}):
        return "any_weather"
    return "light_rain_ok"


def weather_fit(activity: ActivityFacts, weather: WeatherFacts) -> tuple[float, list[Reason]]:
    """Score 0-1 for how well the activity suits the planning weather, with reasons. Never blocks."""
    reasons: list[Reason] = []
    cond = weather.condition
    suit = effective_suitability(activity)
    where = f" at {weather.location_label}" if weather.location_label else ""
    src = {"override": "planning assumption", "forecast": "forecast", "none": "no data"}.get(weather.source, weather.source)

    if weather.source == "override" and weather.forecast_condition and weather.forecast_condition != cond:
        reasons.append(Reason("weather_override_differs", INFO,
                              f"Planning assumes {LABELS.get(cond, cond)}, but the forecast{where} says "
                              f"{LABELS.get(weather.forecast_condition, weather.forecast_condition)}.", C))

    if cond == "unknown":
        reasons.append(Reason("weather_unknown", INFO, "Weather for this time is unknown.", C))
        score = 0.5
    elif suit == "any_weather":
        score = 1.0
        if cond in ("rain", "snow", "light_rain"):
            reasons.append(Reason("weather_good_fit", GOOD, f"Works in any weather ({LABELS[cond]} {src}{where}).", C))
    elif cond in ("clear", "cloudy", "dry"):
        score = 1.0 if cond != "cloudy" or suit != "dry_only" else 0.9
        reasons.append(Reason("weather_good_fit", GOOD, f"Weather looks {LABELS[cond]} ({src}{where}).", C))
    elif cond == "light_rain":
        score = 0.8 if suit == "light_rain_ok" else 0.3
        if suit == "dry_only":
            reasons.append(Reason("weather_poor_fit", WARN, f"Needs dry weather; light rain {src}{where}.", C))
        else:
            reasons.append(Reason("weather_ok_fit", INFO, f"Light rain {src}{where}; this is OK in light rain.", C))
    else:  # rain or snow
        score = 0.3 if suit == "light_rain_ok" else 0.05
        reasons.append(Reason("weather_poor_fit", WARN, f"{LABELS[cond].capitalize()} {src}{where}; this is mostly outdoors.", C))

    if activity.min_temp_c is not None and weather.temp_min is not None and weather.temp_min < activity.min_temp_c:
        score -= 0.15
        reasons.append(Reason("too_cold", WARN, f"Forecast low {weather.temp_min:.0f}°C is below the {activity.min_temp_c:.0f}°C limit.", C))
    if activity.max_temp_c is not None and weather.temp_max is not None and weather.temp_max > activity.max_temp_c:
        score -= 0.15
        reasons.append(Reason("too_hot", WARN, f"Forecast high {weather.temp_max:.0f}°C is above the {activity.max_temp_c:.0f}°C limit.", C))
    if activity.max_wind_kph is not None and weather.wind_max is not None and weather.wind_max > activity.max_wind_kph:
        score -= 0.15
        reasons.append(Reason("too_windy", WARN, f"Wind up to {weather.wind_max:.0f} km/h exceeds the {activity.max_wind_kph:.0f} km/h limit.", C))
    return max(0.0, min(1.0, score)), reasons
