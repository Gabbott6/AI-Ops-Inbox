# AI Ops Inbox

AI Ops Inbox is a demo-ready internal workflow app for triaging inbound requests, surfacing AI-generated structure, collecting human approval, and writing approved actions into business systems.

## Stack in this workspace

The requested FastAPI/React/TypeScript/PostgreSQL stack is not installable in this offline sandbox. This repo ships a fully runnable fallback:

- Python standard library backend
- Browser-native single-page frontend
- SQLite persistence with a Postgres-shaped schema design

The product workflow, data model, approval guardrails, and UI are built to match the requested MVP and can be migrated to FastAPI/Postgres later without changing the user-facing flow.

## Run

```bash
./scripts/start.sh
```

Then open `http://127.0.0.1:8000`.
