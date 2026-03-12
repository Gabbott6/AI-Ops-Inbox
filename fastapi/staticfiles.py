from __future__ import annotations

from pathlib import Path

from .responses import FileResponse


class StaticFiles:
    def __init__(self, directory: str | Path, html: bool = False) -> None:
        self.directory = Path(directory).resolve()
        self.html = html

    def lookup(self, path: str) -> FileResponse | None:
        target = self._resolve(path)
        if target is not None and target.is_file():
            return FileResponse(target)

        if self.html and not Path(path).suffix:
            index_file = self.directory / "index.html"
            if index_file.is_file():
                return FileResponse(index_file)
        return None

    def _resolve(self, path: str) -> Path | None:
        relative = path.lstrip("/")
        target = (self.directory / relative).resolve() if relative else (self.directory / "index.html").resolve()
        if target == self.directory or self.directory in target.parents:
            return target
        return None
