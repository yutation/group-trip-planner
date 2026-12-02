"""Health check and geocoding."""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import __version__
from ..deps import current_user, get_read_db, get_write_db
from ..models import User

router = APIRouter(prefix="/api", tags=["misc"])


@router.get("/health")
def health(request: Request, db: Session = Depends(get_read_db)):
    db.execute(text("SELECT 1"))
    s = request.app.state.settings
    return {"status": "ok", "version": __version__, "database": "ok",
            "weather_provider": s.weather_provider, "geocoder": s.geocoder,
            "websocket_clients": sum(request.app.state.hub.connections(t) for t in list(request.app.state.hub._trips))}


@router.get("/geocode")
def geocode(request: Request, q: str = Query(..., min_length=2, max_length=200),
            _user: User = Depends(current_user), db: Session = Depends(get_write_db)):
    return {"results": request.app.state.geocoder.search(db, q)}
