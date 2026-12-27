'use client';

import { Field, Input, RadioGroup } from '@/components/ui';
import { recipientErrors, type ReceiptRecipient } from '@/lib/receipts/receipt';

// Dati del destinatario della ricevuta, uguali in cassa, in "I miei biglietti" e in admin. Si
// inseriscono o si confermano prima di creare il PDF. Il server li ricontrolla comunque.

export type RecipientErrors = Partial<Record<keyof ReceiptRecipient, string>>;

/** Errori da mostrare: solo dopo il primo tentativo di invio, per non colorare di rosso un modulo vuoto. */
export function recipientFormState(r: ReceiptRecipient, show: boolean): { errors: RecipientErrors; valid: boolean } {
  const errors = recipientErrors(r);
  return { errors: show ? errors : {}, valid: Object.keys(errors).length === 0 };
}

export function RecipientFields({ value, onChange, errors = {} }: { value: ReceiptRecipient; onChange: (r: ReceiptRecipient) => void; errors?: RecipientErrors }) {
  const set = (patch: Partial<ReceiptRecipient>) => onChange({ ...value, ...patch });
  const person = value.kind === 'person';
  return (
    <div className="flex flex-col gap-3 text-left">
      <RadioGroup
        aria-label="La ricevuta è intestata a"
        orientation="horizontal"
        value={value.kind}
        onValueChange={(v) => set({ kind: v === 'entity' ? 'entity' : 'person' })}
        options={[
          { value: 'person', label: 'Persona' },
          { value: 'entity', label: 'Ente o azienda' },
        ]}
      />
      {person ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome" error={errors.firstName} required>
            <Input value={value.firstName} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" maxLength={60} />
          </Field>
          <Field label="Cognome" error={errors.lastName} required>
            <Input value={value.lastName} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" maxLength={60} />
          </Field>
        </div>
      ) : (
        <Field label="Denominazione" error={errors.company} required>
          <Input value={value.company} onChange={(e) => set({ company: e.target.value })} autoComplete="organization" maxLength={120} />
        </Field>
      )}
      <Field label={person ? 'Codice fiscale' : 'Codice fiscale o partita IVA'} error={errors.taxCode} required>
        <Input value={value.taxCode} onChange={(e) => set({ taxCode: e.target.value.toUpperCase().replace(/\s/g, '') })} autoCapitalize="characters" autoComplete="off" maxLength={16} spellCheck={false} />
      </Field>
      {!person && (
        <Field label="Sede" help="Facoltativa: indirizzo della sede legale.">
          <Input value={value.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" maxLength={200} />
        </Field>
      )}
      <Field label="Email" error={errors.email} required>
        <Input type="email" inputMode="email" value={value.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" autoCapitalize="none" maxLength={200} />
      </Field>
    </div>
  );
}
