import React from 'react';
import { Outlet, NavLink, useLocation, useOutletContext } from 'react-router-dom';

const ImpostazioniLayout = () => {
  const location = useLocation();
  const tema = useOutletContext();

  const navItems = [
    { path: '/admin/impostazioni/email', label: '✉️ Impostazioni Mail' },
    { path: '/admin/impostazioni/log', label: '🕒 Log Sistema' },
    { path: '/admin/impostazioni/autodiagnosi', label: '🩺 Autodiagnosi' },
    { path: '/admin/impostazioni/operatori', label: '👥 Operatori' },
    { path: '/admin/impostazioni/backup', label: '💾 Backup Dati' },
    { path: '/admin/impostazioni/utenti', label: '👤 Account Utenti' },
    { path: '/admin/impostazioni/caricamento-dati', label: '📄 Caricamento dati fatturazione' }
  ];

  return (
    <div style={styles.layout}>
      <h1 style={styles.pageTitle}>Impostazioni di Sistema</h1>
      <p style={styles.pageSubtitle}>Gestisci le configurazioni globali e visualizza i registri operativi.</p>

      {tema?.amministratore && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700 bg-slate-800 px-5 py-4">
          <div>
            <h2 className="font-semibold text-slate-100">Tema natalizio</h2>
            <p className="text-sm text-slate-300">Per tutti gli account, anche in Contabilità.</p>
            {tema.errore && <p role="alert" className="text-sm text-rose-300">{tema.errore}</p>}
          </div>
          {tema.attivo === null ? <span role="status">Tema non disponibile</span> : (
            <button type="button" role="switch" aria-label="Tema natalizio" aria-checked={tema.attivo}
              disabled={tema.salvataggio} onClick={tema.cambiaTema}
              className="flex items-center gap-3 rounded-lg border border-slate-600 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-60">
              {tema.salvataggio ? 'Salvataggio…' : tema.attivo ? 'Disattiva' : 'Attiva'}
              <span className={`flex h-6 w-11 rounded-full p-1 ${tema.attivo ? 'justify-end bg-emerald-600' : 'bg-slate-500'}`}>
                <span className="h-4 w-4 rounded-full bg-white" />
              </span>
            </button>
          )}
        </div>
      )}

      <div style={styles.container}>
        {/* Sidebar Impostazioni */}
        <div style={styles.sidebar}>
          <ul style={styles.navList}>
            {navItems.map((item) => (
              <li key={item.path}>
                <NavLink
                  to={item.path}
                  style={({ isActive }) => ({
                    ...styles.navLink,
                    ...(isActive || location.pathname === item.path ? styles.navLinkActive : {})
                  })}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>

        {/* Contenuto Principale */}
        <div style={styles.content}>
          <Outlet />
        </div>
      </div>
    </div>
  );
};

const styles = {
  layout: {
    padding: '24px',
    maxWidth: '1200px',
    margin: '0 auto',
  },
  pageTitle: {
    fontSize: '28px',
    fontWeight: '700',
    color: 'var(--text-primary)',
    marginBottom: '8px',
  },
  pageSubtitle: {
    fontSize: '15px',
    color: 'var(--text-secondary)',
    marginBottom: '32px',
  },
  container: {
    display: 'flex',
    gap: '32px',
    alignItems: 'flex-start',
  },
  sidebar: {
    width: '280px',
    background: 'var(--bg-card)',
    borderRadius: '16px',
    padding: '20px',
    border: '1px solid var(--border-color)',
    flexShrink: 0,
  },
  navList: {
    listStyle: 'none',
    padding: 0,
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    padding: '12px 16px',
    borderRadius: '12px',
    color: 'var(--text-secondary)',
    textDecoration: 'none',
    fontWeight: '500',
    transition: 'all 0.2s',
  },
  navLinkActive: {
    background: 'var(--primary)',
    color: 'white',
  },
  content: {
    flex: 1,
    background: 'var(--bg-card)',
    borderRadius: '16px',
    padding: '32px',
    border: '1px solid var(--border-color)',
    minHeight: '600px',
  }
};

export default ImpostazioniLayout;
