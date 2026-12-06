import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { uiTranslations } from 'fumadocs-ui/i18n';

import { i18n } from '@/lib/i18n';

/** Search UI and sidebar chrome in English, Burmese and Thai. Missing keys fall back to English. */
export const translations = i18n.translations().extend(uiTranslations()).add({
  my: {
    displayName: 'မြန်မာ',
    'Search(search trigger)': 'ရှာဖွေရန်',
    'Search(search dialog)': 'ရှာဖွေရန်',
    'No results found(search dialog)': 'ရလဒ် မတွေ့ပါ',
    'On this page(table of contents)': 'ဤစာမျက်နှာတွင်',
    'Table of Contents(inline table of contents)': 'မာတိကာ',
    'No Headings(table of contents)': 'ခေါင်းစဉ်များ မရှိပါ',
    'Next Page(pagination)': 'နောက်စာမျက်နှာ',
    'Previous Page(pagination)': 'ယခင်စာမျက်နှာ',
    'Copy Text(code block)(aria-label)': 'စာသားကူးယူရန်',
    'Copied Text(code block)(aria-label)': 'ကူးယူပြီးပါပြီ',
    'Copy Markdown(page actions)': 'Markdown ကူးယူရန်',
    'Copied Markdown(page actions)': 'Markdown ကူးယူပြီးပါပြီ',
    'Edit on GitHub(edit page)': 'GitHub တွင် ပြင်ဆင်ရန်',
    'Language(language switcher)': 'ဘာသာစကား',
    'Choose a language(language switcher)': 'ဘာသာစကား ရွေးချယ်ပါ',
  },
  th: {
    displayName: 'ไทย',
    'Search(search trigger)': 'ค้นหา',
    'Search(search dialog)': 'ค้นหา',
    'No results found(search dialog)': 'ไม่พบผลลัพธ์',
    'On this page(table of contents)': 'ในหน้านี้',
    'Table of Contents(inline table of contents)': 'สารบัญ',
    'No Headings(table of contents)': 'ไม่มีหัวข้อ',
    'Next Page(pagination)': 'หน้าถัดไป',
    'Previous Page(pagination)': 'หน้าที่แล้ว',
    'Copy Text(code block)(aria-label)': 'คัดลอกข้อความ',
    'Copied Text(code block)(aria-label)': 'คัดลอกแล้ว',
    'Copy Markdown(page actions)': 'คัดลอก Markdown',
    'Copied Markdown(page actions)': 'คัดลอก Markdown แล้ว',
    'Edit on GitHub(edit page)': 'แก้ไขบน GitHub',
    'Language(language switcher)': 'ภาษา',
    'Choose a language(language switcher)': 'เลือกภาษา',
  },
});

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      // Links back to the docs home (/docs) from inside any section.
      title: 'Tara Docs',
      url: '/docs',
    },
  };
}
