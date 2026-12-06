import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Raw Markdown twin of a docs page: `/docs/x.md`, `/my/docs/x.md`, `/th/docs/x.md`.
 * Falls back to English where a translation does not exist yet.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ lang: string; slug: string[] }> }) {
  const { lang, slug } = await params;
  const name = slug.length ? slug.join('/') : 'index';
  if (name.includes('..')) return new Response('Not found', { status: 404 });
  const dir = path.join(process.cwd(), 'content', 'docs');
  const names =
    lang === 'en'
      ? [`${name}.mdx`, `${name}.md`]
      : [`${name}.${lang}.mdx`, `${name}.${lang}.md`, `${name}.mdx`, `${name}.md`];
  for (const file of names) {
    try {
      const text = await readFile(path.join(dir, file), 'utf8');
      const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '');
      return new Response(body, {
        headers: { 'content-type': 'text/markdown; charset=utf-8' },
      });
    } catch {
      // try the next name
    }
  }
  return new Response('Not found', { status: 404 });
}
