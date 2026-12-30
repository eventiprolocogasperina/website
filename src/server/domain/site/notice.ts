import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { z } from 'zod';
import { parseSiteNotice, SITE_NOTICE_KEY, SITE_NOTICE_MAX_HOURS, SiteNotice, SITE_NOTICE_TONES } from '@/lib/public/site-notice';
import type { Ctx } from '@/server/auth/context-shared';
import { can } from '@/server/auth/permissions';
import { getDb } from '@/server/db/client';
import { siteSettings } from '@/server/db/schema';
import { audit } from '@/server/domain/audit';
import { DomainError } from '@/server/domain/errors';

/*
 * Avviso rapido in cima al sito (site_settings.site_notice). Lo scrive chi ha `content.edit`, per ora
 * dalla Mini App Telegram. Il layout lo legge da una cache di 5 minuti, svuotata a ogni salvataggio.
 */

export const NOTICE_CACHE_TAG = 'site-notice';

async function readNotice(): Promise<SiteNotice | null> {
  try {
    const [row] = await getDb().select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, SITE_NOTICE_KEY));
    return parseSiteNotice(row?.value);
  } catch {
    return null; // Mai una pagina rotta per colpa dell'avviso.
  }
}

/** Per il layout pubblico: l'avviso salvato (anche scaduto: il componente controlla l'ora). */
export const getSiteNotice = unstable_cache(readNotice, ['site-notice'], { tags: [NOTICE_CACHE_TAG], revalidate: 300 });

/** Per chi lo modifica: senza cache. */
export const currentSiteNotice = readNotice;

export const NoticeInput = z.object({
  text: z.string(),
  href: z.string().nullish(),
  tone: z.enum(SITE_NOTICE_TONES).default('warning'),
  /** Per quante ore resta visibile. */
  hours: z.number().int().min(1).max(SITE_NOTICE_MAX_HOURS),
});

export async function saveSiteNotice(ctx: Ctx, input: z.input<typeof NoticeInput>, now = new Date()): Promise<SiteNotice> {
  if (!can(ctx, 'content.edit')) throw new DomainError('FORBIDDEN');
  const d = NoticeInput.parse(input);
  const notice = SiteNotice.parse({ text: d.text, href: d.href, tone: d.tone, until: new Date(now.getTime() + d.hours * 3_600_000).toISOString(), by: ctx.user?.name ?? null, at: now.toISOString() });
  const db = getDb();
  await db
    .insert(siteSettings)
    .values({ key: SITE_NOTICE_KEY, value: JSON.stringify(notice) })
    .onConflictDoUpdate({ target: siteSettings.key, set: { value: JSON.stringify(notice), updatedAt: sql`CURRENT_TIMESTAMP` } });
  await audit(db, ctx, 'site.notice_published', { entityType: 'site_setting', entityId: SITE_NOTICE_KEY, after: { text: notice.text, href: notice.href, tone: notice.tone, until: notice.until } });
  return notice;
}

export async function clearSiteNotice(ctx: Ctx): Promise<void> {
  if (!can(ctx, 'content.edit')) throw new DomainError('FORBIDDEN');
  const db = getDb();
  const [before] = await db.delete(siteSettings).where(eq(siteSettings.key, SITE_NOTICE_KEY)).returning({ value: siteSettings.value });
  if (before) await audit(db, ctx, 'site.notice_removed', { entityType: 'site_setting', entityId: SITE_NOTICE_KEY, before: { text: parseSiteNotice(before.value)?.text ?? null } });
}
