const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const api = require('./backend_api');
const multer = require('multer');
const { ownerFolder, finalizeUpload } = require('./upload_paths');
const excelGenerator = require('./excel_generator');
const { knex, agendaMigration } = require('./db');
async function ensureCampiAzienda() {
  // I valori erano già stampati nel modello M2I: trasferiscili una sola volta nell'anagrafica.
  for (const [column, previousValue] of [['posizione_inps', '707349806210'], ['posizione_inail', '9603947533']]) {
    if (!await knex.schema.hasColumn('m2i_azienda_dati', column)) {
      await knex.schema.alterTable('m2i_azienda_dati', table => table.text(column));
      await knex('m2i_azienda_dati').whereNull(column).update({ [column]: previousValue });
    }
  }
  if (!await knex.schema.hasColumn('m2i_azienda_dati', 'logo_path')) {
    await knex.schema.alterTable('m2i_azienda_dati', table => table.text('logo_path'));
  }
  if (!await knex.schema.hasColumn('m2i_azienda_dati', 'numero_polizza_rct')) {
    await knex.schema.alterTable('m2i_azienda_dati', table => table.text('numero_polizza_rct'));
    await knex('m2i_azienda_dati').whereNull('numero_polizza_rct').update({ numero_polizza_rct: '2021/03/2430364' });
  }
  if (!await knex.schema.hasColumn('m2i_azienda_dati', 'visura_dati_json')) {
    await knex.schema.alterTable('m2i_azienda_dati', table => table.text('visura_dati_json'));
  }
  if (!await knex.schema.hasColumn('m2i_azienda_dati', 'compagnia_polizza_rct')) {
    await knex.schema.alterTable('m2i_azienda_dati', table => table.text('compagnia_polizza_rct'));
  }
}
const { ensureTipoCliente } = require('./tipo_cliente');
const { createAuth } = require('./auth');
const { createPublicAgenda, validMonday } = require('./public_agenda');
const { createPublicAppuntamenti } = require('./public_appuntamenti');
const appuntamentiPreventivi = require('./appuntamenti_preventivi');
const marketingNotifications = require('./marketing_notifications');
const publicAppointmentNotifications = require('./public_appointment_notifications');
const { buildSchedaAppuntamentoPDF } = require('./scheda_appuntamento_pdf');
const riferimentiAziendali = require('./riferimenti_aziendali');
const { ensureAttachmentColumns, createAttachmentLinkHandler } = require('./email_attachment_link');
const { ensureElaboratiNoteStoriche } = require('./elaborati_note_storiche');
const workflowElaborati = require('./workflow_elaborati');
const { createEmployeeCostReport } = require('./report_costo_dipendenti');
const employeeCostReport = createEmployeeCostReport(knex, workflowElaborati);
const { createReceiptsService } = require('./incassi_insoluti');
const { createReminderService } = require('./solleciti_fatture');
const incassiInsoluti = createReceiptsService(knex);
const sollecitiFatture = createReminderService(knex, incassiInsoluti);
const { inizializzaCessazioniDipendenti, creaAggiornamentoCessazioni } = require('./cessazioni_dipendenti');
const aggiornaCessazioni = creaAggiornamentoCessazioni(knex);
const { createUnilavService } = require('./unilav');
const { createVisuraService } = require('./visura_camerale');
const visuraCamerale = createVisuraService(knex);
const { previewVisuraAzienda } = require('./visura_azienda');
const descrizioniFatture = require('./descrizioni_fatture');
const { createServiziExtra } = require('./servizi_extra');
const serviziExtra = createServiziExtra(knex);
const { createArubaZipService } = require('./fatture_aruba_zip');
const arubaZip = createArubaZipService(knex, workflowElaborati);
const { createHistoricalInvoiceService } = require('./fatture_storiche_insoluti');
const historicalInvoices = createHistoricalInvoiceService(knex);
const { createInvoiceUploadCleanup } = require('./fatture_caricamenti_cleanup');
const invoiceUploadCleanup = createInvoiceUploadCleanup(knex, process.env.DATA_DIR);
const consulenteEmail = require('./consulente_email');
const { createInvoiceEmailService } = require('./fatture_email');
const invoiceEmail = createInvoiceEmailService(knex);
const tableExport = require('./tabella_contabilita_export');
const { ensureIndexes } = require('./db_indexes');
const fatturazioneAnagrafiche = require('./fatturazione_anagrafiche');
const { createArubaExport } = require('./fatture_aruba_export');
const arubaExport = createArubaExport(knex, workflowElaborati, serviziExtra);
const autodiagnosi = require('./autodiagnosi');
const operatori = require('./operatori');

const app = express();
const PORT = process.env.PORT || 3000;
const { readiness, dailyJobs } = require('./operational_checks');
const maintenance = dailyJobs({
  cessazioni: aggiornaCessazioni,
  riattivazioni: () => api.attivaRiattivazioniProgrammate(),
  appuntamenti: () => appuntamentiPreventivi.advancePastAppointments()
}, async (name, error) => {
  console.error('[MANUTENZIONE]', name, error.message);
  await autodiagnosi.recordError(error, { area: 'Manutenzione', operazione: name });
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.set('trust proxy', 1);

// Le richieste mutative devono provenire dallo stesso host del gestionale.
app.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    if (origin) {
      try {
        const expectedOrigin = `${process.env.NODE_ENV === 'production' ? 'https' : req.protocol}://${req.get('host')}`;
        if (new URL(origin).origin !== expectedOrigin) {
          return res.status(403).json({ error: 'Origine non autorizzata.' });
        }
      } catch {
        return res.status(403).json({ error: 'Origine non autorizzata.' });
      }
    }
  }
  next();
});

// Security Headers Base
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  if (req.path.startsWith('/agenda/') || req.path.startsWith('/inserisci-appuntamento/') || req.path.startsWith('/api/public/appuntamenti/')) {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// Serve i file statici del frontend (abilita l'accesso se il percorso contiene cartelle con il punto come .gemini)
const reactDistPath = path.join(__dirname, '../gestionale_m2i_react/dist');
app.use(express.static(reactDistPath));
const baseUploadPath = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, 'uploads');
const unilav = createUnilavService(knex, process.env.DATA_DIR || __dirname);
const auth = createAuth(knex);
const publicAgenda = createPublicAgenda(knex);
const publicAppuntamenti = createPublicAppuntamenti(knex);
app.get('/livez', (req, res) => res.json({ status: 'ok' }));
app.get('/healthz', readiness(knex));
app.use('/api/auth', auth.router);
const agendeCommerciali = require('./controllers/agendeCommerciali');
app.get('/api/public/agenda-commerciale/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const data = await agendeCommerciali.personalWeek(knex, req.params.token, req.query.week);
    if (!data) return res.status(404).json({ error: 'Agenda non disponibile o link sostituito.' });
    res.json(data);
  } catch { res.status(500).json({ error: 'Errore nel caricamento dell’agenda.' }); }
});
app.get('/api/public/agenda/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (!validMonday(req.query.week)) return res.status(400).json({ error: 'Settimana non valida.' });
  try {
    const data = await publicAgenda.getWeek(req.params.token, req.query.week, req.query.dipendente);
    if (!data) return res.status(404).json({ error: 'Link non valido.' });
    res.json(data);
  } catch (error) {
    console.error('[AGENDA PUBBLICA]', error);
    res.status(500).json({ error: 'Agenda temporaneamente non disponibile.' });
  }
});
const uploadSchedaAppuntamento = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => cb(path.extname(file.originalname || '').toLowerCase() === '.pdf' ? null : new Error('Allega un PDF valido.'), true),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 }
}).single('scheda');
app.get('/api/public/appuntamenti/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!await publicAppuntamenti.isValid(req.params.token)) return res.status(404).json({ error: 'Link non valido.' });
    const page = await appuntamentiPreventivi.listPublic(req.query);
    if (!page) return res.status(204).end();
    res.json({ valid: true, ...page, notifiche: await publicAppointmentNotifications.list() });
  } catch (error) {
    res.status(500).json({ error: 'Link temporaneamente non disponibile.' });
  }
});
app.post('/api/public/appuntamenti/:token', async (req, res, next) => {
  try {
    if (!await publicAppuntamenti.isValid(req.params.token)) return res.status(404).json({ error: 'Link non valido.' });
    uploadSchedaAppuntamento(req, res, error => {
      if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Il PDF supera 10 MB.' : error.message });
      next();
    });
  } catch (error) {
    res.status(500).json({ error: 'Link temporaneamente non disponibile.' });
  }
}, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(await appuntamentiPreventivi.createPublic(req.body, req.file));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.post('/api/public/appuntamenti/:token/:id/note', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!await publicAppuntamenti.isValid(req.params.token)) return res.status(404).json({ error: 'Link non valido.' });
    const note = await appuntamentiPreventivi.addPublicNote(req.params.id, req.body);
    if (!note) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.status(201).json(note);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/public/appuntamenti/:token/:id/rifissa', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!await publicAppuntamenti.isValid(req.params.token)) return res.status(404).json({ error: 'Link non valido.' });
    const result = await appuntamentiPreventivi.rebookPublic(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.status(200).json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.patch('/api/public/appuntamenti/:token/:id/tag-commerciale', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!await publicAppuntamenti.isValid(req.params.token)) return res.status(404).json({ error: 'Link non valido.' });
    const result = await appuntamentiPreventivi.updatePublicTag(req.params.id, req.body?.tagCommerciale);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.use('/api', auth.requireAuth);
app.get('/api/tema-natalizio', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const row = await knex('configurazioni').where({ chiave: 'tema_natalizio' }).first('valore');
    res.json({ attivo: row?.valore !== '0' });
  } catch {
    res.status(500).json({ error: 'Tema non disponibile.' });
  }
});
app.put('/api/tema-natalizio', auth.requireAdmin, async (req, res) => {
  const attivo = req.body?.attivo;
  if (typeof attivo !== 'boolean') return res.status(400).json({ error: 'Impostazione non valida.' });
  try {
    await knex('configurazioni').insert({ chiave: 'tema_natalizio', valore: attivo ? '1' : '0' })
      .onConflict('chiave').merge(['valore']);
    res.json({ attivo });
  } catch {
    res.status(500).json({ error: 'Tema non salvato.' });
  }
});

