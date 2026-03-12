from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import uvicorn

from backend.main import app
from backend.repository import DB_PATH, InboxRepository


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8000, type=int)
    parser.add_argument("--seed-only", action="store_true")
    args = parser.parse_args()

    if args.seed_only:
        repository = InboxRepository(DB_PATH)
        repository.initialize()
        print(f"Database ready at {DB_PATH}")
        print(f"Seeded inbox items: {len(repository.list_items())}")
        return

    print(f"AI Ops Inbox running at http://{args.host}:{args.port}")
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
