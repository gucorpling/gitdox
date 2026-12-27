import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import App from '../../App.jsx';
import { API_ROOT } from '../../appShared.js';
import { installLocalApi } from './api.js';
import { toConllu } from './convert.jsx';
import { localUser } from './config.js';

installLocalApi(API_ROOT, toConllu);
if (window.location.protocol === 'file:' && !sessionStorage.getItem('dendroid-file-warning')) {
  window.alert('Keep this file at the same location. Moving it can make its browser-stored documents inaccessible. Export your corpora regularly for backup.');
  sessionStorage.setItem('dendroid-file-warning', '1');
}
if (__DENDROID_PWA__ && window.location.protocol !== 'file:' && 'serviceWorker' in navigator) {
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = './dendroid.webmanifest';
  document.head.appendChild(manifest);
  navigator.serviceWorker.register('./dendroid-sw.js').catch(console.warn);
}

createRoot(document.getElementById('root')).render(
  <StrictMode><App standaloneUser={localUser} /></StrictMode>,
);