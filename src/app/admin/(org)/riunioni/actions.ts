'use server';

import type { z } from 'zod';
import { runAction } from '@/server/admin/run-action';
import { deleteMeeting, markConvened, publishConvocation, publishMinutes, saveMeeting, saveRiunioniSettings, setMinutesApproved, type MeetingInput, type SettingsInput } from '@/server/domain/riunioni';
import { draftMinutes, suggestAgenda, type AiProvider } from '@/server/domain/riunioni/ai';

const P = ['/admin/riunioni', '/admin/soci'];

export async function saveMeetingAction(input: z.input<typeof MeetingInput>) {
  return runAction(P, (ctx) => saveMeeting(ctx, input));
}
export async function deleteMeetingAction(id: string) {
  return runAction(P, (ctx) => deleteMeeting(ctx, id));
}
export async function markConvenedAction(id: string, sentAt: string | null) {
  return runAction(P, (ctx) => markConvened(ctx, id, sentAt));
}
export async function setMinutesApprovedAction(id: string, approved: boolean) {
  return runAction(P, (ctx) => setMinutesApproved(ctx, id, approved));
}
export async function publishConvocationAction(id: string) {
  return runAction(P, (ctx) => publishConvocation(ctx, id));
}
export async function publishMinutesAction(id: string) {
  return runAction(P, (ctx) => publishMinutes(ctx, id));
}
export async function suggestAgendaAction(id: string, provider: AiProvider) {
  return runAction([], (ctx) => suggestAgenda(ctx, id, provider));
}
export async function draftMinutesAction(id: string, mode: AiProvider | 'plain') {
  return runAction(P, (ctx) => draftMinutes(ctx, id, mode));
}
export async function saveSettingsAction(input: z.input<typeof SettingsInput>) {
  return runAction(P, (ctx) => saveRiunioniSettings(ctx, input));
}
