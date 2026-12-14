const commerciali = require('./controllers/agendeCommerciali');
const { knex } = require('./db');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const marketingNotifications = require('./marketing_notifications');
const publicAppointmentNotifications = require('./public_appointment_notifications');

const STATO_RICHIESTO_MARKETING = 'Richiesto da Marketing';
const STATI = [STATO_RICHIESTO_MARKETING, 'Da svolgere', 'Passato', 'Programmato', 'Svolto', 'Annullato', 'Esitato'];
const TAG_COMMERCIALI = ['In trattativa', 'KO', 'CONTRATTUALIZZATO'];

function todayInRome() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

async function advancePastAppointments() {
  await knex('appuntamenti_preventivi').where('stato', 'Da svolgere').where('data_ora', '<', `${todayInRome()}T00:00`).update({ stato: 'Passato' });
}

async function ensureTable() {
  if (!await knex.schema.hasTable('appuntamenti_preventivi')) {
    await knex.schema.createTable('appuntamenti_preventivi', table => {
      table.increments('id').primary();
      table.string('data_ora', 16).notNullable();
      table.string('nominativo', 255).notNullable();
      table.string('referente', 255).notNullable().defaultTo('');
      table.string('telefono', 50).notNullable().defaultTo('');
      table.string('email', 254).notNullable().defaultTo('');
      table.string('incaricato', 200).notNullable().defaultTo('');
      table.string('operatore', 200).notNullable().defaultTo('');
      table.string('commerciale_dipendente_id', 50);
      table.string('attivita', 300).notNullable().defaultTo('');
      table.string('luogo', 500).notNullable().defaultTo('');
      table.text('note').notNullable().defaultTo('');
      table.string('stato', 40).notNullable().defaultTo('Programmato');
      table.string('tag_commerciale', 30).notNullable().defaultTo('In trattativa');
      table.text('esito').notNullable().defaultTo('');
      table.text('scheda_pdf');
      table.boolean('origine_pubblica').notNullable().defaultTo(false);
      table.integer('numero_appuntamento').notNullable().defaultTo(1);
      table.integer('appuntamento_precedente_id');
      table.string('data_ora_originale', 16);
      table.integer('agenda_impegno_id');
      table.boolean('senza_orario').notNullable().defaultTo(false);
      table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
      table.index('data_ora', 'idx_appuntamenti_preventivi_data');
    });
  } else {
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'agenda_impegno_id')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.integer('agenda_impegno_id'));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'senza_orario')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.boolean('senza_orario').notNullable().defaultTo(false));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'esito')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.text('esito').notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'tag_commerciale')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('tag_commerciale', 30).notNullable().defaultTo('In trattativa'));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'attivita')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('attivita', 300).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'scheda_pdf')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.text('scheda_pdf'));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'incaricato')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('incaricato', 200).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'operatore')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('operatore', 200).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'origine_pubblica')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.boolean('origine_pubblica').notNullable().defaultTo(false));
      // Le schede PDF degli appuntamenti esistenti potevano essere inviate solo dal link esterno.
      await knex('appuntamenti_preventivi').where('scheda_pdf', 'like', '/uploads/appuntamenti/%').update({ origine_pubblica: true });
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'commerciale_dipendente_id')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('commerciale_dipendente_id', 50));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'referente')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('referente', 255).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'telefono')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('telefono', 50).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'email')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('email', 254).notNullable().defaultTo(''));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'numero_appuntamento')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.integer('numero_appuntamento').notNullable().defaultTo(1));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'appuntamento_precedente_id')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.integer('appuntamento_precedente_id'));
    }
    if (!await knex.schema.hasColumn('appuntamenti_preventivi', 'data_ora_originale')) {
      await knex.schema.alterTable('appuntamenti_preventivi', table => table.string('data_ora_originale', 16));
    }
  }
  await commerciali.ensure(knex);
  await knex('appuntamenti_preventivi').where('stato', 'Annullato').whereNot('tag_commerciale', 'KO').update({ tag_commerciale: 'KO' });
  await knex('appuntamenti_preventivi').whereNull('data_ora_originale').update({ data_ora_originale: knex.ref('data_ora') });
  if (!await knex.schema.hasTable('appuntamenti_note')) {
    await knex.schema.createTable('appuntamenti_note', table => {
      table.increments('id').primary();
      table.integer('appuntamento_id').notNullable().index();
      table.text('testo').notNullable();
      table.string('creata_il', 24).notNullable();
      table.string('autore', 254).notNullable().defaultTo('');
      table.string('modificata_il', 24);
      table.string('modificata_da', 254);
      table.boolean('visibile_pubblico').notNullable().defaultTo(true);
      table.string('tipo', 20).notNullable().defaultTo('post');
    });
    const noteEsistenti = await knex('appuntamenti_preventivi').where('origine_pubblica', true).whereNot('note', '').select('id', 'note', 'created_at');
    for (const item of noteEsistenti) {
      const timestamp = new Date(`${String(item.created_at).replace(' ', 'T').replace(/Z$/, '')}Z`);
      await knex('appuntamenti_note').insert({ appuntamento_id: item.id, testo: item.note, creata_il: Number.isNaN(timestamp.getTime()) ? new Date().toISOString() : timestamp.toISOString(), tipo: 'scheda' });
    }
  }
  if (!await knex.schema.hasColumn('appuntamenti_note', 'autore')) {
    await knex.schema.alterTable('appuntamenti_note', table => table.string('autore', 254).notNullable().defaultTo(''));
  }
  if (!await knex.schema.hasColumn('appuntamenti_note', 'visibile_pubblico')) {
    await knex.schema.alterTable('appuntamenti_note', table => table.boolean('visibile_pubblico').notNullable().defaultTo(true));
  }
  if (!await knex.schema.hasColumn('appuntamenti_note', 'tipo')) {
    await knex.schema.alterTable('appuntamenti_note', table => table.string('tipo', 20).notNullable().defaultTo('post'));
    // Solo la prima nota senza autore di una scheda Marketing era la copia della nota iniziale.
    await knex.raw(`UPDATE appuntamenti_note SET tipo = 'scheda' WHERE id IN (
      SELECT MIN(n.id) FROM appuntamenti_note n
      JOIN appuntamenti_preventivi ap ON ap.id = n.appuntamento_id
      WHERE ap.origine_pubblica = 1 AND ap.note <> '' AND n.autore = ''
      GROUP BY n.appuntamento_id
    )`);
  }
  if (!await knex.schema.hasColumn('appuntamenti_note', 'modificata_il')) {
    await knex.schema.alterTable('appuntamenti_note', table => table.string('modificata_il', 24));
  }
  if (!await knex.schema.hasColumn('appuntamenti_note', 'modificata_da')) {
    await knex.schema.alterTable('appuntamenti_note', table => table.string('modificata_da', 254));
  }
  await knex.raw('CREATE UNIQUE INDEX IF NOT EXISTS idx_appuntamenti_preventivi_agenda ON appuntamenti_preventivi(agenda_impegno_id)');
  if (!await knex.schema.hasColumn('preventivi', 'appuntamento_id')) {
    await knex.schema.alterTable('preventivi', table => table.integer('appuntamento_id'));
  }
  await knex.transaction(async trx => {
    const vecchiAppuntamenti = await trx('agenda_caposquadra').where('tipo_impegno', 'Appuntamento');
    for (const imp of vecchiAppuntamenti) {
      const dettagli = {
        tipo_impegno: 'Sopralluogo',
        attivita: imp.attivita || 'Sopralluogo',
        nome_referente: imp.nome_referente || imp.nominativo_appuntamento || 'Da definire',
        indirizzo: imp.indirizzo || imp.luogo_appuntamento || ''
      };
      await trx('agenda_caposquadra').where('id', imp.id).update(dettagli);
      await syncFromAgenda(trx, imp.id, {
        data: imp.data, oraInizio: imp.ora_inizio, senzaOrario: !imp.ora_inizio,
        attivita: dettagli.attivita, nomeReferente: dettagli.nome_referente,
        indirizzo: dettagli.indirizzo, note: imp.note
      });
    }
    const sopralluoghiSenzaScheda = await trx('agenda_caposquadra as a')
      .leftJoin('appuntamenti_preventivi as ap', 'ap.agenda_impegno_id', 'a.id')
      .where('a.tipo_impegno', 'Sopralluogo').whereNull('ap.id').select('a.*');
    for (const imp of sopralluoghiSenzaScheda) {
      await syncFromAgenda(trx, imp.id, {
        data: imp.data, oraInizio: imp.ora_inizio, senzaOrario: !imp.ora_inizio,
        attivita: imp.attivita, nomeReferente: imp.nome_referente,
        indirizzo: imp.indirizzo, note: imp.note
      });
    }
  });
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_preventivi_appuntamento ON preventivi(appuntamento_id)');
}

