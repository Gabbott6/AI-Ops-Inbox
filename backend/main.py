from __future__ import annotations

from http import HTTPStatus
from pathlib import Path
from typing import Any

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

    async def parse_object_body(request: Request) -> dict[str, Any]:
        try:
            payload = await request.json()
        except Exception as error:  # pragma: no cover - framework parsing
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, "Request body must be valid JSON") from error
        if not isinstance(payload, dict):
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, "JSON body must be an object")
        return payload

    @app.get("/api/health")
    def health() -> dict[str, object]:
        return {"status": "ok", "service": "ai-ops-inbox", "database": str(db_path)}

    @app.get("/api/dashboard")
    def dashboard(request: Request) -> dict[str, object]:
        status = request.query_params.get("status")
        search = request.query_params.get("search")
        return repository.dashboard(status=status, search=search)

    @app.get("/api/metrics")
    def metrics() -> dict[str, object]:
        return repository.metrics()

    @app.get("/api/integrations")
    def integrations() -> dict[str, object]:
        return repository.integration_catalog()

    @app.get("/api/review-queue")
    def review_queue() -> dict[str, object]:
        return repository.review_queue()

    @app.get("/api/workflow")
    def workflow() -> dict[str, object]:
        return repository.workflow_overview()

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

    @app.get("/api/inbox/{item_id}/audit")
    def item_audit(item_id: int) -> dict[str, object]:
        item = repository.get_item(item_id)
        if item is None:
            raise HTTPException(HTTPStatus.NOT_FOUND.value, "Inbox item not found")
        return {"events": repository.list_audit_events(item_id)}

    @app.get("/api/inbox/{item_id}/integrations")
    def item_integrations(item_id: int) -> dict[str, object]:
        item = repository.get_item(item_id)
        if item is None:
            raise HTTPException(HTTPStatus.NOT_FOUND.value, "Inbox item not found")
        return {"runs": repository.list_integration_runs(item_id)}

    @app.post("/api/inbox")
    async def create_inbox_item(request: Request) -> JSONResponse:
        payload = await parse_object_body(request)
        try:
            item = repository.create_item(payload)
        except ValueError as error:
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, str(error)) from error
        return JSONResponse({"item": item}, status_code=HTTPStatus.CREATED.value)

    @app.post("/api/inbox/{item_id}/review")
    async def review_inbox_item(item_id: int, request: Request) -> dict[str, object]:
        payload = await parse_object_body(request)
        try:
            item = repository.review_item(item_id, payload)
        except ValueError as error:
            raise HTTPException(HTTPStatus.BAD_REQUEST.value, str(error)) from error
        except LookupError as error:
            raise HTTPException(HTTPStatus.NOT_FOUND.value, str(error)) from error
        return {"item": item}

    if FRONTEND_DIST.exists():
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")

    return app


app = create_app()
