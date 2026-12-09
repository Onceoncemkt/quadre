import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { LoanSource } from '../../lib/posApi'
import { LoanSourcePicker } from './Loans'
import { cleanLoanSource, loanSourceReady } from '../../lib/loanSource'
import type { CashMoves as Data } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })

// Movimientos de efectivo durante el turno que no son venta ni gasto: retiros
// (se saca para resguardarlo) e ingresos (cambio o más fondo).
export function CashMoves({ token, locationId, kind = 'RETIRO', onClose }: { token: string; locationId: string; kind?: 'RETIRO' | 'INGRESO'; onClose: () => void }) {
  const adding = kind === 'INGRESO'
  const [data, setData] = useState<Data | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [isLoan, setIsLoan] = useState(false)
  const [source, setSource] = useState<LoanSource>({})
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

  const valid = Number(amount) > 0 && reason.trim().length >= 2 && (!isLoan || loanSourceReady(source))

  return (
    <section className="pos-mine" aria-label={adding ? 'Ingresos a caja del turno' : 'Retiros de caja del turno'}>
      <div className="pos-mine-head">
        <h2>{adding ? 'Ingresos a caja del turno' : 'Retiros de caja del turno'}</h2>
        <button type="button" className="pos-btn" onClick={onClose}>Volver</button>
      </div>
      <p className="pos-hint">
        {adding
          ? 'Efectivo que entra a la caja sin ser una venta: cambio, más fondo, dinero que alguien regresa. Sube el efectivo que debe haber al cerrar el turno.'
          : 'Efectivo que sale de la caja para guardarlo aparte o llevarlo al banco. No es un gasto: solo baja el efectivo que debe haber al cerrar el turno.'}
      </p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {data && !data.turnOpen && <p className="pos-alert pos-alert-error" role="alert">No hay turno abierto. Abre el turno para poder registrar movimientos de caja.</p>}
      {data?.turnOpen && (
        <form
          className="pos-inline-form"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!valid) return
            setBusy(true)
            setError('')
            try {
              setData(await posApi.addCashMove(token, locationId, Number(amount), reason.trim(), kind, adding && isLoan ? cleanLoanSource(source) : {}))
              setIsLoan(false)
              setSource({})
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
            <input aria-label={adding ? 'Cuánto entra' : 'Cuánto se retira'} type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <input aria-label={adding ? 'De dónde viene o por qué' : 'A dónde va o por qué'} placeholder={adding ? 'De dónde viene o por qué' : 'A dónde va o por qué'} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
          <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid}>{adding ? 'Registrar ingreso' : 'Registrar retiro'}</button>
          {adding && (
            <label className="pos-check">
              <input type="checkbox" checked={isLoan} onChange={(event) => setIsLoan(event.target.checked)} />
              Es un préstamo: hay que regresarlo a quien lo puso
            </label>
          )}
          {adding && isLoan && <LoanSourcePicker token={token} locationId={locationId} value={source} onChange={setSource} />}
        </form>
      )}
      {data && data.moves.length > 0 && (
        <>
          <dl className="pos-mine-nums">
            <div><dt>Retirado en este turno</dt><dd>{money.format(Number(data.total))}</dd></div>
            <div><dt>Ingresado en este turno</dt><dd>{money.format(Number(data.added || 0))}</dd></div>
          </dl>
          <ul className="pos-mine-list">
            {data.moves.map((move) => (
              <li key={move.id}>
                <span>{move.kind === 'INGRESO' ? 'Ingreso' : 'Retiro'}: {move.reason}, {move.by}, {clock.format(new Date(move.at))}</span>
                <span />
                <strong>{move.kind === 'INGRESO' ? '+' : '-'}{money.format(Number(move.amount))}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
