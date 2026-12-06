# Deploying on one server

The whole of TaraSpace on one Linux machine with Docker: Caddy (HTTPS), web, API, core, Valkey, and optionally
Postgres and HQ. Stage 0 of `docs/deploy.md`. Only ports 80 and 443 face the internet.

## Needs

- A Linux server (Ubuntu 24.04 or Debian 12), at least 4 GB RAM and 2 vCPU. Building the web needs about 3 GB of
  memory; with less, add swap first.
- Docker Engine with the Compose plugin (`curl -fsSL https://get.docker.com | sh`).
- A domain whose A record points at the server, so Caddy can get a certificate.

## First time

```sh
git clone <repo> tara && cd tara
cp deploy/.env.example deploy/.env           # fill it in: DOMAIN, secrets, DATABASE_URL
cp deploy/core.env.example deploy/core.env   # providers and the features you want on
chmod 600 deploy/.env deploy/core.env
docker compose -f deploy/compose.yml --env-file deploy/.env --profile db up -d --build
```

Leave out `--profile db` when `DATABASE_URL` names Neon or RDS. Add `--profile hq` (and its block in
`deploy/Caddyfile`) for the staff pages.

Every `up` runs both sets of migrations first (`migrate-auth`, then `migrate`); the API and core start only after
they succeed.

## Update

```sh
git pull && docker compose -f deploy/compose.yml --env-file deploy/.env --profile db up -d --build
```

The core gets 60 seconds to finish its step on SIGTERM; a step it cannot finish is taken again after its lease.

## Look

```sh
docker compose -f deploy/compose.yml --env-file deploy/.env ps
docker compose -f deploy/compose.yml --env-file deploy/.env logs -f core
curl -fsS https://$DOMAIN/          # the site
```

## Back up (local Postgres)

```sh
docker compose -f deploy/compose.yml --env-file deploy/.env exec db pg_dump -U tara tara | gzip > tara-$(date +%F).sql.gz
```

Copy it off the machine. A backup is real only after it has been restored once.
