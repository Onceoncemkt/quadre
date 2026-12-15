import { useCallback, useState } from 'react'
import { useAuth } from '../state/auth'

const KEY = 'quadre_pos_sucursal'

// La sucursal elegida en el punto de venta. Se recuerda en el dispositivo y la comparten
// todas las pantallas, para que quien tiene acceso a varios negocios no tenga que volver
// a elegirla al pasar de Sala a Ventas o a Configuración.
export function usePosLocationId(): [string, (id: string) => void] {
  const [locationId, setState] = useState<string>(() => {
    try {
      return localStorage.getItem(KEY) || ''
    } catch {
      return ''
    }
  })
  const setLocationId = useCallback((id: string) => {
    setState(id)
    try {
      if (id) localStorage.setItem(KEY, id)
      else localStorage.removeItem(KEY)
    } catch {
      // Sin almacenamiento, la elección dura mientras la pantalla esté abierta.
    }
  }, [])
  return [locationId, setLocationId]
}

// Armar el negocio (menú, precios, estaciones, impresoras) es de dueños y administradores.
export const canSetupRole = (role?: string | null) => role === 'OWNER' || role === 'ADMIN'

// Si la cuenta puede configurar la sucursal elegida. La gerencia opera, pero no configura.
export function usePosCanSetup(): boolean {
  const { memberships } = useAuth()
  const [locationId] = usePosLocationId()
  const membership = memberships.find((item) => item.business.locations.some((location) => location.id === locationId)) || memberships[0]
  return canSetupRole(membership?.role)
}
