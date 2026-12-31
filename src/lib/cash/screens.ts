/**
 * Stati in cui gli schermi dell'edizione sono scollegati (richiesta di Niccolo, 31-12-2026): a edizione
 * conclusa cassa, tablet e TV smettono di aggiornarsi e di mandare il segnale, e spariscono dall'admin.
 * La chiusura di un turno non li scollega: tra un turno e l'altro restano accesi.
 */
export const SCREENS_OFF_STATUSES = ['concluded', 'archived'] as const;

export const screensOff = (status: string | null | undefined): boolean => !!status && (SCREENS_OFF_STATUSES as readonly string[]).includes(status);
