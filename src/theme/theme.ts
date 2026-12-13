/**
 * Light and dark theme for the app pages (viewer, organization, invitation).
 *
 * The choice is stored in localStorage (vm.theme); the first visit follows the system
 * setting (prefers-color-scheme). The theme is set as data-theme on <html>, where
 * global.css switches the colour tokens.
 */

import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';

const KEY = 'vm.theme';
const listeners = new Set<() => void>();

function initial(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Storage blocked: fall through to the system setting.
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
  return 'dark';
}

let current: Theme = initial();
apply(current);

function apply(theme: Theme) {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(theme: Theme) {
  if (theme === current) return;
  current = theme;
  apply(theme);
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Not saved; the theme still applies to this tab.
  }
  for (const l of listeners) l();
}

export function toggleTheme() {
  setTheme(current === 'dark' ? 'light' : 'dark');
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, getTheme);
}

/** 3D scene background per theme (matches --bg-canvas in global.css). */
export const SCENE_BACKGROUND: Record<Theme, number> = {
  dark: 0x0b1622,
  light: 0xe9eef4,
};
