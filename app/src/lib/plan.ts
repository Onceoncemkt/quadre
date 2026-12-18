// Qué funciones quedan fuera del plan del negocio. El servidor manda la lista; vacía = todo disponible.
import { useEffect, useState } from 'react'
import { getBilling } from './api'
import { usePosLocationId } from './posLocation'
import { useAuth } from '../state/auth'

export type PlanFeature =
  | 'monitor' | 'enlaceMeseros' | 'reservaciones' | 'clientes' | 'proveedores' | 'menuWeb' | 'facturacion'
  | 'sobres' | 'tarjeta' | 'socios' | 'nomina' | 'costeo' | 'inventario' | 'bitacora' | 'historico'

// Se consulta una vez por negocio y se comparte entre pantallas.
const cache = new Map<string, Promise<Record<string, string>>>()

function load(token: string, businessId: string) {
  let pending = cache.get(businessId)
  if (!pending) {
    pending = getBilling({ token, businessId })
      .then((billing) => billing.locked || {})
      // Sin respuesta no se bloquea nada: una falla de red no debe esconder funciones.
      .catch(() => {
        cache.delete(businessId)
        return {}
      })
    cache.set(businessId, pending)
  }
  return pending
}

// Tras contratar o quitar un módulo, la siguiente pantalla vuelve a preguntar.
export function forgetPlanLocks() {
  cache.clear()
}

// Devuelve, para una función, el nombre del plan que la incluye, o null si ya la tiene.
export function usePlanLock(): (feature: PlanFeature) => string | null {
  const { token, memberships } = useAuth()
  const [locationId] = usePosLocationId()
  const membership = memberships.find((item) => item.business.locations.some((place) => place.id === locationId)) || memberships[0]
  const businessId = membership?.business.id || ''
  const [locked, setLocked] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!token || !businessId) return
    let cancelled = false
    void load(token, businessId).then((result) => {
      if (!cancelled) setLocked(result)
    })
    return () => {
      cancelled = true
    }
  }, [token, businessId])

  return (feature) => locked[feature] || null
}
