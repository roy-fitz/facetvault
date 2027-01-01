import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import './index.css';
import { initPwaUpdates } from './lib/pwa.js';
import { PwaUpdateCapsule } from './components/pwaUpdate.js';
// Demo makes zero backend requests — no service worker registration or
// update checks either; it always serves the freshest static bundle.
if (__FV_EDITION__ !== 'demo') initPwaUpdates();
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App />{__FV_EDITION__ !== 'demo' && <PwaUpdateCapsule />}</React.StrictMode>);
