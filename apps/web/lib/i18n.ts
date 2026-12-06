import { defineI18n } from 'fumadocs-core/i18n';

export const i18n = defineI18n({
  defaultLanguage: 'en',
  languages: ['en', 'my', 'th'],
  // English keeps the bare URLs (`/docs`, `/llms.txt`); Burmese and Thai live
  // under `/my` and `/th`. Missing translations fall back to English.
  hideLocale: 'default-locale',
});
