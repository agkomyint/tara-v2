# Deployment notes: v2-beta

What runs where, what was done to set it up, and how the team deploys. The plan behind it is `docs/deploy.md`;
the Docker files are `deploy/` (`deploy/README.md`). Never put a secret's value in this file.

## Where it runs

| | |
|---|---|
| Address | https://v2-beta.taraspace.space (later taraspace.space, when stable) |
| Machine | 170.23.67.13, `taraspace-compute-e67281`, not AWS |
| Size | 4 vCPU, 7.3 GB RAM, 4 GB swap, 181 GB disk, x86_64 |
| System | Ubuntu 24.04.5 LTS, Docker 29, Compose v5 |
| Login | `ubuntu` with a key (password login is off; root login refused) |
| Firewall | ufw, set up by the owner: 22, 80, 443 |
| App folder | `/opt/tara` (owned by `ubuntu`) |
| Database | Postgres 17 in Docker on the same machine (`--profile db`), volume `pg` |
| DNS | Vercel DNS for `taraspace.space`: `A v2-beta → 170.23.67.13` |

On the machine, `/opt/tara` holds:

- `compose.yml`, `Caddyfile`: copied from `deploy/` by every deploy.
- `.env`, `core.env`: **written by every deploy** from GitHub (below); never edit them on the machine, the next
  deploy overwrites them. Mode 600.
- `deployed`: the commit now running.

## Settings live in GitHub

Every app setting is a secret or variable of the GitHub environment `beta` (Settings > Environments > beta). Names
Compose fills in (`DOMAIN`, `DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `CORE_API_KEY`,
`CORE_DB_CONNECTIONS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HQ_ORIGIN`, `SERVERS_ENV`) go to `.env`; every
other one goes to `core.env`, which the core reads. So a new core setting is just a new secret, with no change to the
workflow. GitHub never shows a value again, only lets it be replaced, and masks it in logs.

- **Change or add one:** `gh secret set NAME --env beta -R agkomyint/tara-v2` (it reads the value from the prompt or
  stdin), or the web page; then run the Deploy workflow. Non-secret ones are variables: `gh variable set ... --env beta`.
- **Turn a feature off:** delete its secret and deploy.
- A value with a newline or a single quote is refused by the deploy (write it on one line).
- Variables now: `DOMAIN=v2-beta.taraspace.space`, `SERVERS_ENV=beta`, `CORE_DB_CONNECTIONS=20`.
- Secrets now: the four generated for the machine (`DATABASE_URL`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`,
  `CORE_API_KEY`), `SECRETS_KEY` and `CONNECTORS_KEY` (generated for beta), the providers (`PROVIDERS`, Meta, Google,
  NVIDIA, Bedrock, Modal), E2B, Spaces R2, Supabase, search and Exa, LiveKit, email (SES), and Google sign-in; the
  last ones copied from the development `.env.local` files, so beta and development share those accounts.
- **Left out on purpose:** `LIGHTSAIL_*` and `NEON_CUSTOMER_*`. With them, members on beta could buy real billed
  servers and databases; add them only when that is wanted. Also `CORE_ADMIN_KEY`.

**`SECRETS_KEY` and `CONNECTORS_KEY` exist only in GitHub and on the machine, and GitHub will not show them again.**
To keep a copy, read it on the machine (`grep SECRETS_KEY /opt/tara/core.env`) into a password manager. Losing
`SECRETS_KEY` makes every member's vault unreadable; changing it does too, until values are re-sealed.

Anyone who can change `.github/workflows/` on `main` can make a deploy print the secrets, so protect `main` (pull
requests with a review) and, for more, give the `beta` environment required reviewers.

## How a deploy works

`.github/workflows/deploy.yml`, on every push to `main` or by hand (Actions > Deploy > Run workflow):

1. Builds three images, `core`, `api` and `web`, for linux/amd64 and pushes them to GitHub's registry, private to the
   repo: `ghcr.io/agkomyint/tara-v2/{core,api,web}`, tagged with the commit and `beta`. Builds are cached in GitHub
   Actions, so only what changed is rebuilt.
