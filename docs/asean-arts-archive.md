# ASEAN arts archive (reminder)

**Reminder: add this as a small app in Orbit.** Nothing here is built in tara-v2 yet. This is intent, like `plan.md`.
The prototype lives outside this repo at `D:\saver\archive` (not in git; it is a local folder on the owner's machine).

## The idea

A browsable archive of traditional arts and culture across all 11 ASEAN countries (Brunei, Cambodia, Indonesia,
Laos, Malaysia, Myanmar, Philippines, Singapore, Thailand, Timor-Leste, Vietnam): crafts, music, dance, festivals
and notable people. People come to read and look, and take ideas for their own next art project. It is **not** a
shop and not for selling the work. The point is to help preserve the arts, so trust matters more than size.

## Where it fits

Orbit apps have two parts (`docs/orbit.md`, "Apps"): **actions** that run in the core, and a **screen** that runs on
web and desktop. To do:

1. Read how an app is declared today (`apps/web/lib/orbit/apps.ts`, `services/core/src/apps.rs`) before designing
   anything. Do not copy from the docs site; the code is the truth.
2. Decide whether it is one of our apps (trusted) or a community app (shut in like an artifact). Our own is simpler.
3. Actions worth having: `search`, `get` (one entry with its sources and pictures), `list` by country or kind,
   so Tara and the CLI can look things up as well as people.
4. Screen: the prototype's React grid and detail page (`D:\saver\archive\app`, Vite + React 19) is the starting point.
5. Storage: the data is a JSON file plus images. Check the 200 MB Space limit in `docs/spaces.md`; the prototype's
   images are about 125 MB at 800 px, so shrink them (small WebP) or serve them from object storage.

## The trust rules (keep these)

- **No invented content.** Every claim or excerpt names its source and links to it. Nothing written by a model.
- **Every picture is openly licensed** (CC0, public domain, CC BY, CC BY-SA) with author, licence and source page
  shown. No AI-generated images.
- **Every picture is checked.** The prototype keeps only images a vision model judged a clear match for the art,
  and removes the rest. A person should still review them (approve / wrong buttons exist in the prototype).
- **Unreviewed entries say so.** Entries carry an "Unreviewed" badge until a practitioner or expert has checked them.
- **Sacred or restricted items are flagged** and need community review before they are shown.
- **Only deceased people**, and only from public records. No living people without their consent.
- A removal path for communities must exist before launch.

## State of the prototype (2026-12-12)

- 80 crafts across 11 countries, 800 cited sources, 311 verified pictures; 7 crafts still have no verified picture.
- Sources were found with Tavily (about 1,163 credits). Pictures came from Wikimedia Commons.
- Discovery for the next batch is done: 71 UNESCO elements and 377 people in `D:\saver\archive\data\candidates.json`
  (sources not collected yet). Laos, Myanmar and Timor-Leste are thin and need hand-picked entries.

## Open before launch

- Tavily's terms on storing and showing its results are **not checked**. Check them, and each source site's licence.
- Excerpts are short snippets shown with a link. Keep them short.
- Translations need native speakers.
- Who reviews, and how the community can correct or remove an entry.
