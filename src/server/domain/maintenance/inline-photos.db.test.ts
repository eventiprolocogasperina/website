import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { closeTestDb, getDb } from '@/test/pg-client';
import { anon, owner } from '@/test/fixtures';
import { inlinePhotoReport, moveInlinePhotos } from './inline-photos';

const uploads: string[] = [];
vi.mock('cloudinary', () => ({
  v2: {
    config: () => {},
    uploader: {
      upload: async (_data: string, o: { folder: string; public_id: string }) => {
        uploads.push(o.public_id);
        return { secure_url: `https://res.cloudinary.com/test/image/upload/${o.folder}/${o.public_id}.png` };
      },
    },
  },
}));

process.env.CLOUDINARY_CLOUD_NAME = 'test';
process.env.CLOUDINARY_API_KEY = 'test';
process.env.CLOUDINARY_API_SECRET = 'test';

const photo = 'data:image/png;base64,' + Buffer.from('foto di prova'.repeat(50)).toString('base64');
const rows = async (q: ReturnType<typeof sql>) => ((await getDb().execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows;

afterAll(closeTestDb);

describe('foto base64 nel database', () => {
  it('le conta, le sposta su Cloudinary una volta sola e lascia il link; il registro non si tocca', async () => {
    await getDb().execute(sql`
      insert into news (id, slug, title, "coverImage", content, "publishedAt", featured, config)
      values ('n-foto', 'n-foto', 'Notizia', ${photo}, ${'testo ![x](' + photo + ') fine'}, '2026-12-01', false,
              ${JSON.stringify({ photos: [{ src: photo, alt: '' }] })}::jsonb)`);
    await getDb().execute(sql`insert into audit_log (actor_label, action, after) values ('test', 'test.photo', ${JSON.stringify({ img: photo })}::jsonb)`);

    const before = await inlinePhotoReport(owner);
    const cols = before.columns.map((c) => `${c.table}.${c.column}`);
    expect(cols).toEqual(expect.arrayContaining(['news.coverImage', 'news.content', 'news.config']));
    expect(before.columns.find((c) => c.table === 'audit_log')?.protected).toBe(true);

    const res = await moveInlinePhotos(owner);
    expect(res.done).toBe(true);
    expect(res.changed).toBe(3);
    expect(uploads).toHaveLength(1);

    const [n] = await rows(sql`select "coverImage" as c, content, config::text as config from news where id = 'n-foto'`);
    expect(n.c).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    expect(String(n.content)).not.toContain('data:image');
    expect(String(n.config)).not.toContain('data:image');
    expect(JSON.parse(String(n.config)).photos[0].src).toBe(n.c);

    const after = await inlinePhotoReport(owner);
    expect(after.movableRows).toBe(0);
    expect(after.columns.every((c) => c.protected)).toBe(true);
  });

  it('senza permessi rifiuta', async () => {
    await expect(inlinePhotoReport(anon)).rejects.toThrow();
  });
});

describe('spostamento notturno', () => {
  it('non fa nulla se non ci sono foto', async () => {
    const { moveInlinePhotosWhenIdle } = await import('./inline-photos');
    const { systemCtx } = await import('@/server/auth/context-shared');
    expect(await moveInlinePhotosWhenIdle(systemCtx('test'), 10_000)).toBeNull();
  });
});
