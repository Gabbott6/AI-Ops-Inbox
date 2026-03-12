# AI Ops Inbox

AI Ops Inbox is a FastAPI + React + TypeScript demo for triaging inbound requests, scoring AI classifications, collecting human approval, and dispatching approved work into Jira, HubSpot, or Google Calendar stubs.

## Stack

- Backend: FastAPI, uvicorn, SQLAlchemy, SQLite
- Frontend: Vite, React, TypeScript
- Workflow: inbox queue, human review, audit trail, metrics, seeded end-to-end story

## Install

Backend:

```bash
python3 -m pip install -r requirements.txt
```

Frontend:

```bash
npm --prefix frontend install
```

## Run

Build the frontend and start the FastAPI app:

```bash
./scripts/start.sh
```

Then open `http://127.0.0.1:8000`.

## Seed

```bash
python3 backend/server.py --seed-only
```

## Test

```bash
python3 -m unittest discover -s tests
```

The test suite uses FastAPI's `TestClient` when the backend dependencies are installed and skips cleanly when they are not present in the current interpreter.
