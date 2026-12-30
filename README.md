<div align="center">

# Writeup Studio

**Organize competições CTF, preserve evidências e publique writeups técnicos auditáveis.**

[![CI](https://github.com/vinniboy021-blip/writeup-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/vinniboy021-blip/writeup-studio/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-green.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.12-blue)
![Node](https://img.shields.io/badge/node-22-339933)
![FastAPI](https://img.shields.io/badge/FastAPI-009688)
![Next.js](https://img.shields.io/badge/Next.js-15-black)

[Início rápido](#início-rápido) · [Funcionalidades](#funcionalidades) · [Documentação](docs/INDEX.md) · [Contribuir](CONTRIBUTING.md) · [Segurança](SECURITY.md)

</div>

---

Plataforma self-hosted: autenticação com sessões HttpOnly + CSRF, equipes com RBAC, versões imutáveis de documentos, evidências com SHA-256 e revisão independente antes de publicar. Código próprio sob licença MIT.

## Índice

[Stack](#stack) · [Início rápido](#início-rápido) · [Funcionalidades](#funcionalidades) · [Verificação](#verificação) · [Produção](#produção) · [Documentação](#documentação) · [Contribuir](#contribuir) · [Licença](#licença)

## Stack

| Camada | Tecnologia |
|---|---|
| Frontend | Next.js 15 + TypeScript |
| Backend | FastAPI + Python 3.12 |
| Banco | PostgreSQL 16 |
| Cache / filas | Redis 7 + RQ |
| Storage | MinIO / S3 compatível |
| Proxy | Nginx |
| Orquestração | Docker Compose |
| IA (opcional) | Ollama local ou provedor externo com consentimento |
| Análise (opcional) | Kali MCP bridge autenticado |

## Início rápido

```bash
python scripts/setup.py
docker compose up -d --build
```

Crie o primeiro administrador (o cadastro público vem desabilitado):

```bash
docker compose exec api python -m app.cli create-admin --email voce@example.org --name Administrador
```

Acesse `http://localhost:8080`. Em desenvolvimento a OpenAPI fica em `/docs` e `/redoc`.

## Funcionalidades

- Competições, desafios, equipes com RBAC (gestor, editor, revisor, visualizador)
- Editor Markdown com autosave, versões imutáveis, diff e restauração
- Evidências com MIME real via `libmagic`, SHA-256, anotações e timeline; paginação por cursor disponível (`sort=newest`)
- Revisão independente com snapshot por versão aprovada; webhooks de saída opcionais com assinatura HMAC-SHA256
- Exportação em Markdown, HTML, PDF e JSON
- Convites de usuário (administração) e de equipe, com pré-visualização antes de aceitar
- Gestão de sessões com revogação individual e em massa, timeout opcional por inatividade
- IA opcional com proveniência e revisão humana obrigatória
- Kali MCP autenticado para coleta tipada de artefatos
- Backup com dump PostgreSQL + objetos + manifesto SHA-256
- CI com PostgreSQL/Redis reais, Pyright, Ruff, `alembic check`, pip-audit, npm audit, backup/restore real e E2E Playwright

## Verificação

```bash
# Backend
cd apps/api
pip install -e '.[dev]'
python -m compileall app
alembic check
ruff check app --ignore E702
pyright app/
pip-audit -r requirements.lock --progress-spinner off
pytest --cov=app --cov-report=term-missing --cov-fail-under=80

# Frontend
cd apps/web
npm ci
npm audit --audit-level=high
npm run format:check && npm run typecheck && npm run lint && npm test -- --run && npm run build
```

## Produção

Siga [docs/INSTALLATION.md](docs/INSTALLATION.md), use `docker-compose.prod.yml`, TLS válido, serviços privados e secret manager. Variáveis adicionais: `SESSION_INACTIVITY_HOURS` (revogação por inatividade), `WEBHOOK_URL` e `WEBHOOK_SECRET` (webhooks de saída). O pipeline exige jobs **api**, **web**, **backup** e **e2e** verdes antes de merge.

## Documentação

Consulte [docs/INDEX.md](docs/INDEX.md) para o índice completo.

## Contribuir

Leia [CONTRIBUTING.md](CONTRIBUTING.md). Abra *issues* com os modelos do repositório e relate vulnerabilidades em privado conforme [SECURITY.md](SECURITY.md). Use Python 3.12 e Node 22 (`.python-version`, `.nvmrc`).

## Licença

MIT. Conteúdo e evidências enviados pertencem aos seus autores.
