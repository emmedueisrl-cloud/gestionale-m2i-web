import { useEffect, useRef, useState } from 'react';

const url = (import.meta.env.VITE_API_URL || '') + '/api/tema-natalizio';

export function useTemaNatalizio(currentUser) {
  const [attivo, setAttivo] = useState(null);
  const [salvataggio, setSalvataggio] = useState(false);
  const [errore, setErrore] = useState('');
  const lettura = useRef(null);

  // L'utente viene aggiornato anche quando la scheda torna in primo piano.
  useEffect(() => {
    if (salvataggio) return;
    const controller = new AbortController();
    lettura.current = controller;
    fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setAttivo(data.attivo);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAttivo(null);
      });
    return () => controller.abort();
  }, [currentUser, salvataggio]);

  async function cambiaTema() {
    lettura.current?.abort();
    setSalvataggio(true);
    setErrore('');
    try {
      const response = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attivo: !attivo })
      });
      if (!response.ok) throw new Error();
      setAttivo((await response.json()).attivo);
    } catch {
      setErrore('Impossibile salvare il tema. Riprova.');
    } finally {
      setSalvataggio(false);
    }
  }

  return { attivo, salvataggio, errore, cambiaTema, amministratore: currentUser?.role === 'admin' };
}
