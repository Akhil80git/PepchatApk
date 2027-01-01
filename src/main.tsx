import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Clear any legacy PWA service worker cache when running inside native Capacitor APK
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (win.Capacitor?.isNativePlatform?.()) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.unregister());
    }).catch(() => undefined);
    if ('caches' in window) {
      caches.keys().then((keys) => {
        keys.forEach((k) => caches.delete(k));
      }).catch(() => undefined);
    }
  }
}

createRoot(document.getElementById('root')!).render(<App />);
