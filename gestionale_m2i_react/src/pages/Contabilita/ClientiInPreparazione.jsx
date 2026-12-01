import { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { contabilitaPeriod, workflowRequest } from '../../api/workflowElaborati';

const colonne = [
  ['oreLavorate', 'Ore'], ['maggiorazioni', 'Maggiorazioni'], ['sconti', 'Sconti'],
  ['imponibile', 'Imponibile'], ['importoIva', 'IVA'], ['importoRitenuta', 'Ritenuta'], ['importoTotale', 'Totale']
];

function ElencoProvvisorio({ mese, anno, periodo, euro, onCount, onClose }) {
  const dialog = useRef(null);
  const [righe, setRighe] = useState(null);
  const [errore, setErrore] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    workflowRequest(`${contabilitaPeriod('cliente', mese, anno)}/mancanti?dettaglio=1`, { signal: controller.signal })
      .then(({ righe }) => {
        if (controller.signal.aborted) return;
        const ordinate = righe.slice().sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale, 'it'));
        setRighe(ordinate);
        onCount(ordinate.length);
      })
      .catch(error => { if (!controller.signal.aborted) setErrore(error.message); });
    return () => controller.abort();
  }, [anno, mese, onCount]);

  return <dialog ref={dialog} aria-labelledby="titolo-preparazione" onCancel={event => { event.preventDefault(); onClose(); }}
    className="m-auto max-h-[85dvh] w-[min(96vw,72rem)] overflow-auto rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/60">
    <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white p-4 sm:p-5">
      <div>
        <h2 id="titolo-preparazione" className="text-xl font-bold">Clienti in preparazione</h2>
        <p className="mt-1 text-sm text-slate-600">{periodo} · Dati provvisori fino alla blindatura</p>
      </div>
      <button type="button" onClick={onClose} className="rounded border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-100">Chiudi</button>
    </header>
    {errore ? <p role="alert" className="p-5 text-red-800">{errore}</p>
      : righe === null ? <p role="status" className="p-5">Caricamento clienti…</p>
      : righe.length === 0 ? <p className="p-5">Nessun cliente in preparazione per questo mese.</p>
      : <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Dati provvisori dei clienti per {periodo}</caption>
          <thead className="bg-slate-100 text-slate-700"><tr>
            <th scope="col" className="px-4 py-3 text-left">Cliente</th>
            {colonne.map(([campo, titolo]) => <th key={campo} scope="col" className="px-3 py-3 text-right">{titolo}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-200">
            {righe.map(riga => <tr key={riga.idCliente} className="even:bg-slate-50">
              <th scope="row" className="min-w-40 px-4 py-3 text-left font-semibold">{riga.ragioneSociale}</th>
              {colonne.map(([campo]) => <td key={campo} className={`whitespace-nowrap px-3 py-3 text-right ${campo === 'importoTotale' ? 'font-bold' : ''}`}>
                {campo === 'oreLavorate' ? Number(riga[campo]).toLocaleString('it-IT') : euro(riga[campo])}
              </td>)}
            </tr>)}
          </tbody>
        </table>
      </div>}
  </dialog>;
}

export default function ClientiInPreparazione({ mese, anno, periodo, mancanti, euro, onCount }) {
  const [aperto, setAperto] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setAperto(true)}
      className={`flex min-h-[100px] min-w-[176px] flex-col justify-start rounded-xl border px-4 py-3 text-left shadow-sm focus-visible:outline focus-visible:outline-2 ${mancanti === 0 ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100' : 'border-amber-300 bg-amber-50 hover:bg-amber-100'}`}>
      <span className={`min-h-[36px] text-[14px] font-bold uppercase leading-tight ${mancanti === 0 ? 'text-emerald-900' : 'text-amber-900'}`}>Clienti in preparazione</span>
      {mancanti === 0 ? <span className="flex items-start gap-2 text-[14px] font-bold text-emerald-900"><CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />Preparazione clienti completata</span>
        : <span className="text-[22px] font-bold text-slate-900">{mancanti ?? '—'}</span>}
    </button>
    {aperto && <ElencoProvvisorio mese={mese} anno={anno} periodo={periodo} euro={euro} onCount={onCount} onClose={() => setAperto(false)} />}
  </>;
}
