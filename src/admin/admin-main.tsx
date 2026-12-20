import React from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AdminAuthProvider } from './AdminAuthContext';
import AdminApp from './AdminApp';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AdminAuthProvider>
        <AdminApp />
      </AdminAuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
