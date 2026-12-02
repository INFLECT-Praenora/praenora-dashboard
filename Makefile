.PHONY: setup build package serve dev-server dev-web test test-py test-web lint lint-py lint-web fmt

setup:            ## install Python and frontend dependencies
	uv sync
	cd frontend && npm ci

build:            ## build the frontend into src/praenora_dashboard/static
	cd frontend && npm run build

package: build    ## build the wheel and the sdist, with the client, into dist/
	rm -rf dist
	uv build --out-dir dist

serve: build      ## build the frontend and serve the dashboard
	uv run praenora-dashboard serve

dev-server:       ## API server only (pair with dev-web)
	uv run praenora-dashboard serve --reload

dev-web:          ## Vite dev server with /api proxied to the API server
	cd frontend && npm run dev

test: test-py test-web

test-py:
	uv run pytest

test-web:
	cd frontend && npm test

lint: lint-py lint-web

lint-py:
	uv run ruff check src tests scripts
	uv run ruff format --check src tests scripts
	uv run pyright

lint-web:
	cd frontend && npm run lint && npm run typecheck

fmt:
	uv run ruff format src tests scripts
	uv run ruff check --fix src tests scripts
