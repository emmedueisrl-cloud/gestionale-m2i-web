import { useNavigate, useLocation } from 'react-router-dom';

const Sidebar = ({ area, isOpen, setIsOpen, decorazione }) => {
  const isAccounting = area === 'contabilita';
  const navigate = useNavigate();
  const location = useLocation();

  const menu = area === 'contabilita' ? [
    { type: 'header', label: 'Elaborati pronti' },
    { type: 'item', label: '🧾 Fatturazione', path: '/contabilita/clienti' },
    { type: 'item', label: '💶 Stipendi', path: '/contabilita/dipendenti' },
    { type: 'item', label: '💰 Provvigioni', path: '/contabilita/provvigioni' },
    { type: 'item', label: '💵 Incassi e Insoluti', path: '/contabilita/incassi-insoluti' },
    { type: 'item', label: '📊 Report', path: '/contabilita/report' }
  ] : [
    { type: 'item', label: '🏠 Dashboard', path: '/admin/dashboard' },
    { type: 'item', label: '⚡ Azioni veloci', path: '/admin/azioni-veloci' },
    
    { type: 'header', label: '👥 Gestione Dipendenti' },
    { type: 'item', label: '📋 Database Dipendenti', path: '/admin/dipendenti/lista' },
    { type: 'item', label: '🔒 Elaborato Mensile Dipendenti', path: '/admin/elaborati/dipendenti' },
    { type: 'item', label: '⏰ Inserisci Ore Mensili', path: '/admin/ore/registro' },
    { type: 'item', label: '📅 Agenda Caposquadra', path: '/admin/ore/agenda' },
    { type: 'item', label: '🗓️ Prospetto Settimanale', path: '/admin/ore/prospetto' },
    { type: 'item', label: '💰 Maggiorazioni/Detrazioni', path: '/admin/dipendenti/regolazioni' },
    { type: 'item', label: '📄 Buste Paga', path: '/admin/bustepaga' },
    
    { type: 'header', label: '🏢 Gestione Clienti' },
    { type: 'item', label: '📋 Database Clienti', path: '/admin/clienti/lista' },
    { type: 'item', label: '🔒 Elaborato Mensile Clienti', path: '/admin/elaborati/clienti' },
    { type: 'item', label: '🧹 Servizi Extra', path: '/admin/clienti/servizi-extra' },
    { type: 'item', label: '💵 Sconti/Maggiorazioni Clienti', path: '/admin/clienti/regolazioni' },
    { type: 'item', label: '🧾 Gestione Fatture', path: '/contabilita/incassi-insoluti' },
    { type: 'item', label: '📋 Contabilità elaborati', path: '/contabilita/clienti' },
    { type: 'item', label: '📦 Magazzino', path: '/admin/magazzino' },
    { type: 'item', label: '📅 Appuntamenti e Preventivi', path: '/admin/preventivi' },
    
    { type: 'header', label: '📂 Gestione Documentale' },
    { type: 'item', label: '🏢 Dati e Documenti m2i', path: '/admin/azienda' },
    { type: 'item', label: '📄 Moduli Aziendali', path: '/admin/dipendenti/moduli' },
    
    { type: 'header', label: '🤖 Ai & Servizi Esterni' },
    { type: 'item', label: '📧 Posta Elettronica', path: '/admin/posta' },
    { type: 'item', label: '🤖 Report IA', path: '/admin/report' },

    { type: 'header', label: '⚙️ Amministrazione' },
    { type: 'item', label: 'Impostazioni', path: '/admin/impostazioni' }
  ];

  return (
    <>
      {/* Overlay per mobile */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Sidebar vera e propria */}
      <div 
        className={`fixed inset-y-0 left-0 z-50 border-r flex flex-col transition-transform duration-300 ease-in-out md:translate-x-0 ${isAccounting ? 'w-56 bg-white border-slate-200' : 'w-80 bg-slate-900 border-slate-800'} ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className={`flex items-center justify-center h-16 border-b shrink-0 ${isAccounting ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-800'}`}>
          {decorazione}
          <h1 className="text-2xl font-black bg-gradient-to-r from-indigo-500 to-indigo-400 bg-clip-text text-transparent tracking-tighter">
            M2I srl
          </h1>
        </div>
        <div className="flex-1 overflow-y-auto py-4 px-3 custom-scrollbar">
          <ul className="space-y-1">
            {menu.map((m, idx) => {
              if (m.type === 'header') {
                return (
                  <li key={idx} className={`mt-8 mb-3 px-3 font-black uppercase ${isAccounting ? 'text-[15px] tracking-wide text-indigo-700' : 'text-sm tracking-widest text-indigo-300/80'}`}>
                    {m.label}
                  </li>
                );
              }

              const isActive = location.pathname.startsWith(m.path);
              return (
                <li 
                  key={idx} 
                  onClick={() => {
                    navigate(m.path);
                    setIsOpen(false);
                  }}
                  className={`${isAccounting ? 'px-4 py-3 text-[17px] font-semibold' : 'pl-7 pr-3 py-2 text-sm font-medium'} rounded-lg cursor-pointer transition-colors ${isAccounting ? (isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-100') : (isActive ? 'bg-indigo-500/10 text-indigo-400' : 'text-slate-300 hover:bg-slate-800 hover:text-white')}`}
                >
                  {m.label}
                </li>
              );
            })}
          </ul>
        </div>
        
        <div className={`p-4 border-t ${isAccounting ? 'border-slate-200' : 'border-slate-800'}`}>
          <button 
            className={`w-full px-3 py-2 rounded-lg transition-colors flex items-center justify-center gap-2 ${isAccounting ? 'bg-slate-100 text-[16px] font-semibold text-slate-700 hover:bg-slate-200' : 'text-sm font-medium bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'}`}
            onClick={async () => {
              try {
                const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/auth/logout`, {
                  method: 'POST',
                  credentials: 'same-origin'
                });
                if (!response.ok) throw new Error('Logout non riuscito.');
                navigate('/');
              } catch (error) {
                window.alert(error.message);
              }
            }}
          >
            🚪 Esci / Logout
          </button>
        </div>
      </div>
    </>
  );
};

export default Sidebar;
