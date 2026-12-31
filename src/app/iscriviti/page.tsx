'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { applyMembershipAction, taxCodeAction } from '@/server/public/soci-actions';
import { PageHero, V3Page } from '@/components/site/ui';

interface FormData {
  nome: string;
  cognome: string;
  luogoNascita: string;
  provNascita: string;
  dataNascita: string;
  residenza: string;
  provResidenza: string;
  cap: string;
  indirizzo: string;
  civico: string;
  codiceFiscale: string;
  cellulare: string;
  email: string;
  tipoSocio: 'ordinario' | 'sostenitore';
  quotaSostenitore: string;
  tesseraCartacea: boolean;
  pagamento: 'online' | 'cash';
  statuto: boolean;
  privacy: boolean;
  genitoreNome: string;
  sesso: '' | 'M' | 'F';
  genitoreEmail: string;
}

/** Minorenne oggi, dalla data di nascita AAAA-MM-GG. */
const isMinor = (d: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, g] = d.split('-').map(Number);
  return `${y + 18}-${String(m).padStart(2, '0')}-${String(g).padStart(2, '0')}` > new Date().toISOString().slice(0, 10);
};

const initialForm: FormData = {
  nome: '', cognome: '', luogoNascita: '', provNascita: '', dataNascita: '',
  residenza: '', provResidenza: '', cap: '', indirizzo: '', civico: '',
  codiceFiscale: '', cellulare: '', email: '',
  tipoSocio: 'ordinario', quotaSostenitore: '',
  tesseraCartacea: false, pagamento: 'online',
  statuto: false, privacy: false,
  genitoreNome: '', genitoreEmail: '', sesso: '',
};

