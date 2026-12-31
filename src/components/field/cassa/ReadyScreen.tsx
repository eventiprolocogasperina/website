'use client';

import { Volume2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { screenId, useHeartbeat } from './useHeartbeat';

type Entry = { number: number; department: string; calledAt: string };
type Data = { title: string; ready: Entry[]; sound: boolean; voice: boolean; phrases?: string[]; reload: string[]; closed?: boolean };

const REFRESH_MS = 4000;
/** Il numero appena chiamato resta evidenziato per 12 secondi. */
const FLASH_MS = 12_000;
const RELOAD_GRACE_MS = 15_000;
/** Ogni frase resta a schermo 9 secondi. */
const PHRASE_MS = 9000;

/** Animazioni delle frasi: entrata morbida e un'icona che dondola. Ferme con «riduci movimento». */
const PHRASE_CSS = `
@keyframes pl-phrase-in { 0% { opacity: 0; transform: translateY(24px) scale(.97); filter: blur(4px); } 100% { opacity: 1; transform: none; filter: none; } }
@keyframes pl-bob { 0%, 100% { transform: translateY(0) rotate(-4deg); } 50% { transform: translateY(-10px) rotate(4deg); } }
@keyframes pl-dots { 0%, 80%, 100% { opacity: .25; transform: scale(.8); } 40% { opacity: 1; transform: scale(1); } }
.pl-phrase { animation: pl-phrase-in .9s cubic-bezier(.2,.7,.2,1) both; }
.pl-bob { display: inline-block; animation: pl-bob 2.8s ease-in-out infinite; }
.pl-dot { animation: pl-dots 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .pl-phrase, .pl-bob, .pl-dot { animation: none; } }
`;

/** Separa l'emoji finale (se c'è) dal testo, per farla dondolare a parte. */
function splitEmoji(text: string): [string, string] {
  const m = text.match(/^(.*?)\s*(\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f]*)$/u);
  return m ? [m[1]!, m[2]!] : [text, ''];
}

/** Frasi che girano durante l'attesa, una alla volta, con una dissolvenza. */
function Phrases({ phrases, big }: { phrases: string[]; big: boolean }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (phrases.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % phrases.length), PHRASE_MS);
    return () => clearInterval(t);
  }, [phrases.length]);
  if (!phrases.length) return null;
  const [text, emoji] = splitEmoji(phrases[i % phrases.length]!);
  return (
    <div className={big ? 'flex flex-col items-center gap-8 text-center' : 'flex flex-col gap-4'}>
      <p key={i} className={`pl-phrase font-semibold text-balance ${big ? 'max-w-5xl text-[3.25rem] leading-tight' : 'text-[2rem] leading-snug'}`}>
        {text} {emoji && <span className="pl-bob">{emoji}</span>}
      </p>
      <span aria-hidden className={`flex gap-3 ${big ? 'justify-center' : ''}`}>
        {[0, 1, 2].map((d) => (
          <span key={d} className="pl-dot h-3 w-3 rounded-full bg-primary" style={{ animationDelay: `${d * 0.2}s` }} />
        ))}
      </span>
    </div>
  );
}

const keyOf = (e: Entry) => `${e.number}|${e.department}|${e.calledAt}`;

/** «Din-don» generato dal browser: nessun file audio da scaricare. */
function chime(ctx: AudioContext) {
  const tone = (freq: number, start: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
    gain.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(ctx.currentTime + start);
    osc.stop(ctx.currentTime + start + 1);
  };
  tone(880, 0);
  tone(660, 0.45);
}

function speak(text: string) {
  if (typeof speechSynthesis === 'undefined') return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'it-IT';
  const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('it'));
  if (voice) u.voice = voice;
  u.rate = 0.9;
  speechSynthesis.speak(u);
}

/**
 * Schermo «Pronti» (§12.2): il numero appena chiamato in grande e gli altri chiamati sotto, solo
 * numeri. Si aggiorna ogni 4 secondi. Aperto dal link dell'admin (`tvKey`) è il TV dell'eliminacode:
 * un tocco su «Avvia lo schermo» sblocca l'audio (i browser lo chiedono), tiene acceso lo schermo
 * e manda il segnale «sono vivo» alla pagina Cassa › Schermi.
 */
