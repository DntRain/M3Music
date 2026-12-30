import { useSyncExternalStore } from 'react';
import { english } from './en';

export type Language = 'zh-CN' | 'en-US';
const storageKey = 'aoko-language';

function readLanguage(): Language {
  try {
    return localStorage.getItem(storageKey) === 'en-US' ? 'en-US' : 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

let language = readLanguage();
const listeners = new Set<() => void>();

export function getLanguage() {
  return language;
}

export function setLanguage(next: Language) {
  if (next === language) return;
  language = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // Keep the current session usable when storage is disabled.
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguage);
}

export function tr(key: string, ...values: unknown[]): string {
  let message = language === 'en-US' && Object.hasOwn(english, key) ? english[key] : key;
  if (message.includes('⌘') && typeof window !== 'undefined' && window.m3Desktop?.platform === 'win32') {
    message = message.replaceAll('⌘', 'Ctrl+');
  }
  if (!values.length) return message;
  return message.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]));
}

export function trackCount(count: number): string {
  if (language === 'zh-CN') return `${count} 首`;
  return `${count} ${count === 1 ? 'track' : 'tracks'}`;
}
