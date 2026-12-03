import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Register Purit Circle PWA service worker while cleaning up stale caches from unrelated apps
if (typeof window !== 'undefined') {
  if ('caches' in window) {
    caches.keys().then((keys) => {
      keys
        .filter((key) => !key.startsWith('purit-circle-pwa-'))
        .forEach((key) => caches.delete(key));
    });
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((reg) => {
          const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || '';
          if (scriptUrl && !scriptUrl.endsWith('/sw.js')) {
            reg.unregister();
          }
        });
      });

      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration note:', err);
      });
    });
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
