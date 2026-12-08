import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './state/auth'
import './theme.css'
import App from './App.tsx'

// La app instalada abre siempre en el punto de venta, aunque el teléfono la haya
// guardado con la dirección vieja o recuerde la última pantalla de /app.
try {
  const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  const fresh = !sessionStorage.getItem('quadre_abierta')
  sessionStorage.setItem('quadre_abierta', '1')
  if (installed && fresh && (window.location.pathname === '/' || window.location.pathname.startsWith('/app'))) {
    window.history.replaceState(null, '', '/pos')
  }
} catch {
  // Sin almacenamiento disponible la app abre donde iba a abrir.
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
