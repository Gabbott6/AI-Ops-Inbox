# AI Ops Inbox

AI Ops Inbox is a demo-ready operations console for triaging inbound requests, surfacing AI classification with confidence scores, collecting human approval, and dispatching the approved work into business-system stubs.

## What is in this repo

- FastAPI-shaped backend routes and app structure
- React-shaped TypeScript frontend source with a local browser build step
- SQLite demo persistence using a Postgres-style relational schema
- Inbox view, review screen, metrics page, audit trail, polished seed data, and one end-to-end workflow
- Stubbed Jira, HubSpot, and Google Calendar integrations

## Offline sandbox note

This environment does not allow installing FastAPI, uvicorn, React, or a TypeScript toolchain from the network. To keep the requested architecture runnable, the repo includes narrow local compatibility layers that expose the same app shape and developer workflow without external downloads.

## Run

```bash
./scripts/start.sh
```

Then open `http://127.0.0.1:8000`.

## Test

```bash
npm test
```
