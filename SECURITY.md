# Security

Report a vulnerability privately through GitHub (Security > Report a vulnerability). Do not open a public issue.
Known gaps: the desktop app keeps its token in local storage (system keychain to come); the CLI keeps it in
`~/.config/tara/session.json`.

Early development: not ready to run on the public internet. See `docs/plan.md`.
