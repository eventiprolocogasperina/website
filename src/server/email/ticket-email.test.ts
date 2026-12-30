import { describe, expect, it } from 'vitest';
import { readBrand } from '@/lib/edition-theme';
import { emailAsset, eventLook } from './event-look';
import { dayParts, googleCalendarUrl, icsFile, ticketEmailHtml, type TicketEmailProps } from './ticket-email';

const ap = eventLook({ title: 'Assaggia & Passeggia 2026', theme: 'blue', brand: readBrand({ dot: 'blue', logo: '/img/LogoAP_GA_nero.png', logoOnDark: '/img/LOGO_ap_ga.png' }), coverImage: null, emailCover: '/img/email/ap-drappi.jpg' });
const zk = eventLook({ title: 'Zuccaland 2026', theme: 'orange', brand: readBrand({ dot: 'orange', logo: '/img/zuccaland/Logo.png' }), coverImage: 'https://res.cloudinary.com/demo/image/upload/v1/zk.jpg' });

const props = (over: Partial<TicketEmailProps> = {}): TicketEmailProps => ({
  reason: 'paid', look: zk, firstName: 'Maria', code: 'ZK26-7F3K', editionTitle: 'Zuccaland 2026', day: { dow: 'SAB', day: '24', month: 'OTT' },
  when: 'sabato 24 ottobre 2026, 15:00', opening: 'Ingresso dalle ore 15:00', location: 'Gasperina (CZ)', qrSrc: 'cid:biglietto-qr', qrNote: 'Mostralo all’ingresso.',
  introHtml: '<p>Ciao Maria</p>', myTicketsUrl: 'https://x.it/i-miei-biglietti/t', calendarUrl: 'https://calendar.google.com/x', mapsUrl: 'https://maps.google.com/x', attachment: null,
  tips: [], rulesUrl: null, lines: [{ label: '3× Ingresso', amount: '15,00 €' }], discountLabel: null, totalTitle: 'Totale pagato', total: '15,00 €', attachmentsNote: 'In allegato: biglietti.', ...over,
});

describe('veste dell’evento', () => {
  it('logo per fondo scuro → testata scura; un logo solo → testata tenue', () => {
    expect(ap).toMatchObject({ headerDark: true, headerBg: '#283983', logoUrl: 'https://www.prolocogasperina.it/img/LOGO_ap_ga.png', coverUrl: 'https://www.prolocogasperina.it/img/email/ap-drappi.jpg' });
    expect(zk).toMatchObject({ headerDark: false, headerBg: '#ffedd5', logoUrl: 'https://www.prolocogasperina.it/img/zuccaland/Logo.png' });
  });
  it('foto Cloudinary chiesta in JPEG a 1200 px, una volta sola', () => {
    expect(zk.coverUrl).toBe('https://res.cloudinary.com/demo/image/upload/c_limit,w_1200,f_jpg,q_auto/v1/zk.jpg');
    expect(emailAsset(zk.coverUrl)).toBe(zk.coverUrl);
    expect(emailAsset('/img/A&P foto.jpg')).toBe('https://www.prolocogasperina.it/img/A%26P%20foto.jpg');
  });
});

describe('email dei biglietti', () => {
  it('QR in linea, nessuna immagine data:, logo e colori dell’evento', () => {
    const { html, title } = ticketEmailHtml(props());
    expect(title).toBe('Ci vediamo a Zuccaland 2026, Maria!');
    expect(html).toContain('src="cid:biglietto-qr"');
    expect(html).not.toContain('data:image');
    expect(html).toContain('img/zuccaland/Logo.png');
    expect(html).toContain('#c2410c');
    expect(html).toContain('Pagamento ricevuto');
    expect(html).toContain('Aggiungi al calendario');
  });
  it('"Prima di venire" solo con consigli o regolamento, testo escapato', () => {
    expect(ticketEmailHtml(props()).html).not.toContain('Prima di venire');
    const { html } = ticketEmailHtml(props({ tips: [{ icon: '👟', title: 'Si <b>cammina</b>', text: 'Scarpe & calze' }], rulesUrl: 'https://x.it/regolamento.pdf', attachment: { label: '🍷 Menu e tappe', url: 'https://x.it/menu.pdf' } }));
    expect(html).toContain('Prima di venire');
    expect(html).toContain('Si &lt;b&gt;cammina&lt;/b&gt;');
    expect(html).toContain('Scarpe &amp; calze');
    expect(html).toContain('https://x.it/regolamento.pdf');
    expect(html).toContain('🍷 Menu e tappe');
  });
  it('reinvio: titolo e etichetta diversi', () => {
    const { html, title } = ticketEmailHtml(props({ reason: 'resent', firstName: null }));
    expect(title).toBe('I tuoi biglietti per Zuccaland 2026');
    expect(html).toContain('Biglietti validi');
  });
});

describe('calendario', () => {
  const ev = { uid: 'ZK26-7F3K', title: 'Zuccaland, 2026; festa', start: new Date('2026-10-24T13:00:00Z'), end: null, location: 'Gasperina (CZ)', url: 'https://x.it/i-miei-biglietti/t' };
  it('file .ics con fine predefinita a 3 ore e testo escapato', () => {
    const ics = icsFile(ev, new Date('2026-10-01T00:00:00Z'));
    expect(ics).toContain('DTSTART:20261024T130000Z\r\nDTEND:20261024T160000Z');
    expect(ics).toContain('SUMMARY:Zuccaland\\, 2026\\; festa');
    expect(ics).toContain('UID:ZK26-7F3K@prolocogasperina.it');
  });
  it('Google Calendar senza il link personale', () => {
    const url = googleCalendarUrl(ev);
    expect(url).toContain('dates=20261024T130000Z%2F20261024T160000Z');
    expect(url).not.toContain('i-miei-biglietti');
  });
  it('giorno in italiano, ora di Roma', () => {
    expect(dayParts(new Date('2026-10-24T22:30:00Z'))).toEqual({ dow: 'DOM', day: '25', month: 'OTT' });
  });
});
