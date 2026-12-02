# Kundrio selbst betreiben – in 10 Minuten

[English](../en/self-hosting.md)

Kundrio läuft auf einem eigenen Server mit Docker. Ein Befehl startet alles: HTTPS (Caddy mit Let's-Encrypt-Zertifikat), Datenbank (PostgreSQL mit pgvector), App, Hintergrund-Worker und ein Testpostfach. Die Images sind signiert und für Intel/AMD (amd64) und ARM (arm64) gebaut.

Lieber nichts selbst betreiben? Die gehostete Version gibt es unter [kundrio.de](https://kundrio.de).

## Was du brauchst

- Einen Server mit Linux (z. B. Debian 12 oder Ubuntu 24.04), **2 vCPU, 4 GB RAM, 20 GB Platte**. Mit lokaler KI (Ollama) eher **8 vCPU, 16 GB RAM**.
- Eine Domain oder Subdomain, deren **A-Eintrag** (und ggf. AAAA) auf den Server zeigt, z. B. `crm.example.de`.
- Offene Ports **80** und **443**.
- Docker mit Compose-Plugin: `curl -fsSL https://get.docker.com | sh`

## 1. Herunterladen

```bash
mkdir kundrio && cd kundrio
for f in docker-compose.yml Caddyfile .env.example; do
  curl -fsSLO "https://raw.githubusercontent.com/pioneerdesk-onelog/kundrio/main/deploy/selfhost/$f"
done
cp .env.example .env && chmod 600 .env
```

## 2. Einstellungen

In `.env` eintragen:

- `KUNDRIO_DOMAIN` – deine Domain, z. B. `crm.example.de`
- `ACME_EMAIL` – Kontakt für die Zertifikate
- `APP_SECRET`, `MAIL_EVENTS_SECRET`, `DB_PASSWORD` – je ein langer Zufallswert:

```bash
for k in APP_SECRET MAIL_EVENTS_SECRET DB_PASSWORD; do sed -i "s/^$k=.*/$k=$(openssl rand -hex 32)/" .env; done
```

## 3. Starten

```bash
docker compose up -d --wait
```

Beim ersten Start werden die Images geladen und die Datenbank eingerichtet (Migrationen laufen automatisch). Danach ist Kundrio unter `https://<deine Domain>` erreichbar.

## 4. Erster Benutzer

```bash
docker compose exec app npx prisma db seed
docker compose exec app npx tsx --conditions=react-server scripts/user.ts du@example.de "Dein Name" --agency
```

Der erste Befehl legt die Agentur und Beispiel-Sub-Accounts an (Namen und Domains änderst du später unter *Einstellungen*). Der zweite erzeugt deinen Zugang als Inhaber und zeigt ein **Einmal-Passwort**. Damit anmelden und das Passwort sofort unter *Konto* ändern.

Prüfen: `curl https://<deine Domain>/api/health?deep=1` liefert `"status":"ok"`.

## E-Mails

Standard ist `MAIL_MODE=capture`: Nichts verlässt den Server, alle Mails landen im Testpostfach. Das Postfach erreichst du über einen SSH-Tunnel: `ssh -L 8025:127.0.0.1:8025 <server>`, dann `http://127.0.0.1:8025`.

Echter Versand: In `.env` `MAIL_MODE=live`, `SYSTEM_MAIL_FROM` und die Zugangsdaten deines SMTP-Servers (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`) eintragen, dann `docker compose up -d`. Zusätzlich muss im Sub-Account der echte Versand eingeschaltet sein und die Absender-Domain SPF, DKIM und DMARC haben (siehe *Domains*).

## KI

Kundrio nutzt KI für Entwürfe, Zusammenfassungen, Reels und die Hilfe „Frag Kundrio“. Zwei Wege:

- **Lokal (Standard):** `docker compose --profile ki-lokal up -d`, danach die Modelle einmalig laden:
  `docker compose exec ollama ollama pull qwen3:8b` und `docker compose exec ollama ollama pull qwen3-embedding:0.6b`. Es verlässt keine Anfrage den Server.
- **EU-Dienst:** z. B. STACKIT AI Model Serving. In `.env` `AI_PROVIDER=openai`, `AI_BASE_URL`, `AI_API_KEY` und die Modellnamen setzen (Beispiel in `.env.example`).

Wechselst du das Embedding-Modell, danach das Wissen neu einlesen (*Wissen* → Quelle neu indizieren).

## Sicherung

Datenbank und hochgeladene Dateien regelmäßig sichern, am besten verschlüsselt und auf einem anderen Rechner:

```bash
docker compose exec -T db pg_dump -U kundrio -Fc kundrio > kundrio-$(date +%F).dump
docker run --rm -v kundrio_files:/data -v "$PWD":/out alpine tar czf /out/kundrio-files-$(date +%F).tgz -C /data .
```

Wiederherstellen in eine **leere** Datenbank: `docker compose exec -T db pg_restore -U kundrio -d kundrio --no-owner < kundrio-<datum>.dump`.

## Update

1. Versionshinweise lesen: [Releases](https://github.com/pioneerdesk-onelog/kundrio/releases). Migrationen laufen nur vorwärts.
2. Sichern (siehe oben).
3. In `.env` `KUNDRIO_VERSION` auf die neue Version setzen (oder `latest` lassen), dann:

```bash
docker compose pull && docker compose up -d --wait
```

Die Migration läuft automatisch vor App und Worker. Zurück auf eine ältere Version geht ohne Schemaänderung durch Setzen der alten `KUNDRIO_VERSION`; nach einer Schemaänderung nur über die Sicherung.

## Echtheit der Images prüfen

```bash
cosign verify ghcr.io/pioneerdesk-onelog/kundrio:<version> \
  --certificate-identity-regexp 'https://github.com/pioneerdesk-onelog/kundrio/.github/workflows/release.yml@.*' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Datenschutz

Kundrio sendet aus selbst betriebenen Installationen **keine Telemetrie**. Externe Dienste (KI, SMTP, Social-Plattformen, Zahlungsanbieter) werden nur angesprochen, wenn du sie einrichtest. Das Souveränitäts-Cockpit zeigt, welche Verbindungen aktiv sind und wo sie verarbeitet werden.

## Lizenz

Kundrio ist **Fair Source** unter der [FSL-1.1-ALv2](../../LICENSE): Du darfst Kundrio selbst betreiben, anpassen und für dein Unternehmen nutzen. Nicht erlaubt ist, Kundrio als konkurrierenden Dienst anzubieten. Jede Version wird zwei Jahre nach Erscheinen automatisch Apache 2.0.
