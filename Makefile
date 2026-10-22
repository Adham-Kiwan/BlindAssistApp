.PHONY: up down logs ps verify lint eval env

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

eval:
	@echo "Evaluation scripts are added in Phase 9."
