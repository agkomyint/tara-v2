import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';

import { i18n } from '@/lib/i18n';
import { createI18nMiddleware } from 'fumadocs-core/i18n/middleware';

const i18nMiddleware = createI18nMiddleware(i18n);
const LOCALES = new Set(['en', 'my', 'th']);

/** A Markdown twin for a docs URL, or null when the URL is not one. */
function docsMd(url: URL): string | null {
  const segs = url.pathname.split('/').filter(Boolean);
  let lang = 'en';
  let rest = segs;
  if (rest.length > 0 && LOCALES.has(rest[0])) {
    lang = rest[0];
    rest = rest.slice(1);
  }
  // `/docs.md` (or `/my/docs.md`): the index page's twin.
  if (rest.length === 1 && rest[0] === 'docs.md') return `/api/docs-md/${lang}/index`;
  if (rest.length >= 2 && rest[0] === 'docs' && rest[rest.length - 1].endsWith('.md')) {
    const slug = rest.slice(1).join('/').slice(0, -'.md'.length);
    if (!slug) return null;
    return `/api/docs-md/${lang}/${slug}`;
  }
  return null;
}

/**
 * Docs routing, in order:
 *  1. locale routing (Fumadocs): `/docs` serves English, `/my/docs` and `/th/docs` the rest;
 *  2. Markdown twins: anything under the docs that ends in `.md` is rewritten to the raw
 *     Markdown API instead (`/docs/x.md`, `/my/docs/x.md`, `/docs.md`).
 */
export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  const rewritten = (await i18nMiddleware(request, event)) as unknown as NextResponse | undefined;
  if (!rewritten) {
    const md = docsMd(request.nextUrl.clone());
    if (md) {
      const url = request.nextUrl.clone();
      url.pathname = md;
      return NextResponse.rewrite(url);
    }
    return NextResponse.next();
  }
  // A redirect (e.g. `/en/docs` -> `/docs`) answers as-is.
  if (rewritten.headers.has('location')) return rewritten;
  // A rewrite carries the post-locale path; check the twin on that instead.
  const dest = rewritten.headers.get('x-middleware-rewrite');
  const url = dest ? new URL(dest, request.url) : request.nextUrl.clone();
  const md = docsMd(url);
  if (md) {
    url.pathname = md;
    return NextResponse.rewrite(url);
  }
  return rewritten;
}

export const config = {
  matcher: ['/docs', '/docs/:path*', '/docs.md', '/my/:path*', '/th/:path*', '/en/:path*', '/llms.txt', '/llms-full.txt', '/my/llms.txt', '/th/llms.txt', '/my/llms-full.txt', '/th/llms-full.txt'],
};
