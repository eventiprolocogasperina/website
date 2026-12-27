# Lista d’attesa (`waitlist`)

Quando l’edizione è esaurita, o una sua data lo è, la pagina d’acquisto `/acquista/<edizione>` mostra il modulo “Lista d’attesa”: nome, cellulare, email, quante persone, data (o “qualsiasi data”), messaggio facoltativo e consenso. Lo staff vede l’elenco in **Moduli → Lista d’attesa** e contatta le persone a mano, in ordine. **Il sito non manda nessuna email** (decisione di Niccolo, 27-12-2026).

**Quando si apre** (`rules.ts`, `waitlistSessions`): edizione `sold_out` (tutte le date future), oppure `on_sale`/`live` con almeno una data esaurita, oppure senza date con i biglietti d’ingresso finiti. Il blocco “Acquista” della pagina dedicata e la scheda `/eventi/[slug]` mostrano il pulsante verso il modulo.

**Impostazioni** (`editions.module_settings["waitlist"]`): `maxPeople` (persone per iscrizione, default 10), `intro` (testo sopra il modulo).

**Stati**: In attesa, Contattato (ricorda la prima volta), Ha preso il posto, Tolto dalla lista. La posizione in coda conta solo In attesa e Contattato, per data. Iscriversi di nuovo con la stessa email aggiorna la riga e tiene la posizione.

**Permessi**: elenco e CSV `orders.read`; cambio di stato e nota `orders.edit`; edizione archiviata in sola lettura. Nel registro attività solo stato e nota, mai i contatti.

**Eventi ascoltati**: nessuno. **Tabelle proprie**: `mod_waitlist_entries` (migrazione `0022_lista_attesa`). Un’edizione con iscritti in lista non si elimina.

Spegnere il modulo nasconde il modulo pubblico e la voce dell’admin; le iscrizioni restano.
