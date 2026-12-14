import React, { useEffect, useRef, useState } from 'react';
import { Mail, MessageCircle, X, Paperclip } from 'lucide-react';

const base = import.meta.env.VITE_API_URL || '';
const providers = { aruba: 'Aruba', gmail: 'Gmail' };
const field = 'mt-1 w-full rounded-lg border border-slate-600 bg-slate-900 p-2.5 text-sm text-white focus:border-indigo-400';
const secondary = 'rounded-lg border border-slate-600 bg-slate-700 px-3 py-2 text-sm text-white hover:bg-slate-600 disabled:opacity-50';
const primary = 'rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-500 disabled:opacity-50';

async function request(path, method = 'GET', body) {
  const res = await fetch(base + '/api/' + path, { method, cache: 'no-store', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result) throw new Error(result?.error || 'Operazione non riuscita.');
  return result;
}

function Popup({ title, close, busy, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="m-auto max-h-[92dvh] w-[95vw] max-w-2xl overflow-y-auto rounded-2xl border border-slate-600 bg-slate-800 p-0 text-sm text-slate-100 shadow-2xl backdrop:bg-black/70">
    <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-700 bg-slate-800 px-5 py-3">
      <h2 className="text-lg font-bold">{title}</h2><button type="button" disabled={busy} onClick={close} aria-label="Chiudi" className="p-2"><X size={20} /></button>
    </header>
    <div className="space-y-4 p-5">{children}</div>
  </dialog>;
}

function Testo({ value, change }) {
  return <>
    <label className="block">Oggetto<input required maxLength={250} className={field} value={value.oggetto} onChange={e => change({ oggetto: e.target.value })} /></label>
    <label className="block">Testo dell’email<textarea required rows={7} maxLength={10000} className={field} value={value.corpo} onChange={e => change({ corpo: e.target.value })} /></label>
  </>;
}

function Settings({ config, close, done }) {
  const [contractId, setContractId] = useState(config.moduli.some(m => m.id === config.contractId) ? config.contractId : '');
  const [wa, setWa] = useState(config.whatsapp);
  const [accounts, setAccounts] = useState(config.accounts);
  const [templates, setTemplates] = useState(config.templates);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = patch => setTemplates(templates.map((t, i) => i === index ? { ...t, ...patch } : t));
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const updated = await request('preventivi-email', 'PUT', { accounts, templates, contractId, whatsapp: wa });
      done({ ...updated, admin: true });
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <Popup title="Impostazioni email preventivi" close={close} busy={busy}>
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(providers).map(([id, label]) => {
          const a = accounts[id] || {};
          const update = patch => setAccounts({ ...accounts, [id]: { ...a, ...patch } });
          return <fieldset key={id} className="space-y-2 rounded-xl border border-slate-600 p-3">
            <legend className="px-2 font-bold text-indigo-200">{label}</legend>
            {!a.remove && <>
              <label className="block">Email mittente<input type="email" autoComplete="off" className={field} value={a.user || ''} onChange={e => update({ user: e.target.value })} /></label>
              <label className="block">Nome mittente<input maxLength={100} placeholder="M2I" className={field} value={a.name || ''} onChange={e => update({ name: e.target.value })} /></label>
              <label className="block">{id === 'gmail' ? 'Password per app Google' : 'Password della casella'}<input type="password" autoComplete="new-password" className={field} placeholder={a.configured ? 'Lascia vuoto per mantenerla' : ''} value={a.pass || ''} onChange={e => update({ pass: e.target.value })} /></label>
              <p className="text-xs text-slate-400">{id === 'gmail' ? 'Richiede la verifica in due passaggi e una password per app.' : 'Casella su dominio Aruba. Con la verifica in due passaggi usa la password per programmi di posta.'}</p>
            </>}
            {a.configured && <label className="block text-xs text-amber-200"><input type="checkbox" checked={!!a.remove} onChange={e => update({ remove: e.target.checked })} /> Rimuovi account al salvataggio</label>}
          </fieldset>;
        })}
      </div>
      <label className="block">Contratto preferito da Moduli Aziendali
        <select className={field} value={contractId} onChange={e => setContractId(e.target.value)}>
          <option value="">Scegli al momento dell’invio</option>
          {config.moduli.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
        </select>
      </label>
      <details className="rounded-xl border border-emerald-500/40 p-3">
        <summary className="cursor-pointer font-bold text-emerald-200">WhatsApp Business · API Meta {wa.configured && '· configurato'}</summary>
        <div className="mt-3 space-y-3">
          {!wa.remove && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>ID numero di telefono Meta<input className={field} value={wa.phoneId || ''} onChange={e => setWa({ ...wa, phoneId: e.target.value.trim() })} /></label>
              <label>Versione Graph API<input className={field} value={wa.version ?? 'v25.0'} onChange={e => setWa({ ...wa, version: e.target.value.trim() })} /></label>
            </div>
            <label className="block">Token di accesso Meta<input type="password" autoComplete="new-password" className={field} value={wa.token || ''} placeholder={wa.configured ? 'Lascia vuoto per mantenerlo' : ''} onChange={e => setWa({ ...wa, token: e.target.value })} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Nome modello Meta (facoltativo)<input placeholder="preventivo_m2i" className={field} value={wa.template || ''} onChange={e => setWa({ ...wa, template: e.target.value.trim() })} /></label>
              <label>Codice lingua<input className={field} value={wa.language ?? 'it'} onChange={e => setWa({ ...wa, language: e.target.value.trim() })} /></label>
            </div>
            <p className="text-xs text-slate-300">Usa un modello approvato da Meta con intestazione Documento e testo fisso senza variabili.</p>
          </>}
          {wa.configured && <label><input type="checkbox" checked={!!wa.remove} onChange={e => setWa({ ...wa, remove: e.target.checked })} /> Rimuovi configurazione WhatsApp</label>}
        </div>
      </details>
      <h3 className="font-bold text-indigo-200">Proforme email</h3>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Proforma da modificare" className={field + ' min-w-32 flex-1'} value={index} onChange={e => setIndex(Number(e.target.value))}>
          {templates.map((t, i) => <option key={i} value={i}>{t.nome || 'Nuova proforma'}</option>)}
        </select>
        <button type="button" className={secondary} onClick={() => { setIndex(templates.length); setTemplates([...templates, { nome: '', oggetto: '', corpo: '' }]); }}>+ Nuova</button>
        <button type="button" className={secondary} disabled={templates.length === 1} onClick={() => {
          if (window.confirm('Eliminare questa proforma al salvataggio?')) {
            setTemplates(templates.filter((_, i) => i !== index));
            setIndex(0);
          }
        }}>Elimina</button>
      </div>
      <label className="block">Nome proforma<input required className={field} maxLength={100} value={templates[index].nome} onChange={e => change({ nome: e.target.value })} /></label>
      <p className="text-xs text-indigo-200">{'Campi automatici disponibili in oggetto e testo: {{cliente}}, {{numero}}, {{data}}'}</p>
      <Testo value={templates[index]} change={change} />
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" disabled={busy} className={secondary} onClick={close}>Annulla</button><button className={primary} disabled={busy}>Salva impostazioni</button></div>
    </form>
  </Popup>;
}

const fill = (text, p) => text.replace(/{{(cliente|numero|data)}}/g, (match, key) => ({
  cliente: p.ragione_sociale_prospect, numero: p.numero_preventivo, data: p.data_preventivo?.split('-').reverse().join('/')
})[key] || match);

export function EmailPreventivo({ quote, saveQuote, close }) {
  const [config, setConfig] = useState(null);
  const [settings, setSettings] = useState(!quote);
  const [attach, setAttach] = useState(false);
  const [contractId, setContractId] = useState(null);
  const contract = config?.moduli.find(m => m.id === Number(contractId ?? config.contractId));
  const [provider, setProvider] = useState('');
  const [index, setIndex] = useState('');
  const [to, setTo] = useState(quote?.email_contatto || '');
  const [message, setMessage] = useState({ oggetto: '', corpo: '' });
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [operationId] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
  const current = saved || quote;
  const exit = () => close(Boolean(saved));
  useEffect(() => {
    request('preventivi-email').then(setConfig).catch(err => setError(err.message));
  }, []);
  function choose(i) {
    setIndex(i);
    const t = config.templates[i];
    setMessage({ oggetto: fill(t.oggetto, current), corpo: fill(t.corpo, current) });
  }
  async function send(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    let sending = false;
    try {
      const p = saved || (saveQuote ? await saveQuote() : quote);
      if (saveQuote) setSaved(p);
      sending = true;
      const result = await request('preventivi/' + encodeURIComponent(p.id) + '/email', 'POST', {
        contractId: attach ? contract.id : null, contractUrl: attach ? contract.url : null,
        provider, mittente: config.accounts[provider].user, destinatario: to.trim(), operationId,
        oggetto: fill(message.oggetto, p), corpo: fill(message.corpo, p), allegato: p.allegato_preventivo
      });
      setSuccess(result.warning || 'Preventivo ' + p.numero_preventivo + ' inviato a ' + to + '.');
    } catch (err) {
      setError(sending && err instanceof TypeError ? 'Esito incerto. Controlla la posta inviata prima di riprovare.' : err.message);
    } finally { setBusy(false); }
  }
  if (config && settings && config.admin) return <Settings config={config} close={() => quote ? setSettings(false) : exit()} done={updated => {
    if (!quote) { exit(); return; }
    setConfig(updated);
    setContractId(null);
    setSettings(false);
    setAttach(false);
    setProvider('');
    setIndex('');
    setMessage({ oggetto: '', corpo: '' });
  }} />;
  return <Popup title={quote ? 'Invia preventivo via email' : 'Impostazioni email'} close={exit} busy={busy}>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!config && !error && <p>Caricamento…</p>}
    {config && !quote && <p>Le impostazioni sono riservate agli amministratori.</p>}
    {success ? <><p role="status" className="text-emerald-200">{success}</p><button className={primary} onClick={exit}>Chiudi</button></> : config && quote && <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900 p-3">
        <strong className="flex items-center gap-2"><Paperclip size={16} />{current.numero_preventivo || 'Nuovo PDF'} · {current.ragione_sociale_prospect}</strong>
        {current.allegato_preventivo && <a target="_blank" rel="noreferrer" className="text-indigo-200 underline" href={base + current.allegato_preventivo}>Apri PDF</a>}
      </div>
      {saved ? <p className="text-amber-200">Preventivo salvato. Puoi inviarlo senza generare un altro PDF.</p> : saveQuote && <p className="text-indigo-200">Alla conferma il gestionale salva il PDF, completa numero e data e lo allega all’email.</p>}
      {config.admin && <button className={secondary} disabled={busy} onClick={() => setSettings(true)}>Impostazioni email</button>}
      {!Object.keys(config.accounts).length ? <p>Configura un mittente Aruba o Gmail nelle impostazioni email.</p> :
        <form onSubmit={send}><fieldset className="space-y-3" disabled={busy}>
          <label className="block">Da<select required className={field} value={provider} onChange={e => setProvider(e.target.value)}>
            <option value="" disabled>Scegli il mittente</option>
            {Object.entries(config.accounts).map(([key, a]) => <option key={key} value={key}>{providers[key]} · {a.user}</option>)}
          </select></label>
          <label className="block">Destinatario<input required type="email" className={field} value={to} onChange={e => setTo(e.target.value)} /></label>
          <label className="block">Proforma email<select required className={field} value={index} onChange={e => choose(e.target.value)}>
            <option value="" disabled>Scegli la proforma</option>
            {config.templates.map((t, i) => <option key={i} value={i}>{t.nome}</option>)}
          </select></label>
          <div className="space-y-2 rounded-xl border border-slate-600 p-3">
            <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="h-4 w-4" checked={attach} onChange={e => setAttach(e.target.checked)} /> Allega contratto in bianco</label>
            {attach && <>
              <select aria-label="Contratto da allegare" required className={field} value={contract?.id || ''} onChange={e => setContractId(e.target.value)}>
                <option value="">Scegli da Moduli Aziendali</option>
                {config.moduli.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
              {contract ? <a href={base + contract.url} target="_blank" rel="noreferrer" className="block text-indigo-200 underline">Controlla {contract.nome}</a> :
                <a href="/admin/dipendenti/moduli" target="_blank" rel="noreferrer" className="block text-indigo-200 underline">Carica il contratto in Moduli Aziendali (PDF, Word o ODT)</a>}
            </>}
          </div>
          {index !== '' && <Testo value={message} change={patch => setMessage({ ...message, ...patch })} />}
          <div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={exit}>Annulla</button>
            <button type="submit" className={primary} disabled={busy || !provider || index === '' || (attach && !contract)}>{busy ? 'Operazione in corso…' : saveQuote && !saved ? 'Salva e invia email' : 'Invia email con PDF'}</button>
          </div>
        </fieldset></form>}
    </>}
  </Popup>;
}

export function WhatsApp({ quote, close }) {
  const [config, setConfig] = useState(null);
  const [to, setTo] = useState(() => {
    const phone = String(quote.telefono_contatto || '').trim();
    return /^3\d{9}$/.test(phone.replace(/\s/g, '')) ? '+39 ' + phone : phone;
  });
  const [caption, setCaption] = useState('Buongiorno, ecco il preventivo ' + quote.numero_preventivo + ' per ' + quote.ragione_sociale_prospect + '. Cordiali saluti, M2I.');
  const [useTemplate, setUseTemplate] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [file, setFile] = useState(null);
  const [operationId] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
  const digits = to.trim().replace(/[\s().-]/g, '').replace(/^(00|\+)/, '');
  const valid = /^(\+|00)/.test(to.trim()) && /^[1-9]\d{6,14}$/.test(digits);
  const url = base + quote.allegato_preventivo;
  useEffect(() => {
    request('preventivi-email').then(c => { setConfig(c.whatsapp); setUseTemplate(Boolean(c.whatsapp.template)); }).catch(e => setError(e.message));
    if (navigator.canShare && navigator.share) {
      fetch(url).then(async response => {
        if (!response.ok) return;
        const name = (quote.numero_preventivo + ' M2I per ' + quote.ragione_sociale_prospect).replace(/[<>:"/\\|?*]/g, '-') + '.pdf';
        const doc = new File([await response.blob()], name, { type: 'application/pdf' });
        if (navigator.canShare({ files: [doc] })) setFile(doc);
      }).catch(() => {});
    }
  }, [url, quote.numero_preventivo, quote.ragione_sociale_prospect]);
  async function send() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      await request('preventivi/' + encodeURIComponent(quote.id) + '/whatsapp', 'POST', {
        operationId, to: digits, caption, useTemplate, phoneId: config.phoneId, template: config.template,
        language: config.language, allegato: quote.allegato_preventivo
      });
      setSent(true);
    } catch (e) { setError(e instanceof TypeError ? 'Esito incerto. Controlla WhatsApp prima di riprovare.' : e.message); }
    finally { setBusy(false); }
  }
  return <Popup title="Invia preventivo su WhatsApp" close={close} busy={busy}>
    <a className="block text-indigo-200 underline" href={url} target="_blank" rel="noreferrer">PDF {quote.numero_preventivo} · {quote.ragione_sociale_prospect}</a>
    {sent ? <p role="status" className="text-emerald-200">Richiesta accettata da Meta. La consegna al destinatario non è ancora confermata.</p> : <>
      <label className="block">Telefono con prefisso internazionale<input type="tel" className={field} value={to} placeholder="+39 333 1234567" onChange={e => setTo(e.target.value)} /></label>
      {to && !valid && <p className="text-amber-200">Inserisci il prefisso internazionale, ad esempio +39.</p>}
      {config?.configured && <>
        {config.template && <label className="block"><input type="checkbox" checked={useTemplate} onChange={e => setUseTemplate(e.target.checked)} /> Usa modello Meta {config.template} ({config.language})</label>}
        {!useTemplate && <p className="text-xs text-slate-300">Usa il testo libero entro 24 ore dall’ultimo messaggio del cliente. Altrimenti usa un modello approvato da Meta.</p>}
      </>}
      {!useTemplate && <label className="block">Messaggio<textarea rows={3} className={field} maxLength={1024} value={caption} onChange={e => setCaption(e.target.value)} /></label>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {config?.configured ? <button className={primary} type="button" disabled={!valid || busy} onClick={send}>{busy ? 'Invio in corso…' : 'Invia PDF con WhatsApp Business'}</button>
        : config && <p className="text-slate-300">Per l’invio diretto configura le API Meta in Impostazioni email.</p>}
      {!busy && !useTemplate && <div className="space-y-3 border-t border-slate-600 pt-4">
        {file && <button className={secondary} type="button" onClick={() => navigator.share({ files: [file], text: caption }).catch(err => { if (err.name !== 'AbortError') setError('Condivisione non disponibile. Scarica il PDF.'); })}>Condividi PDF · scegli WhatsApp e il contatto</button>}
        <p className="text-xs text-slate-300">Invio manuale: scarica il PDF e allegalo nella chat prima di inviare.</p>
        <div className="flex flex-wrap gap-2"><a className={secondary} href={url + '?download=1'} download>Scarica PDF</a>
          {valid && <a className={secondary} target="_blank" rel="noreferrer" href={'https://wa.me/' + digits + '?text=' + encodeURIComponent(caption)}>Apri chat con testo</a>}
        </div>
      </div>}
    </>}
  </Popup>;
}

export function AzioniInvio({ quote }) {
  const [mode, setMode] = useState('');
  const close = () => setMode('');
  if (!quote.allegato_preventivo) return null;
  return <>
    <button type="button" onClick={() => setMode('mail')} className="rounded-lg border border-indigo-400/30 p-2 text-indigo-200 hover:bg-indigo-600" title="Invia preventivo via email" aria-label={'Invia via email ' + quote.numero_preventivo}><Mail size={18} /></button>
    <button type="button" onClick={() => setMode('wa')} className="rounded-lg border border-emerald-400/30 p-2 text-emerald-300 hover:bg-emerald-800" title="Invia su WhatsApp" aria-label={'Invia su WhatsApp ' + quote.numero_preventivo}><MessageCircle size={18} /></button>
    {mode === 'mail' && <EmailPreventivo quote={quote} close={close} />}
    {mode === 'wa' && <WhatsApp quote={quote} close={close} />}
  </>;
}
