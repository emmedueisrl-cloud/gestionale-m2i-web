// Le posizioni manuali valgono solo per gli impegni senza orario.
// Ogni giornata conserva la sequenza cronologica degli altri impegni.
function ordinaAgenda(rows) {
  const gruppi = new Map();
  for (const row of rows) {
    const key = row.data + ':' + row.dipendente_id;
    if (!gruppi.has(key)) gruppi.set(key, []);
    gruppi.get(key).push(row);
  }
  const risultato = [];
  for (const gruppo of gruppi.values()) {
    const ordinati = gruppo.filter(r => r.ora_inizio)
      .sort((a, b) => a.ora_inizio.localeCompare(b.ora_inizio) || a.id - b.id);
    const liberi = gruppo.filter(r => !r.ora_inizio)
      .sort((a, b) => (a.posizione_giorno ?? Infinity) - (b.posizione_giorno ?? Infinity) || a.id - b.id);
    for (const r of liberi) ordinati.splice(r.posizione_giorno ?? ordinati.length, 0, r);
    // Nella vista collettiva, inserisci gli impegni liberi prima dell'orario successivo.
    let prossimo = '99:99';
    const sequenza = ordinati.map(row => ({ row }));
    for (let i = sequenza.length - 1; i >= 0; i--) {
      prossimo = sequenza[i].row.ora_inizio || prossimo;
      sequenza[i].ora = prossimo;
    }
    risultato.push(...sequenza);
  }
  return risultato.sort((a, b) => a.row.data.localeCompare(b.row.data) || a.ora.localeCompare(b.ora)
    || a.row.dipendente_id.localeCompare(b.row.dipendente_id)).map(item => item.row);
}

module.exports = { ordinaAgenda };
