const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const nodemailer = require('nodemailer');
const { deliver } = require('../mail_delivery');

const hosts = { aruba: 'smtps.aruba.it', gmail: 'smtp.gmail.com' };
const chiave = 'preventivi_smtp_v1';
const defaults = {
  templates: [
    { nome: 'Primo invio', oggetto: 'Preventivo {{numero}} M2I per {{cliente}}',
      corpo: 'Buongiorno,\n\nin allegato trovate il nostro preventivo {{numero}} del {{data}} per {{cliente}}.\nRestiamo a disposizione per qualsiasi chiarimento.\n\nCordiali saluti,\nM2I S.r.l.' },
    { nome: 'Dopo il sopralluogo', oggetto: 'Offerta M2I dopo il sopralluogo · {{cliente}}',
      corpo: 'Buongiorno,\n\ngrazie per il tempo che ci avete dedicato durante il sopralluogo. Vi inviamo in allegato il preventivo {{numero}} per i servizi concordati.\n\nPossiamo sentirci per valutare insieme tempi e modalità di avvio?\n\nCordiali saluti,\nM2I S.r.l.' },
    { nome: 'Preventivo aggiornato', oggetto: 'Aggiornamento preventivo {{numero}} · {{cliente}}',
      corpo: 'Buongiorno,\n\ncome concordato, vi inviamo la versione aggiornata del preventivo {{numero}}. Vi chiediamo di fare riferimento al documento allegato per le nuove condizioni.\n\nCordiali saluti,\nM2I S.r.l.' }
  ],
  accounts: {}
};
const email = value => typeof value === 'string' && value.length <= 254 && /^[^\s,;<>@"\\:]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { publicMessage: message });
}
function validateText({ oggetto, corpo }) {
  check(typeof oggetto === 'string' && oggetto.trim() && oggetto.length <= 250 && !/[\r\n]/.test(oggetto), 'Verifica l’oggetto della mail.');
  check(typeof corpo === 'string' && corpo.trim() && corpo.length <= 10000, 'Compila il testo della mail (massimo 10.000 caratteri).');
}
function pdfName(p) {
  const clean = v => String(v || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim();
  return (clean(p.numero_preventivo) || 'Preventivo') + ' M2I per ' + (clean(p.ragione_sociale_prospect) || 'Cliente') + '.pdf';
}

function createService(db, dir, transport = nodemailer.createTransport, post = fetch) {
  const keyFile = path.join(dir, '.preventivi-mail.key');
  async function key(create) {
    if (create) {
      try { await fs.writeFile(keyFile, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 }); }
      catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
    return fs.readFile(keyFile);
  }
  async function encrypt(value, label) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', await key(true), iv);
    cipher.setAAD(Buffer.from(label));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  async function decrypt(value, label) {
    const data = Buffer.from(value, 'base64');
    const cipher = crypto.createDecipheriv('aes-256-gcm', await key(false), data.subarray(0, 12));
    cipher.setAAD(Buffer.from(label));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
  }
  async function read(conn = db) {
    const row = await conn('configurazione_email').where({ chiave }).first();
    return row ? JSON.parse(row.valore) : defaults;
  }
  async function settings() {
    const { templates, accounts, whatsapp, contractId } = await read();
    const moduli = (await db('moduli_standard').select('id', 'nome', 'url').orderBy('id', 'desc'))
      .filter(m => validContract(m.url)).map(m => ({ ...m, url: '/' + m.url.replace(/^\//, '') }));
    const { secret, ...wa } = whatsapp || {};
    return { templates, moduli, contractId, whatsapp: { ...wa, configured: Boolean(secret) }, accounts: Object.fromEntries(Object.entries(accounts).map(([id, a]) =>
      [id, { user: a.user, name: a.name, configured: Boolean(a.secret) }])) };
  }
  async function save(input) {
    check(Array.isArray(input.templates) && input.templates.length, 'Mantieni almeno una proforma.');
    const names = new Set();
    const templates = input.templates.map(item => {
      validateText(item);
      const nome = String(item.nome || '').trim();
      check(nome && nome.length <= 100 && !names.has(nome.toLowerCase()), 'Ogni proforma deve avere un nome distinto.');
      names.add(nome.toLowerCase());
      return { nome, oggetto: item.oggetto, corpo: item.corpo };
    });
    check(input.accounts && typeof input.accounts === 'object', 'Configurazione mancante.');
    await db.transaction(async trx => {
      const old = await read(trx);
      const accounts = {};
      for (const id of Object.keys(hosts)) {
        const a = input.accounts[id];
        if (!a) { if (old.accounts[id]) accounts[id] = old.accounts[id]; continue; }
        if (a.remove === true) continue;
        const user = String(a.user || '').trim();
        if (!user && !old.accounts[id] && !a.pass) continue;
        check(email(user), 'Indirizzo non valido per ' + id + '.');
        const name = String(a.name || '').trim();
        check(!/[\r\n]/.test(name) && name.length <= 100, 'Nome mittente non valido.');
        const pass = typeof a.pass === 'string' ? (id === 'gmail' ? a.pass.replace(/\s/g, '') : a.pass) : '';
        check(pass.length <= 512, 'Password troppo lunga.');
        const secret = pass ? await encrypt(pass, id + user) : old.accounts[id]?.user === user && old.accounts[id].secret;
        check(secret, 'Inserisci la password per ' + id + '.');
        accounts[id] = { user, name, secret };
      }
      const contractId = Number(input.contractId) || null;
      if (contractId) check(validContract((await trx('moduli_standard').where({ id: contractId }).first())?.url), 'Seleziona un contratto disponibile.');
      const wa = input.whatsapp;
      let whatsapp = old.whatsapp;
      if (wa?.remove) whatsapp = null;
      else if (wa && (wa.phoneId || wa.token || wa.configured || wa.template)) {
        const { phoneId, version = 'v25.0', language = 'it', template = '' } = wa;
        check(/^\d{5,30}$/.test(phoneId) && /^v\d{1,3}\.\d+$/.test(version), 'Verifica ID del numero WhatsApp e versione API.');
        check(/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language) && /^[a-z0-9_]{0,512}$/.test(template), 'Verifica nome e lingua del modello Meta.');
        const secret = wa.token?.trim() ? await encrypt(wa.token.trim(), 'wa' + phoneId)
          : old.whatsapp?.phoneId === phoneId && old.whatsapp.secret;
        check(secret, 'Inserisci il token di accesso Meta.');
        whatsapp = { phoneId, version, template, language, secret };
      }
      const valore = JSON.stringify({ accounts, templates, whatsapp, contractId });
      await trx('configurazione_email').insert({ chiave, valore }).onConflict('chiave').merge();
    });
    return settings();
  }
  async function send(id, input) {
    const { provider, destinatario, oggetto, corpo, operationId } = input;
    validateText(input);
    check(email(destinatario), 'Verifica l’indirizzo del destinatario.');
    check(Object.hasOwn(hosts, provider), 'Seleziona un mittente.');
    check(typeof operationId === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(operationId), 'Richiesta non valida.');
    const a = (await read()).accounts[provider];
    check(a && a.user === input.mittente, 'Mittente cambiato o non configurato. Riapri la finestra di invio.');
    const { p, content, filename } = await quoteFile(id, input);
    const files = [{ filename, content, contentType: 'application/pdf', url: p.allegato_preventivo }];
    if (input.contractId) {
      const m = await db('moduli_standard').where({ id: Number(input.contractId) }).first();
      check(m && validContract(m.url) && '/' + m.url.replace(/^\//, '') === input.contractUrl, 'Contratto non disponibile. Riapri la finestra di invio.');
      const data = await fs.readFile(path.join(dir, 'uploads', 'moduli_standard', path.basename(m.url))).catch(() => null);
      check(data?.length, 'File del contratto non disponibile. Nessuna email inviata.');
      files.push({ filename: 'Contratto' + path.extname(m.url).toLowerCase(), content: data, url: input.contractUrl });
    }
    let pass;
    try { pass = await decrypt(a.secret, provider + a.user); }
    catch { check(false, 'Reinserisci la password nelle impostazioni email.'); }
    const smtp = transport({ host: hosts[provider], port: 465, secure: true,
      auth: { user: a.user, pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 45000 });
    try {
      return await deliver(db, operationId, {
        mittente: a.user, destinatario, oggetto, corpo, id_cliente: p.cliente_prospect_id || null,
        allegati: JSON.stringify(files.map(({ filename, url }) => ({ filename, url })))
      }, () => smtp.sendMail({
        from: { name: a.name || 'M2I', address: a.user }, to: destinatario, subject: oggetto, text: corpo,
        attachments: files.map(({ url, ...attachment }) => attachment)
      }));
    } catch (error) {
      if (!error.code) error.publicMessage = error.message;
      throw error;
    }
  }
  function validContract(url) {
    return typeof url === 'string' && /^\/?uploads\/moduli_standard\/[^/\\:\x00-\x1f]+\.(pdf|docx?|odt)$/i.test(url);
  }
  async function quoteFile(id, input) {
    const p = await db('preventivi').where({ id }).first();
    check(p && p.allegato_preventivo === input.allegato && /^\/uploads\/preventivi\/[A-Za-z0-9._-]+\.pdf$/i.test(p.allegato_preventivo), 'PDF cambiato o non disponibile. Ricarica i preventivi.');
    const file = path.join(dir, 'uploads', 'preventivi', path.basename(p.allegato_preventivo));
    const content = await fs.readFile(file).catch(() => null);
    check(content && content.subarray(0, 5).toString() === '%PDF-', 'PDF mancante o non valido.');
    const filename = pdfName(p);
    return { p, content, filename };
  }

  async function sendWhatsapp(id, input) {
    const wa = (await read()).whatsapp;
    check(wa?.secret && wa.phoneId === input.phoneId, 'Verifica le impostazioni WhatsApp Business.');
    const { to, caption, operationId, useTemplate } = input;
    check(/^[1-9]\d{6,14}$/.test(to) && typeof caption === 'string' && caption.length <= 1024, 'Controlla numero internazionale e testo.');
    check(typeof operationId === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(operationId), 'Richiesta non valida.');
    check(!useTemplate || (wa.template && wa.template === input.template && wa.language === input.language), 'Verifica il modello Meta.');
    const { content, filename } = await quoteFile(id, input);
    const token = await decrypt(wa.secret, 'wa' + wa.phoneId);
    const url = 'https://graph.facebook.com/' + wa.version + '/' + wa.phoneId;
    async function meta(endpoint, body, json = false) {
      const response = await post(url + endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
        headers: { Authorization: 'Bearer ' + token, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: json ? JSON.stringify(body) : body
      });
      const result = await response.json();
      check(response.ok && !result.error, 'Meta ha rifiutato la richiesta (codice ' + (Number(result.error?.code) || response.status) + '). Verifica account, destinatario e modello.');
      return result;
    }
    await db.raw('CREATE TABLE IF NOT EXISTS invii_whatsapp_preventivi (operazione TEXT PRIMARY KEY, preventivo TEXT, destinatario TEXT, data TEXT, messaggio TEXT)');
    const registro = db('invii_whatsapp_preventivi').where({ operazione: operationId });
    const prima = await registro.clone().first();
    if (prima) {
      check(prima.messaggio && prima.preventivo === id && prima.destinatario === to, 'Invio già richiesto. Verifica WhatsApp prima di riprovare.');
      return { accepted: true };
    }
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('file', new Blob([content], { type: 'application/pdf' }), filename);
    const media = await meta('/media', form);
    check(media.id, 'Caricamento PDF su Meta non riuscito.');
    const document = { id: media.id, filename };
    const message = useTemplate ? { type: 'template', template: {
      name: wa.template, language: { code: wa.language },
      components: [{ type: 'header', parameters: [{ type: 'document', document }] }]
    } } : { type: 'document', document: { ...document, caption } };
    await db('invii_whatsapp_preventivi').insert({ operazione: operationId, preventivo: id, destinatario: to, data: new Date().toISOString() });
    try {
      const result = await meta('/messages', { messaging_product: 'whatsapp', to, ...message }, true);
      const messageId = result.messages?.[0]?.id;
      if (!messageId) throw new Error();
      await registro.update({ messaggio: messageId });
      return { accepted: true };
    } catch (error) {
      if (error.publicMessage) {
        await registro.del();
        throw error;
      }
      check(false, 'Esito incerto. Controlla WhatsApp prima di inviare di nuovo.');
    }
  }
  return { settings, save, send, sendWhatsapp };
}

module.exports = { createService, pdfName };
