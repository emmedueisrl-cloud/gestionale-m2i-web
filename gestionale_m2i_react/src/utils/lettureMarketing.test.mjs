import test from 'node:test';
import assert from 'node:assert/strict';
import { loadReadState, isUnread, markRead } from './lettureMarketing.js';

test('la conferma di un singolo avviso non azzera quelli precedenti e mantiene le vecchie letture', () => {
  const storage = new Map([['m2i-appuntamenti-notifiche-lette-test', '5']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)
  } });
  const start = loadReadState('test');
  assert.equal(isUnread(start, 5), false);
  markRead('test', start, 8);
  const next = loadReadState('test');
  assert.deepEqual([6, 7, 8].filter(id => isUnread(next, id)), [6, 7]);
  const all = markRead('test', next, 8, true);
  assert.deepEqual([6, 7, 8, 9].filter(id => isUnread(all, id)), [9]);
  assert.equal(isUnread(loadReadState('altro'), 8), true);
});
