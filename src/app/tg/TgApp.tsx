'use client';

import { CalendarCheck, ListTodo, PlusCircle, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { TgToday } from '@/lib/telegram-app/types';
import { Crea } from './screens/Crea';
import { DaFare } from './screens/DaFare';
import { Cerca } from './screens/Cerca';
import { Oggi } from './screens/Oggi';
import { api, ApiError, initData, waitForWebApp } from './telegram';
import { ToastProvider } from './ui';
import './tg.css';

type Tab = 'oggi' | 'da-fare' | 'cerca' | 'crea';

const TABS: Array<{ id: Tab; label: string; Icon: typeof Search }> = [
  { id: 'oggi', label: 'Oggi', Icon: CalendarCheck },
  { id: 'da-fare', label: 'Da fare', Icon: ListTodo },
  { id: 'cerca', label: 'Cerca', Icon: Search },
  { id: 'crea', label: 'Crea', Icon: PlusCircle },
];

type Boot = { state: 'loading' } | { state: 'outside' } | { state: 'error'; message: string; telegramUserId?: number | null; notLinked?: boolean } | { state: 'ready'; today: TgToday };

/** Guscio della Mini App: controlla chi la apre, poi quattro schede in basso come un'app. */
export function TgApp() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const [tab, setTab] = useState<Tab>('oggi');
  const [todoCount, setTodoCount] = useState(0);

  const load = useCallback(async () => {
    try {
      setBoot({ state: 'ready', today: await api<TgToday>('oggi') });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && !initData()) setBoot({ state: 'outside' });
      else setBoot({ state: 'error', message: e instanceof Error ? e.message : 'Errore', telegramUserId: e instanceof ApiError ? e.payload.telegramUserId : null, notLinked: e instanceof ApiError && !!e.payload.notLinked });
    }
  }, []);

  useEffect(() => {
    (async () => {
      const app = await waitForWebApp();
      try {
        app?.ready();
        app?.expand();
        app?.disableVerticalSwipes?.();
      } catch {
        /* versioni vecchie */
      }
      await load();
    })();
  }, [load]);

  if (boot.state !== 'ready') return <BootScreen boot={boot} retry={load} />;

  return (
    <ToastProvider>
      <div className="tg">
        <div className="tg-scroll">
          {tab === 'oggi' && <Oggi initial={boot.today} />}
          {tab === 'da-fare' && <DaFare onCount={setTodoCount} />}
          {tab === 'cerca' && <Cerca perms={boot.today.me.perms} />}
          {tab === 'crea' && <Crea perms={boot.today.me.perms} />}
        </div>
        <nav className="tg-tabs" aria-label="Sezioni">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} type="button" className="tg-tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              <Icon size={22} aria-hidden />
              {label}
              {id === 'da-fare' && todoCount > 0 && <span className="dot">{todoCount > 99 ? '99+' : todoCount}</span>}
            </button>
          ))}
        </nav>
      </div>
    </ToastProvider>
  );
}

function BootScreen({ boot, retry }: { boot: Exclude<Boot, { state: 'ready' }>; retry: () => void }) {
  return (
    <div className="tg">
      <div className="tg-scroll" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {boot.state === 'loading' ? (
          <>
            <div className="tg-skel" />
            <div className="tg-skel" />
            <div className="tg-skel" />
          </>
        ) : boot.state === 'outside' ? (
          <div className="tg-card tg-pad" style={{ textAlign: 'center' }}>
            <h1 style={{ fontSize: 20, margin: '0 0 8px' }}>App della Pro Loco</h1>
            <p className="tg-hint">Si apre da Telegram: nella chat con il bot della Pro Loco tocca il pulsante <b>App</b> in basso a sinistra.</p>
          </div>
        ) : boot.notLinked ? (
          <div className="tg-card tg-pad">
            <h1 style={{ fontSize: 20, margin: '0 0 8px' }}>Non sei ancora collegato</h1>
            <p className="tg-hint">Chi gestisce il sito deve collegare il tuo Telegram al tuo utente dell’admin: Sistema › Notifiche › Persone collegate, con questo ID:</p>
            <p style={{ fontSize: 24, fontWeight: 700, margin: '12px 0', fontVariantNumeric: 'tabular-nums', userSelect: 'all' }}>{boot.telegramUserId ?? '?'}</p>
            <button type="button" className="tg-btn big" onClick={retry}>
              Riprova
            </button>
          </div>
        ) : (
          <div className="tg-card tg-pad">
            <p style={{ marginTop: 0 }}>{boot.message}</p>
            <button type="button" className="tg-btn big" onClick={retry}>
              Riprova
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
