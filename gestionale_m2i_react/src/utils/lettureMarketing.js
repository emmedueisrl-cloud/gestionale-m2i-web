const key = token => 'm2i-appuntamenti-notifiche-lette-' + token;

export function loadReadState(token) {
  try {
    const saved = JSON.parse(localStorage.getItem(key(token)) || '0');
    // La versione precedente memorizzava solo l’ultimo ID confermato.
    if (typeof saved === 'number') return { through: saved, ids: [] };
    if (Number.isSafeInteger(saved.through) && Array.isArray(saved.ids)) return saved;
  } catch { /* Il browser può bloccare la memoria locale. */ }
  return { through: 0, ids: [] };
}

export const isUnread = (state, id) => id > state.through && !state.ids.includes(id);

export function markRead(token, state, id, all = false) {
  const other = loadReadState(token);
  const through = Math.max(other.through, state.through, all ? id : 0);
  const ids = [...new Set([...state.ids, ...other.ids, id])].filter(value => value > through)
    .sort((a, b) => b - a).slice(0, 100);
  const next = { through, ids };
  try { localStorage.setItem(key(token), JSON.stringify(next)); } catch { /* Stato in memoria. */ }
  return next;
}
