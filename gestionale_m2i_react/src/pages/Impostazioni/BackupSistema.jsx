import React, { useState } from 'react';

const BackupSistema = () => {
  const [isDownloading, setIsDownloading] = useState(false);
  const [isDownloadingExcel, setIsDownloadingExcel] = useState(false);

  const [fullBusy, setFullBusy] = useState(false);
  const downloadFull = async () => {
    setFullBusy(true);
    try {
      const response = await fetch((import.meta.env.VITE_API_URL || '') + '/api/backup-completo', { cache: 'no-store' });
      if (!response.ok) throw new Error(await response.text());
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'M2I_completo_' + Date.now() + '.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) { alert('Backup non riuscito. ' + error.message); }
    finally { setFullBusy(false); }
  };

  const handleBackup = async (type = 'sqlite') => {
    if (type === 'excel') setIsDownloadingExcel(true);
    else setIsDownloading(true);

    try {
      const baseUrl = import.meta.env.VITE_API_URL || '';
      const endpoint = type === 'excel' ? '/api/backup-excel' : '/api/backup-db';
      const response = await fetch(`${baseUrl}${endpoint}`, {
        method: 'GET',
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`(Status ${response.status}) ${errorText || 'Errore sconosciuto dal server'}`);
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      
      let filename = type === 'excel' ? 'gestionale_backup.xlsx' : 'gestionale_backup.db';
      const disposition = response.headers.get('content-disposition');
      if (disposition && disposition.indexOf('attachment') !== -1) {
        const matches = /filename="([^"]*)"/.exec(disposition);
        if (matches != null && matches[1]) { 
          filename = matches[1];
        } else {
            const matchesPlain = /filename=([^;]*)/.exec(disposition);
            if (matchesPlain != null && matchesPlain[1]) {
                filename = matchesPlain[1];
            }
        }
      }

      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Errore:', error);
      alert('Si è verificato un errore durante il backup: ' + error.message);
    } finally {
      if (type === 'excel') setIsDownloadingExcel(false);
      else setIsDownloading(false);
    }
  };

  return (
    <div style={styles.container}>
      <h2 style={styles.title}>Backup Dati in Locale</h2>
      <p style={styles.description}>
        Per il ripristino usa lo ZIP completo. Conservalo in uno spazio cifrato separato e riservato agli amministratori. Contiene dati personali e configurazioni di accesso.
      </p>

      <div style={styles.cardContainer}>
        <div style={styles.card}>
          <div style={styles.infoContainer}>
            <h3 style={styles.cardTitle}>Backup completo (.zip)</h3>
            <p style={styles.cardText}>Database, allegati, bozze, recuperi e impronte di controllo. Scarica quando nessuno sta modificando i documenti.</p>
          </div>
          <button type="button" style={styles.button} disabled={fullBusy || isDownloading || isDownloadingExcel} onClick={downloadFull}>
            {fullBusy ? 'Preparazione in corso…' : 'Scarica backup completo'}
          </button>
        </div>
        {/* Card SQLite */}
        <div style={styles.card}>
          <div style={styles.iconContainer}>
            <span style={styles.icon}>💾</span>
          </div>
          <div style={styles.infoContainer}>
            <h3 style={styles.cardTitle}>Esporta in SQLite (.db)</h3>
            <p style={styles.cardText}>Solo database, senza gli allegati. Accesso riservato.</p>
          </div>
          <button 
            style={{ ...styles.button, ...(isDownloading ? styles.buttonDisabled : {}) }} 
            onClick={() => handleBackup('sqlite')} 
            disabled={fullBusy || isDownloading || isDownloadingExcel}
          >
            {isDownloading ? 'Scaricamento...' : 'Esegui Backup SQLite'}
          </button>
        </div>

        {/* Card Excel */}
        <div style={styles.card}>
          <div style={{ ...styles.iconContainer, background: '#dcfce7' }}>
            <span style={styles.icon}>📊</span>
          </div>
          <div style={styles.infoContainer}>
            <h3 style={styles.cardTitle}>Esporta in Excel (.xlsx)</h3>
            <p style={styles.cardText}>Clienti, dipendenti, ore, fatture, incassi e appuntamenti. Esclude configurazioni e credenziali.</p>
          </div>
          <button 
            style={{ ...styles.button, background: '#16a34a', ...(isDownloadingExcel ? styles.buttonDisabled : {}) }} 
            onClick={() => handleBackup('excel')} 
            disabled={fullBusy || isDownloading || isDownloadingExcel}
          >
            {isDownloadingExcel ? 'Scaricamento...' : 'Esporta dati Excel'}
          </button>
        </div>
      </div>
    </div>
  );
};

const styles = {
  container: {
    padding: '24px',
    background: 'white',
    borderRadius: '12px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
  },
  title: {
    fontSize: '24px',
    fontWeight: '600',
    marginBottom: '16px',
    color: '#333'
  },
  description: {
    fontSize: '15px',
    color: '#666',
    marginBottom: '32px',
    lineHeight: '1.6',
    maxWidth: '800px'
  },
  cardContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  card: {
    display: 'flex',
    alignItems: 'center',
    padding: '24px',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    gap: '24px'
  },
  iconContainer: {
    width: '64px',
    height: '64px',
    background: '#e0e7ff',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  icon: {
    fontSize: '32px'
  },
  infoContainer: {
    flex: 1
  },
  cardTitle: {
    margin: '0 0 8px 0',
    fontSize: '18px',
    color: '#1e293b'
  },
  cardText: {
    margin: 0,
    color: '#64748b',
    fontSize: '14px'
  },
  button: {
    padding: '12px 24px',
    background: '#4f46e5',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    fontSize: '15px',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'background 0.2s'
  },
  buttonDisabled: {
    background: '#94a3b8',
    cursor: 'not-allowed'
  }
};

export default BackupSistema;
