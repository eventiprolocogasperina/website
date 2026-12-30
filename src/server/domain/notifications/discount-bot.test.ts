// /sconto dal bot Telegram: permessi, anteprima, creazione una sola volta, utilizzi di un codice.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const { draftFromPreview, handleDiscountUpdate, previewText } = await import('./discount-bot');
type Deps = import('./discount-bot').DiscountBotDeps;

const editionRows = [{ slug: 'natale-2026', title: 'Natale a Gasperina', status: 'on_sale', startsAt: new Date('2026-12-20T10:00:00Z') }];

/** Telegram rimanda il testo dell'anteprima senza HTML. */
const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function fakeDeps(over: Partial<Deps> = {}) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const created: { slug: string; code: string; value: number }[] = [];
  const deps: Deps = {
    api: { call: async (method, body) => (calls.push({ method, body }), true), download: async () => null },
    actor: async (id) =>
      id === 42 ? { user: { id: 'u', name: 'N', email: null }, device: null, legacy: false, grants: [{ role: 'admin', edition: null }], ip: null } : id === 7 ? { user: { id: 'c', name: 'C', email: null }, device: null, legacy: false, grants: [{ role: 'cashier', edition: 'natale-2026' }], ip: null } : null,
    editions: async () => editionRows,
    running: async () => editionRows,
    findCode: async (code) => (created.some((c) => c.code === code) || code === 'ESISTE' ? { id: '11111111-1111-1111-1111-111111111111' } : null),
    usage: async () => ({ code: 'ESISTE', editionTitle: 'Natale a Gasperina', uses: 3, maxUses: 10, legacyUses: 0, notCounted: 1, discountCents: 1500, lastUsedAt: '2026-12-21T18:00:00Z', active: true }),
    create: vi.fn(async (_ctx, slug, d) => (created.push({ slug, code: d.code, value: d.value }), { id: '22222222-2222-2222-2222-222222222222' })),
    today: () => '2026-12-01',
    baseUrl: () => 'https://example.test',
    ...over,
  };
  return { deps, calls, created };
}

const msg = (text: string, from = 42) => ({ message: { message_id: 5, chat: { id: 1 }, from: { id: from }, text } });

describe('/sconto', () => {
  it("l'anteprima si rilegge uguale", () => {
    const d = { code: 'BEFANA', generated: false, kind: 'fixed' as const, value: 250, edition: { slug: 'natale-2026', title: 'Natale a Gasperina' }, maxUses: 30, validFrom: '2026-12-20', validUntil: '2027-01-06' };
    expect(draftFromPreview(plain(previewText(d)))).toEqual({ code: 'BEFANA', kind: 'fixed', value: 250, editionSlug: 'natale-2026', maxUses: 30, validFrom: '2026-12-20', validUntil: '2027-01-06' });
    expect(draftFromPreview(plain(previewText({ ...d, kind: 'percent', value: 15, maxUses: null, validFrom: null, validUntil: null })))).toMatchObject({ kind: 'percent', value: 15, maxUses: null, validFrom: null, validUntil: null });
  });

  it('chi non è collegato o non gestisce il catalogo non crea codici', async () => {
    const { deps, calls } = fakeDeps();
    expect(await handleDiscountUpdate(msg('/sconto 10%', 99), deps)).toBe(true);
    expect(String(calls[0].body.text)).toContain('persone collegate');
    await handleDiscountUpdate(msg('/sconto 10%', 7), deps);
    expect(String(calls[1].body.text)).toContain('non ha il permesso');
  });

  it('anteprima, poi Crea una sola volta', async () => {
    const { deps, calls, created } = fakeDeps();
    await handleDiscountUpdate(msg('/sconto NATALE5 5 euro 20 usi'), deps);
    const preview = calls.at(-1)!;
    expect(preview.body.reply_markup).toBeTruthy();
    const message = { message_id: 9, chat: { id: 1 }, text: plain(String(preview.body.text)) };
    const tap = { callback_query: { id: 'q', from: { id: 42 }, data: 'sconto:crea', message } };
    await handleDiscountUpdate(tap, deps);
    expect(created).toEqual([{ slug: 'natale-2026', code: 'NATALE5', value: 500 }]);
    expect(String(calls.at(-1)!.body.text)).toContain('creato');
    await handleDiscountUpdate(tap, deps);
    expect(created).toHaveLength(1);
  });

  it('un codice che esiste: quante volte è stato usato, senza nomi', async () => {
    const { deps, calls } = fakeDeps();
    await handleDiscountUpdate(msg('/sconto esiste'), deps);
    const text = String(calls[0].body.text);
    expect(text).toContain('Usato <b>3</b> volte su 10');
    expect(text).toContain('/admin/sconti/11111111');
  });

  it('non è suo un altro comando', async () => {
    const { deps } = fakeDeps();
    expect(await handleDiscountUpdate(msg('/scontrino'), deps)).toBe(false);
    expect(await handleDiscountUpdate({ callback_query: { id: 'q', from: { id: 42 }, data: 'notizia:pubblica' } }, deps)).toBe(false);
  });
});
