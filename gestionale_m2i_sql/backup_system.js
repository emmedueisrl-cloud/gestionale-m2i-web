const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const archiver = require('archiver');
const sqlite3 = require('sqlite3');

// Solo colonne operative: nuove tabelle o campi non entrano mai automaticamente in Excel.
const exportsByTable = {
  clienti: ['id','ragione_sociale','partita_iva','citta','attivo','tipo_rapporto','data_firma_contratto','scadenza_contratto','data_cessazione'],
  dipendenti: ['id','cognome','nome','ruolo','mansione','stato','data_assunzione','scadenza','data_cessazione'],
  registro_ore: ['id','mese','anno','dipendente_id','cliente_id',...Array.from({ length: 31 }, (_, i) => 'giorno_' + (i + 1))],
  fatture: ['id','numero_fattura','data_fattura','cliente_id','importo_imponibile','importo_iva','importo_totale','stato_pagamento','data_scadenza','data_pagamento','importo_pagato'],
  fatture_aruba_elaborati: ['id','cliente_id','numero_fattura','data_fattura','importo_totale','mese','anno'],
  incassi_fatture_aruba: ['id','registrazione_id','data_incasso','importo_cent','annullato_at'],
  appuntamenti_preventivi: ['id','data_ora','nominativo','incaricato','stato','tag_commerciale']
};
async function exportExcel(db, res) {
  const ExcelJS = require('exceljs');
  const book = new ExcelJS.Workbook();
  await db.transaction(async trx => {
    for (const [table, columns] of Object.entries(exportsByTable)) {
      const available = await trx(table).columnInfo();
      if (!Object.keys(available).length) continue;
      const fields = columns.filter(key => Object.hasOwn(available, key));
      if (!fields.length) continue;
      const sheet = book.addWorksheet(table);
      sheet.columns = fields.map(key => ({ key, header: key, width: 21 }));
      sheet.getRow(1).font = { bold: true };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.addRows(await trx(table).select(fields));
    }
  });
  res.setHeader('Cache-Control', 'private, no-store');
  res.attachment('dati_aziendali_' + Date.now() + '.xlsx');
  await book.xlsx.write(res);
  res.end();
}

const roots = ['uploads', '.payroll-staging', '.payroll-trash', '.attachment-trash', 'unilav-bozze'];
async function inventory(root) {
  const files = [];
  async function walk(relative, optional = false) {
    const file = path.join(root, relative);
    const stat = await fs.promises.lstat(file).catch(err => {
      if (optional && err.code === 'ENOENT') return null;
      throw err;
    });
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new Error('Collegamento non ammesso nel backup.');
    if (stat.isDirectory()) {
      for (const name of (await fs.promises.readdir(file)).sort()) await walk(relative + '/' + name);
    } else if (stat.isFile()) {
      files.push({ name: relative, bytes: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs, inode: stat.ino });
    } else throw new Error('File speciale non ammesso nel backup.');
  }
  for (const name of roots) await walk(name, true);
  return files;
}

async function checkDatabase(file) {
  const db = await new Promise((resolve, reject) => {
    const conn = new sqlite3.Database(file, sqlite3.OPEN_READONLY, err => err ? reject(err) : resolve(conn));
  });
  try {
    const row = await new Promise((resolve, reject) => db.get('PRAGMA integrity_check', (err, result) => err ? reject(err) : resolve(result)));
    if (row?.integrity_check !== 'ok') throw new Error('Controllo integrità SQLite fallito.');
  } finally { await new Promise(resolve => db.close(resolve)); }
}

