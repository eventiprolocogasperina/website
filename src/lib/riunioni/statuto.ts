import { addDaysToKey, romeDateKey } from '@/lib/dates';

/*
 * Regole dello statuto della Pro Loco Gasperina APS (testo UNPLI, D.D. n. 108 del 15/06/2023) che
 * servono a calendario, convocazioni e verbali. Le scadenze si calcolano qui, nel codice, e mai dal
 * modello: hanno effetto legale. Ogni regola cita l'articolo da cui viene.
 *
 * Interpretazione prudente dei termini "almeno N giorni prima": giorni liberi, cioè né il giorno
 * dell'invio né quello della riunione contano. Riunione il 30 → con 10 giorni l'avviso parte entro il 19.
 */

export type MeetingBody = 'assembly' | 'board';

export const BODY_LABELS: Record<MeetingBody, string> = { assembly: 'Assemblea dei soci', board: 'Consiglio direttivo' };

/** Numero dei consiglieri fissato dallo statuto (art. 8.6). */
export const BOARD_SIZE = 8;
/** Durata del mandato del Consiglio direttivo, in anni (art. 8.7). */
export const BOARD_TERM_YEARS = 4;

export type Deadline = {
  /** Ultimo giorno utile per l'invio ("YYYY-MM-DD", ora di Roma). */
  sendBy: string;
  /** Solo per la convocazione d'urgenza del Consiglio: istante limite (24 ore prima). */
  sendByInstant?: string;
  days: number | null;
  article: string;
  rule: string;
  /** Cosa deve contenere l'avviso. */
  mustContain: string[];
  /** Altri destinatari obbligatori. */
  alsoTo: string[];
  note?: string;
};

export function convocationDeadline(body: MeetingBody, startsAt: Date, opts: { urgent?: boolean } = {}): Deadline {
  const day = romeDateKey(startsAt);
  if (body === 'assembly') {
    return {
      sendBy: addDaysToKey(day, -11),
      days: 10,
      article: 'art. 7.4',
      rule: 'Convocata con delibera del Consiglio direttivo e comunicata ai soci con avviso scritto, anche per email, almeno 10 giorni prima.',
      mustContain: ['ordine del giorno', 'luogo', 'data e ora della prima convocazione', 'data e ora della seconda convocazione'],
      alsoTo: ['Organi delle Articolazioni periferiche UNPLI competenti (comitato provinciale e regionale), nello stesso termine (art. 7.4)'],
      note: 'Senza convocazione regolare l’assemblea è valida solo se partecipano, di persona o per delega, tutti i soci (art. 7.4).',
    };
  }
  if (opts.urgent) {
    return {
      sendBy: addDaysToKey(day, -1),
      sendByInstant: new Date(startsAt.getTime() - 24 * 3600 * 1000).toISOString(),
      days: null,
      article: 'art. 8.9',
      rule: 'In caso di urgenza la convocazione è ammessa fino a 24 ore prima della riunione.',
      mustContain: ['ordine del giorno', 'luogo', 'data', 'ora'],
      alsoTo: [],
      note: 'Scrivi nell’avviso il motivo dell’urgenza.',
    };
  }
  return {
    sendBy: addDaysToKey(day, -6),
    days: 5,
    article: 'art. 8.9',
    rule: 'Convocazione per iscritto, anche per email, con 5 giorni di anticipo.',
    mustContain: ['ordine del giorno', 'luogo', 'data', 'ora'],
    alsoTo: [],
    note: 'Senza convocazione regolare la riunione è valida solo se partecipano tutti i consiglieri (art. 8.9).',
  };
}

/** Stato della scadenza di invio rispetto a oggi. */
export function deadlineState(d: Deadline, now: Date, convenedAt: Date | null): 'sent_ok' | 'sent_late' | 'ok' | 'soon' | 'today' | 'late' {
  if (convenedAt) {
    if (d.sendByInstant) return convenedAt.getTime() <= Date.parse(d.sendByInstant) ? 'sent_ok' : 'sent_late';
    return romeDateKey(convenedAt) <= d.sendBy ? 'sent_ok' : 'sent_late';
  }
  if (d.sendByInstant) return now.getTime() > Date.parse(d.sendByInstant) ? 'late' : 'today';
  const today = romeDateKey(now);
  if (today > d.sendBy) return 'late';
  if (today === d.sendBy) return 'today';
  return addDaysToKey(today, 7) >= d.sendBy ? 'soon' : 'ok';
}

