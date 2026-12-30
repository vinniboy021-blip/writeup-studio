# Changelog

## Não lançado — 2026-12-31

### Correções
- 2FA: configuração exige a senha; ativar/desativar revoga as outras sessões; verificação serializada contra replay concorrente; a interface reflete o estado real ao voltar às Configurações
- Registro pela interface enviava `totp_code` vazio e recebia 422 (pego pelo E2E)

### Novas funcionalidades
- **Autenticação em duas etapas (TOTP)** com códigos de recuperação, anti-replay, segredos cifrados em repouso, UI de login/configuração e `cli disable-2fa` (migration 0008)
- **E2E dos fluxos principais** (writeup → evidência → vínculo → exportação Markdown; ativação e login com 2FA) e Prettier no frontend (`npm run format`, verificado no CI)
- **Manutenção automática**: `cli cleanup` e serviço `maintenance` (sessões, convites, exportações e evidências além da retenção, com remoção dos objetos)

## Não lançado — 2026-12-30

### Interface
- Registro aceita o código de convite (`invite_token`); Administração ganhou a aba **Convites** (gerar, listar, revogar; o código aparece uma única vez); Configurações tem **Encerrar todas as outras sessões**; Times pré-visualiza o convite antes de aceitar

### Apresentação
- README com cabeçalho, badges de CI/licença/versões e índice; modelos de issue e de PR; Dependabot semanal (npm, pip, Actions); descrição e tópicos do repositório

### Qualidade
- Testes novos: lockout, inatividade, revogação em massa, convites de usuário e de equipe, troca de senha, webhook (assinatura e falhas) e CLI; cobertura 84% → 86%
- CI verde de ponta a ponta (`api`, `web`, `license`, `backup`, `e2e`); `pg_dump` 16 no job de backup; E2E atualizado para a UI atual
- Node 22 / Python 3.12 fixados (`.nvmrc`, `.python-version`, `engines`)

## Não lançado — 2026-12-24

### Correções (revisão geral)
- Frontend: `vitest 5` (config e tipos), `npm audit` zerado (`next` 15.5.29, overrides de `postcss`/`katex`, `jsdom` 31); CSP do Nginx passou a permitir os scripts inline do Next (UI ficava em branco); rascunhos locais são apagados no logout; imagens de publicações públicas voltam a renderizar
- Paginação por cursor corrigida (comparava `created_at` com string e repetia a primeira página); `cursor` com `sort` diferente de `newest` retorna 422
- Registro: removido hash Argon2 extra que tornava o e-mail duplicado ~2x mais lento (oracle de timing)
- Upload com tag inválida retorna 422 (antes 500); `origin` limitado a 500 caracteres, igual à coluna
- Export HTML volta a embutir imagens (`bleach` removia `data:`); nome/origem de evidência sanitizados no Markdown
- Bridge Kali: `artifact_json_summary` aceita JSON com mais de 50 objetos
- Webhook `review.decided` só é enviado após o commit; `WEBHOOK_URL` validada e `WEBHOOK_SECRET` obrigatório em produção
- `setup.py` gera `REGISTRATION_ENABLED=false`; `make backup` corrigido; uvicorn confia em `X-Forwarded-For` do Nginx (rate limit por IP real)
- `scripts/rotate_secret_key.py` movido para `scripts/` (entra na imagem) e simplificado; retenção de backup lê só o manifesto; Pyright e Ruff (`F401`) sem erros no CI

## Não lançado — 2026-12-14

### Novas funcionalidades
- `GET /teams/invites/preview` — pré-visualiza convite de equipe antes de aceitar; valida token, expiração e e-mail do usuário autenticado; retorna `{team_id, team_name, role, expires_at, email}`; 410 se inválido/expirado, 403 se e-mail divergente
- `DELETE /auth/sessions` — revoga todas as sessões do usuário atual exceto a sessão em uso; retorna `{ok: true, kept_session_id}`; registra auditoria `session.revoked_all`
- Paginação por cursor em `GET /evidences`: aceita `?cursor=<opaque>` com `sort=newest`; retorna `{items, next_cursor}` nesse modo
- Webhooks de saída em decisões de revisão: POST assíncrono (daemon thread) com evento `review.decided` quando `WEBHOOK_URL` configurado; assinatura HMAC-SHA256 no header `X-CTF-Signature` quando `WEBHOOK_SECRET` configurado

