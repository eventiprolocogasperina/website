'use client';

import { Pause, Play } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog, IconButton, toast } from '@/components/ui';
import { setDiscountActiveAction } from '@/app/admin/(org)/sconti/actions';

/** Disattiva un codice (resta nello storico con i suoi utilizzi) o lo riattiva. */
export function ToggleDiscountButton({ id, code, active }: { id: string; code: string; active: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const run = async () => {
    const res = await setDiscountActiveAction(id, !active);
    if (!res.ok) return void toast.error(res.error);
    toast.success(active ? `Codice ${code} disattivato` : `Codice ${code} riattivato`);
    setOpen(false);
    router.refresh();
  };
  return (
    <>
      <IconButton icon={active ? Pause : Play} label={active ? `Disattiva ${code}` : `Riattiva ${code}`} size="sm" variant="ghost" onClick={() => (active ? setOpen(true) : void run())} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Disattivare il codice ${code}?`}
        description="Non si potrà più usare per nuovi ordini. Gli utilizzi già fatti restano qui, e puoi riattivarlo quando vuoi."
        confirmLabel="Disattiva il codice"
        tone="primary"
        onConfirm={run}
      />
    </>
  );
}
