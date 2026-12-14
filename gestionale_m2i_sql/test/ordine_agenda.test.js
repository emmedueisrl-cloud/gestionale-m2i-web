const test = require('node:test');
const assert = require('node:assert/strict');
const { ordinaAgenda } = require('../ordine_agenda');

test('mantiene le posizioni manuali tra due orari anche nella vista collettiva', () => {
  const riga = (id, ora_inizio, posizione_giorno = null, dipendente_id = 'A') =>
    ({ id, data: '2026-12-14', dipendente_id, ora_inizio, posizione_giorno });
  const righe = [
    riga(1, '12:00'), riga(2, '08:00'), riga(3, '', 2), riga(4, '', 1),
    riga(5, ''), riga(6, '09:00', null, 'B'), riga(7, '', 0, 'B')
  ];
  const ids = righe => righe.map(r => r.id);
  const tutte = ordinaAgenda(righe);
  assert.deepEqual(ids(tutte), [2, 7, 6, 4, 3, 1, 5]);
  for (const id of ['A', 'B']) {
    const personale = r => r.dipendente_id === id;
    assert.deepEqual(ids(tutte.filter(personale)), ids(ordinaAgenda(righe.filter(personale))));
  }
});
