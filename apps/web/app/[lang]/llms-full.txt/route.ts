import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { source } from '@/lib/source';

export const revalidate = false;

async function raw(slug: string[], lang: string): Promise<string | null> {
  const name = slug.length ? slug.join('/') : 'index';
  const dir = path.join(process.cwd(), 'content', 'docs');
  const names =
    lang === 'en'
      ? [`${name}.mdx`, `${name}.md`]
      : [`${name}.${lang}.mdx`, `${name}.${lang}.md`, `${name}.mdx`, `${name}.md`];
  for (const file of names) {
    try {
      const text = await readFile(path.join(dir, file), 'utf8');
      return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
    } catch {
      // try the next name
    }
  }
  return null;
}

/** Every docs page of this language concatenated: for ingestion and offline readers. */
export async function GET(_request: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const parts = ['# Tara v2 docs (full)', ''];
  for (const page of source.getPages(lang)) {
    const body = await raw(page.slugs, lang);
    if (body == null) continue;
    parts.push(`# ${page.data.title}`, '', body.trim(), '', '---', '');
  }
  return new Response(parts.join('\n'), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}