const soloContabilita = user => user.role === 'contabilita' && !user.accesso_gestionale;
app.use('/api', (req, res, next) => {
  const payrollAccess = (req.method === 'GET' && req.path === '/buste-paga/mese') ||
    (req.method === 'POST' && ['/buste-paga/upload', '/buste-paga/conferma'].includes(req.path)) ||
    (req.method === 'DELETE' && /^\/buste-paga\/[^/]+$/.test(req.path));
  // La pagina Fatturazione usa anche queste API per mostrare e gestire le fatture dei servizi extra.
  const extraInvoiceAccess =
    (req.method === 'GET' && (/^\/servizi-extra\/\d{4}\/\d{1,2}\/(gruppi|fatture-aruba)$/.test(req.path) || req.path === '/servizi-extra-note-credito-aruba')) ||
    (req.method === 'POST' && /^\/servizi-extra\/gruppi\/[^/]+\/(inviata|collega-fattura|nota-credito|rifattura|separa-fattura)$/.test(req.path));
  if (soloContabilita(req.authUser) && !req.path.startsWith('/contabilita/') && !payrollAccess && !extraInvoiceAccess) {
    return res.status(403).json({ error: 'Accesso limitato alla sezione amministrativa.' });
  }
  next();
});
app.get('/api/agenda-public-link', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const token = await publicAgenda.getToken(req.query.dipendente);
    if (!token) return res.status(404).json({ error: 'Caposquadra non disponibile.' });
    res.json({ token });
  } catch (error) {
    res.status(500).json({ error: 'Link non disponibile.' });
  }
});
app.get('/api/appuntamenti-public-link', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token: await publicAppuntamenti.getToken() });
  } catch (error) {
    res.status(500).json({ error: 'Link non disponibile.' });
  }
});
app.use('/api/marketing-notifiche', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.authUser.isPrimaryAccount) return res.status(403).json({ error: 'Avvisi riservati all’account principale.' });
  next();
});
app.get('/api/marketing-notifiche', async (req, res) => {
  try { res.json(await marketingNotifications.listUnread(req.authUser.id)); }
  catch { res.status(500).json({ error: 'Impossibile caricare gli avvisi Marketing.' }); }
});
app.post('/api/marketing-notifiche/:id/letto', async (req, res) => {
  try {
    if (!await marketingNotifications.markRead(req.authUser.id, req.params.id)) return res.status(404).json({ error: 'Avviso non trovato.' });
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Impossibile confermare la lettura dell’avviso.' }); }
});
app.use('/uploads', auth.requireAuth, (req, res, next) => {
  if (soloContabilita(req.authUser)) return res.status(403).send('Accesso non consentito.');
  next();
}, async (req, res, next) => {
  if (/^\/preventivi\/[^/]+\.pdf$/i.test(req.path)) {
    const preventivo = await knex('preventivi').where('allegato_preventivo', '/uploads' + req.path)
      .first('numero_preventivo', 'ragione_sociale_prospect');
    if (preventivo) {
      res.attachment(pdfName(preventivo));
      if (req.query.download !== '1') {
        res.setHeader('Content-Disposition', res.getHeader('Content-Disposition').replace(/^attachment/, 'inline'));
      }
    }
  }
  next();
}, express.static(baseUploadPath));

autodiagnosi.ensureTable().catch(error => console.error('[AUTODIAGNOSI] Inizializzazione non riuscita:', error.message));
operatori.ensureTables().catch(error => console.error('[OPERATORI] Inizializzazione non riuscita:', error.message));

const errorContext = (req, operazione) => ({
  area: req.path.includes('/contabilita') ? 'Contabilità' : undefined,
  operazione,
  metodo: req.method,
  percorso: req.path,
  utente: req.authUser?.username || req.authUser?.email || req.authUser?.id
});

const handleWorkflow = (action, operationName) => async (req, res) => {
  try { res.json(await action(req)); }
  catch (error) {
    await autodiagnosi.recordError(error, errorContext(req, operationName || `${req.method} ${req.path}`));
    res.status(400).json({ error: error.message });
  }
};

const requireAdmin = (req, res, next) => {
  if (req.authUser?.role !== 'admin') return res.status(403).json({ error: 'Permesso amministratore richiesto.' });
  next();
};
const uploadUnilav = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => cb(null, path.extname(file.originalname || '').toLowerCase() === '.pdf')
}).single('file');
app.post('/api/azioni-veloci/unilav/anteprima', requireAdmin, uploadUnilav,
  handleWorkflow(req => unilav.preview(req.file?.buffer), 'Anteprima UNILAV'));
app.post('/api/azioni-veloci/visura/anteprima', requireAdmin, uploadUnilav,
  handleWorkflow(req => visuraCamerale.preview(req.file?.buffer), 'Anteprima visura camerale'));
app.post('/api/azienda/visura/anteprima', requireAdmin, uploadUnilav,
  handleWorkflow(req => previewVisuraAzienda(req.file?.buffer), 'Anteprima visura M2I'));
app.post('/api/azioni-veloci/unilav/conferma', requireAdmin, uploadUnilav,
  handleWorkflow(req => unilav.confirm(req.file?.buffer, JSON.parse(req.body?.options || '{}'), req.authUser.id), 'Conferma UNILAV'));
app.get('/api/azioni-veloci/unilav/bozze', requireAdmin,
  handleWorkflow(() => unilav.listDrafts(), 'Elenco bozze UNILAV'));
app.post('/api/azioni-veloci/unilav/bozze', requireAdmin, uploadUnilav,
  handleWorkflow(req => unilav.saveDraft(req.file?.buffer, req.file?.originalname,
    JSON.parse(req.body?.values || '{}'), req.authUser.id), 'Salva bozza UNILAV'));
app.get('/api/azioni-veloci/unilav/bozze/:id', requireAdmin,
  handleWorkflow(req => unilav.getDraft(req.params.id), 'Apri bozza UNILAV'));
app.put('/api/azioni-veloci/unilav/bozze/:id', requireAdmin,
  handleWorkflow(req => unilav.updateDraft(req.params.id, req.body), 'Aggiorna bozza UNILAV'));
app.delete('/api/azioni-veloci/unilav/bozze/:id', requireAdmin,
  handleWorkflow(req => unilav.deleteDraft(req.params.id), 'Elimina bozza UNILAV'));
app.post('/api/azioni-veloci/unilav/bozze/:id/conferma', requireAdmin,
  handleWorkflow(req => unilav.confirmDraft(req.params.id, req.body, req.authUser.id), 'Conferma bozza UNILAV'));

const uploadAnagrafiche = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: 100, parts: 130 },
  fileFilter: (_req, file, cb) => cb(null, /\.(xml|zip)$/i.test(file.originalname || ''))
});
app.get('/api/fatturazione-anagrafiche/stato', requireAdmin, handleWorkflow(() => fatturazioneAnagrafiche.status(knex), 'Stato anagrafiche fatturazione'));
app.post('/api/fatturazione-anagrafiche/anteprima', requireAdmin, uploadAnagrafiche.array('files', 100), handleWorkflow(async req =>
  fatturazioneAnagrafiche.preview(knex, await fatturazioneAnagrafiche.readFiles(req.files), JSON.parse(req.body.mappings || '{}')), 'Anteprima anagrafiche XML'));
app.post('/api/fatturazione-anagrafiche/importa', requireAdmin, uploadAnagrafiche.array('files', 100), handleWorkflow(async req => {
  let options;
  try { options = JSON.parse(req.body.options || '{}'); } catch { throw new Error('Scelte di importazione non valide.'); }
  return fatturazioneAnagrafiche.apply(knex, await fatturazioneAnagrafiche.readFiles(req.files), options);
}, 'Importazione anagrafiche XML'));

app.get('/api/autodiagnosi', requireAdmin, async (req, res) => {
  try {
    res.json(await autodiagnosi.listErrors(req.query));
  } catch (error) {
    await autodiagnosi.recordError(error, errorContext(req, 'Consultazione autodiagnosi'));
    res.status(500).json({ error: 'Impossibile caricare l’autodiagnosi.' });
  }
});

app.patch('/api/autodiagnosi/:id/stato', requireAdmin, async (req, res) => {
  try {
    res.json(await autodiagnosi.updateStatus(req.params.id, req.body.stato, req.authUser?.id));
  } catch (error) {
    await autodiagnosi.recordError(error, errorContext(req, 'Aggiornamento stato autodiagnosi'));
    res.status(400).json({ error: error.message });
  }
});
const { tipo, anno, mese } = { tipo: ':tipo', anno: ':anno', mese: ':mese' };
app.get(`/api/elaborati-workflow/${tipo}/${anno}/${mese}/stato`, handleWorkflow(req =>
  workflowElaborati.status(req.params.tipo, req.params.mese, req.params.anno)));
app.post(`/api/elaborati-workflow/${tipo}/${anno}/${mese}/righe/:id/blinda`, handleWorkflow(req =>
  workflowElaborati.lockRow(req.params.tipo, req.params.mese, req.params.anno, req.params.id)));
app.post(`/api/elaborati-workflow/${tipo}/${anno}/${mese}/righe/:id/sblocca`, handleWorkflow(req =>
  workflowElaborati.unlockRow(req.params.tipo, req.params.mese, req.params.anno, req.params.id)));

app.get('/api/servizi-extra/:anno/:mese', handleWorkflow(req =>
  serviziExtra.list(req.params.mese, req.params.anno, req.query.clienteId)));
app.get('/api/servizi-extra-dipendenti', handleWorkflow(async () =>
  (await knex('dipendenti').select('id', 'nome', 'cognome', 'tipo_paga')
    .whereNot('stato', 'Cessato').where('cestinato', 0).orderBy('cognome').orderBy('nome'))
    .map(row => ({ id: row.id, nome: `${row.cognome} ${row.nome}`, tipoPaga: row.tipo_paga || 'Oraria' }))));
app.get('/api/servizi-extra/:anno/:mese/gruppi', handleWorkflow(req =>
  serviziExtra.groups(req.params.mese, req.params.anno, req.query.clienteId)));
app.get('/api/servizi-extra/:anno/:mese/fatture-aruba', handleWorkflow(req =>
  serviziExtra.registrations(req.params.mese, req.params.anno, req.query.clienteId)));
app.get('/api/servizi-extra-note-credito-aruba', handleWorkflow(req =>
  serviziExtra.creditNotes(req.query.clienteId)));
app.post('/api/servizi-extra', handleWorkflow(req => serviziExtra.save(req.body, req.authUser.id)));
app.put('/api/servizi-extra/:id', handleWorkflow(req => serviziExtra.save({ ...req.body, id: req.params.id }, req.authUser.id)));
app.post('/api/servizi-extra/:id/blinda', handleWorkflow(req => serviziExtra.setLock(req.params.id, true)));
app.post('/api/servizi-extra/:id/sblocca', handleWorkflow(req => serviziExtra.setLock(req.params.id, false)));
app.post('/api/servizi-extra/gruppi/:id/inviata', handleWorkflow(req => serviziExtra.markSent(req.params.id)));
app.post('/api/servizi-extra/gruppi/:id/collega-fattura', handleWorkflow(req =>
  serviziExtra.linkRegistration(req.params.id, req.body.registrazioneId)));
app.post('/api/servizi-extra/gruppi/:id/separa-fattura', handleWorkflow(req =>
  serviziExtra.separateRegisteredInvoice(req.params.id)));
app.post('/api/servizi-extra/gruppi/:id/nota-credito', handleWorkflow(req =>
  serviziExtra.registerCredit(req.params.id, req.body.registrazioneId, req.body.imponibile)));
app.post('/api/servizi-extra/gruppi/:id/rifattura', handleWorkflow(req =>
  serviziExtra.reissue(req.params.id, req.body.destinazione, req.body.gruppoId)));

app.get('/api/contabilita/fatture', handleWorkflow(async () => {
  const { registrationStatuses } = require('./fatture_reconciliation');
  const rows = await knex('fatture_aruba_elaborati as f').leftJoin('clienti as c', 'f.cliente_id', 'c.id')
    .select('f.id', 'f.cliente_id', 'c.ragione_sociale', 'f.mese', 'f.anno', 'f.numero_fattura', 'f.data_fattura', 'f.importo_totale', 'f.registrata_at', 'f.fattura_id')
    .select(knex.raw('(SELECT COUNT(*) FROM rettifiche_fatture_aruba r WHERE r.registrazione_id = f.id) AS rettifiche'))
    .select(knex.raw('CASE WHEN f.allegato_path IS NULL THEN 0 ELSE 1 END AS allegato'))
    .orderBy('f.registrata_at', 'desc');
  return registrationStatuses(knex, rows);
}));
app.get('/api/contabilita/incassi-insoluti', handleWorkflow(() => incassiInsoluti.list()));
app.get('/api/contabilita/incassi-insoluti/storiche/:id/pdf', async (req, res) => {
  try {
    const file = await historicalInvoices.pdf(req.params.id);
    if (!file) return res.status(404).send('PDF della fattura storica non trovato.');
    res.type('application/pdf').setHeader('Cache-Control', 'private, no-store');
    return res.sendFile(file);
  } catch (error) { return res.status(500).send(error.message); }
});
app.get('/api/contabilita/incassi-insoluti/:id/sollecito', handleWorkflow(req => sollecitiFatture.preview(req.params.id), 'Anteprima sollecito'));
app.post('/api/contabilita/incassi-insoluti/solleciti/invia', handleWorkflow(req => sollecitiFatture.send(req.body), 'Invio sollecito'));
app.post('/api/contabilita/incassi-insoluti/:id/incassi', handleWorkflow(req =>
  incassiInsoluti.register({ fatturaId: req.params.id, data: req.body?.data, importo: req.body?.importo,
    nota: req.body?.nota, idempotencyKey: req.body?.idempotencyKey, userId: req.authUser.id })));
