export function assegnazione(a) {
  const team = a.idCaposquadra || a.commercialeDipendenteId;
  return { tipoCommerciale: a.commercialeAgendaId ? 'commerciale' : team ? 'caposquadra' : '',
    commercialeId: a.commercialeAgendaId || team || '', inAgenda: Boolean(a.agendaImpegnoId) };
}
