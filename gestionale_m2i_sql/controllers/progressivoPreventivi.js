function dataRoma(istante = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(istante);
}

async function inizializza(db) {
  await db.raw('CREATE TABLE IF NOT EXISTS progressivi_preventivi (anno TEXT PRIMARY KEY, ultimo INTEGER NOT NULL)');
}

async function prossimoNumero(trx, anno) {
  // La prima scrittura serializza le richieste prima di leggere la serie.
  await trx('progressivi_preventivi').insert({ anno, ultimo: 0 }).onConflict('anno').ignore();
  const { ultimo } = await trx('progressivi_preventivi').where({ anno }).first('ultimo');
  const { massimo } = await trx('preventivi')
    .where('numero_preventivo', 'like', anno + '-%')
    .whereRaw("substr(numero_preventivo, 6) NOT GLOB '*[^0-9]*'")
    .first(trx.raw('MAX(CAST(substr(numero_preventivo, 6) AS INTEGER)) AS massimo'));
  const numero = Math.max(ultimo, massimo || 0) + 1;
  if (!Number.isSafeInteger(numero)) throw new Error('Progressivo preventivo fuori intervallo');
  await trx('progressivi_preventivi').where({ anno }).update({ ultimo: numero });
  return anno + '-' + String(numero).padStart(3, '0');
}

module.exports = { dataRoma, inizializza, prossimoNumero };