### Infraestrutura
- `scripts/rotate_secret_key.py` — rotação de `SECRET_KEY`: revoga todas as sessões ativas e expira convites pendentes; uso: `DATABASE_URL=<url> python scripts/rotate_secret_key.py`
- `GET /ready` agora verifica `o head real das migrations (derivado de `alembic/`, sem número fixo)`; retorna 503 com mensagem clara se a migração estiver desatualizada

## Não lançado — 2026-11-22

### Qualidade de código
- `ci.yml`: gate Pyright expandido de 4 módulos críticos para **toda a `app/`** — zero erros obrigatório em CI
- `modules/studio/jobs.py`: guards `is None` após `db.get()` em `execute_export` e `execute_ai`; blocos `except` com variável renomeada para evitar shadowing do `row` original
- `modules/studio/routes.py`: checks explícitos de `None` para `Challenge`, `WriteupTemplate` e `Evidence` após `db.get()`; tipo `actor: User | None` em `get_publication` com guard antes de `authorize()`; `type: ignore[union-attr]` nos `rowcount` SQLAlchemy
- `modules/integrations/kali_bridge.py`: `summary` tipado como `dict[str, object]`; `params.get("name", "")` com default; `type: ignore[attr-defined]` para `anyio.to_thread`
- `modules/evidence/service.py`: `type: ignore[arg-type]` em `SpooledTemporaryFile` passado para `validate_file` e `put_object`; `type: ignore[union-attr]` nos `rowcount` × 2
- `modules/evidence/routes.py`: `type: ignore[union-attr]` no `rowcount`
- `modules/evidence/rendering.py`: `shape.x2 or 0.0` e `shape.y2 or 0.0` para coordenadas de seta; `shape.text or ""` para texto
- `modules/workspace/services.py`: `getattr()` em vez de acesso direto a `model.description` e `model.notes` dentro de `hasattr()`
- `cli.py`: variável `active_user: User` com `assert user is not None` explícitos; elimina ambiguidade de `user: User | None`
- `config.py`: anotação `-> Self` no `model_validator`; `type: ignore[call-arg]` no singleton `Settings()`

### Segurança
- `config.py`: `METRICS_TOKEN` obrigatório (≥ 16 chars) em produção quando `METRICS_ENABLED=true`
- `ci.yml`: `pip-audit` contra `requirements.lock` e `npm audit --audit-level=high` como steps bloqueantes
- `ci.yml`: job E2E com Playwright Chromium + stack completo (PostgreSQL + Redis + API + Next.js)
- `ci.yml`: verificação de divergência do `docs/api/openapi.json` em cada build de API
- `ci.yml`: restore completo de backup habilitado em CI via `TEST_BACKUP_PG_ADMIN_URL`
- `requirements.lock`: `dnspython 2.9.0 → 2.9.2` (CVE-2026-128089); `opentelemetry-api 1.45.1 → 1.45.2` (CVE-2026-126360)

### Testes
- `apps/web/e2e/auth.spec.ts`: smoke tests E2E de registro, login, logout e senha incorreta

### Documentação
- `OPERATIONS.md`: procedimento de rotação de credenciais e comportamento do cache S3; rate limit por IP atrás de Nginx
- `README.md`, `CONTRIBUTING.md`, `SECURITY.md`: revisão e expansão
- `docs/DEVELOPMENT.md`, `docs/TESTING.md`, `docs/CONFIGURATION.md`: revisão e expansão

## 0.1.0

Fundação FastAPI/Next.js, autenticação Argon2id, workspace com equipes e RBAC, writeups versionados com diff/restore, evidências com hash SHA-256 e MIME real, anotações e timeline, comentários e revisões independentes, exportações (Markdown, HTML, PDF, JSON), Kali MCP configurável, Docker Compose com Nginx, CI com PostgreSQL/Redis reais, backup com manifesto de integridade e documentação completa.
