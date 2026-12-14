const test = require('node:test');
const assert = require('node:assert/strict');
const { dataRoma, inizializza, prossimoNumero } = require('../controllers/progressivoPreventivi');

test('numerazione annuale alla mezzanotte italiana', async t => {
  assert.equal(dataRoma(new Date('2026-12-31T22:59:59Z')), '2026-12-31');
  assert.equal(dataRoma(new Date('2026-12-31T23:00:00Z')), '2027-01-01');
  const db = require('knex')({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  t.after(() => db.destroy());
  await db.schema.createTable('preventivi', table => table.text('numero_preventivo'));
  await inizializza(db);
  await db('preventivi').insert(['2025-999', '2026-003', '2026-003', '2026-042', '2026-123-A'].map(numero_preventivo => ({ numero_preventivo })));
  const genera = anno => db.transaction(trx => prossimoNumero(trx, anno));
  assert.equal(await genera('2026'), '2026-043');
  await assert.rejects(db.transaction(async trx => {
    await prossimoNumero(trx, '2026');
    throw new Error('Generazione annullata');
  }), /Generazione annullata/);
  assert.deepEqual((await Promise.all([genera('2026'), genera('2026')])).sort(), ['2026-044', '2026-045']);
  assert.equal(await genera('2027'), '2027-001');
});
