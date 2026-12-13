/**
 * Builds `crafts.sqlite`, the archive the core ships read-only inside its binary, from the archive pipeline's
 * `data.json` (crafts, Wikimedia Commons pictures with their credit, and ranked sources with short extracts).
 *
 *   bun crates/crafts/data/build.ts path/to/data.json
 *
 * Pictures are not copied: each keeps its Commons page and a sized link to the file there.
 */
import { Database } from "bun:sqlite";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

type Image = { title: string; author: string; license: string; license_url: string; source_page: string; description: string };
type Source = { url: string; title: string; score: number; snippet: string; tier: number };
type Craft = { id: string; name: string; country: string; sensitive: number; images: Image[]; sources: Source[] };

const input = process.argv[2];
if (!input) throw new Error("Give the path to data.json");
const { crafts } = JSON.parse(readFileSync(input, "utf8")) as { crafts: Craft[] };

const COMMONS = "https://commons.wikimedia.org/wiki/File:";
const out = join(import.meta.dir, "crafts.sqlite");
rmSync(out, { force: true });
const db = new Database(out);
db.exec(`
  PRAGMA journal_mode = DELETE;
  CREATE TABLE craft (id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL, sensitive INTEGER NOT NULL);
  CREATE TABLE image (craft TEXT NOT NULL REFERENCES craft(id), position INTEGER NOT NULL, title TEXT NOT NULL,
    author TEXT NOT NULL, license TEXT NOT NULL, license_url TEXT NOT NULL, page TEXT NOT NULL, picture TEXT NOT NULL,
    description TEXT NOT NULL, PRIMARY KEY (craft, position));
  CREATE TABLE source (craft TEXT NOT NULL REFERENCES craft(id), position INTEGER NOT NULL, url TEXT NOT NULL,
    title TEXT NOT NULL, score REAL NOT NULL, snippet TEXT NOT NULL, tier INTEGER NOT NULL, PRIMARY KEY (craft, position));
  CREATE INDEX craft_country ON craft (country);
`);
const craft = db.prepare("INSERT INTO craft VALUES (?, ?, ?, ?)");
const image = db.prepare("INSERT INTO image VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
const source = db.prepare("INSERT INTO source VALUES (?, ?, ?, ?, ?, ?, ?)");
db.transaction(() => {
  for (const item of crafts) {
    if (!/^[a-z]{2}-[a-z0-9-]{1,40}$/.test(item.id)) throw new Error(`Unexpected craft id ${item.id}`);
    craft.run(item.id, item.name, item.country, item.sensitive ? 1 : 0);
    item.images.forEach((picture, position) => {
      if (!picture.source_page.startsWith(COMMONS)) throw new Error(`Not a Commons page: ${picture.source_page}`);
      const file = picture.source_page.slice(COMMONS.length);
      const sized = `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=640`;
      image.run(item.id, position, picture.title.replace(/^File:/, ""), picture.author ?? "", picture.license ?? "",
        picture.license_url ?? "", picture.source_page, sized, picture.description ?? "");
    });
    item.sources.forEach((found, position) => {
      source.run(item.id, position, found.url, found.title ?? "", found.score ?? 0, found.snippet ?? "", found.tier ?? 0);
    });
  }
})();
db.exec("VACUUM");
db.close();
console.log(`${crafts.length} crafts written to ${out}`);
