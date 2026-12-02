"""Consistent error objects: {"error": {"code", "message", "details"}}."""
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details=None, headers: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.details, self.headers = status, code, message, details, headers


class ReplayResponse(Exception):
    """Raised when a mutation ID was already processed; carries the stored response."""

    def __init__(self, status: int, body):
        self.status, self.body = status, body


def error_body(code: str, message: str, details=None) -> dict:
    return {"error": {"code": code, "message": message, "details": details}}


def not_found(what: str = "Not found") -> ApiError:
    return ApiError(404, "not_found", what)


def forbidden(message: str = "You don't have permission to do that.") -> ApiError:
    return ApiError(403, "forbidden", message)


def stale(entity_type: str, current, message: str | None = None) -> ApiError:
    return ApiError(
        409,
        "stale_revision",
        message or f"This {entity_type.replace('_', ' ')} was changed by someone else. Review the latest version.",
        {"entity_type": entity_type, "current": current},
    )


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_req: Request, exc: ApiError):
        return JSONResponse(jsonable_encoder(error_body(exc.code, exc.message, exc.details)), exc.status, headers=exc.headers)

    @app.exception_handler(ReplayResponse)
    async def _replay(_req: Request, exc: ReplayResponse):
        return JSONResponse(exc.body, exc.status, headers={"X-Mutation-Replayed": "true"})

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_req: Request, exc: StarletteHTTPException):
        code = {401: "unauthenticated", 403: "forbidden", 404: "not_found", 405: "method_not_allowed"}.get(exc.status_code, "http_error")
        return JSONResponse(error_body(code, str(exc.detail)), exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def _validation(_req: Request, exc: RequestValidationError):
        errors = [
            {"field": ".".join(str(p) for p in e.get("loc", ()) if p != "body"), "message": e.get("msg", "")}
            for e in exc.errors()
        ]
        first = errors[0] if errors else {"field": "", "message": "Invalid input"}
        msg = f"{first['field']}: {first['message']}" if first["field"] else first["message"]
        return JSONResponse(jsonable_encoder(error_body("validation_error", msg, errors)), 422)
