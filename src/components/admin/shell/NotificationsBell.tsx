'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buttonVariants, cn, focusRing, Popover, PopoverContent, PopoverTrigger } from '@/components/ui';
import { formatRelative } from '@/lib/dates';
import type { NewsItem } from '@/server/admin/news';
import type { TodoSummary } from '@/server/admin/todo';
import { NEWS_ICONS, TODO_ICONS } from './todo-icons';

const SEEN_KEY = 'pl-admin-novita-viste';
// Ogni quanto ricaricare le novità con la scheda visibile: 5 minuti col boost, 30 senza. Con la scheda in
// secondo piano mai: una scheda admin dimenticata aperta teneva sveglio Neon tutto il giorno.
const REFRESH_BOOST_MS = 5 * 60_000;
const REFRESH_SAVE_MS = 30 * 60_000;

/**
 * Campanella della barra in alto, in due parti: "Da fare" (numero rosso, dal server a ogni pagina)
 * e "Novità" degli ultimi 7 giorni (caricate a parte, solo un pallino per quelle non ancora viste;
 * l'ultima apertura resta nel browser).
 */
export function NotificationsBell({ todo }: { todo: TodoSummary }) {
  const [tab, setTab] = useState<'todo' | 'news'>('todo');
  const [news, setNews] = useState<NewsItem[] | null>(null);
  // Sul server non c'è localStorage: finché le novità non arrivano (solo nel browser) non cambia nulla a video.
  const [seenAt, setSeenAt] = useState<string | null>(() => (typeof window === 'undefined' ? null : localStorage.getItem(SEEN_KEY)));

  const [boost, setBoost] = useState(false);
  const lastLoad = useRef(0);
  const load = useCallback(() => {
    lastLoad.current = Date.now();
    fetch('/api/admin/novita', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: NewsItem[]; boost?: boolean } | null) => {
        setNews(d?.items ?? []);
        setBoost(!!d?.boost);
      })
      .catch(() => setNews([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const every = boost ? REFRESH_BOOST_MS : REFRESH_SAVE_MS;
    const due = () => document.visibilityState === 'visible' && Date.now() - lastLoad.current >= every && load();
    const t = setInterval(due, 60_000);
    document.addEventListener('visibilitychange', due);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', due);
    };
  }, [boost, load]);

  const unseen = (news ?? []).filter((n) => !seenAt || n.at > seenAt).length;

  function onOpenChange(open: boolean) {
    if (open) {
      if (todo.total === 0 && unseen > 0) setTab('news');
      return;
    }
    // Chiudendo, le novità mostrate diventano "viste".
    if (tab === 'news' && news?.length) {
      const latest = news[0].at;
      localStorage.setItem(SEEN_KEY, latest);
      setSeenAt(latest);
    }
  }

  const label = [todo.total > 0 && `Da fare: ${todo.total}`, unseen > 0 && `${unseen} novità`].filter(Boolean).join(', ') || 'Notifiche';

  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger aria-label={label} className={cn(buttonVariants({ variant: 'ghost', size: 'icon-md' }), 'relative')}>
        <Bell size={20} aria-hidden />
        {todo.total > 0 ? (
          <span aria-hidden className="pointer-events-none absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 font-semibold text-surface tabular-nums">
            {todo.total > 99 ? '99+' : todo.total}
          </span>
        ) : unseen > 0 ? (
          <span aria-hidden className="pointer-events-none absolute top-1 right-1 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary" />
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1rem))] p-0">
        <div role="tablist" aria-label="Notifiche" className="flex gap-1 border-b border-border px-2 pt-2">
          {(
            [
              ['todo', 'Da fare', todo.total],
              ['news', 'Novità', unseen],
            ] as const
          ).map(([key, text, n]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                '-mb-px flex items-center gap-1.5 rounded-t-md border-b-2 px-3 py-2 text-body',
                tab === key ? 'border-primary font-semibold text-fg' : 'border-transparent text-muted hover:text-fg',
                focusRing,
              )}
            >
              {text}
              {n > 0 && (
                <span className={cn('rounded-full px-1.5 text-caption tabular-nums', key === 'todo' ? 'bg-danger-bg text-danger' : 'bg-surface-sunken text-muted')}>{n}</span>
              )}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="max-h-[70vh] overflow-y-auto">
          {tab === 'todo' ? (
            todo.items.length === 0 ? (
              <p className="px-4 py-6 text-center text-body text-muted">Niente da fare. Ottimo lavoro.</p>
            ) : (
              <ul className="p-1">
                {todo.items.map((item) => {
                  const Icon = TODO_ICONS[item.icon];
                  return (
                    <li key={item.key}>
                      <Link href={item.href} className={cn('flex items-start gap-3 rounded-md px-3 py-2.5 text-body hover:bg-surface-sunken', focusRing)}>
                        <Icon size={16} aria-hidden className={cn('mt-0.5 shrink-0', item.urgent ? 'text-danger' : 'text-muted')} />
                        <span className={cn('flex-1', item.urgent && 'text-danger')}>{item.text}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )
          ) : news === null ? (
            <p className="px-4 py-6 text-center text-body text-muted">Caricamento…</p>
          ) : news.length === 0 ? (
            <p className="px-4 py-6 text-center text-body text-muted">Nessuna novità negli ultimi 7 giorni.</p>
          ) : (
            <ul className="p-1">
              {news.map((n) => {
                const Icon = NEWS_ICONS[n.kind];
                const fresh = !seenAt || n.at > seenAt;
                return (
                  <li key={n.id}>
                    <Link href={n.href} className={cn('flex items-start gap-3 rounded-md px-3 py-2.5 text-body hover:bg-surface-sunken', focusRing)}>
                      <Icon size={16} aria-hidden className="mt-0.5 shrink-0 text-muted" />
                      <span className="min-w-0 flex-1">
                        <span className={cn('block', fresh ? 'font-medium text-fg' : 'text-muted')}>{n.text}</span>
                        <span className="block text-caption text-subtle">{formatRelative(n.at)}</span>
                      </span>
                      {fresh && <span aria-label="Nuova" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
