import { source } from '@/lib/source';

const BLURB: Record<string, string> = {
  en: 'Developer docs for Tara v2: the chat core, the gateway, Orbit apps, and the SDK. Start here, then follow the page links. Every docs page has a `.md` twin (same URL plus `.md`) with the same words and no chrome.',
  my: 'Tara v2 အတွက် developer စာရွက်စာတမ်းများ။ ဤနေရာမှ စတင်ပြီး စာမျက်နှာလင့်ခ်များကို လိုက်ပါ။ စာမျက်နှာတိုင်းတွင် `.md` အမွှာ (URL အတူတူ + `.md`) ပါရှိသည်။',
  th: 'เอกสารสำหรับนักพัฒนาของ Tara v2 เริ่มที่นี่ แล้วตามลิงก์ไปยังแต่ละหน้า ทุกหน้ามีแฝด `.md` (URL เดิม + `.md`) ที่มีเนื้อหาเดียวกันโดยไม่มีส่วนตกแต่ง',
};

/** The index agents read first for this language: what the docs cover, and the Markdown of each page. */
export const revalidate = false;

export default async function handler(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const pages = source.getPages(lang);
  const lines = [
    '# Tara v2 docs',
    '',
    `> ${BLURB[lang] ?? BLURB.en}`,
    '',
    '## Docs',
    '',
    ...pages.map((page) => `- [${page.data.title}](${page.url}.md): ${page.data.description ?? ''}`),
    '',
    `- [Everything on one page](/${lang === 'en' ? '' : `${lang}/`}llms-full.txt): the whole index above concatenated, for ingestion.`,
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}

export const GET = handler;
