import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

if (new URLSearchParams(location.search).has('debug')) void import('./debug').then((m) => m.startDebug())

// Only show keyboard focus outlines during actual Tab navigation; mouse/touch clicks
// followed by volume keys or window focus changes should never leave a stuck ring.
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') document.documentElement.dataset.kbd = ''
}, true)
window.addEventListener('pointerdown', () => {
  delete document.documentElement.dataset.kbd
}, true)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
