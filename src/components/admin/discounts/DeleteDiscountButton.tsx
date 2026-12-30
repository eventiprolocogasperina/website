'use client';

import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog, IconButton, toast } from '@/components/ui';
import { deleteDiscountFromListAction } from '@/app/admin/(org)/sconti/actions';

/** Cestino per un codice mai usato; dopo l'eliminazione torna all'elenco (`redirectTo`) o lo aggiorna. */
export function DeleteDiscountButton({ id, code, redirectTo }: { id: string; code: string; redirectTo?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon={Trash2} label={`Elimina ${code}`} size="sm" variant="ghost" onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Eliminare il codice ${code}?`}
        description="Non è mai stato usato, quindi sparisce del tutto. Chi lo ha già ricevuto non potrà più usarlo."
        confirmLabel="Elimina il codice"
        onConfirm={async () => {
          const res = await deleteDiscountFromListAction(id);
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          toast.success(`Codice ${code} eliminato`);
          setOpen(false);
          if (redirectTo) router.push(redirectTo);
          else router.refresh();
        }}
      />
    </>
  );
}
