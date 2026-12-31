'use client';

import { ExternalLink, Play } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { AnnotatedSection, Badge, Button, ContextualSaveBar, Field, Input, PageHeader, Select, Switch, toast } from '@/components/ui';
import { SchermataApertura } from '@/components/site/SchermataApertura';
import { formatDateTime, romeDateKey, romeDateTime, romeTime } from '@/lib/dates';
import {
  DEFAULT_SPLASH,
  isSplashActive,
  SPLASH_EFFECT_LABELS,
  SPLASH_EFFECTS,
  SPLASH_PAGES,
  SPLASH_PAGES_LABELS,
  SplashScreen,
} from '@/lib/public/splash';
import { saveSplashAction } from './actions';

const toLocal = (iso: string) => (iso && !Number.isNaN(Date.parse(iso)) ? `${romeDateKey(iso)}T${romeTime(iso)}` : '');
const fromLocal = (v: string) => (v ? romeDateTime(v.slice(0, 10), v.slice(11, 16)).toISOString() : '');

/** Testi pronti per le occasioni più comuni: riempiono solo i testi, date e opzioni restano. */
const MODELLI: { label: string; testi: Pick<SplashScreen, 'eyebrow' | 'title' | 'subtitle' | 'effect'> }[] = [
  { label: 'Capodanno', testi: { effect: 'fuochi', eyebrow: 'Pro Loco Gasperina vi augura buon anno', title: String(new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0)), subtitle: 'A un anno pieno di nuove emozioni' } },
  { label: 'Natale', testi: { effect: 'fuochi', eyebrow: 'Pro Loco Gasperina', title: 'Auguri', subtitle: 'Buon Natale da tutti i volontari' } },
  { label: 'Evento', testi: { effect: 'fuochi', eyebrow: 'Stasera a Gasperina', title: 'Si parte', subtitle: 'Ti aspettiamo in piazza' } },
];

function stato(s: SplashScreen | null): { tone: 'success' | 'info' | 'neutral' | 'warning'; text: string } {
  if (!s) return { tone: 'warning', text: 'Da rifare: il valore salvato non è valido' };
  if (!s.enabled) return { tone: 'neutral', text: 'Spenta' };
  if (isSplashActive(s as SplashScreen | null)) return { tone: 'success', text: `Sul sito ora, fino al ${formatDateTime(s.until)}` };
  if (Date.now() < Date.parse(s.from)) return { tone: 'info', text: `Programmata dal ${formatDateTime(s.from)}` };
  return { tone: 'neutral', text: 'Periodo finito' };
}