app.post('/api/contabilita/incassi-insoluti/incassi-batch', handleWorkflow(req =>
  incassiInsoluti.registerBatch({ data: req.body?.data, totale: req.body?.totale, incassi: req.body?.incassi, nota: req.body?.nota,
    idempotencyKey: req.body?.idempotencyKey, userId: req.authUser.id })));
app.post('/api/contabilita/incassi-insoluti/incassi/:id/annulla', handleWorkflow(req =>
  incassiInsoluti.cancel({ receiptId: req.params.id, reason: req.body?.motivo, userId: req.authUser.id })));
app.put('/api/contabilita/incassi-insoluti/:id/scadenza', handleWorkflow(req =>
  incassiInsoluti.setDueDate({ fatturaId: req.params.id, date: req.body?.scadenza, userId: req.authUser.id })));
app.get('/api/contabilita/fatture/:id/rettifiche', handleWorkflow(async req => {
  const records = await knex('rettifiche_fatture_aruba').where({ registrazione_id: req.params.id }).orderBy('id', 'desc');
  return records.map(record => {
    const previous = JSON.parse(record.precedente);
    const next = JSON.parse(record.successivo);
    return { id: record.id, fonte: record.fonte, rettificataAt: record.rettificata_at,
      precedente: { numero: previous.numero_fattura, data: previous.data_fattura, importo: Number(previous.importo_totale),
        allegato: Boolean(previous.allegato_path),
        xmlContabile: path.extname(previous.fattura_contabile?.allegato_fattura || '').toLowerCase() === '.xml' },
      successivo: { data: next.data_fattura, importo: Number(next.importo_totale) } };
  });
}));
app.get('/api/contabilita/fatture/:id/rettifiche/:revisionId/xml-precedente', async (req, res) => {
  try {
    const record = await knex('rettifiche_fatture_aruba').where({ id: req.params.revisionId, registrazione_id: req.params.id }).first();
    const filename = record && JSON.parse(record.precedente).fattura_contabile?.allegato_fattura;
    if (!filename || path.basename(filename) !== filename || path.extname(filename).toLowerCase() !== '.xml') {
      return res.status(404).send('XML precedente non trovato.');
    }
    const root = path.resolve(baseUploadPath, 'unknown');
    const file = path.resolve(root, filename);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return res.status(404).send('XML precedente non disponibile.');
    res.download(file, `Fattura_contabile_precedente_${record.id}.xml`);
  } catch (error) { res.status(500).send(error.message); }
});
app.get('/api/contabilita/fatture/:id/rettifiche/:revisionId/allegato', async (req, res) => {
  try {
    const record = await knex('rettifiche_fatture_aruba').where({ id: req.params.revisionId, registrazione_id: req.params.id }).first();
    const relative = record && JSON.parse(record.precedente).allegato_path;
    if (!relative || !process.env.DATA_DIR) return res.status(404).send('Allegato storico non trovato.');
    const root = path.resolve(process.env.DATA_DIR, 'uploads', 'fatture_aruba');
    const file = path.resolve(process.env.DATA_DIR, relative);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return res.status(404).send('Allegato storico non disponibile.');
    res.download(file, `Fattura_precedente_${record.id}${path.extname(file)}`);
  } catch (error) { res.status(500).send(error.message); }
});
app.get('/api/contabilita/fatture/:id/allegato', async (req, res) => {
  try {
    const invoice = await knex('fatture_aruba_elaborati').where({ id: req.params.id }).first();
    if (!invoice?.allegato_path || !process.env.DATA_DIR) return res.status(404).send('Allegato non trovato.');
    const root = path.resolve(process.env.DATA_DIR, 'uploads', 'fatture_aruba');
    const file = path.resolve(process.env.DATA_DIR, invoice.allegato_path);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return res.status(404).send('Allegato non disponibile.');
    res.download(file, `Fattura_${invoice.id}${path.extname(file)}`);
  } catch (error) { res.status(500).send(error.message); }
});
app.get('/api/contabilita/fatture/:id/email/anteprima', handleWorkflow(req => invoiceEmail.draft(req.params.id), 'Anteprima email fattura'));
app.post('/api/contabilita/fatture/:id/email/invia', handleWorkflow(req => invoiceEmail.send(req.params.id, req.body), 'Invio email fattura'));
app.get('/api/contabilita/fatture/:id/xml', async (req, res) => {
  try {
    const registration = await knex('fatture_aruba_elaborati').where({ id: req.params.id }).first();
    const invoice = registration?.fattura_id && await knex('fatture').where({ id: registration.fattura_id }).first();
    const filename = invoice?.allegato_fattura;
    if (!filename || !process.env.DATA_DIR || path.basename(filename) !== filename ||
      path.extname(filename).toLowerCase() !== '.xml') return res.status(404).send('XML non trovato.');
    const file = path.resolve(process.env.DATA_DIR, 'uploads', 'unknown', filename);
    if (!fs.existsSync(file)) return res.status(404).send('XML non disponibile.');
    res.download(file, `Fattura_${registration.id}.xml`);
  } catch (error) { res.status(500).send(error.message); }
});
app.get('/api/contabilita/documenti-aruba/:id/pdf', async (req, res) => {
  try {
    const document = await knex('documenti_aruba_mese').where({ id: req.params.id }).first();
    if (!document || !process.env.DATA_DIR) return res.status(404).send('Documento non trovato.');
    const root = path.resolve(process.env.DATA_DIR, 'uploads', 'fatture_aruba');
    const file = path.resolve(process.env.DATA_DIR, document.pdf_path);
    if (!file.startsWith(root + path.sep) || path.extname(file).toLowerCase() !== '.pdf' || !fs.existsSync(file)) {
      return res.status(404).send('PDF non disponibile.');
    }
    res.download(file, `Nota_credito_${document.numero_fattura.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
  } catch (error) { res.status(500).send(error.message); }
});
app.get('/api/contabilita/documenti-aruba/:id/xml', async (req, res) => {
  try {
    const document = await knex('documenti_aruba_mese').where({ id: req.params.id }).first();
    const filename = document?.xml_name;
    if (!filename || !process.env.DATA_DIR || path.basename(filename) !== filename ||
      path.extname(filename).toLowerCase() !== '.xml') return res.status(404).send('XML non trovato.');
    const file = path.resolve(process.env.DATA_DIR, 'uploads', 'unknown', filename);
    if (!fs.existsSync(file)) return res.status(404).send('XML non disponibile.');
    res.download(file, `Nota_credito_${document.numero_fattura.replace(/[^a-zA-Z0-9_-]/g, '_')}.xml`);
  } catch (error) { res.status(500).send(error.message); }
});
// La rotta specifica va registrata prima di /:tipo/:anno/:mese.
app.get('/api/contabilita/provvigioni/:anno/:mese', async (req, res) => {
  try {
    const { anno, mese } = req.params;
    workflowElaborati.period('cliente', mese, anno);
    res.json(await api.ottieniElaboratoProvvigioni(mese, anno));
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get(`/api/contabilita/${tipo}/${anno}/${mese}`, handleWorkflow(req =>
  workflowElaborati.accountingRows(req.params.tipo, req.params.mese, req.params.anno)));
app.get('/api/contabilita/dipendenti/anagrafica', handleWorkflow(async () =>
  (await knex('dipendenti').select('id', 'nome', 'cognome', 'codice_fiscale', 'stato').orderBy('cognome').orderBy('nome'))
    .map(row => ({ id: row.id, nome: row.nome, cognome: row.cognome,
      nomeCompleto: `${row.cognome} ${row.nome}`, codiceFiscale: row.codice_fiscale, stato: row.stato }))));
app.get(`/api/contabilita/${tipo}/${anno}/${mese}/mancanti`, handleWorkflow(req =>
  workflowElaborati.missingCount(req.params.tipo, req.params.mese, req.params.anno, req.query.dettaglio === '1')));
app.get('/api/contabilita/report/costo-dipendenti/:anno/:mese', handleWorkflow(req =>
  employeeCostReport.get(req.params.mese, req.params.anno)));
const accessoryXmlUpload = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 50 } });
app.post('/api/contabilita/report/costo-dipendenti/:anno/:mese/costi-accessori',
  accessoryXmlUpload.array('files', 50), handleWorkflow(req =>
    employeeCostReport.importAccessoryXml({ mese: req.params.mese, anno: req.params.anno, files: req.files })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/costi-accessori/:id', handleWorkflow(req =>
  employeeCostReport.removeAccessoryInvoice({ mese: req.params.mese, anno: req.params.anno, id: req.params.id })));
app.post('/api/contabilita/report/costo-dipendenti/:anno/:mese/costi-accessori-manuali', handleWorkflow(req =>
  employeeCostReport.addManualAccessoryCost({ mese: req.params.mese, anno: req.params.anno,
    description: req.body?.descrizione, amount: req.body?.importo })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/costi-accessori-manuali/:id', handleWorkflow(req =>
  employeeCostReport.removeManualAccessoryCost({ mese: req.params.mese, anno: req.params.anno, id: req.params.id })));
app.put('/api/contabilita/report/costo-dipendenti/:anno/:mese/f24', handleWorkflow(req =>
  employeeCostReport.saveF24({ mese: req.params.mese, anno: req.params.anno, importo: req.body?.importo })));
app.put('/api/contabilita/report/costo-dipendenti/:anno/:mese/f24c', handleWorkflow(req =>
  employeeCostReport.saveF24c({ mese: req.params.mese, anno: req.params.anno, importo: req.body?.importo })));
app.post('/api/contabilita/report/costo-dipendenti/:anno/:mese/rettifiche', handleWorkflow(req =>
  employeeCostReport.addAdjustment({ mese: req.params.mese, anno: req.params.anno,
    voce: req.body?.voce, operazione: req.body?.operazione, valore: req.body?.valore, nota: req.body?.nota })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/rettifiche/:id', handleWorkflow(req =>
  employeeCostReport.deleteAdjustment({ mese: req.params.mese, anno: req.params.anno, id: req.params.id })));
app.put('/api/contabilita/report/costo-dipendenti/:anno/:mese/clienti/:clienteId/:voce', handleWorkflow(req =>
  req.params.voce === 'ore' ? Promise.reject(new Error('Le ore vanno modificate con gli abbinamenti tra clienti e dipendenti.')) :
  employeeCostReport.saveClientAdjustment({ mese: req.params.mese, anno: req.params.anno,
    clienteId: req.params.clienteId, voce: req.params.voce, valore: req.body?.valore, nota: req.body?.nota })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/clienti/:clienteId/:voce', handleWorkflow(req =>
  employeeCostReport.deleteClientAdjustment({ mese: req.params.mese, anno: req.params.anno,
    clienteId: req.params.clienteId, voce: req.params.voce })));
app.put('/api/contabilita/report/costo-dipendenti/:anno/:mese/dipendenti/:dipendenteId/:voce', handleWorkflow(req =>
  req.params.voce === 'ore' ? Promise.reject(new Error('Le ore vanno modificate con gli abbinamenti tra clienti e dipendenti.')) :
  employeeCostReport.saveEmployeeAdjustment({ mese: req.params.mese, anno: req.params.anno,
    dipendenteId: req.params.dipendenteId, voce: req.params.voce, valore: req.body?.valore, nota: req.body?.nota })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/dipendenti/:dipendenteId/:voce', handleWorkflow(req =>
  employeeCostReport.deleteEmployeeAdjustment({ mese: req.params.mese, anno: req.params.anno,
    dipendenteId: req.params.dipendenteId, voce: req.params.voce })));
app.post('/api/contabilita/report/costo-dipendenti/:anno/:mese/ore-abbinate', handleWorkflow(req =>
  employeeCostReport.savePairedHours({ mese: req.params.mese, anno: req.params.anno,
    origine: req.body?.origine, soggettoId: req.body?.soggettoId, valore: req.body?.valore,
    abbinamenti: req.body?.abbinamenti, nota: req.body?.nota })));
app.put('/api/contabilita/report/costo-dipendenti/:anno/:mese/ore-abbinate/:id/nota', handleWorkflow(req =>
  employeeCostReport.updatePairedHoursNote({ mese: req.params.mese, anno: req.params.anno,
    id: req.params.id, nota: req.body?.nota })));
app.delete('/api/contabilita/report/costo-dipendenti/:anno/:mese/ore-abbinate/:id', handleWorkflow(req =>
  employeeCostReport.deletePairedHours({ mese: req.params.mese, anno: req.params.anno, id: req.params.id })));
app.post('/api/contabilita/fatture/inviata', handleWorkflow(req =>
  workflowElaborati.markInvoiceSent({ ...req.body, userId: req.authUser.id })));
app.post('/api/contabilita/fatture/export-aruba/anteprima', handleWorkflow(async req => {
  const result = await arubaExport.prepare(req.body || {});
  return { count: result.invoices.length, errors: result.errors, issuerAddress: result.issuerAddress,
    invoices: result.invoices.map(({ key, client, number }) => ({ key, client, number })) };
}));
app.post('/api/contabilita/fatture/export-aruba/xml-singoli', async (req, res) => {
  try {
    const result = await arubaExport.prepare(req.body || {});
    res.setHeader('Cache-Control', 'no-store');
    if (result.errors.length) return res.status(422).json({
      error: 'Correggi le fatture segnalate prima di scaricare gli XML.', errors: result.errors
    });
    res.json({ files: result.invoices.map(({ filename, xml, number, client }) => ({ filename, xml, number, client })) });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/contabilita/fatture/export-aruba/scarica', async (req, res) => {
  try {
    const result = await arubaExport.download(req.body || {});
    res.setHeader('Cache-Control', 'no-store');
    if (result.errors) return res.status(422).json({ error: 'Correggi le fatture segnalate prima di scaricare gli XML.', errors: result.errors });
    res.type('application/zip').setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.put('/api/contabilita/fatture/descrizione', handleWorkflow(req =>
  descrizioniFatture.save(knex, req.body || {})));
app.put('/api/contabilita/fatture/rettifica', handleWorkflow(req =>
  workflowElaborati.saveInvoiceAdjustment({ ...req.body, userId: req.authUser.id })));
app.put('/api/contabilita/fatture/scorpori', handleWorkflow(req =>
  workflowElaborati.saveInvoiceSplit(req.body || {})));
app.get('/api/contabilita/fatture/caricamenti/:anno/:mese', handleWorkflow(req =>
  invoiceUploadCleanup.list(req.params)));
app.post('/api/contabilita/fatture/caricamenti/ripulisci', handleWorkflow(req =>
  invoiceUploadCleanup.remove({ ...req.body, userId: req.authUser.id })));
const invoiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
app.post('/api/contabilita/fatture', invoiceUpload.single('allegato'), handleWorkflow(req =>
  workflowElaborati.registerInvoice({ ...req.body, file: req.file, userId: req.authUser.id })));
const arubaZipUpload = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 2, fields: 5, parts: 7 } });
app.post('/api/contabilita/incassi-insoluti/storiche/anteprima',
  arubaZipUpload.fields([{ name: 'zip', maxCount: 1 }, { name: 'xml', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]),
  handleWorkflow(req => historicalInvoices.preview({ zip: req.files?.zip?.[0]?.buffer,
    xml: req.files?.xml?.[0], pdf: req.files?.pdf?.[0] })));
app.post('/api/contabilita/incassi-insoluti/storiche/conferma',
  arubaZipUpload.fields([{ name: 'zip', maxCount: 1 }, { name: 'xml', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]),
  handleWorkflow(req => historicalInvoices.importSelected({ zip: req.files?.zip?.[0]?.buffer,
    xml: req.files?.xml?.[0], pdf: req.files?.pdf?.[0],
    selected: JSON.parse(req.body?.selected || '[]'), userId: req.authUser.id })));
app.post('/api/contabilita/fatture/importazione-zip/anteprima',
  arubaZipUpload.fields([{ name: 'zip', maxCount: 1 }, { name: 'xml', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]),
  handleWorkflow(req => arubaZip.preview({ xmlZip: req.files?.zip?.[0]?.buffer || req.files?.xml?.[0]?.buffer,
    pdfZip: req.files?.zip?.[0] ? null : req.files?.pdf?.[0]?.buffer,
    mese: req.body?.mese, anno: req.body?.anno })));
app.post('/api/contabilita/fatture/importazione-zip/conferma',
  arubaZipUpload.fields([{ name: 'zip', maxCount: 1 }, { name: 'xml', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]),
  handleWorkflow(req => arubaZip.importSelected({ xmlZip: req.files?.zip?.[0]?.buffer || req.files?.xml?.[0]?.buffer,
    pdfZip: req.files?.zip?.[0] ? null : req.files?.pdf?.[0]?.buffer,
    mese: req.body?.mese, anno: req.body?.anno,
    selected: JSON.parse(req.body?.selected || '[]'), userId: req.authUser.id })));
const arubaSingleUpload = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 7, parts: 8 } });
app.post('/api/contabilita/fatture/importazione-singola/anteprima',
  arubaSingleUpload.single('zip'),
  handleWorkflow(req => arubaZip.previewSingle({ singleZip: req.file?.buffer,
    clienteId: req.body?.clienteId, mese: req.body?.mese, anno: req.body?.anno,
    registrationId: req.body?.registrazioneId || null, gruppoId: req.body?.gruppoId || null })));
app.post('/api/contabilita/fatture/importazione-singola/conferma',
  arubaSingleUpload.single('zip'),
  handleWorkflow(req => (req.body?.registrazioneId ? arubaZip.replaceSingle : arubaZip.importSingle)({
    singleZip: req.file?.buffer,
    clienteId: req.body?.clienteId, mese: req.body?.mese, anno: req.body?.anno,
    registrationId: req.body?.registrazioneId || null, gruppoId: req.body?.gruppoId || null,
    confermaAvvisi: req.body?.confermaAvvisi === 'true', userId: req.authUser.id })));
app.post('/api/contabilita/pagamenti', handleWorkflow(req =>
  workflowElaborati.registerPayment({ ...req.body, userId: req.authUser.id })));
app.put('/api/contabilita/dipendenti/:anno/:mese/:id/nota-consulente', handleWorkflow(req =>
  workflowElaborati.saveConsultantNote({ mese: req.params.mese, anno: req.params.anno, dipendenteId: req.params.id, testo: req.body?.testo })));
app.put('/api/contabilita/dipendenti/:anno/:mese/:id/nota-ufficio-paghe', handleWorkflow(req =>
  workflowElaborati.saveOfficePayrollNote({ mese: req.params.mese, anno: req.params.anno, dipendenteId: req.params.id, testo: req.body?.testo })));
app.put('/api/contabilita/dipendenti/:anno/:mese/:id/cc', handleWorkflow(req =>
  workflowElaborati.saveCcAmount({ mese: req.params.mese, anno: req.params.anno, dipendenteId: req.params.id, importo: req.body?.importo })));
app.post('/api/contabilita/ufficio-paghe/:bustaId/pagato', handleWorkflow(req =>
  workflowElaborati.markOfficePayrollPaid({ bustaId: req.params.bustaId, userId: req.authUser.id })));
app.delete('/api/contabilita/ufficio-paghe/:bustaId/pagato', handleWorkflow(req =>
  workflowElaborati.markOfficePayrollUnpaid({ bustaId: req.params.bustaId })));
app.get('/api/contabilita/consulente/email', handleWorkflow(() => consulenteEmail.getRecipient()));
app.put('/api/contabilita/consulente/email', handleWorkflow(req => consulenteEmail.saveRecipient(req.body?.email)));
app.post('/api/contabilita/consulente/invia', handleWorkflow(req => consulenteEmail.send(req.body || {})));
app.get('/api/contabilita/consulente/pdf/:anno/:mese', async (req, res) => {
  try {
    const pdf = await consulenteEmail.buildConsultantPdf(req.params.mese, req.params.anno);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Per_consulente_${req.params.mese}_${req.params.anno}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  } catch (error) {
    await autodiagnosi.recordError(error, errorContext(req, 'PDF per consulente'));
    res.status(400).json({ error: error.message });
  }
});
app.post('/api/dipendenti/:id/collega-allegato', createAttachmentLinkHandler(knex, baseUploadPath));

// Configurazione Multer per l'upload dei file


// HEALTH CHECK - Verifica stato DB persistente
// GET /api/health → restituisce percorso DB, dimensione, conteggio clienti/dipendenti
// ============================================================
app.get('/api/health', auth.requireAdmin, async (req, res) => {
  try {
    const fs = require('fs');
    const dbFilePath = process.env.DATA_DIR
      ? require('path').join(process.env.DATA_DIR.trim(), 'gestionale.db')
      : require('path').join(__dirname, 'gestionale.db');

    const exists = fs.existsSync(dbFilePath);
    const sizeKB = exists ? Math.round(fs.statSync(dbFilePath).size / 1024) : 0;

    const [clientiRow] = await knex('clienti').count('* as cnt');
    const [dipenRow]   = await knex('dipendenti').count('* as cnt');

    // Cerca i record chiave per verificare il restore
    const fisiocast  = await knex('clienti').where('partita_iva', '05701431008').first();
    const condominio = await knex('clienti').whereRaw("ragione_sociale LIKE '%TOR DE%SCHIAVI%'").first();
    const zappadu    = await knex('dipendenti').whereRaw("UPPER(cognome) LIKE '%ZAPPADU%'").first();
    const giacinti   = await knex('dipendenti').whereRaw("UPPER(cognome) LIKE '%GIACINTI%'").first();

    res.json({
      status: 'OK',
      manutenzione: maintenance.status,
      db_path: dbFilePath,
      db_exists: exists,
      db_size_kb: sizeKB,
      data_dir_env: process.env.DATA_DIR || '(non impostato - sviluppo locale)',
      totale_clienti: clientiRow.cnt,
      totale_dipendenti: dipenRow.cnt,
      verifica_dati: {
        'Fisio.Cast (partita_iva 05701431008)': fisiocast ? `✅ TROVATO (ID: ${fisiocast.id})` : '❌ NON TROVATO',
        'Condominio Via Tor de Schiavi':        condominio ? `✅ TROVATO (ID: ${condominio.id})` : '❌ NON TROVATO',
        'Zappadu (dipendente)':                 zappadu   ? `✅ TROVATO (ID: ${zappadu.id})` : '❌ NON TROVATO',
        'Di Giacinti (deve essere ELIMINATO)':  giacinti  ? `⚠️ ANCORA PRESENTE (ID: ${giacinti.id})` : '✅ CORRETTAMENTE ELIMINATO',
      }
    });
  } catch(e) {
    res.status(500).json({ status: 'ERRORE', message: e.message });
  }
});
// ============================================================
// INSPECT DISK
app.get('/api/inspect-disk', auth.requireAdmin, (req, res) => {
  const fs = require('fs');
  const path = require('path');
  function getFiles(dir) {
    try {
      return fs.readdirSync(dir).map(f => {
        const p = path.join(dir, f);
        const stats = fs.statSync(p);
        return { file: f, size: stats.size, mtime: stats.mtime };
      });
    } catch(e) { return e.message; }
  }
  res.json({
    var_lib_data: getFiles('/var/lib/data'),
    data_dir: getFiles(path.join(__dirname, 'DATA_DIR'))
  });
});
// ============================================================

// ============================================================
// BACKUP DATABASE LOCALE
// ============================================================
app.get('/api/backup-db', auth.requireAdmin, async (req, res) => {
  let snapshotDir;
  let snapshotPath;
  const cleanupSnapshot = () => {
    if (snapshotPath) fs.rmSync(snapshotPath, { force: true });
    if (snapshotDir) fs.rmdirSync(snapshotDir);
  };
  try {
    const dbFilePath = process.env.DATA_DIR
      ? path.join(process.env.DATA_DIR.trim(), 'gestionale.db')
      : path.join(__dirname, 'gestionale.db');

    if (fs.existsSync(dbFilePath)) {
      snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2i-backup-'));
      snapshotPath = path.join(snapshotDir, 'gestionale.db');
      // VACUUM INTO crea una copia transazionalmente coerente anche se il DB è in uso.
      await knex.raw('VACUUM INTO ?', [snapshotPath]);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      res.setHeader('Cache-Control', 'private, no-store');
      res.download(snapshotPath, `gestionale_backup_${timestamp}.db`, (err) => {
        try { cleanupSnapshot(); } catch (cleanupError) { console.error('Pulizia backup temporaneo fallita:', cleanupError); }
        if (err) {
          console.error("Errore nel download del backup:", err);
          if (!res.headersSent) {
            res.status(500).send("Errore nel download del database.");
          }
        }
      });
    } else {
      res.status(404).send("Database non trovato.");
    }
  } catch (error) {
    try { cleanupSnapshot(); } catch (cleanupError) { console.error('Pulizia backup temporaneo fallita:', cleanupError); }
    console.error("Errore durante la generazione del backup:", error);
    res.status(500).send("Errore interno del server.");
  }
});
// ============================================================

// ============================================================
// BACKUP DATABASE IN EXCEL
// ============================================================
const { completeBackup, exportExcel } = require('./backup_system');
app.get('/api/backup-completo', auth.requireAdmin, completeBackup(knex, process.env.DATA_DIR || __dirname));
app.get('/api/backup-excel', auth.requireAdmin, async (req, res) => {
  try { await exportExcel(knex, res); }
  catch (error) {
    console.error('[EXPORT EXCEL]', error.message);
    if (!res.headersSent) res.status(500).send('Esportazione Excel non riuscita.');
    else res.destroy();
  }
});
// ============================================================


const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const rawId = req.path === '/api/magazzino' ? 'magazzino' : (req.body.idCliente || req.body.idDipendente || req.body.idAzienda || 'unknown');
    let idSafe;
    try { idSafe = ownerFolder(rawId); } catch (error) { return cb(error); }
    const uploadDir = path.join(baseUploadPath, idSafe);
    
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const originalName = file.originalname || 'documento';
    // Un suffisso casuale evita di sovrascrivere un allegato omonimo già presente.
    const extension = path.extname(originalName).toLowerCase();
    const baseName = path.basename(originalName, path.extname(originalName))
      .replace(/[^a-zA-Z0-9\-_ ]/g, '').trim().slice(0, 100) || 'documento';
    const safeName = `${baseName}_${crypto.randomBytes(8).toString('hex')}${extension}`;
    cb(null, safeName);
  }
});
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const DOCUMENT_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.odt']);
function allowedExtensions(req) {
  if (req.path === '/api/upload-fattura-xml' || req.path === '/api/anteprima-fatture-xml') return new Set(['.xml']);
  if (req.path === '/api/anteprima-fatture-csv') return new Set(['.csv']);
  if (req.path === '/api/magazzino' || req.path === '/api/upload-multiple') return IMAGE_EXTENSIONS;
  return DOCUMENT_EXTENSIONS;
}
function uploadFilter(req, file, cb) {
  if (!allowedExtensions(req).has(path.extname(file.originalname || '').toLowerCase())) {
    const error = new Error('Formato file non consentito per questa funzione.');
    error.code = 'UNSUPPORTED_FILE_TYPE';
    return cb(error);
  }
  cb(null, true);
}
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const upload = multer({
  storage,
  fileFilter: uploadFilter,
  limits: { fileSize: MAX_FILE_BYTES, files: 100, fields: 20, fieldSize: 64 * 1024, parts: 120 }
});

const { processFatturaXml } = require('./controllers/fatture_xml');
const { anteprimaFattureCsv, confermaFattureCsv } = require('./controllers/fatture_csv');

// Endpoint per importazione Fattura XML singola (vecchio)
app.post('/api/upload-fattura-xml', upload.single('file'), processFatturaXml);

// Endpoints per importazione massiva XML (nuovo)
const { anteprimaFattureXml, confermaFattureXml } = require('./controllers/fatture_xml_multiplo');
app.post('/api/anteprima-fatture-xml', upload.array('files', 100), anteprimaFattureXml);
app.post('/api/conferma-fatture-xml', confermaFattureXml);

// Endpoints per importazione massiva CSV
app.post('/api/anteprima-fatture-csv', upload.single('file'), anteprimaFattureCsv);
app.post('/api/conferma-fatture-csv', confermaFattureCsv);

// Endpoint per l'upload di singoli file
app.post('/api/upload', upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Nessun file inviato.' });
    }
    
    const rawId = req.body.idCliente || req.body.idDipendente || req.body.idAzienda || 'unknown';
    // I campi multipart possono arrivare dopo il file: finalizza nella cartella corretta.
    const filePath = finalizeUpload(baseUploadPath, req.file, rawId);
    
    console.log(`[API UPLOAD] Salvato file: ${filePath}`);
    res.json({ success: true, path: filePath });
  } catch (error) {
    console.error(`[API UPLOAD ERROR]:`, error);
    res.status(500).json({ success: false, error: 'Errore interno durante il caricamento del file.' });
  }
});

// Endpoint per l'upload di file multipli (es. per foto clienti)
app.post('/api/upload-multiple', upload.array('files', 20), (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, error: 'Nessun file inviato.' });
    }
    
    const rawId = req.body.idCliente || req.body.idDipendente || req.body.idAzienda || 'unknown';
    const filePaths = req.files.map(file => finalizeUpload(baseUploadPath, file, rawId));
    
    console.log(`[API UPLOAD-MULTIPLE] Salvati ${req.files.length} file`);
    res.json({ success: true, paths: filePaths });
  } catch (error) {
    console.error(`[API UPLOAD-MULTIPLE ERROR]:`, error);
    res.status(500).json({ success: false, error: 'Errore interno durante il caricamento dei file.' });
  }
});

const magazzinoCtrl = require('./controllers/magazzino');

// Endpoint Magazzino
app.get('/api/magazzino', magazzinoCtrl.getTuttoMagazzino);
app.get('/api/magazzino/cliente/:idCliente', magazzinoCtrl.getAttrezzatureCliente);
app.post('/api/magazzino', upload.array('foto', 5), magazzinoCtrl.creaAttrezzatura);
app.put('/api/magazzino/:id/assegna', magazzinoCtrl.assegnaAttrezzatura);
app.delete('/api/magazzino/:id', magazzinoCtrl.eliminaAttrezzatura);

// Route principale per aprire l'applicazione
app.get('/', (req, res) => {
  const filePath = path.resolve(__dirname, '../gestionale_m2i_react/dist/index.html');
  console.log(`[ROUTE /] Servendo file: ${filePath}`);
  if (fs.existsSync(filePath)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.sendFile(filePath, { dotfiles: 'allow' });
  } else {
    res.status(404).send(`File index.html non trovato nel percorso: ${filePath}`);
  }
});

// Le route React interne devono funzionare anche dopo un refresh o un link diretto.
app.get(/^\/admin(?:\/.*)?$/, (req, res) => {
  const filePath = path.join(reactDistPath, 'index.html');
  if (!fs.existsSync(filePath)) return res.status(404).send('Frontend non compilato.');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(filePath);
});

// Endpoint proxy centralizzato per le chiamate client-side google.script.run
app.post('/api/run', async (req, res) => {
  const { functionName, args } = req.body;
  console.log(`[API CALL] Chiamata a funzione: ${functionName}`);

  try {
    if (functionName === 'svuotaLogSistema' && req.authUser.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Permesso amministratore richiesto.' });
    }
    // Intercetta speciale per il caricamento dei moduli HTML (Single Page Application)
    if (functionName === "prendiHtmlContenutoInApp") {
      const moduleName = args ? args[0] : null;
      if (typeof moduleName !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(moduleName)) {
        return res.status(400).json({ success: false, error: "Nome modulo HTML non valido" });
      }
      const filePath = path.join(__dirname, `${moduleName}.html`);
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf8');
        return res.json({ success: true, data: content });
      } else {
        return res.json({ success: false, error: `Modulo HTML ${moduleName} non trovato.` });
      }
    }

    // Verifica se la funzione è definita nel nostro backend SQL
    if (Object.prototype.hasOwnProperty.call(api, functionName) && typeof api[functionName] === 'function') {
      const safeArgs = Array.isArray(args) ? args : [];
      const result = await api[functionName](...safeArgs);
      return res.json({ success: true, data: result });
    }

    // Risposta mockata di successo per le funzioni non vitali o puramente estetiche
    const mockFunctions = [
      "nascondiFogliFrazionati", "configuraFoglioIngressoEstetico", 
      "mostraTuttiIFogli"
    ];

    if (mockFunctions.includes(functionName)) {
      console.log(`[MOCK] Risposta automatica Mock per ${functionName}`);
      return res.json({ success: true, data: null });
    }

    console.warn(`[WARNING] Funzione backend '${functionName}' non ancora implementata.`);
    return res.json({ success: false, error: `Funzione '${functionName}' non ancora implementata nel server locale.` });

  } catch (error) {
    console.error(`[ERROR] Errore nell'esecuzione di ${functionName}:`, error.message);
    await autodiagnosi.recordError(error, errorContext(req, functionName || 'Chiamata API'));
    return res.json({ success: false, error: error.message });
  }
});

// ==========================================
// ENDPOINT GENERAZIONE PDF (Fase 6)
// ==========================================
const pdfGenerator = require('./pdf_generator');
const { buildReportContabilitaClientiPDF } = require('./report_contabilita_clienti_pdf');
const { buildReportContabilitaDipendentiPDF } = require('./report_contabilita_dipendenti_pdf');
const { buildReportProvvigioniOperatoriPDF } = require('./report_provvigioni_operatori_pdf');

app.get('/api/contabilita/tabella/:tipo/:sezione/:anno/:mese.:formato', async (req, res) => {
  try {
    const { tipo, sezione, anno, mese, formato } = req.params;
    workflowElaborati.period(tipo, mese, anno);
    if (!['pdf', 'xlsx'].includes(formato)) return res.status(400).json({ error: 'Formato non valido.' });
    if (!/^\d+$/.test(sezione)) return res.status(400).json({ error: 'Sezione non valida.' });
    const rows = await workflowElaborati.accountingRows(tipo, mese, anno);
    let buste = [];
    if (tipo === 'dipendente' && Number(sezione) === 2) {
      buste = await knex('buste_paga').join('dipendenti', 'buste_paga.dipendente_id', '=', 'dipendenti.id')
        .select('buste_paga.*', 'dipendenti.nome', 'dipendenti.cognome', 'dipendenti.iban')
        .where('buste_paga.mese', mese).where('buste_paga.anno', anno);
      const notes = await knex('note_elaborati').select('soggetto_id', 'testo')
        .where({ tipo: 'ufficio_paghe', mese: Number(mese), anno: Number(anno) });
      const paid = buste.length ? await knex('pagamenti_ufficio_paghe').select('busta_id', 'pagato_at').whereIn('busta_id', buste.map(item => item.id)) : [];
      const noteById = new Map(notes.map(item => [String(item.soggetto_id), item.testo]));
      const paidById = new Map(paid.map(item => [String(item.busta_id), item.pagato_at]));
      buste = buste.map(item => ({ ...item, nota_ufficio_paghe: noteById.get(String(item.dipendente_id)) || '', pagato_ufficio_at: paidById.get(String(item.id)) || null }));
    }
    const extraGroups = tipo === 'cliente' ? await serviziExtra.groups(mese, anno) : [];
    const table = tableExport.tableData(tipo, sezione, rows, buste, mese, anno, extraGroups);
    const buffer = formato === 'pdf' ? await tableExport.toPdf(table) : await tableExport.toXlsx(table);
    const name = `${tipo}_${sezione}_${anno}_${String(mese).padStart(2, '0')}.${formato}`;
    res.setHeader('Content-Type', formato === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `${formato === 'pdf' ? 'inline' : 'attachment'}; filename="${name}"`);
    res.send(buffer);
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.get('/api/contabilita/pdf/report-clienti/:anno/:mese', async (req, res) => {
  try {
    const { anno, mese } = req.params;
    workflowElaborati.period('cliente', mese, anno);
    const [rows, missing] = await Promise.all([
      workflowElaborati.accountingRows('cliente', mese, anno),
      workflowElaborati.missingCount('cliente', mese, anno)
    ]);
    const doc = buildReportContabilitaClientiPDF(rows, mese, anno, missing.mancanti);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Report_Fatture_Clienti_${mese}_${anno}.pdf"`);
    res.send(await doc.getBuffer());
  } catch (error) { res.status(400).send(error.message); }
});

app.get('/api/contabilita/pdf/report-dipendenti/:anno/:mese', async (req, res) => {
  try {
    const { anno, mese } = req.params;
    workflowElaborati.period('dipendente', mese, anno);
    const [rows, missing] = await Promise.all([
      workflowElaborati.accountingRows('dipendente', mese, anno),
      workflowElaborati.missingCount('dipendente', mese, anno)
    ]);
    const doc = buildReportContabilitaDipendentiPDF(rows, mese, anno, missing.mancanti);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Report_Stipendi_Dipendenti_${mese}_${anno}.pdf"`);
    res.send(await doc.getBuffer());
  } catch (error) { res.status(400).send(error.message); }
});

async function stampaProvvigioni(req, res) {
  try {
    const { anno, mese } = req.params;
    workflowElaborati.period('cliente', mese, anno);
    let selezione;
    if (req.method === 'POST') {
      const nomi = req.body?.operatori;
      if (!Array.isArray(nomi) || !nomi.length || !nomi.every(nome => typeof nome === 'string' && nome.trim())) {
        return res.status(400).send('Seleziona almeno un dipendente da stampare.');
      }
      selezione = new Set(nomi.map(nome => nome.trim().toLocaleLowerCase('it-IT')));
    }
    let operatori = await api.ottieniElaboratoProvvigioni(mese, anno);
    if (selezione) {
      operatori = operatori.filter(voce => selezione.has(voce.operatore.toLocaleLowerCase('it-IT')));
      if (operatori.length !== selezione.size) {
        return res.status(409).send('L’elenco dei dipendenti del mese è cambiato. Aggiorna la pagina e ripeti la selezione.');
      }
    }
    const doc = buildReportProvvigioniOperatoriPDF(operatori, mese, anno);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Riepilogo_Provvigioni_${mese}_${anno}.pdf"`);
    res.send(await doc.getBuffer());
  } catch (error) { res.status(400).send(error.message); }
}
app.route('/api/contabilita/pdf/provvigioni/:anno/:mese').get(stampaProvvigioni).post(stampaProvvigioni);

app.get(['/api/contabilita/pdf/:tipo/:anno/:mese', '/api/contabilita/pdf/:tipo/:anno/:mese/:id'], async (req, res) => {
  try {
    const { tipo, anno, mese, id } = req.params;
    workflowElaborati.period(tipo, mese, anno);
    const rows = await workflowElaborati.lockedRows(tipo, mese, anno);
    const one = id ? rows.find(r => String(tipo === 'cliente' ? r.idCliente : r.idDipendente) === id) : null;
    if (id && !one) return res.status(404).send('Riga non disponibile.');
    const aziendaM2i = await knex('m2i_azienda_dati').where('id', 1).first();
    let doc;
    if (!id) doc = tipo === 'cliente'
      ? pdfGenerator.buildStampaElaboratoClientiPDF(rows, mese, anno)
      : pdfGenerator.buildStampaElaboratoDipendentiPDF(rows, mese, anno);
    else if (tipo === 'cliente') doc = pdfGenerator.buildElaboratoClientePDF({
      mese, anno, ragione_sociale: one.ragioneSociale, ore_lavorate: one.oreLavorate,
      imponibile: one.imponibile, notaFissa: one.notaFissa, notaMensile: one.notaMensile
    }, aziendaM2i);
    else doc = pdfGenerator.buildElaboratoDipendentePDF({
      mese, anno, cognome_nome: one.cognomeNome, paga_lavorato: one.pagaLavorato,
      paga_ferie_permessi_malattia: one.pagaFPM, maggiorazioni: one.maggiorazioni,
      detrazioni: one.detrazioni, stipendio_netto: one.stipendioNetto,
      notaFissa: one.notaFissa, notaMensile: one.notaMensile
    }, aziendaM2i);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Elaborato_${tipo}_${mese}_${anno}.pdf"`);
    res.send(await doc.getBuffer());
  } catch (error) { res.status(400).send(error.message); }
});

app.get('/api/pdf/fattura/:id', async (req, res) => {
  try {
    const fattura = await knex('fatture').where({ id: req.params.id }).first();
    if (!fattura) return res.status(404).send('Fattura non trovata');
    
    const cliente = await knex('clienti').where({ id: fattura.cliente_id }).first();
    fattura.cliente = cliente ? cliente.ragione_sociale : 'Cliente Sconosciuto';
    
    const aziendaM2i = await knex('m2i_azienda_dati').where('id', 1).first();
    const doc = pdfGenerator.buildFatturaPDF(fattura, aziendaM2i);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Fattura_${fattura.numero}.pdf"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/pdf/provvigioni', async (req, res) => {
  try {
    const { mese, anno, cliente_id } = req.query;
    const data = await knex('dettaglio_mesi_chiusi_provvigioni')
      .where({ mese, anno, cliente_id }).first();
    
    if (!data) return res.status(404).send('Dati non trovati');
    
    const aziendaM2i = await knex('m2i_azienda_dati').where('id', 1).first();
    const doc = pdfGenerator.buildProvvigioniPDF(data, aziendaM2i);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Provvigioni_${mese}_${anno}.pdf"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/pdf/elaborato-dipendente', async (req, res) => {
  try {
    const { mese, anno, dipendente_id } = req.query;
    const data = await knex('dettaglio_mesi_chiusi_dipendenti')
      .where({ mese, anno, dipendente_id }).first();
    
    if (!data) return res.status(404).send('Dati non trovati');
    
    const aziendaM2i = await knex('m2i_azienda_dati').where('id', 1).first();
    const doc = pdfGenerator.buildElaboratoDipendentePDF({
      ...data, notaFissa: data.nota_fissa_storica || '', notaMensile: data.nota_mensile_storica || ''
    }, aziendaM2i);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="BustaPaga_${data.cognome_nome.replace(/\s+/g, '_')}_${mese}_${anno}.pdf"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/pdf/elaborato-cliente', async (req, res) => {
  try {
    const { mese, anno, cliente_id } = req.query;
    const data = await knex('dettaglio_mesi_chiusi_clienti')
      .where({ mese, anno, cliente_id }).first();
    
    if (!data) return res.status(404).send('Dati non trovati');
    
    const aziendaM2i = await knex('m2i_azienda_dati').where('id', 1).first();
    const doc = pdfGenerator.buildElaboratoClientePDF({
      ...data, notaFissa: data.nota_fissa_storica || '', notaMensile: data.nota_mensile_storica || ''
    }, aziendaM2i);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Fattura_Cortesia_${data.ragione_sociale.replace(/\s+/g, '_')}_${mese}_${anno}.pdf"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/pdf/stampa-elaborato-clienti', async (req, res) => {
  try {
    const { mese, anno } = req.query;
    const elaborato = await api.ottieniElaboratoClienti(mese, anno);
    const dati = elaborato.chiuso ? await workflowElaborati.lockedRows('cliente', mese, anno) : elaborato.dati;
    const extras = await serviziExtra.list(mese, anno);
    const { calcolaImportiFatturaCliente } = require('./valori_contabilita_clienti');
    const extrasByClient = new Map();
    for (const extra of extras) {
      const key = String(extra.clienteId);
      if (!extrasByClient.has(key)) extrasByClient.set(key, []);
      extrasByClient.get(key).push(extra);
    }
    const toExtraRow = (extra, showClient) => {
      const tax = calcolaImportiFatturaCliente(extra.imponibile, extra.tipoTassazione, extra.percentualeTassazione);
      return { idCliente: extra.clienteId, ragioneSociale: showClient ? extra.clienteNome : '',
        isExtra: true, nomeExtra: extra.nome, oreLavorate: extra.lavori.reduce((sum, work) => sum +
          work.giornate.reduce((part, day) => part + Number(day.ore), 0), 0),
        tariffaOraria: 0, baseImponibile: extra.imponibile, maggiorazioni: 0, sconti: 0,
        imponibile: extra.imponibile, tipoTassazione: extra.tipoTassazione,
        importoTotale: tax.importoTotale, notaMensile: `${extra.nome} · ${extra.gruppoTipo === 'mensile' ? 'con mensile' : extra.gruppoNome}` };
    };
    const datiConExtra = dati.flatMap(row => [row, ...(extrasByClient.get(String(row.idCliente)) || [])
      .map(extra => toExtraRow(extra, false))]);
    const knownClients = new Set(dati.map(row => String(row.idCliente)));
    for (const [clientId, clientExtras] of extrasByClient) {
      if (knownClients.has(clientId)) continue;
      clientExtras.forEach((extra, index) => datiConExtra.push(toExtraRow(extra, index === 0)));
    }
    const reportGrafico = req.query.grafico === '1';
    const contabilita = reportGrafico ? await workflowElaborati.accountingRows('cliente', mese, anno) : [];
    const fatturatoPerCliente = new Map(contabilita.map(row => [String(row.idCliente), row.importoRealmenteFatturato]));
    const righePDF = reportGrafico
      ? datiConExtra.map(row => ({ ...row, importoRealmenteFatturato: row.isExtra ? 0 : fatturatoPerCliente.get(String(row.idCliente)) || 0 }))
      : datiConExtra;
    const doc = reportGrafico
      ? pdfGenerator.buildReportGraficoClientiPDF(righePDF, mese, anno)
      : pdfGenerator.buildStampaElaboratoClientiPDF(datiConExtra, mese, anno);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${reportGrafico ? 'Report_Grafico_Clienti' : 'Stampa_Elaborato_Clienti'}_${mese}_${anno}.pdf"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/pdf/stampa-elaborato-dipendenti', async (req, res) => {
  try {
    const { mese, anno, dipendente_id } = req.query;
    const reportGrafico = req.query.grafico === '1';
    const elaborato = await api.ottieniElaboratoMensile(mese, anno);
    const dati = dipendente_id
      ? elaborato.dati
      : elaborato.chiuso ? await workflowElaborati.lockedRows('dipendente', mese, anno) : elaborato.dati;
    const righeDaStampare = dipendente_id
      ? dati.filter(row => String(row.idDipendente) === String(dipendente_id))
      : dati;
    if (dipendente_id && !righeDaStampare.length) return res.status(404).send('Dipendente non trovato nell’elaborato.');

    // Nei mesi chiusi il dettaglio F.P.M. non è nello storico dell'elaborato:
    // recupera le causali dal registro ore anche per la stampa retrospettiva.
    const senzaDettaglio = righeDaStampare.filter(row => !row.dettaglioFPM).map(row => row.idDipendente);
    const oreFPM = senzaDettaglio.length ? await knex('registro_ore')
      .select('dipendente_id', 'causale_assenza')
      .sum('ore_totali as ore')
      .where({ mese, anno })
      .whereIn('dipendente_id', senzaDettaglio)
      .groupBy('dipendente_id', 'causale_assenza') : [];
    const dettagliPerDipendente = new Map();
    for (const record of oreFPM) {
      const causale = (record.causale_assenza || 'Ordinario').trim();
      if (['ordinario', 'straordinario', 'extra'].includes(causale.toLowerCase())) continue;
      if (!dettagliPerDipendente.has(record.dipendente_id)) dettagliPerDipendente.set(record.dipendente_id, {});
      dettagliPerDipendente.get(record.dipendente_id)[causale] = Number(record.ore) || 0;
    }
    const righePDF = righeDaStampare.map(row => ({
      ...row,
      dettaglioFPM: row.dettaglioFPM || dettagliPerDipendente.get(row.idDipendente) || {}
    }));
    if (reportGrafico) {
      const buste = await knex('buste_paga')
        .select('dipendente_id', 'importo_netto')
        .where({ mese: String(mese), anno: String(anno) });
      const nettiBusta = new Map(buste.map(busta => [String(busta.dipendente_id), busta.importo_netto]));
      righePDF.forEach(row => { row.nettoBusta = nettiBusta.has(String(row.idDipendente)) ? nettiBusta.get(String(row.idDipendente)) : null; });
    }
    const doc = reportGrafico
      ? pdfGenerator.buildReportGraficoDipendentiPDF(righePDF, mese, anno)
      : pdfGenerator.buildStampaElaboratoDipendentiPDF(righePDF, mese, anno);
    res.setHeader('Content-Type', 'application/pdf');
    const filename = reportGrafico ? `Report_Grafico_Dipendenti_${mese}_${anno}.pdf` : `Stampa_Elaborato_Dipendenti_${mese}_${anno}.pdf`;
    res.setHeader('Content-Disposition', `${dipendente_id ? 'inline' : 'attachment'}; filename="${filename}"`);
    const buffer = await doc.getBuffer(); res.send(buffer);
  } catch (e) {
    res.status(500).send(e.message);
  }
});

app.get('/api/excel/scarica-presenze', async (req, res) => {
  try {
    const { mese, anno, dipendente_id, precompila } = req.query;
    
    // Fetch dipendente info
    const dip = await knex('dipendenti').where({ id: dipendente_id }).first();
    if (!dip) return res.status(404).send('Dipendente non trovato');

    const clientiRows = await knex('clienti').select('ragione_sociale').where({ attivo: 'SI', cestinato: 0 }).orderBy('ragione_sociale', 'asc');
    const clientiValidi = clientiRows.map(c => c.ragione_sociale.toUpperCase());

    let colonne = [];
    
    if (precompila === 'true') {
      const progData = await api.precompilaDaProgrammaFisso(dipendente_id, mese, anno);
      colonne = progData.map(p => ({
        clienteId: p.idCliente,
        clienteNome: p.cliente,
        ore: p.giorni
      }));
      const extraCols = Math.max(5 - colonne.length, 0);
      for (let i = 0; i < extraCols; i++) {
        colonne.push({ clienteId: null, clienteNome: "", ore: Array(31).fill(0) });
      }
    } else {
      // 5 colonne vuote
      for (let i = 0; i < 5; i++) {
        colonne.push({ clienteId: null, clienteNome: "", ore: Array(31).fill(0) });
      }
    }

    const data = {
      dipendente: `${dip.nome} ${dip.cognome}`,
      mese: parseInt(mese, 10),
      anno: parseInt(anno, 10),
      clientiValidi,
      colonne
    };
    
    const workbook = await excelGenerator.buildFoglioPresenzeExcel(data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="FoglioPresenze_${data.dipendente.replace(/\s+/g, '_')}_${mese}_${anno}.xlsx"`);
    
    await workbook.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error(e);
    res.status(500).send(e.message);
  }
});

const uploadMem = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (!new Set(['.xlsx', '.xls']).has(path.extname(file.originalname || '').toLowerCase())) {
      const error = new Error('Caricare un file Excel.');
      error.code = 'UNSUPPORTED_FILE_TYPE';
      return cb(error);
    }
    cb(null, true);
  },
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 10, parts: 11 }
});

const payrollStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      if (!req.payrollTempDir) req.payrollTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2i-payroll-'));
      cb(null, req.payrollTempDir);
    } catch (error) { cb(error); }
  },
  filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.pdf`)
});
const uploadPayroll = multer({
  storage: payrollStorage,
  fileFilter: (req, file, cb) => {
    if (path.extname(file.originalname || '').toLowerCase() !== '.pdf') {
      const error = new Error('Per le buste paga sono ammessi solo file PDF.');
      error.code = 'UNSUPPORTED_FILE_TYPE';
      return cb(error);
    }
    cb(null, true);
  },
  limits: { fileSize: MAX_FILE_BYTES, files: 100, fields: 10, parts: 110 }
});
async function cleanupPayrollUpload(req) {
  const dir = req.payrollTempDir && path.resolve(req.payrollTempDir);
  const tempRoot = path.resolve(os.tmpdir());
  if (dir && dir.startsWith(`${tempRoot}${path.sep}`) && path.basename(dir).startsWith('m2i-payroll-')) {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

const bustePagaUploadCtrl = require('./controllers/buste_paga_upload');
app.post('/api/buste-paga/upload', uploadPayroll.array('files', 100), async (req, res, next) => {
  try { await bustePagaUploadCtrl.anteprimaBustePaga(req, res); }
  catch (error) { next(error); }
  finally { await cleanupPayrollUpload(req); }
});
app.post('/api/buste-paga/conferma', bustePagaUploadCtrl.confermaBustePaga);
app.get('/api/buste-paga/mese', bustePagaUploadCtrl.getBusteMese);
app.get('/api/buste-paga/dipendente/:dipendenteId', bustePagaUploadCtrl.getBusteDipendente);
app.delete('/api/buste-paga/mese/:anno/:mese', bustePagaUploadCtrl.eliminaBusteMese);
app.delete('/api/buste-paga/:id', bustePagaUploadCtrl.eliminaBustaPaga);



app.post('/api/excel/carica-presenze', uploadMem.single('file'), async (req, res) => {
  try {
    const { dipendente_id, mese, anno } = req.body;
    if (!req.file) return res.status(400).send('Nessun file caricato');
    const meseNum = Number(mese);
    const annoNum = Number(anno);
    if (!dipendente_id || !Number.isInteger(meseNum) || meseNum < 1 || meseNum > 12 || !Number.isInteger(annoNum) || annoNum < 2000) {
      return res.status(400).send('Dipendente o periodo non valido');
    }

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(req.file.buffer);

    const presenzeSheet = workbook.worksheets.find(ws => ws.name.startsWith('Presenze'));
    if (!presenzeSheet) {
      return res.status(400).send('Foglio "Presenze" non trovato nel file.');
    }

    const headerRow = presenzeSheet.getRow(1);
    const colMap = {};
    for (let colIndex = 2; colIndex <= presenzeSheet.columnCount; colIndex++) {
      const cellValue = headerRow.getCell(colIndex).value;
      if (cellValue) {
        let val = typeof cellValue === 'string' ? cellValue.trim() : cellValue.toString().trim();
        colMap[colIndex] = val.toUpperCase();
      }
    }

    if (Object.keys(colMap).length === 0) {
      return res.status(400).send('Nessun cliente o causale specificato nelle intestazioni delle colonne.');
    }

    const righeMap = {};
    const numGiorniMese = new Date(annoNum, meseNum, 0).getDate();

    for (const [colIndex, nomeCol] of Object.entries(colMap)) {
      const clienteRow = await knex('clienti').whereRaw('UPPER(ragione_sociale) = ?', [nomeCol]).first();
      let idCliente = null;
      let causale = "Ordinario";
      
      if (clienteRow) {
        idCliente = clienteRow.id;
      } else {
        causale = nomeCol;
      }

      const key = `${idCliente || 'null'}_${causale}`;
      if (!righeMap[key]) {
        righeMap[key] = {
          idCliente: idCliente,
          cliente: nomeCol,
          causale: causale,
          note: "Da Excel",
          giorni: Array(31).fill(0)
        };
      }
      
      colMap[colIndex] = key;
    }

    for (let giorno = 1; giorno <= numGiorniMese; giorno++) {
      const rowIndex = giorno + 1;
      const row = presenzeSheet.getRow(rowIndex);
      
      for (const [colIndex, key] of Object.entries(colMap)) {
        const cell = row.getCell(Number(colIndex));
        let rawValue = cell.value;
        if (cell.value && typeof cell.value === 'object' && cell.value.result !== undefined) {
            rawValue = cell.value.result;
        }
        const val = rawValue === null || rawValue === undefined || rawValue === '' ? 0 : Number(rawValue);
        if (!Number.isFinite(val) || val < 0) {
          return res.status(400).send(`Ore non valide al giorno ${giorno}`);
        }
        
        if (val > 0) {
          righeMap[key].giorni[giorno - 1] += val;
        }
      }
    }

    const righeDaSalvare = Object.values(righeMap).filter(r => r.giorni.some(h => h > 0));

    if (righeDaSalvare.length === 0) {
      if (Object.keys(colMap).length === 0) {
        return res.status(400).send('Il file non contiene intestazioni di colonna. Apri il file Excel e seleziona il cliente nel menu a tendina della riga 1, poi inserisci le ore e ricarica il file.');
      }
      return res.status(400).send('Il file non contiene ore inserite. Inserisci le ore nei giorni del mese e ricarica il file.');
    }

    // Riusa la validazione e la transazione del salvataggio manuale.
    await api.salvaPresenzeMensili({
      idDipendente: dipendente_id,
      mese: meseNum,
      anno: annoNum,
      metodoInserimento: 'Calendarizzata',
      revisione: req.body.revisione,
      importazioneExcel: true,
      // Keep zero-filled columns until the lock comparison: zeroing a protected
      // client's column is an attempted edit, not an omitted client.
      righe: Object.values(righeMap)
    });

    res.json({ success: true, message: 'Dati caricati con successo' });
  } catch (e) {
    console.error(e);
    res.status(/ore|periodo|dipendente|giorn/i.test(e.message) ? 400 : 500).send(e.message);
  }
});



const emailCtrl = require('./controllers/emailController');

// --- EMAIL ROUTES ---
app.get('/api/configurazione-email', auth.requireAdmin, emailCtrl.getConfigurazione);
app.post('/api/configurazione-email', auth.requireAdmin, emailCtrl.salvaConfigurazione);
app.get('/api/emails', emailCtrl.getEmails);
app.post('/api/emails/sync', emailCtrl.syncEmails);
app.post('/api/emails/send', emailCtrl.sendEmail);
app.put('/api/emails/:id/letto', emailCtrl.toggleLetto);
app.put('/api/emails/:id/preferito', emailCtrl.togglePreferito);
app.put('/api/emails/:id/cartella', emailCtrl.setCartella);
app.put('/api/emails/:id/snooze', emailCtrl.snooze);
app.delete('/api/emails/:id', emailCtrl.deleteEmail);
app.post('/api/buste-paga/invia-email', emailCtrl.sendBustaPagaEmail);
// --- PREVENTIVI ROUTES ---
const preventiviCtrl = require('./controllers/preventiviController');
const { createService: createQuoteEmail, pdfName } = require('./controllers/preventiviEmail');
const quoteMail = createQuoteEmail(knex, process.env.DATA_DIR || __dirname);
const quoteAction = fn => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await fn(req)); }
  catch (err) {
    res.status(err.publicMessage ? 400 : 500).json({ error: err.publicMessage || 'Operazione non riuscita. Controlla lo storico della posta prima di riprovare.' });
  }
};
app.get('/api/preventivi-email', quoteAction(async req => ({ ...await quoteMail.settings(), admin: req.authUser.role === 'admin' })));
app.put('/api/preventivi-email', auth.requireAdmin, quoteAction(req => quoteMail.save(req.body)));
app.post('/api/preventivi/:id/whatsapp', quoteAction(req => quoteMail.sendWhatsapp(req.params.id, req.body)));
app.post('/api/preventivi/:id/email', quoteAction(req => quoteMail.send(req.params.id, req.body)));
const preventiviProforme = require('./preventivi_proforme');
app.get('/api/preventivi', preventiviCtrl.getAllPreventivi);
app.get('/api/preventivi-proforme', async (req, res) => {
  try { res.json(await preventiviProforme.list()); }
  catch { res.status(500).json({ error: 'Impossibile caricare le proforme.' }); }
});
app.post('/api/preventivi-proforme', async (req, res) => {
  try { res.status(201).json(await preventiviProforme.create(req.body)); }
  catch (error) { res.status(400).json({ error: error.code?.startsWith('SQLITE_CONSTRAINT') ? 'Esiste già una proforma con questo nome.' : error.message }); }
});
app.put('/api/preventivi-proforme/:id', async (req, res) => {
  try {
    const result = await preventiviProforme.update(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Proforma non trovata.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.code?.startsWith('SQLITE_CONSTRAINT') ? 'Esiste già una proforma con questo nome.' : error.message }); }
});
app.delete('/api/preventivi-proforme/:id', async (req, res) => {
  try {
    if (!await preventiviProforme.remove(req.params.id)) return res.status(404).json({ error: 'Proforma non trovata.' });
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Impossibile eliminare la proforma.' }); }
});
app.get('/api/clienti/:id/preventivi', preventiviCtrl.getPreventiviByCliente);
app.post('/api/preventivi/generate', preventiviCtrl.generatePreventivo);
app.put('/api/preventivi/:id', preventiviCtrl.generatePreventivo);
app.delete('/api/preventivi/:id', preventiviCtrl.eliminaPreventivo);
app.put('/api/preventivi/:id/appuntamento', (req, res, next) => Promise.resolve(preventiviCtrl.collegaAppuntamento(req, res)).catch(next));
const uploadPreventivoPdf = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => cb(null, path.extname(file.originalname || '').toLowerCase() === '.pdf'),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 }
});
app.post('/api/preventivi/upload', uploadPreventivoPdf.single('file'), (req, res, next) => Promise.resolve(preventiviCtrl.uploadPreventivoPronto(req, res)).catch(next));
app.post('/api/appuntamenti-preventivi/:id/preventivi', uploadPreventivoPdf.single('file'), (req, res, next) => Promise.resolve(preventiviCtrl.uploadDaAppuntamento(req, res)).catch(next));
const agendaAction = fn => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await fn(req);
    if (!result) return res.status(404).json({ error: 'Elemento non trovato.' });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.code ? 'Impossibile aggiornare l’agenda.' : error.message });
  }
};
app.get('/api/agenda-appuntamenti', agendaAction(async req => {
  if (!validMonday(req.query.week)) throw new Error('Settimana non valida.');
  const [items, teams, people] = await Promise.all([
    appuntamentiPreventivi.list(req.query.week),
    knex('dipendenti').where({ is_caposquadra: 1, cestinato: 0 }).whereNot('stato', 'Cessato')
      .select('id', 'nome', 'cognome').orderBy('cognome').orderBy('nome'),
    agendeCommerciali.list(knex)
  ]);
  return {
    items,
    people: [
      ...teams.map(p => ({ key: 'caposquadra:' + p.id, label: 'Caposquadra · ' + agendeCommerciali.fullName(p) })),
      ...people.map(p => ({ key: 'commerciale:' + p.id, label: 'Commerciale · ' + agendeCommerciali.fullName(p), token: p.token }))
    ]
  };
}));
app.get('/api/commerciali-agenda', agendaAction(() => agendeCommerciali.list(knex)));
app.post('/api/commerciali-agenda', agendaAction(req => agendeCommerciali.save(knex, null, req.body)));
app.put('/api/commerciali-agenda/:id', agendaAction(req => agendeCommerciali.save(knex, req.params.id, req.body)));
app.post('/api/commerciali-agenda/:id/link', agendaAction(req =>
  knex('commerciali_agenda').where({ id: req.params.id }).update({ token: agendeCommerciali.token() })));
app.post('/api/appuntamenti-preventivi/:id/assegna', agendaAction(req => appuntamentiPreventivi.assign(req.params.id, req.body)));
app.get('/api/appuntamenti-preventivi', async (req, res) => {
  try { res.json(await appuntamentiPreventivi.list()); }
  catch (error) { res.status(500).json({ error: 'Impossibile caricare gli appuntamenti.' }); }
});
app.post('/api/appuntamenti-preventivi/:id/note', async (req, res) => {
  try {
    const note = await appuntamentiPreventivi.addInternalNote(req.params.id, req.body, req.authUser.email);
    if (!note) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.status(201).json(note);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.put('/api/appuntamenti-preventivi/:id/note/:noteId', async (req, res) => {
  try {
    const note = await appuntamentiPreventivi.updatePostNote(req.params.id, req.params.noteId, req.body, req.authUser.email);
    if (!note) return res.status(404).json({ error: 'Nota non trovata.' });
    res.json(note);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.delete('/api/appuntamenti-preventivi/:id/note-scheda', async (req, res) => {
  try {
    if (!await appuntamentiPreventivi.removeAppointmentNote(req.params.id)) return res.status(404).json({ error: 'Nota della scheda non trovata.' });
    res.status(204).end();
  } catch (error) { res.status(500).json({ error: 'Impossibile eliminare la nota della scheda.' }); }
});
app.delete('/api/appuntamenti-preventivi/:id/note/:noteId', async (req, res) => {
  try {
    if (!await appuntamentiPreventivi.removePostNote(req.params.id, req.params.noteId)) return res.status(404).json({ error: 'Nota non trovata.' });
    res.status(204).end();
  } catch (error) { res.status(500).json({ error: 'Impossibile eliminare la nota.' }); }
});
app.get('/api/riferimenti-aziendali', async (req, res) => {
  try { res.json(await riferimentiAziendali.get()); }
  catch { res.status(500).json({ error: 'Impossibile caricare i riferimenti aziendali.' }); }
});
app.put('/api/riferimenti-aziendali', async (req, res) => {
  try { res.json(await riferimentiAziendali.update(req.body)); }
  catch (error) { res.status(400).json({ error: error.message }); }
});
app.get('/api/appuntamenti-preventivi/:id/stampa', async (req, res) => {
  try {
    const appointment = (await appuntamentiPreventivi.list()).find(item => item.id === Number(req.params.id));
    if (!appointment) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    const buffer = await buildSchedaAppuntamentoPDF(appointment, await riferimentiAziendali.get());
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="scheda-appuntamento-${appointment.id}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (error) {
    console.error('[SCHEDA APPUNTAMENTO PDF]', error);
    res.status(500).json({ error: 'Impossibile generare la scheda appuntamento.' });
  }
});
app.post('/api/appuntamenti-preventivi', async (req, res) => {
  try { res.status(201).json(await appuntamentiPreventivi.create(req.body)); }
  catch (error) { res.status(400).json({ error: error.message }); }
});
app.put('/api/appuntamenti-preventivi/:id', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.update(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.patch('/api/appuntamenti-preventivi/:id/stato', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.updateStatus(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.patch('/api/appuntamenti-preventivi/:id/tag-commerciale', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.updateCommercialTag(req.params.id, req.body?.tagCommerciale);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.patch('/api/appuntamenti-preventivi/:id/marketing', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.promoteToMarketing(req.params.id);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(500).json({ error: 'Impossibile aggiornare l’appuntamento.' }); }
});
app.post('/api/appuntamenti-preventivi/:id/accetta', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.acceptMarketing(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/appuntamenti-preventivi/:id/rifissa', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.reschedule(req.params.id, req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/appuntamenti-preventivi/:id/esita', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.conclude(req.params.id, 'esita', req.body);
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/appuntamenti-preventivi/:id/annulla', async (req, res) => {
  try {
    const result = await appuntamentiPreventivi.conclude(req.params.id, 'annulla');
    if (!result) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.delete('/api/appuntamenti-preventivi/:id', async (req, res) => {
  try {
    if (!await appuntamentiPreventivi.remove(req.params.id)) return res.status(404).json({ error: 'Appuntamento non trovato.' });
    res.status(204).end();
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
    const filePath = path.resolve(__dirname, '../gestionale_m2i_react/dist/index.html');
    if (fs.existsSync(filePath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.sendFile(filePath);
    } else {
      res.status(404).send(`File index.html non trovato: ${filePath}`);
    }
  } else {
    next();
  }
});

let initializationStep = 'migrazione agenda';
Promise.resolve().then(async () => {
  await agendaMigration;
  initializationStep = 'tipo cliente';
  await ensureTipoCliente(knex);
  initializationStep = 'autenticazione';
  await auth.initialize();
  initializationStep = 'agenda pubblica';
  await publicAgenda.initialize();
  initializationStep = 'appuntamenti e notifiche';
  await appuntamentiPreventivi.ensureTable();
  await marketingNotifications.ensureTables();
  await publicAppointmentNotifications.ensureTable();
  await riferimentiAziendali.ensureTable();
  await publicAppuntamenti.initialize();
  await preventiviCtrl.ensurePreventiviIds();
  await preventiviProforme.ensureTable();
  initializationStep = 'allegati ed elaborati';
  await ensureAttachmentColumns(knex);
  await ensureCampiAzienda();
  await ensureElaboratiNoteStoriche(knex);
  await fatturazioneAnagrafiche.ensureColumns(knex);
  if (!await knex.schema.hasColumn('clienti', 'contratto_appalto_dati')) {
    await knex.schema.alterTable('clienti', table => table.text('contratto_appalto_dati'));
  }
  if (!await knex.schema.hasColumn('clienti', 'visura_dati')) {
    await knex.schema.alterTable('clienti', table => table.text('visura_dati'));
  }
  await descrizioniFatture.initialize(knex);
  await workflowElaborati.initialize();
  initializationStep = 'servizi extra e costi dipendenti';
  await serviziExtra.initialize();
  await employeeCostReport.initialize();
  initializationStep = 'incassi e insoluti';
  await incassiInsoluti.initialize();
  await historicalInvoices.initialize();
  initializationStep = 'UNILAV';
  await unilav.initialize();
  initializationStep = 'cessazioni dipendenti';
  await inizializzaCessazioniDipendenti(knex);
  initializationStep = 'indici';
  await ensureIndexes(knex);
  await appuntamentiPreventivi.ensurePublicRevision();
  app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
    console.log(`Gestionale M2I attivo sulla porta ${PORT}`);
  });
  const runMaintenance = () => maintenance.tick().catch(error => console.error('[MANUTENZIONE]', error.message));
  runMaintenance();
  setInterval(runMaintenance, 60000).unref();
}).catch(error => {
  console.error(`Avvio bloccato durante ${initializationStep}: inizializzazione database non riuscita.`, error.stack || error.message);
  process.exitCode = 1;
});


// ==========================================
// ENDPOINTS REPORT IA (GEMINI)
// ==========================================
const aiController = require('./controllers/ai');
app.get('/api/ai/settings', auth.requireAdmin, async (req, res) => {
  try { res.json(await aiController.getSettings()); } catch(e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/ai/settings', auth.requireAdmin, async (req, res) => {
  try { res.json(await aiController.saveSettings(req.body)); } catch(e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/ai/ask', async (req, res) => {
  try { res.json(await aiController.askChat(req.body)); } catch(e) { res.status(500).json({ error: e.message }); }
});

app.use(async (error, req, res, next) => {
  if (req.payrollTempDir) await cleanupPayrollUpload(req);
  await autodiagnosi.recordError(error, errorContext(req, `${req.method} ${req.path}`));
  if (error instanceof multer.MulterError) {
    return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, error: error.message });
  }
  if (error.code === 'UNSUPPORTED_FILE_TYPE') {
    return res.status(415).json({ success: false, error: error.message });
  }
  console.error('[ERRORE NON GESTITO]', error);
  return res.status(500).json({ success: false, error: 'Errore interno del gestionale. Il dettaglio è stato registrato in Autodiagnosi.' });
});


