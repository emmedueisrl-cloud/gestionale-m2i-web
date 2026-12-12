const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const { deliver } = require('../mail_delivery');
const { dailyJobs, readiness } = require('../operational_checks');

test('manutenzione: un errore non blocca gli altri lavori e si riprova solo quello fallito', async () => {
  let day = new Date('2026-12-01T22:45:00Z');
  let first = 0, second = 0, logs = 0;
  const jobs = dailyJobs({
    taskA: async () => { if (!first++) throw new Error('test'); },
    taskB: async () => { second++; }
  }, () => { logs++; }, () => day);
  await Promise.all([jobs.tick(), jobs.tick()]);
  assert.deepEqual([first, second, logs], [1, 1, 1]);
  assert.equal(jobs.status.taskA.failures, 1);
  await jobs.tick();
  assert.deepEqual([first, second, logs], [2, 1, 1]);
  assert.equal(jobs.status.taskA.failures, 0);
  assert.ok(jobs.status.taskA.durationMs >= 0);
  day = new Date('2026-12-01T23:10:00Z');
  await jobs.tick();
  assert.deepEqual([first, second], [3, 2]);
});

test('controllo database: timeout limitato senza accumulo di interrogazioni', async () => {
  let attempts = 0;
  const probe = readiness({ raw() { attempts++; return new Promise(() => {}); } }, 15);
  const codes = [];
  const res = { setHeader() {}, status(code) { codes.push(code); return this; }, json() {} };
  await Promise.all([probe({}, res), probe({}, res)]);
  assert.deepEqual(codes, [503, 503]);
  assert.equal(attempts, 1);
});

test('posta: prenotazione prima di SMTP, nessun invio duplicato, errore di storico distinto', async t => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  t.after(() => db.destroy());
  await db.raw('CREATE TABLE emails(id TEXT PRIMARY KEY, oggetto TEXT, tipo TEXT, stato TEXT, cartella TEXT, letto INTEGER, data_invio TEXT)');
  const row = { oggetto: 'Prova' };
  let sends = 0;
  const send = async () => { sends++; };
  const key = 'operazione-0001';
  await deliver(db, key, row, async () => {
    assert.equal((await db('emails').first()).stato, 'Da verificare');
    await assert.rejects(deliver(db, key, row, send), /verificare/);
    await send();
  });
  assert.equal((await deliver(db, key, row, send)).giaInviata, true);
  await assert.rejects(deliver(db, key, { oggetto: 'Altro' }, send), /diverso/);
  assert.equal(sends, 1);
  await assert.rejects(deliver(db, 'operazione-0002', row, async () => { throw new Error('timeout'); }), /verificare/);
  await assert.rejects(deliver(db, 'operazione-0002', row, send), /verificare/);
  await db.raw("CREATE TRIGGER stop_history BEFORE UPDATE ON emails BEGIN SELECT RAISE(ABORT,'Errore di test'); END");
  const result = await deliver(db, 'operazione-0003', row, send);
  assert.match(result.warning, /Non inviare di nuovo/);
  await assert.rejects(deliver(db, 'operazione-0003', row, send), /verificare/);
  assert.equal(sends, 2);
  await db.schema.dropTable('emails');
  await assert.rejects(deliver(db, 'operazione-0004', row, send));
  assert.equal(sends, 2);
});
