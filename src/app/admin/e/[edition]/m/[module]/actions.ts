'use server';

import { previewThankYou, sendThankYouBatch, sendThankYouTest } from '@/modules/broadcast/thank-you';
import { previewWhatsappBroadcast, sendWhatsappBroadcast } from '@/modules/broadcast/whatsapp';
import { postponeSession } from '@/modules/postponement/server';
import type { WaitlistStatus } from '@/modules/waitlist/rules';
import { updateWaitlistEntry } from '@/modules/waitlist/server';
import { sendMemberCodes, syncMemberCodes } from '@/modules/member-codes/server';
import { runAction } from '@/server/admin/run-action';

export async function postponeSessionAction(edition: string, input: { editionId: string; sessionId: string; toSessionId: string; reason: string | null }) {
  return runAction([`/admin/e/${edition}`], (ctx) => postponeSession(ctx, input));
}

type Segment = { editionId: string; sessionId: string | null; checkedIn: 'any' | 'in' | 'out'; templateName: string };

export async function previewWhatsappAction(input: Segment) {
  return runAction([], (ctx) => previewWhatsappBroadcast(ctx, input));
}

export async function sendWhatsappAction(edition: string, input: Segment & { requestId: string; expectedRecipients: number }) {
  return runAction([`/admin/e/${edition}/m/broadcast`], (ctx) => sendWhatsappBroadcast(ctx, input));
}

export async function updateWaitlistAction(edition: string, input: { id: string; status: WaitlistStatus; staffNote: string | null }) {
  return runAction([`/admin/e/${edition}/m/waitlist`], (ctx) => updateWaitlistEntry(ctx, edition, input));
}

type ThankYou = { editionId: string; checkedIn: 'any' | 'in'; pageUrl: string };

export async function previewThankYouAction(input: ThankYou) {
  return runAction([], (ctx) => previewThankYou(ctx, input));
}

export async function sendThankYouTestAction(input: ThankYou) {
  return runAction([], (ctx) => sendThankYouTest(ctx, input));
}

export async function sendThankYouBatchAction(edition: string, input: ThankYou & { expectedRecipients?: number }) {
  return runAction([`/admin/e/${edition}/m/broadcast`], (ctx) => sendThankYouBatch(ctx, input));
}

export async function syncMemberCodesAction(edition: string) {
  return runAction([`/admin/e/${edition}/m/member-codes`], (ctx) => syncMemberCodes(ctx, edition));
}

export async function sendMemberCodesAction(edition: string) {
  return runAction([], (ctx) => sendMemberCodes(ctx, edition));
}