export type Quorum = { firstCall: number; secondCall: number; article: string; note: string };

/**
 * Quorum costitutivo dell'assemblea, su `voters` soci con diritto di voto (iscritti da almeno
 * 3 mesi e in regola con la quota dell'anno, art. 7.1).
 */
export function assemblyQuorum(voters: number, kind: 'ordinary' | 'statute' | 'dissolution' = 'ordinary', allMembers = voters): Quorum {
  const half = Math.floor(voters / 2) + 1;
  if (kind === 'statute') {
    return { firstCall: Math.ceil((voters * 2) / 3), secondCall: half, article: 'art. 7.12', note: 'Modifiche dello statuto: 2/3 dei votanti in prima, metà più uno in seconda; delibera a maggioranza dei voti validi.' };
  }
  if (kind === 'dissolution') {
    const q = Math.ceil((allMembers * 3) / 4);
    return { firstCall: q, secondCall: q, article: 'art. 7.13', note: 'Scioglimento e devoluzione: voto favorevole di almeno 3/4 degli associati.' };
  }
  return { firstCall: half, secondCall: 1, article: 'art. 7.9', note: 'Prima convocazione: metà più uno degli aventi diritto, presenti o per delega. Seconda: qualunque numero. Una sola delega per socio presente (art. 7.3).' };
}

/** Quorum del Consiglio: maggioranza dei membri presenti di persona (art. 8.14). */
export const boardQuorum = (members = BOARD_SIZE) => Math.floor(members / 2) + 1;

/** Il socio vota se iscritto nel libro da almeno 3 mesi alla data dell'assemblea (art. 7.1). */
export function admittedLongEnough(admittedAt: Date, meetingAt: Date): boolean {
  const limit = new Date(meetingAt);
  limit.setMonth(limit.getMonth() - 3);
  return admittedAt.getTime() <= limit.getTime();
}

export type Obligation = {
  key: string;
  title: string;
  /** "YYYY-MM-DD": entro quando. */
  due: string;
  article: string;
  source: 'statuto' | 'legge' | 'suggerimento';
  detail: string;
  done?: boolean;
};

/**
 * Scadenze dell'anno `year`. `boardMeetings` = sedute del Consiglio tenute o fissate nell'anno;
 * `budgetAssemblyOn` = data dell'assemblea di approvazione del bilancio già fissata, se c'è;
 * `boardElectedOn` = data in cui l'assemblea ha eletto il Consiglio in carica.
 */
