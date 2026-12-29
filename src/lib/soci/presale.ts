import { romeDateTime } from '@/lib/dates';

/** Momento da cui la vendita online è per tutti, o null se la prevendita soci non è impostata. */
export function presaleEndsAt(publicFrom: string | null | undefined): Date | null {
  const v = (publicFrom ?? '').trim();
  if (!v) return null;
  const [day, time] = v.split(' ');
  return romeDateTime(day, time ?? '00:00');
}

export function inMemberPresale(publicFrom: string | null | undefined, now = new Date()): boolean {
  const end = presaleEndsAt(publicFrom);
  return !!end && now.getTime() < end.getTime();
}
