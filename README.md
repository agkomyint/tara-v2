# Tara v2

One codebase for TaraSpace and Tara[platform]. Early: accounts and booking work; most v1 features are not carried
over yet. See `docs/features.md` (what is left) and `docs/plan.md`.

```bash
bun install
redis-server                                      # sign-in sessions and limits
cp services/api/.env.example services/api/.env.local   # fill in, never commit
bun run --cwd services/api db:migrate
bun run dev:api                                   # http://127.0.0.1:4871
bun run dev:web                                   # http://localhost:3000
```

Sign-in is Google only: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with the redirect address
`http://localhost:3000/api/auth/callback/google`. The website passes `/api/auth` and `/v1` to `API_URL`
(default `http://127.0.0.1:4871`), which is fixed when the website is built.

```bash
bun run tara help          # CLI
bun run tara tui           # menus in the terminal
bun run dev:desktop        # desktop app (needs Rust)
```

The CLI uses `TARA_API_URL`, and `TARA_CORE_URL` when the core answers elsewhere. The desktop app takes `TARA_API_URL` when built, and the same address must be in
`connect-src` in `apps/desktop/src-tauri/tauri.conf.json`.

The core (tools for now) is separate: `CORE_API_KEY=some-long-development-key bun run dev:core`.

## Licence

Tara is source-available under the [Elastic License 2.0](LICENSE): you may read, use, modify and self-host it, but you may not offer it to others as a hosted or managed service, or remove its licence-key checks. Folders that carry their own `LICENSE` (`pentool`, `tarafold`, `ringos`, `taralab`, `doorway`) keep it.