2. Writes `.env` and `core.env` from the `beta` environment's secrets and variables.
3. SSHes to the machine with a key made only for this (not anyone's own key), copies `compose.yml`, `Caddyfile` and the two settings files,
   logs in to the registry with the job's short-lived token, pulls the images for that commit, runs the migrations
   (`migrate-auth`, `migrate`) and restarts what changed. Caddy gets the HTTPS certificate itself.
4. Waits for the site to answer, else the run fails.

Only one deploy runs at a time. The deploy jobs are not CI: `ci.yml` keeps its 2-minute jobs, while a Rust image
built without cache takes longer, so the deploy jobs have their own limits (40 and 10 minutes).

## GitHub settings

In the repo `agkomyint/tara-v2`, Settings > Secrets and variables > Actions:

| Name | Kind | What |
|---|---|---|
| `DEPLOY_HOST` | secret | 170.23.67.13 |
| `DEPLOY_USER` | secret | ubuntu |
| `DEPLOY_SSH_KEY` | secret | private half of the deploy key (`github-actions-deploy@tara-v2`); the public half is in the machine's `~/.ssh/authorized_keys` |
| `DEPLOY_KNOWN_HOSTS` | secret | the machine's host key, so the job refuses a different machine |
| `SITE_URL` | variable | https://v2-beta.taraspace.space |

And an environment, `beta`, that the deploy job uses: add required reviewers there to make deploys wait for a yes.
The deploy key exists only in GitHub and the machine; to replace it, make a new one, update the secret and
`authorized_keys`, and remove the old line.

## For the team

- **Deploy:** merge to `main`. That is all.
- **Redeploy the same commit or roll back:** Actions > Deploy > Run workflow, or on the machine:
  `cd /opt/tara && REGISTRY=ghcr.io/agkomyint/tara-v2 TAG=<commit> docker compose -f compose.yml --env-file .env --profile db up -d --no-build`
  (pulling needs `docker login ghcr.io` with a token that can read packages). Migrations only go forward: rolling
  back code past a migration needs care.
- **SSH in:** your own public key goes in `~ubuntu/.ssh/authorized_keys` (the owner adds it). Never share keys.
- **Logs:** `cd /opt/tara && docker compose -f compose.yml --env-file .env --profile db logs -f core` (or `api`, `web`, `caddy`).
- **Status:** `... ps`, and `cat /opt/tara/deployed` for the commit.
- **Change a setting:** in GitHub (see Settings live in GitHub), then run Deploy. A feature whose keys are missing stays off.
- **Database shell:** `... exec db psql -U tara tara`.
- **Backup:** `... exec -T db pg_dump -U tara tara | gzip > tara-$(date +%F).sql.gz`, then copy it off the machine.

## Log of what was done (2026-12-06)

1. Logged in as `ubuntu` with the owner's key; read the machine's size.
2. Vercel DNS: added `A v2-beta.taraspace.space → 170.23.67.13` (the domain's other records untouched).
3. Installed Docker from get.docker.com, put `ubuntu` in the `docker` group, added a 4 GB swap file, made `/opt/tara`.
4. Made the deploy key, added its public half to `authorized_keys`, put the private half in GitHub, then deleted the local copy.
5. Wrote `/opt/tara/.env` and `core.env` on the machine with generated secrets; `SERVERS_ENV=beta`.
6. Added the GitHub secrets, the `SITE_URL` variable and the `beta` environment.
7. Moved every app setting into the `beta` environment (values piped straight from the machine and the development
   `.env.local` files to `gh`, never printed); the deploy now writes the machine's settings files from them.
8. Made `deploy/compose.yml` take `REGISTRY` and `TAG`, so the machine pulls built images instead of building.

## Gaps

- One machine: if it dies, the site is down, and the database is on its disk. No backups run yet: add a nightly
  `pg_dump` copied off the machine, or move the database to Neon.
- Google sign-in needs `https://v2-beta.taraspace.space/api/auth/callback/google` added as a redirect address on the
  Google OAuth client, or it refuses.
- Beta shares development's provider, R2, Supabase, LiveKit and email accounts (and the R2 bucket); give beta its
  own before real members arrive.
- Supabase Realtime needs `docs/realtime.sql` on its project (already there if development uses the same one).
- No contact email for Let's Encrypt, so no expiry warnings (Caddy renews on its own).
- HQ is not deployed (`--profile hq` and its Caddy block).
- An update restarts containers: a few seconds of errors.
- No monitoring or alerts beyond the deploy's check.
- Moving to taraspace.space: change `DOMAIN` in `.env`, the `SITE_URL` variable and DNS; the web image is rebuilt
  because its site address is read at build.
