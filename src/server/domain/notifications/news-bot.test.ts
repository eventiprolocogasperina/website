// Notizie dal bot Telegram: testo, permessi, anteprima, pubblicazione una sola volta.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const { firstFreeSlug, handleNewsUpdate, isNewsCommand, parseNewsDraft, previewText, slugify } = await import('./news-bot');
type Deps = import('./news-bot').NewsBotDeps;
type Row = import('./news-bot').NewsRow;

describe('testo della notizia', () => {
  it('riconosce il comando, anche con il nome del bot', () => {
    expect(isNewsCommand('/notizia Titolo')).toBe(true);
    expect(isNewsCommand('/Notizia@ProLocoBot\nTitolo')).toBe(true);
    expect(isNewsCommand('/notizie')).toBe(false);
    expect(isNewsCommand(undefined)).toBe(false);
  });
  it('titolo sulla prima riga, testo sotto', () => {
    expect(parseNewsDraft('/notizia  Tombola di Natale \nVi aspettiamo\n\n\n\nin piazza')).toEqual({ title: 'Tombola di Natale', content: 'Vi aspettiamo\n\nin piazza' });
    expect(parseNewsDraft('/notizia\nTitolo\nTesto')).toEqual({ title: 'Titolo', content: 'Testo' });
  });
  it('errori chiari', () => {
    expect(parseNewsDraft('/notizia Solo titolo')).toHaveProperty('error');
    expect(parseNewsDraft('/notizia')).toHaveProperty('error');
    expect(parseNewsDraft(`/notizia ${'x'.repeat(151)}\ntesto`)).toHaveProperty('error');
  });
  it("l'anteprima, letta da Telegram come testo semplice, ridà la stessa bozza", () => {
    const d = { title: 'A & <B>', content: 'Riga 1\n\nRiga 2' };
    expect(previewText(d)).toBe('<b>A &amp; &lt;B&gt;</b>\n\nRiga 1\n\nRiga 2');
    expect(parseNewsDraft(`${d.title}\n\n${d.content}`)).toEqual(d);
  });
  it('slug senza accenti e senza doppioni', () => {
    expect(slugify('È arrivata la Befana! Perché?')).toBe('e-arrivata-la-befana-perche');
    expect(slugify('!!!')).toBe('notizia');
    expect(firstFreeSlug('a', ['a', 'a-2'])).toBe('a-3');
    expect(firstFreeSlug('b', ['a'])).toBe('b');
  });
});

function fakeDeps(over: Partial<Deps> = {}) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const rows: Row[] = [];
  const deps: Deps = {
    api: {
      call: async (method, body) => (calls.push({ method, body }), true),
      download: async () => Buffer.from('jpg'),
    },
    actor: async (id) => (id === 42 ? { user: { id: 'u', name: 'N', email: null }, device: null, legacy: false, grants: [{ role: 'editor', edition: null }], ip: null } : null),
    findById: async (id) => rows.find((r) => r.id === id) ?? null,
    slugsLike: async () => ['tombola-di-natale'],
    insert: async (row) => (rows.some((r) => r.id === row.id) ? false : (rows.push(row), true)),
    uploadPhoto: async (_d, id) => `https://res.cloudinary.com/x/${id}.jpg`,
    afterPublish: vi.fn(async () => {}),
    baseUrl: () => 'https://example.test',
    ...over,
  };
  return { deps, calls, rows };
}

const msg = (over: Record<string, unknown> = {}) => ({ message_id: 7, chat: { id: 42 }, from: { id: 42 }, ...over });

