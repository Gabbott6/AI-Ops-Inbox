from __future__ import annotations

from http import HTTPStatus
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .repository import DB_PATH, InboxRepository


ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = ROOT / "frontend" / "dist"


def create_app(db_path: Path = DB_PATH) -> FastAPI:
    repository = InboxRepository(db_path=db_path)
    repository.initialize()
    app = FastAPI(title="AI Ops Inbox")

    @app.get("/api/health")
    def health() -> dict[str, object]:
        return {"status": "ok", "service": "ai-ops-inbox", "database": str(db_path)}

    @app.get("/api/dashboard")
    def dashboard(request: Request) -> dict[str, object]:
        status = request.query_params.get("status")
        search = request.query_params.get("search")
        return repository.dashboard(status=status, search=search)

    @app.get("/api/inbox")
    def list_inbox(request: Request) -> dict[str, object]:
        status = request.query_params.get("status")
        search = request.query_params.get("search")
        return {"items": repository.list_items(status=status, search=search)}

    @app.get("/api/inbox/{item_id}")
    def item_detail(item_id: int) -> dict[str, object]:
        item = repository.get_item(item_id)
        if item is None:
            raise HTTPException(HTTPStatus.NOT_FOUND.value, "Inbox item not found")
        return {"item": item}

    @app.post("/api/inbox")
    def create_inbox_item(request: Request) -> JSONResponse:
        payload = request.json()
        if not isinstance(payload, dict):
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, "JSON body must be an object")
        try:
            item = repository.create_item(payload)
        except ValueError as error:
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, str(error)) from error
        return JSONResponse({"item": item}, status_code=HTTPStatus.CREATED.value)

    @app.post("/api/inbox/{item_id}/review")
    def review_inbox_item(item_id: int, request: Request) -> dict[str, object]:
        payload = request.json()
        if not isinstance(payload, dict):
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, "JSON body must be an object")
        try:
            item = repository.review_item(item_id, payload)
        except ValueError as error:
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, str(error)) from error
        except LookupError as error:
            raise HTTPException(HTTPStatus.NOT_FOUND.value, str(error)) from error
        return {"item": item}

    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True))
    return app


app = create_app()
