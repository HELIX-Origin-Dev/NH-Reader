import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installCapacitorBridge } from './platform/capacitorBridge';
import './styles/global.scss';

// Android (Capacitor) has no Electron preload — install the plugin-backed
// `window.desktop` implementation before anything reads it. No-op on desktop.
installCapacitorBridge();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Renderer bootstrap failed: #root element is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
