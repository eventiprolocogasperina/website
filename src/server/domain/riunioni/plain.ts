import type { MeetingRow, MeetingContext } from './index';

/*
 * Bozza semplice del verbale, senza intelligenza artificiale e senza chiavi: il sito mette insieme
 * intestazione, ordine del giorno, presenti e appunti secondo la struttura del modello proposto.
 * Gli appunti si abbinano ai punti se iniziano con il numero del punto ("1." o "1)"); il resto va
 * sotto "Appunti da sistemare". Le parti da completare restano tra parentesi quadre.
 */

const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...opts }).format(d);

/** Appunti divisi per punto: chiave = numero del punto (1…n), 0 = non abbinati. */
export function splitNotesByItem(notes: string, items: number): Map<number, string[]> {
  const out = new Map<number, string[]>();
  let current = 0;
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(?:punto\s*)?(\d{1,2})\s*[.):-]\s*(.*)$/i);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= items) {
      current = Number(m[1]);
      if (m[2]) out.set(current, [...(out.get(current) ?? []), m[2]]);
      else out.set(current, out.get(current) ?? []);
      continue;
    }
    out.set(current, [...(out.get(current) ?? []), line]);
  }
  return out;
}

export function plainMinutes(m: Pick<MeetingRow, 'body' | 'startsAt' | 'location' | 'agenda' | 'attendees' | 'notes' | 'convenedAt'>, c: Pick<MeetingContext, 'voters' | 'quorum'>): string {
  const assembly = m.body === 'assembly';
  const organ = assembly ? 'l’Assemblea dei soci' : 'il Consiglio direttivo';
  const notes = splitNotesByItem(m.notes ?? '', m.agenda.length);
  const lines: string[] = [
    `VERBALE ${assembly ? 'DELL’ASSEMBLEA DEI SOCI' : 'DELLA RIUNIONE DEL CONSIGLIO DIRETTIVO'}`,
    'Pro Loco di Gasperina APS – Via R. Milano snc, Gasperina – C.F. 99330790793',
    '',
    `Il giorno ${fmt(m.startsAt, { day: 'numeric', month: 'long', year: 'numeric' })}, alle ore ${fmt(m.startsAt, { hour: '2-digit', minute: '2-digit' })}, presso ${m.location || '[luogo]'}, si è riunito ${organ} della Pro Loco di Gasperina APS${assembly ? ' in [prima/seconda] convocazione' : ''}, convocato con avviso del ${m.convenedAt ? fmt(m.convenedAt, { day: 'numeric', month: 'long', year: 'numeric' }) : '[data dell’avviso]'}, per discutere e deliberare sul seguente`,
    '',
    'ORDINE DEL GIORNO',
    ...(m.agenda.length ? m.agenda.map((a, i) => `${i + 1}. ${a.title}`) : ['1. [punto]']),
    '',
    'Presiede la riunione [nome], in qualità di [Presidente / Vice Presidente], che chiama a fungere da segretario [nome].',
    '',
    'Il Presidente constata e fa constatare che:',
    m.attendees?.trim() ? m.attendees.trim() : `- sono presenti [numero] ${assembly ? 'soci aventi diritto di voto, di cui [numero] per delega' : 'consiglieri su 8'};`,
    assembly
      ? `e dichiara l’assemblea validamente costituita ai sensi dell’art. 7.9 dello statuto (aventi diritto: ${c.voters}; in prima convocazione servono ${c.quorum?.firstCall ?? '[numero]'} presenti, anche per delega; in seconda qualunque numero).`
      : 'e dichiara la riunione validamente costituita ai sensi dell’art. 8.14 dello statuto (almeno 5 consiglieri presenti).',
    '',
    'Si passa alla trattazione dell’ordine del giorno.',
  ];
  m.agenda.forEach((a, i) => {
    const own = notes.get(i + 1) ?? [];
    const varie = /^varie/i.test(a.title);
    lines.push('', `${i + 1}. ${a.title}`, own.length ? own.join('\n') : '[Sintesi della discussione e degli interventi.]');
    if (!varie) lines.push('Delibera: [testo della delibera]. Votazione: favorevoli [n], contrari [n], astenuti [n]. [Approvata / Respinta].');
  });
  const loose = notes.get(0) ?? [];
  if (loose.length) lines.push('', 'APPUNTI DA SISTEMARE (non abbinati a un punto):', ...loose);
  lines.push(
    '',
    'Esauriti i punti all’ordine del giorno e non essendovi altro da deliberare, il Presidente dichiara chiusa la riunione alle ore [ora].',
    '',
    'Letto, approvato e sottoscritto.',
    '',
    'Il Presidente                                  Il Segretario',
    '[nome]                                          [nome]',
  );
  return lines.join('\n');
}

