import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getAuth } from './lib/api';
import { initStore, sync } from './lib/store';
import { applyTheme } from './lib/theme';
import './styles.css';

applyTheme();

// Keep working offline: the app's files are cached by a small service worker.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Ask the browser not to clear this app's saved data when space is low.
navigator.storage?.persist?.().catch(() => {});

initStore()
  .catch((err) => console.error('Local storage unavailable', err))
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    if (getAuth().sessionToken) void sync();
  });
