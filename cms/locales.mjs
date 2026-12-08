export const localeNames = {
  sr: 'Srpski',
  en: 'English',
  es: 'Español',
  de: 'Deutsch',
  pt: 'Português',
  fr: 'Français'
};
export const locales = Object.keys(localeNames);
export const languageTag = locale => locale === 'sr' ? 'sr-Latn' : locale;

export function homePath(locale) {
  return locale === 'sr' ? '/' : `/index-${locale}.html`;
}
