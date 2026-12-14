import { assegnazione } from '../../utils/assegnazioneAppuntamento';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Copy, Pencil, RefreshCw, X } from 'lucide-react';
import { inizioSettimanaAgenda } from '../../utils/sovrapposizioniAgenda';

const api = (import.meta.env.VITE_API_URL || '') + '/api/';
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-600 bg-slate-700 px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-600 disabled:opacity-50';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50';
const field = 'mt-1 block w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-sm text-slate-100';
const blank = { nome: '', cognome: '', telefono: '', email: '' };
const nome = p => [p.cognome, p.nome].join(' ');
const url = p => window.location.origin + '/agenda/commerciale/' + p.token;
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
const shift = (date, offset) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const format = date => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));

async function get(path, options = {}) {
  const response = await fetch(api + path, { cache: 'no-store', referrerPolicy: 'no-referrer', ...options });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Operazione non riuscita.');
  return result;
}

function Dialog({ title, close, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close(); }}
    className={'m-auto max-h-[94dvh] w-[96vw] overflow-auto rounded-2xl border border-slate-600 bg-slate-900 p-0 text-slate-100 shadow-xl backdrop:bg-black/70 ' + (wide ? 'max-w-[1640px]' : 'max-w-3xl')}>
    <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-700 bg-slate-900 px-5 py-3">
      <h2 className="text-xl font-bold">{title}</h2><button type="button" className={button} aria-label="Chiudi" onClick={close}><X size={18} /></button>
    </header>
    <div className="space-y-4 p-4 sm:p-5">{children}</div>
  </dialog>;
}

function PersonalLink({ person }) {
  const [status, setStatus] = useState('');
  return <div className="flex flex-wrap items-center gap-2">
    <a target="_blank" rel="noreferrer" className="text-sm font-bold text-indigo-200 underline" href={url(person)}>Apri agenda</a>
    <button type="button" className={button} onClick={async () => {
      try { await navigator.clipboard.writeText(url(person)); setStatus('Link copiato'); }
      catch { setStatus('manuale'); }
    }}><Copy size={14} /> Copia link personale</button>
    {status === 'manuale' ? <input aria-label="Link personale" className={field} readOnly onFocus={e => e.target.select()} value={url(person)} /> : <span role="status" className="text-xs text-emerald-300">{status}</span>}
  </div>;
}

