import { EmailPreventivo, WhatsApp } from './InvioPreventivo';
import React, { useState, useEffect } from 'react';
import { X, FileText, User, MapPin, Euro, Briefcase, ListTodo, Building2 } from 'lucide-react';
import { recuperaElencoClienti } from '../../api/clienti';
import ModernModal from '../../components/ui/ModernModal';

const API_URL = (import.meta.env.VITE_API_URL || '') + '/api';
const EXTRA_TEXT = `In riferimento alla Vostra richiesta, Vi proponiamo il seguente servizio extra:\n\n{{servizi}}\n\nLuogo del servizio: {{indirizzo}}\n\nCosto del servizio: {{costo}}\n\nIl presente importo si riferisce al singolo intervento descritto.\n\nCordiali saluti.\n\nM2I S.r.l.`;

const NuovoPreventivoModal = ({ onClose, onSuccess, appuntamento = null, preventivo = null }) => {
  const savedContent = (() => { try { return JSON.parse(preventivo?.contenuto_json || '{}'); } catch { return {}; } })();
  const [isCliente, setIsCliente] = useState(Boolean(preventivo?.cliente_prospect_id));
  const [clienti, setClienti] = useState([]);
  const [appuntamenti, setAppuntamenti] = useState([]);
  const [proforme, setProforme] = useState([]);
  const [proformaId, setProformaId] = useState('');
  const [searchCliente, setSearchCliente] = useState('');
  
  const [formData, setFormData] = useState({
    cliente_prospect_id: preventivo?.cliente_prospect_id || '',
    ragione_sociale_prospect: preventivo?.ragione_sociale_prospect || appuntamento?.nominativo || '',
    oggetto: savedContent.oggetto || (preventivo?.tipo_prezzo === 'Extra' ? 'Servizio extra' : 'Preventivo per pulizie ordinarie'),
    indirizzo_locali: preventivo?.indirizzo_locali || appuntamento?.luogo || '',
    appuntamento_id: preventivo?.appuntamento_id || appuntamento?.id || '',
    titolo_documento: savedContent.titolo_documento || 'PREVENTIVO N° {{numero}}',
    riga_data: savedContent.riga_data || 'Roma, {{data}}',
    destinatario_label: savedContent.destinatario_label || 'Spett.le',
    oggetto_label: savedContent.oggetto_label || 'Oggetto:',
    tipo_prezzo: preventivo?.tipo_prezzo || 'Mensile',
    costo_mensile: preventivo?.costo_mensile ?? '',
    commerciale: preventivo?.commerciale || '',
    servizi_inclusi: preventivo?.servizi_inclusi || 'Spazzatura e lavaggio pavimenti; spolveratura superfici; pulizia servizi igienici; vuotatura cestini e, all’occorrenza, sostituzione dei relativi sacchetti.',
    testo_corpo: savedContent.testo_corpo || (preventivo?.tipo_prezzo === 'Extra' ? EXTRA_TEXT : '')
  });

  const [loading, setLoading] = useState(false);
  const [alertModal, setAlertModal] = useState({ isOpen: false, type: 'info', title: '', content: '' });

  const isEditing = Boolean(preventivo);
  const needsBody = isEditing && !savedContent.testo_corpo && preventivo.tipo_prezzo !== 'Extra';
  useEffect(() => {
    let active = true;
    const fetchClienti = async () => {
      try {
        const data = await recuperaElencoClienti();
        // recuperaElencoClienti already returns only active clients (attivo === 'SI')
        setClienti(data || []);
      } catch (err) {
        console.error(err);
      }
    };
    fetchClienti();
    fetch(`${API_URL}/appuntamenti-preventivi`, { credentials: 'same-origin' })
      .then(response => response.ok ? response.json() : [])
      .then(setAppuntamenti)
      .catch(() => setAppuntamenti([]));
    fetch(`${API_URL}/preventivi-proforme`, { credentials: 'same-origin' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Impossibile caricare le proforme.')))
      .then(items => {
        if (!active) return;
        setProforme(items);
        if (items.length && !isEditing) {
          setProformaId(String(items[0].id));
          setFormData(previous => ({ ...previous, titolo_documento: items[0].titolo_documento, riga_data: items[0].riga_data, destinatario_label: items[0].destinatario_label, oggetto_label: items[0].oggetto_label, oggetto: previous.tipo_prezzo === 'Extra' ? previous.oggetto : items[0].oggetto, servizi_inclusi: items[0].servizi_inclusi, testo_corpo: previous.tipo_prezzo === 'Extra' ? EXTRA_TEXT : items[0].testo_corpo }));
        }
        if (items.length && needsBody) {
          setFormData(previous => previous.testo_corpo ? previous : { ...previous, testo_corpo: items[0].testo_corpo });
        }
      })
      .catch(err => setAlertModal({ isOpen: true, type: 'error', title: 'Proforme non disponibili', content: err.message, primaryAction: { label: 'Chiudi', onClick: () => setAlertModal({ isOpen: false }) } }));
    return () => { active = false; };
  }, [isEditing, needsBody]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'tipo_prezzo') {
      setFormData(prev => ({ ...prev, tipo_prezzo: value, oggetto: value === 'Extra' && prev.oggetto === 'Preventivo per pulizie ordinarie' ? 'Servizio extra' : value !== 'Extra' && prev.oggetto === 'Servizio extra' ? 'Preventivo per pulizie ordinarie' : prev.oggetto, testo_corpo: value === 'Extra' ? EXTRA_TEXT : prev.tipo_prezzo === 'Extra' ? proforme.find(item => String(item.id) === proformaId)?.testo_corpo || proforme[0]?.testo_corpo || prev.testo_corpo : prev.testo_corpo }));
      return;
    }
    setFormData(prev => ({ ...prev, [name]: value }));
    
    // Se seleziono un cliente, aggiorno la ragione sociale testuale e l'indirizzo
    if (name === 'cliente_prospect_id' && value !== '') {
      const c = clienti.find(cl => cl.id.toString() === value.toString());
      if (c) {
        setFormData(prev => ({ 
          ...prev, 
          ragione_sociale_prospect: c.ragione_sociale,
          indirizzo_locali: c.indirizzo_sede_legale || ''
        }));
      }
    }
  };

  const [waQuote, setWaQuote] = useState(null);
  const [compose, setCompose] = useState(false);
  const contact = clienti.find(c => String(c.id) === String(formData.cliente_prospect_id));
  const appointment = appuntamenti.find(a => String(a.id) === String(formData.appuntamento_id));
  async function saveQuote() {
      const res = await fetch(preventivo ? `${API_URL}/preventivi/${encodeURIComponent(preventivo.id)}` : `${API_URL}/preventivi/generate`, {
        method: preventivo ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.data) throw new Error(result.error || 'Errore durante la generazione del preventivo');
      return result.data;
  }

  const handleSubmit = async e => {
    e.preventDefault();
    const action = e.nativeEvent.submitter?.value;
    if (action === 'email') {
      setCompose(true);
      return;
    }
    setLoading(true);
    try {
      const quote = await saveQuote();
      if (action === 'whatsapp') {
        setWaQuote({ ...quote, telefono_contatto: contact?.telefono || appointment?.telefono || '' });
      } else onSuccess();
    } catch (err) {
      setAlertModal({ isOpen: true, type: 'error', title: 'Errore', content: err.message,
        primaryAction: { label: 'Chiudi', onClick: () => setAlertModal({ isOpen: false }) } });
    } finally { setLoading(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[1000] p-4">
      <div className="bg-slate-800 w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden border border-slate-700 flex flex-col max-h-[90vh]">
        <div className="flex justify-between items-center px-6 py-4 border-b border-slate-700 bg-slate-900/50 shrink-0">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <FileText className="text-indigo-400" size={24} /> {preventivo ? `Modifica preventivo ${preventivo.numero_preventivo}` : 'Crea nuovo preventivo'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors p-1 rounded-lg hover:bg-slate-700">
            <X size={24} />
          </button>
        </div>
        
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
          <div className="p-6 overflow-y-auto flex-1 space-y-6">
            {preventivo && !preventivo.contenuto_json && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">Per questo preventivo precedente non era stato salvato il testo originale. Controlla tutti i campi e il testo prima di generare la nuova versione.</p>}
            <label className="block text-sm font-semibold text-slate-300">Proforma di testo
              <select value={proformaId} onChange={event => {
                const id = event.target.value;
                setProformaId(id);
                const selected = proforme.find(item => String(item.id) === id);
                if (selected) setFormData(previous => ({ ...previous, titolo_documento: selected.titolo_documento, riga_data: selected.riga_data, destinatario_label: selected.destinatario_label, oggetto_label: selected.oggetto_label, oggetto: selected.oggetto, servizi_inclusi: selected.servizi_inclusi, testo_corpo: previous.tipo_prezzo === 'Extra' ? EXTRA_TEXT : selected.testo_corpo }));
              }} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white">
                <option value="">Testo personalizzato</option>
                {proforme.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-300">Titolo documento<input required maxLength={200} name="titolo_documento" value={formData.titolo_documento} onChange={handleChange} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white" /></label>
              <label className="block text-sm font-semibold text-slate-300">Riga data<input required maxLength={200} name="riga_data" value={formData.riga_data} onChange={handleChange} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white" /></label>
              <label className="block text-sm font-semibold text-slate-300">Intestazione destinatario<input required maxLength={100} name="destinatario_label" value={formData.destinatario_label} onChange={handleChange} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white" /></label>
              <label className="block text-sm font-semibold text-slate-300">Etichetta oggetto<input required maxLength={100} name="oggetto_label" value={formData.oggetto_label} onChange={handleChange} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white" /></label>
            </div>
            <label className="block text-sm font-semibold text-slate-300">Collega a un appuntamento (facoltativo)
              <select value={formData.appuntamento_id} onChange={event => {
                const id = event.target.value;
                const selected = appuntamenti.find(item => String(item.id) === id);
                setFormData(prev => ({ ...prev, appuntamento_id: id, ragione_sociale_prospect: selected?.nominativo || prev.ragione_sociale_prospect, indirizzo_locali: selected?.luogo || prev.indirizzo_locali }));
              }} className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white">
                <option value="">Nessun appuntamento</option>
                {appuntamenti.map(item => <option key={item.id} value={item.id}>{item.nominativo} · {item.dataOra.slice(0, 10)}</option>)}
              </select>
            </label>
            
            <div className="flex bg-slate-900/50 p-1 rounded-xl border border-slate-700/50">
              <button 
                type="button" 
                className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-bold transition-all flex items-center justify-center gap-2 ${!isCliente ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'}`}
                onClick={() => { setIsCliente(false); setFormData(p => ({...p, cliente_prospect_id: ''})); }}
              >
                <User size={16} /> Cliente non in database
              </button>
              <button 
                type="button" 
                className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-bold transition-all flex items-center justify-center gap-2 ${isCliente ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'}`}
                onClick={() => setIsCliente(true)}
              >
                <Building2 size={16} /> Cliente Esistente
              </button>
            </div>

            <div className="space-y-4">
              {isCliente ? (
                <div className="relative">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                    <User className="text-slate-400" size={16} /> Seleziona Cliente
                  </label>
                  
                  {formData.cliente_prospect_id ? (
                    <div className="flex items-center justify-between p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl">
                      <span className="font-bold">{formData.ragione_sociale_prospect}</span>
                      <button 
                        type="button"
                        onClick={() => {
                          setFormData(prev => ({...prev, cliente_prospect_id: '', ragione_sociale_prospect: '', indirizzo_locali: ''}));
                          setSearchCliente('');
                        }}
                        className="text-slate-400 hover:text-white"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <input 
                        type="text"
                        placeholder="Digita per cercare un cliente..."
                        value={searchCliente}
                        onChange={(e) => setSearchCliente(e.target.value)}
                        className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600"
                        autoComplete="off"
                      />
                      
                      {clienti.length > 0 && (
                        <div className="absolute z-10 w-full mt-1 bg-slate-800 border border-slate-700 rounded-xl shadow-xl max-h-48 overflow-y-auto">
                          {clienti.filter(c => c.ragione_sociale?.toLowerCase().includes(searchCliente.toLowerCase())).length === 0 ? (
                            <div className="p-3 text-sm text-slate-400 text-center">Nessun cliente trovato</div>
                          ) : (
                            clienti.filter(c => c.ragione_sociale?.toLowerCase().includes(searchCliente.toLowerCase())).map(c => (
                              <button
                                key={c.id}
                                type="button"
                                className="w-full text-left p-3 text-sm text-white hover:bg-slate-700 transition-colors border-b border-slate-700/50 last:border-0"
                                onClick={() => {
                                  const address = `${c.indirizzo_sede || ''} ${c.civico_sede || ''}`.trim();
                                  const city = `${c.cap || ''} ${c.citta || ''} ${c.provincia ? '(' + c.provincia + ')' : ''}`.trim();
                                  const fullAddress = [address, city].filter(Boolean).join(', ');

                                  setFormData(prev => ({ 
                                    ...prev, 
                                    cliente_prospect_id: c.id,
                                    ragione_sociale_prospect: c.ragione_sociale,
                                    indirizzo_locali: fullAddress || ''
                                  }));
                                  setSearchCliente('');
                                }}
                              >
                                <span className="block font-bold">{c.ragione_sociale}</span>
                                {(c.indirizzo_sede || c.citta) && (
                                  <span className="block text-xs text-slate-400 mt-0.5">
                                    {`${c.indirizzo_sede || ''} ${c.citta ? '- ' + c.citta : ''}`}
                                  </span>
                                )}
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                    <User className="text-slate-400" size={16} /> Ragione Sociale
                  </label>
                  <input 
                    type="text" 
                    name="ragione_sociale_prospect" 
                    value={formData.ragione_sociale_prospect} 
                    onChange={handleChange} 
                    required 
                    className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600" 
                    placeholder="Es. Mario Rossi S.r.l." 
                  />
                </div>
              )}

              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                  <MapPin className="text-slate-400" size={16} /> Indirizzo Locali
                </label>
                <input 
                  type="text" 
                  name="indirizzo_locali" 
                  value={formData.indirizzo_locali} 
                  onChange={handleChange} 
                  className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600" 
                  placeholder="Indirizzo dove verrà svolto il servizio" 
                />
              </div>

              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                  <Briefcase className="text-slate-400" size={16} /> Oggetto
                </label>
                <input 
                  type="text" 
                  name="oggetto" 
                  value={formData.oggetto} 
                  onChange={handleChange} 
                  required
                  className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600" 
                />
              </div>

              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                  <ListTodo className="text-slate-400" size={16} /> Servizi Inclusi
                </label>
                <textarea 
                  name="servizi_inclusi" 
                  value={formData.servizi_inclusi} 
                  onChange={handleChange} 
                  required
                  rows="3"
                  className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600 resize-none" 
                />
              </div>

              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2"><FileText className="text-slate-400" size={16} /> Testo del preventivo</label>
                <textarea name="testo_corpo" value={formData.testo_corpo} onChange={handleChange} required maxLength={20000} rows={15} className="w-full rounded-xl border border-slate-700 bg-slate-900/50 p-3 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                <p className="mt-2 text-xs text-slate-400">Puoi modificare il testo per questo preventivo senza cambiare la proforma salvata. Segnaposto: {'{{cliente}}'}, {'{{indirizzo}}'}, {'{{oggetto}}'}, {'{{servizi}}'}, {'{{tipo_prezzo}}'}, {'{{costo}}'}, {'{{numero}}'}, {'{{data}}'}.</p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
                    <FileText className="text-slate-400" size={16} /> Tipo Prezzo
                  </label>
                  <select 
                    name="tipo_prezzo" 
                    value={formData.tipo_prezzo} 
                    onChange={handleChange} 
                    className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  >
                    <option value="Mensile">Mensile</option>
                    <option value="Orario">Orario</option>
                    <option value="Extra">Extra · servizio singolo</option>
                  </select>
                </div>
                <div>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2 truncate" title={`Costo ${formData.tipo_prezzo} (€)`}>
                    <Euro className="text-slate-400 shrink-0" size={16} /> {formData.tipo_prezzo === 'Extra' ? 'Costo servizio (€)' : `Costo ${formData.tipo_prezzo} (€)`}
                  </label>
                  <input 
                    type="number" 
                    step="0.01" 
                    name="costo_mensile" 
                    value={formData.costo_mensile} 
                    onChange={handleChange} 
                    required 
                    className="w-full p-3 bg-slate-900/50 border border-slate-700 text-white rounded-xl focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-slate-600" 
                    placeholder="Es. 500.00" 
                  />
                </div>
              </div>
            </div>

          </div>
          
          <div className="p-3 border-t border-slate-700 bg-slate-800 shrink-0 flex flex-wrap justify-end gap-2 text-sm">
            <button 
              type="button" 
              onClick={onClose} 
              className="px-5 py-2.5 rounded-xl font-bold text-slate-300 bg-slate-700 hover:bg-slate-600 transition-colors"
            >
              Annulla
            </button>
            <button 
              type="submit" 
              disabled={loading}
              className="px-5 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-500 transition-colors disabled:opacity-50 flex items-center gap-2 shadow-lg shadow-indigo-500/20"
            >
              {loading ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Generazione...
                </>
              ) : (
                preventivo ? 'Salva nuova versione PDF' : 'Genera PDF e salva'
              )}
            </button>
            <button type="submit" value="whatsapp" disabled={loading} className="rounded-xl border border-emerald-500 px-3 py-2 text-sm font-bold text-emerald-200 hover:bg-emerald-600/20">Salva e apri WhatsApp</button>
            <button type="submit" value="email" disabled={loading} className="rounded-xl border border-indigo-400 px-4 py-2 font-bold text-indigo-100 hover:bg-indigo-500/20">Invia via email</button>
          </div>
        </form>
      </div>
      {waQuote && <WhatsApp quote={waQuote} close={() => { setWaQuote(null); onSuccess(); }} />}
      {compose && <EmailPreventivo
        quote={{ ...formData, numero_preventivo: preventivo?.numero_preventivo, data_preventivo: preventivo?.data_preventivo,
          email_contatto: contact?.email || appointment?.email || '' }}
        saveQuote={saveQuote}
        close={saved => { setCompose(false); if (saved) onSuccess(); }}
      />}
      <ModernModal 
        {...alertModal}
        onClose={() => setAlertModal({ isOpen: false })}
      />
    </div>
  );
};

export default NuovoPreventivoModal;
