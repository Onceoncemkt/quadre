import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../state/auth'

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuth()
  const location = useLocation()

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  // Con sesión guardada pero sin respuesta del servidor todavía: se espera aquí en vez de salir.
  if (!user) {
    return <p style={{ padding: 32, fontFamily: 'system-ui, sans-serif', color: '#55656d' }}>Conectando con Quadre…</p>
  }

  return <>{children}</>
}