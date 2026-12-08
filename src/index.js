// src/index.js
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App';
import { healStorage, retireStrayWorkers } from './storageDoctor';

// 7 Dec 2026: a saved value the app can no longer read is removed before anything draws (src/storageDoctor.js)
healStorage();
// ... and once the page has loaded, any service worker or Cache Storage the site never made is retired (no stale copies)
if (typeof window !== 'undefined') {
  const retire = () => retireStrayWorkers().catch(() => {});
  if (document.readyState === 'complete') setTimeout(retire, 3000);
  else window.addEventListener('load', () => setTimeout(retire, 3000), { once: true });
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