export function GestisciCommerciali({ people, refresh, close }) {
  const [form, set] = useState(blank);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function change(path, method, body) {
    setBusy(true);
    setError('');
    try {
      await get('commerciali-agenda' + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      set(blank);
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Dialog title="Gestisci commerciali" close={() => !busy && close()}>
    <form className="space-y-3 rounded-xl bg-slate-800 p-4" onSubmit={e => {
      e.preventDefault();
      change(form.id ? '/' + form.id : '', form.id ? 'PUT' : 'POST', form);
    }}>
      <h3 className="font-bold">{form.id ? 'Modifica commerciale' : 'Nuovo commerciale'}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries({ nome: 'Nome', cognome: 'Cognome', telefono: 'Telefono', email: 'Email' }).map(([key, label]) =>
          <label key={key} className="text-sm">{label}<input className={field} required={['nome','cognome'].includes(key)} type={key === 'email' ? 'email' : key === 'telefono' ? 'tel' : 'text'} maxLength={key === 'email' ? 254 : key === 'telefono' ? 50 : 90} value={form[key]} onChange={e => set({ ...form, [key]: e.target.value })} /></label>)}
      </div>
      <div className="flex flex-wrap gap-2"><button disabled={busy} className={primary}>{form.id ? 'Salva modifiche' : 'Aggiungi commerciale'}</button>
        {form.id && <button className={button} type="button" onClick={() => set(blank)}>Annulla</button>}</div>
    </form>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    <p className="text-sm text-slate-300">Chi riceve il link può leggere solo gli appuntamenti del commerciale indicato.</p>
    {people.map(p => <article key={p.token} className="space-y-3 rounded-xl border border-slate-700 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="font-bold">{nome(p)}</h3><p className="break-all text-sm text-slate-300">{[p.telefono, p.email].filter(Boolean).join(' · ')}</p></div>
        <button type="button" className={button} onClick={e => {
          set({ id: p.id, nome: p.nome, cognome: p.cognome, telefono: p.telefono, email: p.email });
          e.currentTarget.closest('dialog').scrollTop = 0;
        }}><Pencil size={14} /> Modifica</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><PersonalLink person={p} />
        <button type="button" disabled={busy} className="text-sm text-amber-200 underline" onClick={() => {
          if (window.confirm('Sostituire il link di ' + nome(p) + '? Quello precedente smetterà di funzionare.')) change('/' + p.id + '/link', 'POST');
        }}>Sostituisci link</button>
      </div>
    </article>)}
  </Dialog>;
}

export function Assegnatario({ value, change, people, teams, optional = false, manage, force = false }) {
  const tipo = value.tipoCommerciale || '';
  const sales = tipo === 'commerciale';
  const options = sales ? people : teams;
  return <div className="space-y-3 rounded-xl border border-indigo-400/30 bg-indigo-500/10 p-3 text-sm">
    <label className="block font-semibold">Assegnatario
      <select className={field} required={!optional} value={tipo} onChange={e => change({ ...value, tipoCommerciale: e.target.value, commercialeId: '', inAgenda: true })}>
        <option value="">{optional && value.incaricato ? 'Mantieni ' + value.incaricato : optional ? 'Da assegnare' : 'Scegli il ruolo'}</option>
        <option value="caposquadra">Caposquadra</option><option value="commerciale">Commerciale</option>
        {optional && value.id && <option value="nessuno">Rimuovi assegnazione</option>}
      </select>
    </label>
    {['caposquadra', 'commerciale'].includes(tipo) && <label className="block">{sales ? 'Commerciale' : 'Caposquadra'}
      <select className={field} required value={value.commercialeId} onChange={e => change({ ...value, commercialeId: e.target.value, inAgenda: true })}>
        <option value="">Seleziona</option>
        {options.map(p => <option key={p.id} value={p.id}>{sales ? nome(p) : p.nomeCompleto} · {p.id}</option>)}
      </select></label>}
    {sales && <button type="button" className="text-indigo-200 underline" onClick={manage}>Gestisci commerciali</button>}
    {tipo === 'caposquadra' && !force && <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(value.inAgenda)} onChange={e => change({ ...value, inAgenda: e.target.checked })} /> Inserisci anche nell’Agenda Caposquadra</label>}
    {tipo === 'commerciale' && <p className="text-xs text-slate-300">L’appuntamento comparirà nell’agenda personale del commerciale.</p>}
  </div>;
}

function weekKey(item) {
  const { tipoCommerciale, commercialeId } = assegnazione(item);
  return tipoCommerciale ? tipoCommerciale + ':' + commercialeId : 'none';
}

function AgendaCard({ item, owner, open }) {
  const time = item.senzaOrario ? 'In giornata' : item.dataOra.slice(11, 16);
  const title = [item.nominativo, item.attivita, item.referente]
    .map(value => value?.trim())
    .find(value => value && !/^(nessun[oa]?|n\/?d|[-–—])$/i.test(value)) || 'Appuntamento';
  const person = (owner?.label || item.incaricato || 'Da assegnare').replace(/^(Caposquadra|Commerciale)\s*·\s*/i, '');
  const location = item.luogo?.trim();
  const summary = [time, item.stato, title, location, person].filter(Boolean).join(' · ');
  return <button type="button" onClick={() => open(item)} title={summary} aria-label={'Apri appuntamento · ' + summary}
    className="grid h-[84px] w-full min-w-0 grid-rows-4 items-center overflow-hidden rounded-lg border-l-[3px] border-solid bg-slate-900 px-2 py-1.5 text-left text-xs leading-4 hover:bg-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300"
    style={{ borderColor: owner?.color || '#818cf8' }}>
    <span className="flex items-center justify-between gap-1">
      <strong className="shrink-0 text-[13px] text-white">{time}</strong>
      <span className="truncate text-[11px] text-slate-300">{item.stato}</span>
    </span>
    <strong className="truncate text-[13px] text-white">{title}</strong>
    <span className="truncate text-slate-300">{location}</span>
    <span className="truncate font-semibold" style={{ color: owner?.color || '#fcd34d' }}>{person}</span>
  </button>;
}

function Calendar({ week, setWeek, items, people, refresh, personal = false, initial = 'all', open }) {
  const [filter, setFilter] = useState(initial);
  const days = Array.from({ length: 7 }, (_, i) => shift(week, i));
  const map = new Map(people.map((p, i) => [p.key, { ...p, color: 'hsl(' + (195 + i * 137.5) % 360 + ' 84% 76%)' }]));
  const selected = map.get(filter);
  const visible = items.filter(a => filter === 'all' || weekKey(a) === filter);
  const now = today();
  return <div className="space-y-4">
    {!personal && <div className="flex flex-wrap items-center gap-2">
      {[{ key: 'all', label: 'Tutti' }, ...map.values(), { key: 'none', label: 'Da assegnare' }].map(p =>
        <button type="button" key={p.key} aria-pressed={filter === p.key} className={filter === p.key ? primary : button} onClick={() => setFilter(p.key)}>
          {p.color && <span className="h-3 w-3 rounded-full" style={{ backgroundColor: p.color }} />}{p.label}</button>)}
    </div>}
    {selected?.token && <PersonalLink key={selected.token} person={selected} />}
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-800 p-3">
      <div className="flex items-center gap-2"><button aria-label="Settimana precedente" className={button} onClick={() => setWeek(shift(week, -7))}><ChevronLeft size={17} /></button>
        <button className={button} onClick={() => setWeek(inizioSettimanaAgenda(now))}>Oggi</button>
        <button aria-label="Settimana successiva" className={button} onClick={() => setWeek(shift(week, 7))}><ChevronRight size={17} /></button></div>
      <strong className="text-sm">{format(week)} – {format(days[6])} {days[6].slice(0, 4)}</strong>
      <div className="flex gap-2"><input aria-label="Vai alla data" className="rounded-lg bg-slate-700 px-2 text-sm" type="date" value={week} onChange={e => e.target.value && setWeek(inizioSettimanaAgenda(e.target.value))} />
        <button type="button" className={button} onClick={refresh} aria-label="Aggiorna"><RefreshCw size={16} /></button></div>
    </div>
    <div className={personal ? 'space-y-4' : 'grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7'}>
      {days.map(date => {
        const rows = visible.filter(a => a.dataOra.slice(0, 10) === date).sort((a, b) => Number(a.senzaOrario) - Number(b.senzaOrario) || a.dataOra.localeCompare(b.dataOra));
        return <section key={date} className={'min-w-0 rounded-xl border bg-slate-800/60 ' + (personal ? 'space-y-2 p-2 ' : 'space-y-1 p-1 ') + (date === now ? 'border-indigo-400' : 'border-slate-700')}>
          <h3 className={'flex justify-between px-1 text-sm font-bold capitalize text-indigo-100 ' + (personal ? 'py-2' : 'py-1')}>{format(date)}<span>{rows.length}</span></h3>
          {personal && !rows.length && <p className="p-2 text-xs text-slate-400">Nessun appuntamento</p>}
          {rows.map(a => {
            if (!personal) return <AgendaCard key={a.id} item={a} owner={map.get(weekKey(a))} open={open} />;
            return <article key={a.id} className="space-y-1 break-words rounded-lg border-l-4 bg-slate-900 p-3 text-sm" style={{ borderColor: '#818cf8' }}>
              <div className="flex flex-wrap items-center justify-between gap-1"><strong>{a.senzaOrario ? 'In giornata' : a.dataOra.slice(11, 16)}</strong><span className="text-xs text-slate-300">{a.stato}</span></div>
              <h4 className="font-bold">{a.nominativo}</h4>
              {a.attivita && <p>{a.attivita}</p>}
              {a.luogo && <p className="text-slate-300">{a.luogo}</p>}
              {a.referente && <p>Referente: {a.referente}</p>}
              {a.telefono && <a className="block text-indigo-200 underline" href={'tel:' + a.telefono.replace(/[^\d+]/g, '')}>{a.telefono}</a>}
              {a.email && <a className="block break-all text-indigo-200 underline" href={'mailto:' + a.email}>{a.email}</a>}
              {a.note && <p className="whitespace-pre-wrap pt-1 text-slate-300">{a.note}</p>}
            </article>;
          })}
        </section>;
      })}
    </div>
  </div>;
}

export function AgendaAppuntamenti({ close, open, initialItem }) {
  const [week, setWeek] = useState(() => inizioSettimanaAgenda(initialItem?.dataOra.slice(0, 10) || today()));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const load = () => setRevision(i => i + 1);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    get('agenda-appuntamenti?week=' + week, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData({ ...result, week }); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [week, revision]);
  return <Dialog title="Agenda appuntamenti" close={close} wide>
    {error && <p role="alert" className="text-red-300">{error} <button className={button} onClick={load}>Riprova</button></p>}
    {data && week !== data.week && !error && <p role="status">Caricamento settimana…</p>}
    {data ? <Calendar week={week} setWeek={setWeek} items={week === data.week ? data.items : []} people={data.people} open={open} refresh={load} initial={initialItem ? weekKey(initialItem) : 'all'} /> : !error && <p>Caricamento…</p>}
  </Dialog>;
}

export default function AgendaCommercialePubblica() {
  const { token } = useParams();
  const [week, setWeek] = useState(() => inizioSettimanaAgenda(today()));
  const [reload, setReload] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    get('public/agenda-commerciale/' + encodeURIComponent(token) + '?week=' + week, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData({ ...result, week, token }); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [week, token, reload]);
  const active = data?.week === week && data.token === token && !error;
  return <main className="min-h-screen bg-slate-950 p-4 text-slate-100"><div className="mx-auto max-w-3xl space-y-4 py-4">
    <div className="flex items-center gap-3"><CalendarDays className="text-indigo-300" /><div><p className="text-xs uppercase tracking-widest text-indigo-300">M2I · Agenda commerciale</p><h1 className="text-2xl font-bold">{active ? data.nome : 'Appuntamenti'}</h1></div></div>
    {error ? <p role="alert">{error} <button className={button} onClick={() => setReload(i => i + 1)}>Riprova</button></p> : active ?
      <Calendar personal week={week} setWeek={setWeek} people={[]} items={data.items} refresh={() => setReload(i => i + 1)} /> : <p>Caricamento…</p>}
  </div></main>;
}
