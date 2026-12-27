'use server';

import { runAction } from '@/server/admin/run-action';
import type { EditionSection } from '@/lib/modello-d';
import {
  approveYear,
  createEntry,
  discardImport,
  importModel,
  reopenYear,
  saveFundraisingNote,
  saveYearSettings,
  setEditionSection,
  setOverride,
  updateEntry,
  voidEntry,
  type EntryInput,
  type YearSettingsInput,
} from '@/server/domain/rendiconto';

const PATHS = ['/admin/rendiconto'];

export async function saveSettingsAction(year: number, input: YearSettingsInput) {
  return runAction(PATHS, (ctx) => saveYearSettings(ctx, year, input));
}

/** Importo a mano di una voce; null torna al valore calcolato. */
export async function setOverrideAction(year: number, line: string, cents: number | null) {
  return runAction(PATHS, (ctx) => setOverride(ctx, year, line, cents));
}

export async function approveAction(year: number) {
  return runAction(PATHS, (ctx) => approveYear(ctx, year));
}

export async function reopenAction(year: number, reason: string) {
  return runAction(PATHS, (ctx) => reopenYear(ctx, year, reason));
}

export async function discardImportAction(year: number) {
  return runAction(PATHS, (ctx) => discardImport(ctx, year));
}

export async function setSectionAction(editionId: string, section: EditionSection | null) {
  return runAction(PATHS, (ctx) => setEditionSection(ctx, editionId, section));
}

export async function saveFundraisingNoteAction(year: number, editionId: string, text: string) {
  return runAction(PATHS, (ctx) => saveFundraisingNote(ctx, year, editionId, text));
}

export async function saveEntryAction(id: string | null, input: EntryInput) {
  return runAction(PATHS, async (ctx) => {
    if (id) await updateEntry(ctx, id, input);
    else await createEntry(ctx, input);
  });
}

export async function voidEntryAction(id: string, reason: string) {
  return runAction(PATHS, (ctx) => voidEntry(ctx, id, reason));
}

/** Importa un Modello D in Excel (campo `file`, anno facoltativo in `year`). */
export async function importAction(form: FormData) {
  return runAction(PATHS, async (ctx) => {
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('missing file');
    const year = Number(form.get('year')) || null;
    return importModel(ctx, { bytes: Buffer.from(await file.arrayBuffer()), year });
  });
}
