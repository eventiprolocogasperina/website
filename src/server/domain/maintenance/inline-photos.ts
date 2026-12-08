import 'server-only';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { v2 as cloudinary } from 'cloudinary';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';

/*
 * Foto salvate nel database come testo base64 ("data:image/...;base64,..."): le vecchie versioni dei moduli
 * Evento e Notizia le mettevano lì, e ogni lettura di una pagina pesava megabyte (Neon gratuito ha esaurito
 * i 5 GB del mese il 22-11 e il 04-12-2026). Da Sistema → Manutenzione l'admin le conta e le sposta su
 * Cloudinary: al loro posto resta il link. Stessa logica di scripts/db/foto-su-cloudinary.mjs, ma gira
 * su Vercel (che raggiunge Neon e Cloudinary) a piccoli lotti, entro il tempo di una funzione.
 * Le tabelle del registro non si toccano (§18.5). Una cella si aggiorna solo se non è cambiata nel frattempo.
 */

const FOLDER = 'pro-loco-gasperina/dal-database';
const DATA_URI = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;
const SKIP_TABLE = /audit|registro|log|journal|migrations/i;
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');

export type InlinePhotoColumn = { table: string; column: string; rows: number; bytes: number; protected: boolean };
export type InlinePhotoReport = { columns: InlinePhotoColumn[]; totalBytes: number; movableRows: number };
export type MoveResult = { changed: number; skipped: number; uploaded: number; done: boolean; report: InlinePhotoReport };

type Col = { table: string; column: string; type: string };
type Row = Record<string, unknown>;

async function rows<T extends Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  const res = (await getDb().execute(query)) as unknown as { rows: T[] };
  return res.rows;
}

function assertManage(ctx: Ctx) {
  // Il cron notturno (ctx di sistema) le sposta da solo; dall'admin serve settings.manage.
  if (!ctx.system && !can(ctx, 'settings.manage')) throw new DomainError('FORBIDDEN');
}

async function textColumns(): Promise<Col[]> {
  const list = await rows<{ table_name: string; column_name: string; data_type: string }>(sql`
    select c.table_name, c.column_name, c.data_type
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.data_type in ('text', 'character varying', 'json', 'jsonb')
    order by c.table_name, c.column_name`);
  return list.map((r) => ({ table: r.table_name, column: r.column_name, type: r.data_type }));
}

/** Quante celle contengono foto base64 e quanto pesano. Il conto lo fa il database: poco traffico. */
export async function inlinePhotoReport(ctx: Ctx): Promise<InlinePhotoReport> {
  assertManage(ctx);
  const columns: InlinePhotoColumn[] = [];
  for (const c of await textColumns()) {
    const col = sql.identifier(c.column);
    const [r] = await rows<{ n: number; bytes: string }>(
      sql`select count(*)::int as n, coalesce(sum(length(${col}::text)), 0)::bigint as bytes from ${sql.identifier(c.table)} where ${col}::text like '%data:image/%'`,
    );
    if (r.n > 0) columns.push({ table: c.table, column: c.column, rows: r.n, bytes: Number(r.bytes), protected: SKIP_TABLE.test(c.table) });
  }
  return {
    columns,
    totalBytes: columns.reduce((a, c) => a + c.bytes, 0),
    movableRows: columns.filter((c) => !c.protected).reduce((a, c) => a + c.rows, 0),
  };
}

async function primaryKey(table: string): Promise<string | null> {
  const list = await rows<{ attname: string }>(sql`
    select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = ${`"${table.replace(/"/g, '""')}"`}::regclass and i.indisprimary`);
  return list.length === 1 ? list[0].attname : null;
}

function configureCloudinary() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) throw new DomainError('VALIDATION', { message: 'Cloudinary non è configurato.' });
  cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET });
}

/**
 * Sposta su Cloudinary le foto di un lotto di celle, fino a `budgetMs`. Si richiama finché `done`.
 * Foto identiche finiscono in un solo file (nome = impronta sha1), quindi rilanciare non crea doppioni.
 */
export async function moveInlinePhotos(ctx: Ctx, budgetMs = 40_000): Promise<MoveResult> {
  assertManage(ctx);
  configureCloudinary();
  const started = Date.now();
  const uploaded = new Map<string, string>();
  const toUrl = async (dataUri: string) => {
    const id = createHash('sha1').update(dataUri).digest('hex').slice(0, 24);
    if (!uploaded.has(id)) {
      const res = await cloudinary.uploader.upload(dataUri, { folder: FOLDER, public_id: id, overwrite: false, unique_filename: false, resource_type: 'image' });
      uploaded.set(id, res.secure_url);
    }
    return uploaded.get(id)!;
  };

  let changed = 0;
  let skipped = 0;
  let outOfTime = false;
  const before = await inlinePhotoReport(ctx);
  outer: for (const c of before.columns) {
    if (c.protected) continue;
    const pk = await primaryKey(c.table);
    if (!pk) {
      skipped += c.rows;
      continue;
    }
    const table = sql.identifier(c.table);
    const col = sql.identifier(c.column);
    const key = sql.identifier(pk);
    const ids = await rows<{ id: unknown }>(sql`select ${key} as id from ${table} where ${col}::text like '%data:image/%'`);
    for (const { id } of ids) {
      if (Date.now() - started > budgetMs) {
        outOfTime = true;
        break outer;
      }
      const [cell] = await rows<{ v: string | null; t: string }>(sql`select ${col}::text as v, pg_typeof(${col})::text as t from ${table} where ${key} = ${id}`);
      const value = cell?.v;
      if (!value) continue;
      const matches = [...new Set(value.match(DATA_URI) ?? [])];
      if (!matches.length) continue;
      let next = value;
      for (const m of matches) next = next.split(m).join(await toUrl(m));
      const cast = cell.t === 'json' || cell.t === 'jsonb' ? sql.raw(`::${cell.t}`) : sql.raw('');
      const res = (await getDb().execute(
        sql`update ${table} set ${col} = ${next}${cast} where ${key} = ${id} and md5(${col}::text) = ${md5(value)}`,
      )) as unknown as { rowCount: number };
      if (res.rowCount === 1) changed++;
      else skipped++;
    }
  }

  const report = await inlinePhotoReport(ctx);
  await audit(getDb(), ctx, 'maintenance.inline_photos_moved', {
    entityType: 'database',
    after: { changed, skipped, uploaded: uploaded.size, folder: FOLDER, remainingRows: report.movableRows },
  });
  return { changed, skipped, uploaded: uploaded.size, done: !outOfTime && report.movableRows === 0, report };
}

/**
 * Per il cron notturno: sposta le foto rimaste solo se non c'è nessuna cassa aperta (§18.10: niente lavoro
 * sul database durante le vendite) e solo se ce ne sono. Restituisce null quando non fa nulla.
 */
export async function moveInlinePhotosWhenIdle(ctx: Ctx, budgetMs: number): Promise<{ changed: number; uploaded: number; remaining: number } | { skipped: 'cassa aperta' } | null> {
  const [open] = await rows<{ n: number }>(sql`select count(*)::int as n from cash_sessions where closed_at is null`);
  if (open.n > 0) return { skipped: 'cassa aperta' };
  const report = await inlinePhotoReport(ctx);
  if (report.movableRows === 0) return null;
  const res = await moveInlinePhotos(ctx, budgetMs);
  return { changed: res.changed, uploaded: res.uploaded, remaining: res.report.movableRows };
}
