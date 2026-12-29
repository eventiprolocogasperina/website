import type { InlineKeyboard } from '@/server/integrations/telegram';

// Bottoni del bot condivisi tra i comandi (/posti) e gli avvisi (data quasi piena). Formato dei dati
// dei bottoni in bot-actions.ts.

/** Bottoni di una data: posti in più (solo con un limite) e chiudi/riapri le vendite. */
export function sessionButtons(s: { id: string; label: string; status: string; capacity: number | null }, withLabel = true): InlineKeyboard['inline_keyboard'][number] {
  const row: Array<{ text: string; callback_data: string }> = [];
  if (s.capacity !== null && s.status !== 'cancelled' && s.status !== 'postponed') {
    row.push({ text: '+10 posti', callback_data: `s:add:${s.id}:10` }, { text: '+20', callback_data: `s:add:${s.id}:20` });
  }
  if (s.status === 'open' || s.status === 'sold_out') row.push({ text: '🔒 Chiudi', callback_data: `s:cls:${s.id}` });
  else if (s.status === 'closed') row.push({ text: '🔓 Riapri', callback_data: `s:opn:${s.id}` });
  // Nell'elenco di /posti il primo bottone dice di che data si tratta.
  if (withLabel && row.length) row[0] = { ...row[0], text: `${s.label.slice(0, 18)} · ${row[0].text}` };
  return row;
}
