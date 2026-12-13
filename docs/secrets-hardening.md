# Secrets: what to finish before members rely on the vault

Written 2026-12-12 from a read of `crates/secrets` and the deploy notes. Nothing here was run against production
(taraspace.space, live with real members): the route is there (`/v1/secrets` answers 401 signed out), but that
`SECRETS_KEY` is set there, and that a value
saves and reads back, are not checked. Decision pending: upgrade the Code system for members only once the vault is
strong enough to hold other people's secrets.

## What is already sound

- Each secret version has its own data key; the value is AES-256-GCM sealed with it, and the data key is sealed with
  `SECRETS_KEY`. Both are bound to the secret id and version, so a sealed value cannot be swapped for another.
- Values go in and out only through `/v1/secrets`, signed-in session only. API keys are refused.
- Tara sees only `{{secret.NAME}}`; `ChatTools::call` fills it in just before the tool runs and replaces the member's
  values with `[secret NAME]` in what a tool returns.
- `core.secret_event` records every set, use, reveal and change, without the value.

## To do, in this order

1. **Master key out of a file.** `SECRETS_KEY` lives in `/opt/tara/core.env` on the VPS. Move it to a managed key store
   (AWS KMS or equal): the core asks KMS to unseal each data key, so the key never sits next to the database. Keep the
   database and the key's holder apart.
2. **Rotation.** A command that re-seals every data key under a new master key, and a record of which key version
   sealed each row. Today a lost or leaked key cannot be replaced, and a lost key makes every vault unreadable. Until
   KMS exists, back `SECRETS_KEY` up by hand (`docs/deployment-notes.md`).
3. **Tests** (there are only name-parsing tests): seal then open; a value bound to another id or version fails to open;
   a wrong master key fails; `fill` and `redact` round trip; a turned-off secret refuses the call; no route returns a
   value to an API key; nothing in the logs or `secret_event` holds a value.
4. **Redaction** catches exact values and long lines only. Add base64, URL-escaped and split forms, or stop tools that
   can print (run, echo) from receiving a secret without a yes.
5. **Fresh sign-in to reveal** a value, and a yes of its own the first time a secret is used by a tool.
6. **Device calls.** `local_` calls from the CLI are not filled, and the CLI has no vault. Decide whether local coding
   gets secrets at all.
7. Later: sharing with a team, expiry and rotation reminders, folding connector tokens, gateway keys and built-in keys
   into the same sealing.

## Check first, before any of it

- On production, `SECRETS_KEY` is present in the `beta` environment's secrets and on the machine (read the file, never
  print it into a log).
- Make a secret in the Secrets app, ask Tara to use it as `{{secret.NAME}}`, and confirm the chat history keeps only
  the name.
