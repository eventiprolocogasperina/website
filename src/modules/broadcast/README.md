# Messaggi ai partecipanti (`broadcast`)

WhatsApp ed email a un gruppo di clienti con ordine pagato, filtrato per data e per ingresso (entrati / non entrati).

**Impostazioni** (`editions.module_settings["broadcast"]`, form generato dallo schema in `module.ts`): `whatsapp`, `email` (canali disponibili).

**Eventi ascoltati**: Nessuno.

**Tabelle proprie**: `whatsapp_broadcasts`, `whatsapp_messages` (invii WhatsApp: codici ordine e numeri mascherati).

**Dove compare**: Servizio `broadcastAudience` in `server.ts`: restituisce dati personali, quindi solo a un utente dell’admin con `orders.edit` sull’edizione, mai a un dispositivo o a un processo automatico. Pagina “Messaggi” (`/admin/e/<edizione>/m/broadcast`, prompt 18): invio WhatsApp con un modello approvato a un segmento, anteprima del numero di destinatari e conferma (`whatsapp.ts`). Vedi `docs/notifiche.md`.

**Email dopo l’evento** (`thank-you.ts`, card in cima alla pagina Messaggi): ringraziamento con il modello “Ringraziamento” di Sistema → Notifiche, pulsanti “Guarda le foto” (`<pagina>#ricordi`) e “Lascia una recensione” (`<pagina>#recensione`, che apre il modulo del blocco Ricordi). **Mai automatica**: anteprima con i destinatari, prova al proprio indirizzo, poi invio confermato. Solo con edizione `live` o `concluded` e impostazione `email` accesa. Una email per indirizzo; chi l’ha già ricevuta (registro `email_log`, `template_key = 'thank_you'`) è escluso, quindi un secondo clic non rimanda nulla. Invio a lotti di 20 richiamati dalla pagina. Sul Preview di Vercel (o con `EMAIL_REDIRECT_TO`) al massimo 3 email, segnate come prova.

Spegnere il modulo non cancella dati né impostazioni.
