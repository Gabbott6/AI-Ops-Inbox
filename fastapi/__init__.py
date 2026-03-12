from __future__ import annotations

import inspect
import json
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

from .responses import HTMLResponse, JSONResponse, PlainTextResponse, Response


class HTTPException(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class Request:
    def __init__(self, method: str, url: str, headers: dict[str, str], body: bytes) -> None:
        parsed = urlparse(url)
        self.method = method
        self.url = url
        self.path = parsed.path
        self.query_params = {key: values[-1] for key, values in parse_qs(parsed.query).items()}
        self.headers = {key.lower(): value for key, value in headers.items()}
        self.body = body
        self._json_cache: Any = None
        self._json_loaded = False

    def json(self) -> Any:
        if not self._json_loaded:
            text = self.body.decode("utf-8") if self.body else ""
            self._json_cache = json.loads(text or "{}")
            self._json_loaded = True
        return self._json_cache


@dataclass
class _Route:
    method: str
    path: str
    handler: Callable[..., Any]

    def match(self, candidate: str) -> dict[str, str] | None:
        route_parts = [part for part in self.path.strip("/").split("/") if part]
        candidate_parts = [part for part in candidate.strip("/").split("/") if part]
        if route_parts != [] and candidate_parts == [] and self.path != "/":
            return None
        if len(route_parts) != len(candidate_parts):
            return None

        params: dict[str, str] = {}
        for expected, actual in zip(route_parts, candidate_parts):
            if expected.startswith("{") and expected.endswith("}"):
                params[expected[1:-1]] = actual
                continue
            if expected != actual:
                return None
        if self.path == "/" and candidate == "/":
            return {}
        return params


@dataclass
class _Mount:
    path: str
    app: Any


class FastAPI:
    def __init__(self, title: str = "") -> None:
        self.title = title
        self._routes: list[_Route] = []
        self._mounts: list[_Mount] = []

    def get(self, path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        return self.route(path, "GET")

    def post(self, path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        return self.route(path, "POST")

    def patch(self, path: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        return self.route(path, "PATCH")

    def route(self, path: str, method: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        def decorator(handler: Callable[..., Any]) -> Callable[..., Any]:
            self._routes.append(_Route(method=method.upper(), path=path, handler=handler))
            return handler

        return decorator

    def mount(self, path: str, app: Any, name: str | None = None) -> None:
        del name
        normalized = path if path.startswith("/") else f"/{path}"
        self._mounts.append(_Mount(path=normalized.rstrip("/") or "/", app=app))
        self._mounts.sort(key=lambda item: len(item.path), reverse=True)

    def dispatch(self, method: str, url: str, headers: dict[str, str], body: bytes) -> Response:
        request = Request(method=method.upper(), url=url, headers=headers, body=body)
        try:
            return self._dispatch_request(request)
        except HTTPException as error:
            payload = {"error": error.detail, "status_code": error.status_code}
            return JSONResponse(payload, status_code=error.status_code)
        except json.JSONDecodeError:
            return JSONResponse({"error": "Invalid JSON body", "status_code": HTTPStatus.BAD_REQUEST.value}, status_code=HTTPStatus.BAD_REQUEST.value)
        except Exception as error:
            return JSONResponse(
                {"error": "Internal server error", "detail": str(error), "status_code": HTTPStatus.INTERNAL_SERVER_ERROR.value},
                status_code=HTTPStatus.INTERNAL_SERVER_ERROR.value,
            )

    def _dispatch_request(self, request: Request) -> Response:
        for route in self._routes:
            if route.method != request.method:
                continue
            path_params = route.match(request.path)
            if path_params is None:
                continue
            result = self._invoke(route.handler, request, path_params)
            return self._normalize_response(result)

        for mount in self._mounts:
            if mount.path == "/":
                subpath = request.path
            elif request.path == mount.path or request.path.startswith(f"{mount.path}/"):
                subpath = request.path[len(mount.path) :] or "/"
            else:
                continue
            response = mount.app.lookup(subpath)
            if response is not None:
                return response

        raise HTTPException(HTTPStatus.NOT_FOUND.value, "Not found")

    def _invoke(self, handler: Callable[..., Any], request: Request, path_params: dict[str, str]) -> Any:
        kwargs: dict[str, Any] = {}
        signature = inspect.signature(handler)
        for name, parameter in signature.parameters.items():
            if name == "request" or parameter.annotation is Request:
                kwargs[name] = request
                continue
            if name in path_params:
                kwargs[name] = self._coerce(path_params[name], parameter.annotation)
                continue
            if name in request.query_params:
                kwargs[name] = self._coerce(request.query_params[name], parameter.annotation)
                continue
            if parameter.default is inspect.Signature.empty:
                raise HTTPException(HTTPStatus.BAD_REQUEST.value, f"Missing required parameter: {name}")
        return handler(**kwargs)

    def _coerce(self, raw_value: str, annotation: Any) -> Any:
        if annotation is inspect.Signature.empty or annotation is str:
            return raw_value
        if annotation is int:
            return int(raw_value)
        if annotation is float:
            return float(raw_value)
        if annotation is bool:
            return raw_value.lower() in {"1", "true", "yes", "on"}
        return raw_value

    def _normalize_response(self, result: Any) -> Response:
        if isinstance(result, Response):
            return result
        if isinstance(result, tuple) and len(result) == 2 and isinstance(result[1], int):
            return JSONResponse(result[0], status_code=result[1])
        if isinstance(result, (dict, list)):
            return JSONResponse(result)
        if isinstance(result, str):
            if result.lstrip().startswith("<!doctype html") or result.lstrip().startswith("<html"):
                return HTMLResponse(result)
            return PlainTextResponse(result)
        return JSONResponse({"result": result})

