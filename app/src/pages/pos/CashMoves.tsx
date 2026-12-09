import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { CashMoves as Data } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })

// Retiros de efectivo durante el turno: lo que se saca de la caja para
// resguardarlo. No es un gasto; solo baja lo que debe haber al cerrar.
export function CashMoves({ token, locationId, onClose }: { token: string; locationId: string; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .cashMoves(token, locationId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los retiros')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  const valid = Number(amount) > 0 && reason.trim().length >= 2

  return (
    <section className="pos-mine" aria-label="Retiros de caja del turno">
      <div className="pos-mine-head">
        <h2>Retiros de caja del turno</h2>
        <button type="button" className="pos-btn" onClick={onClose}>Volver</button>
      </div>
      <p className="pos-hint">Efectivo que sale de la caja para guardarlo aparte o llevarlo al banco. No es un gasto: solo baja el efectivo que debe haber al cerrar el turno.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {data && !data.turnOpen && <p className="pos-alert pos-alert-error" role="alert">No hay turno abierto. Abre el turno para poder registrar un retiro.</p>}
      {data?.turnOpen && (
        <form
          className="pos-inline-form"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!valid) return
            setBusy(true)
            setError('')
            try {
              setData(await posApi.addCashMove(token, locationId, Number(amount), reason.trim()))
              setAmount('')
              setReason('')
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : 'Algo salió mal')
            } finally {
              setBusy(false)
            }
          }}
        >
          <label className="pos-field">
            $
            <input aria-label="Cuánto se retira" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <input aria-label="A dónde va o por qué" placeholder="A dónde va o por qué" maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
          <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid}>Registrar retiro</button>
        </form>
      )}
      {data && data.moves.length > 0 && (
        <>
          <dl className="pos-mine-nums">
            <div><dt>Retirado en este turno</dt><dd>{money.format(Number(data.total))}</dd><small>{data.moves.length === 1 ? '1 retiro' : `${data.moves.length} retiros`}</small></div>
          </dl>
          <ul className="pos-mine-list">
            {data.moves.map((move) => (
              <li key={move.id}>
                <span>{move.reason}, {move.by}, {clock.format(new Date(move.at))}</span>
                <span />
                <strong>{money.format(Number(move.amount))}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