async function makeArchive(db, root, dir) {
  const before = await inventory(root);
  const snapshot = path.join(dir, 'gestionale.db');
  await db.raw('VACUUM INTO ?', [snapshot]);
  await checkDatabase(snapshot);
  const archive = path.join(dir, 'backup.zip');
  const zip = archiver('zip', { zlib: { level: 1 }, forceZip64: true });
  zip.on('warning', err => zip.destroy(err));
  const writing = pipeline(zip, fs.createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
  writing.catch(() => {}); // Gestito anche in caso di errore durante la lettura dei file.
  const manifest = { createdAt: new Date().toISOString(), files: [] };
  try {
    for (const name of ['gestionale.db', ...before.map(item => item.name)]) {
      const file = name === 'gestionale.db' ? snapshot : path.join(root, name);
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      const input = require('node:stream').Readable.from((async function* () {
        for await (const chunk of fs.createReadStream(file)) {
          bytes += chunk.length;
          hash.update(chunk);
          yield chunk;
        }
      })(), { objectMode: false });
      await new Promise((resolve, reject) => {
        const cleanup = () => { zip.off('error', fail); zip.off('entry', done); };
        function fail(err) { cleanup(); input.destroy(); reject(err); }
        function done() { cleanup(); resolve(); }
        if (zip.destroyed) return fail(new Error('Scrittura archivio interrotta.'));
        input.once('error', fail);
        zip.once('error', fail);
        zip.once('entry', done);
        zip.append(input, { name });
      });
      manifest.files.push({ name, bytes, sha256: hash.digest('hex') });
    }
    if (JSON.stringify(before) !== JSON.stringify(await inventory(root))) throw new Error('Allegati modificati durante il backup.');
    zip.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    zip.append('Archivio riservato. Conservare cifrato fuori dal servizio.\n' +
      'Estrarre in una cartella vuota separata, senza sovrascrivere il gestionale.\n' +
      'Dalla cartella del backend eseguire node backup_system.js "cartella estratta".\n' +
      'Verificare anche alcuni documenti e i conteggi in un ambiente isolato.\n' +
      'Per il ripristino fermare il servizio e conservare prima una copia della situazione attuale.\n' +
      'Ripristinare database e cartelle insieme su un volume pulito, senza vecchi file WAL o SHM.\n' +
      'Revocare le sessioni ripristinate e verificare le impostazioni prima della riapertura.\n',
      { name: 'LEGGIMI.txt' });
    await Promise.all([zip.finalize(), writing]);
    return archive;
  } catch (error) {
    zip.destroy(error);
    await writing.catch(() => {});
    throw error;
  }
}

function completeBackup(db, root) {
  let busy = false;
  return async (req, res) => {
    if (busy) return res.status(409).send('Backup già in corso. Riprova tra poco.');
    busy = true;
    let dir;
    try {
      dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'm2i-full-'));
      const archive = await makeArchive(db, root, dir);
      if (res.destroyed) return;
      res.setHeader('Cache-Control', 'private, no-store');
      await new Promise((resolve, reject) => res.download(archive, 'M2I_completo_' + Date.now() + '.zip', err => err ? reject(err) : resolve()));
    } catch (error) {
      console.error('[BACKUP]', error.message);
      if (!res.headersSent && !res.destroyed) res.status(500).send('Backup non completato. Riprova con gli allegati fermi e verifica lo spazio libero.');
      else if (!res.writableEnded) res.destroy();
    } finally {
      busy = false;
      if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(err => console.error('[BACKUP] Pulizia:', err.message));
    }
  };
}
// Verifica offline da una cartella estratta, senza aprire il database in scrittura.
async function verifyRestore(root) {
  const manifest = JSON.parse(await fs.promises.readFile(path.join(root, 'manifest.json'), 'utf8'));
  const files = await inventory(root);
  const expected = new Set(['gestionale.db', ...files.map(item => item.name)]);
  for (const entry of manifest.files) {
    if (!expected.delete(entry.name)) throw new Error('File mancante o duplicato nel ripristino.');
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    for await (const chunk of fs.createReadStream(path.join(root, entry.name))) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    if (hash.digest('hex') !== entry.sha256 || bytes !== entry.bytes) throw new Error('Contenuto alterato nel ripristino.');
  }
  if (expected.size) throw new Error('Inventario incompleto.');
  await checkDatabase(path.join(root, 'gestionale.db'));
  return files.length;
}
if (require.main === module) {
  if (!process.argv[2]) throw new Error('Specifica la cartella estratta dal backup.');
  verifyRestore(path.resolve(process.argv[2])).then(count => console.log('Database integro. File verificati:', count))
    .catch(error => { console.error('Verifica fallita:', error.message); process.exitCode = 1; });
}
module.exports = { exportExcel, completeBackup, makeArchive, checkDatabase, verifyRestore };
