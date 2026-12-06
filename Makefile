.PHONY: setup dev seed test lint

setup:
	cd backend && (test -d .venv || python3 -m venv .venv) && .venv/bin/pip install -r requirements.txt -r requirements-dev.txt && .venv/bin/alembic upgrade head
	cd frontend && (test -e node_modules || npm install)

seed:
	cd backend && .venv/bin/python -m app.seed

dev:
	@echo "Starting FastAPI (:8000) and Next.js (:3000)..."
	@bash -c 'trap "kill 0" EXIT; (cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000) & (cd frontend && npm run dev) & wait'

test:
	cd backend && .venv/bin/pytest -q
	cd frontend && npm test

lint:
	cd backend && .venv/bin/ruff check .
	cd frontend && npm run lint && npm run typecheck
