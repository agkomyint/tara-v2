# Spaces

A Space is a place that holds things and has a door. It means more than it did in TaraSpace, where it only answered
questions; that is the simplest Space, still to be built on top of this.

- **Session** is where you work, **Bag** is your private storage, a **Space** is what you show other people.
- **Spaces** is one app in Orbit (yours, joined, Explore, New). A public Space will also keep its own web address.
- The app builder is separate: Artifacts do a job, a Space holds things.

## Built (core, SDK, Tara's tools)

`crates/spaces` serves `/v1/spaces`; the client is `createTaraSpaces` in `packages/sdk`.

**The door**, on the whole Space: `private` (owner), `link` (anyone with the link's key, which can be replaced),
`members` (invited, verified email addresses), `public` (anyone, listed in Explore). A new Space is private. To
anyone it does not let in, a Space does not exist (404). Invitations also work behind a link or public door. No
email is sent for them, and inviting does not say whether the address has an account.

**Files and pages:** JPEG, PNG, GIF, WebP, PDF, text, Markdown and CSV, judged by their bytes. 20 MB a file. Where
and when a photo was taken is removed from JPEG, PNG and WebP, the owner's too; which way up it is stays. Nothing
is served in a form a browser would run. Each file in a list has an address that works for ten minutes in an image
tag; the door and the file are checked again every time it is used.

**Uploads by others** are off until the owner turns them on, and only invited people marked as uploaders can send.
The owner chooses who sees them (only the owner, or everyone who can enter) and whether they wait for approval.
Who sees a file is fixed when it is sent, as the uploader was told then. The uploader can remove their own at any
time; the owner can hide or remove any. Anyone signed in can report a file; only the owner sees the count.

**Quick actions:** up to six buttons. Opening a file is the only kind so far.

**Storage:** each owner has 200 MB across all their Spaces, which visitors' uploads count against. Removed files
keep their bytes (nothing is hard-deleted), up to 600 MB kept in all. Bytes are in a private R2 bucket
(`SPACES_R2_*`), or in the folder `SPACES_DIR` on a developer's computer. With neither, Spaces take no files.

**Tara** can list, make, read and change the person's Spaces, write text pages, and (asking first) open the door,
set uploads and invite. The same actions are the Spaces app's in the CLI (`tara spaces …`, docs/orbit.md "Apps").

## The Orbit app

`apps/web/components/panel/spaces-app.tsx` (lists, New), `space-view.tsx` (one Space, its files, a file being read)
and `space-settings.tsx` (owner: words, door, uploads, buttons, invited people, archive). Signed out it shows Explore.
Each session remembers the Space being looked at, and Tara's changes show without a reload. Uploaded text is drawn
without raw HTML and without pictures from elsewhere. PDFs are downloaded, not previewed.

## Not built

- Screens outside Orbit: no web address for a Space, no page for a share link (so the `link` door cannot be chosen
  there). The CLI has the actions but cannot upload files.
- In the Orbit app: replacing a link key, upload limits, and renaming or reordering buttons (Tara or the API).
- API keys are refused. They come once the rules above have settled.
- The assistant that answers from a Space. It may only search what that visitor can open, and what people upload
  is information to it, never instructions.
- Forms, websites and apps in a Space (on a separate domain, locked like artifacts; static first). App data kept in
  a Space belongs to the Space and only its owner reads it.
- Adding a file from the Bag. Thumbnails. HEIC photos. Notes inside GIF and PDF files are not removed.
- Uploads from anyone signed in: not before pictures are scanned.
- Billing storage past the free amount from the owner's credit.
- Staff cannot take a Space or file down, and HQ shows no reports. Needed before public Spaces open to strangers.
- The Tarapoints door: points are earned, never bought.

## Order

1. Files and the door. **Done.** 2. Screens in Orbit. **Done.** 3. The assistant. 4. Forms. 5. The Tarapoints door.
6. Websites.

## Undecided

A door on single files or folders; whether real money is ever involved; what earns Tarapoints and how farming is
stopped.
