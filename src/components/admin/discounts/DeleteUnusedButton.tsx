'use client';

import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, toast } from '@/components/ui';
import { deleteUnusedDiscountsAction } from '@/app/admin/(org)/sconti/actions';

/** Elimina in un colpo tutti i codici mai usati (con conferma scritta). */
export function DeleteUnusedButton({ count }: { count: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" icon={Trash2} onClick={() => setOpen(true)}>
        Elimina i mai usati ({count})
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Eliminare ${count === 1 ? 'il codice mai usato' : `i ${count} codici mai usati`}?`}
        description="Spariscono dall'elenco e dal catalogo delle edizioni, anche i codici soci non usati. Quelli già usati, e quelli delle edizioni archiviate, restano. Non si può annullare."
        confirmLabel="Elimina i codici"
        confirmText="ELIMINA"
        onConfirm={async () => {
          const res = await deleteUnusedDiscountsAction();
          if (!res.ok) return void toast.error(res.error);
          toast.success(`${res.data?.deleted ?? 0} codici eliminati`);
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}
