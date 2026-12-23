import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installTauriBridge } from '../bridge/tauriBridge';
import './styles/global.scss';

// Taurifier (Tauri v2) has no Electron preload — install the plugin-backed
// `window.desktop` implementation before anything reads it. The Electron
// Capacitor bridge is not used on this platform.
installTauriBridge();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Renderer bootstrap failed: #root element is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
