import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Building2, Loader2, Plus, Eye, Edit, Trash2, Power, FileText, CalendarX } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import DataTable from '../../components/ui/DataTable';
import ModernModal from '../../components/ui/ModernModal';
import { recuperaTuttiIClienti, recuperaClientiCestinati, eliminaCliente, ripristinaCliente, cessaCliente, riattivaCliente, annullaRiattivazioneCliente } from '../../api/clienti';

export default function ClientiPage() {
  const navigate = useNavigate();
  const [clienti, setClienti] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewCestino, setViewCestino] = useState(false);
  const [modal, setModal] = useState({ isOpen: false, type: 'info', title: '', content: '' });
  const dataCessazioneRef = useRef(null);
  const dataRiattivazioneRef = useRef(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      let data = [];
      if (viewCestino) {
        data = await recuperaClientiCestinati();
      } else {
        data = await recuperaTuttiIClienti();
      }
      setClienti(data || []);
    } catch (error) {
      console.error("Errore recupero clienti:", error);
    } finally {
      setIsLoading(false);
    }
  }, [viewCestino]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleElimina = async (idToEliminate) => {
    if (!idToEliminate) return;
    try {
      await eliminaCliente(idToEliminate);
      setModal({
        isOpen: true,
        type: 'success',
        title: 'Spostato nel Cestino',
        content: 'Il cliente è stato cessato e spostato nel cestino. I suoi dati sono conservati e potrà essere ripristinato.',
        primaryAction: {
          label: 'Chiudi',
          onClick: () => {
            setModal({ isOpen: false });
            loadData();
          }
        }
      });
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'error',
        title: 'Errore Cancellazione',
        content: error.message || 'Si è verificato un errore durante l\'eliminazione.',
        primaryAction: { label: 'Chiudi', onClick: () => setModal({ isOpen: false }) }
      });
    }
  };

  const handleCessa = async (id, dataCessazione) => {
    try {
      await cessaCliente(id, dataCessazione);
      loadData();
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'error',
        title: 'Attenzione',
        content: error.message || 'Errore durante la cessazione.',
        primaryAction: { label: 'Chiudi', onClick: () => setModal({ isOpen: false }) }
      });
    }
  };

  const handleRiattiva = async (id, dataRiattivazione) => {
    try {
      await riattivaCliente(id, dataRiattivazione);
      loadData();
    } catch (error) {
      setModal({
        isOpen: true,
        type: 'error',
        title: 'Attenzione',
        content: error.message || 'Errore durante la riattivazione.',
        primaryAction: { label: 'Chiudi', onClick: () => setModal({ isOpen: false }) }
      });
    }
  };

  const handleAnnullaRiattivazione = async (id) => {
    try {
      await annullaRiattivazioneCliente(id);
      loadData();
    } catch (error) {
      setModal({ isOpen: true, type: 'error', title: 'Attenzione',
        content: error.message || 'Errore durante l’annullamento della riattivazione.',
        primaryAction: { label: 'Chiudi', onClick: () => setModal({ isOpen: false }) } });
    }
  };

  const handleRipristina = async (cli) => {
    try {
      await ripristinaCliente(cli.id);
      loadData();
    } catch  {
      setModal({
        isOpen: true,
        type: 'error',
        title: 'Attenzione',
        content: 'Errore durante il ripristino.',
        primaryAction: { label: 'Chiudi', onClick: () => setModal({ isOpen: false }) }
      });
    }
  };

  const columns = [
    { header: 'ID', accessor: 'id' },
    { header: 'Ragione Sociale', accessor: 'ragione_sociale' },
    { header: 'Tipo', accessor: 'tipo_cliente', render: row => row.tipo_cliente === 'PRIVATO' ? 'Privato' : row.partita_iva ? 'Partita IVA' : 'Solo CF' },
    { header: 'Partita IVA', accessor: 'partita_iva' },
    { header: 'Codice fiscale', accessor: 'codice_fiscale' },
    { 
      header: 'Stato', 
      accessor: 'attivo',
      render: (row) => {
        let stato = row.attivo === 'SI' ? 'Attivo' : (row.attivo === 'Cessato'
          ? row.data_riattivazione_programmata
            ? `Cessato · riattivazione ${row.data_riattivazione_programmata.split('-').reverse().join('/')}`
            : `Cessato${row.data_cessazione ? ` dal ${row.data_cessazione.split('-').reverse().join('/')}` : ''}`
          : (row.attivo === 'Bozza' ? 'Bozza' : 'Non Attivo'));
        let colorClass = row.attivo === 'SI' ? 'bg-emerald-500/20 text-emerald-300' : (row.attivo === 'Cessato' ? 'bg-fuchsia-500/20 text-fuchsia-400' : (row.attivo === 'Bozza' ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-500/20 text-slate-300'));
        
        return (
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${colorClass}`}>
            {stato}
          </span>
        );
      }
    },
    {
      header: 'Azioni',
      sortable: false,
      render: (row) => (
        <div className="flex items-center gap-2">
          {!viewCestino ? (
            <>
              <button 
                onClick={() => navigate(`/admin/clienti/scheda/${row.id}`)}
                className="flex items-center justify-center p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-300 hover:text-indigo-400 hover:border-indigo-500/50 hover:bg-indigo-500/10 transition-all shadow-sm"
                title="Vedi Scheda"
              >
                <Eye className="w-4 h-4" />
              </button>
              <button 
                onClick={() => navigate(`/admin/clienti/modifica?id=${row.id}`)}
                className="flex items-center justify-center p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-300 hover:text-amber-400 hover:border-amber-500/50 hover:bg-amber-500/10 transition-all shadow-sm"
                title="Modifica"
              >
                <Edit className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => navigate(`/admin/clienti/contratto/${encodeURIComponent(row.id)}`)}
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-200 hover:border-indigo-500/50 hover:text-indigo-300"
                title="Crea contratto d'appalto">
                <FileText className="h-4 w-4" /> Contratto
              </button>

              {row.attivo !== 'Cessato' ? (
                <button 
                  onClick={() => {
                    setModal({
                      isOpen: true,
                      type: 'warning',
                      title: 'Conferma Cessazione',
                      content: (
                        <div className="space-y-3 text-left">
                          <p>Indica la data di cessazione di {row.ragione_sociale}. Puoi scegliere una data precedente a oggi, ma non precedente al primo giorno dell’ultimo mese blindato.</p>
                          <label className="block font-semibold text-slate-200" htmlFor="data-cessazione-cliente">Data di cessazione</label>
                          <input id="data-cessazione-cliente" ref={dataCessazioneRef} type="date" required
                            defaultValue={new Date().toLocaleDateString('sv-SE')}
                            max={new Date().toLocaleDateString('sv-SE')}
                            className="w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-white" />
                        </div>
                      ),
                      primaryAction: {
                        label: 'Cessa Cliente',
                        onClick: () => {
                          const data = dataCessazioneRef.current?.value;
                          if (!data) { window.alert('Seleziona la data di cessazione.'); return; }
                          setModal({ isOpen: false });
                          handleCessa(row.id, data);
                        }
                      },
                      secondaryAction: {
                        label: 'Annulla',
                        onClick: () => {
                          setModal({ isOpen: false });
                        }
                      }
                    });
                  }}
                  className="flex items-center justify-center p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-300 hover:text-fuchsia-400 hover:border-fuchsia-500/50 hover:bg-fuchsia-500/10 transition-all shadow-sm"
                  title="Cessa Cliente"
                >
                  <Power className="w-4 h-4" />
                </button>
              ) : (
                <button 
                  onClick={() => {
                    setModal({
                      isOpen: true,
                      type: 'warning',
                      title: row.data_riattivazione_programmata ? 'Modifica riattivazione programmata' : 'Riattiva Cliente',
                      content: (
                        <div className="space-y-3 text-left">
                          <p>Indica da quando {row.ragione_sociale} sarà attivo. Se scegli una data futura, resterà cessato fino a quel giorno ma potrai già preparare l’elaborato del mese previsto.</p>
                          <p className="text-xs text-amber-200">Una data a metà mese include il cliente nell’elaborato dell’intero mese; verifica manualmente il corrispettivo.</p>
                          <label className="block font-semibold text-slate-200" htmlFor="data-riattivazione-cliente">Data di riattivazione</label>
                          <input id="data-riattivazione-cliente" ref={dataRiattivazioneRef} type="date" required
                            defaultValue={row.data_riattivazione_programmata || new Date().toLocaleDateString('sv-SE')}
                            min={row.data_cessazione || undefined}
                            className="w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-white" />
                        </div>
                      ),
                      primaryAction: {
                        label: row.data_riattivazione_programmata ? 'Aggiorna data' : 'Conferma riattivazione',
                        onClick: () => {
                          const data = dataRiattivazioneRef.current?.value;
                          if (!data) { window.alert('Seleziona la data di riattivazione.'); return; }
                          setModal({ isOpen: false });
                          handleRiattiva(row.id, data);
                        }
                      },
                      secondaryAction: { label: 'Annulla', onClick: () => setModal({ isOpen: false }) }
                    });
                  }}
                  className="flex items-center justify-center p-1.5 bg-slate-900 border border-emerald-700 rounded-lg text-emerald-400 hover:bg-emerald-500/20 transition-all shadow-sm"
                  title={row.data_riattivazione_programmata ? 'Modifica riattivazione programmata' : 'Riattiva Cliente'}
                >
                  <Power className="w-4 h-4" />
                </button>
              )}

              {row.attivo === 'Cessato' && row.data_riattivazione_programmata && (
                <button onClick={() => setModal({ isOpen: true, type: 'warning',
                  title: 'Annulla riattivazione programmata',
                  content: `Annullare la riattivazione di ${row.ragione_sociale}? I dati già preparati per il periodo futuro devono essere rimossi prima.`,
                  primaryAction: { label: 'Annulla programmazione', onClick: () => {
                    setModal({ isOpen: false }); handleAnnullaRiattivazione(row.id);
                  } },
                  secondaryAction: { label: 'Indietro', onClick: () => setModal({ isOpen: false }) }
                })} className="flex items-center justify-center p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-amber-300 hover:border-amber-500/50"
                  title="Annulla riattivazione programmata" aria-label="Annulla riattivazione programmata">
                  <CalendarX className="w-4 h-4" />
                </button>
              )}

              <button 
                onClick={() => {
                  setModal({
                    isOpen: true,
                    type: 'warning',
                    title: 'Conferma Eliminazione',
                    content: `Spostare ${row.ragione_sociale} nel cestino e cessarlo automaticamente? Non è possibile se compare in un mese blindato: in quel caso usa “Cessa Cliente”.`,
                    primaryAction: {
                      label: 'Elimina',
                      onClick: () => handleElimina(row.id)
                    },
                    secondaryAction: {
                      label: 'Annulla',
                      onClick: () => {
                        setModal({ isOpen: false });
                      }
                    }
                  });
                }}
                className="flex items-center justify-center p-1.5 bg-slate-900 border border-slate-700 rounded-lg text-slate-300 hover:text-red-400 hover:border-red-500/50 hover:bg-red-500/10 transition-all shadow-sm"
                title="Sposta in Cestino"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          ) : (
            <button 
              onClick={() => handleRipristina(row)}
              className="flex items-center justify-center px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-400 hover:bg-emerald-500 hover:text-white transition-all shadow-sm text-xs font-bold uppercase tracking-wider"
            >
              Ripristina
            </button>
          )}
        </div>
      )
    }
  ];

  return (
    <div className="p-6 w-full space-y-6">
      
      {/* HEADER SECTION */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-800 p-6 rounded-2xl shadow-sm border border-slate-700">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-indigo-500/20 rounded-xl">
            <Building2 className="w-8 h-8 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-50 uppercase tracking-tight">Database Clienti</h1>
            <p className="text-slate-400 text-sm mt-1">Gestisci l'anagrafica e visualizza i clienti attivi.</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setViewCestino(!viewCestino)}
            className={`px-4 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-2 ${
              viewCestino 
                ? 'bg-slate-700 text-slate-200 hover:bg-slate-600 border border-slate-600' 
                : 'bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/20'
            }`}
          >
            <Trash2 className="w-4 h-4" />
            {viewCestino ? 'Torna all\'Elenco' : 'Cestino Clienti'}
          </button>
          
          {!viewCestino && (
            <button type="button" onClick={() => navigate('/admin/azioni-veloci?tipo=visura')}
              className="flex items-center gap-2 rounded-xl border border-indigo-500/50 bg-indigo-500/10 px-5 py-2.5 text-sm font-bold text-indigo-200 hover:bg-indigo-500/20">
              <FileText className="h-5 w-5" /> Importa visura
            </button>
          )}
          {!viewCestino && (
            <button 
              onClick={() => navigate('/admin/clienti/nuovo')}
              className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold transition-all shadow-lg shadow-indigo-500/25 active:scale-95"
            >
              <Plus className="w-5 h-5" />
              Nuovo Cliente
            </button>
          )}
        </div>
      </div>

      {/* LIST SECTION */}
      <div className="bg-slate-800 rounded-2xl shadow-sm border border-slate-700 overflow-hidden">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center p-20 text-slate-400">
            <Loader2 className="w-10 h-10 animate-spin mb-4 text-indigo-500" />
            <p className="text-sm font-medium">Caricamento in corso...</p>
          </div>
        ) : (
          <DataTable 
            data={clienti} 
            columns={columns} 
            searchPlaceholder="Cerca per ragione sociale, partita IVA..."
            emptyMessage={viewCestino ? "Nessun cliente nel cestino." : "Nessun cliente trovato. Clicca su 'Nuovo Cliente' per iniziare."}
          />
        )}
      </div>

      {/* MODAL */}
      <ModernModal 
        isOpen={modal.isOpen}
        type={modal.type}
        title={modal.title}
        message={modal.content}
        primaryAction={modal.primaryAction}
        secondaryAction={modal.secondaryAction}
        onClose={() => {
          if(!modal.primaryAction) setModal({ ...modal, isOpen: false });
        }}
      />

    </div>
  );
}
