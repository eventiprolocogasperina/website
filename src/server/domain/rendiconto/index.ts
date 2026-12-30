import "server-only";
// Rendiconto per cassa (Modello D) dell'associazione, per anno solare. Le voci si calcolano da:
// incassi del sito e della cassa (pagamenti riusciti meno rimborsi pagati, alla data dell'incasso),
// costi pagati (alla data del pagamento) e prima nota. Ogni voce si può correggere a mano.
// L'anno approvato si blocca sui valori del momento, che diventano il confronto dell'anno dopo.
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { romeDateKey } from "@/lib/dates";
import {
  ALL_KEYS,
  BANK,
  CASH,
  DEFAULT_EDITION_SECTION,
  DEFAULT_HEADER,
  EDITION_SECTIONS,
  costLine,
  editionIncomeLine,
  isLineKey,
  lineByKey,
  quadrature,
  type EditionSection,
  type LineKey,
  type Values,
} from "@/lib/modello-d";
import type { Ctx } from "@/server/auth/context-shared";
import { can } from "@/server/auth/permissions";
import { getDb, withTransaction, type Tx } from "@/server/db/client";
import { editionAdminHref } from "@/lib/merch";
import {
  costs,
  editions,
  ordersV2,
  payments,
  refundsV2,
  rendicontoEditionSections,
  rendicontoEntries,
  rendicontoYears,
} from "@/server/db/schema";
import { audit } from "@/server/domain/audit";
import { DomainError } from "@/server/domain/errors";
import { parseModelXlsx, XlsxError } from "./excel";

type YearRow = typeof rendicontoYears.$inferSelect;
export type EntryRow = typeof rendicontoEntries.$inferSelect & {
  editionTitle: string | null;
};
type Account = "cash" | "bank";

function assertCan(ctx: Ctx) {
  if (!can(ctx, "rendiconto.manage")) throw new DomainError("FORBIDDEN");
}

const YEAR = z.number().int().min(2000).max(2100);
const ROME = sql.raw(`'Europe/Rome'`);

// ─── Calcolo ───────────────────────────────────────────────────────────────

/** Da dove viene un importo calcolato: per mostrarlo accanto alla voce. */
/** Una voce di dettaglio di una riga del modello: un incasso, un costo o un movimento di prima nota. */
export type Source = {
  line: LineKey;
  kind: "income" | "cost" | "entry";
  label: string;
  /** Riga in più (fornitore, conto, evento). */
  detail?: string;
  /** aaaa-mm-gg, se la voce ha una data sola. */
  date?: string;
  cents: number;
  href?: string;
  /** Movimento di prima nota: si modifica dalla riga. */
  entryId?: string;
};

const METHOD_LABELS: Record<string, string> = {
  nexi: "biglietti online (Nexi)",
  cash: "cassa, contanti",
  card_pos: "cassa, POS",
  bank_transfer: "bonifici",
};
const ACCOUNT_LABELS: Record<string, string> = {
  cash: "Cassa contanti",
  bank: "Conto bancario",
};

export type EditionFlow = {
  id: string;
  slug: string;
  title: string;
  section: EditionSection;
  /** `chosen` scelta a mano; `suggested` presa dall'edizione precedente dello stesso format o di default. */
  sectionSource: "chosen" | "suggested";
  incomeCents: number;
  costCents: number;
  /** Prima nota collegata all'edizione (entrate meno uscite), per le raccolte fondi. */
  entriesInCents: number;
  entriesOutCents: number;
};

export type Computed = {
  values: Values;
  sources: Source[];
  editions: EditionFlow[];
  /** Movimenti di cassa e banca dell'anno (per i saldi al 31/12 attesi). */
  flows: Record<Account, number>;
  unpaidCosts: number;
  hasData: boolean;
};

const paymentAccount = (method: string): Account | null =>
  method === "complimentary" ? null : method === "cash" ? "cash" : "bank";
const costAccount = (method: string): Account =>
  method === "cash" ? "cash" : "bank";
const yearOf = (col: unknown) => sql`extract(year from ${col})::int`;

/** Sezioni scelte e suggerite per un insieme di edizioni. */
async function sectionsFor(
  ids: string[],
): Promise<
  Map<string, { section: EditionSection; source: "chosen" | "suggested" }>
