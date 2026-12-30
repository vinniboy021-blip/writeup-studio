# Operação

## Saúde

/api/v1/health confirma processo. /api/v1/ready valida banco, Redis e storage; também verifica se a versão Alembic é `0006` — retorna 503 com mensagem `"Migration desatualizada: esperado 0006, atual <X>"` se divergir. /api/v1/metrics é somente interno e autenticado; produção bloqueia docs, métricas e readiness no Nginx público.

## Backup e restore

    python scripts/backup.py backup --output backups
    python scripts/backup.py verify --input backups/backup-...
    python scripts/backup.py restore --input backups/backup-... --database-url ... --confirm-replace NOME

Backups incluem dump PostgreSQL, objetos e manifesto SHA-256. Restaure em banco descartável, verifique hashes e registre duração. RPO/RTO são metas, não garantias sem medição.

## Produção

Use TLS válido, PostgreSQL/Redis/MinIO privados, secrets fora do Git, rotação após exposição e retenção documentada. Não exponha serviços internos diretamente. Preserve request ID e hash de evidências em incidentes; não altere originais.

## Rotação de credenciais

As configurações (`SECRET_KEY`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `KALI_MCP_TOKEN`) são lidas do ambiente na inicialização e mantidas em memória durante o ciclo de vida do processo.

**Após rotacionar qualquer credencial, reinicie todos os contêineres API** para que os novos valores sejam carregados. Um rolling restart é suficiente; o Redis preserva sessões entre restarts.

Procedimento de rotação de `SECRET_KEY`:
1. Gere novo valor: `python -c "import secrets; print(secrets.token_urlsafe(48))"`
2. Atualize a secret no seu gerenciador de segredos
3. Execute o script de rotação: `DATABASE_URL=<url> OLD_SECRET_KEY=<antiga> NEW_SECRET_KEY=<nova> python scripts/rotate_secret_key.py` (PostgreSQL; as duas chaves são obrigatórias quando há usuários com 2FA — os segredos TOTP são re-cifrados e os códigos de recuperação invalidados) — o script revoga todas as sessões ativas e expira convites pendentes (tokens são HMAC; não é possível re-derivá-los com a nova chave)
4. Reinicie os contêineres API para que o novo valor seja carregado

## Manutenção automática

O serviço `maintenance` do Compose executa `python -m app.cli cleanup` a cada 24 h: remove sessões revogadas/expiradas há mais de 7 dias, convites vencidos há mais de 30 dias, exportações antigas e evidências excluídas além de `RETENTION_DAYS` (ou da política salva em Administração), apagando também os objetos no storage. Evidências ainda vinculadas a writeups nunca são expurgadas. Pode ser executado manualmente com o mesmo comando.

## Rate limit por IP

O rate limit de autenticação (`login_rate_limit * 10` por janela) usa `request.client.host`. No Compose o uvicorn roda com `--proxy-headers --forwarded-allow-ips "*"` (a porta da API não é publicada, só o Nginx a alcança) e o Nginx define `X-Forwarded-For $remote_addr`, então o IP considerado é o do cliente real. Se expuser a API diretamente sem proxy confiável, remova `--forwarded-allow-ips "*"`, senão o cabeçalho pode ser forjado. O limite por **conta de e-mail** (`login_rate_limit`) é o controle primário em qualquer topologia.

## Content-Security-Policy

O Nginx envia CSP com `script-src 'self' 'unsafe-inline'`: o Next.js (App Router) injeta scripts inline de hidratação e um CSP sem isso deixa a interface em branco. Para remover `'unsafe-inline'` é preciso CSP com nonce via middleware do Next (páginas dinâmicas).
