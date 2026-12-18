import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import { Link } from 'react-router-dom'
import { PlanLock } from './PlanLock'

// Carta en línea: se enciende aquí y se comparte su dirección.
export function CartaCard({ token, locationId, canEdit }: { token: string; locationId: string; canEdit: boolean }) {
  const [carta, setCarta] = useState<{ on: boolean; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    posApi
      .carta(token, locationId)
      .then((data) => {
        if (!cancelled) setCarta(data)
      })
      .catch(() => {
        if (!cancelled) setCarta(null)
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  async function toggle() {
    if (!carta) return
    setBusy(true)
    setError('')
    try {
      setCarta(await posApi.saveCarta(token, locationId, !carta.on))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!carta) return
    try {
      await navigator.clipboard.writeText(carta.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="pos-cfg-card">
      <h3>Carta en línea</h3>
      <PlanLock feature="menuWeb" name="La carta en línea">
        <p className="pos-hint">Una página con tu menú de hoy, tus precios y tus opciones. Tu cliente arma su pedido para recoger o a domicilio y llega a Sala para que alguien lo acepte. Toma el menú tal como lo tienes aquí: lo agotado y lo que no se vende hoy se actualizan solos, y solo recibe pedidos con el turno abierto.</p>
        {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
        {carta && (
          <>
            <p><strong>{carta.on ? 'Tu carta está publicada.' : 'Tu carta está apagada.'}</strong></p>
            {carta.on && (
              <label className="pos-form-stack">
                Dirección de tu carta
                <input readOnly value={carta.url} onFocus={(event) => event.target.select()} />
              </label>
            )}
            <div className="pos-carta-actions">
              {carta.on && <button type="button" className="pos-btn" onClick={copy}>{copied ? 'Copiada' : 'Copiar dirección'}</button>}
              {carta.on && <a className="pos-btn" href={carta.url} target="_blank" rel="noreferrer">Ver mi carta</a>}
              {canEdit && <button type="button" className={`pos-btn${carta.on ? '' : ' pos-btn-primary'}`} disabled={busy} onClick={toggle}>{busy ? 'Guardando…' : carta.on ? 'Apagar la carta' : 'Publicar mi carta'}</button>}
            </div>
            <p className="pos-hint">Con fotos se antoja más: <Link to="/pos/carta-fotos">sube la foto de cada producto</Link>.</p>
            {carta.on && <p className="pos-hint">Para que tus clientes pidan desde su mesa, <Link to="/pos/carta-qr">imprime el código QR de cada mesa</Link>: el pedido le llega a su mesero y se suma a la cuenta.</p>}
            {carta.on && <p className="pos-hint">Ponla en tu Instagram, en WhatsApp y en Google Maps. Con varias sucursales en la misma cuenta, cada una publica la suya desde su sesión.</p>}
          </>
        )}
      </PlanLock>
    </div>
  )
}
