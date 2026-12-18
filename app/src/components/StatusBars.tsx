import { useEffect, useState } from 'react'
import { useAuth } from '../state/auth'
import './status-bars.css'

// Avisos fijos de la app: sin conexión y sesión de demostración.
export function StatusBars() {
  const { user, logout } = useAuth()
  const [online, setOnline] = useState(() => navigator.onLine)
  const [back, setBack] = useState(false)

  useEffect(() => {
    let timer = 0
    const down = () => {
      setOnline(false)
      setBack(false)
    }
    const up = () => {
      setOnline(true)
      setBack(true)
      timer = window.setTimeout(() => setBack(false), 4000)
    }
    window.addEventListener('offline', down)
    window.addEventListener('online', up)
    return () => {
      window.removeEventListener('offline', down)
      window.removeEventListener('online', up)
      window.clearTimeout(timer)
    }
  }, [])

  const demo = Boolean(user?.email?.endsWith('@demo.quadre.mx'))
  if (online && !back && !demo) return null
  return (
    <div className="q-status">
      {!online && <p className="q-status-off" role="alert">Sin conexión a internet. Lo que ya enviaste está guardado; espera a que vuelva antes de cobrar o enviar algo más.</p>}
      {online && back && <p className="q-status-on" role="status">Conexión restablecida. Ya puedes seguir.</p>}
      {demo && (
        <p className="q-status-demo">
          <span>Estás en una demostración con un restaurante de ejemplo. Se borra sola en 24 horas.</span>
          <a href="/registro" onClick={() => logout()}>Crear mi cuenta gratis</a>
        </p>
      )}
    </div>
  )
}
