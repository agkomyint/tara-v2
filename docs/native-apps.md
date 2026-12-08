# Native apps for Tara (idea, not built)

Status: a note only. Nothing here is implemented or scheduled.

## The idea

Tara can already build web pages (artifacts) and projects on a cloud machine (Code app). Some people want apps that run on a real computer: a Windows or desktop program, a tool that touches local files, a terminal program. `localtoprod` (the author's own repo, `D:\localtoprodrouter`) already solves the hard half of this: a small Rust agent on a computer, a browser that controls it, end-to-end encrypted.

Together they could let Tara build a native app and run it on a real machine, and let the person watch and use it from the browser.

## What localtoprod has that fits

- **Agent** (Rust, `agent/`): a PTY terminal (`portable_pty`: ConPTY on Windows, openpty elsewhere) with scrollback replay on reload, files with chunked transfers, screen capture (H.264 via WebCodecs, JPEG fallback) with mouse and keyboard, signed one-click updates (Ed25519).
- **Browser** (`web/public`): xterm.js terminal, file browser, live screen.
- **Link**: pairing secret in the URL fragment, AES-256-GCM, WebRTC direct with a relay fallback. The relay sees only encrypted bytes.

## How it could fit Tara

1. A person pairs a computer (or Tara uses a cloud machine that runs the same agent).
2. Tara's tools get a "machine" target next to the E2B sandbox: run a command, read and write files, build, start the app.
3. The Code app shows the same Terminal and Files tabs for either kind of machine; a "Screen" tab shows the live desktop for native GUI apps.
4. Tara builds the app, runs it, looks at the screen, fixes it.

## Care points (decide before building)

- **Licence.** localtoprod is PolyForm Noncommercial. It is the author's own, so Tara can use it, but any other contributor or fork is bound by it. If Tara ships it in a paid product, relicense it first (the author holds the rights).
- **Full control of a real computer.** A pairing link is a password. Tara acting on someone's own PC needs: explicit pairing per computer, a visible "Tara is using this" state, a Stop that cuts everything, `ask_first` on every command, and a deny list (no deleting outside a chosen folder).
- **Never on shared accounts.** Pair only the person's own machines; cloud machines are per person and short-lived like sandboxes.
- **Secrets.** Commands Tara runs must use the vault (`{{secret.NAME}}`), never see raw values, and never log typed or printed content.
- **Cost.** Cloud machines are billed by the second like sandboxes; a paired computer costs nothing but should still be rate limited.
- **Screen input.** Mouse and keyboard control is the most dangerous part; start read-only (watch the screen) and add control later.
- **Platforms.** Screen capture is Windows-only today; terminal and files work on Windows, macOS and Linux.

## Possible order

1. Terminal in the Code app on E2B machines (in progress, no agent needed).
2. Pair a computer for terminal and files only.
3. Screen, view only.
4. Screen with control, behind `ask_first`.
5. Tara builds and runs native apps on a machine.
