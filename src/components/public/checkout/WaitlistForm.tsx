'use client';

import { CheckCircle2, Mail, Phone, User, Users } from 'lucide-react';
import { useState } from 'react';
import { Field } from '@/components/ui';
import { WAITLIST_CONSENT_TEXT, type WaitlistSession } from '@/modules/waitlist/rules';
import { joinWaitlistAction } from '@/server/public/waitlist-actions';
import { card, PublicCheckbox, PublicInput, SectionTitle } from './parts';

const ANY = '';

/**
 * Iscrizione alla lista d'attesa (modulo waitlist) sotto la pagina d'acquisto esaurita. Non parte
 * nessuna email: la conferma è solo a schermo e lo staff ricontatta a mano.
 */
export function WaitlistForm({ edition, sessions, maxPeople, intro }: { edition: string; sessions: WaitlistSession[]; maxPeople: number; intro: string }) {
  const [form, setForm] = useState({ sessionId: sessions.length === 1 ? sessions[0].id : ANY, name: '', email: '', phone: '', people: '2', message: '', consent: false, website: '' });
  const [state, setState] = useState<{ status: 'idle' | 'busy' | 'done' | 'error'; message?: string }>({ status: 'idle' });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.consent) return setState({ status: 'error', message: 'Per iscriverti serve il consenso.' });
    setState({ status: 'busy' });
    const res = await joinWaitlistAction({
      edition,
      sessionId: form.sessionId || null,
      name: form.name,
      email: form.email,
      phone: form.phone,
      people: Number(form.people),
      message: form.message || null,
      consent: true,
      website: form.website,
    });
    setState(res.ok ? { status: 'done' } : { status: 'error', message: res.error });
  }

  return (
    <section id="lista-attesa" className={`${card} mx-auto mt-6 max-w-2xl scroll-mt-28 p-4 sm:p-6`} aria-labelledby="titolo-attesa">
      <SectionTitle id="titolo-attesa" emoji="⏳" title="Lista d’attesa" hint={intro} />
      {state.status === 'done' ? (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-[var(--ev-softer)] px-4 py-3 text-pub-base font-semibold text-[var(--ev-ink)]">
          <CheckCircle2 size={22} aria-hidden className="mt-0.5 shrink-0 text-success" />
          Sei in lista! Se si libera un posto ti contattiamo noi al numero o all’email che ci hai lasciato.
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 [&_label]:text-pub-sm [&_label]:font-semibold">
          {sessions.length > 1 && (
            <Field label="Per quale data?">
              <select
                value={form.sessionId}
                onChange={(e) => set({ sessionId: e.target.value })}
                className="h-12 w-full rounded-xl border-2 border-[var(--ev-border)] bg-[var(--ev-softer)] px-4 text-[16px] text-fg outline-none focus:border-[var(--ev-accent)] focus:bg-white focus:ring-4 focus:ring-[var(--ev-glow)]"
              >
                <option value={ANY}>Va bene qualsiasi data</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Nome e cognome" required>
            <PublicInput icon={User} autoComplete="name" placeholder="Mario Rossi" value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cellulare" required help="Ti chiamiamo qui se si libera un posto.">
              <PublicInput icon={Phone} type="tel" inputMode="tel" autoComplete="tel" placeholder="+39 …" value={form.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} />
            </Field>
            <Field label="Email" required>
              <PublicInput icon={Mail} type="email" inputMode="email" autoComplete="email" placeholder="nome@esempio.it" value={form.email} onChange={(e) => set({ email: e.target.value })} maxLength={200} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field label="Quante persone?" required>
              <PublicInput icon={Users} type="number" inputMode="numeric" min={1} max={maxPeople} value={form.people} onChange={(e) => set({ people: e.target.value })} />
            </Field>
            <Field label="Vuoi dirci qualcosa?" help="Facoltativo, es. quanti bambini.">
              <PublicInput value={form.message} onChange={(e) => set({ message: e.target.value })} maxLength={300} />
            </Field>
          </div>
          {/* Campo trappola per i bot: invisibile alle persone. */}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={form.website} onChange={(e) => set({ website: e.target.value })} />
          <PublicCheckbox
            checked={form.consent}
            onCheckedChange={(c) => set({ consent: c })}
            label={
              <>
                {WAITLIST_CONSENT_TEXT}{' '}
                <a href="/privacy" target="_blank" className="font-semibold text-primary underline underline-offset-2">
                  Informativa privacy
                </a>
              </>
            }
          />
          <button
            type="submit"
            disabled={state.status === 'busy'}
            className="inline-flex min-h-12 items-center justify-center rounded-full bg-primary px-6 text-pub-base font-bold text-primary-fg shadow-sm hover:bg-primary-hover disabled:opacity-60"
          >
            {state.status === 'busy' ? 'Un attimo…' : 'Mettimi in lista d’attesa'}
          </button>
          {state.status === 'error' && (
            <p role="alert" className="text-center text-pub-sm font-semibold text-danger">
              {state.message}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
