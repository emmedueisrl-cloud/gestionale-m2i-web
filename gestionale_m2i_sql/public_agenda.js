const { ordinaAgenda } = require('./ordine_agenda');
const crypto = require('node:crypto');

const PREFIX = 'agenda_caposquadra:';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validMonday(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date.getUTCDay() === 1;
}

function createPublicAgenda(knex) {
  async function initialize() {
    if (!await knex.schema.hasTable('public_links')) {
      await knex.schema.createTable('public_links', table => {
        table.string('name').primary();
        table.string('token', 64).notNullable().unique();
      });
    }
  }

  const active = () => knex('dipendenti')
    .where('is_caposquadra', 1).whereNot('stato', 'Cessato').where('cestinato', 0);

  async function getToken(id) {
    if (typeof id !== 'string' || !id || !await active().where('id', id).first('id')) return null;
    const name = PREFIX + id;
    const existing = await knex('public_links').where({ name }).first('token');
    if (existing) return existing.token;
    await knex('public_links').insert({ name, token: crypto.randomBytes(32).toString('hex') }).onConflict('name').ignore();
    return (await knex('public_links').where({ name }).first('token')).token;
  }

  async function getWeek(token, monday, selected) {
    if (!/^[0-9a-f]{64}$/.test(token || '') || !validMonday(monday)) return null;
    const link = await knex('public_links').where({ token }).first('name');
    if (!link?.name.startsWith(PREFIX)) return null;
    const ownerId = link.name.slice(PREFIX.length);
    const people = await active().select('id', 'cognome', 'nome').orderBy('cognome').orderBy('nome');
    const selectedId = selected ?? ownerId;
    if (!people.some(p => p.id === ownerId) || !people.some(p => p.id === selectedId)) return null;
    const start = new Date(`${monday}T12:00:00Z`);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    const sunday = end.toISOString().slice(0, 10);
    const appointments = await knex('agenda_caposquadra as a')
        .join('dipendenti as d', 'a.dipendente_id', 'd.id')
        .leftJoin('clienti as c', 'a.cliente_id', 'c.id')
        .leftJoin('appuntamenti_preventivi as ap', 'ap.agenda_impegno_id', 'a.id')
        .where('d.is_caposquadra', 1).whereNot('d.stato', 'Cessato').where('d.cestinato', 0)
        .where('a.dipendente_id', selectedId)
        .whereBetween('a.data', [monday, sunday])
        .select('a.id', 'a.posizione_giorno', 'a.dipendente_id', 'a.data', 'a.ora_inizio', 'a.ora_fine', 'a.colore', 'a.tipo_impegno', 'a.attivita', 'a.nome_referente', 'a.indirizzo', 'a.luogo_acquisto', 'a.nominativo_appuntamento', 'a.luogo_appuntamento', 'a.note', 'c.ragione_sociale as cliente', 'ap.stato as statoAppuntamento')
        .orderBy('a.data').orderByRaw("CASE WHEN a.ora_inizio = '' THEN 1 ELSE 0 END").orderBy('a.ora_inizio').orderBy('d.cognome');
    return {
      ownerId, selectedId,
      capisquadra: people.map(p => ({ id: p.id, nome: `${p.cognome} ${p.nome}`.trim() })),
      impegni: ordinaAgenda(appointments).map(a => ({
        id: a.id, idCaposquadra: a.dipendente_id, data: a.data,
        oraInizio: a.ora_inizio, oraFine: a.ora_fine, senzaOrario: !a.ora_inizio,
        cliente: a.tipo_impegno === 'Ufficio' ? 'Ufficio M2I'
          : a.tipo_impegno === 'Sopralluogo' ? ''
            : a.tipo_impegno === 'Acquisto prodotti' ? (a.luogo_acquisto || '')
              : (a.cliente || 'Servizio'),
        colore: a.colore, tipoImpegno: a.tipo_impegno || '',
        statoAppuntamento: a.statoAppuntamento || '',
        attivita: a.attivita || '', nomeReferente: a.nome_referente || '', indirizzo: a.indirizzo || '', luogoAcquisto: a.luogo_acquisto || '',
        nominativoAppuntamento: a.nominativo_appuntamento || '', luogoAppuntamento: a.luogo_appuntamento || '',
        note: a.note || ''
      }))
    };
  }

  return { initialize, getToken, getWeek };
}

module.exports = { createPublicAgenda, validMonday };