> {
  const out = new Map<
    string,
    { section: EditionSection; source: "chosen" | "suggested" }
  >();
  if (!ids.length) return out;
  const db = getDb();
  const [chosen, eds] = await Promise.all([
    db
      .select({
        editionId: rendicontoEditionSections.editionId,
        section: rendicontoEditionSections.section,
        seriesId: editions.seriesId,
        startsAt: editions.startsAt,
      })
      .from(rendicontoEditionSections)
      .innerJoin(editions, eq(editions.id, rendicontoEditionSections.editionId))
      .orderBy(desc(editions.startsAt)),
    db
      .select({ id: editions.id, seriesId: editions.seriesId })
      .from(editions)
      .where(inArray(editions.id, ids)),
  ]);
  for (const e of eds) {
    const own = chosen.find((c) => c.editionId === e.id);
    if (own) {
      out.set(e.id, {
        section: own.section as EditionSection,
        source: "chosen",
      });
      continue;
    }
    const sibling = e.seriesId
      ? chosen.find((c) => c.seriesId === e.seriesId)
      : undefined;
    out.set(e.id, {
      section:
        (sibling?.section as EditionSection | undefined) ??
        DEFAULT_EDITION_SECTION,
      source: "suggested",
    });
  }
  return out;
}

/** Voci calcolate dai dati del sito e dalla prima nota per l'anno. */
export async function computeYear(year: number): Promise<Computed> {
  const db = getDb();
  const [pay, ref, costRows, unpaid, entries] = await Promise.all([
    db
      .select({
        editionId: ordersV2.editionId,
        method: payments.method,
        cents: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int`,
      })
      .from(payments)
      .innerJoin(ordersV2, eq(ordersV2.id, payments.orderId))
      .where(
        and(
          eq(payments.status, "succeeded"),
          isNull(ordersV2.deletedAt),
          ne(payments.method, "complimentary"),
          sql`${yearOf(sql`${payments.receivedAt} at time zone ${ROME}`)} = ${year}`,
        ),
      )
      .groupBy(ordersV2.editionId, payments.method),
    db
      .select({
        editionId: ordersV2.editionId,
        method: refundsV2.method,
        cents: sql<number>`coalesce(sum(${refundsV2.amountCents}), 0)::int`,
      })
      .from(refundsV2)
      .innerJoin(ordersV2, eq(ordersV2.id, refundsV2.orderId))
      .where(
        and(
          eq(refundsV2.status, "paid"),
          ne(refundsV2.method, "complimentary"),
          sql`${yearOf(sql`coalesce(${refundsV2.processedAt}, ${refundsV2.updatedAt}) at time zone ${ROME}`)} = ${year}`,
        ),
      )
      .groupBy(ordersV2.editionId, refundsV2.method),
    db
      .select({
        id: costs.id,
        editionId: costs.editionId,
        category: costs.category,
        line: costs.rendicontoLine,
        cents: costs.amountCents,
        method: costs.paymentMethod,
        description: costs.description,
        supplier: costs.supplier,
        paidAt: costs.paidAt,
      })
      .from(costs)
      .where(
        and(
          isNull(costs.voidedAt),
          eq(costs.paid, true),
          isNotNull(costs.paidAt),
          sql`${yearOf(costs.paidAt)} = ${year}`,
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(costs)
      .where(
        and(
          isNull(costs.voidedAt),
          eq(costs.paid, false),
          sql`${yearOf(costs.spentOn)} = ${year}`,
        ),
      ),
    db
      .select()
      .from(rendicontoEntries)
      .where(
        and(
          isNull(rendicontoEntries.voidedAt),
          sql`${yearOf(rendicontoEntries.entryDate)} = ${year}`,
        ),
      ),
  ]);

  const editionIds = [
    ...new Set(
      [
        ...pay.map((p) => p.editionId),
        ...ref.map((r) => r.editionId),
        ...costRows.map((c) => c.editionId),
        ...entries.map((e) => e.editionId),
      ].filter((x): x is string => !!x),
    ),
  ];
  const [eds, sections] = await Promise.all([
    editionIds.length
      ? db
          .select({
            id: editions.id,
            slug: editions.slug,
            title: editions.title,
            startsAt: editions.startsAt,
          })
          .from(editions)
          .where(inArray(editions.id, editionIds))
          .orderBy(asc(editions.startsAt))
      : Promise.resolve([]),
    sectionsFor(editionIds),
  ]);

  const values: Values = {};
  const sources: Source[] = [];
  const flows: Record<Account, number> = { cash: 0, bank: 0 };
  const addValue = (line: LineKey, cents: number) =>
    (values[line] = (values[line] ?? 0) + cents);
  const addSource = (s: Source) => {
    if (s.cents) sources.push(s);
  };

  const flowsByEdition = new Map<string, EditionFlow>();
  for (const e of eds) {
    const s = sections.get(e.id)!;
    flowsByEdition.set(e.id, {
      id: e.id,
      slug: e.slug,
      title: e.title,
      section: s.section,
      sectionSource: s.source,
      incomeCents: 0,
      costCents: 0,
      entriesInCents: 0,
      entriesOutCents: 0,
    });
  }

  for (const p of pay) {
    const acc = paymentAccount(p.method);
    if (!acc) continue;
    flows[acc] += p.cents;
    const e = flowsByEdition.get(p.editionId)!;
    e.incomeCents += p.cents;
    addSource({
      line: editionIncomeLine(e.section),
      kind: "income",
      label: `${e.title}: ${METHOD_LABELS[p.method] ?? p.method}`,
      cents: p.cents,
      href: editionAdminHref(e.slug, "statistiche"),
    });
  }
  for (const r of ref) {
    const acc = paymentAccount(r.method);
    if (!acc) continue;
    flows[acc] -= r.cents;
    const e = flowsByEdition.get(r.editionId)!;
    e.incomeCents -= r.cents;
    addSource({
      line: editionIncomeLine(e.section),
      kind: "income",
      label: `${e.title}: rimborsi pagati`,
      cents: -r.cents,
      href: editionAdminHref(e.slug, "rimborsi"),
    });
  }
  for (const e of flowsByEdition.values()) {
    const line = editionIncomeLine(e.section);
    addValue(line, e.incomeCents);
  }
  for (const c of costRows) {
    const e = c.editionId ? flowsByEdition.get(c.editionId) : undefined;
    const line =
      c.line && isLineKey(c.line)
        ? c.line
        : costLine(c.category, e?.section ?? null);
    addValue(line, c.cents);
    addSource({
      line,
      kind: "cost",
      label: c.description,
      detail: [e ? e.title : "Costo generale", c.supplier]
        .filter(Boolean)
        .join(" · "),
      date: c.paidAt ?? undefined,
      cents: c.cents,
      href: e ? editionAdminHref(e.slug, "costi") : "/admin/costi",
    });
    if (e) e.costCents += c.cents;
    flows[costAccount(c.method)] -= c.cents;
  }
  for (const en of entries) {
    const acc = en.account as Account;
    if (!en.line) {
      // Giroconto: sposta denaro tra cassa e banca, non è né entrata né uscita.
      flows[acc] -= en.amountCents;
      flows[en.toAccount as Account] += en.amountCents;
      continue;
    }
    const def = lineByKey(en.line);
    if (!def) continue;
    addValue(en.line, en.amountCents);
    addSource({
      line: en.line,
      kind: "entry",
      label: en.description,
      detail: `Prima nota · ${ACCOUNT_LABELS[en.account] ?? en.account}`,
      date: en.entryDate,
      cents: en.amountCents,
      entryId: en.id,
    });
    const sign = def.side === "E" ? 1 : -1;
    flows[acc] += sign * en.amountCents;
    const e = en.editionId ? flowsByEdition.get(en.editionId) : undefined;
    if (e) {
      if (sign > 0) e.entriesInCents += en.amountCents;
      else e.entriesOutCents += en.amountCents;
    }
  }
  return {
    values,
    sources,
    editions: [...flowsByEdition.values()],
    flows,
    unpaidCosts: unpaid[0]?.n ?? 0,
    hasData: pay.length + ref.length + costRows.length + entries.length > 0,
  };
}

// ─── Lettura ───────────────────────────────────────────────────────────────

export type YearListItem = {
  year: number;
  status: "draft" | "approved" | "imported";
};

/** Anni con un rendiconto salvato o con movimenti, dal più recente. L'anno in corso c'è sempre. */
export async function listYears(ctx: Ctx): Promise<YearListItem[]> {
  assertCan(ctx);
  const db = getDb();
  const [records, py, cy, ey] = await Promise.all([
    db
      .select({ year: rendicontoYears.year, status: rendicontoYears.status })
      .from(rendicontoYears),
    db
      .selectDistinct({
        y: yearOf(sql`${payments.receivedAt} at time zone ${ROME}`),
      })
      .from(payments)
      .where(eq(payments.status, "succeeded")),
    db
      .selectDistinct({ y: yearOf(costs.paidAt) })
      .from(costs)
      .where(and(isNull(costs.voidedAt), isNotNull(costs.paidAt))),
    db
      .selectDistinct({ y: yearOf(rendicontoEntries.entryDate) })
      .from(rendicontoEntries)
      .where(isNull(rendicontoEntries.voidedAt)),
  ]);
  const years = new Map<number, YearListItem["status"]>();
  years.set(Number(romeDateKey(new Date()).slice(0, 4)), "draft");
  for (const r of [...py, ...cy, ...ey])
    if (r.y) years.set(Number(r.y), "draft");
  for (const r of records)
    years.set(r.year, r.status as YearListItem["status"]);
  return [...years]
    .map(([year, status]) => ({ year, status }))
    .sort((a, b) => b.year - a.year);
}

async function yearRecord(
  year: number,
  db: Tx | ReturnType<typeof getDb> = getDb(),
): Promise<YearRow | null> {
  const [r] = await db
    .select()
    .from(rendicontoYears)
    .where(eq(rendicontoYears.year, year));
  return r ?? null;
}

const pick = (v: Values): Values =>
  Object.fromEntries(Object.entries(v).filter(([k]) => isLineKey(k)));

/** Valori finali di un anno non bloccato: calcolati, saldi attesi, poi le correzioni a mano. */
function finalValues(
  c: Computed,
  overrides: Values,
  opening: { cash: number; bank: number },
): Values {
  return {
    ...c.values,
    [CASH]: opening.cash + c.flows.cash,
    [BANK]: opening.bank + c.flows.bank,
    ...pick(overrides),
  };
}

/** Valori definitivi dell'anno prima, per il confronto e i saldi d'apertura. */
async function previousValues(
  year: number,
  current: YearRow | null,
): Promise<Values | null> {
  const prev = await yearRecord(year - 1);
  if (prev?.snapshot) return prev.snapshot;
  if (current?.comparison) return current.comparison;
  const c = await computeYear(year - 1);
  if (!c.hasData && !prev) return null;
  const opening = {
    cash: prev?.openingCashCents ?? 0,
    bank: prev?.openingBankCents ?? 0,
  };
  return finalValues(c, prev?.overrides ?? {}, opening);
}

export type Rendiconto = {
  year: number;
  status: "draft" | "approved" | "imported";
  header: string;
  approvedOn: string | null;
  legalRepresentative: string | null;
  treasurer: string | null;
  /** Valori del modello (finali). */
  values: Values;
  /** Valori calcolati (suggerimenti), solo per gli anni non bloccati. */
  computed: Values;
  overrides: Values;
  sources: Source[];
  previous: Values | null;
  opening: { cash: number; bank: number; fromPrevious: boolean };
  /** Saldi al 31/12 attesi dai movimenti (prima delle correzioni a mano). */
  expected: { cash: number; bank: number };
  quadrature: ReturnType<typeof quadrature>;
  editions: EditionFlow[];
  fundraisingNotes: Record<string, string>;
  unpaidCosts: number;
};

export async function getRendiconto(
  ctx: Ctx,
  year: number,
): Promise<Rendiconto> {
  assertCan(ctx);
  YEAR.parse(year);
  const rec = await yearRecord(year);
  const [c, previous] = await Promise.all([
    computeYear(year),
    previousValues(year, rec),
  ]);
  const fromPrevious =
    rec?.openingCashCents == null && rec?.openingBankCents == null;
  const opening = {
    cash: rec?.openingCashCents ?? previous?.[CASH] ?? 0,
    bank: rec?.openingBankCents ?? previous?.[BANK] ?? 0,
    fromPrevious,
  };
  const status = (rec?.status ?? "draft") as Rendiconto["status"];
  const overrides = pick(rec?.overrides ?? {});
  const values =
    rec?.snapshot && status !== "draft"
      ? rec.snapshot
      : finalValues(c, overrides, opening);
  return {
    year,
    status,
    header: rec?.header ?? DEFAULT_HEADER,
    approvedOn: rec?.approvedOn ?? null,
    legalRepresentative: rec?.legalRepresentative ?? null,
    treasurer: rec?.treasurer ?? null,
    values,
    computed: c.values,
    overrides,
    sources: c.sources,
    previous,
    opening,
    expected: {
      cash: opening.cash + c.flows.cash,
      bank: opening.bank + c.flows.bank,
    },
    quadrature: quadrature(values, opening.cash + opening.bank),
    editions: c.editions,
    fundraisingNotes: rec?.fundraisingNotes ?? {},
    unpaidCosts: c.unpaidCosts,
  };
}

export async function listEntries(ctx: Ctx, year: number): Promise<EntryRow[]> {
  assertCan(ctx);
  const rows = await getDb()
    .select({ e: rendicontoEntries, editionTitle: editions.title })
    .from(rendicontoEntries)
    .leftJoin(editions, eq(editions.id, rendicontoEntries.editionId))
    .where(sql`${yearOf(rendicontoEntries.entryDate)} = ${YEAR.parse(year)}`)
    .orderBy(
      desc(rendicontoEntries.entryDate),
      desc(rendicontoEntries.createdAt),
    );
  return rows.map((r) => ({ ...r.e, editionTitle: r.editionTitle }));
}

/** Edizioni da collegare a un movimento di prima nota (le più recenti prima). */
export async function editionOptions(ctx: Ctx) {
  assertCan(ctx);
  return getDb()
    .select({ id: editions.id, title: editions.title })
    .from(editions)
    .orderBy(desc(editions.startsAt))
    .limit(60);
}

// ─── Scrittura ─────────────────────────────────────────────────────────────

/** Riga dell'anno da modificare, creata se manca; rifiuta gli anni approvati. */
async function draftYear(tx: Tx, year: number): Promise<YearRow> {
  await tx.insert(rendicontoYears).values({ year }).onConflictDoNothing();
  const [r] = await tx
    .select()
    .from(rendicontoYears)
    .where(eq(rendicontoYears.year, year))
    .for("update");
  if (r.status === "approved")
    throw new DomainError("CONFLICT", {
      message: `Il rendiconto ${year} è approvato: riaprilo per modificarlo.`,
    });
  return r;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const CENTS = z.number().int().min(-100_000_000_00).max(100_000_000_00);

export const YearSettingsInput = z.object({
  header: z.string().trim().min(1, "Scrivi l’intestazione.").max(400),
  approvedOn: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Data non valida.")
    .nullish()
    .transform((v) => v || null),
  legalRepresentative: optionalText(120),
  treasurer: optionalText(120),
  openingCashCents: CENTS.nullable(),
  openingBankCents: CENTS.nullable(),
});
export type YearSettingsInput = z.input<typeof YearSettingsInput>;

export async function saveYearSettings(
  ctx: Ctx,
  year: number,
  input: YearSettingsInput,
): Promise<void> {
  assertCan(ctx);
  const data = YearSettingsInput.parse(input);
  await withTransaction(async (tx) => {
    const before = await draftYear(tx, YEAR.parse(year));
    await tx
      .update(rendicontoYears)
      .set({ ...data, updatedBy: ctx.user?.id ?? null, updatedAt: new Date() })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.saved", {
      entityType: "rendiconto",
      entityId: String(year),
      before: {
        ...before,
        overrides: undefined,
        snapshot: undefined,
        comparison: undefined,
      },
      after: data,
    });
  });
}

/** Importo scritto a mano per una voce (null = torna a quello calcolato). Vale anche per gli anni importati. */
export async function setOverride(
  ctx: Ctx,
  year: number,
  line: string,
  cents: number | null,
): Promise<void> {
  assertCan(ctx);
  if (!ALL_KEYS.includes(line))
    throw new DomainError("VALIDATION", {
      message: "Voce del modello non valida.",
    });
  const value = cents === null ? null : CENTS.parse(cents);
  await withTransaction(async (tx) => {
    const r = await draftYear(tx, YEAR.parse(year));
    const field = r.status === "imported" ? "snapshot" : "overrides";
    const current = {
      ...((field === "snapshot" ? r.snapshot : r.overrides) ?? {}),
    };
    const before = current[line] ?? null;
    if (value === null) delete current[line];
    else current[line] = value;
    if (field === "snapshot" && value === null) current[line] = 0;
    await tx
      .update(rendicontoYears)
      .set({
        [field]: current,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.saved", {
      entityType: "rendiconto",
      entityId: String(year),
      before: { [line]: before },
      after: { [line]: value },
    });
  });
}

/** "Approva rendiconto": blocca i valori del momento. Serve la data di approvazione e la quadratura. */
export async function approveYear(ctx: Ctx, year: number): Promise<void> {
  assertCan(ctx);
  const r = await getRendiconto(ctx, year);
  if (r.status !== "draft")
    throw new DomainError("CONFLICT", {
      message: "Il rendiconto è già approvato o importato.",
    });
  if (!r.approvedOn)
    throw new DomainError("VALIDATION", {
      message:
        "Scrivi la data di approvazione dell’assemblea prima di approvare.",
    });
  if (r.quadrature.differenceCents !== 0)
    throw new DomainError("VALIDATION", {
      message:
        "La quadratura non torna: sistema i saldi o le voci prima di approvare.",
    });
  await withTransaction(async (tx) => {
    await draftYear(tx, year);
    await tx
      .update(rendicontoYears)
      .set({
        status: "approved",
        snapshot: r.values,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.approved", {
      entityType: "rendiconto",
      entityId: String(year),
      after: { values: r.values },
    });
  });
}

/** "Riapri": torna in bozza (i valori si ricalcolano). Solo il titolare. */
export async function reopenYear(
  ctx: Ctx,
  year: number,
  reason: string,
): Promise<void> {
  assertCan(ctx);
  // Solo il titolare: è l'unico ruolo con users.manage (§8.3).
  if (!can(ctx, "users.manage"))
    throw new DomainError("FORBIDDEN", {
      message: "Solo il titolare può riaprire un rendiconto approvato.",
    });
  const why = z
    .string()
    .trim()
    .min(3, "Scrivi il motivo.")
    .max(300)
    .parse(reason);
  await withTransaction(async (tx) => {
    const [r] = await tx
      .select()
      .from(rendicontoYears)
      .where(eq(rendicontoYears.year, YEAR.parse(year)))
      .for("update");
    if (!r || r.status !== "approved")
      throw new DomainError("CONFLICT", {
        message: "Il rendiconto non è approvato.",
      });
    await tx
      .update(rendicontoYears)
      .set({
        status: "draft",
        snapshot: null,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.reopened", {
      entityType: "rendiconto",
      entityId: String(year),
      before: { values: r.snapshot },
      reason: why,
    });
  });
}

/** Sezione di un'edizione (null = torna al suggerimento). */
export async function setEditionSection(
  ctx: Ctx,
  editionId: string,
  section: EditionSection | null,
): Promise<void> {
  assertCan(ctx);
  const id = z.uuid().parse(editionId);
  const value =
    section === null ? null : z.enum(EDITION_SECTIONS).parse(section);
  await withTransaction(async (tx) => {
    const [e] = await tx
      .select({ slug: editions.slug })
      .from(editions)
      .where(eq(editions.id, id));
    if (!e) throw new DomainError("NOT_FOUND");
    const [before] = await tx
      .select()
      .from(rendicontoEditionSections)
      .where(eq(rendicontoEditionSections.editionId, id));
    if (value === null)
      await tx
        .delete(rendicontoEditionSections)
        .where(eq(rendicontoEditionSections.editionId, id));
    else
      await tx
        .insert(rendicontoEditionSections)
        .values({
          editionId: id,
          section: value,
          updatedBy: ctx.user?.id ?? null,
        })
        .onConflictDoUpdate({
          target: rendicontoEditionSections.editionId,
          set: {
            section: value,
            updatedBy: ctx.user?.id ?? null,
            updatedAt: new Date(),
          },
        });
    await audit(tx, ctx, "rendiconto.section_set", {
      entityType: "edition",
      entityId: id,
      edition: e.slug,
      before: { section: before?.section ?? null },
      after: { section: value },
    });
  });
}

export async function saveFundraisingNote(
  ctx: Ctx,
  year: number,
  editionId: string,
  text: string,
): Promise<void> {
  assertCan(ctx);
  const id = z.uuid().parse(editionId);
  const note = z.string().trim().max(5000).parse(text);
  await withTransaction(async (tx) => {
    const r = await draftYear(tx, YEAR.parse(year));
    const notes = { ...r.fundraisingNotes };
    if (note) notes[id] = note;
    else delete notes[id];
    await tx
      .update(rendicontoYears)
      .set({
        fundraisingNotes: notes,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.saved", {
      entityType: "rendiconto",
      entityId: String(year),
      after: { fundraisingNote: id },
    });
  });
}

// ─── Prima nota ────────────────────────────────────────────────────────────

const ACCOUNT = z.enum(["cash", "bank"]);

export const EntryInput = z
  .object({
    entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida."),
    /** Voce del modello, oppure `transfer` per un giroconto tra cassa e banca. */
    line: z
      .string()
      .refine(
        (v) => v === "transfer" || (isLineKey(v) && v !== CASH && v !== BANK),
        "Scegli la voce del rendiconto.",
      ),
    description: z.string().trim().min(1, "Scrivi una descrizione.").max(300),
    amountCents: z
      .number()
      .int()
      .positive("L’importo deve essere maggiore di zero.")
      .max(100_000_000),
    account: ACCOUNT,
    editionId: z
      .uuid()
      .nullish()
      .transform((v) => v || null),
    notes: optionalText(2000),
  })
  .transform(({ line, ...v }) =>
    line === "transfer"
      ? { ...v, line: null, toAccount: v.account === "cash" ? "bank" : "cash" }
      : { ...v, line, toAccount: null },
  );
export type EntryInput = z.input<typeof EntryInput>;

async function assertYearOpen(tx: Tx, dateKey: string) {
  const r = await yearRecord(Number(dateKey.slice(0, 4)), tx);
  if (r && r.status !== "draft")
    throw new DomainError("CONFLICT", {
      message: `Il rendiconto ${r.year} è ${r.status === "approved" ? "approvato" : "importato da Excel"}: la prima nota di quell’anno non si modifica.`,
    });
}

export async function createEntry(
  ctx: Ctx,
  input: EntryInput,
): Promise<{ id: string }> {
  assertCan(ctx);
  const data = EntryInput.parse(input);
  return withTransaction(async (tx) => {
    await assertYearOpen(tx, data.entryDate);
    const [row] = await tx
      .insert(rendicontoEntries)
      .values({ ...data, createdBy: ctx.user?.id ?? null })
      .returning();
    await audit(tx, ctx, "rendiconto.entry_created", {
      entityType: "rendiconto_entry",
      entityId: row.id,
      after: row,
    });
    return { id: row.id };
  });
}

async function entryForWrite(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(rendicontoEntries)
    .where(eq(rendicontoEntries.id, z.uuid().parse(id)))
    .for("update");
  if (!row) throw new DomainError("NOT_FOUND");
  if (row.voidedAt)
    throw new DomainError("CONFLICT", {
      message: "Il movimento è annullato e non si modifica più.",
    });
  await assertYearOpen(tx, row.entryDate);
  return row;
}

export async function updateEntry(
  ctx: Ctx,
  id: string,
  input: EntryInput,
): Promise<void> {
  assertCan(ctx);
  const data = EntryInput.parse(input);
  await withTransaction(async (tx) => {
    const before = await entryForWrite(tx, id);
    await assertYearOpen(tx, data.entryDate);
    const [after] = await tx
      .update(rendicontoEntries)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(rendicontoEntries.id, id))
      .returning();
    await audit(tx, ctx, "rendiconto.entry_updated", {
      entityType: "rendiconto_entry",
      entityId: id,
      before,
      after,
    });
  });
}

/** "Annulla movimento": resta in elenco, barrato, con il motivo; non conta più. */
export async function voidEntry(
  ctx: Ctx,
  id: string,
  reason: string,
): Promise<void> {
  assertCan(ctx);
  const why = z
    .string()
    .trim()
    .min(3, "Scrivi il motivo dell’annullamento.")
    .max(300)
    .parse(reason);
  await withTransaction(async (tx) => {
    const before = await entryForWrite(tx, id);
    await tx
      .update(rendicontoEntries)
      .set({ voidedAt: new Date(), voidReason: why, updatedAt: new Date() })
      .where(eq(rendicontoEntries.id, id));
    await audit(tx, ctx, "rendiconto.entry_voided", {
      entityType: "rendiconto_entry",
      entityId: id,
      before: {
        amountCents: before.amountCents,
        description: before.description,
      },
      reason: why,
    });
  });
}

// ─── Importazione da Excel ─────────────────────────────────────────────────

const MAX_UPLOAD = 2 * 1024 * 1024;

/**
 * Importa un Modello D compilato (es. quello del 2025 depositato al RUNTS). L'anno diventa
 * "importato": i suoi valori sono il confronto e i saldi d'apertura dell'anno dopo.
 */
export async function importModel(
  ctx: Ctx,
  file: { bytes: Buffer; year?: number | null },
): Promise<{ year: number }> {
  assertCan(ctx);
  if (!file.bytes.length || file.bytes.length > MAX_UPLOAD)
    throw new DomainError("VALIDATION", {
      message: "Carica un file Excel (.xlsx) fino a 2 MB.",
    });
  let m;
  try {
    m = parseModelXlsx(file.bytes);
  } catch (error) {
    if (error instanceof XlsxError)
      throw new DomainError("VALIDATION", { message: error.message });
    throw new DomainError("VALIDATION", {
      message:
        "Non riesco a leggere il file: salvalo di nuovo come .xlsx e riprova.",
    });
  }
  const year = file.year ?? m.year;
  if (!year || !YEAR.safeParse(year).success)
    throw new DomainError("VALIDATION", {
      message: "Non trovo l’anno nel file: scrivilo nel campo Anno.",
    });
  await withTransaction(async (tx) => {
    await tx.insert(rendicontoYears).values({ year }).onConflictDoNothing();
    const [r] = await tx
      .select()
      .from(rendicontoYears)
      .where(eq(rendicontoYears.year, year))
      .for("update");
    if (r.status === "approved")
      throw new DomainError("CONFLICT", {
        message: `Il rendiconto ${year} è già approvato nell’admin.`,
      });
    await tx
      .update(rendicontoYears)
      .set({
        status: "imported",
        snapshot: m.current,
        comparison: m.previous,
        header: m.header ?? r.header,
        approvedOn: m.approvedOn ?? r.approvedOn,
        legalRepresentative: m.legalRepresentative ?? r.legalRepresentative,
        treasurer: m.treasurer ?? r.treasurer,
        openingCashCents: m.previous[CASH] ?? null,
        openingBankCents: m.previous[BANK] ?? null,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.imported", {
      entityType: "rendiconto",
      entityId: String(year),
      before: r.snapshot ? { values: r.snapshot } : undefined,
      after: { values: m.current },
    });
  });
  return { year };
}

/** "Torna al calcolo": un anno importato torna in bozza calcolata dai dati del sito. */
export async function discardImport(ctx: Ctx, year: number): Promise<void> {
  assertCan(ctx);
  await withTransaction(async (tx) => {
    const [r] = await tx
      .select()
      .from(rendicontoYears)
      .where(eq(rendicontoYears.year, YEAR.parse(year)))
      .for("update");
    if (!r || r.status !== "imported")
      throw new DomainError("CONFLICT", {
        message: "Questo anno non è importato.",
      });
    await tx
      .update(rendicontoYears)
      .set({
        status: "draft",
        snapshot: null,
        comparison: null,
        updatedBy: ctx.user?.id ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rendicontoYears.year, year));
    await audit(tx, ctx, "rendiconto.reopened", {
      entityType: "rendiconto",
      entityId: String(year),
      before: { values: r.snapshot },
      reason: "Importazione scartata",
    });
  });
}