export default function IscrivitiPage() {
  const router = useRouter();
  const [form, setForm] = useState<FormData>(initialForm);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleChange = (field: keyof FormData) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  // Codice fiscale calcolato dai dati anagrafici: si compila da solo se il campo è vuoto (o era già
  // calcolato) e resta modificabile, perché per le omocodie il codice vero può essere diverso.
  const [cfAuto, setCfAuto] = useState('');
  const [cfNote, setCfNote] = useState('');
  const calcolaCf = async (force: boolean) => {
    if (!form.sesso || !form.nome.trim() || !form.cognome.trim() || !form.luogoNascita.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(form.dataNascita)) {
      if (force) setCfNote('Per calcolarlo servono nome, cognome, sesso, luogo e data di nascita.');
      return;
    }
    if (!force && form.codiceFiscale && form.codiceFiscale !== cfAuto) return;
    const res = await taxCodeAction({ firstName: form.nome, lastName: form.cognome, birthDate: form.dataNascita, birthPlace: form.luogoNascita, birthProvince: form.provNascita, sex: form.sesso });
    if (res.ok) {
      setForm((f) => ({ ...f, codiceFiscale: res.data.code }));
      setCfAuto(res.data.code);
      setCfNote('Calcolato dai tuoi dati: controlla che sia uguale a quello della tessera sanitaria.');
    } else if (force) setCfNote(res.error);
  };
  useEffect(() => {
    const t = setTimeout(() => void calcolaCf(false), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ricalcola solo quando cambiano i dati anagrafici
  }, [form.nome, form.cognome, form.sesso, form.luogoNascita, form.provNascita, form.dataNascita]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.nome.trim()) e.nome = 'Richiesto';
    if (!form.cognome.trim()) e.cognome = 'Richiesto';
    if (!form.luogoNascita.trim()) e.luogoNascita = 'Richiesto';
    if (!form.dataNascita) e.dataNascita = 'Richiesto';
    if (!form.residenza.trim()) e.residenza = 'Richiesto';
    if (!form.indirizzo.trim()) e.indirizzo = 'Richiesto';
    if (!form.codiceFiscale.trim()) e.codiceFiscale = 'Richiesto';
    else if (!/^[A-Za-z]{6}\d{2}[A-Za-z]\d{2}[A-Za-z]\d{3}[A-Za-z]$/.test(form.codiceFiscale.trim()))
      e.codiceFiscale = 'Codice fiscale non valido';
    if (!form.cellulare.trim()) e.cellulare = 'Richiesto';
    if (!form.email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) e.email = 'Email non valida';
    if (isMinor(form.dataNascita)) {
      if (form.genitoreNome.trim().length < 3) e.genitoreNome = 'Richiesto';
      if (!form.genitoreEmail.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) e.genitoreEmail = 'Email non valida';
    }
    if (!form.statuto) e.statuto = 'Accettazione richiesta';
    if (!form.privacy) e.privacy = 'Consenso richiesto';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setApiError('');
    if (!validate()) return;

    setLoading(true);
    const res = await applyMembershipAction({
      firstName: form.nome, lastName: form.cognome, birthPlace: form.luogoNascita, birthProvince: form.provNascita,
      birthDate: form.dataNascita, taxCode: form.codiceFiscale, city: form.residenza, province: form.provResidenza,
      postalCode: form.cap, address: form.indirizzo, streetNumber: form.civico, phone: form.cellulare, email: form.email,
      memberType: form.tipoSocio, extraEuro: form.tipoSocio === 'sostenitore' && form.quotaSostenitore ? Number(form.quotaSostenitore) : null,
      wantsPaperCard: form.tesseraCartacea, payment: form.pagamento, statute: form.statuto as true, privacy: form.privacy as true,
      guardianName: isMinor(form.dataNascita) ? form.genitoreNome : null, guardianEmail: isMinor(form.dataNascita) ? form.genitoreEmail : null,
    });
    if (!res.ok) {
      setLoading(false);
      setApiError(res.error);
      return;
    }
    // Minorenne: aspetta la conferma del genitore. Carta: pagina che porta a Nexi; contanti: area soci con le istruzioni.
    if (res.data.guardian) {
      setSubmitted(true);
      router.push(`/soci/${res.data.token}?esito=genitore`);
    } else if (res.data.cash) {
      setSubmitted(true);
      router.push(`/soci/${res.data.token}?esito=contanti`);
    } else window.location.assign(`/soci/${res.data.token}/paga`);
  };

  const year = new Date().getFullYear();
  const err = (k: string) => (errors[k] ? <span className="err" role="alert">{errors[k]}</span> : null);
  const tipo = (value: FormData['tipoSocio'], title: string, price: string) => (
    <label className={form.tipoSocio === value ? 'sel' : undefined}>
      <span>
        <input type="radio" name="tipoSocio" checked={form.tipoSocio === value} onChange={() => setForm(f => ({ ...f, tipoSocio: value }))} />
        <b>{title}</b>
      </span>
      <span className="muted" style={{ marginTop: 6 }}>{price}</span>
    </label>
  );

  return (
    <V3Page>
      <PageHero
        eyebrow={`Anno ${year}`}
        title="Richiesta di"
        accent="iscrizione."
        lede="Modulo di richiesta di iscrizione all'Associazione Pro Loco di Gasperina APS. La quota si versa con la domanda; l'iscrizione è effettiva quando il Consiglio Direttivo la accoglie."
      />

      <section className="panel p-white">
        <div className="split" style={{ gridTemplateColumns: '1.6fr 1fr', alignItems: 'start' }}>
          {submitted ? (
            <div className="vcard" role="status">
              <h2 className="h2" style={{ fontSize: 'clamp(34px,3.4vw,48px)' }}>Richiesta inviata.</h2>
              <p style={{ marginTop: 16 }}>
                Grazie <strong>{form.nome} {form.cognome}</strong>! Ti stiamo portando alla tua area soci…
              </p>
              
            </div>
          ) : (
            <form className="form" onSubmit={handleSubmit} noValidate>
              <fieldset>
                <legend>Dati anagrafici</legend>
                <label>Nome *<input value={form.nome} onChange={handleChange('nome')} autoComplete="given-name" />{err("nome")}</label>
                <label>Cognome *<input value={form.cognome} onChange={handleChange('cognome')} autoComplete="family-name" />{err("cognome")}</label>
                <label>Luogo di nascita *<input value={form.luogoNascita} onChange={handleChange('luogoNascita')} />{err("luogoNascita")}</label>
                <label>Provincia<input value={form.provNascita} onChange={handleChange('provNascita')} placeholder="CZ" /></label>
                <label>Data di nascita *<input type="date" value={form.dataNascita} onChange={handleChange('dataNascita')} autoComplete="bday" />{err("dataNascita")}</label>
                <label>Sesso (per il codice fiscale)
                  <select value={form.sesso} onChange={e => setForm(f => ({ ...f, sesso: e.target.value as FormData['sesso'] }))}>
                    <option value="">—</option>
                    <option value="F">Femmina</option>
                    <option value="M">Maschio</option>
                  </select>
                </label>
              </fieldset>

              {isMinor(form.dataNascita) && (
                <fieldset>
                  <legend>Genitore o tutore</legend>
                  <p className="muted full" style={{ fontSize: 14.5, margin: 0 }}>
                    Chi ha meno di 18 anni si iscrive con il consenso di chi ha la responsabilità genitoriale (art. 3.9 dello statuto). Gli mandiamo un’email: la domanda va avanti quando la conferma.
                  </p>
                  <label>Nome e cognome del genitore *<input value={form.genitoreNome} onChange={handleChange('genitoreNome')} />{err("genitoreNome")}</label>
                  <label>Email del genitore *<input type="email" value={form.genitoreEmail} onChange={handleChange('genitoreEmail')} />{err("genitoreEmail")}</label>
                </fieldset>
              )}

              <fieldset>
                <legend>Residenza</legend>
                <label>Comune *<input value={form.residenza} onChange={handleChange('residenza')} autoComplete="address-level2" />{err("residenza")}</label>
                <label>Provincia<input value={form.provResidenza} onChange={handleChange('provResidenza')} placeholder="CZ" /></label>
                <label>Via / indirizzo *<input value={form.indirizzo} onChange={handleChange('indirizzo')} autoComplete="address-line1" />{err("indirizzo")}</label>
                <label>N. civico<input value={form.civico} onChange={handleChange('civico')} /></label>
                <label>CAP<input value={form.cap} onChange={handleChange('cap')} autoComplete="postal-code" inputMode="numeric" /></label>
              </fieldset>

              <fieldset>
                <legend>Contatti</legend>
                <label>Codice fiscale *<input value={form.codiceFiscale} onChange={handleChange('codiceFiscale')} style={{ textTransform: 'uppercase' }} />{err("codiceFiscale")}
                  <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>
                    {cfNote || 'Si calcola dai dati anagrafici, oppure scrivilo tu.'}{' '}
                    <button type="button" onClick={() => void calcolaCf(true)} style={{ background: 'none', border: 0, padding: 0, color: 'var(--blue)', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Calcola</button>
                  </span>
                </label>
                <label>Cellulare *<input type="tel" value={form.cellulare} onChange={handleChange('cellulare')} autoComplete="tel" />{err("cellulare")}</label>
                <label className="full">Email *<input type="email" value={form.email} onChange={handleChange('email')} autoComplete="email" />{err("email")}</label>
              </fieldset>

              <fieldset>
                <legend>Tipo di adesione</legend>
                <div className="choice full">
                  {tipo('ordinario', 'Socio ordinario', 'Quota annuale 20 €')}
                  {tipo('sostenitore', 'Socio sostenitore', 'Quota annuale 20 € + contributo volontario')}
                </div>
                {form.tipoSocio === 'sostenitore' && (
                  <label className="full" style={{ maxWidth: 240 }}>Contributo aggiuntivo (€)
                    <input type="number" min="1" value={form.quotaSostenitore} onChange={e => setForm(f => ({ ...f, quotaSostenitore: e.target.value }))} placeholder="es. 10" />
                  </label>
                )}
              </fieldset>

              <fieldset>
                <legend>Quota e tessera</legend>
                <div className="choice full">
                  <label className={form.pagamento === 'online' ? 'sel' : undefined}>
                    <span><input type="radio" name="pagamento" checked={form.pagamento === 'online'} onChange={() => setForm(f => ({ ...f, pagamento: 'online' }))} /> <b>Pago ora con carta</b></span>
                    <span className="muted" style={{ marginTop: 6 }}>Pagamento sicuro Nexi. Se la domanda non viene accolta, la quota ti viene restituita.</span>
                  </label>
                  <label className={form.pagamento === 'cash' ? 'sel' : undefined}>
                    <span><input type="radio" name="pagamento" checked={form.pagamento === 'cash'} onChange={() => setForm(f => ({ ...f, pagamento: 'cash' }))} /> <b>Pago in contanti</b></span>
                    <span className="muted" style={{ marginTop: 6 }}>Alla segreteria della Pro Loco: la domanda viene valutata dopo il pagamento.</span>
                  </label>
                </div>
                <label className="check full">
                  <input type="checkbox" checked={form.tesseraCartacea} onChange={handleChange('tesseraCartacea')} />
                  <span>Voglio anche la tessera UNPLI cartacea (oltre a quella digitale nell&apos;area soci)</span>
                </label>
              </fieldset>

              <fieldset>
                <legend>Dichiarazioni e consensi</legend>
                <p className="muted full" style={{ fontSize: 14.5, margin: 0 }}>
                  Presa visione dello{' '}
                  <a href="/documenti/statuto-pro-loco-gasperina.pdf" target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)', textDecoration: 'underline' }}>
                    Statuto dell&apos;Associazione Pro Loco di Gasperina APS
                  </a>
                  , accettato integralmente in ogni sua parte e tenuto conto, in particolare, delle finalità dell&apos;Associazione (art. 2) nella volontà di voler contribuire attivamente alla loro realizzazione, chiede di aderire all&apos;Associazione.
                </p>
                <label className="check full">
                  <input type="checkbox" checked={form.statuto} onChange={handleChange('statuto')} />
                  <span>
                    Dichiaro di aver preso visione e di accettare integralmente lo{' '}
                    <a href="/documenti/statuto-pro-loco-gasperina.pdf" target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)', textDecoration: 'underline' }}>
                      Statuto
                    </a>{' '}
                    dell&apos;Associazione Pro Loco di Gasperina APS (PDF) *
                  </span>
                </label>
                <span className="err full" role="alert" hidden={!errors.statuto}>{errors.statuto}</span>
                <p className="muted full" style={{ fontSize: 13.5, margin: 0 }}>
                  <strong>Informativa ex art. 13 D. Lgs 30.06.2003 n. 196.</strong> I dati personali raccolti con il presente modulo verranno trattati per esclusive finalità associative, gestionali e statistiche. L&apos;acquisizione dei dati personali è presupposto per lo svolgimento dei rapporti cui l&apos;acquisizione è finalizzata. I dati potranno essere comunicati esclusivamente per motivi associativi alle altre Pro Loco aderenti UNPLI, ed alle strutture organizzative UNPLI. Il trattamento sarà svolto manualmente e mediante strumenti elettronici e previa adozione delle misure minime e idonee di sicurezza. Titolare del trattamento dei dati e responsabile è il Presidente della Pro Loco di Gasperina APS.
                </p>
                <label className="check full">
                  <input type="checkbox" checked={form.privacy} onChange={handleChange('privacy')} />
                  <span>Acconsento al trattamento dei dati personali raccolti per le attività statutarie della Pro Loco di Gasperina e dell&apos;UNPLI (D. Lgs 196/2003 e GDPR UE 2016/679) *</span>
                </label>
                <span className="err full" role="alert" hidden={!errors.privacy}>{errors.privacy}</span>
              </fieldset>

              {apiError && <p className="err full" role="alert">{apiError}</p>}
              <div className="full actions" style={{ marginTop: 8 }}>
                <button className="vbtn vbtn-gold" type="submit" disabled={loading} style={{ cursor: 'pointer', opacity: loading ? 0.7 : 1 }}>
                  {loading ? 'Invio in corso…' : form.pagamento === 'online' ? 'Invia e paga la quota' : 'Invia la domanda'}
                </button>
              </div>
              <p className="muted full" style={{ fontSize: 13.5, margin: 0 }}>
                Associazione Pro Loco di Gasperina APS · Sede legale in Gasperina (CZ), via Raffaele Milano, SNC · C.F. 99330790793 · Contatti: 3505757501 oppure prolocogasperina@gmail.com
              </p>
            </form>
          )}

          <aside style={{ display: 'grid', gap: 18, position: 'sticky', top: 24 }}>
            <div className="vcard" style={{ background: 'var(--blue-xl)', borderColor: 'var(--blue-xl)' }}>
              <h3 className="h3">Come funziona</h3>
              <ol style={{ paddingLeft: 20, margin: '12px 0 0', lineHeight: 1.8 }}>
                <li>Compili il modulo e versi la quota, con carta o in contanti.</li>
                <li>Il Consiglio Direttivo valuta la richiesta (se non la accoglie, la quota ti viene restituita).</li>
                <li>Ricevi il numero di socio e trovi la tessera digitale nella tua area soci.</li>
              </ol>
            </div>
            <div className="vcard">
              <h3 className="h3">Validità</h3>
              <p>L&apos;iscrizione, nonché la tessera UNPLI, è valida fino al 31 dicembre {year}: il rinnovo per l&apos;anno successivo avviene senza ulteriori formalità con la quota annuale stabilita dall&apos;Associazione.</p>
            </div>
            <div className="vcard">
              <h3 className="h3">Informativa</h3>
              <p style={{ fontSize: 14.5 }}>I dati sono trattati per finalità associative e possono essere comunicati solo alle Pro Loco aderenti UNPLI e alle sue strutture.</p>
              <Link href="/privacy" style={{ fontWeight: 700, color: 'var(--blue)' }}>Informativa completa →</Link>
            </div>
            <div className="vcard">
              <h3 className="h3">Sei già socio?</h3>
              <p style={{ fontSize: 14.5 }}>Tessera, ricevute, rinnovo e codici sconto sono nella tua area soci.</p>
              <Link href="/soci" style={{ fontWeight: 700, color: 'var(--blue)' }}>Entra nell&apos;area soci →</Link>
            </div>
          </aside>
        </div>
      </section>
    </V3Page>
  );
}
