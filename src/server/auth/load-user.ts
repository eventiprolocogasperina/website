import 'server-only';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/server/db/client';
import { roleAssignments, users } from '@/server/db/schema';
import type { CtxUser } from './context-shared';
import type { RoleGrant } from './permissions';

/** Utente attivo con i suoi ruoli; null se non esiste o è disattivato. Usato dall'admin, dal PIN e dal bot. */
export async function loadUser(userId: string): Promise<{ user: CtxUser; grants: RoleGrant[] } | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.active, true)));
  if (!row) return null;
  const roles = await db.select({ role: roleAssignments.role, edition: roleAssignments.editionSlug }).from(roleAssignments).where(eq(roleAssignments.userId, userId));
  return { user: row, grants: roles };
}
