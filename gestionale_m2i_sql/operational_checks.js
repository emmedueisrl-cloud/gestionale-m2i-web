const dateInRome = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });

function dailyJobs(tasks, report, clock = () => new Date()) {
  const status = Object.fromEntries(Object.keys(tasks).map(name => [name, { failures: 0 }]));
  let running;
  async function run() {
    const day = dateInRome.format(clock());
    for (const [name, task] of Object.entries(tasks)) {
      const current = status[name];
      if (current.day === day) continue;
      const start = Date.now();
      current.startedAt = clock().toISOString();
      try {
        await task();
        current.day = day;
        current.failures = 0;
        current.finishedAt = clock().toISOString();
      } catch (error) {
        current.failures++;
        current.failedAt = clock().toISOString();
        if (current.failures === 1 || current.failures % 15 === 0) {
          await Promise.resolve().then(() => report(name, error)).catch(err => console.error('[MANUTENZIONE]', err.message));
        }
      } finally { current.durationMs = Date.now() - start; }
    }
  }
  function tick() {
    if (!running) running = run().finally(() => { running = undefined; });
    return running;
  }
  return { tick, status };
}

function readiness(db, timeoutMs = 1800) {
  let pending;
  let failures = 0;
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let timer;
    try {
      if (!pending) {
        // Un solo tentativo in coda anche se SQLite è temporaneamente occupato.
        pending = db.raw(`SELECT
          (SELECT id FROM clienti LIMIT 1),
          (SELECT id FROM dipendenti LIMIT 1),
          (SELECT id FROM auth_users LIMIT 1),
          (SELECT id FROM appuntamenti_preventivi LIMIT 1)`)
          .finally(() => { pending = undefined; });
      }
      await Promise.race([pending, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      })]);
      if (failures >= 3) console.info('[SALUTE] Database nuovamente disponibile.');
      failures = 0;
      res.json({ status: 'ok' });
    } catch {
      failures++;
      if (failures === 3 || failures % 60 === 0) console.error('[SALUTE] Controlli database consecutivi falliti:', failures);
      res.status(503).json({ status: 'unavailable' });
    }
    finally { clearTimeout(timer); }
  };
}
module.exports = { dailyJobs, readiness };
