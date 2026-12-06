import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/spacious';
import { getLayoutTabs } from 'fumadocs-ui/layouts/shared';
import { AppWindow, BookOpen, ChefHat, House, Lightbulb, ListChecks, Monitor, Server, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';

import { baseOptions } from '@/lib/layout.shared';

const HOME_TEXT: Record<string, string> = { my: 'ပင်မ', th: 'หน้าแรก' };

const ICONS: Record<string, ReactNode> = {
  overview: <BookOpen />,
  concepts: <Lightbulb />,
  interfaces: <Monitor />,
  apps: <AppWindow />,
  providers: <Server />,
  build: <Wrench />,
  cookbook: <ChefHat />,
  reference: <ListChecks />,
};

function iconFor(url: string): ReactNode | undefined {
  const seg = url.split('/').filter(Boolean).pop();
  return (seg && ICONS[seg]) ?? undefined;
}

export default async function Layout({ params, children }: LayoutProps<'/[lang]/docs'>) {
  const { lang } = await params;
  const tree = source.getPageTree(lang);
  const opts = baseOptions();
  // English lives at /docs (locale hidden); other locales keep their prefix.
  const homeUrl = lang === 'en' ? '/docs' : `/${lang}/docs`;
  return (
    <DocsLayout
      tree={tree}
      tabs={[
        { url: homeUrl, title: HOME_TEXT[lang] ?? 'Home', icon: <House />, urls: new Set(['/docs', '/my/docs', '/th/docs']) },
        ...getLayoutTabs(tree, {
          transform: (option) => ({
            ...option,
            icon: iconFor(typeof option.url === 'string' ? option.url : '') ?? option.icon,
          }),
        }),
      ]}
      links={[{ type: 'main', text: HOME_TEXT[lang] ?? 'Home', url: homeUrl, icon: <House /> }]}
      {...opts}
    >
      {children}
    </DocsLayout>
  );
}
