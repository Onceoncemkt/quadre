import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { startDemo } from '../lib/posApi'
import { useAuth } from '../state/auth'
import './pos/pos.css'

// Abre una demostración: pide un restaurante de ejemplo y entra directo a la sala.
export function DemoPage() {
  const { token, setToken } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  // Con una sesión ya abierta en este equipo se pregunta antes, porque la demostración la cierra.
  const [ask, setAsk] = useState(() => Boolean(token))
  const started = useRef(false)

  useEffect(() => {
    if (ask || started.current) return
    started.current = true
    startDemo()
      .then((reply) => {
        try {
          // Nada de la sesión anterior debe colarse: ni la sucursal elegida ni el PIN de quien operaba.
          for (const key of ['quadre_pos_sucursal', 'quadre_pos_staff', 'quadre_first_steps']) localStorage.removeItem(key)
          sessionStorage.removeItem('quadre_pos_staff')
        } catch {
          // Sin almacenamiento la demostración abre igual.
        }
        setToken(null)
        setToken(reply.token)
        navigate('/pos', { replace: true })
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo abrir la demostración'))
  }, [ask, navigate, setToken])

  return (
    <main className="pos-demo-wait">
      <h1>Quadre</h1>
      {ask && (
        <>
          <p>Este equipo ya tiene una sesión abierta. La demostración la cierra y abre un restaurante de ejemplo.</p>
          <button type="button" className="pos-btn pos-btn-primary" onClick={() => setAsk(false)}>Abrir la demostración</button>
          <a className="pos-btn" href="/pos">Volver a mi restaurante</a>
        </>
      )}
      {!ask && !error && <p role="status">Preparando tu restaurante de ejemplo. Tarda unos segundos.</p>}
      {error && (
        <>
          <p className="pos-alert pos-alert-error" role="alert">{error}</p>
          <a className="pos-btn pos-btn-primary" href="/registro">Crear mi cuenta gratis</a>
        </>
      )}
    </main>
  )
}
