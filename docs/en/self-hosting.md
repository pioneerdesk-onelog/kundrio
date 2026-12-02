# Self-hosting Kundrio – in 10 minutes

[Deutsch](../de/selbst-betreiben.md)

Kundrio runs on your own server with Docker. One command starts everything: HTTPS (Caddy with a Let's Encrypt certificate), database (PostgreSQL with pgvector), the app, the background worker and a test mailbox. Images are signed and built for amd64 and arm64.

Note: the user interface is currently German only.

Prefer not to run it yourself? The hosted version is available at [kundrio.de](https://kundrio.de).

## Requirements

- A Linux server (e.g. Debian 12 or Ubuntu 24.04), **2 vCPU, 4 GB RAM, 20 GB disk**. With local AI (Ollama) rather **8 vCPU, 16 GB RAM**.
- A domain or subdomain whose **A record** (and AAAA if used) points to the server, e.g. `crm.example.com`.
- Ports **80** and **443** open.
- Docker with the Compose plugin: `curl -fsSL https://get.docker.com | sh`

## 1. Download

```bash
mkdir kundrio && cd kundrio
for f in docker-compose.yml Caddyfile .env.example; do
  curl -fsSLO "https://raw.githubusercontent.com/pioneerdesk-onelog/kundrio/main/deploy/selfhost/$f"
done
cp .env.example .env && chmod 600 .env
```

## 2. Configure

Set in `.env`:

- `KUNDRIO_DOMAIN` – your domain, e.g. `crm.example.com`
- `ACME_EMAIL` – contact address for certificates
- `APP_SECRET`, `MAIL_EVENTS_SECRET`, `DB_PASSWORD` – long random values:

```bash
for k in APP_SECRET MAIL_EVENTS_SECRET DB_PASSWORD; do sed -i "s/^$k=.*/$k=$(openssl rand -hex 32)/" .env; done
```

## 3. Start

```bash
docker compose up -d --wait
```

The first start pulls the images and sets up the database (migrations run automatically). Kundrio is then available at `https://<your domain>`.

## 4. First user

```bash
docker compose exec app npx prisma db seed
docker compose exec app npx tsx --conditions=react-server scripts/user.ts you@example.com "Your Name" --agency
```

The first command creates the agency and sample sub-accounts (rename them later under *Einstellungen*). The second creates your owner account and prints a **one-time password**. Sign in and change it right away under *Konto*.

Check: `curl https://<your domain>/api/health?deep=1` returns `"status":"ok"`.

## Email

The default is `MAIL_MODE=capture`: nothing leaves the server, all mail goes to the test mailbox. Open it through an SSH tunnel: `ssh -L 8025:127.0.0.1:8025 <server>`, then `http://127.0.0.1:8025`.

To send for real, set `MAIL_MODE=live`, `SYSTEM_MAIL_FROM` and your SMTP credentials (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`) in `.env`, then run `docker compose up -d`. Live sending must also be enabled in the sub-account, and the sender domain needs SPF, DKIM and DMARC (see *Domains*).

## AI

Kundrio uses AI for drafts, summaries, reels and the in-app help. Two options:

- **Local (default):** `docker compose --profile ki-lokal up -d`, then pull the models once:
  `docker compose exec ollama ollama pull qwen3:8b` and `docker compose exec ollama ollama pull qwen3-embedding:0.6b`. No request leaves the server.
- **EU service:** e.g. STACKIT AI Model Serving. Set `AI_PROVIDER=openai`, `AI_BASE_URL`, `AI_API_KEY` and the model names in `.env` (example in `.env.example`).

After changing the embedding model, re-index the knowledge sources.

## Backup

Back up the database and uploaded files regularly, ideally encrypted and on another machine:

```bash
docker compose exec -T db pg_dump -U kundrio -Fc kundrio > kundrio-$(date +%F).dump
docker run --rm -v kundrio_files:/data -v "$PWD":/out alpine tar czf /out/kundrio-files-$(date +%F).tgz -C /data .
```

Restore into an **empty** database: `docker compose exec -T db pg_restore -U kundrio -d kundrio --no-owner < kundrio-<date>.dump`.

## Update

1. Read the [release notes](https://github.com/pioneerdesk-onelog/kundrio/releases). Migrations only go forward.
2. Back up (see above).
3. Set `KUNDRIO_VERSION` in `.env` to the new version (or keep `latest`), then:

```bash
docker compose pull && docker compose up -d --wait
```

Migrations run automatically before the app and worker start. Rolling back without a schema change: set the previous `KUNDRIO_VERSION`; after a schema change, restore the backup.

## Verify the images

```bash
cosign verify ghcr.io/pioneerdesk-onelog/kundrio:<version> \
  --certificate-identity-regexp 'https://github.com/pioneerdesk-onelog/kundrio/.github/workflows/release.yml@.*' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Privacy

Self-hosted installations send **no telemetry**. External services (AI, SMTP, social platforms, payment providers) are only contacted if you configure them.

## License

Kundrio is **Fair Source** under the [FSL-1.1-ALv2](../../LICENSE): you may self-host, modify and use Kundrio for your business. Offering Kundrio as a competing service is not permitted. Every version automatically becomes Apache 2.0 two years after its release.
