const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createService } = require('../controllers/preventiviEmail');

test('preventivi: più proforme, credenziali protette, account e PDF selezionati, nessun doppio invio', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'm2i-quote-mail-'));
  const db = require('knex')({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  t.after(async () => { await db.destroy(); await fs.rm(dir, { recursive: true, force: true }); });
  await db.raw('CREATE TABLE configurazione_email(chiave TEXT PRIMARY KEY, valore TEXT)');
  await db.raw('CREATE TABLE preventivi(id TEXT, numero_preventivo TEXT, ragione_sociale_prospect TEXT, allegato_preventivo TEXT)');
  await db.raw('CREATE TABLE emails(id TEXT PRIMARY KEY, mittente, destinatario, oggetto, corpo, id_cliente, allegati, data_invio, tipo, stato, cartella, letto)');
  await db.raw('CREATE TABLE moduli_standard(id INTEGER PRIMARY KEY, nome TEXT, url TEXT)');
  await db('moduli_standard').insert({ id: 1, nome: 'Contratto', url: 'uploads/moduli_standard/contratto.pdf' });
  await fs.mkdir(path.join(dir, 'uploads', 'moduli_standard'), { recursive: true });
  await fs.writeFile(path.join(dir, 'uploads', 'moduli_standard', 'contratto.pdf'), '%PDF-contratto');
  const sent = [];
  const service = createService(db, dir, options => ({ sendMail: async msg => sent.push({ options, msg }) }));
  const { templates } = await service.settings();
  assert.equal(templates.length, 3);
  templates.push({ nome: 'Speciale', oggetto: 'Prova', corpo: 'Test' });
  const accounts = { aruba: { user: 'a@example.it', pass: 'test-secret' }, gmail: { user: 'b@gmail.com', pass: 'app-password' } };
  const saved = await service.save({ templates, accounts });
  assert.equal(JSON.stringify(saved).includes('secret'), false);
  assert.equal((await db('configurazione_email').first()).valore.includes('test-secret'), false);
  await assert.rejects(service.save({ ...saved, templates: [templates[0], templates[0]] }), /distinto/);
  assert.deepEqual((await service.save(saved)).templates, templates);
  const allegato = '/uploads/preventivi/doc.pdf';
  await fs.mkdir(path.join(dir, 'uploads', 'preventivi'), { recursive: true });
  await fs.writeFile(path.join(dir, allegato), '%PDF-1.4');
  await db('preventivi').insert({ id: 'P1', numero_preventivo: '2026-002', ragione_sociale_prospect: 'Verdi', allegato_preventivo: allegato });
  for (const provider of ['aruba', 'gmail']) {
    const input = { ...templates[3], provider, mittente: accounts[provider].user, destinatario: 'test@example.it', allegato, operationId: 'invio-preventivo-' + provider };
    await assert.rejects(service.send('P1', { ...input, allegato: 'vecchio.pdf' }), /PDF/);
    await service.send('P1', input);
    assert.equal((await service.send('P1', input)).giaInviata, true);
    const { options, msg } = sent.at(-1);
    assert.equal(options.host, provider === 'aruba' ? 'smtps.aruba.it' : 'smtp.gmail.com');
    assert.equal(options.auth.pass, accounts[provider].pass);
    assert.equal(msg.attachments[0].filename, '2026-002 M2I per Verdi.pdf');
    assert.equal(msg.attachments[0].content.toString(), '%PDF-1.4');
    assert.equal(msg.text, 'Test');
  }
  assert.equal(sent.length, 2);
  assert.equal(sent[0].msg.attachments.length, 1);
  const contract = { ...templates[0], provider: 'aruba', mittente: accounts.aruba.user, destinatario: 'test@example.it', allegato,
    operationId: 'invio-con-contratto', contractId: 1, contractUrl: saved.moduli[0].url };
  await service.send('P1', contract);
  assert.equal(sent[2].msg.attachments[1].content.toString(), '%PDF-contratto');
  await assert.rejects(service.send('P1', { ...contract, contractId: 2 }), /Contratto/);
  const requests = [];
  const wa = createService(db, dir, null, async (url, opts) => {
    requests.push({ url, opts });
    return { ok: true, json: async () => url.endsWith('/media') ? { id: 'media1' } : { messages: [{ id: 'msg1' }] } };
  });
  const whatsapp = { phoneId: '123456789', token: 'test-token', template: 'offerta' };
  const config = await wa.save({ ...saved, contractId: 1, whatsapp });
  assert.equal(config.contractId, 1);
  assert.equal(config.whatsapp.token, undefined);
  const input = { ...config.whatsapp, operationId: 'test-whatsapp-1', allegato, caption: 'Offerta', to: '393331234567' };
  await wa.sendWhatsapp('P1', input);
  await wa.sendWhatsapp('P1', input);
  assert.equal(requests.length, 2);
  assert.equal(JSON.parse(requests[1].opts.body).document.id, 'media1');
  await wa.sendWhatsapp('P1', { ...input, operationId: 'test-whatsapp-2', useTemplate: true });
  assert.equal(JSON.parse(requests[3].opts.body).template.name, 'offerta');
});
