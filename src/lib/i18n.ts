// ============================================================================
// App language (es / en), readable from any component without passing props.
// HouseholdWorkspace sets it from the household's device preference.
// ============================================================================
import { useSyncExternalStore } from 'react';
import type { LanguageCode } from '../types/grocery';

let current: LanguageCode = 'es';
const listeners = new Set<() => void>();

let notified: LanguageCode = 'es';

/**
 * Sets the language for this render pass without notifying (call it while rendering the
 * workspace, before its children, so `tr()` returns the right text right away).
 */
export function primeAppLanguage(lang: LanguageCode): void {
  current = lang;
}

/** Sets the language and re-renders components that use useLang() (call it from an effect). */
export function setAppLanguage(lang: LanguageCode): void {
  current = lang;
  if (lang === notified) return;
  notified = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'es-CR';
  listeners.forEach((l) => l());
}

export const getAppLanguage = (): LanguageCode => current;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Current language; re-renders when it changes. */
export function useLang(): LanguageCode {
  return useSyncExternalStore(subscribe, getAppLanguage, getAppLanguage);
}

/** `t('Hola', 'Hello')`: picks the text for the current language. */
export function useT(): (es: string, en: string) => string {
  const lang = useLang();
  return (es, en) => (lang === 'en' ? en : es);
}

/** Same as useT for code outside components (services, utils). */
export const tr = (es: string, en: string): string => (current === 'en' ? en : es);
