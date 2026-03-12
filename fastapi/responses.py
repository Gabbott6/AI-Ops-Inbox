from __future__ import annotations

import json
import mimetypes
from pathlib import Path
from typing import Any


class Response:
    def __init__(
        self,
        content: bytes | str,
        status_code: int = 200,
        headers: dict[str, str] | None = None,
        media_type: str = "text/plain; charset=utf-8",
    ) -> None:
        self.body = content if isinstance(content, bytes) else content.encode("utf-8")
        self.status_code = status_code
        self.headers = {"Content-Type": media_type, **(headers or {})}


class JSONResponse(Response):
    def __init__(
        self,
        content: Any,
        status_code: int = 200,
        headers: dict[str, str] | None = None,
    ) -> None:
        body = json.dumps(content, separators=(",", ":"), ensure_ascii=False)
        super().__init__(body, status_code=status_code, headers=headers, media_type="application/json; charset=utf-8")


class HTMLResponse(Response):
    def __init__(self, content: bytes | str, status_code: int = 200, headers: dict[str, str] | None = None) -> None:
        super().__init__(content, status_code=status_code, headers=headers, media_type="text/html; charset=utf-8")


class PlainTextResponse(Response):
    def __init__(self, content: bytes | str, status_code: int = 200, headers: dict[str, str] | None = None) -> None:
        super().__init__(content, status_code=status_code, headers=headers, media_type="text/plain; charset=utf-8")


class FileResponse(Response):
    def __init__(self, path: Path, status_code: int = 200, headers: dict[str, str] | None = None) -> None:
        content_type, _ = mimetypes.guess_type(path.name)
        media_type = content_type or "application/octet-stream"
        body = path.read_bytes()
        super().__init__(body, status_code=status_code, headers=headers, media_type=media_type)