/** /admin/sito/schermata: la schermata a tutto schermo per auguri e annunci, con periodo e anteprima. */
export function SchermataClient({ initial }: { initial: SplashScreen | null }) {
  const router = useRouter();
  const base = initial ?? DEFAULT_SPLASH;
  const [form, setForm] = useState<SplashScreen>(base);
  const [saved, setSaved] = useState<SplashScreen | null>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [anteprima, setAnteprima] = useState(0);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const check = useMemo(() => SplashScreen.safeParse(form), [form]);
  const errore = (campo: string) => (check.success ? undefined : check.error.issues.find((i) => i.path[0] === campo)?.message);
  const set = <K extends keyof SplashScreen>(k: K, v: SplashScreen[K]) => setForm((f) => ({ ...f, [k]: v }));
  const st = stato(saved);

  async function save() {
    if (!check.success) return setError(check.error.issues[0]?.message ?? 'Controlla i campi.');
    setSaving(true);
    setError('');
    const res = await saveSplashAction(check.data);
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setSaved(check.data);
    toast.success(check.data.enabled ? 'Schermata salvata: compare sul sito nel periodo scelto' : 'Schermata salvata e spenta');
    router.refresh();
  }

  return (
    <>
      <PageHeader
        title="Schermata d’apertura"
        subtitle="Una schermata a tutto schermo per auguri e annunci (Capodanno, Natale, la sera di un evento). Si chiude con un tocco e sparisce da sola."
      />
      <ContextualSaveBar dirty={dirty} saving={saving} onSave={save} onDiscard={() => (setForm(base), setError(''))} />
      {error && (
        <p role="alert" className="mb-4 rounded-md border border-danger bg-surface p-3 text-body text-danger">
          {error}
        </p>
      )}

      <AnnotatedSection title="Stato" description="L’ora la controlla il telefono di chi visita: la schermata compare e sparisce puntuale, anche con la cache del sito.">
        <div className="flex flex-col gap-3">
          <Badge tone={st.tone} dot>{st.text}</Badge>
          <Switch
            label="Accesa"
            description="Spenta non compare mai, anche dentro il periodo. Ricordati di salvare."
            checked={form.enabled}
            onCheckedChange={(on) => set('enabled', on)}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={Play} onClick={() => setAnteprima((n) => n + 1)} disabled={!check.success}>
              Anteprima di questa bozza
            </Button>
            <a href="/?schermata=anteprima" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-label text-primary underline-offset-2 hover:underline">
              Apri la versione salvata sul sito <ExternalLink size={14} aria-hidden />
            </a>
          </div>
        </div>
      </AnnotatedSection>

      <AnnotatedSection title="Testi" description="Il titolo va in grande: con i fuochi d’artificio sono le scintille a disegnarlo, quindi meglio corto (“2027”, “Auguri”).">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-label text-muted">Modelli:</span>
            {MODELLI.map((m) => (
              <Button key={m.label} size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, ...m.testi }))}>
                {m.label}
              </Button>
            ))}
          </div>
          <Field label="Riga sopra il titolo" error={errore('eyebrow')}>
            <Input value={form.eyebrow} onChange={(e) => set('eyebrow', e.target.value)} placeholder="Pro Loco Gasperina vi augura buon anno" />
          </Field>
          <Field label="Titolo" required error={errore('title')} help={`${form.title.length}/14 caratteri`}>
            <Input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="2027" />
          </Field>
          <Field label="Sottotitolo" error={errore('subtitle')}>
            <Input value={form.subtitle} onChange={(e) => set('subtitle', e.target.value)} placeholder="A un anno pieno di nuove emozioni" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Testo del pulsante" required error={errore('buttonLabel')}>
              <Input value={form.buttonLabel} onChange={(e) => set('buttonLabel', e.target.value)} />
            </Field>
            <Field label="Il pulsante porta a" error={errore('buttonHref')} help="Vuoto: chiude e resta sulla pagina. Altrimenti una pagina del sito, es. /zuccaland">
              <Input value={form.buttonHref} onChange={(e) => set('buttonHref', e.target.value)} placeholder="/eventi" />
            </Field>
          </div>
        </div>
      </AnnotatedSection>

      <AnnotatedSection title="Quando e dove" description={`Ora italiana. Al massimo 31 giorni.`}>
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Dal" required error={errore('from')}>
              <Input type="datetime-local" value={toLocal(form.from)} onChange={(e) => e.target.value && set('from', fromLocal(e.target.value))} />
            </Field>
            <Field label="Al" required error={errore('until')}>
              <Input type="datetime-local" value={toLocal(form.until)} onChange={(e) => e.target.value && set('until', fromLocal(e.target.value))} />
            </Field>
          </div>
          <Field label="Pagine">
            <Select value={form.pages} onValueChange={(v) => set('pages', v as SplashScreen['pages'])} options={SPLASH_PAGES.map((p) => ({ value: p, label: SPLASH_PAGES_LABELS[p] }))} />
          </Field>
          <Switch
            label="A ogni visita"
            description={form.everyVisit ? 'Compare ogni volta che qualcuno apre il sito (non quando passa da una pagina all’altra).' : 'Compare una volta sola per visitatore, finché non chiude il browser.'}
            checked={form.everyVisit}
            onCheckedChange={(on) => set('everyVisit', on)}
          />
        </div>
      </AnnotatedSection>

      <AnnotatedSection title="Aspetto" description="Chi ha attivato “riduci movimento” sul telefono vede il titolo già formato, senza scoppi.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Effetto">
            <Select value={form.effect} onValueChange={(v) => set('effect', v as SplashScreen['effect'])} options={SPLASH_EFFECTS.map((e) => ({ value: e, label: SPLASH_EFFECT_LABELS[e] }))} />
          </Field>
          <Field label="Durata in secondi" error={errore('seconds')} help="Da 5 a 30. Poi si chiude da sola.">
            <Input type="number" min={5} max={30} value={form.seconds} onChange={(e) => set('seconds', Number(e.target.value) || 0)} />
          </Field>
        </div>
      </AnnotatedSection>

      {anteprima > 0 && check.success && <SchermataApertura key={anteprima} splash={check.data} onClose={() => setAnteprima(0)} />}
    </>
  );
}
