"use client";

import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { setSectionAction } from "@/app/admin/(org)/rendiconto/actions";
import { Badge, Card, EmptyState, Select, toast } from "@/components/ui";
import {
  EDITION_SECTION_LABELS,
  EDITION_SECTIONS,
  editionIncomeLine,
  lineLabel,
  type EditionSection,
} from "@/lib/modello-d";
import { formatMoney } from "@/lib/money";
import type { EditionFlow } from "@/server/domain/rendiconto";
import { editionAdminHref } from "@/lib/merch";

/** Eventi dell'anno: incassi e costi dal sito e la sezione del Modello D in cui vanno. */
export function EditionsCard({
  editions,
  editable,
}: {
  editions: EditionFlow[];
  editable: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function change(id: string, section: EditionSection) {
    setBusy(id);
    const res = await setSectionAction(id, section);
    setBusy(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success("Sezione salvata");
    router.refresh();
  }

  return (
    <Card
      title="Eventi dell’anno"
      description="Scegli dove va ogni evento. Il suggerimento viene dall’edizione precedente dello stesso format, altrimenti B (attività diverse) come nel 2025. Chiedi conferma al commercialista."
      flush
    >
      {editions.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Nessun incasso o costo di eventi in quest’anno"
          description="Quando ci sono biglietti, contributi in cassa o costi pagati, gli eventi compaiono qui."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-body">
            <thead>
              <tr className="border-b border-border text-left text-label text-muted">
                <th scope="col" className="px-4 py-2 font-medium">
                  Evento
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Incassi netti
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Costi pagati
                </th>
                <th scope="col" className="w-72 px-4 py-2 font-medium">
                  Sezione del Modello D
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {editions.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2">
                    <Link
                      href={editionAdminHref(e.slug)}
                      className="text-primary hover:underline"
                    >
                      {e.title}
                    </Link>
                    <span className="block text-label text-muted">
                      Entrate in: {lineLabel(editionIncomeLine(e.section))}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatMoney(e.incomeCents)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatMoney(e.costCents)}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <Select
                        value={e.section}
                        onValueChange={(v) => change(e.id, v as EditionSection)}
                        options={EDITION_SECTIONS.map((s) => ({
                          value: s,
                          label: EDITION_SECTION_LABELS[s],
                        }))}
                        disabled={!editable || busy === e.id}
                        className="w-60"
                      />
                      {e.sectionSource === "suggested" && (
                        <Badge tone="warning">suggerita</Badge>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
