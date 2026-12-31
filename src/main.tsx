import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registerSW({ immediate: true });
  } else {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
