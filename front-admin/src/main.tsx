import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { StoreProvider } from './store/store';
import { APP_MODE } from './config/app-mode';
import './styles.css';

// Expose the deployment mode for diagnostics (not a security control).
document.documentElement.dataset.appMode = APP_MODE;

// A stale index.html (e.g. served from CDN cache right after a deploy) can
// reference hashed chunks that no longer exist. Vite emits
// `vite:preloadError` when such a dynamic import fails; reload once so the
// browser fetches the fresh HTML instead of dying on a lazy route.
window.addEventListener('vite:preloadError', () => {
  const KEY = 'tm_chunk_reload_at';
  const last = Number(sessionStorage.getItem(KEY) ?? 0);
  if (Date.now() - last > 60_000) {
    sessionStorage.setItem(KEY, String(Date.now()));
    window.location.reload();
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <StoreProvider>
        <App />
      </StoreProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
