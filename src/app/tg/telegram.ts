'use client';

// Il poco del Telegram.WebApp che serve alla Mini App, con ripieghi per il browser normale
// (anteprima in sviluppo con TG_APP_DEV_USER_ID).

type WebApp = {
  initData: string;
  ready(): void;
  expand(): void;
  colorScheme?: 'light' | 'dark';
  showConfirm?(message: string, cb: (ok: boolean) => void): void;
  showAlert?(message: string, cb?: () => void): void;
  openLink?(url: string): void;
  HapticFeedback?: { notificationOccurred(kind: 'success' | 'error' | 'warning'): void; impactOccurred(kind: 'light' | 'medium'): void };
  disableVerticalSwipes?(): void;
  isVersionAtLeast?(v: string): boolean;
};

export function webApp(): WebApp | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp ?? null;
}

/** initData dalla libreria di Telegram o, se non è ancora caricata, dal frammento #tgWebAppData=… dell'URL. */
export function initData(): string {
  const fromApp = webApp()?.initData;
  if (fromApp) return fromApp;
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppData') ?? '';
}

/** Aspetta la libreria di Telegram (caricata dopo la pagina) fino a qualche secondo. */
export async function waitForWebApp(timeoutMs = 3000): Promise<WebApp | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const app = webApp();
    if (app) return app;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

export function confirmAsk(message: string): Promise<boolean> {
  const app = webApp();
  if (app?.initData && app.showConfirm && app.isVersionAtLeast?.('6.2')) return new Promise((resolve) => app.showConfirm!(message, resolve));
  return Promise.resolve(window.confirm(message));
}

export function haptic(kind: 'success' | 'error' | 'warning' | 'tap') {
  const h = webApp()?.HapticFeedback;
  try {
    if (kind === 'tap') h?.impactOccurred('light');
    else h?.notificationOccurred(kind);
  } catch {
    /* versioni vecchie di Telegram */
  }
}

export function openExternal(url: string) {
  const app = webApp();
  if (app?.initData && app.openLink) app.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload: { telegramUserId?: number | null; notLinked?: boolean } = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: 'GET' | 'POST'; json?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Telegram-Init-Data': initData() };
  let body: BodyInit | undefined;
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  } else if (init.form) body = init.form;
  const res = await fetch(`/api/tg/${path}`, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? 'Qualcosa non è andato.', res.status, data);
  return data as T;
}
