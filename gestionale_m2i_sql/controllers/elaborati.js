const { knex } = require('../db');
const { dataIso } = require('../cessazioni_dipendenti');
const { calcolaImportiFatturaCliente } = require('../valori_contabilita_clienti');

module.exports = {
  // ==========================================
  // DIPENDENTI
  // ==========================================
  async ottieniElaboratoMensile(mese, anno, connection = knex) {
    // Controllo se il mese è chiuso
    const chiuso = await connection('mesi_chiusi_dipendenti').where({ mese, anno }).first();
    
    if (chiuso) {
      // Carica dallo storico
      const rows = await connection('dettaglio_mesi_chiusi_dipendenti as d')
        .leftJoin('dipendenti as dip', 'd.dipendente_id', 'dip.id')
        .select('d.*', 'dip.iban')
        .where({ 'd.mese': mese, 'd.anno': anno });
      const blocchi = await connection('righe_bloccate_elaborati')
        .where({ tipo: 'dipendente', mese, anno }).select('soggetto_id', 'snapshot');
      const snapshotPerId = new Map(blocchi.map(b => [String(b.soggetto_id), JSON.parse(b.snapshot)]));
      return {
        chiuso: true,
        dataChiusura: chiuso.data_chiusura,
        dati: rows.map(r => ({
          idDipendente: r.dipendente_id,
          cognomeNome: r.cognome_nome,
          iban: r.iban,
          pagaOraria: r.paga_oraria_reale,
          oreLavorate: r.ore_lavorate,
          dettaglioFPM: Object.fromEntries([
            ['Ferie', r.ore_ferie], ['Permesso', r.ore_permessi], ['Malattia', r.ore_malattia]
          ].filter(([, ore]) => Number(ore) > 0)),
          pagaLavorato: r.paga_lavorato,
          pagaFPM: r.paga_ferie_permessi_malattia || 0,
          maggiorazioni: r.maggiorazioni,
          detrazioni: r.detrazioni,
          stipendioNetto: r.stipendio_netto,
          noteGenerali: r.note_generali || "",
          notaFissa: r.nota_fissa_storica || "",
          notaMensile: snapshotPerId.get(String(r.dipendente_id))?.notaMensile ?? r.nota_mensile_storica ?? "",
          notaExtra: snapshotPerId.get(String(r.dipendente_id))?.notaExtra || "",
          rigaBloccata: true
        }))
      };
    }

    // Calcolo al volo
    const dip = await connection('dipendenti')
      .select('id', 'cognome', 'nome', 'paga_oraria_reale', 'tipo_paga', 'iban', 'note_fisse_elaborato',
        'stato', 'data_assunzione', 'data_cessazione')
      .where({ cestinato: 0, divisione: 'Esterno' });
    const periodo = String(anno) + '-' + String(mese).padStart(2, '0');
    const registro = await connection('registro_ore')
      .select('dipendente_id', 'causale_assenza').sum('ore_totali as s')
      .where({ mese, anno }).groupBy('dipendente_id', 'causale_assenza');
    const orePerDipendente = new Map();
    for (const record of registro) {
      if (!orePerDipendente.has(record.dipendente_id)) orePerDipendente.set(record.dipendente_id, []);
      orePerDipendente.get(record.dipendente_id).push(record);
    }
      
    const noteMensili = await connection('note_elaborati').where({ tipo: 'dipendente', mese, anno });
    const notePerDipendente = new Map(noteMensili.map(n => [n.soggetto_id, n.testo || '']));
    const lavoriExtra = await connection.schema.hasTable('lavori_servizi_extra') ? await connection('lavori_servizi_extra as l')
      .join('servizi_extra as e', 'l.servizio_id', 'e.id')
      .join('clienti as c', 'e.cliente_id', 'c.id')
      .select('l.dipendente_id', 'l.modalita', 'l.compenso_cent', 'l.giornate_json',
        'e.nome as servizio_nome', 'c.ragione_sociale')
      .where({ 'e.mese': mese, 'e.anno': anno }) : [];
    const extraPerDipendente = new Map();
    for (const lavoro of lavoriExtra) {
      const id = String(lavoro.dipendente_id);
      if (!extraPerDipendente.has(id)) extraPerDipendente.set(id, []);
      extraPerDipendente.get(id).push(lavoro);
    }
    const rows = [];
    for (const d of dip) {
      const cessazione = dataIso(d.data_cessazione);
      if (cessazione && cessazione.slice(0, 7) < periodo) continue;
      const extra = extraPerDipendente.get(String(d.id)) || [];
      const oreExtraElaborato = extra.filter(l => l.modalita === 'elaborato')
        .reduce((sum, l) => sum + JSON.parse(l.giornate_json).reduce((part, day) => part + Number(day.ore || 0), 0), 0);
      const noteExtra = extra.filter(l => l.modalita === 'solo_nota')
        .map(l => `€ ${(Number(l.compenso_cent || 0) / 100).toFixed(2)} da dare per ${l.servizio_nome} presso ${l.ragione_sociale}`);
      const oreRecords = orePerDipendente.get(d.id) || [];
      // Una riassunzione sostituisce la data in scheda: le presenze del vecchio rapporto restano valide.
      const assunzione = dataIso(d.data_assunzione);
      const giaAssunto = !assunzione || assunzione.slice(0, 7) <= periodo;
      const nelRapporto = giaAssunto && (cessazione !== null || d.stato !== 'Cessato');
      if (!nelRapporto && !extra.length && !oreRecords.some(r => r.s > 0)) continue;

      let oreLavorateOrd = 0;
      let oreFPM = 0;
      const dettaglioFPM = {}; // { 'Malattia': 8, 'Permesso': 4, ... }

      for (const rec of oreRecords) {
        const causale = (rec.causale_assenza || 'Ordinario').trim().toLowerCase();
        const causaleOriginale = (rec.causale_assenza || 'Ordinario').trim();
        if (causale === 'ordinario' || causale === 'straordinario' || causale === 'extra') {
          oreLavorateOrd += (rec.s || 0);
        } else {
          oreFPM += (rec.s || 0);
          dettaglioFPM[causaleOriginale] = (dettaglioFPM[causaleOriginale] || 0) + (rec.s || 0);
        }
      }
      
      oreLavorateOrd += oreExtraElaborato;
      const oreTotali = oreLavorateOrd + oreFPM;
      
      const reg = await connection('regolazioni_stipendi')
        .select('tipo', 'importo', 'motivazione')
        .where({ dipendente_id: d.id, mese, anno });
        
      let magg = 0, detr = 0;
      let noteMagg = [];
      let noteDetr = [];
      reg.forEach(r => {
        if (r.tipo === "Maggiorazione") {
          magg += r.importo;
          if (r.motivazione) noteMagg.push(r.motivazione);
        } else {
          detr += r.importo;
          if (r.motivazione) noteDetr.push(r.motivazione);
        }
      });

      const isMensile = (d.tipo_paga || '').toLowerCase() === 'mensile';

      let pagaLavorato, pagaFPM;
      const pagaReale = Number(d.paga_oraria_reale) || 0;
      if (isMensile) {
        // Paga mensile fissa: non dipende dalle ore lavorate
        // La paga FPM è proporzionale: (stipendio / ore_totali) * ore_fpm (se ci sono ore totali)
        pagaLavorato = pagaReale + extra.filter(l => l.modalita === 'elaborato')
          .reduce((sum, l) => sum + Number(l.compenso_cent || 0) / 100, 0);
        pagaFPM = 0; // già incluso nel mensile
      } else {
        // Paga oraria: moltiplica le ore per la tariffa
        pagaLavorato = oreLavorateOrd * pagaReale;
        pagaFPM = oreFPM * pagaReale;
      }
      const totaleSpettante = pagaLavorato + pagaFPM + magg - detr;

      rows.push({
        idDipendente: d.id,
        cognomeNome: `${d.cognome} ${d.nome}`.toUpperCase(),
        iban: d.iban,
        pagaOraria: d.paga_oraria_reale,
        tipoPaga: d.tipo_paga || 'Oraria',
        oreLavorate: oreTotali,
        pagaLavorato: pagaLavorato,
        pagaFPM: pagaFPM,
        dettaglioFPM: dettaglioFPM,
        maggiorazioni: magg,
        detrazioni: detr,
        noteMaggiorazioni: noteMagg.join(" | "),
        noteDetrazioni: noteDetr.join(" | "),
        stipendioNetto: totaleSpettante,
        noteGenerali: "",
        notaFissa: d.note_fisse_elaborato || "",
        notaMensile: notePerDipendente.get(d.id) || '',
        notaExtra: noteExtra.join(' | ')
      });
    }
    const bloccate = await connection('righe_bloccate_elaborati').where({ tipo: 'dipendente', mese, anno });
    const lockedIds = new Set(bloccate.map(r => r.soggetto_id));
    const visible = rows.filter(r => !lockedIds.has(r.idDipendente));
    visible.push(...bloccate.map(r => ({ ...JSON.parse(r.snapshot), rigaBloccata: true })));
    return { chiuso: false, dati: visible };
  },

  async chiudiMeseDipendenti(mese, anno, datiElaborati, confermaVuoto = false) {
    if (!Array.isArray(datiElaborati)) throw new Error('Elaborato dipendenti non valido');
    if (datiElaborati.length === 0 && confermaVuoto !== true) {
      throw new Error('Elaborato vuoto: conferma esplicitamente la chiusura senza dipendenti.');
    }
    const today = new Date().toISOString();
    await knex.transaction(async trx => {
      const chiuso = await trx('mesi_chiusi_dipendenti').where({ mese, anno }).first();
      if (chiuso) throw new Error('Mese dipendenti già chiuso: lo storico non può essere sovrascritto. Sbloccalo entro 30 giorni prima di richiuderlo.');
      const ids = datiElaborati.map(d => d.idDipendente);
      const corrente = await module.exports.ottieniElaboratoMensile(mese, anno, trx);
      const idsAttesi = new Set(corrente.dati.map(d => d.idDipendente));
      if (new Set(ids).size !== ids.length || ids.length !== idsAttesi.size || ids.some(id => !idsAttesi.has(id))) {
        throw new Error('L’elenco dipendenti è cambiato: ricarica l’elaborato prima di chiudere il mese.');
      }
      const blocchi = await trx('righe_bloccate_elaborati').where({ tipo: 'dipendente', mese, anno });
      const snapshotPerId = new Map(blocchi.map(b => [b.soggetto_id, JSON.parse(b.snapshot)]));
      if (blocchi.some(b => !ids.includes(b.soggetto_id))) throw new Error('La chiusura non può escludere righe già blindate.');
      const persone = ids.length ? await trx('dipendenti').select('id', 'note_fisse_elaborato').whereIn('id', ids) : [];
      const note = await trx('note_elaborati').where({ tipo: 'dipendente', mese, anno });
      const fissePerId = new Map(persone.map(p => [p.id, p.note_fisse_elaborato || '']));
      const mensiliPerId = new Map(note.map(n => [n.soggetto_id, n.testo || '']));

      await trx('mesi_chiusi_dipendenti').insert({
        mese, anno, stato: "Chiuso", data_chiusura: today, chiuso_da: "LocalServer"
      });

      for (const d of datiElaborati) {
        const r = snapshotPerId.get(d.idDipendente) || d;
        await trx('dettaglio_mesi_chiusi_dipendenti').insert({
          mese, anno,
          dipendente_id: r.idDipendente,
          cognome_nome: r.cognomeNome,
          paga_oraria_reale: r.pagaOraria,
          ore_lavorate: r.oreLavorate,
          paga_lavorato: r.pagaLavorato,
          paga_ferie_permessi_malattia: r.pagaFPM || 0,
          maggiorazioni: r.maggiorazioni,
          detrazioni: r.detrazioni,
          stipendio_netto: r.stipendioNetto,
          nota_fissa_storica: snapshotPerId.has(d.idDipendente) ? r.notaFissa || '' : fissePerId.get(d.idDipendente) || '',
          nota_mensile_storica: r.notaMensile || mensiliPerId.get(d.idDipendente) || '',
          data_chiusura: today,
          chiuso_da: "LocalServer"
        });
        if (!snapshotPerId.has(d.idDipendente)) {
          await trx('righe_bloccate_elaborati').insert({ tipo: 'dipendente', mese, anno, soggetto_id: d.idDipendente,
            snapshot: JSON.stringify({ ...r, notaFissa: fissePerId.get(d.idDipendente) || '', notaMensile: r.notaMensile || '', rigaBloccata: true }), bloccata_at: today });
        }
      }
    });
    await knex('log_attivita').insert({
      categoria: "Elaborati", icona: "🔒", colore: "#10b981",
      descrizione: `Chiuso elaborato Dipendenti per il mese di ${mese}/${anno}`, eseguito_da: "LocalServer"
    });
    return { success: true };
  },

  async sbloccaMeseDipendenti(mese, anno) {
    // Controllo giorni trascorsi dalla chiusura
    const chiuso = await knex('mesi_chiusi_dipendenti').where({ mese, anno }).first();
    if (!chiuso) return { success: true }; // Già aperto

    const closeDate = new Date(chiuso.data_chiusura);
    const now = new Date();
    if (!Number.isFinite(closeDate.getTime()) || closeDate > now) throw new Error('Data di chiusura non valida: sblocco non consentito.');
    const diffTime = now - closeDate;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays > 30) {
      throw new Error(`Non puoi sbloccare questo mese perché sono passati ${diffDays} giorni (limite 30 giorni).`);
    }

    await knex.transaction(async trx => {
      const payments = await trx('pagamenti_elaborati_dipendenti').where({ mese, anno }).first();
      if (payments) throw new Error('Mese con pagamenti registrati: non può essere sbloccato senza rettifica.');
      await trx('mesi_chiusi_dipendenti').where({ mese, anno }).del();
      await trx('dettaglio_mesi_chiusi_dipendenti').where({ mese, anno }).del();
      await trx('righe_bloccate_elaborati').where({ tipo: 'dipendente', mese, anno }).del();
    });
    await knex('log_attivita').insert({
      categoria: "Elaborati", icona: "🔓", colore: "#f59e0b",
      descrizione: `Sbloccato elaborato Dipendenti per il mese di ${mese}/${anno}`, eseguito_da: "LocalServer"
    });
    return { success: true };
  },

  // ==========================================
  // CLIENTI
  // ==========================================
  async ottieniElaboratoClienti(mese, anno, connection = knex) {
    const chiuso = await connection('mesi_chiusi_clienti').where({ mese, anno }).first();
    
    if (chiuso) {
      const rows = await connection('dettaglio_mesi_chiusi_clienti as d')
        .leftJoin('clienti as c', 'd.cliente_id', 'c.id')
        .select('d.*', 'c.tipo_tassazione', 'c.percentuale_tassazione')
        .where({ 'd.mese': mese, 'd.anno': anno });
      
      return {
        chiuso: true,
        dataChiusura: chiuso.data_chiusura,
        dati: rows.map(r => ({
          idCliente: r.cliente_id,
          ragioneSociale: r.ragione_sociale,
          oreLavorate: r.ore_lavorate,
          tariffaOraria: r.valore_contrattuale || 0,
          baseImponibile: r.base_imponibile,
          maggiorazioni: r.maggiorazioni,
          sconti: r.sconti,
          imponibile: r.imponibile,
          tipoTassazione: r.tipo_tassazione || 'IVA',
          percentualeTassazione: parseFloat(r.percentuale_tassazione) || 0,
          importoIva: r.importo_iva,
          importoTotale: r.importo_totale,
          note: r.note || "",
          notaFissa: r.nota_fissa_storica || "",
          notaMensile: r.nota_mensile_storica || "",
          rigaBloccata: true
        }))
      };
    }

    const candidati = await connection('clienti')
      .select('id', 'ragione_sociale', 'tariffa_oraria_operatore', 'quotazione_tipo', 'quotazione_importo',
        'tipo_tassazione', 'percentuale_tassazione', 'note_fisse_elaborato', 'attivo', 'tipo_rapporto', 'data_cessazione', 'data_riattivazione_programmata')
      .where(function() { this.where('cestinato', 0).orWhereNull('cestinato'); });
    const periodi = candidati.length ? await connection('clienti_periodi_attivita')
      .whereIn('cliente_id', candidati.map(c => c.id)) : [];
    const periodiPerCliente = new Map();
    for (const periodo of periodi) {
      if (!periodiPerCliente.has(periodo.cliente_id)) periodiPerCliente.set(periodo.cliente_id, []);
      periodiPerCliente.get(periodo.cliente_id).push(periodo);
    }
    const primoGiorno = `${anno}-${String(mese).padStart(2, '0')}-01`;
    const ultimoGiorno = `${anno}-${String(mese).padStart(2, '0')}-${String(new Date(anno, mese, 0).getDate()).padStart(2, '0')}`;
    const cli = candidati.filter(c => {
      if (c.attivo === 'Bozza') return false;
      if (c.tipo_rapporto === 'solo_extra') return false;
      const intervalli = periodiPerCliente.get(c.id);
      if (intervalli?.some(p => (!p.data_inizio || p.data_inizio <= ultimoGiorno) && (!p.data_fine || p.data_fine >= primoGiorno))) return true;
      if (c.attivo === 'Cessato' && c.data_riattivazione_programmata) {
        return c.data_riattivazione_programmata <= ultimoGiorno;
      }
      if (intervalli?.length) return false;
      // Compatibilità per clienti creati dopo l'avvio o cessazioni storiche senza periodo migrato.
      return c.attivo === 'SI' || (c.attivo === 'Cessato' && c.data_cessazione && c.data_cessazione >= primoGiorno);
    });
      
    const noteMensili = await connection('note_elaborati').where({ tipo: 'cliente', mese, anno });
    const notePerCliente = new Map(noteMensili.map(n => [n.soggetto_id, n.testo || '']));
    const rows = [];
    for (const c of cli) {
      const o = await connection('registro_ore')
        .sum('ore_totali as s')
        .where({ cliente_id: c.id, mese, anno })
        .first();
      const ore = o ? o.s || 0 : 0;
      
      const reg = await connection('regolazioni_clienti')
        .select('tipo', 'importo', 'motivazione')
        .where({ cliente_id: c.id, mese, anno });
        
      let magg = 0, sconti = 0;
      let noteMagg = [];
      let noteSconti = [];
      reg.forEach(r => {
        if (r.tipo === "Maggiorazione") {
          magg += r.importo;
          if (r.motivazione) noteMagg.push(r.motivazione);
        } else {
          sconti += r.importo;
          if (r.motivazione) noteSconti.push(r.motivazione);
        }
      });

      const tipoQuotazione = (c.quotazione_tipo || '').toLowerCase().trim();
      const isMensile = tipoQuotazione === 'mensile' || tipoQuotazione === 'fisso' || tipoQuotazione === 'mensile fisso';
      
      if (!tipoQuotazione) {
        console.warn(`[ELABORATO] Cliente ${c.ragione_sociale} (${c.id}): quotazione_tipo non definito, verrà trattato come ORARIO.`);
      } else if (!isMensile && tipoQuotazione !== 'orario' && tipoQuotazione !== 'oraria') {
        console.warn(`[ELABORATO] Cliente ${c.ragione_sociale} (${c.id}): quotazione_tipo='${c.quotazione_tipo}' non riconosciuto, verrà trattato come ORARIO.`);
      }

      let baseImponibile = 0;
      let tariffaOraria = 0;
      
      if (isMensile) {
        // Se mensile, l'imponibile è fisso, la tariffa oraria è calcolata a ritroso
        baseImponibile = c.quotazione_importo || 0;
        tariffaOraria = ore > 0 ? (baseImponibile / ore) : 0;
      } else {
        // Se oraria, la tariffa è fissa, l'imponibile si calcola dalle ore
        tariffaOraria = c.quotazione_importo || c.tariffa_oraria_operatore || 0;
        baseImponibile = ore * tariffaOraria;
      }

      const imponibile = baseImponibile + magg - sconti;

      // Calcolo tassazione in base al regime fiscale del cliente
      const tipoTassazione = (c.tipo_tassazione || 'IVA').toUpperCase().trim();
      const percTassazione = parseFloat(c.percentuale_tassazione) || 0;

      const { importoIva, importoRitenuta, importoTotale } =
        calcolaImportiFatturaCliente(imponibile, tipoTassazione, percTassazione);

      rows.push({
        idCliente: c.id,
        ragioneSociale: c.ragione_sociale,
        oreLavorate: ore,
        tariffaOraria: tariffaOraria,
        baseImponibile: baseImponibile,
        maggiorazioni: magg,
        sconti: sconti,
        noteMaggiorazioni: noteMagg.join(" | "),
        noteSconti: noteSconti.join(" | "),
        imponibile: imponibile,
        tipoTassazione: c.tipo_tassazione || 'IVA',
        percentualeTassazione: parseFloat(c.percentuale_tassazione) || 0,
        importoIva: importoIva,
        importoRitenuta,
        importoTotale: importoTotale,
        note: "",
        notaFissa: c.note_fisse_elaborato || "",
        notaMensile: notePerCliente.get(c.id) || ""
      });
    }
    const bloccate = await connection('righe_bloccate_elaborati').where({ tipo: 'cliente', mese, anno });
    const lockedIds = new Set(bloccate.map(r => r.soggetto_id));
    const visible = rows.filter(r => !lockedIds.has(r.idCliente));
    visible.push(...bloccate.map(r => ({ ...JSON.parse(r.snapshot), rigaBloccata: true })));
    return { chiuso: false, dati: visible };
  },

  async chiudiMeseClienti(mese, anno, datiElaborati, confermaVuoto = false) {
    if (!Array.isArray(datiElaborati)) throw new Error('Elaborato clienti non valido');
    if (datiElaborati.length === 0 && confermaVuoto !== true) {
      throw new Error('Elaborato vuoto: conferma esplicitamente la chiusura senza clienti.');
    }
    const today = new Date().toISOString();
    await knex.transaction(async trx => {
      const chiuso = await trx('mesi_chiusi_clienti').where({ mese, anno }).first();
      if (chiuso) throw new Error('Mese clienti già chiuso: lo storico non può essere sovrascritto. Sbloccalo entro 30 giorni prima di richiuderlo.');
      const ids = datiElaborati.map(d => d.idCliente);
      const corrente = await module.exports.ottieniElaboratoClienti(mese, anno, trx);
      const idsCorrenti = new Set(corrente.dati.map(d => d.idCliente));
      if (ids.length !== idsCorrenti.size || ids.some(id => !idsCorrenti.has(id))) {
        throw new Error('L’elenco clienti è cambiato: ricarica l’elaborato prima di chiudere il mese.');
      }
      const blocchi = await trx('righe_bloccate_elaborati').where({ tipo: 'cliente', mese, anno });
      const snapshotPerId = new Map(blocchi.map(b => [b.soggetto_id, JSON.parse(b.snapshot)]));
      if (blocchi.some(b => !ids.includes(b.soggetto_id))) throw new Error('La chiusura non può escludere righe già blindate.');
      const persone = ids.length ? await trx('clienti').select('id', 'note_fisse_elaborato').whereIn('id', ids) : [];
      const note = await trx('note_elaborati').where({ tipo: 'cliente', mese, anno });
      const fissePerId = new Map(persone.map(p => [p.id, p.note_fisse_elaborato || '']));
      const mensiliPerId = new Map(note.map(n => [n.soggetto_id, n.testo || '']));

      await trx('mesi_chiusi_clienti').insert({
        mese, anno, stato: "Chiuso", data_chiusura: today, chiuso_da: "LocalServer"
      });

      for (const d of datiElaborati) {
        const r = snapshotPerId.get(d.idCliente) || d;
        await trx('dettaglio_mesi_chiusi_clienti').insert({
          mese, anno,
          cliente_id: r.idCliente,
          ragione_sociale: r.ragioneSociale,
          valore_contrattuale: r.tariffaOraria,
          ore_lavorate: r.oreLavorate,
          base_imponibile: r.baseImponibile,
          maggiorazioni: r.maggiorazioni,
          sconti: r.sconti,
          imponibile: r.imponibile,
          importo_iva: r.importoIva,
          importo_totale: r.importoTotale,
          nota_fissa_storica: snapshotPerId.has(d.idCliente) ? r.notaFissa || '' : fissePerId.get(d.idCliente) || '',
          nota_mensile_storica: snapshotPerId.has(d.idCliente) ? r.notaMensile || '' : mensiliPerId.get(d.idCliente) || '',
          data_chiusura: today,
          chiuso_da: "LocalServer"
        });
        if (!snapshotPerId.has(d.idCliente)) {
          await trx('righe_bloccate_elaborati').insert({ tipo: 'cliente', mese, anno, soggetto_id: d.idCliente,
            snapshot: JSON.stringify({ ...r, notaFissa: fissePerId.get(d.idCliente) || '', notaMensile: mensiliPerId.get(d.idCliente) || '', rigaBloccata: true }), bloccata_at: today });
        }
      }
    });
    await knex('log_attivita').insert({
      categoria: "Elaborati", icona: "🔒", colore: "#10b981",
      descrizione: `Chiuso elaborato Clienti per il mese di ${mese}/${anno}`, eseguito_da: "LocalServer"
    });
    return { success: true };
  },

  async sbloccaMeseClienti(mese, anno) {
    const chiuso = await knex('mesi_chiusi_clienti').where({ mese, anno }).first();
    if (!chiuso) return { success: true };

    const closeDate = new Date(chiuso.data_chiusura);
    const now = new Date();
    if (!Number.isFinite(closeDate.getTime()) || closeDate > now) throw new Error('Data di chiusura non valida: sblocco non consentito.');
    const diffTime = now - closeDate;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays > 30) {
      throw new Error(`Non puoi sbloccare questo mese perché sono passati ${diffDays} giorni (limite 30 giorni).`);
    }

    await knex.transaction(async trx => {
      const invoices = await trx('fatture_aruba_elaborati').where({ mese, anno }).first();
      if (invoices) throw new Error('Mese con fatture registrate: non può essere sbloccato senza rettifica.');
      const sent = await trx('fatture_inviate_elaborati').where({ mese, anno }).first();
      if (sent) throw new Error('Mese con fatture inviate: non può essere sbloccato.');
      await trx('mesi_chiusi_clienti').where({ mese, anno }).del();
      await trx('dettaglio_mesi_chiusi_clienti').where({ mese, anno }).del();
      await trx('righe_bloccate_elaborati').where({ tipo: 'cliente', mese, anno }).del();
      await trx('rettifiche_fatturazione_mensili').where({ mese, anno }).del();
      await trx('scorpori_fatture_mensili').where({ mese, anno }).del();
    });
    await knex('log_attivita').insert({
      categoria: "Elaborati", icona: "🔓", colore: "#f59e0b",
      descrizione: `Sbloccato elaborato Clienti per il mese di ${mese}/${anno}`, eseguito_da: "LocalServer"
    });
    return { success: true };
  },

  // ==========================================
  // PROVVIGIONI
  // ==========================================
  async ottieniElaboratoProvvigioni(mese, anno) {
    const { nomiAttiviNelMese } = require('../operatori');
    const operatoriAttivi = await nomiAttiviNelMese(mese, anno);
    const meseChiuso = await knex('mesi_chiusi_clienti').where({ mese, anno }).first();
    const importi = new Map();
    const clientiConSnapshot = new Set();
    if (meseChiuso) {
      const righe = await knex('dettaglio_mesi_chiusi_clienti')
        .select('cliente_id', 'imponibile').where({ mese, anno });
      for (const riga of righe) {
        importi.set(riga.cliente_id, Number(riga.imponibile) || 0);
        clientiConSnapshot.add(riga.cliente_id);
      }
    } else {
      const fatture = await knex('fatture')
        .select('cliente_id').sum('importo_imponibile as imponibile')
        .whereRaw("strftime('%m', data_fattura) = ?", [String(mese).padStart(2, '0')])
        .whereRaw("strftime('%Y', data_fattura) = ?", [String(anno)])
        .groupBy('cliente_id');
      for (const fattura of fatture) {
        importi.set(fattura.cliente_id, Number(fattura.imponibile) || 0);
      }
      const righeBlindate = await knex('righe_bloccate_elaborati')
        .select('soggetto_id', 'snapshot').where({ tipo: 'cliente', mese, anno });
      for (const riga of righeBlindate) {
        const snapshot = JSON.parse(riga.snapshot);
        importi.set(riga.soggetto_id, Number(snapshot.imponibile) || 0);
        clientiConSnapshot.add(riga.soggetto_id);
      }
    }
    if (await knex.schema.hasTable('gruppi_fatturazione_extra')) {
      const groups = await knex('gruppi_fatturazione_extra').where({ mese, anno });
      const officialLinks = groups.length ? await knex('fatture_aruba_elaborati')
        .select('id').whereIn('id', groups.map(group => group.fattura_registrazione_id).filter(Boolean))
        .whereNotNull('fattura_id') : [];
      const countedRegistrations = new Set(officialLinks.map(link => link.id));
      const extras = groups.length ? await knex('servizi_extra').whereIn('gruppo_id', groups.map(group => group.id)) : [];
      const credits = groups.length && await knex.schema.hasTable('documenti_rettifica_extra')
        ? await knex('documenti_rettifica_extra').whereIn('gruppo_id', groups.map(group => group.id)) : [];
      const nextMonth = new Date(Date.UTC(Number(anno), Number(mese), 5)).toISOString().slice(0, 10);
      for (const group of groups) {
        if (!meseChiuso && !group.inviata_at && !group.fattura_registrazione_id) continue;
        if (!meseChiuso && countedRegistrations.has(group.fattura_registrazione_id)
          && !clientiConSnapshot.has(group.cliente_id)) continue;
        const taxableCent = group.imponibile_cent ?? extras.filter(extra => extra.gruppo_id === group.id)
          .reduce((sum, extra) => sum + Number(extra.imponibile_cent), 0);
        const creditCent = credits.filter(credit => credit.gruppo_id === group.id && credit.data <= nextMonth)
          .reduce((sum, credit) => sum + Number(credit.imponibile_cent), 0);
        let netCent = Math.max(0, taxableCent - creditCent);
        const originalCredits = credits.filter(credit => credit.gruppo_sostitutivo_id === group.id);
        if (originalCredits.length) {
          // Il servizio rifatturato recupera solo la quota che una nota tempestiva
          // aveva tolto dal mese originale; una nota dopo il 5 non crea doppia provvigione.
          netCent = Math.min(netCent, originalCredits.filter(credit => credit.data <= nextMonth)
            .reduce((sum, credit) => sum + Number(credit.imponibile_cent), 0));
        }
        const net = netCent / 100;
        importi.set(group.cliente_id, (importi.get(group.cliente_id) || 0) + net);
      }
    }
    const clienti = await knex('clienti')
      .select('id', 'ragione_sociale', 'operatore');
      
    const operatori = new Map();
    
    for (const c of clienti) {
      const imponibile = importi.get(c.id) || 0;
      // La sezione provvigioni mostra esclusivamente gli operatori collegati
      // a clienti che hanno realmente fatturato nel periodo selezionato.
      if (Number(imponibile) <= 0) continue;

      const operatore = String(c.operatore || '').trim();
      if (!operatore) continue;
      if (!operatoriAttivi.has(operatore.toLocaleLowerCase('it-IT'))) continue;

      // La provvigione è una quota fissa determinata dal fatturato imponibile
      // complessivo del singolo cliente nel mese, quindi al netto dell'IVA.
      const fatturatoImponibile = Number(imponibile);
      const provOper = fatturatoImponibile <= 100
        ? 5
        : fatturatoImponibile <= 200
          ? 10
          : 20;

      const chiaveOperatore = operatore.toLocaleLowerCase('it-IT');
      if (!operatori.has(chiaveOperatore)) {
        operatori.set(chiaveOperatore, { operatore, fatturatoTotale: 0, provvigioneTotale: 0, clienti: [] });
      }
      const gruppo = operatori.get(chiaveOperatore);
      gruppo.fatturatoTotale += Number(imponibile);
      gruppo.provvigioneTotale += Number(provOper);
      gruppo.clienti.push({
        cliente_id: c.id,
        ragioneSociale: c.ragione_sociale.toUpperCase(),
        fatturato: Number(imponibile),
        provvigione: Number(provOper)
      });
    }
    return [...operatori.values()]
      .map(gruppo => ({ ...gruppo,
        clienti: gruppo.clienti.sort((a, b) => a.ragioneSociale.localeCompare(b.ragioneSociale, 'it')) }))
      .sort((a, b) => a.operatore.localeCompare(b.operatore, 'it'));
  },

  async calendarioClienteOre(mese, anno, idCliente) {
    // Recupera tutti i record di registro_ore per quel cliente, con i dettagli del dipendente
    const records = await knex('registro_ore as r')
      .leftJoin('dipendenti as d', 'r.dipendente_id', 'd.id')
      .select('r.*', 'd.nome', 'd.cognome')
      .where({ 'r.mese': mese, 'r.anno': anno, 'r.cliente_id': idCliente });
    
    // Per restituire qualcosa di facile da usare lato frontend, riorganizziamo i dati per giorno
    // formattiamo in un array di 31 elementi
    const giorni = Array.from({ length: 31 }, () => []);
    
    records.forEach(row => {
      const operatore = row.dipendente_id ? `${row.cognome} ${row.nome}` : "Operatore Non Assegnato";
      for (let i = 1; i <= 31; i++) {
        const ore = row[`giorno_${i}`];
        if (ore && ore > 0) {
          giorni[i - 1].push({
            dipendente_id: row.dipendente_id,
            operatore: operatore,
            ore: ore
          });
        }
      }
    });

    return giorni;
  },

  // ==========================================
  // NOTE ELABORATI (Clienti e Dipendenti)
  // ==========================================

  async recuperaNoteElaborato(tipo, mese, anno) {
    if (!['cliente', 'dipendente'].includes(tipo)) throw new Error('Tipo elaborato non valido');
    const suffisso = tipo === 'dipendente' ? 'dipendenti' : 'clienti';
    const chiuso = await knex(`mesi_chiusi_${suffisso}`).where({ mese, anno }).first();
    if (chiuso) {
      const id = tipo === 'dipendente' ? 'dipendente_id' : 'cliente_id';
      const righe = await knex(`dettaglio_mesi_chiusi_${suffisso}`).where({ mese, anno }).select(id, 'nota_mensile_storica', 'data_chiusura');
      if (tipo === 'dipendente') {
        const blocchi = await knex('righe_bloccate_elaborati').where({ tipo, mese, anno }).select('soggetto_id', 'snapshot');
        const snapshotPerId = new Map(blocchi.map(b => [String(b.soggetto_id), JSON.parse(b.snapshot)]));
        return righe.map(r => ({ soggetto_id: r[id], testo: snapshotPerId.get(String(r[id]))?.notaMensile ?? r.nota_mensile_storica ?? '', data_modifica: r.data_chiusura }));
      }
      return righe.map(r => ({ soggetto_id: r[id], testo: r.nota_mensile_storica || '', data_modifica: r.data_chiusura }));
    }
    return knex('note_elaborati')
      .where({ tipo, mese, anno })
      .select('soggetto_id', 'testo', 'data_modifica');
  },

  async salvaNoteElaborato(tipo, soggettoId, mese, anno, testo) {
    if (!['cliente', 'dipendente'].includes(tipo)) throw new Error('Tipo elaborato non valido');
    const suffisso = tipo === 'dipendente' ? 'dipendenti' : 'clienti';
    const chiuso = await knex(`mesi_chiusi_${suffisso}`).where({ mese, anno }).first();
    if (chiuso) throw new Error('Mese chiuso: le note storiche non possono essere modificate.');
    const bloccata = await knex('righe_bloccate_elaborati').where({ tipo, mese, anno, soggetto_id: soggettoId }).first();
    if (bloccata) throw new Error('Riga blindata: le note storiche non possono essere modificate.');
    // INSERT OR REPLACE: crea o aggiorna la nota per quel soggetto/mese/anno
    await knex('note_elaborati')
      .insert({
        tipo,
        soggetto_id: soggettoId,
        mese,
        anno,
        testo: testo || '',
        data_modifica: new Date().toISOString()
      })
      .onConflict(['tipo', 'soggetto_id', 'mese', 'anno'])
      .merge({ testo: testo || '', data_modifica: new Date().toISOString() });
    await knex('log_attivita').insert({
      categoria: "Elaborati", icona: "📝", colore: "#3b82f6",
      descrizione: `Modificate note elaborato (${tipo}) per soggetto ${soggettoId} (${mese}/${anno})`, eseguito_da: "LocalServer"
    });
    return { success: true };
  }
};
