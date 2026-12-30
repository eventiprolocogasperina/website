'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { hideNoticeOn, isNoticeActive, type SiteNotice } from '@/lib/public/site-notice';

const COLORS: Record<SiteNotice['tone'], { bg: string; fg: string }> = {
  info: { bg: '#1d4ed8', fg: '#ffffff' },
  warning: { bg: '#f0ba3a', fg: '#1a1200' },
  danger: { bg: '#b91c1c', fg: '#ffffff' },
};

const noop = () => () => {};

/** Riga in cima al sito con l'avviso rapido (Mini App Telegram › Crea › Avviso). Sparisce alla scadenza. */
export function SiteNoticeBar({ notice }: { notice: SiteNotice | null }) {
  const pathname = usePathname();
  // L'ora si controlla nel browser: la pagina può stare in cache più a lungo dell'avviso.
  // Al minuto (valore stabile tra un render e l'altro); null sul server, così non c'è differenza di idratazione.
  const minute = useSyncExternalStore(noop, () => Math.floor(Date.now() / 60_000), () => null);
  const now = minute === null ? null : minute * 60_000;
  if (now === null || !isNoticeActive(notice, now) || hideNoticeOn(pathname)) return null;
  const c = COLORS[notice.tone];
  const style = { display: 'block', background: c.bg, color: c.fg, padding: '0.6rem 1rem', textAlign: 'center' as const, fontWeight: 600, fontSize: '0.95rem', lineHeight: 1.35, position: 'relative' as const, zIndex: 60 };
  return notice.href ? (
    <Link href={notice.href} style={{ ...style, textDecoration: 'none' }} role="status">
      {notice.text} <span aria-hidden>→</span>
    </Link>
  ) : (
    <div style={style} role="status">
      {notice.text}
    </div>
  );
}
