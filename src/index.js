// src/index.js
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App';
import { healStorage, retireStrayWorkers } from './storageDoctor';
import { isAdminPath } from './admin/paths';
import { loadPublicSite } from './loadPublicSite';

// 7 Dec 2026: a saved value the app can no longer read is removed before anything draws (src/storageDoctor.js)
healStorage();
// ... and once the page has loaded, any service worker or Cache Storage the site never made is retired (no stale copies)
if (typeof window !== 'undefined') {
  const retire = () => retireStrayWorkers().catch(() => {});
  if (document.readyState === 'complete') setTimeout(retire, 3000);
  else window.addEventListener('load', () => setTimeout(retire, 3000), { once: true });
}

const root = ReactDOM.createRoot(document.getElementById('root'));
const draw = () =>
  root.render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>
  );

// 27 Dec 2026: the public site is its own script (src/PublicSite.jsx), so the private area no longer downloads it. On a
// public address the first draw waits for that script: the page written at build time stays on screen meanwhile, and it
// stays if the script cannot arrive at all (it is the whole page, readable without the script).
const path = typeof window !== 'undefined' ? window.location.pathname : '/';
if (isAdminPath(path) || path.startsWith('/api/')) draw();
else loadPublicSite().then(draw, () => {});