describe('bot /notizia', () => {
  it('ignora gli altri messaggi', async () => {
    const { deps, calls } = fakeDeps();
    expect(await handleNewsUpdate({ message: msg({ text: '/stato' }) }, deps)).toBe(false);
    expect(await handleNewsUpdate({ callback_query: { id: 'c', from: { id: 42 }, data: 'altro' } }, deps)).toBe(false);
    expect(calls).toEqual([]);
  });

  it('chi non è collegato riceve il proprio ID e nessuna anteprima', async () => {
    const { deps, calls } = fakeDeps();
    expect(await handleNewsUpdate({ message: msg({ from: { id: 99 }, text: '/notizia T\ntesto' }) }, deps)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.text).toContain('<code>99</code>');
  });

  it('foto con didascalia: anteprima con la stessa foto e i bottoni', async () => {
    const { deps, calls } = fakeDeps();
    await handleNewsUpdate({ message: msg({ caption: '/notizia Tombola\nStasera', photo: [{ file_id: 'small' }, { file_id: 'big' }] }) }, deps);
    expect(calls[0].method).toBe('sendPhoto');
    expect(calls[0].body).toMatchObject({ photo: 'big', caption: '<b>Tombola</b>\n\nStasera', parse_mode: 'HTML' });
    expect(JSON.stringify(calls[0].body.reply_markup)).toContain('notizia:pubblica');
  });

  it('Pubblica: foto su Cloudinary, notizia salvata una volta sola, link nella chat', async () => {
    const { deps, calls, rows } = fakeDeps();
    const preview = { message_id: 8, chat: { id: -1001 }, caption: 'Tombola di Natale\n\nStasera in piazza', photo: [{ file_id: 'big' }] };
    const tap = { callback_query: { id: 'c1', from: { id: 42 }, data: 'notizia:evidenza', message: preview } };
    await handleNewsUpdate(tap, deps);
    expect(rows).toEqual([
      {
        id: 'tg-g1001-8',
        slug: 'tombola-di-natale-2',
        title: 'Tombola di Natale',
        content: 'Stasera in piazza',
        coverImage: 'https://res.cloudinary.com/x/tg-g1001-8.jpg',
        featured: true,
        author: 'Pro Loco Gasperina',
      },
    ]);
    expect(deps.afterPublish).toHaveBeenCalledOnce();
    expect(calls.some((c) => c.method === 'editMessageReplyMarkup')).toBe(true);
    expect(calls.at(-1)?.body.text).toContain('https://example.test/notizie/tombola-di-natale-2');

    // Secondo tocco (o retry di Telegram): niente doppioni.
    await handleNewsUpdate({ callback_query: { ...tap.callback_query, id: 'c2' } }, deps);
    expect(rows).toHaveLength(1);
    expect(deps.afterPublish).toHaveBeenCalledOnce();
  });

  it('i bottoni li usa solo chi è abilitato', async () => {
    const { deps, calls, rows } = fakeDeps();
    await handleNewsUpdate({ callback_query: { id: 'c', from: { id: 5 }, data: 'notizia:pubblica', message: msg({ text: 'T\n\nx' }) } }, deps);
    expect(rows).toEqual([]);
    expect(calls).toEqual([{ method: 'answerCallbackQuery', body: { callback_query_id: 'c', text: 'Non sei abilitato a pubblicare notizie.' } }]);
  });

  it('Annulla: niente notizia, bottoni tolti', async () => {
    const { deps, calls, rows } = fakeDeps();
    await handleNewsUpdate({ callback_query: { id: 'c', from: { id: 42 }, data: 'notizia:annulla', message: msg({ text: 'T\n\nx' }) } }, deps);
    expect(rows).toEqual([]);
    expect(calls.map((c) => c.method)).toEqual(['editMessageReplyMarkup', 'answerCallbackQuery', 'sendMessage']);
  });

  it('se la foto non si scarica non pubblica e lo dice', async () => {
    const { deps, calls, rows } = fakeDeps();
    deps.api.download = async () => null;
    await handleNewsUpdate({ callback_query: { id: 'c', from: { id: 42 }, data: 'notizia:pubblica', message: msg({ caption: 'T\n\nx', photo: [{ file_id: 'f' }] }) } }, deps);
    expect(rows).toEqual([]);
    expect(String(calls.at(-1)?.body.text)).toContain('Non riesco a scaricare la foto');
  });
});
