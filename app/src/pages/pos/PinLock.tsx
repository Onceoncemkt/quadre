import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { setPosStaff } from '../../lib/posStaff'
import type { PosStaff } from '../../lib/posStaff'

// Pantalla de bloqueo: cada quien entra con su PIN de 4 dígitos.
export function PinLock({ token, locationId, place, admin, onUnlock }: {
  token: string
  locationId: string
  place: string
  // La cuenta con la que entró este dispositivo es de gerente o superior.
  admin: boolean
  onUnlock: (staff: PosStaff) => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (pin.length !== 4 || busy) return
    let cancelled = false
    setBusy(true)
    posApi
      .staffLogin(token, locationId, pin)
      .then((data) => {
        if (cancelled) return
        const staff: PosStaff = { token: data.token, id: data.staff.id, name: data.staff.name, manager: data.staff.manager }
        setPosStaff(staff)
        onUnlock(staff)
      })
      .catch((caught) => {
        if (cancelled) return
        setError(caught instanceof Error ? caught.message : 'No se pudo revisar el PIN')
        setPin('')
      })
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
    }
    // Solo debe dispararse cuando el PIN se completa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin])

  function press(digit: string) {
    setError('')
    setPin((value) => (value.length < 4 ? value + digit : value))
  }

  // También se puede teclear en un teclado físico.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (/^\d$/.test(event.key)) press(event.key)
      if (event.key === 'Backspace') setPin((value) => value.slice(0, -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="pos-shell pos-lock">
      <div className="pos-lock-box">
        <div className="pos-brand">
          <span className="pos-back">Quadre</span>
          <span className="pos-place">{place}</span>
        </div>
        <h2>Escribe tu PIN</h2>
        <div className="pos-lock-dots" role="status" aria-label={`${pin.length} de 4 dígitos`}>
          {[0, 1, 2, 3].map((index) => (
            <span key={index} className={`pos-lock-dot${index < pin.length ? ' is-filled' : ''}`} />
          ))}
        </div>
        <p className={`pos-hint${error ? ' is-warn' : ''}`} role={error ? 'alert' : undefined}>
          {error || 'Así queda a tu nombre lo que vendas.'}
        </p>
        <div className="pos-lock-pad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button key={digit} type="button" className="pos-lock-key" disabled={busy} onClick={() => press(digit)}>{digit}</button>
          ))}
          <span />
          <button type="button" className="pos-lock-key" disabled={busy} onClick={() => press('0')}>0</button>
          <button type="button" className="pos-lock-key is-text" disabled={busy || !pin.length} onClick={() => setPin((value) => value.slice(0, -1))}>
            Borrar
          </button>
        </div>
        {admin && <Link to="/pos/config" className="pos-link">Entrar a configuración sin PIN</Link>}
      </div>
    </div>
  )
}
