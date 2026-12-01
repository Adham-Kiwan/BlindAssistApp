.PHONY: up down logs ps verify lint eval env site

PHASE ?= 0

# Create .env from the template on first run so `make up` just works.
env:
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example")

up: env
	docker compose up -d --build --wait

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

lint:
	npx eslint .

verify:
	./scripts/verify.sh $(PHASE)

# Phase 9 (D-080): regenerate docs/eval/results.md. ASK=1 re-asks the 40 questions (then grade them);
# MOCK=1 runs everything on the mock provider into a temporary folder (used by make verify PHASE=9).
eval:
	node scripts/eval/run.js $(if $(ASK),--ask) $(if $(MOCK),--mock)

# Phase 10 (D-093): rebuild the offline HTML explainers in docs/site/ from the Markdown docs.
site:
	node scripts/site/build.js