function validateDataOra(value) {
  const dataOra = typeof value === 'string' ? value.trim() : '';
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/.exec(dataOra);
  const date = match ? new Date(`${match[1]}T12:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) {
    throw new Error('Data e ora non valide.');
  }
  return dataOra;
}

function validate(body) {
  const dataOra = validateDataOra(body?.dataOra);
  const nominativo = typeof body.nominativo === 'string' ? body.nominativo.trim() : '';
  const referente = typeof body.referente === 'string' ? body.referente.trim() : '';
  const telefono = typeof body.telefono === 'string' ? body.telefono.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const incaricato = typeof body.incaricato === 'string' ? body.incaricato.trim() : '';
  const operatore = typeof body.operatore === 'string' ? body.operatore.trim() : '';
  const attivita = typeof body.attivita === 'string' ? body.attivita.trim() : '';
  const luogo = typeof body.luogo === 'string' ? body.luogo.trim() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const esito = typeof body.esito === 'string' ? body.esito.trim() : '';
  const stato = body.stato || 'Programmato';
  if (!nominativo || nominativo.length > 255) throw new Error('Inserisci un nominativo valido.');
  if (referente.length > 255) throw new Error('Il nome del referente è troppo lungo.');
  if (telefono.length > 50) throw new Error('Il numero di telefono è troppo lungo.');
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Inserisci un indirizzo email valido.');
  if (incaricato.length > 200) throw new Error('Il nome di chi svolge l’appuntamento è troppo lungo.');
  if (operatore.length > 200) throw new Error('Il nome dell’operatore è troppo lungo.');
  if (attivita.length > 300) throw new Error('L’attività è troppo lunga.');
  if (luogo.length > 500 || note.length > 2000) throw new Error('Luogo o note troppo lunghi.');
  if (!STATI.includes(stato)) throw new Error('Stato non valido.');
  if (esito.length > 2000) throw new Error('Esito troppo lungo.');
  if (stato === 'Esitato' && !esito) throw new Error('Inserisci l’esito dell’appuntamento.');
  return { data_ora: dataOra, nominativo, referente, telefono, email, incaricato, operatore, attivita, luogo, note, stato, esito: stato === 'Esitato' ? esito : '', senza_orario: Boolean(body.senzaOrario), ...(stato === 'Annullato' ? { tag_commerciale: 'KO' } : {}) };
}

async function list(week) {
  const midnight = todayInRome() + 'T00:00';
  const rows = await knex('appuntamenti_preventivi as ap')
    .leftJoin('agenda_caposquadra as ag', 'ap.agenda_impegno_id', 'ag.id')
    .leftJoin('dipendenti as d', 'ag.dipendente_id', 'd.id')
    .modify(query => {
      if (!week) return;
      const end = new Date(week + 'T12:00:00Z');
      end.setUTCDate(end.getUTCDate() + 7);
      query.where('ap.data_ora', '>=', week).where('ap.data_ora', '<', end.toISOString().slice(0, 10)).whereNot('ap.stato', 'Annullato');
    })
    .select('ap.id', 'ap.data_ora as dataOra', 'ap.data_ora_originale as dataOraOriginale', 'ap.nominativo', 'ap.referente', 'ap.telefono', 'ap.email', 'ap.incaricato', 'ap.operatore', 'ap.commerciale_id as commercialeAgendaId', 'ap.commerciale_dipendente_id as commercialeDipendenteId', 'ap.attivita', 'ap.luogo', 'ap.note', 'ap.stato', 'ap.tag_commerciale as tagCommerciale', 'ap.esito', 'ap.scheda_pdf as schedaPdf', 'ap.origine_pubblica as marketing', 'ap.numero_appuntamento as numeroAppuntamento', 'ap.appuntamento_precedente_id as appuntamentoPrecedenteId', 'ap.agenda_impegno_id as agendaImpegnoId', 'ap.senza_orario as senzaOrario', 'ag.dipendente_id as idCaposquadra', 'd.cognome as cognomeCaposquadra', 'd.nome as nomeCaposquadra')
    .orderBy('ap.data_ora', 'asc').orderBy('ap.id', 'asc')
    .then(rows => rows.map(({ cognomeCaposquadra, nomeCaposquadra, ...row }) => ({
      ...row,
      stato: row.stato === 'Da svolgere' && row.dataOra < midnight ? 'Passato' : row.stato,
      incaricato: row.incaricato || (row.agendaImpegnoId ? `${cognomeCaposquadra || ''} ${nomeCaposquadra || ''}`.trim() : '')
    })));
  return week ? rows : attachNotes(rows);
}

// Anche le modifiche provenienti dall’agenda o dalle note invalidano la pagina pubblica.
async function ensurePublicRevision() {
  await knex.transaction(async trx => {
    await trx.raw('CREATE TABLE IF NOT EXISTS public_appointment_revision (id INTEGER PRIMARY KEY, version INTEGER NOT NULL)');
    await trx.raw('INSERT OR IGNORE INTO public_appointment_revision VALUES (1, 0)');
    for (const table of ['appuntamenti_preventivi', 'appuntamenti_note', 'public_appointment_notifications', 'agenda_caposquadra', 'dipendenti']) {
      for (const verb of ['INSERT', 'UPDATE', 'DELETE']) {
        await trx.raw(`CREATE TRIGGER IF NOT EXISTS revision_${table}_${verb} AFTER ${verb} ON ${table}
          BEGIN UPDATE public_appointment_revision SET version = version + 1 WHERE id = 1; END`);
      }
    }
    await trx.raw('CREATE INDEX IF NOT EXISTS idx_pubblico_elenco ON appuntamenti_preventivi(origine_pubblica, created_at, id)');
    await trx.raw('CREATE INDEX IF NOT EXISTS idx_pubblico_note ON appuntamenti_note(appuntamento_id, creata_il, id)');
  });
}

async function listPublic(params = {}) {
  const size = 25;
  const page = Math.max(1, Math.min(1000000, parseInt(params.page, 10) || 1));
  const query = String(params.q || '').trim().toLowerCase().slice(0, 200);
  const target = Number(params.target) || 0;
  const midnight = todayInRome() + 'T00:00';
  const { version } = await knex('public_appointment_revision').where({ id: 1 }).first();
  const revision = crypto.createHash('sha256').update(JSON.stringify([version, midnight, page, query, target, params.view])).digest('hex');
  if (params.revision === revision) return null;
  const finished = ['Esitato', 'Svolto', 'Annullato'];
  const counts = await knex('appuntamenti_preventivi').where('origine_pubblica', true)
    .count('* as total').select(knex.raw('COUNT(CASE WHEN stato IN (?, ?, ?) THEN 1 END) AS completed', finished)).first();
  const base = knex('appuntamenti_preventivi as ap')
    .leftJoin('agenda_caposquadra as ag', 'ap.agenda_impegno_id', 'ag.id')
    .leftJoin('dipendenti as d', 'ag.dipendente_id', 'd.id')
    .where('ap.origine_pubblica', true);
  if (target) base.where('ap.id', target);
  if (params.view === 'aperti') base.whereNotIn('ap.stato', finished);
  if (params.view === 'conclusi') base.whereIn('ap.stato', finished);
  if (query) base.whereRaw(`instr(lower(
    ap.nominativo || ' ' || coalesce(ap.referente,'') || ' ' ||
    coalesce(d.cognome || ' ' || d.nome, ap.incaricato, '') || ' ' ||
    CASE WHEN ap.stato = 'Da svolgere' AND ap.data_ora < ? THEN 'Passato' ELSE ap.stato END ||
    ' ' || coalesce(ap.tag_commerciale, '')), ?) > 0`, [midnight, query]);
  const rows = await base.limit(size + 1).offset((page - 1) * size)
    .select('ap.id', 'ap.data_ora as dataOra', 'ap.nominativo', 'ap.referente', 'ap.telefono', 'ap.email', 'ap.incaricato', 'ap.operatore', 'ap.stato', 'ap.tag_commerciale as tagCommerciale', 'ap.esito', 'ap.numero_appuntamento as numeroAppuntamento', 'ap.appuntamento_precedente_id as appuntamentoPrecedenteId', 'ap.agenda_impegno_id as agendaImpegnoId', 'd.cognome as cognomeCaposquadra', 'd.nome as nomeCaposquadra')
    .orderBy('ap.created_at', 'desc').orderBy('ap.id', 'desc')
    .then(rows => rows.map(({ agendaImpegnoId, cognomeCaposquadra, nomeCaposquadra, ...row }) => ({
      ...row,
      stato: row.stato === 'Da svolgere' && row.dataOra < midnight ? 'Passato' : row.stato,
      incaricato: agendaImpegnoId ? `${cognomeCaposquadra || ''} ${nomeCaposquadra || ''}`.trim() : row.incaricato || ''
    })));
  return { revision, ...counts, hasMore: rows.length > size, appuntamenti: await attachNotes(rows.slice(0, size)) };
}

async function attachNotes(rows) {
  if (!rows.length) return rows;
  const query = knex('appuntamenti_note').whereIn('appuntamento_id', rows.map(row => row.id));
  const notes = await query
    .select('id', 'appuntamento_id as appuntamentoId', 'testo', 'creata_il as creataIl', 'autore', 'tipo', 'modificata_il as modificataIl', 'modificata_da as modificataDa')
    .orderBy('creata_il', 'asc').orderBy('id', 'asc');
  const byAppointment = new Map(rows.map(row => [row.id, []]));
  for (const note of notes) byAppointment.get(note.appuntamentoId)?.push(note);
  return rows.map(row => ({ ...row, noteStoriche: byAppointment.get(row.id) }));
}

async function promoteToMarketing(db, id) {
  const count = await db('appuntamenti_preventivi').where('id', id).update({ origine_pubblica: true });
  return count ? { id: Number(id), marketing: true } : null;
}

async function acceptMarketing(db, id, body) {
  return db.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where('id', id).first();
    if (!appointment) return null;
    if (!appointment.origine_pubblica || appointment.stato !== STATO_RICHIESTO_MARKETING) {
      throw new Error('Solo un appuntamento richiesto da Marketing può essere accettato.');
    }
    if (appointment.agenda_impegno_id) throw new Error('L’appuntamento è già presente in agenda.');
    if (!['caposquadra', 'commerciale', 'manuale'].includes(body?.tipoCommerciale)) throw new Error('Seleziona un assegnatario.');
    const fields = await assignment(trx, appointment, body);
    const stato = appointment.data_ora.slice(0, 10) < todayInRome() ? 'Passato' : 'Da svolgere';
    await trx('appuntamenti_preventivi').where({ id }).update({ stato, ...fields });
    return { id: Number(id), stato, incaricato: fields.incaricato, agendaImpegnoId: fields.agenda_impegno_id };
  });
}

async function assignment(trx, item, body) {
  const fields = { commerciale_id: null, commerciale_dipendente_id: null, agenda_impegno_id: null, incaricato: '' };
  const id = body.commercialeId;
  if (body.tipoCommerciale === 'caposquadra') {
    if (typeof body.inAgenda !== 'boolean') throw new Error('Scegli se inserire l’appuntamento nell’Agenda Caposquadra.');
    const person = await trx('dipendenti').where({ id: String(id || ''), is_caposquadra: 1 })
      .whereRaw("COALESCE(stato, '') <> 'Cessato' AND COALESCE(cestinato, 0) = 0").first();
    if (!person) throw new Error('Seleziona un caposquadra attivo.');
    fields.commerciale_dipendente_id = person.id;
    fields.incaricato = commerciali.fullName(person);
    if (body.inAgenda) {
      const values = agendaFields(item, person.id, item.data_ora);
      if (item.agenda_impegno_id) {
        const old = await trx('agenda_caposquadra').where('id', item.agenda_impegno_id).first();
        if (!old) throw new Error('Impegno non disponibile. Ricarica la pagina.');
        if (old.dipendente_id !== person.id || old.data !== values.data || old.ora_inizio !== values.ora_inizio) values.posizione_giorno = null;
        delete values.colore;
        if (old.ora_inizio === values.ora_inizio) delete values.ora_fine;
        await trx('agenda_caposquadra').where('id', old.id).update(values);
        fields.agenda_impegno_id = old.id;
      } else {
        [fields.agenda_impegno_id] = await trx('agenda_caposquadra').insert(values);
      }
    }
  } else if (body.tipoCommerciale === 'commerciale') {
    const person = await trx('commerciali_agenda').where({ id: Number(id) }).first();
    if (!person) throw new Error('Seleziona un commerciale registrato.');
    fields.commerciale_id = person.id;
    fields.incaricato = commerciali.fullName(person);
  } else if (body.tipoCommerciale === 'manuale') {
    fields.incaricato = String(body.commercialeNome || '').trim();
    if (!fields.incaricato || fields.incaricato.length > 200 || body.inAgenda) throw new Error('Commerciale non valido.');
  } else if (body.tipoCommerciale !== 'nessuno') throw new Error('Seleziona un assegnatario.');
  if (item.agenda_impegno_id && !fields.agenda_impegno_id) {
    await trx('appuntamenti_preventivi').where('id', item.id).update({ agenda_impegno_id: null });
    await trx('agenda_caposquadra').where('id', item.agenda_impegno_id).del();
  }
  return fields;
}

async function assign(db, id, body) {
  const item = await db('appuntamenti_preventivi').where({ id }).first();
  if (!item) return null;
  if (['Annullato', STATO_RICHIESTO_MARKETING].includes(item.stato)) throw new Error('Accetta o rifissa l’appuntamento prima di assegnarlo.');
  if (!['caposquadra', 'commerciale'].includes(body.tipoCommerciale)) throw new Error('Scegli un assegnatario.');
  const fields = await assignment(db, item, { ...body, inAgenda: true });
  await db('appuntamenti_preventivi').where({ id }).update(fields);
  return { id, incaricato: fields.incaricato, agendaImpegnoId: fields.agenda_impegno_id };
}

function agendaFields(appointment, commercialeId, dataOra) {
  return {
    dipendente_id: commercialeId,
    data: dataOra.slice(0, 10),
    ora_inizio: appointment.senza_orario ? '' : dataOra.slice(11, 16),
    ora_fine: '',
    colore: '#4f46e5',
    tipo_impegno: 'Sopralluogo',
    attivita: appointment.attivita || 'Sopralluogo',
    nome_referente: appointment.referente || appointment.nominativo,
    indirizzo: appointment.luogo || '',
    note: appointment.note || ''
  };
}

async function reschedule(db, id, body) {
  const dataOra = validateDataOra(body?.dataOra);
  return db.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where('id', id).first();
    if (!appointment) return null;
    if (appointment.data_ora === dataOra) throw new Error('Seleziona una data o un orario diverso.');
    const existingAgenda = appointment.agenda_impegno_id ? await trx('agenda_caposquadra').where('id', appointment.agenda_impegno_id).first('dipendente_id') : null;
    if (appointment.agenda_impegno_id && !existingAgenda) throw new Error('L’impegno in agenda non è più disponibile. Aggiorna la pagina e riprova.');
    const commercialeId = appointment.commerciale_dipendente_id || existingAgenda?.dipendente_id;
    const isCaposquadra = Boolean(commercialeId);
    if (isCaposquadra && typeof body?.inAgenda !== 'boolean') throw new Error('Scegli se inserire l’appuntamento nell’Agenda Caposquadra.');
    if (!isCaposquadra && body?.inAgenda) throw new Error('L’Agenda Caposquadra è disponibile solo per un caposquadra.');
    let agendaId = appointment.agenda_impegno_id;
    if (isCaposquadra && body.inAgenda) {
      const caposquadra = await trx('dipendenti').where({ id: commercialeId, is_caposquadra: 1 })
        .whereRaw("COALESCE(stato, '') <> 'Cessato' AND COALESCE(cestinato, 0) = 0").first('id');
      if (!caposquadra) throw new Error('Il caposquadra non è più attivo.');
      const fields = agendaFields(appointment, caposquadra.id, dataOra);
      if (agendaId) {
        const updated = await trx('agenda_caposquadra').where('id', agendaId).update(fields);
        if (!updated) throw new Error('L’impegno in agenda non è più disponibile. Aggiorna la pagina e riprova.');
      }
      else [agendaId] = await trx('agenda_caposquadra').insert(fields);
    } else if (agendaId) {
      await trx('appuntamenti_preventivi').where('id', id).update({ agenda_impegno_id: null });
      await trx('agenda_caposquadra').where('id', agendaId).del();
      agendaId = null;
    }
    const stato = appointment.stato === STATO_RICHIESTO_MARKETING ? STATO_RICHIESTO_MARKETING : appointment.origine_pubblica ? 'Da svolgere' : 'Programmato';
    await trx('appuntamenti_preventivi').where('id', id).update({ data_ora: dataOra, data_ora_originale: appointment.data_ora_originale || appointment.data_ora, stato, esito: '', agenda_impegno_id: agendaId, commerciale_dipendente_id: commercialeId || null });
    await addRescheduleNote(trx, appointment, dataOra);
    return { id: Number(id), dataOra, stato, agendaImpegnoId: agendaId };
  });
}

function formatAppointmentDate(value) {
  const [date, time] = value.split('T');
  return `${date.split('-').reverse().join('/')} alle ${time}`;
}

async function addRescheduleNote(trx, appointment, dataOra) {
  const firstDate = appointment.data_ora_originale || appointment.data_ora;
  const testo = `Appuntamento inizialmente fissato per il ${formatAppointmentDate(firstDate)}; rifissato al ${formatAppointmentDate(dataOra)}.`;
  await trx('appuntamenti_note').insert({ appuntamento_id: appointment.id, testo, creata_il: new Date().toISOString(), autore: 'Sistema M2I', visibile_pubblico: Boolean(appointment.origine_pubblica), tipo: 'post' });
}

async function conclude(db, id, action, body) {
  return db.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where('id', id).first();
    if (!appointment) return null;
    if (!['Programmato', 'Da svolgere', 'Passato'].includes(appointment.stato)) throw new Error('L’appuntamento non è più in lavorazione.');
    if (action === 'esita') {
      const esito = typeof body?.esito === 'string' ? body.esito.trim() : '';
      if (!esito || esito.length > 2000) throw new Error('Inserisci un esito valido.');
      await trx('appuntamenti_preventivi').where('id', id).update({ stato: 'Esitato', esito });
      return { id: Number(id), stato: 'Esitato', esito };
    }
    if (action === 'annulla') {
      await trx('appuntamenti_preventivi').where('id', id).update({ stato: 'Annullato', tag_commerciale: 'KO', esito: '', agenda_impegno_id: null });
      if (appointment.agenda_impegno_id) await trx('agenda_caposquadra').where('id', appointment.agenda_impegno_id).del();
      return { id: Number(id), stato: 'Annullato', tagCommerciale: 'KO' };
    }
    throw new Error('Azione non valida.');
  });
}

async function create(body) {
  const data = validate(body);
  const [id] = await knex.transaction(async trx => {
    if (body.tipoCommerciale && !['Annullato', STATO_RICHIESTO_MARKETING].includes(data.stato)) {
      Object.assign(data, await assignment(trx, data, body));
    }
    return trx('appuntamenti_preventivi').insert({ ...data, data_ora_originale: data.data_ora });
  });
  return knex('appuntamenti_preventivi').where('id', id).first('id', 'data_ora as dataOra', 'nominativo', 'referente', 'telefono', 'email', 'incaricato', 'operatore', 'luogo', 'note', 'stato', 'esito');
}

async function createPublic(body, file) {
  const data = validate({ ...body, stato: STATO_RICHIESTO_MARKETING, esito: '' });
  if (!data.referente) throw new Error('Inserisci il referente con cui parleremo.');
  if (!data.telefono) throw new Error('Inserisci il telefono del referente.');
  data.origine_pubblica = true;
  data.data_ora_originale = data.data_ora;
  let filePath;
  if (file) {
    if (file.buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('Allega un PDF valido.');
    const dir = path.join(process.env.DATA_DIR || __dirname, 'uploads', 'appuntamenti');
    const fileName = `${crypto.randomUUID()}.pdf`;
    filePath = path.join(dir, fileName);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(filePath, file.buffer, { flag: 'wx' });
    data.scheda_pdf = `/uploads/appuntamenti/${fileName}`;
  }
  try {
    const id = await knex.transaction(async trx => {
      const [appointmentId] = await trx('appuntamenti_preventivi').insert(data);
      if (data.note) await trx('appuntamenti_note').insert({ appuntamento_id: appointmentId, testo: data.note, creata_il: new Date().toISOString(), tipo: 'scheda' });
      await marketingNotifications.record(trx, { appointmentId, type: 'appuntamento', company: data.nominativo });
      return appointmentId;
    });
    return { id };
  } catch (error) {
    if (filePath) await fs.promises.rm(filePath, { force: true }).catch(() => {});
    throw error;
  }
}

function validatePublicNote(body) {
  const testo = typeof body?.testo === 'string' ? body.testo.trim() : '';
  if (!testo || testo.length > 2000) throw new Error('Inserisci una nota valida (massimo 2000 caratteri).');
  return testo;
}

async function addPublicNote(id, body) {
  const testo = validatePublicNote(body);
  return knex.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where({ id, origine_pubblica: true }).first('id', 'nominativo');
    if (!appointment) return null;
    const creataIl = new Date().toISOString();
    const [noteId] = await trx('appuntamenti_note').insert({ appuntamento_id: appointment.id, testo, creata_il: creataIl, autore: 'Marketing', visibile_pubblico: true, tipo: 'post' });
    await marketingNotifications.record(trx, { appointmentId: appointment.id, type: 'nota', company: appointment.nominativo, text: testo });
    return { id: noteId, appuntamentoId: appointment.id, testo, creataIl, autore: 'Marketing', tipo: 'post' };
  });
}

async function addInternalNote(db, id, body, author) {
  const testo = validatePublicNote(body);
  const autore = String(author || '').trim();
  if (!autore || autore.length > 254) throw new Error('Autore della nota non valido.');
  return db.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where('id', id).first('id', 'origine_pubblica');
    if (!appointment) return null;
    const creataIl = new Date().toISOString();
    const [noteId] = await trx('appuntamenti_note').insert({ appuntamento_id: appointment.id, testo, creata_il: creataIl, autore, visibile_pubblico: Boolean(appointment.origine_pubblica), tipo: 'post' });
    return { id: noteId, appuntamentoId: appointment.id, testo, creataIl, autore, tipo: 'post' };
  });
}

async function updatePostNote(db, id, noteId, body, author) {
  const testo = validatePublicNote(body);
  const modificataDa = String(author || '').trim();
  if (!modificataDa || modificataDa.length > 254) throw new Error('Autore della modifica non valido.');
  const modificataIl = new Date().toISOString();
  const count = await db('appuntamenti_note').where({ appuntamento_id: id, id: noteId, tipo: 'post' })
    .update({ testo, modificata_il: modificataIl, modificata_da: modificataDa });
  if (!count) return null;
  return db('appuntamenti_note').where('id', noteId)
    .first('id', 'appuntamento_id as appuntamentoId', 'testo', 'creata_il as creataIl', 'autore', 'tipo', 'modificata_il as modificataIl', 'modificata_da as modificataDa');
}

async function removePostNote(db, id, noteId) {
  return db('appuntamenti_note')
    .where({ appuntamento_id: id, id: noteId, tipo: 'post' })
    .del();
}

async function removeAppointmentNote(db, id) {
  return db.transaction(async trx => {
    const appointment = await trx('appuntamenti_preventivi').where('id', id).first('note', 'agenda_impegno_id');
    if (!appointment) return false;
    const initialNote = String(appointment.note || '').trim();
    if (!initialNote) return false;

    await trx('appuntamenti_preventivi').where('id', id).update({ note: '' });
    const schedaNotesRemoved = await trx('appuntamenti_note').where({ appuntamento_id: id, tipo: 'scheda' }).del();
    // Alcune schede storiche hanno anche una copia della nota iniziale marcata come post.
    if (!schedaNotesRemoved) {
      const normalize = text => String(text || '').trim().replace(/\s+/g, ' ');
      const legacyNotes = await trx('appuntamenti_note').where({ appuntamento_id: id, tipo: 'post' }).orderBy('id', 'asc').select('id', 'testo');
      const legacyCopy = legacyNotes.find(note => normalize(note.testo) === normalize(initialNote));
      if (legacyCopy) await trx('appuntamenti_note').where('id', legacyCopy.id).del();
    }
    if (appointment.agenda_impegno_id) {
      await trx('agenda_caposquadra').where('id', appointment.agenda_impegno_id).update({ note: '' });
    }
    return true;
  });
}

async function rebookPublic(id, body) {
  const dataOra = validateDataOra(body?.dataOra);
  const testo = validatePublicNote(body);
  return knex.transaction(async trx => {
    const previous = await trx('appuntamenti_preventivi').where({ id, origine_pubblica: true }).first();
    if (!previous) return null;
    if (previous.data_ora === dataOra) throw new Error('Seleziona una data o un orario diverso.');
    const nextNumber = (previous.numero_appuntamento || 1) + 1;
    if (previous.agenda_impegno_id) await trx('agenda_caposquadra').where('id', previous.agenda_impegno_id).del();
    await trx('appuntamenti_preventivi').where('id', id).update({
      data_ora: dataOra, data_ora_originale: previous.data_ora_originale || previous.data_ora,
      stato: STATO_RICHIESTO_MARKETING, esito: '', incaricato: '', commerciale_id: null, commerciale_dipendente_id: null,
      agenda_impegno_id: null, numero_appuntamento: nextNumber
    });
    await addRescheduleNote(trx, previous, dataOra);
    await trx('appuntamenti_note').insert({ appuntamento_id: previous.id, testo, creata_il: new Date().toISOString(), autore: 'Marketing', visibile_pubblico: true, tipo: 'post' });
    await marketingNotifications.record(trx, { appointmentId: previous.id, type: 'rifissa', company: previous.nominativo, text: `Nuova data: ${formatAppointmentDate(dataOra)}. ${testo}` });
    return { id: previous.id, stato: STATO_RICHIESTO_MARKETING, numeroAppuntamento: nextNumber, dataOra };
  });
}

async function update(db, id, body) {
  const data = validate(body);
  const count = await db.transaction(async trx => {
    const existing = await trx('appuntamenti_preventivi').where('id', id).first();
    if (!existing) return 0;
    data.origine_pubblica = typeof body.marketing === 'boolean' ? body.marketing : Boolean(existing.origine_pubblica);
    if (body.tipoCommerciale) {
      const choice = ['Annullato', STATO_RICHIESTO_MARKETING].includes(data.stato) ? { tipoCommerciale: 'nessuno' } : body;
      Object.assign(data, await assignment(trx, { ...existing, ...data }, choice));
    } else if (existing.agenda_impegno_id) {
      const agenda = await trx('agenda_caposquadra as a').leftJoin('dipendenti as d', 'a.dipendente_id', 'd.id')
        .where('a.id', existing.agenda_impegno_id).first('a.id', 'd.nome', 'd.cognome');
      if (!agenda) throw new Error('L’impegno in agenda non è più disponibile.');
      const nomeCaposquadra = `${agenda.cognome || ''} ${agenda.nome || ''}`.trim();
      const commercialeCambiato = Boolean(data.incaricato && data.incaricato !== nomeCaposquadra);
      if (data.stato === 'Annullato' || data.stato === STATO_RICHIESTO_MARKETING || commercialeCambiato) {
        await trx('agenda_caposquadra').where('id', agenda.id).del();
        data.agenda_impegno_id = null;
        if (commercialeCambiato) data.commerciale_dipendente_id = null;
      } else {
        await trx('agenda_caposquadra').where('id', agenda.id).update({
          data: data.data_ora.slice(0, 10), ora_inizio: data.senza_orario ? '' : data.data_ora.slice(11, 16),
          nome_referente: data.referente || data.nominativo, attivita: data.attivita || 'Sopralluogo', indirizzo: data.luogo, note: data.note
        });
      }
    }
    const oldNote = String(existing.note || '').trim();
    const noteChanged = oldNote !== data.note;
    await trx('appuntamenti_preventivi').where('id', id).update(data);
    if (noteChanged || (data.origine_pubblica && !existing.origine_pubblica && data.note)) {
      const schedaNote = await trx('appuntamenti_note').where({ appuntamento_id: id, tipo: 'scheda' }).first('id');
      if (!data.note) {
        await trx('appuntamenti_note').where({ appuntamento_id: id, tipo: 'scheda' }).del();
      } else if (schedaNote) {
        await trx('appuntamenti_note').where('id', schedaNote.id).update({ testo: data.note });
      } else if (data.origine_pubblica) {
        await trx('appuntamenti_note').insert({ appuntamento_id: id, testo: data.note, creata_il: new Date().toISOString(), tipo: 'scheda' });
      }
      if (!schedaNote && oldNote) {
        const legacy = await trx('appuntamenti_note').where({ appuntamento_id: id, tipo: 'post' }).where('testo', oldNote).orderBy('id', 'asc').first('id');
        if (legacy) await trx('appuntamenti_note').where('id', legacy.id).del();
      }
    }
    return 1;
  });
  if (!count) return null;
  return db('appuntamenti_preventivi').where('id', id).first('id', 'data_ora as dataOra', 'nominativo', 'referente', 'telefono', 'email', 'incaricato', 'operatore', 'luogo', 'note', 'stato', 'esito');
}

async function updateStatus(db, id, body) {
  const stato = body?.stato;
  const esito = typeof body?.esito === 'string' ? body.esito.trim() : '';
  const existing = await db('appuntamenti_preventivi').where('id', id).first('stato', 'origine_pubblica');
  if (existing?.stato === STATO_RICHIESTO_MARKETING && stato !== STATO_RICHIESTO_MARKETING) throw new Error('Accetta prima la richiesta da Marketing.');
  if (existing && existing.stato !== STATO_RICHIESTO_MARKETING && stato === STATO_RICHIESTO_MARKETING) throw new Error('La richiesta da Marketing è uno stato iniziale.');
  if (existing?.origine_pubblica && ['Da svolgere', 'Passato', 'Esitato', 'Annullato'].includes(existing.stato)) throw new Error('Usa le azioni dell’appuntamento per cambiare stato.');
  if (!STATI.includes(stato)) throw new Error('Stato non valido.');
  if (esito.length > 2000 || (stato === 'Esitato' && !esito)) throw new Error('Inserisci un esito valido.');
  const count = await db('appuntamenti_preventivi').where('id', id).update({ stato, esito: stato === 'Esitato' ? esito : '', ...(stato === 'Annullato' ? { tag_commerciale: 'KO' } : {}) });
  if (!count) return null;
  return db('appuntamenti_preventivi').where('id', id).first('id', 'stato', 'tag_commerciale as tagCommerciale', 'esito');
}

async function updateCommercialTag(db, id, tag, fromPublicLink = false) {
  if (!TAG_COMMERCIALI.includes(tag)) throw new Error('Tag commerciale non valido.');
  return db.transaction(async trx => {
    const query = trx('appuntamenti_preventivi').where('id', id);
    if (fromPublicLink) query.where('origine_pubblica', true);
    const appointment = await query.first('id', 'nominativo', 'stato', 'tag_commerciale');
    if (!appointment) return null;
    if (appointment.stato === 'Annullato' && tag !== 'KO') throw new Error('Un appuntamento annullato deve avere il tag KO.');
    if (appointment.tag_commerciale !== tag) {
      await trx('appuntamenti_preventivi').where('id', id).update({ tag_commerciale: tag });
      if (fromPublicLink) await marketingNotifications.record(trx, { appointmentId: appointment.id, type: 'tag', company: appointment.nominativo, text: `Tag commerciale: ${tag}.` });
    }
    return { id: appointment.id, tagCommerciale: tag, precedente: appointment.tag_commerciale };
  });
}

async function remove(db, id) {
  const existing = await db('appuntamenti_preventivi').where('id', id).first('agenda_impegno_id', 'scheda_pdf', 'stato', 'esito');
  if (!existing) return 0;
  if (existing.stato === 'Esitato' || String(existing.esito || '').trim()) throw new Error('Un appuntamento con esito non può essere eliminato.');
  const count = await db.transaction(async trx => {
    if (existing.agenda_impegno_id) {
      const other = await trx('appuntamenti_preventivi').where('agenda_impegno_id', existing.agenda_impegno_id).whereNot('id', id).first('id');
      if (other) throw new Error('L’impegno in agenda è collegato anche a un altro appuntamento.');
      await trx('agenda_caposquadra').where('id', existing.agenda_impegno_id).del();
    }
    await trx('preventivi').where('appuntamento_id', id).update({ appuntamento_id: null });
    await trx('appuntamenti_note').where('appuntamento_id', id).del();
    await trx('marketing_notifications').where('appuntamento_id', id).del();
    return trx('appuntamenti_preventivi').where('id', id).del();
  });
  return count;
}

// La scheda e il relativo avviso devono essere confermati insieme.
function withAlert(operation, describe) {
  return async (id, ...args) => {
    let before;
    const result = await knex.transaction(async trx => {
      before = await publicAppointmentNotifications.appointment(id, trx);
      const saved = await operation(trx, id, ...args);
      if (!saved) return saved;
      const after = await publicAppointmentNotifications.appointment(id, trx);
      const text = describe(before, after, saved, ...args);
      if (text) await publicAppointmentNotifications.record(id, text, before, trx);
      return saved;
    });
    if (result && operation === remove && /^\/uploads\/appuntamenti\/[0-9a-f-]+\.pdf$/.test(before?.scheda_pdf || '')) {
      const file = path.join(process.env.DATA_DIR || __dirname, 'uploads', 'appuntamenti', path.basename(before.scheda_pdf));
      await fs.promises.rm(file, { force: true }).catch(error => console.error('PDF appuntamento non eliminato:', error));
    }
    return result;
  };
}

async function syncFromAgenda(trx, agendaId, imp) {
  const data = {
    data_ora: `${imp.data}T${imp.senzaOrario ? '00:00' : imp.oraInizio}`,
    nominativo: (imp.nomeReferente || imp.attivita || 'Sopralluogo').trim(),
    referente: (imp.nomeReferente || '').trim(),
    attivita: (imp.attivita || '').trim(),
    luogo: (imp.indirizzo || '').trim(),
    note: (imp.note || '').trim(),
    senza_orario: Boolean(imp.senzaOrario)
  };
  const existing = await trx('appuntamenti_preventivi').where('agenda_impegno_id', agendaId).first();
  if (existing && imp.idDipendente) {
    const dipendente = await trx('dipendenti').where('id', imp.idDipendente).first('nome', 'cognome');
    if (dipendente) {
      data.incaricato = `${dipendente.cognome} ${dipendente.nome}`.trim();
      if (existing.commerciale_dipendente_id || existing.origine_pubblica) data.commerciale_dipendente_id = imp.idDipendente;
      if (existing.commerciale_dipendente_id) data.nominativo = existing.nominativo;
    }
  }
  if (existing) {
    await trx('appuntamenti_preventivi').where('id', existing.id).update(data);
    const updated = await publicAppointmentNotifications.appointment(existing.id, trx);
    const description = publicAppointmentNotifications.describeEdit(existing, updated);
    if (description) await publicAppointmentNotifications.record(existing.id, description, existing, trx);
  }
  else await trx('appuntamenti_preventivi').insert({ ...data, data_ora_originale: data.data_ora, agenda_impegno_id: agendaId, stato: 'Programmato' });
}

async function removeForAgenda(trx, agendaIds) {
  if (!agendaIds.length) return;
  const records = await trx('appuntamenti_preventivi').whereIn('agenda_impegno_id', agendaIds).select('id', 'origine_pubblica', 'nominativo', 'commerciale_dipendente_id');
  const cancellati = records.filter(row => !row.origine_pubblica && !row.commerciale_dipendente_id).map(row => row.id);
  const scollegati = records.filter(row => row.origine_pubblica || row.commerciale_dipendente_id).map(row => row.id);
  if (cancellati.length) {
    await trx('preventivi').whereIn('appuntamento_id', cancellati).update({ appuntamento_id: null });
    await trx('appuntamenti_preventivi').whereIn('id', cancellati).del();
  }
  if (scollegati.length) {
    await trx('appuntamenti_preventivi').whereIn('id', scollegati).update({ agenda_impegno_id: null });
    for (const record of records.filter(row => row.origine_pubblica)) {
      await publicAppointmentNotifications.record(record.id, 'Appuntamento scollegato dall’Agenda Caposquadra.', record, trx);
    }
  }
}

module.exports = {
  ensureTable, ensurePublicRevision, advancePastAppointments, list, listPublic, create, createPublic, addPublicNote, rebookPublic, syncFromAgenda, removeForAgenda,
  update: withAlert(update, publicAppointmentNotifications.describeEdit),
  addInternalNote: withAlert(addInternalNote, () => 'Nota aggiunta dal gestionale.'),
  updatePostNote: withAlert(updatePostNote, () => 'Nota modificata dal gestionale.'),
  removeAppointmentNote: withAlert(removeAppointmentNote, () => 'Nota della scheda eliminata dal gestionale.'),
  removePostNote: withAlert(removePostNote, () => 'Nota eliminata dal gestionale.'),
  updateStatus: withAlert(updateStatus, (before, after) => {
    if (before.stato === after.stato && before.esito === after.esito) return '';
    return `Stato aggiornato: ${after.stato}.${after.stato === 'Annullato' ? ' Tag commerciale: KO.' : ''}`;
  }),
  updatePublicTag: (id, tag) => updateCommercialTag(knex, id, tag, true),
  updateCommercialTag: withAlert(updateCommercialTag, (before, after) =>
    before.tag_commerciale !== after.tag_commerciale ? `Tag commerciale aggiornato: ${after.tag_commerciale}.` : ''),
  promoteToMarketing: withAlert(promoteToMarketing, before => !before.origine_pubblica && 'Appuntamento condiviso con il link.'),
  assign: withAlert(assign, (_, after, result) => 'Appuntamento assegnato a ' + result.incaricato + '.'),
  acceptMarketing: withAlert(acceptMarketing, (_, after, result) => `Appuntamento accettato. Lo svolge: ${result.incaricato}.`),
  reschedule: withAlert(reschedule, (_, after, result) => `Appuntamento rifissato al ${result.dataOra.replace('T', ' alle ')}.`),
  conclude: withAlert(conclude, (_, after, result, action) => action === 'esita'
    ? 'Esito dell’appuntamento inserito dal gestionale.' : 'Appuntamento annullato dal gestionale. Tag commerciale: KO.'),
  remove: withAlert(remove, () => 'Appuntamento eliminato dal gestionale.')
};
