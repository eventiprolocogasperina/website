// Sposta su Cloudinary le foto salvate nel database come testo base64 ("data:image/...;base64,...")
// e al loro posto lascia il link https. Le foto nel database facevano pesare ogni lettura megabyte:
// il 22-11-2026 Neon gratuito ha esaurito i 5 GB di traffico del mese.
//
// Uso (in produzione solo con il consenso di Niccolo, §18.4):
//   node scripts/db/foto-su-cloudinary.mjs              → conta e basta: tabelle, righe, MB. Non scrive nulla.
//   node scripts/db/foto-su-cloudinary.mjs --conferma   → carica su Cloudinary e aggiorna le righe
// Variabili: POSTGRES_URL e CLOUDINARY_* (da .env.local).
//
// Sicurezza:
// - prima di ogni modifica la riga originale va in un file di backup (backup-foto-<data>.jsonl.gz);
// - l'aggiornamento avviene solo se la cella è ancora identica a quella letta (md5), altrimenti la salta;
// - le tabelle del registro (audit/log) non si toccano (§18.5), si elencano soltanto;
// - foto identiche finiscono in un solo file Cloudinary (nome = impronta sha1).
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';
import { v2 as cloudinary } from 'cloudinary';
import { config } from 'dotenv';
import pg from 'pg';

config({ path: '.env.local', quiet: true });

const url = process.env.POSTGRES_URL;
if (!url) {
  console.error('POSTGRES_URL mancante');
  process.exit(1);
}
const confirm = process.argv.includes('--conferma');
const FOLDER = 'pro-loco-gasperina/dal-database';
const DATA_URI = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;
const SKIP_TABLE = /audit|registro|log|journal|migrations/i;
const q = (id) => `"${id.replace(/"/g, '""')}"`;
const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex');
const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' MB';

const client = new pg.Client({ connectionString: url });
await client.connect();
console.log(`Database: ${new URL(url).host}${confirm ? '' : '  (solo conteggio, non scrivo nulla)'}`);

// 1. Colonne di testo o JSON, e quante celle contengono foto base64 (calcolato dal database: poco traffico).
const { rows: cols } = await client.query(`
  select c.table_name, c.column_name, c.data_type
  from information_schema.columns c
  join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
  where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
    and c.data_type in ('text', 'character varying', 'json', 'jsonb')
  order by c.table_name, c.column_name`);

const found = [];
for (const { table_name: table, column_name: column, data_type: type } of cols) {
  const { rows } = await client.query(
    `select count(*)::int as n, coalesce(sum(length(${q(column)}::text)), 0)::bigint as bytes
     from ${q(table)} where ${q(column)}::text like '%data:image/%'`,
  );
  if (rows[0].n > 0) found.push({ table, column, type, rows: rows[0].n, bytes: Number(rows[0].bytes) });
}

if (!found.length) {
  console.log('Nessuna foto base64 nel database.');
  await client.end();
  process.exit(0);
}
let total = 0;
for (const f of found) {
  total += f.bytes;
  console.log(`${SKIP_TABLE.test(f.table) ? '[registro, non tocco] ' : ''}${f.table}.${f.column}: ${f.rows} righe, ${mb(f.bytes)}`);
}
console.log(`Totale: ${mb(total)}`);
if (!confirm) {
  console.log('Per spostarle su Cloudinary rilancia con --conferma.');
  await client.end();
  process.exit(0);
}

// 2. Spostamento.
for (const k of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
  if (!process.env[k]) {
    console.error(`${k} mancante`);
    process.exit(1);
  }
}
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const uploaded = new Map();
async function toUrl(dataUri) {
  const id = createHash('sha1').update(dataUri).digest('hex').slice(0, 24);
  if (!uploaded.has(id)) {
    const res = await cloudinary.uploader.upload(dataUri, { folder: FOLDER, public_id: id, overwrite: false, unique_filename: false, resource_type: 'image' });
    uploaded.set(id, res.secure_url);
  }
  return uploaded.get(id);
}

async function primaryKey(table) {
  const { rows } = await client.query(
    `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = $1::regclass and i.indisprimary`,
    [q(table)],
  );
  return rows.length === 1 ? rows[0].attname : null;
}

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const backupPath = `backup-foto-${stamp}.jsonl.gz`;
const gzip = createGzip();
const backupDone = new Promise((resolve, reject) => gzip.pipe(createWriteStream(backupPath)).on('finish', resolve).on('error', reject));

let changed = 0;
let skipped = 0;
for (const f of found) {
  if (SKIP_TABLE.test(f.table)) continue;
  const pk = await primaryKey(f.table);
  if (!pk) {
    console.log(`${f.table}: nessuna chiave primaria semplice, salto (${f.rows} righe).`);
    skipped += f.rows;
    continue;
  }
  const cast = f.type === 'json' || f.type === 'jsonb' ? `::${f.type}` : '';
  // Prima solo le chiavi, poi una riga alla volta: poca memoria e niente letture ripetute.
  const { rows: ids } = await client.query(`select ${q(pk)} as id from ${q(f.table)} where ${q(f.column)}::text like '%data:image/%'`);
  for (const { id } of ids) {
    const { rows } = await client.query(`select ${q(f.column)}::text as v from ${q(f.table)} where ${q(pk)} = $1`, [id]);
    const before = rows[0]?.v;
    if (!before) continue;
    const matches = [...new Set(before.match(DATA_URI) ?? [])];
    if (!matches.length) continue;
    let after = before;
    for (const m of matches) after = after.split(m).join(await toUrl(m));
    gzip.write(JSON.stringify({ table: f.table, column: f.column, pk, id, before }) + '\n');
    const res = await client.query(
      `update ${q(f.table)} set ${q(f.column)} = $1${cast} where ${q(pk)} = $2 and md5(${q(f.column)}::text) = $3`,
      [after, id, md5(before)],
    );
    if (res.rowCount === 1) {
      changed++;
      console.log(`${f.table}.${f.column} ${id}: ${matches.length} foto → Cloudinary (${mb(before.length)} → ${(after.length / 1024).toFixed(1)} KB)`);
    } else {
      skipped++;
      console.log(`${f.table}.${f.column} ${id}: cambiata nel frattempo, salto.`);
    }
  }
}
gzip.end();
await backupDone;
await client.end();
console.log(`Fatto: ${changed} celle aggiornate, ${skipped} saltate, ${uploaded.size} foto su Cloudinary (${FOLDER}). Backup: ${backupPath}`);