export function yearlyObligations(year: number, opts: { boardMeetings: number; budgetAssemblyOn?: string | null; boardElectedOn?: string | null }): Obligation[] {
  const budgetDue = `${year}-04-30`;
  const assemblyDay = opts.budgetAssemblyOn && opts.budgetAssemblyOn <= budgetDue ? opts.budgetAssemblyOn : budgetDue;
  const noticeBy = addDaysToKey(assemblyDay, -11);
  const out: Obligation[] = [
    {
      key: 'board-budget',
      title: `Consiglio: predisporre il bilancio ${year - 1} e deliberare la convocazione dell’assemblea`,
      due: addDaysToKey(noticeBy, -3),
      article: 'art. 8.3, 7.4, 16.2',
      source: 'suggerimento',
      detail: 'Il Consiglio predispone il bilancio (art. 8.3) e delibera la convocazione dell’assemblea (art. 7.4). La data è un suggerimento: qualche giorno prima dell’invio dell’avviso.',
    },
    {
      key: 'assembly-notice',
      title: 'Inviare l’avviso dell’assemblea per il bilancio',
      due: noticeBy,
      article: 'art. 7.4',
      source: 'statuto',
      detail: `Almeno 10 giorni prima${opts.budgetAssemblyOn ? ' dell’assemblea fissata' : ' del 30 aprile'}, ai soci e alle articolazioni UNPLI competenti.`,
    },
    {
      key: 'assembly-budget',
      title: `Assemblea: approvare il bilancio di esercizio ${year - 1}`,
      due: budgetDue,
      article: 'art. 7.6, 16.2',
      source: 'statuto',
      detail: 'Entro 4 mesi dalla chiusura dell’esercizio (31 dicembre). Gli amministratori non votano sul bilancio (art. 7.10). Dopo, bilancio e relazioni si affiggono in sede (art. 16.4).',
      done: !!opts.budgetAssemblyOn,
    },
    {
      key: 'runts-deposit',
      title: `Depositare il bilancio ${year - 1} nel RUNTS`,
      due: `${year}-06-30`,
      article: 'art. 16.3 statuto, art. 48 c. 3 CTS',
      source: 'legge',
      detail: 'Lo statuto rinvia ai termini di legge: il Codice del Terzo settore fissa il 30 giugno.',
    },
    {
      key: 'board-four',
      title: `Consiglio: almeno 4 riunioni nell’anno (${opts.boardMeetings} in calendario)`,
      due: `${year}-12-31`,
      article: 'art. 8.9',
      source: 'statuto',
      detail: 'Il Consiglio si riunisce “di norma” almeno quattro volte all’anno.',
      done: opts.boardMeetings >= 4,
    },
  ];
  if (opts.boardElectedOn) {
    const [y, m, d] = opts.boardElectedOn.split('-').map(Number);
    const end = `${y + BOARD_TERM_YEARS}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const endYear = y + BOARD_TERM_YEARS;
    if (endYear === year || endYear === year + 1) {
      const electBy = monthBefore(end);
      out.push({
        key: 'elections',
        title: 'Assemblea: eleggere il nuovo Consiglio direttivo',
        due: electBy,
        article: 'art. 8.7, 9.4',
        source: 'statuto',
        detail: `Il Consiglio eletto il ${opts.boardElectedOn} scade il ${end} (4 anni). Il Presidente convoca l’assemblea almeno un mese prima della scadenza, quindi con avviso entro il ${addDaysToKey(electBy, -11)}.`,
      });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

function monthBefore(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 2, Math.min(d, 28)));
  return dt.toISOString().slice(0, 10);
}

/** Riassunto delle regole, uguale per ogni richiesta: lo legge Claude per suggerire l'ordine del giorno. */
export const STATUTE_DIGEST = `Statuto Pro Loco Gasperina APS (modello UNPLI). Regole utili:
- Assemblea (art. 7): organo sovrano di tutti i soci. Vota chi è iscritto da almeno 3 mesi ed è in regola con la quota dell'anno. Una delega scritta per socio presente. Si riunisce almeno una volta l'anno per il bilancio, entro 4 mesi dalla chiusura dell'esercizio (art. 16.2). Va convocata anche su richiesta motivata di 1/10 dei soci.
- Competenze dell'assemblea (art. 7.8): elegge e revoca Consiglio, organo di controllo, probiviri, revisore; approva bilancio di esercizio e bilancio sociale; responsabilità degli organi; contributi straordinari; esclusione dei soci (su proposta del Consiglio, voto segreto, entro 60 giorni, art. 5.2); modifiche di statuto e atto costitutivo; regolamento dei lavori assembleari; ricorsi sulle domande di ammissione respinte (art. 3.10); scioglimento, trasformazione, fusione; attività diverse (art. 2.5).
- Riunioni a distanza solo dopo aver approvato un apposito regolamento (art. 7.14 per l'assemblea, 8.15 per il Consiglio).
- Consiglio direttivo (art. 8): 8 membri, in carica 4 anni. Almeno 4 riunioni l'anno. Competenze (art. 8.3): elegge Presidente, Vice, Segretario, Tesoriere; esegue le delibere dell'assemblea; programmi di attività; predispone bilancio e bilancio sociale; documento di programmazione economica; delibera sulle domande di ammissione (entro 60 giorni motivare il rigetto, art. 3.9); quota associativa annuale e contributi straordinari; azioni disciplinari; proposte di esclusione all'assemblea; esclusione dei morosi da oltre 2 anni (art. 5.3); beni dell'associazione; libri sociali; limiti dei rimborsi spese ai volontari (art. 19.4); compensi; commissioni e gruppi di lavoro; convocazione dell'assemblea (art. 7.4). Il verbale di ogni seduta è approvato di volta in volta dal Consiglio (art. 8.16). Decade il consigliere assente senza giustificazione a 3 sedute consecutive (art. 8.10).
- Presidente (art. 9.4): convoca l'assemblea per eleggere il nuovo Consiglio almeno un mese prima della scadenza del mandato.
- Libri sociali (art. 17): libro soci, registro volontari, libri delle adunanze di assemblea e Consiglio.`;
