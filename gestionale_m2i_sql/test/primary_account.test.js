const test = require('node:test');
const assert = require('node:assert/strict');
const knex = require('knex');
const { createAuth } = require('../auth');

function database(t) {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  t.after(() => db.destroy());
  return db;
}

async function legacyAccounts(db, rows) {
  await db.schema.createTable('auth_users', table => {
    table.increments('id').primary();
    table.string('role').notNullable();
  });
  await db('auth_users').insert(rows);
}

const primaryIds = db => db('auth_users').where({ is_primary: true }).orderBy('id').pluck('id');

test('la migrazione conserva solo l’amministratore iniziale e non elegge un successore al riavvio', async t => {
  const db = database(t);
  await legacyAccounts(db, [{ id: 1, role: 'admin' }, { id: 2, role: 'admin' }, { id: 3, role: 'user' }]);
  await createAuth(db).initialize();
  assert.deepEqual(await primaryIds(db), [1]);

  await db('auth_users').insert({ role: 'admin' });
  await createAuth(db).initialize();
  assert.deepEqual(await primaryIds(db), [1]);

  await db('auth_users').where({ id: 1 }).del();
  await createAuth(db).initialize();
  assert.deepEqual(await primaryIds(db), []);
});

test('la migrazione non assegna gli avvisi se manca l’amministratore originale', async t => {
  for (const rows of [
    [{ id: 2, role: 'admin' }],
    [{ id: 1, role: 'user' }, { id: 2, role: 'admin' }]
  ]) {
    const db = database(t);
    await legacyAccounts(db, rows);
    await createAuth(db).initialize();
    assert.deepEqual(await primaryIds(db), []);
  }
});

test('un database nuovo identifica il principale al primo avvio', async t => {
  const db = database(t);
  const credentials = { AUTH_BOOTSTRAP_EMAIL: 'owner@example.invalid', AUTH_BOOTSTRAP_PASSWORD: 'password-di-prova-per-bootstrap' };
  for (const [key, value] of Object.entries(credentials)) {
    const previous = process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
  await createAuth(db).initialize();
  const owner = await db('auth_users').where({ email: credentials.AUTH_BOOTSTRAP_EMAIL }).first('id');
  assert.ok(owner);
  assert.deepEqual(await primaryIds(db), [owner.id]);
});
