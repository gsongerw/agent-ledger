import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'al:theme';

export function applyTheme(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);
  window.dispatchEvent(new Event('al:theme'));
}

export function initTheme() {
  applyTheme((localStorage.getItem(KEY) as ThemePref | null) ?? 'system');
}

export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(() => (localStorage.getItem(KEY) as ThemePref | null) ?? 'system');
  const setPref = useCallback((p: ThemePref) => {
    localStorage.setItem(KEY, p);
    applyTheme(p);
    setPrefState(p);
  }, []);
  return { pref, setPref };
}

/** Re-renders when the effective theme changes (explicit choice or OS preference). */
export function useThemeVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((x) => x + 1);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    window.addEventListener('al:theme', bump);
    mq.addEventListener('change', bump);
    return () => {
      window.removeEventListener('al:theme', bump);
      mq.removeEventListener('change', bump);
    };
  }, []);
  return v;
}