export function ReadyScreen({ slug, initial, tvKey, demo }: { slug: string; initial: Data; tvKey: string | null; /** Pagina di prova: i dati arrivano da qui, niente rete. */ demo?: Data }) {
  const [data, setData] = useState(initial);
  const [stale, setStale] = useState(false);
  const [started, setStarted] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const [wakeLock, setWakeLock] = useState(false);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [id] = useState(() => (tvKey && typeof window !== 'undefined' ? screenId(`pronti:${slug}`) : null));
  const audio = useRef<AudioContext | null>(null);
  const seen = useRef(new Set(initial.ready.map(keyOf)));
  const queue = useRef<Entry[]>([]);
  const speaking = useRef(false);
  const lock = useRef<{ release: () => Promise<void> } | null>(null);
  const mountedAt = useRef(0);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);
  const settings = useRef({ sound: initial.sound, voice: initial.voice, multi: false });

  const departments = useMemo(() => [...new Set(data.ready.map((r) => r.department))], [data.ready]);
  useEffect(() => {
    settings.current = { sound: data.sound, voice: data.voice, multi: departments.length > 1 };
  });
  const ordered = useMemo(() => [...data.ready].sort((a, b) => (a.calledAt < b.calledAt ? 1 : -1)), [data.ready]);
  const current = ordered[0] ?? null;
  const phrases = data.phrases ?? [];
  const others = ordered.slice(1);

  // Annunci uno dopo l'altro: din-don e, se attiva, la voce.
  const announce = useCallback(async () => {
    if (speaking.current) return;
    speaking.current = true;
    while (queue.current.length) {
      const e = queue.current.shift()!;
      setFlashKey(keyOf(e));
      if (audio.current && settings.current.sound) chime(audio.current);
      if (settings.current.voice) {
        await new Promise((r) => setTimeout(r, 1200));
        speak(`Numero ${e.number}${settings.current.multi && e.department ? `, ${e.department}` : ''}`);
      }
      await new Promise((r) => setTimeout(r, 3500));
    }
    speaking.current = false;
  }, []);

  const primed = useRef(!demo);
  const apply = useCallback(
    (next: Data) => {
      setData(next);
      // Prova: i numeri già chiamati quando si apre la scheda non si annunciano di nuovo.
      if (!primed.current) {
        primed.current = true;
        for (const e of next.ready) seen.current.add(keyOf(e));
        return;
      }
      const fresh = next.ready.filter((e) => !seen.current.has(keyOf(e))).sort((a, b) => (a.calledAt < b.calledAt ? -1 : 1));
      for (const e of next.ready) seen.current.add(keyOf(e));
      if (fresh.length) {
        queue.current.push(...fresh);
        void announce();
      }
      if (id && next.reload.includes(id) && Date.now() - mountedAt.current > RELOAD_GRACE_MS) location.reload();
    },
    [id, announce],
  );

  useEffect(() => {
    if (demo) apply(demo);
  }, [demo, apply]);

  // Edizione conclusa: il TV si scollega (niente più richieste) e lascia spegnere lo schermo.
  const closed = !!data.closed;
  useEffect(() => {
    if (!closed) return;
    void lock.current?.release().catch(() => {});
    lock.current = null;
  }, [closed]);

  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), 15_000);
    if (demo || closed) return () => clearInterval(clock);
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/cassa/pronti/${slug}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        apply((await res.json()) as Data);
        setStale(false);
      } catch {
        setStale(true);
      }
    }, REFRESH_MS);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [slug, apply, demo, closed]);

  useEffect(() => {
    if (!flashKey) return;
    const t = setTimeout(() => setFlashKey(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flashKey]);

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (e: 'release', f: () => void) => void }> } };
      if (!nav.wakeLock) return;
      const l = await nav.wakeLock.request('screen');
      lock.current = l;
      setWakeLock(true);
      l.addEventListener('release', () => setWakeLock(false));
    } catch {
      setWakeLock(false);
    }
  }, []);

  // Il blocco dello schermo cade quando la pagina va in secondo piano: si richiede al ritorno.
  useEffect(() => {
    if (!started || closed) return;
    const onVisible = () => document.visibilityState === 'visible' && void requestWakeLock();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [started, closed, requestWakeLock]);

  async function start() {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audio.current = new Ctx();
      await audio.current.resume();
      chime(audio.current);
      setAudioOn(audio.current.state === 'running');
      audio.current.addEventListener('statechange', () => setAudioOn(audio.current?.state === 'running'));
    } catch {
      setAudioOn(false);
    }
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.getVoices();
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      // alcuni TV non lo permettono: va bene lo stesso
    }
    await requestWakeLock();
    setStarted(true);
  }

  useHeartbeat({
    url: tvKey && !closed ? `/api/cassa/pronti/${slug}/schermo` : null,
    id,
    kind: 'pronti',
    label: id ? `TV Pronti ${id.slice(0, 4).toUpperCase()}` : 'TV Pronti',
    state: { showing: current?.number ?? null, audio: started && audioOn && data.sound, wakeLock },
    important: `${started}|${audioOn}|${wakeLock}|${current?.number ?? ''}`,
    extra: { key: tvKey },
    onReload: () => location.reload(),
    onClosed: () => setData((d) => ({ ...d, ready: [], closed: true })),
  });

  if (closed) {
    return (
      <div className="ui-root flex min-h-dvh flex-col items-center justify-center gap-6 bg-bg p-6 text-center text-fg">
        <h1 className="text-[2.5rem] font-black">{data.title}</h1>
        <p className="text-[4rem] leading-tight font-black">Grazie e arrivederci!</p>
        <p className="max-w-3xl text-[1.75rem] leading-snug text-muted">Il servizio è terminato. Questo schermo è scollegato e si può spegnere.</p>
      </div>
    );
  }

  return (
    <div className="ui-root flex min-h-dvh flex-col bg-bg p-6 text-fg">
      <style>{PHRASE_CSS}</style>
      <header className="mb-4 flex items-baseline justify-between gap-4">
        <h1 className="text-[2.5rem] font-black">{data.title}</h1>
        <p className="text-[2rem] font-semibold tabular-nums text-muted">{now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</p>
      </header>

      {!current ? (
        <div className="m-auto">{phrases.length ? <Phrases phrases={phrases} big /> : <p className="text-center text-[2.5rem] text-muted">Nessun numero chiamato in questo momento</p>}</div>
      ) : (
        <main className="grid flex-1 gap-6 lg:grid-cols-[3fr_2fr]">
          <section aria-live="assertive" aria-label="Numero chiamato" className={`flex flex-col items-center justify-center rounded-3xl p-6 text-center transition-colors ${flashKey === keyOf(current) ? 'animate-pulse bg-success text-white' : 'bg-success-bg text-success'}`}>
            <p className="text-[2.5rem] font-semibold">Ritira il numero</p>
            <p className="text-[min(40vh,22rem)] leading-none font-black tabular-nums">{current.number}</p>
            {departments.length > 1 && current.department && <p className="text-[2.5rem] font-semibold">{current.department}</p>}
          </section>
          <section aria-label="Altri numeri chiamati" className="flex flex-col">
            <h2 className="mb-4 text-[2rem] font-semibold text-muted">Chiamati</h2>
            {others.length === 0 ? (
              <p className="text-[1.75rem] text-muted">—</p>
            ) : (
              <ul className="flex flex-wrap gap-4">
                {others.map((r) => (
                  <li key={keyOf(r)} className={`min-w-32 rounded-2xl px-6 py-4 text-center text-[4rem] leading-none font-black tabular-nums ${flashKey === keyOf(r) ? 'animate-pulse bg-success text-white' : 'bg-surface text-fg'}`}>
                    {r.number}
                    {departments.length > 1 && r.department && <span className="mt-1 block text-[1.25rem] font-semibold text-muted">{r.department}</span>}
                  </li>
                ))}
              </ul>
            )}
            {phrases.length > 0 && (
              <div className="mt-auto rounded-3xl bg-surface p-6 pt-8">
                <Phrases phrases={phrases} big={false} />
              </div>
            )}
          </section>
        </main>
      )}

      {stale && <p className="fixed right-4 bottom-4 text-label text-muted">Aggiornamento in pausa: controllo la rete…</p>}

      {(tvKey || demo) && !started && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-bg/95 p-6 text-center">
          <p className="max-w-xl text-[1.75rem]">Tocca il pulsante per accendere il suono e tenere lo schermo sempre acceso.</p>
          <button type="button" onClick={start} autoFocus className="flex items-center gap-3 rounded-3xl bg-primary px-10 py-6 text-[2.5rem] font-black text-primary-fg">
            <Volume2 size={48} aria-hidden /> Avvia lo schermo
          </button>
        </div>
      )}
    </div>
  );
}
