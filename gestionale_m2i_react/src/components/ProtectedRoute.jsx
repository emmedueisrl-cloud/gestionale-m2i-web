import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { cloneElement, isValidElement } from 'react';

const ProtectedRoute = ({ children, allowedRoles = ['admin', 'user'] }) => {
  const [currentUser, setCurrentUser] = useState(undefined);
  const area = useLocation().pathname.split('/')[1];

  useEffect(() => {
    let controller;
    const verifica = async () => {
      controller?.abort();
      const richiesta = new AbortController();
      controller = richiesta;
      try {
        const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/auth/me`, {
          credentials: 'same-origin', cache: 'no-store', signal: richiesta.signal
        });
        const user = response.ok ? await response.json() : null;
        if (!richiesta.signal.aborted) setCurrentUser(user);
      } catch {
        if (!richiesta.signal.aborted) setCurrentUser(null);
      }
    };
    verifica();
    window.addEventListener('focus', verifica);
    return () => {
      controller.abort();
      window.removeEventListener('focus', verifica);
    };
  }, [area]);

  if (currentUser === undefined) return <div>Verifica accesso in corso...</div>;
  if (!currentUser) {
    return <Navigate to="/" replace />;
  }

  const accessoComeUtente = currentUser.role === 'contabilita' && currentUser.accesso_gestionale && allowedRoles.includes('user');
  if (!allowedRoles.includes(currentUser.role) && !accessoComeUtente) {
    return <Navigate to={currentUser.role === 'contabilita' ? '/contabilita/clienti' : '/admin/dashboard'} replace />;
  }

  return isValidElement(children) ? cloneElement(children, { currentUser }) : children;
};

export default ProtectedRoute;
