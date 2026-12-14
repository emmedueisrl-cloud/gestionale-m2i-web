const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn } = require('node:child_process');
const sqlite3 = require('sqlite3');
const parsePdf = require('pdf-parse');
const JSZip = require('jszip');

async function createFixtureDatabase(filePath, schemaPath) {
  const db = await new Promise((resolve, reject) => {
    const handle = new sqlite3.Database(filePath, error => error ? reject(error) : resolve(handle));
  });
  try {
    const schema = fs.readFileSync(schemaPath, 'utf8');
    const legacySchema = schema.replace(/\s+logo_path TEXT,/, '')
      .replace(/\s+posizione_inps TEXT DEFAULT '707349806210',\s+posizione_inail TEXT DEFAULT '9603947533',/, '');
    assert.notEqual(legacySchema, schema);
    await new Promise((resolve, reject) => db.exec(legacySchema, error => error ? reject(error) : resolve()));
    await new Promise((resolve, reject) => db.run(
      'INSERT INTO m2i_azienda_dati (id, ragione_sociale, partita_iva) VALUES (1, ?, ?)', ['M2I SRL', '15989811003'],
      error => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      'INSERT INTO dipendenti (id, cognome, nome, codice_fiscale, data_assunzione) VALUES (?, ?, ?, ?, ?)',
      ['D0001', 'Prova', 'Test', 'TEST000000000001', '2026-01-01'],
      error => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      'INSERT INTO righe_bloccate_elaborati (tipo, mese, anno, soggetto_id, snapshot, bloccata_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['dipendente', 4, 2026, 'D0001', JSON.stringify({ idDipendente: 'D0001', cognomeNome: 'Prova Test', stipendioNetto: 100 }), new Date().toISOString()],
      error => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      'INSERT INTO preventivi (numero_preventivo, data_preventivo, ragione_sociale_prospect) VALUES (?, ?, ?)',
      ['LEGACY-001', '2026-01-01', 'Cliente storico'],
      error => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.exec(
      "INSERT INTO agenda_caposquadra (dipendente_id, data, ora_inizio, ora_fine, tipo_impegno, attivita, nome_referente, indirizzo, note, colore) VALUES ('D0001', '2026-11-02', '09:00', '', 'Sopralluogo', 'Uffici', 'Referente storico', 'Via Verdi 1', 'Note storiche', '#4f46e5'); INSERT INTO agenda_caposquadra (dipendente_id, data, ora_inizio, ora_fine, tipo_impegno, nominativo_appuntamento, luogo_appuntamento, note, colore) VALUES ('D0001', '2026-11-03', '10:00', '', 'Appuntamento', 'Referente precedente', 'Via Rossi 2', 'Vecchio tipo', '#4f46e5');",
      error => error ? reject(error) : resolve()
    ));
  } finally {
    await new Promise(resolve => db.close(resolve));
  }
}

async function unusedPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

test('server reale: SQLite, login, privilegi, logout e funzioni di test non esposte', { timeout: 75000 }, async () => {
  const backendDir = path.join(__dirname, '..');
  const temporaryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2i-integration-'));
  const password = crypto.randomBytes(24).toString('hex');
  let child;
  let output = '';
  try {
    await createFixtureDatabase(path.join(temporaryDir, 'gestionale.db'), path.join(backendDir, 'schema.sql'));
    const port = await unusedPort();
    const base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server.js'], {
      cwd: backendDir,
      env: {
        ...process.env,
        DATA_DIR: temporaryDir,
        HOST: '127.0.0.1',
        PORT: String(port),
        NODE_ENV: 'development',
        AUTH_BOOTSTRAP_EMAIL: 'local-test@example.invalid',
        AUTH_BOOTSTRAP_PASSWORD: password
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });

    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (child.exitCode !== null) throw new Error(`Server terminato: ${output.slice(-1500)}`);
      try {
        if ((await fetch(`${base}/healthz`)).ok) { ready = true; break; }
      } catch { /* attesa avvio */ }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(ready, true, `Server non avviato: ${output.slice(-1500)}`);
    if (fs.existsSync(path.join(backendDir, '..', 'gestionale_m2i_react', 'dist', 'index.html'))) {
      const home = await fetch(`${base}/`);
      assert.equal(home.status, 200);
      assert.match(await home.text(), /<div id="root"><\/div>/);
      const directRoute = await fetch(`${base}/admin/dashboard`);
      assert.equal(directRoute.status, 200);
      assert.match(await directRoute.text(), /<div id="root"><\/div>/);
      assert.equal((await fetch(`${base}/api/does-not-exist`)).status, 401);
    }

    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
    assert.equal((await fetch(`${base}/api/backup-db`)).status, 401);
    assert.equal((await fetch(`${base}/api/backup-excel`)).status, 401);
    assert.equal((await fetch(`${base}/api/health`)).status, 401);
    assert.equal((await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ functionName: 'recuperaDatiDashboard', args: [] })
    })).status, 401);
    assert.equal((await fetch(`${base}/uploads/test.jpg`)).status, 401);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'local-test@example.invalid', password })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    assert.equal((await login.json()).isPrimaryAccount, true);
    const primaryMe = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(primaryMe.status, 200);
    assert.equal((await primaryMe.json()).isPrimaryAccount, true);
    const company = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ functionName: 'recuperaDatiAzienda', args: [] })
    }).then(response => response.json());
    assert.equal(company.data.posizione_inps, '707349806210');
    assert.equal(company.data.posizione_inail, '9603947533');
    assert.equal(company.data.logo_path, null);
    const companySave = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ functionName: 'salvaDatiAzienda', args: [{
        ragioneSociale: 'M2I SRL', posizioneInps: 'INPS-NUOVA', posizioneInail: 'INAIL-NUOVA',
        logo_path: 'uploads/azienda_m2i/logo.png'
      }] })
    }).then(response => response.json());
    assert.equal(companySave.success, true);
    const updatedCompany = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ functionName: 'recuperaDatiAzienda', args: [] })
    }).then(response => response.json());
    assert.equal(updatedCompany.data.posizione_inps, 'INPS-NUOVA');
    assert.equal(updatedCompany.data.posizione_inail, 'INAIL-NUOVA');
    assert.equal(updatedCompany.data.logo_path, 'uploads/azienda_m2i/logo.png');
    const unilavPreviewUrl = `${base}/api/azioni-veloci/unilav/anteprima`;
    const invalidUnilav = () => {
      const form = new FormData();
      form.append('file', new Blob(['non è un PDF'], { type: 'application/pdf' }), 'prova.pdf');
      return form;
    };
    assert.equal((await fetch(unilavPreviewUrl, { method: 'POST', body: invalidUnilav() })).status, 401);
    const invalidUnilavResponse = await fetch(unilavPreviewUrl, {
      method: 'POST', headers: { Cookie: cookie }, body: invalidUnilav()
    });
    assert.equal(invalidUnilavResponse.status, 400);
    assert.match((await invalidUnilavResponse.json()).error, /PDF UNILAV valido/);
    const separateXmlUrl = `${base}/api/contabilita/fatture/export-aruba/xml-singoli`;
    assert.equal((await fetch(separateXmlUrl, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(separateXmlUrl, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' })).status, 400);
    const consultantNoteUrl = `${base}/api/contabilita/dipendenti/2026/4/D0001/nota-consulente`;
    assert.equal((await fetch(consultantNoteUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: 'Verificare la busta' }) })).status, 401);
    const savedConsultantNote = await fetch(consultantNoteUrl, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ testo: 'Verificare la busta' })
    });
    assert.equal(savedConsultantNote.status, 200);
    assert.equal((await savedConsultantNote.json()).notaConsulente, 'Verificare la busta');
    const consultantRows = await fetch(`${base}/api/contabilita/dipendente/2026/4`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(consultantRows.find(row => row.idDipendente === 'D0001')?.notaConsulente, 'Verificare la busta');
    const recipientUrl = `${base}/api/contabilita/consulente/email`;
    assert.equal((await fetch(recipientUrl, { headers: { Cookie: cookie } }).then(response => response.json())).email, '');
    assert.equal((await fetch(recipientUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ email: 'simone@example.com' }) })).status, 200);
    assert.equal((await fetch(recipientUrl, { headers: { Cookie: cookie } }).then(response => response.json())).email, 'simone@example.com');
    const consultantPdf = await fetch(`${base}/api/contabilita/consulente/pdf/2026/4`, { headers: { Cookie: cookie } });
    assert.equal(consultantPdf.status, 200);
    assert.equal(Buffer.from(await consultantPdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    const schedeStoriche = await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(schedeStoriche.length, 2);
    assert.equal(schedeStoriche.find(item => item.nominativo === 'Referente storico')?.attivita, 'Uffici');
    assert.equal(schedeStoriche.find(item => item.nominativo === 'Referente storico')?.operatore, '');
    assert.equal(schedeStoriche.find(item => item.nominativo === 'Referente precedente')?.luogo, 'Via Rossi 2');
    const preventiviStorici = await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json());
    const preventivoStorico = preventiviStorici.find(item => item.numero_preventivo === 'LEGACY-001');
    assert.match(preventivoStorico?.id || '', /^PREV_LEGACY_[0-9a-f]{32}$/);
    assert.equal((await fetch(`${base}/api/preventivi/${preventivoStorico.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.numero_preventivo === 'LEGACY-001'), false);

    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`)).status, 401);
    const appuntamento = { dataOra: '2026-10-08T10:30', nominativo: 'Cliente di prova', referente: 'Paola Cliente', telefono: '+39 333 123 4567', email: 'paola@example.com', incaricato: 'Mario Bianchi', operatore: 'Elena Operatrice', luogo: 'Roma', note: 'Sopralluogo', stato: 'Programmato' };
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(appuntamento)
    })).status, 401);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ...appuntamento, dataOra: '2026-02-30T10:30' })
    })).status, 400);
    const appuntamentoCreato = await fetch(`${base}/api/appuntamenti-preventivi`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(appuntamento)
    });
    assert.equal(appuntamentoCreato.status, 201);
    const { id: idAppuntamento } = await appuntamentoCreato.json();
    assert.ok(idAppuntamento);
    const appuntamentiDiretti = await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.agendaImpegnoId, null);
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.incaricato, 'Mario Bianchi');
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.operatore, 'Elena Operatrice');
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.referente, 'Paola Cliente');
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.telefono, '+39 333 123 4567');
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.email, 'paola@example.com');
    assert.equal(appuntamentiDiretti.find(item => item.id === idAppuntamento)?.tagCommerciale, 'In trattativa');
    const tagInternoUrl = `${base}/api/appuntamenti-preventivi/${idAppuntamento}/tag-commerciale`;
    assert.equal((await fetch(tagInternoUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'KO' }) })).status, 401);
    assert.equal((await fetch(tagInternoUrl, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'sconosciuto' }) })).status, 400);
    assert.equal((await fetch(tagInternoUrl, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'CONTRATTUALIZZATO' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idAppuntamento)?.tagCommerciale, 'CONTRATTUALIZZATO');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}/stampa`)).status, 401);
    assert.equal((await fetch(`${base}/api/riferimenti-aziendali`)).status, 401);
    const riferimentiResponse = await fetch(`${base}/api/riferimenti-aziendali`, { headers: { Cookie: cookie } });
    assert.equal(riferimentiResponse.status, 200);
    const riferimenti = await riferimentiResponse.json();
    assert.equal(riferimenti.commerciale1Nome, 'Mauro Martinelli');
    const aggiornaRiferimenti = await fetch(`${base}/api/riferimenti-aziendali`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ...riferimenti, ufficioTelefono: '0612345678' })
    });
    assert.equal(aggiornaRiferimenti.status, 200);
    const stampaAppuntamento = await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}/stampa`, { headers: { Cookie: cookie } });
    assert.equal(stampaAppuntamento.status, 200);
    assert.match(stampaAppuntamento.headers.get('content-type') || '', /application\/pdf/);
    const schedaPdf = await parsePdf(Buffer.from(await stampaAppuntamento.arrayBuffer()));
    assert.equal(schedaPdf.numpages, 2);
    for (const testo of ['SCHEDA APPUNTAMENTO', 'Cliente di prova', 'Paola Cliente', '+39 333 123 4567', 'paola@example.com', 'Sopralluogo', 'Elena Operatrice', 'NOTE POST APPUNTAMENTO', 'M2I S.r.l.', 'SETTORE COMMERCIALE', 'Preparato per Cliente di prova', 'Mauro Martinelli', '0612345678']) {
      assert.ok(schedaPdf.text.includes(testo), `La scheda PDF deve contenere: ${testo}`);
    }
    assert.ok(!schedaPdf.text.includes('PARTE COMMERCIALE'));
    const urlNoteInterne = `${base}/api/appuntamenti-preventivi/${idAppuntamento}/note`;
    assert.equal((await fetch(urlNoteInterne, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: 'Senza accesso' }) })).status, 401);
    assert.equal((await fetch(urlNoteInterne, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: '  ' }) })).status, 400);
    for (const testo of ['Prima nota interna', 'Seconda nota interna']) {
      const response = await fetch(urlNoteInterne, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ testo }) });
      assert.equal(response.status, 201);
      const nota = await response.json();
      assert.equal(nota.autore, 'local-test@example.invalid');
      assert.match(nota.creataIl, /^\d{4}-\d\d-\d\dT\d\d:\d\d:/);
    }
    const noteDirette = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idAppuntamento).noteStoriche;
    assert.deepEqual(noteDirette.map(note => note.testo), ['Prima nota interna', 'Seconda nota interna']);
    assert.deepEqual(noteDirette.map(note => note.tipo), ['post', 'post']);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}/note/${noteDirette[1].id}`, { method: 'DELETE' })).status, 401);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento + 1000}/note/${noteDirette[1].id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}/note/${noteDirette[1].id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}/note-scheda`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    const dopoEliminazioneNote = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idAppuntamento);
    assert.equal(dopoEliminazioneNote.note, '');
    assert.deepEqual(dopoEliminazioneNote.noteStoriche.map(note => note.testo), ['Prima nota interna']);
    const impegniInAgenda = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.get('SELECT COUNT(*) AS totale FROM agenda_caposquadra', (error, row) => db.close(() => error ? reject(error) : resolve(row.totale)));
    });
    assert.equal(impegniInAgenda, 2);
    const appuntamentoModificato = await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ...appuntamento, stato: 'Svolto' })
    });
    assert.equal(appuntamentoModificato.status, 200);
    assert.equal((await appuntamentoModificato.json()).stato, 'Svolto');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idAppuntamento)?.incaricato, 'Mario Bianchi');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).length, 3);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idAppuntamento}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);

    assert.equal((await fetch(`${base}/api/appuntamenti-public-link`)).status, 401);
    const { token: tokenInserimento } = await fetch(`${base}/api/appuntamenti-public-link`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.match(tokenInserimento, /^[0-9a-f]{64}$/);
    const paginaAppuntamentiPubblici = await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`);
    assert.equal(paginaAppuntamentiPubblici.status, 200);
    const paginaIniziale = await paginaAppuntamentiPubblici.json();
    assert.deepEqual(paginaIniziale.appuntamenti, []);
    assert.deepEqual(paginaIniziale.notifiche, []);
    if (fs.existsSync(path.join(backendDir, '..', 'gestionale_m2i_react', 'dist', 'index.html'))) {
      assert.equal((await fetch(`${base}/inserisci-appuntamento/${tokenInserimento}`)).status, 200);
    }
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${'0'.repeat(64)}`)).status, 404);
    const schedaPubblica = new FormData();
    schedaPubblica.append('dataOra', '2026-10-15T09:30');
    schedaPubblica.append('nominativo', 'Cliente dal link');
    schedaPubblica.append('referente', 'Anna Referente');
    schedaPubblica.append('telefono', '+39 320 555 0101');
    schedaPubblica.append('email', 'anna@example.com');
    schedaPubblica.append('incaricato', 'Lucia Verdi');
    schedaPubblica.append('operatore', 'Marco Operatore');
    schedaPubblica.append('luogo', 'Via Roma 20');
    schedaPubblica.append('stato', 'Programmato');
    schedaPubblica.append('note', 'Richiesta pubblica');
    schedaPubblica.append('scheda', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'scheda.pdf');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${'0'.repeat(64)}`, { method: 'POST', body: schedaPubblica })).status, 404);
    const senzaReferente = new FormData();
    senzaReferente.append('dataOra', '2026-10-15T09:30');
    senzaReferente.append('nominativo', 'Cliente senza referente');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body: senzaReferente })).status, 400);
    const senzaTelefono = new FormData();
    senzaTelefono.append('dataOra', '2026-10-15T09:30');
    senzaTelefono.append('nominativo', 'Cliente senza telefono');
    senzaTelefono.append('referente', 'Referente presente');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body: senzaTelefono })).status, 400);
    const invioPubblico = await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body: schedaPubblica });
    assert.equal(invioPubblico.status, 201);
    const { id: idPubblico } = await invioPubblico.json();
    assert.equal((await fetch(`${base}/api/marketing-notifiche`)).status, 401);
    const notificationUrl = `${base}/api/marketing-notifiche`;
    const unreadAfterAppointment = await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(unreadAfterAppointment.length, 1);
    assert.equal(unreadAfterAppointment[0].tipo, 'appuntamento');
    assert.equal(unreadAfterAppointment[0].appuntamentoId, idPubblico);
    assert.equal(unreadAfterAppointment[0].azienda, 'Cliente dal link');
    assert.equal((await fetch(`${notificationUrl}/${unreadAfterAppointment[0].id}/letto`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${notificationUrl}/${unreadAfterAppointment[0].id}/letto`, { method: 'POST', headers: { Cookie: cookie } })).status, 204);
    assert.deepEqual(await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json()), []);
    const schedaSalvata = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idPubblico);
    assert.equal(schedaSalvata?.nominativo, 'Cliente dal link');
    assert.equal(schedaSalvata?.referente, 'Anna Referente');
    assert.equal(schedaSalvata?.telefono, '+39 320 555 0101');
    assert.equal(schedaSalvata?.email, 'anna@example.com');
    assert.equal(schedaSalvata?.operatore, 'Marco Operatore');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idPubblico)?.operatore, 'Marco Operatore');
    assert.deepEqual((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche, []);
    assert.equal(schedaSalvata?.tagCommerciale, 'In trattativa');
    const tagPubblicoUrl = `${base}/api/public/appuntamenti/${tokenInserimento}/${idPubblico}/tag-commerciale`;
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${'0'.repeat(64)}/${idPubblico}/tag-commerciale`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'KO' }) })).status, 404);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}/${idAppuntamento}/tag-commerciale`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'KO' }) })).status, 404);
    assert.equal((await fetch(tagPubblicoUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'KO' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idPubblico)?.tagCommerciale, 'KO');
    assert.equal((await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json()))[0]?.tipo, 'tag');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}/tag-commerciale`, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'CONTRATTUALIZZATO' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idPubblico)?.tagCommerciale, 'CONTRATTUALIZZATO');
    assert.match((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche[0].testo, /CONTRATTUALIZZATO/);
    assert.equal(schedaSalvata?.marketing, 1);
    assert.equal(schedaSalvata?.stato, 'Richiesto da Marketing');
    assert.equal(schedaSalvata?.incaricato, 'Lucia Verdi');
    assert.equal(schedaSalvata?.luogo, 'Via Roma 20');
    assert.equal(schedaSalvata?.agendaImpegnoId, null);
    const elencoPubblico = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti;
    assert.equal(elencoPubblico.length, 1);
    assert.equal(elencoPubblico[0].id, idPubblico);
    assert.equal(elencoPubblico[0].stato, 'Richiesto da Marketing');
    assert.equal(elencoPubblico[0].referente, 'Anna Referente');
    assert.equal(elencoPubblico[0].telefono, '+39 320 555 0101');
    assert.equal(elencoPubblico[0].email, 'anna@example.com');
    assert.equal(elencoPubblico[0].schedaPdf, undefined);
    assert.equal(elencoPubblico[0].noteStoriche.length, 1);
    assert.equal(elencoPubblico[0].noteStoriche[0].testo, 'Richiesta pubblica');
    assert.equal(elencoPubblico[0].noteStoriche[0].tipo, 'scheda');
    assert.equal(schedaSalvata.note, 'Richiesta pubblica');
    assert.equal(schedaSalvata.noteStoriche[0].tipo, 'scheda');
    assert.match(elencoPubblico[0].noteStoriche[0].creataIl, /^\d{4}-\d\d-\d\dT\d\d:\d\d:/);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}/stato`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ stato: 'Esitato', esito: 'Preventivo da preparare' }) })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}/accetta`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ tipoCommerciale: 'manuale', commercialeNome: 'Lucia Verdi' }) })).status, 200);
    const modificaMarketing = await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ...schedaSalvata, stato: 'Da svolgere', attivita: 'Sopralluogo completo', luogo: 'Via aggiornata 7', operatore: 'Operatore aggiornato' }) });
    assert.equal(modificaMarketing.status, 200);
    const marketingAggiornato = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idPubblico);
    assert.equal(marketingAggiornato.attivita, 'Sopralluogo completo');
    assert.equal(marketingAggiornato.operatore, 'Operatore aggiornato');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}/esita`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ esito: 'Preventivo da preparare' }) })).status, 200);
    const elencoConEsito = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti;
    assert.equal(elencoConEsito[0].stato, 'Esitato');
    assert.equal(elencoConEsito[0].esito, 'Preventivo da preparare');
    assert.match(schedaSalvata?.schedaPdf || '', /^\/uploads\/appuntamenti\/[0-9a-f-]+\.pdf$/);
    assert.equal((await fetch(`${base}${schedaSalvata.schedaPdf}`)).status, 401);
    assert.equal((await fetch(`${base}${schedaSalvata.schedaPdf}`, { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}/note-scheda`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    const pubblicoSenzaNota = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idPubblico);
    assert.equal(pubblicoSenzaNota.noteStoriche.length, 0);
    const fileNonPdf = new FormData();
    for (const [key, value] of Object.entries(appuntamento)) fileNonPdf.append(key, value);
    fileNonPdf.append('scheda', new Blob(['non è un PDF'], { type: 'application/pdf' }), 'scheda.pdf');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body: fileNonPdf })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ...marketingAggiornato, stato: 'Annullato', esito: '' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idPubblico)?.tagCommerciale, 'KO');
    assert.equal((await fetch(tagPubblicoUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tagCommerciale: 'In trattativa' }) })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idPubblico}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    const notificaEliminazione = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche[0];
    assert.equal(notificaEliminazione.nominativo, 'Cliente dal link');
    assert.match(notificaEliminazione.testo, /eliminato/);
    assert.equal(fs.existsSync(path.join(temporaryDir, schedaSalvata.schedaPdf.slice(1))), false);
    assert.deepEqual((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti, []);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche[0].id, notificaEliminazione.id);
    const internoResponse = await fetch(`${base}/api/appuntamenti-preventivi`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ...appuntamento, nominativo: 'Cliente interno', operatore: '' }) });
    assert.equal(internoResponse.status, 201);
    const { id: idInterno } = await internoResponse.json();
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idInterno)?.operatore, '');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idInterno)?.marketing, 0);
    assert.deepEqual((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti, []);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idInterno}/marketing`, { method: 'PATCH' })).status, 401);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idInterno}/marketing`, { method: 'PATCH', headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idInterno)?.marketing, 1);
    const convertiti = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti;
    assert.deepEqual(convertiti.map(item => item.id), [idInterno]);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idInterno}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.deepEqual((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti, []);

    assert.equal((await fetch(`${base}/api/agenda-public-link`)).status, 401);
    await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.exec("UPDATE dipendenti SET is_caposquadra = 1 WHERE id = 'D0001'; INSERT INTO dipendenti (id, cognome, nome, codice_fiscale, data_assunzione, is_caposquadra) VALUES ('D0002', 'Rossi', 'Anna', 'TEST000000000002', '2026-01-01', 1), ('D0003', 'Verdi', 'Luca', 'TEST000000000003', '2026-01-01', 0); INSERT INTO agenda_caposquadra (dipendente_id, data, ora_inizio, ora_fine, note, colore) VALUES ('D0001', '2026-10-05', '08:00', '12:00', 'Sopralluogo', '#4f46e5'), ('D0002', '2026-10-06', '09:00', '11:00', 'Squadra B', '#10b981'), ('D0003', '2026-10-05', '10:00', '12:00', 'Non caposquadra', '#4f46e5'), ('D0001', '2026-10-12', '08:00', '10:00', 'Altra settimana', '#4f46e5');", error => db.close(() => error ? reject(error) : resolve()));
    });
    const linkFor = id => fetch(`${base}/api/agenda-public-link?dipendente=${id}`, { headers: { Cookie: cookie } });
    assert.equal((await linkFor('D0003')).status, 404);
    const { token: firstToken } = await (await linkFor('D0001')).json();
    const { token: agendaToken } = await (await linkFor('D0002')).json();
    assert.match(agendaToken, /^[0-9a-f]{64}$/);
    assert.notEqual(firstToken, agendaToken);
    assert.equal((await (await linkFor('D0001')).json()).token, firstToken);
    const firstWeek = `${base}/api/public/agenda/${firstToken}?week=2026-10-05`;
    const other = await (await fetch(firstWeek + '&dipendente=D0002')).json();
    assert.equal(other.ownerId, 'D0001');
    assert.equal(other.selectedId, 'D0002');
    assert.deepEqual(other.impegni.map(i => i.note), ['Squadra B']);
    assert.equal((await fetch(firstWeek + '&dipendente=all')).status, 404);
    assert.equal((await fetch(firstWeek + '&dipendente=D0003')).status, 404);
    const publicAgenda = await fetch(`${base}/api/public/agenda/${firstToken}?week=2026-10-05`);
    assert.equal(publicAgenda.status, 200);
    const publicData = await publicAgenda.json();
    assert.deepEqual(publicData.capisquadra, [{ id: 'D0001', nome: 'Prova Test' }, { id: 'D0002', nome: 'Rossi Anna' }]);
    const creaRichiestaMarketing = async (dataOra, nominativo) => {
      const body = new FormData();
      body.append('dataOra', dataOra);
      body.append('nominativo', nominativo);
      body.append('referente', 'Referente Marketing');
      body.append('telefono', '333 765 4321');
      body.append('email', 'marketing@example.com');
      body.append('incaricato', 'Da assegnare');
      body.append('luogo', 'Via Roma 20');
      const response = await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body });
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const idMarketingManuale = await creaRichiestaMarketing('2099-01-01T09:30', 'Richiesta commerciale esterno');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/stato`, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ stato: 'Svolto' }) })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/accetta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'manuale', commercialeNome: 'Mario Esterno' }) })).status, 401);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'manuale', commercialeNome: 'Mario Esterno', inAgenda: true }) })).status, 400);
    const accettatoManuale = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'manuale', commercialeNome: 'Mario Esterno' }) });
    assert.equal(accettatoManuale.status, 200);
    assert.equal((await accettatoManuale.json()).stato, 'Da svolgere');
    const notificheAccettazione = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche;
    assert.equal(notificheAccettazione[0].appuntamentoId, idMarketingManuale);
    assert.equal(notificheAccettazione[0].nominativo, 'Richiesta commerciale esterno');
    assert.match(notificheAccettazione[0].testo, /accettato.*Mario Esterno/);
    assert.match(notificheAccettazione[0].creataIl, /^\d{4}-\d\d-\d\dT/);
    const manualeSalvato = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingManuale);
    assert.equal(manualeSalvato.incaricato, 'Mario Esterno');
    assert.equal(manualeSalvato.agendaImpegnoId, null);
    await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.run('UPDATE appuntamenti_preventivi SET data_ora = ? WHERE id = ?', ['2020-01-01T09:30', idMarketingManuale], error => db.close(() => error ? reject(error) : resolve()));
    });
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale)?.stato, 'Passato');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'manuale', commercialeNome: 'Mario Esterno' }) })).status, 400);
    const postMarketing = (id, action, body = {}) => fetch(`${base}/api/appuntamenti-preventivi/${id}/${action}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/rifissa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataOra: '2099-01-02T11:00' }) })).status, 401);
    assert.equal((await postMarketing(idMarketingManuale, 'rifissa', { dataOra: '2099-01-02T11:00', inAgenda: true })).status, 400);
    const rifissatoManuale = await postMarketing(idMarketingManuale, 'rifissa', { dataOra: '2099-01-02T11:00' });
    assert.equal(rifissatoManuale.status, 200);
    assert.deepEqual(await rifissatoManuale.json(), { id: idMarketingManuale, dataOra: '2099-01-02T11:00', stato: 'Da svolgere', agendaImpegnoId: null });
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale)?.dataOra, '2099-01-02T11:00');
    assert.match((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche[0].testo, /rifissato al 2099-01-02 alle 11:00/);
    assert.equal((await postMarketing(idMarketingManuale, 'esita', { esito: '   ' })).status, 400);
    assert.equal((await postMarketing(idMarketingManuale, 'esita', { esito: 'Cliente interessato' })).status, 200);
    const esitatoPubblico = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale);
    assert.equal(esitatoPubblico.stato, 'Esitato');
    assert.equal(esitatoPubblico.esito, 'Cliente interessato');
    const notaSuEsitato = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/note`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: 'Valutazione riservata' }) });
    assert.equal(notaSuEsitato.status, 201);
    const notaRiservata = await notaSuEsitato.json();
    const notaSulLink = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale).noteStoriche.find(note => note.id === notaRiservata.id);
    assert.equal(notaSulLink?.autore, 'local-test@example.invalid');
    assert.equal(notaSulLink?.testo, 'Valutazione riservata');
    assert.match(notaSulLink?.creataIl || '', /^\d{4}-\d\d-\d\dT\d\d:\d\d:/);
    const notesDb = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
    await new Promise((resolve, reject) => notesDb.run('UPDATE appuntamenti_note SET visibile_pubblico = 0 WHERE id = ?', [notaRiservata.id], error => error ? reject(error) : resolve()));
    await new Promise(resolve => notesDb.close(resolve));
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale).noteStoriche.some(note => note.id === notaRiservata.id), true);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/note/${notaRiservata.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: 'Valutazione aggiornata' }) })).status, 401);
    const modificaNota = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/note/${notaRiservata.id}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ testo: 'Valutazione aggiornata' }) });
    assert.equal(modificaNota.status, 200);
    assert.equal((await modificaNota.json()).modificataDa, 'local-test@example.invalid');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale).noteStoriche.some(note => note.testo === 'Valutazione aggiornata'), true);
    const schedaDaModificare = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingManuale);
    const modificaSchedaEsitata = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...schedaDaModificare, telefono: '333 111 2222', note: 'Nota iniziale modificata', attivita: 'Sgrosso' }) });
    assert.equal(modificaSchedaEsitata.status, 200);
    const schedaModificata = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingManuale);
    assert.equal(schedaModificata.telefono, '333 111 2222');
    assert.equal(schedaModificata.stato, 'Esitato');
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale).noteStoriche.some(note => note.testo === 'Nota iniziale modificata'), true);
    assert.equal((await postMarketing(idMarketingManuale, 'rifissa', { dataOra: '2099-01-02T11:00' })).status, 400);
    assert.equal((await postMarketing(idMarketingManuale, 'annulla')).status, 400);
    const publicAction = (id, action, body, link = tokenInserimento) => fetch(`${base}/api/public/appuntamenti/${link}/${id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await publicAction(idMarketingManuale, 'note', { testo: 'Nota senza link valido' }, '0'.repeat(64))).status, 404);
    assert.equal((await publicAction(idMarketingManuale, 'note', { testo: '  ' })).status, 400);
    assert.equal((await publicAction(idMarketingManuale, 'note', { testo: 'Prima nota dopo l’esito' })).status, 201);
    assert.equal((await publicAction(idMarketingManuale, 'note', { testo: 'Seconda nota dopo l’esito' })).status, 201);
    const pendingMarketingNotes = await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(pendingMarketingNotes.filter(item => item.appuntamentoId === idMarketingManuale && item.tipo === 'nota').length, 2);
    assert.equal(pendingMarketingNotes.find(item => item.testo === 'Prima nota dopo l’esito')?.azienda, 'Richiesta commerciale esterno');
    const noteMarketing = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale)?.noteStoriche;
    assert.deepEqual(noteMarketing.filter(note => note.autore === 'Marketing').map(note => note.testo), ['Prima nota dopo l’esito', 'Seconda nota dopo l’esito']);
    const noteComplete = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingManuale).noteStoriche;
    assert.equal(noteComplete[0].autore, 'Sistema M2I');
    assert.match(noteComplete[0].testo, /01\/01\/2099 alle 09:30.*02\/01\/2099 alle 11:00/);
    const primaNotaMarketing = noteComplete.find(note => note.testo === 'Prima nota dopo l’esito');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingManuale}/note/${primaNotaMarketing.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    const notePubblicheDopoEliminazione = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingManuale).noteStoriche;
    assert.deepEqual(notePubblicheDopoEliminazione.filter(note => note.autore === 'Marketing').map(note => note.testo), ['Seconda nota dopo l’esito']);
    const totalePrimaDelRifissa = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).length;
    assert.equal((await publicAction(idMarketingManuale, 'rifissa', { dataOra: '2099-01-08T10:00', testo: '   ' })).status, 400);
    const secondaRichiesta = await publicAction(idMarketingManuale, 'rifissa', { dataOra: '2099-01-08T10:00', testo: 'Da incontrare per il secondo sopralluogo' });
    assert.equal(secondaRichiesta.status, 200);
    const { id: idSecondoAppuntamento, numeroAppuntamento } = await secondaRichiesta.json();
    assert.equal(numeroAppuntamento, 2);
    assert.equal(idSecondoAppuntamento, idMarketingManuale);
    const notificheDopoRifissa = await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json());
    const notificaRifissa = notificheDopoRifissa.find(item => item.appuntamentoId === idMarketingManuale && item.tipo === 'rifissa');
    assert.match(notificaRifissa?.testo || '', /08\/01\/2099 alle 10:00.*secondo sopralluogo/);
    const nuoveRichieste = await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(nuoveRichieste.length, totalePrimaDelRifissa);
    assert.equal(nuoveRichieste.filter(item => item.id === idMarketingManuale).length, 1);
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.stato, 'Richiesto da Marketing');
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.numeroAppuntamento, 2);
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.referente, 'Referente Marketing');
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.telefono, '333 111 2222');
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.email, 'marketing@example.com');
    assert.equal(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.dataOraOriginale, '2099-01-01T09:30');
    assert.ok(nuoveRichieste.find(item => item.id === idSecondoAppuntamento)?.noteStoriche.some(note => note.testo === 'Da incontrare per il secondo sopralluogo' && note.tipo === 'post'));
    assert.equal((await publicAction(idMarketingManuale, 'rifissa', { dataOra: '2099-01-08T10:00', testo: 'Stessa data' })).status, 400);
    assert.equal((await publicAction(idSecondoAppuntamento, 'rifissa', { dataOra: '2099-01-09T10:00', testo: 'Nuovo rinvio' })).status, 200);
    const idMarketingPassato = await creaRichiestaMarketing('2020-01-01T09:30', 'Richiesta data passata');
    const accettatoPassato = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingPassato}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'caposquadra', commercialeId: 'D0002', inAgenda: false }) });
    assert.equal(accettatoPassato.status, 200);
    assert.equal((await accettatoPassato.json()).stato, 'Passato');
    assert.equal((await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-03T14:00' })).status, 400);
    const rifissatoConAgenda = await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-03T14:00', inAgenda: true });
    assert.equal(rifissatoConAgenda.status, 200);
    const { agendaImpegnoId: rifissatoAgendaId } = await rifissatoConAgenda.json();
    assert.ok(rifissatoAgendaId);
    const secondaData = await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-04T15:00', inAgenda: true });
    assert.equal(secondaData.status, 200);
    assert.equal((await secondaData.json()).agendaImpegnoId, rifissatoAgendaId);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingPassato)?.dataOra, '2099-01-04T15:00');
    const rifissatoSenzaAgenda = await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-05T16:00', inAgenda: false });
    assert.equal(rifissatoSenzaAgenda.status, 200);
    assert.equal((await rifissatoSenzaAgenda.json()).agendaImpegnoId, null);
    const reinseritoInAgenda = await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-06T17:00', inAgenda: true });
    assert.equal(reinseritoInAgenda.status, 200);
    const { agendaImpegnoId: nuovoAgendaId } = await reinseritoInAgenda.json();
    assert.ok(nuovoAgendaId);
    assert.notEqual(nuovoAgendaId, rifissatoAgendaId);
    assert.equal((await postMarketing(idMarketingPassato, 'annulla')).status, 200);
    const annullato = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingPassato);
    assert.equal(annullato.stato, 'Annullato');
    assert.equal(annullato.agendaImpegnoId, null);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingPassato)?.stato, 'Annullato');
    assert.equal((await postMarketing(idMarketingPassato, 'rifissa', { dataOra: '2099-01-07T17:00', inAgenda: false })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingPassato)?.stato, 'Da svolgere');
    const agendaRifissata = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.all('SELECT id, data, ora_inizio FROM agenda_caposquadra WHERE id IN (?, ?)', [rifissatoAgendaId, nuovoAgendaId], (error, rows) => db.close(() => error ? reject(error) : resolve(rows)));
    });
    assert.deepEqual(agendaRifissata, []);
    const idMarketingAgenda = await creaRichiestaMarketing('2099-01-01T10:30', 'Richiesta con agenda');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingAgenda}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'caposquadra', commercialeId: 'D0003', inAgenda: true }) })).status, 400);
    const accettatoAgenda = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingAgenda}/accetta`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ tipoCommerciale: 'caposquadra', commercialeId: 'D0002', inAgenda: true }) });
    assert.equal(accettatoAgenda.status, 200);
    const accettatoAgendaData = await accettatoAgenda.json();
    assert.equal(accettatoAgendaData.stato, 'Da svolgere');
    assert.ok(accettatoAgendaData.agendaImpegnoId);
    const schedaMarketingAgenda = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingAgenda);
    assert.equal(schedaMarketingAgenda.incaricato, 'Rossi Anna');
    assert.equal(schedaMarketingAgenda.agendaImpegnoId, accettatoAgendaData.agendaImpegnoId);
    const modificaSchedaAgenda = await fetch(`${base}/api/appuntamenti-preventivi/${idMarketingAgenda}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...schedaMarketingAgenda, luogo: 'Via nuova 10', attivita: 'Sopralluogo aggiornato', note: 'Indicazioni aggiornate' }) });
    assert.equal(modificaSchedaAgenda.status, 200);
    const notificaModifica = (await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).notifiche[0];
    assert.equal(notificaModifica.appuntamentoId, idMarketingAgenda);
    assert.match(notificaModifica.testo, /Luogo, Attività, Note della scheda/);
    const agendaMarketingResponse = await fetch(`${base}/api/run`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ functionName: 'recuperaDatiAgenda', args: ['D0002', '2099-01-01'] }) });
    assert.equal(agendaMarketingResponse.status, 200);
    const agendaMarketing = (await agendaMarketingResponse.json()).data.find(item => item.id === accettatoAgendaData.agendaImpegnoId);
    assert.equal(agendaMarketing?.tipoImpegno, 'Sopralluogo');
    assert.equal(agendaMarketing?.indirizzo, 'Via nuova 10');
    assert.equal(agendaMarketing?.note, 'Indicazioni aggiornate');
    const eliminaAgendaMarketing = await fetch(`${base}/api/run`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ functionName: 'eliminaImpegnoAgenda', args: [accettatoAgendaData.agendaImpegnoId] }) });
    assert.equal(eliminaAgendaMarketing.status, 200);
    assert.equal((await eliminaAgendaMarketing.json()).success, true);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idMarketingAgenda)?.agendaImpegnoId, null);
    assert.equal((await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`).then(response => response.json())).appuntamenti.find(item => item.id === idMarketingAgenda)?.stato, 'Da svolgere');
    assert.equal(publicData.impegni.length, 1);
    assert.equal(publicData.impegni[0].note, 'Sopralluogo');
    assert.equal((await fetch(`${base}/api/public/agenda/${'0'.repeat(64)}?week=2026-10-05`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-06`)).status, 400);
    assert.equal((await fetch(`${base}/api/public/agenda/${agendaToken}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    const employeeId = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.get('SELECT id FROM dipendenti LIMIT 1', (error, row) => {
        db.close();
        if (error) reject(error);
        else resolve(row?.id);
      });
    });
    assert.ok(employeeId);
    const queryPlan = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.all('EXPLAIN QUERY PLAN SELECT * FROM registro_ore WHERE dipendente_id = ? AND mese = ? AND anno = ?',
        [employeeId, 1, 2026], (error, rows) => {
          db.close();
          if (error) reject(error);
          else resolve(rows);
        });
    });
    assert.match(queryPlan.map(row => row.detail).join(' '), /idx_registro_ore_dipendente_periodo/);
    const runFunction = async (functionName, ...args) => {
      const response = await fetch(`${base}/api/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ functionName, args })
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    // La notifica non è necessaria per assegnare o spostare un appuntamento.
    const salesApi = (route, method = 'GET', body) => fetch(base + '/api/' + route, {
      method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await fetch(base + '/api/commerciali-agenda')).status, 401);
    for (const nome of ['Ada', 'Piero']) {
      assert.equal((await salesApi('commerciali-agenda', 'POST', { nome, cognome: 'Test', telefono: '333', email: 'test@example.com' })).status, 200);
    }
    const [ada, piero] = await (await salesApi('commerciali-agenda')).json();
    assert.notEqual(ada.token, piero.token);
    const salesWeek = person => fetch(base + '/api/public/agenda-commerciale/' + person.token + '?week=2026-10-05');
    const salesItems = async person => (await (await salesWeek(person)).json()).items.map(a => a.id);
    const salesQuote = await (await salesApi('appuntamenti-preventivi', 'POST', { ...appuntamento, tipoCommerciale: 'commerciale', commercialeId: ada.id })).json();
    assert.deepEqual(await salesItems(ada), [salesQuote.id]);
    assert.deepEqual(await salesItems(piero), []);
    const agendaWeek = async week => (await salesApi('agenda-appuntamenti?week=' + week)).json();
    const teamOverview = await agendaWeek('2026-10-05');
    assert.equal(teamOverview.items.find(a => a.id === salesQuote.id).commercialeAgendaId, ada.id);
    assert.ok(teamOverview.people.some(p => p.key === 'caposquadra:D0001'));
    assert.ok(teamOverview.people.some(p => p.key === 'commerciale:' + ada.id));
    assert.equal((await agendaWeek('2026-10-12')).items.some(a => a.id === salesQuote.id), false);
    const salesPath = 'appuntamenti-preventivi/' + salesQuote.id;
    const moveTo = (tipoCommerciale, commercialeId) => salesApi(salesPath + '/assegna', 'POST', { tipoCommerciale, commercialeId });
    const moved = await (await moveTo('caposquadra', 'D0001')).json();
    assert.ok(moved.agendaImpegnoId);
    assert.deepEqual(await salesItems(ada), []);
    assert.equal((await (await moveTo('caposquadra', 'D0002')).json()).agendaImpegnoId, moved.agendaImpegnoId);
    const crewWeek = async id => (await runFunction('recuperaDatiAgenda', id, '2026-10-05')).data.filter(i => i.id === moved.agendaImpegnoId);
    assert.equal((await crewWeek('D0001')).length, 0);
    assert.equal((await crewWeek('D0002')).length, 1);
    assert.equal((await moveTo('commerciale', 999999)).status, 400);
    assert.equal((await crewWeek('D0002')).length, 1);
    assert.equal((await moveTo('commerciale', piero.id)).status, 200);
    assert.equal((await crewWeek('D0002')).length, 0);
    assert.deepEqual(await salesItems(piero), [salesQuote.id]);
    await salesApi('commerciali-agenda/' + piero.id + '/link', 'POST');
    assert.equal((await salesWeek(piero)).status, 404);
    assert.equal((await salesApi(salesPath, 'DELETE')).status, 204);
    const delayed = await creaRichiestaMarketing('2026-10-08T11:00', 'Appuntamento da assegnare');
    const acceptedLater = await postMarketing(delayed, 'accetta', { tipoCommerciale: 'caposquadra', commercialeId: 'D0001', inAgenda: false });
    assert.equal(acceptedLater.status, 200);
    assert.equal((await acceptedLater.json()).agendaImpegnoId, null);
    const afterAlert = await postMarketing(delayed, 'assegna', { tipoCommerciale: 'caposquadra', commercialeId: 'D0002' });
    assert.ok((await afterAlert.json()).agendaImpegnoId);
    assert.equal((await postMarketing(delayed, 'assegna', { tipoCommerciale: 'commerciale', commercialeId: ada.id })).status, 200);
    assert.deepEqual(await salesItems(ada), [delayed]);
    assert.equal((await salesApi('appuntamenti-preventivi/' + delayed, 'DELETE')).status, 204);
    const agendaCompleta = (await runFunction('recuperaDatiAgenda', 'all', '2026-10-05')).data;
    assert.equal(agendaCompleta.length, 2);
    assert.deepEqual(agendaCompleta.map(item => item.idDipendente).sort(), ['D0001', 'D0002']);
    assert.deepEqual(agendaCompleta.map(item => item.nomeCaposquadra).sort(), ['Prova Test', 'Rossi Anna']);
    const impegno = (await runFunction('recuperaDatiAgenda', 'D0001', '2026-10-05')).data[0];
    const modifica = { idDipendente: 'D0002', tipoImpegno: 'Sopralluogo', data: '2026-10-07', oraInizio: '10:00', oraFine: '13:00', idCliente: '', attivita: 'Pulizia locali', nomeReferente: 'Mario Rossi', indirizzo: 'Via Roma 10', colore: '#ef4444', note: 'Impegno aggiornato' };
    assert.equal((await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ functionName: 'modificaImpegnoAgenda', args: [impegno.id, modifica] })
    })).status, 401);
    assert.equal((await runFunction('modificaImpegnoAgenda', impegno.id, { ...modifica, oraFine: '09:00' })).success, false);
    assert.equal((await runFunction('modificaImpegnoAgenda', impegno.id, modifica)).success, true);
    assert.equal((await runFunction('recuperaDatiAgenda', 'D0001', '2026-10-05')).data.length, 0);
    const agendaAggiornata = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data;
    assert.equal(agendaAggiornata.find(item => item.id === impegno.id)?.note, 'Impegno aggiornato');
    assert.equal(agendaAggiornata.find(item => item.id === impegno.id)?.tipoImpegno, 'Sopralluogo');
    assert.equal(agendaAggiornata.find(item => item.id === impegno.id)?.nomeReferente, 'Mario Rossi');
    const schedaSopralluogo = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.agendaImpegnoId === impegno.id);
    assert.equal(schedaSopralluogo?.nominativo, 'Mario Rossi');
    assert.equal(schedaSopralluogo?.attivita, 'Pulizia locali');
    assert.equal(schedaSopralluogo?.luogo, 'Via Roma 10');
    const pubblicaAggiornata = await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-05`);
    const impegnoPubblicoAggiornato = (await pubblicaAggiornata.json()).impegni.find(item => item.id === impegno.id);
    assert.equal(impegnoPubblicoAggiornato?.idCaposquadra, 'D0002');
    assert.equal(impegnoPubblicoAggiornato?.tipoImpegno, 'Sopralluogo');
    assert.equal(impegnoPubblicoAggiornato?.attivita, 'Pulizia locali');
    assert.equal(impegnoPubblicoAggiornato?.indirizzo, 'Via Roma 10');
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Ufficio', data: '2026-10-08', oraFine: '' })).success, true);
    const senzaFine = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.tipoImpegno === 'Ufficio');
    assert.equal(senzaFine?.oraFine, '');
    assert.equal((await runFunction('modificaImpegnoAgenda', impegno.id, { ...modifica, oraFine: '' })).success, true);
    assert.equal((await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.id === impegno.id)?.oraFine, '');
    assert.equal((await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-05`).then(response => response.json())).impegni.find(item => item.id === impegno.id)?.oraFine, '');
    const daFareInGiornata = { ...modifica, tipoImpegno: 'Consegna prodotti', data: '2026-10-07', senzaOrario: true, oraInizio: '', oraFine: '' };
    assert.equal((await runFunction('salvaImpegnoAgenda', daFareInGiornata)).success, true);
    const impegnoSenzaOrario = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.tipoImpegno === 'Consegna prodotti');
    assert.equal(impegnoSenzaOrario?.senzaOrario, true);
    assert.equal(impegnoSenzaOrario?.oraInizio, '');
    assert.equal((await runFunction('modificaImpegnoAgenda', impegnoSenzaOrario.id, { ...daFareInGiornata, note: 'Da fare durante la giornata' })).success, true);
    const pubblicaConGiornata = (await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-05`).then(response => response.json())).impegni.filter(item => item.data === '2026-10-07');
    assert.equal(pubblicaConGiornata.at(-1)?.id, impegnoSenzaOrario.id);
    assert.equal(pubblicaConGiornata.at(-1)?.senzaOrario, true);
    const sposta = (id, verso) => runFunction('spostaImpegnoAgenda', id, 'D0002', '2026-10-07', verso);
    assert.equal((await sposta(impegno.id, 1)).success, false);
    assert.equal((await sposta(impegnoSenzaOrario.id, -1)).success, true);
    const ordine = lista => lista.filter(i => i.data === '2026-10-07').map(i => i.id);
    const atteso = [impegnoSenzaOrario.id, impegno.id];
    assert.deepEqual(ordine((await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data), atteso);
    assert.deepEqual(ordine((await (await fetch(firstWeek + '&dipendente=D0002')).json()).impegni), atteso);
    assert.equal((await sposta(impegnoSenzaOrario.id, 1)).success, true);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...daFareInGiornata, senzaOrario: false })).success, false);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, indirizzo: '' })).success, false);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Ufficio', idCliente: 'NON-ESISTE', data: '2026-10-09' })).success, true);
    const ufficio = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.tipoImpegno === 'Ufficio');
    assert.equal(ufficio?.idCliente, null);
    assert.equal(ufficio?.cliente, 'Ufficio M2I');
    assert.equal(ufficio?.note, 'Impegno aggiornato');
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Acquisto prodotti', data: '2026-10-10', luogoAcquisto: 'Ferramenta Centro' })).success, true);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Acquisto prodotti', data: '2026-10-11', luogoAcquisto: '' })).success, true);
    const acquisti = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.filter(item => item.tipoImpegno === 'Acquisto prodotti');
    assert.deepEqual(acquisti.map(item => item.luogoAcquisto).sort(), ['', 'Ferramenta Centro']);
    const acquistiPubblici = (await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-05`).then(response => response.json())).impegni.filter(item => item.tipoImpegno === 'Acquisto prodotti');
    assert.deepEqual(acquistiPubblici.map(item => item.luogoAcquisto).sort(), ['', 'Ferramenta Centro']);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Appuntamento' })).success, false);
    const appuntamentoAgenda = { ...modifica, data: '2026-10-09', nomeReferente: 'Cliente prova', indirizzo: 'Via Milano 5' };
    assert.equal((await runFunction('salvaImpegnoAgenda', appuntamentoAgenda)).success, true);
    const impegnoAppuntamento = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.tipoImpegno === 'Sopralluogo' && item.data === '2026-10-09');
    let collegati = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).filter(item => item.agendaImpegnoId === impegnoAppuntamento.id);
    assert.equal(collegati.length, 1);
    assert.equal(collegati[0].nominativo, 'Cliente prova');
    assert.equal(collegati[0].dataOra, '2026-10-09T10:00');
    assert.equal(collegati[0].idCaposquadra, 'D0002');
    assert.equal(collegati[0].incaricato, 'Rossi Anna');
    assert.equal((await runFunction('modificaImpegnoAgenda', impegnoAppuntamento.id, { ...appuntamentoAgenda, oraInizio: '11:00', nomeReferente: 'Cliente aggiornato' })).success, true);
    collegati = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).filter(item => item.agendaImpegnoId === impegnoAppuntamento.id);
    assert.equal(collegati.length, 1);
    assert.equal(collegati[0].nominativo, 'Cliente aggiornato');
    assert.equal(collegati[0].dataOra, '2026-10-09T11:00');
    const appointmentId = collegati[0].id;
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${appointmentId}/stato`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ stato: 'Esitato', esito: '' }) })).status, 400);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${appointmentId}/stato`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ stato: 'Esitato', esito: 'Cliente interessato' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === appointmentId)?.esito, 'Cliente interessato');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${appointmentId}/stato`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ stato: 'Annullato' }) })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === appointmentId)?.stato, 'Annullato');
    assert.equal((await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.id === impegnoAppuntamento.id)?.statoAppuntamento, 'Annullato');
    assert.equal((await fetch(`${base}/api/public/agenda/${agendaToken}?week=2026-10-05`).then(response => response.json())).impegni.find(item => item.id === impegnoAppuntamento.id)?.statoAppuntamento, 'Annullato');
    const file = new FormData();
    file.append('file', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'offerta.pdf');
    file.append('numeroPreventivo', 'OFFERTA-TEST');
    const uploadQuote = await fetch(`${base}/api/appuntamenti-preventivi/${appointmentId}/preventivi`, { method: 'POST', headers: { Cookie: cookie }, body: file });
    assert.equal(uploadQuote.status, 201);
    const attachedQuote = await uploadQuote.json();
    assert.equal(attachedQuote.appuntamento_id, appointmentId);
    assert.equal(attachedQuote.numero_preventivo, 'OFFERTA-TEST');
    const preventivoCollegato = (await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === attachedQuote.id);
    assert.equal(preventivoCollegato?.appuntamento_id, appointmentId);
    assert.equal(preventivoCollegato?.appuntamento_nominativo, 'Cliente aggiornato');
    assert.equal((await fetch(`${base}${attachedQuote.allegato_preventivo}`, { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/preventivi/${attachedQuote.id}/appuntamento`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ appuntamentoId: null }) })).status, 200);
    assert.equal((await fetch(`${base}/api/preventivi/${attachedQuote.id}/appuntamento`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ appuntamentoId: appointmentId }) })).status, 200);
    const preventivoPronto = new FormData();
    preventivoPronto.append('file', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'preventivo-pronto.pdf');
    preventivoPronto.append('numeroPreventivo', 'PRONTO-2026-01');
    preventivoPronto.append('dataPreventivo', '2026-10-07');
    preventivoPronto.append('nominativo', 'Cliente esterno');
    assert.equal((await fetch(`${base}/api/preventivi/upload`, { method: 'POST', body: preventivoPronto })).status, 401);
    const caricato = await fetch(`${base}/api/preventivi/upload`, { method: 'POST', headers: { Cookie: cookie }, body: preventivoPronto });
    assert.equal(caricato.status, 201);
    const preventivoCaricato = await caricato.json();
    assert.equal(preventivoCaricato.numero_preventivo, 'PRONTO-2026-01');
    assert.equal(preventivoCaricato.data_preventivo, '2026-10-07');
    assert.equal(preventivoCaricato.ragione_sociale_prospect, 'Cliente esterno');
    assert.equal(preventivoCaricato.appuntamento_id, null);
    assert.equal((await fetch(`${base}${preventivoCaricato.allegato_preventivo}`, { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.id === preventivoCaricato.id), true);
    assert.equal((await fetch(`${base}/api/preventivi/${preventivoCaricato.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal(fs.existsSync(path.join(temporaryDir, preventivoCaricato.allegato_preventivo.slice(1))), false);
    const mailUrl = base + '/api/preventivi-email';
    assert.equal((await fetch(mailUrl)).status, 401);
    const mailSettings = await (await fetch(mailUrl, { headers: { Cookie: cookie } })).json();
    assert.equal(mailSettings.templates.length, 3);
    assert.equal((await fetch(mailUrl, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(mailSettings) })).status, 200);
    const proformeUrl = `${base}/api/preventivi-proforme`;
    assert.equal((await fetch(proformeUrl)).status, 401);
    const proformeIniziali = await fetch(proformeUrl, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(proformeIniziali[0].nome, 'Pulizie ordinarie');
    const proformaSgrosso = { ...proformeIniziali[0], nome: 'Sgrosso', oggetto: 'Preventivo per sgrosso', testo_corpo: 'Intervento di sgrosso presso {{indirizzo}}.\n\nServizi: {{servizi}}.\n\nPrezzo: {{costo}}.\n\nSaluti da M2I.' };
    const creaProforma = await fetch(proformeUrl, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(proformaSgrosso) });
    assert.equal(creaProforma.status, 201);
    const proformaCreata = await creaProforma.json();
    assert.equal((await fetch(proformeUrl, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(proformaSgrosso) })).status, 400);
    const proformaModificata = { ...proformaCreata, riga_data: 'Data offerta: {{data}}' };
    assert.equal((await fetch(`${proformeUrl}/${proformaCreata.id}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(proformaModificata) })).status, 200);
    const customQuote = await fetch(`${base}/api/preventivi/generate`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...proformaModificata, ragione_sociale_prospect: 'Cliente sgrosso', indirizzo_locali: 'Via Milano 5', servizi_inclusi: 'Lavaggio profondo', costo_mensile: 450, tipo_prezzo: 'Orario' }) });
    assert.equal(customQuote.status, 201);
    const customQuoteData = (await customQuote.json()).data;
    const annoOfferta = customQuoteData.data_preventivo.slice(0, 4);
    assert.equal(customQuoteData.numero_preventivo, annoOfferta + '-001');
    const downloadOfferta = await fetch(base + customQuoteData.allegato_preventivo + '?download=1', { headers: { Cookie: cookie } });
    assert.equal(downloadOfferta.headers.get('content-disposition'), 'attachment; filename="' + annoOfferta + '-001 M2I per Cliente sgrosso.pdf"');
    const revisedQuote = await fetch(`${base}/api/preventivi/${customQuoteData.id}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...proformaModificata, ragione_sociale_prospect: 'Cliente sgrosso', indirizzo_locali: 'Via Milano 5', servizi_inclusi: 'Lavaggio extra', costo_mensile: 510, tipo_prezzo: 'Extra', testo_corpo: 'Costo del servizio: {{costo}}. {{servizi}}.' }) });
    assert.equal(revisedQuote.status, 200);
    const revisedData = (await revisedQuote.json()).data;
    assert.equal(revisedData.id, customQuoteData.id);
    assert.equal(revisedData.numero_preventivo, customQuoteData.numero_preventivo);
    assert.equal(fs.existsSync(path.join(temporaryDir, customQuoteData.allegato_preventivo.slice(1))), false);
    const revisedPdf = await parsePdf(Buffer.from(await (await fetch(`${base}${revisedData.allegato_preventivo}`, { headers: { Cookie: cookie } })).arrayBuffer()));
    assert.match(revisedPdf.text, /Costo del servizio: € 510,00/);
    assert.doesNotMatch(revisedPdf.text, /mensile|orario/i);
    const customPdfResponse = await fetch(`${base}${revisedData.allegato_preventivo}`, { headers: { Cookie: cookie } });
    const customPdf = await parsePdf(Buffer.from(await customPdfResponse.arrayBuffer()));
    for (const value of ['Preventivo per sgrosso', 'Data offerta:', 'Costo del servizio', 'Lavaggio extra', 'Contatti & Dati Societari']) assert.ok(customPdf.text.includes(value), `PDF personalizzato: ${value}`);
    assert.equal(customPdf.text.includes('Il contratto prevede un periodo di prova'), false);
    const prezzoSenzaSegnaposto = await fetch(`${base}/api/preventivi/generate`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...proformaModificata, testo_corpo: 'Pulizia di sgrosso su richiesta.', ragione_sociale_prospect: 'Cliente prezzo', indirizzo_locali: 'Via Roma 1', servizi_inclusi: 'Sgrosso', costo_mensile: 88, tipo_prezzo: 'Orario' }) });
    assert.equal(prezzoSenzaSegnaposto.status, 201);
    const preventivoConPrezzo = (await prezzoSenzaSegnaposto.json()).data;
    assert.equal(preventivoConPrezzo.numero_preventivo, annoOfferta + '-002');
    const pdfConPrezzo = await parsePdf(Buffer.from(await (await fetch(`${base}${preventivoConPrezzo.allegato_preventivo}`, { headers: { Cookie: cookie } })).arrayBuffer()));
    assert.match(pdfConPrezzo.text, /Costo del servizio orario: € 88,00/);
    assert.equal((await fetch(`${base}/api/preventivi/${preventivoConPrezzo.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${proformeUrl}/${proformaCreata.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}${revisedData.allegato_preventivo}`, { headers: { Cookie: cookie } })).status, 200);
    const generatedQuote = await fetch(`${base}/api/preventivi/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ ragione_sociale_prospect: 'Cliente aggiornato', indirizzo_locali: 'Via Milano 5', servizi_inclusi: 'Pulizia locali', costo_mensile: 250, tipo_prezzo: 'Mensile', appuntamento_id: appointmentId }) });
    assert.equal(generatedQuote.status, 201);
    const generatedQuoteData = (await generatedQuote.json()).data;
    assert.equal(generatedQuoteData.numero_preventivo, annoOfferta + '-003');
    assert.equal(generatedQuoteData.appuntamento_id, appointmentId);
    assert.equal((await fetch(`${base}/api/preventivi/${generatedQuoteData.id}`, { method: 'DELETE' })).status, 401);
    assert.equal((await fetch(`${base}/api/preventivi/inesistente`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/preventivi/${generatedQuoteData.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.id === generatedQuoteData.id), false);
    assert.equal(fs.existsSync(path.join(temporaryDir, generatedQuoteData.allegato_preventivo.slice(1))), false);
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.id === attachedQuote.id), true);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi/${collegati[0].id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await runFunction('modificaImpegnoAgenda', impegnoAppuntamento.id, { ...appuntamentoAgenda, tipoImpegno: 'Ufficio' })).success, false);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.agendaImpegnoId === impegnoAppuntamento.id), false);
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === attachedQuote.id)?.appuntamento_id, null);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...appuntamentoAgenda, data: '2026-10-10', senzaOrario: true, oraInizio: '', oraFine: '' })).success, true);
    const appuntamentoGiornata = (await runFunction('recuperaDatiAgenda', 'D0002', '2026-10-05')).data.find(item => item.tipoImpegno === 'Sopralluogo' && item.data === '2026-10-10');
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.agendaImpegnoId === appuntamentoGiornata.id)?.senzaOrario, 1);
    assert.equal((await runFunction('eliminaImpegnoAgenda', appuntamentoGiornata.id)).success, true);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).some(item => item.agendaImpegnoId === appuntamentoGiornata.id), false);
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...modifica, tipoImpegno: 'Altro' })).success, false);
    const internoDaEsitare = await fetch(`${base}/api/appuntamenti-preventivi`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ dataOra: '2099-02-01T09:00', nominativo: 'Appuntamento interno da esitare', incaricato: 'Mario Esterno', luogo: 'Via Test', note: '' }) });
    assert.equal(internoDaEsitare.status, 201);
    const { id: idInternoDaEsitare } = await internoDaEsitare.json();
    assert.equal((await postMarketing(idInternoDaEsitare, 'esita', { esito: 'Da ricontattare' })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idInternoDaEsitare)?.stato, 'Esitato');
    assert.equal((await postMarketing(idInternoDaEsitare, 'rifissa', { dataOra: '2099-02-02T10:00' })).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idInternoDaEsitare)?.stato, 'Programmato');
    assert.equal((await runFunction('salvaImpegnoAgenda', { ...appuntamentoAgenda, data: '2099-02-03', oraInizio: '11:00', nomeReferente: 'Appuntamento da rifissare' })).success, true);
    const impegnoDaRifissare = (await runFunction('recuperaDatiAgenda', 'D0002', '2099-02-02')).data.find(item => item.tipoImpegno === 'Sopralluogo' && item.data === '2099-02-03');
    const schedaDaRifissare = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.agendaImpegnoId === impegnoDaRifissare.id);
    assert.equal(schedaDaRifissare?.stato, 'Programmato');
    assert.equal((await postMarketing(schedaDaRifissare.id, 'rifissa', { dataOra: '2099-02-04T12:00', inAgenda: true })).status, 200);
    const schedaRifissata = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === schedaDaRifissare.id);
    assert.equal(schedaRifissata.dataOra, '2099-02-04T12:00');
    assert.equal(schedaRifissata.agendaImpegnoId, impegnoDaRifissare.id);
    assert.equal(schedaRifissata.stato, 'Programmato');
    assert.equal((await postMarketing(schedaDaRifissare.id, 'annulla')).status, 200);
    assert.equal((await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === schedaDaRifissare.id)?.stato, 'Annullato');
    const impegnoAnnullato = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.get('SELECT id FROM agenda_caposquadra WHERE id = ?', [impegnoDaRifissare.id], (error, row) => db.close(() => error ? reject(error) : resolve(row)));
    });
    assert.equal(impegnoAnnullato, undefined);
    const saveHours = async data => {
      const current = await runFunction('recuperaOreMensili', data.idDipendente, data.mese, data.anno);
      return runFunction('salvaPresenzeMensili', { ...data, revisione: current.data?.revisione });
    };
    const hoursData = { idDipendente: employeeId, mese: 7, anno: 2026, metodoInserimento: 'Mensile Totale', righe: [{ ore_totali: 5 }] };
    assert.equal((await saveHours(hoursData)).success, true);
    assert.equal((await saveHours({ ...hoursData, righe: [{ ore_totali: 8, idCliente: 'C-INESISTENTE' }] })).success, false);
    assert.equal((await saveHours({ ...hoursData, idDipendente: 'D-INESISTENTE' })).success, false);
    const { righe: omittedRows, ...incompleteHours } = hoursData;
    assert.ok(omittedRows.length);
    assert.equal((await saveHours(incompleteHours)).success, false);
    assert.equal((await saveHours({ ...hoursData, righe: null })).success, false);
    assert.equal((await saveHours({ ...hoursData, mese: '7invalid' })).success, false);
    const savedHours = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.all('SELECT dipendente_id, ore_totali FROM registro_ore WHERE mese = 7 AND anno = 2026', (error, rows) => {
        db.close(() => error ? reject(error) : resolve(rows));
      });
    });
    assert.deepEqual(savedHours, [{ dipendente_id: employeeId, ore_totali: 5 }]);
    // Exercise the actual multipart Excel path, including a zeroed locked column.
    await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.exec("INSERT INTO clienti(id,ragione_sociale,partita_iva) VALUES ('C_XL_LOCK','Cliente XL blindato','XL-LOCK'),('C_XL_OPEN','Cliente XL libero','XL-OPEN');", error => db.close(() => error ? reject(error) : resolve()));
    });
    const xlRow = (idCliente, hours) => ({ idCliente, causale: 'Ordinario', giorni: [hours, ...Array(30).fill(0)] });
    assert.equal((await saveHours({ idDipendente: employeeId, mese: 8, anno: 2026, righe: [xlRow('C_XL_LOCK', 3), xlRow('C_XL_OPEN', 2)] })).success, true);
    await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.exec("INSERT INTO righe_bloccate_elaborati(tipo,mese,anno,soggetto_id,snapshot,bloccata_at) VALUES ('cliente',8,2026,'C_XL_LOCK','{}','2026-09-30T00:00:00.000Z');", error => db.close(() => error ? reject(error) : resolve()));
    });
    const uploadHours = async lockedHours => {
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      const sheet = wb.addWorksheet('Presenze');
      sheet.addRow(['Giorno', 'Cliente XL blindato', 'Cliente XL libero']);
      sheet.addRow([1, lockedHours, 4]);
      const state = (await runFunction('recuperaOreMensili', employeeId, 8, 2026)).data;
      const form = new FormData();
      form.append('dipendente_id', employeeId); form.append('mese', '8'); form.append('anno', '2026');
      form.append('revisione', state.revisione);
      form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'presenze.xlsx');
      return fetch(`${base}/api/excel/carica-presenze`, { method: 'POST', headers: { Cookie: cookie }, body: form });
    };
    assert.equal((await uploadHours(3)).status, 200);
    const importedHours = (await runFunction('recuperaOreMensili', employeeId, 8, 2026)).data;
    assert.deepEqual(importedHours.righe.map(r => [r.idCliente, r.ore_totali]), [['C_XL_LOCK', 3], ['C_XL_OPEN', 4]]);
    assert.equal((await uploadHours(0)).ok, false);
    assert.deepEqual((await runFunction('recuperaOreMensili', employeeId, 8, 2026)).data, importedHours);
    const fixedSchedule = {
      idDipendente: employeeId,
      impegni: [{ giornoSettimana: 'Lunedì', oraInizio: '09:00', oraFine: '12:00', idCliente: null, note: 'Prova rollback' }]
    };
    assert.equal((await runFunction('salvaProgrammaFisso', fixedSchedule)).success, true);
    assert.equal((await runFunction('salvaProgrammaFisso', {
      ...fixedSchedule, impegni: [{ ...fixedSchedule.impegni[0], idCliente: 'C-INESISTENTE' }]
    })).success, false);
    const queryFixture = sql => new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.all(sql, (error, rows) => db.close(() => error ? reject(error) : resolve(rows)));
    });
    assert.deepEqual(await queryFixture('SELECT giorno_settimana, ora_inizio, ora_fine FROM programma_fisso'),
      [{ giorno_settimana: 'Lunedì', ora_inizio: '09:00', ora_fine: '12:00' }]);
    assert.equal((await runFunction('salvaProgrammaFisso', { idDipendente: 'D-INESISTENTE', impegni: [] })).success, false);
    assert.equal((await runFunction('salvaProgrammaFisso', { idDipendente: employeeId })).success, false);
    assert.equal((await runFunction('salvaProgrammaFisso', { ...fixedSchedule, impegni: {} })).success, false);
    assert.equal((await queryFixture('SELECT * FROM programma_fisso')).length, 1);
    assert.equal((await runFunction('salvaProgrammaFisso', { ...fixedSchedule, impegni: [] })).success, true);
    assert.equal((await queryFixture('SELECT * FROM programma_fisso')).length, 0);
    const mutateFixture = sql => new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'));
      db.exec(sql, error => db.close(() => error ? reject(error) : resolve()));
    });
    await mutateFixture("INSERT INTO clienti(id,ragione_sociale,partita_iva) VALUES ('C_TEST','Cliente collaudo','TEST-PIVA');");
    await mutateFixture(`INSERT INTO righe_bloccate_elaborati(tipo,mese,anno,soggetto_id,snapshot,bloccata_at) VALUES ('cliente',9,2026,'C_TEST','{"idCliente":"C_TEST","ragioneSociale":"Cliente collaudo","importoTotale":100}','${new Date().toISOString()}');`);
    const sent = await fetch(`${base}/api/contabilita/fatture/inviata`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ clienteId: 'C_TEST', mese: 9, anno: 2026 })
    });
    assert.equal(sent.status, 200);
    const sentUnlock = await fetch(`${base}/api/elaborati-workflow/cliente/2026/9/righe/C_TEST/sblocca`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{}'
    });
    assert.equal(sentUnlock.status, 400);
    assert.match((await sentUnlock.json()).error, /Fattura inviata/);
    const accounting = await fetch(`${base}/api/contabilita/cliente/2026/9`, { headers: { Cookie: cookie } });
    assert.equal(accounting.status, 200);
    const commissions = await fetch(`${base}/api/contabilita/provvigioni/2026/9`, { headers: { Cookie: cookie } });
    assert.equal(commissions.status, 200, `La rotta provvigioni non deve essere intercettata da /contabilita/:tipo/:anno/:mese: ${await commissions.clone().text()}`);
    assert.deepEqual(await commissions.json(), []);
    const sentRow = (await accounting.json()).find(row => row.idCliente === 'C_TEST');
    assert.ok(sentRow?.fatturaInviataAt);
    assert.deepEqual(sentRow.fatture, []);
    const report = await fetch(`${base}/api/contabilita/pdf/report-clienti/2026/9`, { headers: { Cookie: cookie } });
    assert.equal(report.status, 200);
    assert.match(report.headers.get('content-type'), /application\/pdf/);
    assert.equal(Buffer.from(await report.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    const invoice = { idCliente: 'C_TEST', numeroFattura: 'TEST-1', dataFattura: '2026-09-28', importoImponibile: 100, aliquotaIva: 0 };
    assert.equal((await runFunction('salvaFattura', invoice)).success, true);
    assert.deepEqual(await queryFixture("SELECT aliquota_iva, importo_iva, importo_totale FROM fatture WHERE numero_fattura='TEST-1'"),
      [{ aliquota_iva: 0, importo_iva: 0, importo_totale: 100 }]);
    const invoiceId = (await queryFixture("SELECT id FROM fatture WHERE numero_fattura='TEST-1'"))[0].id;
    for (const invalidAmount of [-1, 0, '', 'abc', '10abc']) {
      assert.equal((await runFunction('registraIncassoServer', invoiceId, '2026-09-28', invalidAmount)).success, false);
    }
    assert.equal((await runFunction('registraIncassoServer', invoiceId, '2026-09-28', 25)).success, true);
    assert.equal((await runFunction('registraIncassoServer', invoiceId, '2026-09-28', 75)).success, true);
    assert.deepEqual(await queryFixture("SELECT importo_pagato,stato_pagamento FROM fatture WHERE numero_fattura='TEST-1'"),
      [{ importo_pagato: 100, stato_pagamento: 'Pagata' }]);
    const postEmail = (url, body) => fetch(`${base}${url}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body)
    });
    assert.equal((await postEmail('/api/emails/send', {})).status, 400);
    assert.equal((await postEmail('/api/emails/sync', {})).status, 400);
    await mutateFixture("INSERT INTO emails(id,data_invio,mittente,destinatario,oggetto,corpo,tipo,cartella,stato) VALUES ('EM_IMAP_TEST','2026-09-28','test@example.invalid','test@example.invalid','Messaggio di prova','Test','incoming','inbox','Ricevuta');");
    assert.equal((await postEmail('/api/configurazione-email', { host: '127.0.0.1', port: 1, user: 'test@example.invalid', pass: '', imap_host: '127.0.0.1', use_smtp_creds: true })).status, 200);
    assert.equal((await postEmail('/api/emails/sync', {})).status, 500);
    assert.equal((await queryFixture("SELECT * FROM emails WHERE id='EM_IMAP_TEST'")).length, 1,
      'Una sincronizzazione fallita non deve cancellare la posta archiviata');
    assert.equal((await runFunction('salvaProroga', { idDipendente: employeeId, nuovaScadenza: '2026-12-31' })).success, true);
    for (const functionName of ['salvaProroga', 'trasformaIndeterminato', 'registraCessazione', 'riattivaDipendenteServer']) {
      assert.equal((await runFunction(functionName, { idDipendente: 'D-INESISTENTE', nuovaScadenza: '2027-01-31' })).success, false);
    }
    const contractState = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(path.join(temporaryDir, 'gestionale.db'), sqlite3.OPEN_READONLY);
      db.get('SELECT COUNT(*) AS count FROM proroghe_contratti', (error, proroghe) => {
        if (error) return db.close(() => reject(error));
        db.get('SELECT scadenza FROM dipendenti WHERE id = ?', [employeeId], (dateError, dipendente) => {
          if (dateError) return db.close(() => reject(dateError));
          db.get('SELECT COUNT(*) AS count FROM log_attivita WHERE descrizione LIKE ?', ['%D-INESISTENTE%'], (logError, logs) => {
            db.close(() => logError ? reject(logError) : resolve({ proroghe: proroghe.count, scadenza: dipendente.scadenza, invalidLogs: logs.count }));
          });
        });
      });
    });
    assert.deepEqual(contractState, { proroghe: 1, scadenza: '2026-12-31', invalidLogs: 0 });
    fs.mkdirSync(path.join(temporaryDir, 'uploads', 'doc'), { recursive: true });
    fs.writeFileSync(path.join(temporaryDir, 'uploads', 'doc', 'email_test.pdf'), 'contenuto di prova');
    const linkUrl = `${base}/api/dipendenti/${employeeId}/collega-allegato`;
    const linkHeaders = { 'Content-Type': 'application/json', Cookie: cookie };
    const linkBody = { localName: 'email_test.pdf', tipo_documento: 'cv' };
    const firstLink = await fetch(linkUrl, { method: 'POST', headers: linkHeaders, body: JSON.stringify(linkBody) });
    assert.equal(firstLink.status, 200);
    assert.equal((await firstLink.json()).success, true);
    assert.equal((await fetch(`${base}/uploads/${employeeId}/email_email_test.pdf`, { headers: { Cookie: cookie } })).status, 200);
    assert.equal((await fetch(linkUrl, { method: 'POST', headers: linkHeaders, body: JSON.stringify(linkBody) })).status, 409);
    assert.equal((await fetch(linkUrl, { method: 'POST', headers: linkHeaders, body: JSON.stringify({ ...linkBody, overwrite: true }) })).status, 200);
    assert.equal((await fetch(linkUrl, { method: 'POST', headers: linkHeaders, body: JSON.stringify({ ...linkBody, localName: '../db' }) })).status, 400);

    const uploadFile = async (filename, contents) => {
      const form = new FormData();
      form.append('idDipendente', employeeId);
      form.append('file', new Blob([contents]), filename);
      return fetch(`${base}/api/upload`, { method: 'POST', headers: { Cookie: cookie }, body: form });
    };
    const firstUpload = await uploadFile('documento.pdf', 'prova');
    const firstPath = (await firstUpload.json()).path;
    assert.equal(firstUpload.status, 200);
    const secondUpload = await uploadFile('documento.pdf', 'altra prova');
    const secondPath = (await secondUpload.json()).path;
    assert.equal(secondUpload.status, 200);
    assert.notEqual(firstPath, secondPath);
    assert.equal(fs.readFileSync(path.join(temporaryDir, firstPath), 'utf8'), 'prova');
    const lateOwner = new FormData();
    lateOwner.append('file', new Blob(['ordine multipart inverso']), 'late.pdf');
    lateOwner.append('idDipendente', employeeId);
    const lateResponse = await fetch(`${base}/api/upload`, {method:'POST',headers:{Cookie:cookie},body:lateOwner});
    assert.equal(lateResponse.status,200);
    const latePath=(await lateResponse.json()).path;
    assert.ok(latePath.startsWith(`uploads/${employeeId}/`));
    assert.equal(fs.readFileSync(path.join(temporaryDir,latePath),'utf8'),'ordine multipart inverso');
    assert.equal((await fetch(`${base}/${latePath}`,{headers:{Cookie:cookie}})).status,200);
    const warehouseForm=new FormData();
    warehouseForm.append('nome','Attrezzatura sintetica');
    warehouseForm.append('foto',new Blob(['immagine sintetica']),'test.png');
    const warehouseResponse=await fetch(`${base}/api/magazzino`,{method:'POST',headers:{Cookie:cookie},body:warehouseForm});
    assert.equal(warehouseResponse.status,200);
    const warehouseId=(await warehouseResponse.json()).id;
    const warehouseList=await (await fetch(`${base}/api/magazzino`,{headers:{Cookie:cookie}})).json();
    const warehouseFile=warehouseList.find(item=>item.id===warehouseId).foto[0];
    assert.ok(warehouseFile.startsWith('/uploads/magazzino/'));
    assert.equal((await fetch(`${base}${warehouseFile}`,{headers:{Cookie:cookie}})).status,200);
    await mutateFixture("INSERT INTO clienti(id,ragione_sociale,partita_iva) VALUES ('C_FILES','Cliente allegati','FILES-PIVA');");
    fs.mkdirSync(path.join(temporaryDir,'uploads','C_FILES'),{recursive:true});
    fs.writeFileSync(path.join(temporaryDir,'uploads','C_FILES','contratto.pdf'),'documento da conservare');
    assert.equal((await runFunction('eliminaCliente','C_FILES')).data.cestinato,true);
    assert.equal(fs.readFileSync(path.join(temporaryDir,'uploads','C_FILES','contratto.pdf'),'utf8'),'documento da conservare');
    assert.equal((await uploadFile('pagina.html', '<script>test</script>')).status, 415);
    assert.equal((await uploadFile('grande.pdf', Buffer.alloc(11 * 1024 * 1024))).status, 413);
    const wrongPayroll = new FormData();
    wrongPayroll.append('files', new Blob(['test']), 'non-pdf.html');
    assert.equal((await fetch(`${base}/api/buste-paga/upload`, {
      method: 'POST', headers: { Cookie: cookie }, body: wrongPayroll
    })).status, 415);
    const wrongExcel = new FormData();
    wrongExcel.append('file', new Blob(['test']), 'non-excel.html');
    assert.equal((await fetch(`${base}/api/excel/carica-presenze`, {
      method: 'POST', headers: { Cookie: cookie }, body: wrongExcel
    })).status, 415);

    const noReset = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ functionName: 'resetDatabaseForTest', args: [] })
    });
    assert.equal((await noReset.json()).success, false);
    for (const functionName of ['riparaDatabaseClienti', 'registraAttivita']) {
      const unavailable = await fetch(`${base}/api/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ functionName, args: [] })
      });
      assert.equal((await unavailable.json()).success, false);
    }
    const traversal = await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ functionName: 'prendiHtmlContenutoInApp', args: ['../db'] })
    });
    assert.equal(traversal.status, 400);
    assert.equal((await fetch(`${base}/api/backup-db`, { headers: { Cookie: cookie }, method: 'HEAD' })).status, 200);
    assert.equal((await fetch(`${base}/api/health`, { headers: { Cookie: cookie } })).status, 200);
    const backupResponse = await fetch(`${base}/api/backup-db`, { headers: { Cookie: cookie } });
    assert.equal(backupResponse.status, 200);
    const downloadedBackupPath = path.join(temporaryDir, 'downloaded-backup.db');
    fs.writeFileSync(downloadedBackupPath, Buffer.from(await backupResponse.arrayBuffer()));
    const downloadedBackup = await new Promise((resolve, reject) => {
      const db = new sqlite3.Database(downloadedBackupPath, sqlite3.OPEN_READONLY);
      db.get('PRAGMA integrity_check', (error, row) => {
        if (error) return db.close(() => reject(error));
        db.get('SELECT COUNT(*) AS count FROM dipendenti WHERE id = ?', [employeeId], (countError, countRow) => {
          db.close(() => countError ? reject(countError) : resolve({ integrity: row.integrity_check, count: countRow.count }));
        });
      });
    });
    assert.deepEqual(downloadedBackup, { integrity: 'ok', count: 1 });
    const excelBackup = await fetch(`${base}/api/backup-excel`, { headers: { Cookie: cookie } });
    assert.equal(excelBackup.status, 200);
    const workbook = new (require('exceljs').Workbook)();
    await workbook.xlsx.load(Buffer.from(await excelBackup.arrayBuffer()));
    assert.ok(workbook.getWorksheet('clienti').actualRowCount > 1);
    for (const name of ['auth_users','auth_sessions','configurazioni','configurazione_email','public_links','emails']) {
      assert.equal(workbook.getWorksheet(name), undefined);
    }
    assert.ok(!workbook.getWorksheet('dipendenti').getRow(1).values.includes('iban'));
    await mutateFixture("INSERT INTO appuntamenti_preventivi(data_ora,nominativo,origine_pubblica,stato,tag_commerciale) VALUES ('2099-01-03T11:00','Scheda transazione',1,'Programmato','In trattativa')");
    const testAppointment = (await queryFixture("SELECT id FROM appuntamenti_preventivi WHERE nominativo='Scheda transazione'"))[0].id;
    const feedUrl = `${base}/api/public/appuntamenti/${tokenInserimento}?page=1&q=transazione`;
    const feed = await fetch(feedUrl).then(r => r.json());
    assert.equal(feed.appuntamenti.length, 1);
    assert.ok(feed.revision);
    const poll = () => fetch(feedUrl + '&revision=' + feed.revision);
    assert.equal((await poll()).status, 204);
    const changeTag = () => fetch(`${base}/api/appuntamenti-preventivi/${testAppointment}/tag-commerciale`, {
      method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tagCommerciale: 'CONTRATTUALIZZATO' })
    });
    await mutateFixture("CREATE TRIGGER fail_alert BEFORE INSERT ON public_appointment_notifications BEGIN SELECT RAISE(ABORT,'Errore di prova'); END;");
    assert.equal((await changeTag()).status, 400);
    await mutateFixture('DROP TRIGGER fail_alert');
    assert.equal((await fetch(feedUrl).then(r => r.json())).appuntamenti[0].tagCommerciale, 'In trattativa');
    assert.equal((await changeTag()).status, 200);
    assert.equal((await changeTag()).status, 200);
    const changedFeed = await (await poll()).json();
    assert.equal(changedFeed.appuntamenti[0].tagCommerciale, 'CONTRATTUALIZZATO');
    assert.equal(changedFeed.notifiche.filter(item => item.appuntamentoId === testAppointment).length, 1);
    await mutateFixture(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 29)
      INSERT INTO appuntamenti_preventivi(data_ora,nominativo,origine_pubblica,stato)
      SELECT '2099-03-01T10:00', 'SchedaPag ' || i, 1, 'Programmato' FROM n`);
    const pageUrl = `${base}/api/public/appuntamenti/${tokenInserimento}?view=aperti&q=schedapag&page=`;
    const pages = await Promise.all([1, 2].map(n => fetch(pageUrl + n).then(r => r.json())));
    assert.deepEqual(pages.map(page => page.appuntamenti.length), [25, 4]);
    assert.deepEqual(pages.map(page => page.hasMore), [true, false]);
    assert.equal(new Set(pages.flatMap(page => page.appuntamenti.map(item => item.id))).size, 29);

    const fullUrl = base + '/api/backup-completo';
    assert.equal((await fetch(fullUrl)).status, 401);
    const full = await fetch(fullUrl, { headers: { Cookie: cookie } });
    assert.equal(full.status, 200);
    const archive = await JSZip.loadAsync(await full.arrayBuffer(), { checkCRC32: true });
    const manifest = JSON.parse(await archive.file('manifest.json').async('string'));
    assert.ok(archive.file('gestionale.db'));
    assert.equal(await archive.file('uploads/C_FILES/contratto.pdf').async('string'), 'documento da conservare');
    const restoreDir = path.join(temporaryDir, 'ripristino');
    for (const entry of manifest.files) {
      const buffer = await archive.file(entry.name).async('nodebuffer');
      const targetFile = path.join(restoreDir, entry.name);
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, buffer);
      assert.equal(buffer.length, entry.bytes);
      assert.equal(crypto.createHash('sha256').update(buffer).digest('hex'), entry.sha256);
    }
    fs.writeFileSync(path.join(restoreDir, 'manifest.json'), JSON.stringify(manifest));
    const { verifyRestore } = require('../backup_system');
    assert.equal(await verifyRestore(restoreDir), manifest.files.length - 1);
    fs.appendFileSync(path.join(restoreDir, 'uploads/C_FILES/contratto.pdf'), 'alterazione di prova');
    await assert.rejects(verifyRestore(restoreDir), /alterato/);
    assert.equal((await fetch(base + '/livez')).status, 200);
    await mutateFixture('ALTER TABLE clienti RENAME TO clienti_offline');
    assert.equal((await fetch(base + '/healthz')).status, 503);
    assert.equal((await fetch(base + '/livez')).status, 200);
    await mutateFixture('ALTER TABLE clienti_offline RENAME TO clienti');
    assert.equal((await fetch(base + '/healthz')).status, 200);

    const operatorPassword = crypto.randomBytes(24).toString('hex');
    const createOperator = await fetch(`${base}/api/auth/users`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ email: 'operator@example.invalid', password: operatorPassword, role: 'user' })
    });
    assert.equal(createOperator.status, 201);
    const operatorLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'operator@example.invalid', password: operatorPassword })
    });
    assert.equal(operatorLogin.status, 200);
    const operatorCookie = operatorLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(operatorCookie);
    const themeUrl = base + '/api/tema-natalizio';
    const getTheme = session => fetch(themeUrl, { headers: { Cookie: session } }).then(r => r.json());
    const setTheme = (session, attivo) => fetch(themeUrl, {
      method: 'PUT', headers: { Cookie: session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ attivo })
    });
    assert.equal((await fetch(themeUrl)).status, 401);
    assert.deepEqual(await getTheme(cookie), { attivo: true });
    assert.equal((await setTheme(operatorCookie, false)).status, 403);
    assert.equal((await setTheme(cookie, 'false')).status, 400);
    assert.equal((await setTheme(cookie, false)).status, 200);
    assert.deepEqual(await getTheme(operatorCookie), { attivo: false });
    assert.equal((await setTheme(cookie, true)).status, 200);
    assert.deepEqual(await getTheme(cookie), { attivo: true });

    const assertNoAppointmentAlerts = async headers => {
      const me = await fetch(`${base}/api/auth/me`, { headers });
      assert.equal(me.status, 200);
      assert.equal((await me.json()).isPrimaryAccount, false);
      assert.equal((await fetch(notificationUrl, { headers })).status, 403);
      assert.equal((await fetch(`${notificationUrl}/${notificaRifissa.id}/letto`, { method: 'POST', headers })).status, 403);
    };
    await assertNoAppointmentAlerts({ Cookie: operatorCookie });
    assert.equal((await fetch(fullUrl, { headers: { Cookie: operatorCookie } })).status, 403);
    const adminCredentials = { email: 'second-admin@example.invalid', password: crypto.randomBytes(24).toString('hex') };
    const secondAdmin = await fetch(`${base}/api/auth/users`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ...adminCredentials, role: 'admin', isPrimaryAccount: true })
    });
    assert.equal(secondAdmin.status, 201);
    const secondAdminLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(adminCredentials)
    });
    assert.equal(secondAdminLogin.status, 200);
    assert.equal((await secondAdminLogin.json()).isPrimaryAccount, false);
    await assertNoAppointmentAlerts({ Cookie: secondAdminLogin.headers.get('set-cookie').split(';')[0] });
    const owner = await fetch(base + '/api/auth/me', { headers: { Cookie: cookie } }).then(r => r.json());
    const secondaryHeaders = { Cookie: secondAdminLogin.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json' };
    for (const [method, suffix, body] of [['DELETE', '', {}], ['PATCH', '/active', { active: false }], ['PUT', '/password', { password: adminCredentials.password }]]) {
      const response = await fetch(base + '/api/auth/users/' + owner.id + suffix, { method, headers: secondaryHeaders, body: JSON.stringify(body) });
      assert.equal(response.status, 403);
    }
    const accountingPassword = crypto.randomBytes(24).toString('hex');
    assert.equal((await fetch(`${base}/api/auth/users`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ email: 'accounting@example.invalid', password: accountingPassword, role: 'contabilita' }) })).status, 201);
    const accountingLogin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'accounting@example.invalid', password: accountingPassword }) });
    assert.equal(accountingLogin.status, 200);
    const accountingCookie = accountingLogin.headers.get('set-cookie')?.split(';')[0];
    const accountingHeaders = { Cookie: accountingCookie };
    const accountingUser = await accountingLogin.json();
    assert.equal(accountingUser.accesso_gestionale, false);
    await assertNoAppointmentAlerts(accountingHeaders);
    for (const endpoint of [
      '/api/contabilita/cliente/2026/9',
      '/api/contabilita/cliente/2026/9/mancanti',
      '/api/servizi-extra/2026/9/gruppi',
      '/api/servizi-extra/2026/9/fatture-aruba',
      '/api/servizi-extra-note-credito-aruba'
    ]) {
      const adminResponse = await fetch(`${base}${endpoint}`, { headers: { Cookie: cookie } });
      const accountingResponse = await fetch(`${base}${endpoint}`, { headers: accountingHeaders });
      assert.equal(accountingResponse.status, 200, `${endpoint}: ${await accountingResponse.clone().text()}`);
      assert.deepEqual(await accountingResponse.json(), await adminResponse.json(), `${endpoint}: dati diversi per ruolo`);
    }
    assert.equal((await fetch(`${base}/api/servizi-extra/2026/9`, { headers: accountingHeaders })).status, 403);
    assert.equal((await fetch(`${base}/api/servizi-extra`, { method: 'POST', headers: { ...accountingHeaders, 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
    const receipts = await fetch(`${base}/api/contabilita/incassi-insoluti`, { headers: { Cookie: accountingCookie } });
    assert.equal(receipts.status, 200);
    assert.ok(Array.isArray((await receipts.json()).fatture));
    const historicalZip = new JSZip();
    historicalZip.file('XML/storica.xml', `<?xml version="1.0"?><FatturaElettronica><FatturaElettronicaHeader>
      <CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>15989811003</IdCodice></IdFiscaleIVA></DatiAnagrafici></CedentePrestatore>
      <CessionarioCommittente><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>43210987654</IdCodice></IdFiscaleIVA><Anagrafica><Denominazione>Cliente storico insoluto</Denominazione></Anagrafica></DatiAnagrafici></CessionarioCommittente>
      </FatturaElettronicaHeader><FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Numero>STOR 991/26</Numero><Data>2026-04-01</Data><ImportoTotaleDocumento>122.00</ImportoTotaleDocumento></DatiGeneraliDocumento></DatiGenerali>
      <DatiBeniServizi><DatiRiepilogo><ImponibileImporto>100.00</ImponibileImporto><Imposta>22.00</Imposta></DatiRiepilogo></DatiBeniServizi>
      <DatiPagamento><DettaglioPagamento><DataScadenzaPagamento>2026-05-31</DataScadenzaPagamento></DettaglioPagamento></DatiPagamento></FatturaElettronicaBody></FatturaElettronica>`);
    historicalZip.file('PDF/storica.xml - STOR 991_26.pdf', Buffer.from('%PDF-1.4\nexample'));
    const historicalBuffer = await historicalZip.generateAsync({ type: 'nodebuffer' });
    const historicalForm = () => { const form = new FormData(); form.append('zip', new Blob([historicalBuffer], { type: 'application/zip' }), 'storiche.zip'); return form; };
    const historicalPreviewResponse = await fetch(`${base}/api/contabilita/incassi-insoluti/storiche/anteprima`,
      { method: 'POST', headers: accountingHeaders, body: historicalForm() });
    assert.equal(historicalPreviewResponse.status, 200, await historicalPreviewResponse.clone().text());
    const historicalPreview = await historicalPreviewResponse.json();
    assert.equal(historicalPreview.fatture[0].stato, 'pronta');
    const historicalConfirmForm = historicalForm();
    historicalConfirmForm.append('selected', JSON.stringify([{ id: historicalPreview.fatture[0].id }]));
    const historicalConfirm = await fetch(`${base}/api/contabilita/incassi-insoluti/storiche/conferma`,
      { method: 'POST', headers: accountingHeaders, body: historicalConfirmForm });
    assert.equal(historicalConfirm.status, 200, await historicalConfirm.clone().text());
    assert.equal((await historicalConfirm.json()).importate, 1);
    const historicalRows = await fetch(`${base}/api/contabilita/incassi-insoluti`, { headers: accountingHeaders }).then(response => response.json());
    const historicalRow = historicalRows.fatture.find(row => row.numero === 'STOR 991/26');
    assert.equal(historicalRow.stato, 'Insoluta');
    assert.equal(historicalRow.scadenza, '2026-05-31');
    assert.equal((await fetch(`${base}${historicalRow.pdfUrl}`, { headers: accountingHeaders })).status, 200);
    const historicalReminder = await fetch(`${base}/api/contabilita/incassi-insoluti/${historicalRow.id}/sollecito`,
      { headers: accountingHeaders }).then(response => response.json());
    assert.equal(historicalReminder.fatture.find(row => row.id === historicalRow.id)?.allegabile, true);
    const historicalPayment = await fetch(`${base}/api/contabilita/incassi-insoluti/${historicalRow.id}/incassi`, {
      method: 'POST', headers: { ...accountingHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: historicalRows.oggi, importo: '20.00', idempotencyKey: crypto.randomUUID() })
    });
    assert.equal(historicalPayment.status, 200, await historicalPayment.clone().text());
    const afterHistoricalPayment = await fetch(`${base}/api/contabilita/incassi-insoluti`,
      { headers: accountingHeaders }).then(response => response.json());
    assert.equal(afterHistoricalPayment.fatture.find(row => row.id === historicalRow.id).residuo, 102);
    const duplicatePreviewForm = historicalForm();
    const duplicatePreview = await fetch(`${base}/api/contabilita/incassi-insoluti/storiche/anteprima`,
      { method: 'POST', headers: accountingHeaders, body: duplicatePreviewForm }).then(response => response.json());
    assert.equal(duplicatePreview.fatture[0].stato, 'presente');
    assert.equal((await fetch(`${base}/api/contabilita/dipendenti/anagrafica`, { headers: { Cookie: accountingCookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/buste-paga/mese?mese=4&anno=2026`, { headers: { Cookie: accountingCookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/buste-paga/nessuna`, { method: 'DELETE', headers: { Cookie: accountingCookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/buste-paga/mese/2026/4`, { method: 'DELETE', headers: { Cookie: accountingCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/contabilita/consulente/pdf/2026/4`, { headers: { Cookie: accountingCookie } })).status, 200);
    for (const [tipo, count] of [['cliente', 2], ['dipendente', 3]]) {
      for (let section = 0; section < count; section++) {
        const prefix = `${base}/api/contabilita/tabella/${tipo}/${section}/2026/4`;
        const pdf = await fetch(`${prefix}.pdf`, { headers: { Cookie: accountingCookie } });
        assert.equal(pdf.status, 200, `${tipo} ${section}: ${await pdf.clone().text()}`);
        assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
        const xlsx = await fetch(`${prefix}.xlsx`, { headers: { Cookie: accountingCookie } });
        assert.equal(xlsx.status, 200, `${tipo} ${section}: ${await xlsx.clone().text()}`);
        assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
        const ExcelJS = require('exceljs');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(Buffer.from(await xlsx.arrayBuffer()));
        const sheet = workbook.worksheets[0];
        assert.equal(sheet.getCell('A1').value, 'Aprile 2026');
        assert.ok(sheet.getColumn(1).width > 20);
        const headers = sheet.getRow(2).values.slice(1);
        assert.ok(!headers.includes('Azioni'));
        if (tipo === 'dipendente' && section === 2) assert.equal(headers.at(-1), 'Stato');
      }
    }
    assert.equal((await fetch(`${base}/api/preventivi`, { headers: { Cookie: accountingCookie } })).status, 403);
    const setGestionale = (sessionCookie, accesso_gestionale) => fetch(
      `${base}/api/auth/users/${accountingUser.id}/accesso-gestionale`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ accesso_gestionale })
      });
    const elencoClientiGestionale = () => fetch(`${base}/api/run`, {
      method: 'POST', headers: { ...accountingHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ functionName: 'recuperaClientiAttivi', args: [] })
    });
    const accountingMe = () => fetch(`${base}/api/auth/me`, { headers: accountingHeaders }).then(response => response.json());
    assert.equal((await elencoClientiGestionale()).status, 403);
    assert.equal((await setGestionale(accountingCookie, true)).status, 403);
    assert.equal((await setGestionale(operatorCookie, true)).status, 403);
    assert.equal((await setGestionale(cookie, 'false')).status, 400);
    assert.equal((await setGestionale(cookie, true)).ok, true);
    const abilitato = await accountingMe();
    assert.equal(abilitato.role, 'contabilita');
    assert.equal(abilitato.accesso_gestionale, true);
    await assertNoAppointmentAlerts(accountingHeaders);
    const primaryUnread = await fetch(notificationUrl, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.ok(primaryUnread.some(item => item.id === notificaRifissa.id), 'L’avviso deve restare da leggere per il principale');
    const clientiGestionali = await elencoClientiGestionale();
    assert.equal(clientiGestionali.status, 200);
    assert.equal((await clientiGestionali.json()).success, true);
    assert.equal((await fetch(`${base}/api/auth/users`, { headers: accountingHeaders })).status, 403);
    assert.equal((await fetch(`${base}/api/backup-db`, { method: 'HEAD', headers: accountingHeaders })).status, 403);
    assert.equal((await setGestionale(cookie, false)).ok, true);
    assert.equal((await accountingMe()).accesso_gestionale, false);
    assert.equal((await elencoClientiGestionale()).status, 403);
    assert.equal((await fetch(`${base}/api/contabilita/cliente/2026/9/mancanti`, { headers: accountingHeaders })).status, 200);
    const creazioneConAccesso = await fetch(`${base}/api/auth/users`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ email: 'accounting-enabled@example.invalid', password: accountingPassword,
        role: 'contabilita', accesso_gestionale: true })
    });
    assert.equal(creazioneConAccesso.status, 201);
    const nuovoContabile = await creazioneConAccesso.json();
    assert.equal(nuovoContabile.accesso_gestionale, true);
    const utenti = await fetch(`${base}/api/auth/users`, { headers: { Cookie: cookie } }).then(response => response.json());
    assert.equal(utenti.find(user => user.id === nuovoContabile.id)?.accesso_gestionale, true);
    assert.equal((await fetch(`${base}/api/backup-db`, { headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/backup-excel`, { headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/health`, { headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/configurazione-email`, { headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/ai/settings`, { headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/run`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: operatorCookie },
      body: JSON.stringify({ functionName: 'svuotaLogSistema', args: [] })
    })).status, 403);

    const adminId = (await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } }).then(response => response.json())).id;
    assert.equal((await fetch(`${base}/api/auth/users/${adminId}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 400);
    const operatorId = (await fetch(`${base}/api/auth/users`, { headers: { Cookie: cookie } }).then(response => response.json())).find(user => user.email === 'operator@example.invalid').id;
    assert.equal((await fetch(`${base}/api/auth/users/${operatorId}`, { method: 'DELETE', headers: { Cookie: operatorCookie } })).status, 403);
    assert.equal((await fetch(`${base}/api/auth/users/${operatorId}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: operatorCookie } })).status, 401);
    assert.equal((await fetch(`${base}/api/auth/users`, { headers: { Cookie: cookie } }).then(response => response.json())).some(user => user.id === operatorId), false);

    const crossOrigin = await fetch(`${base}/api/auth/logout`, {
      method: 'POST', headers: { Cookie: cookie, Origin: 'https://example.invalid' }
    });
    assert.equal(crossOrigin.status, 403);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } })).status, 200);
    const senzaEmail = new FormData();
    senzaEmail.append('dataOra', '2026-10-15T09:30');
    senzaEmail.append('nominativo', 'Cliente senza email');
    senzaEmail.append('referente', 'Referente presente');
    senzaEmail.append('telefono', '333 555 1111');
    const invioSenzaEmail = await fetch(`${base}/api/public/appuntamenti/${tokenInserimento}`, { method: 'POST', body: senzaEmail });
    assert.equal(invioSenzaEmail.status, 201);
    const { id: idSenzaEmail } = await invioSenzaEmail.json();
    const salvatoSenzaEmail = (await fetch(`${base}/api/appuntamenti-preventivi`, { headers: { Cookie: cookie } }).then(response => response.json())).find(item => item.id === idSenzaEmail);
    assert.equal(salvatoSenzaEmail?.email, '');
    assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } })).status, 401);
  } finally {
    if (child) {
      child.kill();
      await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
    }
    fs.rmSync(temporaryDir, { recursive: true, force: true });
  }
});
