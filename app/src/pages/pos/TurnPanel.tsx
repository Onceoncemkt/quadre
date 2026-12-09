import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { LoanSource, TurnState } from '../../lib/posApi'
import { LoanList, LoanSourcePicker } from './Loans'
import { cleanLoanSource, loanSourceReady } from '../../lib/loanSource'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const when = new Intl.DateTimeFormat('es-MX', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const methodLabels: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', APP: 'App', OTRO: 'Otro' }

// Abrir el turno con el fondo de caja, o cerrarlo contando el efectivo.
export function TurnPanel({ token, locationId, onClose, onChanged }: { token: string; locationId: string; onClose: () => void; onChanged: (message: string) => void }) {
  const [state, setState] = useState<TurnState | null>(null)
  const [amount, setAmount] = useState('')
  const [notes, setNotes] = useState('')
  const [source, setSource] = useState<LoanSource>({})
  const [loanKey, setLoanKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .turn(token, locationId)
      .then((next) => {
        if (!cancelled) setState(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el turno')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  async function act(action: () => Promise<string>) {
    setBusy(true)
    setError('')
    try {
      onChanged(await action())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  const typed = amount.trim() !== '' && Number(amount) >= 0
  const summary = state?.summary
  // Lo que se pagó de la caja de más: alguien lo puso y queda como préstamo.
  const short = summary ? Math.max(0, -Number(summary.expectedCash)) : 0
  const difference = summary && typed ? Number(amount) - Number(summary.expectedCash) : null

  return (
    <section className="pos-mine" aria-label="Turno">
      <div className="pos-mine-head">
        <h2>{state?.turn ? 'Corte de caja: cerrar el turno' : 'Abrir turno'}</h2>
        <button type="button" className="pos-btn" onClick={onClose}>Volver</button>
      </div>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!state && !error && <p className="pos-hint">Leyendo el turno...</p>}
      {state && <LoanList token={token} locationId={locationId} refreshKey={loanKey} onChanged={() => { setLoanKey((value) => value + 1); posApi.turn(token, locationId).then(setState).catch(() => undefined) }} />}

      {state && !state.turn && (
        <form
          className="pos-form-stack"
          onSubmit={(event) => {
            event.preventDefault()
            if (!typed) return
            act(async () => {
              await posApi.openTurn(token, locationId, Number(amount))
              return 'Turno abierto'
            })
          }}
        >
          <p className="pos-hint">Cuenta el efectivo con el que arranca la caja. Con el turno abierto ya se pueden abrir mesas y cobrar.</p>
          {state.last && (
            <p className="pos-hint">
              El turno anterior lo cerró {state.last.closedByName} el {when.format(new Date(state.last.closedAt as string))} con {money.format(Number(state.last.countedCash))} contados.
            </p>
          )}
          <label className="pos-field">
            Fondo de caja $
            <input aria-label="Fondo de caja" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !typed}>Abrir turno</button>
        </form>
      )}

      {state?.turn && summary && (
        <>
          <p className="pos-hint">Abierto por {state.turn.openedByName} el {when.format(new Date(state.turn.openedAt))}</p>
          <dl className="pos-mine-nums">
            <div><dt>Cobrado en el turno</dt><dd>{money.format(Number(summary.sales))}</dd><small>{summary.orders === 1 ? '1 cuenta' : `${summary.orders} cuentas`}</small></div>
            <div><dt>Propinas</dt><dd>{money.format(Number(summary.tips))}</dd><small>van aparte del efectivo esperado</small></div>
            <div><dt>Efectivo esperado</dt><dd>{money.format(Number(summary.expectedCash))}</dd><small>fondo + efectivo − gastos y retiros de caja</small></div>
          </dl>
          <ul className="pos-mine-list">
            {summary.methods.map((line) => (
              <li key={line.method}><span>Cobrado con {(methodLabels[line.method] || line.method).toLowerCase()}</span><span /><strong>{money.format(Number(line.amount))}</strong></li>
            ))}
            <li><span>Fondo de caja</span><span /><strong>{money.format(Number(state.turn.openingCash || 0))}</strong></li>
            <li><span>Gastos pagados de la caja</span><span /><strong>{money.format(-Number(summary.cashExpenses))}</strong></li>
            {Number(summary.cashWithdrawn || 0) > 0 && <li><span>Retiros de caja</span><span /><strong>{money.format(-Number(summary.cashWithdrawn))}</strong></li>}
            {Number(summary.cashAdded || 0) > 0 && <li><span>Ingresos a caja</span><span /><strong>{money.format(Number(summary.cashAdded))}</strong></li>}
            {(summary.discountDetail || []).length > 0
              ? (summary.discountDetail || []).map((entry) => (
                  <li key={entry.kind}>
                    <span>
                      {entry.label || 'Descuentos'}, {entry.count} {entry.count === 1 ? 'cuenta' : 'cuentas'}
                      {entry.percent !== null && entry.percent !== undefined ? ` (${entry.percent}% de ${money.format(Number(entry.consumed))} consumidos)` : ''}
                    </span>
                    <span />
                    <strong>{money.format(-Number(entry.amount))}</strong>
                  </li>
                ))
              : Number(summary.discounts) > 0 && <li><span>Descuentos y cortesías</span><span /><strong>{money.format(-Number(summary.discounts))}</strong></li>}
            {summary.cancelled > 0 && <li><span>Cuentas canceladas</span><span /><strong>{summary.cancelled}</strong></li>}
          </ul>

          {summary.openOrders > 0 && (
            <p className="pos-alert pos-alert-error" role="status">
              Hay {summary.openOrders === 1 ? '1 cuenta abierta' : `${summary.openOrders} cuentas abiertas`}. Puedes hacer el corte así: {summary.openOrders === 1 ? 'esa cuenta pasa' : 'esas cuentas pasan'} al siguiente turno y se {summary.openOrders === 1 ? 'cobra' : 'cobran'} ahí. No {summary.openOrders === 1 ? 'entra' : 'entran'} en este corte.
            </p>
          )}
          {short > 0 && (
            <div className="pos-alert" role="status">
              <p>
                De la caja se pagaron {money.format(short)} más de lo que había. Alguien puso ese dinero: anota de dónde salió y queda como préstamo a la caja, para pagarlo en los días siguientes. Con eso el efectivo esperado de este corte queda en $0.00.
              </p>
              <LoanSourcePicker token={token} locationId={locationId} value={source} onChange={setSource} />
            </div>
          )}
          <form
              className="pos-form-stack"
              onSubmit={(event) => {
                event.preventDefault()
                if (!typed || (short > 0 && !loanSourceReady(source))) return
                act(async () => {
                  const data = await posApi.closeTurn(token, locationId, Number(amount), notes.trim(), summary.openOrders > 0, short > 0 ? cleanLoanSource(source) : {})
                  const gap = Number(data.turn.difference)
                  return gap === 0 ? 'Turno cerrado. La caja cuadra.' : `Turno cerrado con ${gap > 0 ? 'sobrante' : 'faltante'} de ${money.format(Math.abs(gap))}.`
                })
              }}
            >
              <label className="pos-field">
                Efectivo contado $
                <input aria-label="Efectivo contado" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              {difference !== null && (
                <p className={`pos-turn-gap${Math.abs(difference) < 0.005 ? ' is-even' : ''}`} role="status">
                  {Math.abs(difference) < 0.005 ? 'La caja cuadra.' : `${difference > 0 ? 'Sobran' : 'Faltan'} ${money.format(Math.abs(difference))}.`}
                </p>
              )}
              <input aria-label="Notas del cierre" placeholder="Notas (opcional)" maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} />
              <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !typed || (short > 0 && !loanSourceReady(source))}>{summary.openOrders > 0 ? `Guardar corte y pasar ${summary.openOrders === 1 ? '1 cuenta' : `${summary.openOrders} cuentas`} al siguiente turno` : 'Guardar corte y cerrar turno'}</button>
          </form>
        </>
      )}
    </section>
  )
}
