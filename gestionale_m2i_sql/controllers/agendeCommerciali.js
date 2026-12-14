const crypto = require('node:crypto');
const { validMonday } = require('../public_agenda');

async function ensure(db) {
  if (!await db.schema.hasTable('commerciali_agenda')) {
    await db.schema.createTable('commerciali_agenda', t => {
      t.increments('id');
      t.text('nome').notNullable();
      t.text('cognome').notNullable();
      t.text('telefono').notNullable();
      t.text('email').notNullable();
      t.text('token').unique().notNullable();
    });
  }
  if (!await db.schema.hasColumn('appuntamenti_preventivi', 'commerciale_id')) {
    await db.schema.alterTable('appuntamenti_preventivi', t => t.integer('commerciale_id').references('id').inTable('commerciali_agenda'));
  }
  await db.raw('CREATE INDEX IF NOT EXISTS idx_commerciale_data ON appuntamenti_preventivi(commerciale_id, data_ora)');
}

const fullName = p => [p.cognome, p.nome].join(' ').trim();
const list = db => db('commerciali_agenda').orderBy('cognome').orderBy('nome');
const token = () => crypto.randomBytes(32).toString('hex');

async function save(db, id, body) {
  const values = {};
  for (const [k, max] of Object.entries({ nome: 90, cognome: 90, telefono: 50, email: 254 })) {
    const value = typeof body[k] === 'string' ? body[k].trim() : '';
    if (value.length > max || (!value && ['nome','cognome'].includes(k))) throw new Error('Verifica il campo ' + k + '.');
    values[k] = value;
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) throw new Error('Email non valida.');
  return db.transaction(async trx => {
    if (!id) {
      const [created] = await trx('commerciali_agenda').insert({ ...values, token: token() });
      return { id: created };
    }
    if (!await trx('commerciali_agenda').where({ id }).update(values)) throw new Error('Commerciale non trovato.');
    await trx('appuntamenti_preventivi').where({ commerciale_id: id }).update({ incaricato: fullName(values) });
    return { id };
  });
}

async function personalWeek(db, key, week) {
  if (!/^[a-f0-9]{64}$/.test(key) || !validMonday(week)) return null;
  const person = await db('commerciali_agenda').where({ token: key }).first();
  if (!person) return null;
  const end = new Date(week + 'T12:00:00Z');
  end.setUTCDate(end.getUTCDate() + 7);
  const items = await db('appuntamenti_preventivi').where({ commerciale_id: person.id })
    .whereNotIn('stato', ['Annullato', 'Richiesto da Marketing'])
    .where('data_ora', '>=', week).where('data_ora', '<', end.toISOString().slice(0, 10))
    .select('id', 'data_ora as dataOra', 'senza_orario as senzaOrario', 'nominativo', 'referente', 'telefono', 'email', 'luogo', 'attivita', 'note', 'stato')
    .orderBy('data_ora').orderBy('id');
  return { nome: fullName(person), items };
}

module.exports = { ensure, list, save, personalWeek, fullName, token };
