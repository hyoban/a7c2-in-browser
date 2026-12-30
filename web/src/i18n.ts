import { createSignal } from 'solid-js';

type Locale = 'zh' | 'en';
/** Text stored outside the interface: shared by both languages, or [Chinese, English]. */
export type Copy = string | readonly [zh: string, en: string];

const STORAGE_KEY = 'locale';

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // Storage can be blocked. Fall back to the browser languages.
  }
  for (const tag of navigator.languages) {
    if (/^zh\b/i.test(tag)) return 'zh';
    if (/^en\b/i.test(tag)) return 'en';
  }
  return 'en';
}

const [locale, setLocale] = createSignal(initialLocale());
export { locale };

/** Only an explicit choice is stored, so other visitors keep following the browser. */
export function toggleLocale() {
  const next = locale() === 'zh' ? 'en' : 'zh';
  setLocale(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The choice still applies to this visit.
  }
}

export const tr = (zh: string, en: string) => (locale() === 'zh' ? zh : en);
export const say = (copy: Copy) => (typeof copy === 'string' ? copy : tr(copy[0], copy[1]));
