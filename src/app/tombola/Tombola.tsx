'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  estrai,
  leggiPartita,
  NOMI_PREMI,
  nuovaPartita,
  PREMI,
  premioInPalio,
  rimasti,
  SMORFIA,
  TOTALE,
  type Partita,
  type Premio,
} from '@/lib/tombola';
import s from './tombola.module.css';

const CHIAVE = 'prolocogasperina:tombola:v1';
const DURATA_ESTRAZIONE = 1700;

type Conferma = 'nuova' | 'annulla' | null;

/** Le 6 cartelle del tabellone: 2 colonne x 3 righe, ognuna di 3 righe x 5 numeri. */
const CARTELLE: number[][] = (() => {
  const out: number[][] = [];
  for (let blocco = 0; blocco < 3; blocco++) {
    for (let lato = 0; lato < 2; lato++) {
      const nums: number[] = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) nums.push((blocco * 3 + r) * 10 + lato * 5 + c + 1);
      out.push(nums);
    }
  }
  return out;
})();

export default function Tombola() {
  const [partita, setPartita] = useState<Partita>(() => nuovaPartita());
  const [caricata, setCaricata] = useState(false);
  const [estraendo, setEstraendo] = useState(false);
  const [mostrato, setMostrato] = useState<number | null>(null);
  const [premioAperto, setPremioAperto] = useState<Premio | null>(null);
  const [impostazioni, setImpostazioni] = useState(false);
  const [conferma, setConferma] = useState<Conferma>(null);
  const [comandi, setComandi] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const giro = useRef<ReturnType<typeof setInterval> | null>(null);

  // Carica la partita salvata sul dispositivo (resiste a ricarica, chiusura e calo di rete).
  useEffect(() => {
    const p = leggiPartita(localStorage.getItem(CHIAVE));
    setPartita(p);
    setMostrato(p.estratti.at(-1) ?? null);
    setCaricata(true);
    if (p.estratti.length === 0 && Object.values(p.vincite).every((v) => v.length === 0)) setImpostazioni(true);
    // Due finestre aperte (computer + proiettore): restano allineate.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== CHIAVE) return;
      const q = leggiPartita(e.newValue);
      setPartita(q);
      setMostrato(q.estratti.at(-1) ?? null);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const salva = useCallback((p: Partita) => {
    setPartita(p);
    try {
      localStorage.setItem(CHIAVE, JSON.stringify(p));
    } catch {
      /* spazio pieno o modalità privata: la partita resta in memoria */
    }
  }, []);

  const ultimo = partita.estratti.at(-1) ?? null;
  const usciti = useMemo(() => new Set(partita.estratti), [partita.estratti]);
  const finiti = partita.estratti.length >= TOTALE;
  const inPalio = premioInPalio(partita);
  const premiAttivi = PREMI.filter((k) => partita.premi[k].attivo);
  const modale = impostazioni || conferma !== null || premioAperto !== null;

  const estraiNumero = useCallback(() => {
    if (!caricata || estraendo || finiti || modale) return;
    const n = estrai(partita.estratti);
    if (n === null) return;
    // Il numero si decide e si salva subito: se la pagina si ricarica durante l'animazione non si perde.
    salva({ ...partita, estratti: [...partita.estratti, n] });
    setEstraendo(true);
    const pool = rimasti(partita.estratti);
    giro.current = setInterval(() => setMostrato(pool[Math.floor(Math.random() * pool.length)]), 70);
    timer.current = setTimeout(() => {
      if (giro.current) clearInterval(giro.current);
      setMostrato(n);
      setEstraendo(false);
    }, DURATA_ESTRAZIONE);
  }, [caricata, estraendo, finiti, modale, partita, salva]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (giro.current) clearInterval(giro.current);
  }, []);

  const annullaUltimo = () => {
    const estratti = partita.estratti.slice(0, -1);
    salva({ ...partita, estratti });
    setMostrato(estratti.at(-1) ?? null);
    setConferma(null);
  };

  const nuova = () => {
    salva(nuovaPartita(partita.premi, partita.smorfia));
    setMostrato(null);
    setConferma(null);
    setImpostazioni(true);
  };

  /** Apre il premio: se nessuno l'ha ancora vinto registra la vincita, altrimenti lo richiama. */
  const chiamaPremio = (k: Premio) => {
    if (estraendo) return;
    if (partita.vincite[k].length === 0) {
      salva({ ...partita, vincite: { ...partita.vincite, [k]: [{ estratti: partita.estratti.length, numero: ultimo }] } });
    }
    setPremioAperto(k);
  };

  const exAequo = (k: Premio) =>
    salva({ ...partita, vincite: { ...partita.vincite, [k]: [...partita.vincite[k], { estratti: partita.estratti.length, numero: ultimo }] } });

  const annullaVincita = (k: Premio) => {
    salva({ ...partita, vincite: { ...partita.vincite, [k]: partita.vincite[k].slice(0, -1) } });
    setPremioAperto(null);
  };

  const schermoIntero = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  // Tastiera: spazio/invio estrae, F schermo intero, V premio in palio, Esc chiude.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        setPremioAperto(null);
        setConferma(null);
        return;
      }
      if (modale) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        estraiNumero();
      } else if (e.key === 'f' || e.key === 'F') schermoIntero();
      else if ((e.key === 'v' || e.key === 'V') && inPalio) chiamaPremio(inPalio);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // I comandi spariscono dopo 3 secondi senza mouse, per lasciare pulito lo schermo proiettato.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const mostra = () => {
      setComandi(true);
      clearTimeout(t);
      t = setTimeout(() => setComandi(false), 3000);
    };
    mostra();
    window.addEventListener('mousemove', mostra);
    window.addEventListener('touchstart', mostra);
    window.addEventListener('keydown', mostra);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousemove', mostra);
      window.removeEventListener('touchstart', mostra);
      window.removeEventListener('keydown', mostra);
    };
  }, []);

  const recenti = partita.estratti.slice(estraendo ? -6 : -5, estraendo ? -1 : undefined).reverse();
  const visibile = estraendo ? mostrato : ultimo;

  return (
    <div className={`${s.root} ${comandi || modale ? '' : s.nascondiCursore}`}>
      <div className={s.sfondo} aria-hidden />

      <aside className={s.lato}>
        <div className={s.logoCarta}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/img/Logo_color_sm.png" alt="Pro Loco Gasperina" className={s.logo} />
        </div>
        <div className={s.titolo}>Tombola</div>

        <div className={s.pallaZona}>
          <div key={estraendo ? 'giro' : `n${ultimo}`} className={`${s.palla} ${estraendo ? s.gira : visibile ? s.arriva : s.vuota}`}>
            <div className={s.pallaDisco}>
              <span className={s.pallaNumero}>{visibile ?? '?'}</span>
            </div>
          </div>
          <div className={s.smorfia} aria-live="polite">
            {!estraendo && ultimo && partita.smorfia ? SMORFIA[ultimo] : ' '}
          </div>
        </div>

        <div className={s.recenti}>
          <div className={s.etichetta}>Ultimi estratti</div>
          <div className={s.recentiFila}>
            {recenti.length === 0 && <span className={s.nessuno}>Nessuno, per ora</span>}
            {recenti.map((n, i) => (
              <span key={`${n}-${partita.estratti.length}`} className={s.pallina} style={{ opacity: 1 - i * 0.14 }}>
                {n}
              </span>
            ))}
          </div>
        </div>

        <div className={s.contatore}>
          <span className={s.contatoreNum}>{partita.estratti.length - (estraendo ? 1 : 0)}</span>
          <span className={s.contatoreTot}>/ {TOTALE} estratti</span>
        </div>
      </aside>

      <div className={s.centro}>
        <div className={s.tabellone}>
          {CARTELLE.map((nums, i) => (
            <div key={i} className={s.cartella}>
              {nums.map((n) => {
                const segnato = usciti.has(n) && !(estraendo && n === ultimo);
                const ultimoSegnato = !estraendo && n === ultimo;
                return (
                  <div key={n} className={`${s.casella} ${segnato ? s.segnata : ''} ${ultimoSegnato ? s.ultima : ''}`}>
                    {n}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <div className={s.premi}>
          {premiAttivi.map((k) => {
            const vinto = partita.vincite[k];
            return (
              <button
                key={k}
                type="button"
                className={`${s.premio} ${vinto.length ? s.premioVinto : k === inPalio ? s.premioPalio : ''}`}
                onClick={() => chiamaPremio(k)}
                title={vinto.length ? 'Richiama il premio' : `Qualcuno ha fatto ${NOMI_PREMI[k].toLowerCase()}`}
              >
                <span className={s.premioNome}>{NOMI_PREMI[k]}</span>
                {partita.premi[k].descrizione && <span className={s.premioDesc}>{partita.premi[k].descrizione}</span>}
                <span className={s.premioStato}>
                  {vinto.length ? `Vinto al ${vinto[0].estratti}° numero${vinto.length > 1 ? ` · ${vinto.length} vincitori` : ''}` : k === inPalio ? 'In palio' : 'In attesa'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <nav className={`${s.comandi} ${comandi && !modale ? '' : s.comandiNascosti}`} aria-label="Comandi della tombola">
        <button type="button" className={s.estrai} onClick={estraiNumero} disabled={estraendo || finiti || !caricata}>
          {finiti ? 'Finiti i numeri' : estraendo ? 'Estrazione…' : 'Estrai'}
          <kbd>Spazio</kbd>
        </button>
        {inPalio && (
          <button type="button" className={s.btnOro} onClick={() => chiamaPremio(inPalio)}>
            {NOMI_PREMI[inPalio]}! <kbd>V</kbd>
          </button>
        )}
        <button type="button" className={s.btn} onClick={() => setConferma('annulla')} disabled={estraendo || partita.estratti.length === 0}>
          Annulla ultimo
        </button>
        <button type="button" className={s.btn} onClick={() => setImpostazioni(true)} disabled={estraendo}>
          Premi
        </button>
        <button type="button" className={s.btn} onClick={schermoIntero}>
          Schermo intero <kbd>F</kbd>
        </button>
        <button type="button" className={s.btnRosso} onClick={() => setConferma('nuova')} disabled={estraendo}>
          Nuova partita
        </button>
      </nav>

      {premioAperto && (
        <OverlayPremio
          premio={premioAperto}
          partita={partita}
          onChiudi={() => setPremioAperto(null)}
          onExAequo={() => exAequo(premioAperto)}
          onAnnulla={() => annullaVincita(premioAperto)}
        />
      )}

      {impostazioni && (
        <Impostazioni
          partita={partita}
          onSalva={(premi, smorfia) => {
            salva({ ...partita, premi, smorfia });
            setImpostazioni(false);
          }}
          onChiudi={() => setImpostazioni(false)}
        />
      )}

      {conferma && (
        <div className={s.velo} role="dialog" aria-modal="true">
          <div className={s.dialogo}>
            <h2 className={s.dialogoTitolo}>{conferma === 'nuova' ? 'Iniziare una nuova partita?' : `Annullare il ${ultimo}?`}</h2>
            <p className={s.dialogoTesto}>
              {conferma === 'nuova'
                ? 'Il tabellone si svuota e le vincite si azzerano. I premi impostati restano.'
                : 'Il numero torna nel sacchetto, come se non fosse mai uscito.'}
            </p>
            <div className={s.dialogoAzioni}>
              <button type="button" className={s.btn} onClick={() => setConferma(null)} autoFocus>
                No, torna indietro
              </button>
              <button type="button" className={s.btnRosso} onClick={conferma === 'nuova' ? nuova : annullaUltimo}>
                {conferma === 'nuova' ? 'Sì, nuova partita' : 'Sì, annulla'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const COLORI = ['#efb243', '#1a56b0', '#ffffff', '#f6d58b', '#4d86e0'];

/** Coriandoli calcolati una volta sola (pseudo-casuali, solo per l'effetto). */
const CORIANDOLI = Array.from({ length: 120 }, (_, i) => {
  const r = (k: number) => {
    const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return {
    left: r(1) * 100,
    delay: r(2) * 1.2,
    dur: 2.6 + r(3) * 2.2,
    size: 8 + r(4) * 10,
    rot: r(5) * 360,
    color: COLORI[i % COLORI.length],
    tondo: r(6) < 0.3,
  };
});

function OverlayPremio({
  premio,
  partita,
  onChiudi,
  onExAequo,
  onAnnulla,
}: {
  premio: Premio;
  partita: Partita;
  onChiudi: () => void;
  onExAequo: () => void;
  onAnnulla: () => void;
}) {
  const vincite = partita.vincite[premio];
  const desc = partita.premi[premio].descrizione;
  return (
    <div className={s.veloPremio} role="dialog" aria-modal="true" onClick={onChiudi}>
      <div className={s.coriandoli} aria-hidden>
        {CORIANDOLI.map((c, i) => (
          <span
            key={i}
            style={{
              left: `${c.left}%`,
              width: c.size,
              height: c.tondo ? c.size : c.size * 0.45,
              background: c.color,
              borderRadius: c.tondo ? '50%' : 2,
              animationDelay: `${c.delay}s`,
              animationDuration: `${c.dur}s`,
              transform: `rotate(${c.rot}deg)`,
            }}
          />
        ))}
      </div>
      <div className={s.premioScheda} onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/img/Logo_color_sm.png" alt="" className={s.premioLogo} />
        <div className={s.premioGrande}>{NOMI_PREMI[premio]}!</div>
        {desc ? (
          <div className={s.premioVince}>
            <span>Si vince</span>
            <strong>{desc}</strong>
          </div>
        ) : null}
        {vincite.length > 0 && (
          <div className={s.premioInfo}>
            Al {vincite[0].estratti}° numero estratto{vincite[0].numero ? `, con il ${vincite[0].numero}` : ''}
            {vincite.length > 1 ? ` · ${vincite.length} vincitori ex aequo` : ''}
          </div>
        )}
        <div className={s.premioAzioni}>
          <button type="button" className={s.btnOro} onClick={onChiudi} autoFocus>
            Continua la partita
          </button>
          <button type="button" className={s.btn} onClick={onExAequo}>
            + Un altro vincitore
          </button>
          <button type="button" className={s.btnTenue} onClick={onAnnulla}>
            Annulla questa vincita
          </button>
        </div>
      </div>
    </div>
  );
}

function Impostazioni({
  partita,
  onSalva,
  onChiudi,
}: {
  partita: Partita;
  onSalva: (premi: Partita['premi'], smorfia: boolean) => void;
  onChiudi: () => void;
}) {
  const [premi, setPremi] = useState(partita.premi);
  const [smorfia, setSmorfia] = useState(partita.smorfia);
  const set = (k: Premio, v: Partial<Partita['premi'][Premio]>) => setPremi((p) => ({ ...p, [k]: { ...p[k], ...v } }));
  return (
    <div className={s.velo} role="dialog" aria-modal="true">
      <form
        className={s.dialogo}
        onSubmit={(e) => {
          e.preventDefault();
          onSalva(premi, smorfia);
        }}
      >
        <h2 className={s.dialogoTitolo}>I premi della serata</h2>
        <p className={s.dialogoTesto}>Scrivi cosa si vince. Quando qualcuno fa il premio, cliccalo in basso sul tabellone: appare a tutto schermo.</p>
        <div className={s.premiForm}>
          {PREMI.map((k) => (
            <label key={k} className={`${s.premioRiga} ${premi[k].attivo ? '' : s.premioRigaSpenta}`}>
              <input type="checkbox" checked={premi[k].attivo} onChange={(e) => set(k, { attivo: e.target.checked })} />
              <span className={s.premioRigaNome}>{NOMI_PREMI[k]}</span>
              <input
                type="text"
                className={s.campo}
                value={premi[k].descrizione}
                maxLength={120}
                placeholder={k === 'tombola' ? 'Es. Cesto di prodotti tipici' : 'Es. Buono da 10 €'}
                onChange={(e) => set(k, { descrizione: e.target.value })}
                disabled={!premi[k].attivo}
              />
            </label>
          ))}
        </div>
        <label className={s.smorfiaScelta}>
          <input type="checkbox" checked={smorfia} onChange={(e) => setSmorfia(e.target.checked)} />
          Mostra il significato della Smorfia sotto il numero estratto
        </label>
        <div className={s.dialogoAzioni}>
          <button type="button" className={s.btn} onClick={onChiudi}>
            Chiudi
          </button>
          <button type="submit" className={s.btnOro}>
            Salva i premi
          </button>
        </div>
      </form>
    </div>
  );
}
