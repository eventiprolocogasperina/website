'use server';

import { runAction } from '@/server/admin/run-action';
import {
  addMemberManually,
  admitMember,
  endMembership,
  markFeeRefunded,
  recordFeePayment,
  rejectMember,
  resendAreaLink,
  setCanReapply,
  updateMember,
  type EndInput,
  type ManualMemberInput,
  type RecordFeeInput,
  type RefundFeeInput,
  type RejectInput,
  type UpdateMemberInput,
} from '@/server/domain/soci';
import { deleteBoardPost, notifyMembersOfPost } from '@/server/domain/soci/board';
import type { z } from 'zod';

const P = ['/admin/soci'];

export async function admitMemberAction(id: string, notify: boolean) {
  return runAction(P, (ctx) => admitMember(ctx, { id, notify }))
}
export async function rejectMemberAction(input: z.input<typeof RejectInput>) {
  return runAction(P, (ctx) => rejectMember(ctx, input))
}
export async function endMembershipAction(input: z.input<typeof EndInput>) {
  return runAction(P, (ctx) => endMembership(ctx, input))
}
export async function refundFeeAction(input: z.input<typeof RefundFeeInput>) {
  return runAction(P, (ctx) => markFeeRefunded(ctx, input))
}
export async function recordFeeAction(input: z.input<typeof RecordFeeInput>) {
  return runAction(P, (ctx) => recordFeePayment(ctx, input))
}
export async function addMemberAction(input: z.input<typeof ManualMemberInput>) {
  return runAction(P, (ctx) => addMemberManually(ctx, input))
}
export async function updateMemberAction(input: z.input<typeof UpdateMemberInput>) {
  return runAction(P, (ctx) => updateMember(ctx, input))
}
export async function resendLinkAction(id: string) {
  return runAction([], (ctx) => resendAreaLink(ctx, id))
}

export async function deleteBoardPostAction(id: string) {
  return runAction(P, (ctx) => deleteBoardPost(ctx, id));
}
export async function notifyBoardPostAction(id: string) {
  return runAction(P, (ctx) => notifyMembersOfPost(ctx, id));
}

export async function setReapplyAction(id: string, allowed: boolean) {
  return runAction(P, (ctx) => setCanReapply(ctx, { id, allowed }));
}
