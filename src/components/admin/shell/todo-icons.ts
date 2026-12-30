import { Camera, Clock, Coins, FileSignature, Flag, Gavel, Hourglass, Megaphone, Receipt, Store, Undo2, UserPlus, type LucideIcon } from 'lucide-react';
import type { NewsKind } from '@/server/admin/news';
import type { TodoIcon } from '@/server/admin/todo';

/** Icone delle voci "Da fare" e "Novità" (campanella e Panoramica). */
export const TODO_ICONS: Record<TodoIcon, LucideIcon> = {
  refund: Undo2,
  photo: Camera,
  pending: Clock,
  member: UserPlus,
  fee: Coins,
  convene: Megaphone,
  minutes: FileSignature,
  deadline: Gavel,
  register: Store,
  conclude: Flag,
};

export const NEWS_ICONS: Record<NewsKind, LucideIcon> = {
  member: UserPlus,
  order: Receipt,
  refund: Undo2,
  waitlist: Hourglass,
};
