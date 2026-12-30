import { describe, expect, it } from 'vitest';
import { readTicketEmail, TicketEmailInput, TICKET_EMAIL_KEY } from './ticket-email';

describe('impostazioni email dei biglietti', () => {
  it('vuote se mancano o non sono valide', () => {
    expect(readTicketEmail(null)).toEqual({ cover: null, tips: [], attachment: null });
    expect(readTicketEmail({ [TICKET_EMAIL_KEY]: { cover: 'javascript:alert(1)' } })).toEqual({ cover: null, tips: [], attachment: null });
  });
  it('accetta percorsi del sito e https, rifiuta il resto', () => {
    const ok = TicketEmailInput.parse({ cover: ' /img/email/ap.jpg ', tips: [{ icon: '👟', title: 'Si cammina', text: 'Scarpe comode.' }], attachment: { label: 'Menu e tappe', url: 'https://res.cloudinary.com/x/menu.pdf' } });
    expect(ok).toMatchObject({ cover: '/img/email/ap.jpg', tips: [{ title: 'Si cammina' }], attachment: { url: 'https://res.cloudinary.com/x/menu.pdf' } });
    expect(TicketEmailInput.parse({ cover: '' }).cover).toBeNull();
    expect(TicketEmailInput.safeParse({ cover: 'http://x.it/a.jpg' }).success).toBe(false);
    expect(TicketEmailInput.safeParse({ tips: Array.from({ length: 5 }, () => ({ title: 'x' })) }).success).toBe(false);
    expect(TicketEmailInput.safeParse({ attachment: { label: 'Menu', url: '' } }).success).toBe(false);
  });
});
