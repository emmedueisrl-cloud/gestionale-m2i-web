const { randomUUID, createHash } = require('node:crypto');

const uncertain = 'Esito da verificare. Controlla la posta inviata prima di creare un nuovo messaggio. Nessun reinvio automatico.';
const warning = 'Email inviata, aggiornamento dello storico incompleto. Non inviare di nuovo.';

// Ogni composizione ha un identificativo stabile. La prenotazione è confermata
// prima della chiamata SMTP, anche se il client si disconnette o il processo si arresta.
async function deliver(db, operation, row, send) {
  const key = operation || randomUUID();
  if (!/^[a-zA-Z0-9_-]{12,100}$/.test(key)) throw new Error('Identificativo invio non valido.');
  const id = 'EM_OUT_' + createHash('sha256').update(key).digest('hex');
  try {
    await db('emails').insert({ ...row, id, data_invio: new Date().toISOString(),
      tipo: 'outgoing', stato: 'Da verificare', cartella: 'sent', letto: 1 });
  } catch (error) {
    if (error.code !== 'SQLITE_CONSTRAINT') throw error;
    const existing = await db('emails').where({ id }).first();
    if (!existing) throw error;
    if (Object.entries(row).some(([field, value]) => (existing[field] ?? null) !== (value ?? null))) {
      throw new Error('Invio già registrato con contenuto diverso. Verifica lo storico e crea un nuovo messaggio.');
    }
    if (existing.stato === 'Inviata') return { success: true, id, giaInviata: true };
    if (existing.stato === 'Fallita') throw new Error('Invio rifiutato. Crea un nuovo messaggio dopo aver corretto il problema.');
    throw new Error(uncertain);
  }
  try {
    await send();
  } catch (error) {
    if (['EAUTH', 'EENVELOPE', 'EDNS'].includes(error.code) || Number(error.responseCode) >= 400) {
      await db('emails').where({ id }).update({ stato: 'Fallita' }).catch(() => {});
      throw new Error('Invio rifiutato dal servizio di posta. Controlla configurazione e destinatario.');
    }
    throw new Error(uncertain);
  }
  try {
    const changed = await db('emails').where({ id }).update({ stato: 'Inviata' });
    if (!changed) throw new Error('Registrazione mancante');
  } catch (error) {
    console.error('[POSTA] Stato non aggiornato', id, error.code);
    return { success: true, id, warning };
  }
  return { success: true, id };
}
module.exports = { deliver };
