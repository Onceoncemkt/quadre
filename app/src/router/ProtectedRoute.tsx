import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getBilling } from '../lib/api'
import { usePosLocationId } from '../lib/posLocation'
import { useAuth } from '../state/auth'

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, user, token, memberships } = useAuth()
  const location = useLocation()
  const [locationId] = usePosLocationId()
  const membership = memberships.find((item) => item.business.locations.some((place) => place.id === locationId)) || memberships[0]
  const businessId = membership?.business.id || ''
  // Con la prueba vencida o sin pago, el punto de venta lleva a la pantalla del plan.
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    if (!token || !businessId) return
    let cancelled = false
    getBilling({ token, businessId })
      .then((billing) => {
        if (!cancelled) setBlocked(billing.blocked)
      })
      // Si no se puede consultar, se deja operar: una falla de red no debe parar un restaurante.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, businessId, location.pathname])

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  // Con sesión guardada pero sin respuesta del servidor todavía: se espera aquí en vez de salir.
  if (!user) {
    return <p style={{ padding: 32, fontFamily: 'system-ui, sans-serif', color: '#55656d' }}>Conectando con Quadre…</p>
  }

  if (blocked && location.pathname.startsWith('/pos') && location.pathname !== '/pos/plan') {
    return <Navigate to="/pos/plan" replace />
  }

  return <>{children}</>
}
