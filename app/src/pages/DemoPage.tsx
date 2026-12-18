import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { startDemo } from '../lib/posApi'
import { useAuth } from '../state/auth'
import './pos/pos.css'

// Abre una demostración: pide un restaurante de ejemplo y entra directo a la sala.
export function DemoPage() {
  const { setToken } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    startDemo()
      .then((reply) => {
        try {
          localStorage.removeItem('quadre_first_steps')
        } catch {
          // Sin almacenamiento la demostración abre igual.
        }
        setToken(reply.token)
        navigate('/pos', { replace: true })
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo abrir la demostración'))
  }, [navigate, setToken])

  return (
    <main className="pos-demo-wait">
      <h1>Quadre</h1>
      {!error && <p role="status">Preparando tu restaurante de ejemplo. Tarda unos segundos.</p>}
      {error && (
        <>
          <p className="pos-alert pos-alert-error" role="alert">{error}</p>
          <a className="pos-btn pos-btn-primary" href="/registro">Crear mi cuenta gratis</a>
        </>
      )}
    </main>
  )
}
