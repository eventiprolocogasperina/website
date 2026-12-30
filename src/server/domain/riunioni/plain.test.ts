import { describe, expect, it } from 'vitest';
import { plainMinutes, splitNotesByItem } from './plain';

describe('bozza semplice del verbale', () => {
  it('abbina gli appunti ai punti numerati', () => {
    const n = splitNotesByItem('Apre il Presidente.\n1. Bilancio letto dal tesoriere.\nApprovato all’unanimità.\n2) Nessuna domanda.', 2);
    expect(n.get(0)).toEqual(['Apre il Presidente.']);
    expect(n.get(1)).toEqual(['Bilancio letto dal tesoriere.', 'Approvato all’unanimità.']);
    expect(n.get(2)).toEqual(['Nessuna domanda.']);
  });
  it('compila intestazione, ordine del giorno e quorum, lascia segnaposto', () => {
    const text = plainMinutes(
      { body: 'assembly', startsAt: new Date('2027-04-28T16:00:00Z'), location: 'Sede', convenedAt: null, attendees: '- presenti 25 soci, 3 deleghe', notes: '1. Approvato.', agenda: [{ title: 'Approvazione del bilancio 2026' }, { title: 'Varie ed eventuali' }] },
      { voters: 40, quorum: { firstCall: 21, secondCall: 1, article: 'art. 7.9', note: '' } },
    );
    expect(text).toContain('28 aprile 2027');
    expect(text).toContain('1. Approvazione del bilancio 2026');
    expect(text).toContain('servono 21 presenti');
    expect(text).toContain('Approvato.');
    expect(text).toContain('[data dell’avviso]');
    expect(text.match(/Delibera:/g)?.length).toBe(1);
  });
});
