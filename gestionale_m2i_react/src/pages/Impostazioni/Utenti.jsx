import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Trash2 } from 'lucide-react';

const base = import.meta.env.VITE_API_URL || '';

async function authRequest(path, options = {}) {
  const response = await fetch(`${base}/api/auth${path}`, {
    ...options,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `Richiesta non riuscita (${response.status}).`);
  }
  return response.status === 204 ? null : response.json();
}

function PasswordInput({ value, onChange, placeholder, autoComplete, ...props }) {
  const [visible, setVisible] = useState(false);
  return <div className="relative">
    <input {...props} className="w-full rounded bg-slate-800 p-2 pr-11" type={visible ? 'text' : 'password'} autoComplete={autoComplete} required
      placeholder={placeholder} aria-label={placeholder} value={value} onChange={onChange} />
    <button type="button" onClick={() => setVisible(current => !current)} aria-label={visible ? 'Nascondi password' : 'Mostra password'} aria-pressed={visible}
      className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r text-slate-300 hover:bg-slate-700 hover:text-white">
      {visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
    </button>
  </div>;
}

function AccessoGestionale({ checked, onChange, disabled, email }) {
  return <label className="inline-flex items-center gap-2 text-sm text-slate-200">
    <input type="checkbox" className="h-4 w-4 accent-indigo-500" checked={checked} disabled={disabled}
      onChange={event => onChange(event.target.checked)} />
    <span>Accesso al Gestionale come Utente{email && <span className="sr-only"> per {email}</span>}</span>
  </label>;
}

export default function Utenti() {
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ email: '', password: '', role: 'user' });
  const [accessoNuovoAccount, setAccessoNuovoAccount] = useState(false);
  const [salvataggioAccount, setSalvataggioAccount] = useState(false);
  const [resetId, setResetId] = useState(null);
  const [resetPassword, setResetPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = async () => setUsers(await authRequest('/users'));

  useEffect(() => {
    authRequest('/me').then(async current => {
      if (current.role === 'admin') setUsers(await authRequest('/users'));
      setMe(current);
    }).catch(err => setError(err.message));
  }, []);

  const run = async action => {
    setError('');
    setMessage('');
    try { await action(); } catch (err) { setError(err.message); }
  };

  const salvaAccount = async action => {
    if (salvataggioAccount) return;
    setSalvataggioAccount(true);
    try { await run(action); } finally { setSalvataggioAccount(false); }
  };

  const createUser = event => {
    event.preventDefault();
    salvaAccount(async () => {
      const account = form.role === 'contabilita' ? { ...form, accesso_gestionale: accessoNuovoAccount } : form;
      await authRequest('/users', { method: 'POST', body: JSON.stringify(account) });
      setForm({ email: '', password: '', role: 'user' });
      setAccessoNuovoAccount(false);
      await refresh();
      setMessage('Account creato. Comunica la password alla persona interessata tramite un canale riservato.');
    });
  };

  const aggiornaAccessoGestionale = (user, abilitato) => salvaAccount(async () => {
    await authRequest(`/users/${user.id}/accesso-gestionale`, {
      method: 'PATCH', body: JSON.stringify({ accesso_gestionale: abilitato })
    });
    setUsers(current => current.map(account => account.id === user.id ? { ...account, accesso_gestionale: abilitato } : account));
    setMessage(`Accesso al Gestionale ${abilitato ? 'abilitato' : 'disabilitato'} per ${user.email}.`);
  });

  const resetUserPassword = event => {
    event.preventDefault();
    run(async () => {
      await authRequest(`/users/${resetId}/password`, {
        method: 'PUT', body: JSON.stringify({ password: resetPassword })
      });
      setResetPassword('');
      setResetId(null);
      setMessage('Password aggiornata. Le sessioni precedenti sono state chiuse.');
    });
  };

  const changeOwnPassword = event => {
    event.preventDefault();
    run(async () => {
      await authRequest('/me/password', {
        method: 'PUT', body: JSON.stringify({ currentPassword, newPassword })
      });
      setCurrentPassword('');
      setNewPassword('');
      navigate('/');
    });
  };

  const deleteUser = user => {
    if (!window.confirm(`Eliminare definitivamente l’account ${user.email}? L’accesso verrà revocato e le sue sessioni saranno chiuse.`)) return;
    run(async () => {
      await authRequest(`/users/${user.id}`, { method: 'DELETE' });
      if (resetId === user.id) { setResetId(null); setResetPassword(''); }
      await refresh();
      setMessage(`Account ${user.email} eliminato.`);
    });
  };

  return (
    <div className="space-y-8 text-slate-100">
      <h2 className="text-xl font-bold">Account e password</h2>
      {error && <p role="alert" className="rounded bg-red-900/40 p-3 text-red-200">{error}</p>}
      {message && <p role="status" className="rounded bg-green-900/40 p-3 text-green-200">{message}</p>}

      <form onSubmit={changeOwnPassword} className="space-y-3">
        <h3 className="font-semibold">Cambia la mia password</h3>
        <PasswordInput autoComplete="current-password" placeholder="Password attuale" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} />
        <PasswordInput autoComplete="new-password" minLength={12} placeholder="Nuova password (almeno 12 caratteri)" value={newPassword} onChange={e => setNewPassword(e.target.value)} />
        <button className="rounded bg-indigo-600 px-4 py-2" type="submit">Aggiorna password</button>
      </form>

      {me?.role === 'admin' && <>
        <form onSubmit={createUser} className="space-y-3 border-t border-slate-700 pt-6">
          <h3 className="font-semibold">Crea account individuale</h3>
          <input className="w-full rounded bg-slate-800 p-2" type="email" autoComplete="off" required placeholder="E-mail"
            value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
          <PasswordInput autoComplete="new-password" minLength={12} placeholder="Password iniziale (almeno 12 caratteri)" value={form.password}
            onChange={e => setForm({ ...form, password: e.target.value })} />
          <select className="w-full rounded bg-slate-800 p-2" value={form.role}
            onChange={e => { setForm({ ...form, role: e.target.value }); setAccessoNuovoAccount(false); }}>
            <option value="user">Utente</option><option value="contabilita">Contabilità (fatture e pagamenti)</option><option value="admin">Amministratore</option>
          </select>
          {form.role === 'contabilita' && <div><AccessoGestionale checked={accessoNuovoAccount}
            onChange={setAccessoNuovoAccount} disabled={salvataggioAccount} /></div>}
          <button className="rounded bg-indigo-600 px-4 py-2 disabled:opacity-50" disabled={salvataggioAccount} type="submit">Crea account</button>
        </form>

        <section className="space-y-3 border-t border-slate-700 pt-6">
          <h3 className="font-semibold">Account esistenti</h3>
          {users.filter(user => user.isPrimaryAccount && user.active).length !== 1 && (
            <p role="alert" className="rounded bg-amber-900/50 p-3 text-amber-100">Controlla gli account. Per gli avvisi Marketing deve esserci esattamente un account principale attivo. Contatta l’assistenza.</p>
          )}
          {users.map(user => <div key={user.id} className="flex flex-wrap items-center gap-3 border-b border-slate-700 py-2">
            <span className="min-w-52 flex-1 break-all">{user.email}{user.isPrimaryAccount && ' · Principale'}</span>
            <span>{user.role === 'admin' ? 'Amministratore' : user.role === 'contabilita' ? 'Contabilità' : 'Utente'} · {user.active ? 'Attivo' : 'Disattivato'}</span>
            {user.role === 'contabilita' && <AccessoGestionale checked={Boolean(user.accesso_gestionale)} email={user.email}
              onChange={abilitato => aggiornaAccessoGestionale(user, abilitato)} disabled={salvataggioAccount} />}
            {!user.isPrimaryAccount && <button className="rounded bg-slate-700 px-3 py-1" type="button" onClick={() => {
              setResetId(user.id); setResetPassword('');
            }}>Reimposta password</button>}
            {!user.isPrimaryAccount && user.id !== me.id && <button className="inline-flex items-center gap-1 rounded bg-red-900/40 px-3 py-1 text-red-200 hover:bg-red-900/70" type="button" onClick={() => deleteUser(user)}><Trash2 className="h-4 w-4" aria-hidden="true" />Elimina</button>}
          </div>)}
        </section>

        {resetId !== null && <form onSubmit={resetUserPassword} className="space-y-3 border-t border-slate-700 pt-6">
          <h3 className="font-semibold">Nuova password per l’account selezionato</h3>
          <PasswordInput autoComplete="new-password" minLength={12} placeholder="Nuova password (almeno 12 caratteri)" value={resetPassword} onChange={e => setResetPassword(e.target.value)} />
          <button className="rounded bg-indigo-600 px-4 py-2" type="submit">Conferma reimpostazione</button>
          <button className="ml-3 rounded bg-slate-700 px-4 py-2" type="button" onClick={() => setResetId(null)}>Annulla</button>
        </form>}
      </>}
    </div>
  );
}
