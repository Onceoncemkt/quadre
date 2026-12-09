import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { TurnState } from '../../lib/posApi'
import { turnSince } from '../../lib/turnAge'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })

// Cómo va la caja en este momento: lo vendido en el turno menos lo gastado,
// y el efectivo que debería haber si se contara ahora. Se actualiza solo.
export function LiveCash({ token, locationId, refreshKey = 0, onCut }: { token: string; locationId: string; refreshKey?: number; onCut?: () => void }) {
  const [state, setState] = useState<TurnState | null>(null)
  const [readAt, setReadAt] = useState<Date | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      posApi
        .turn(token, locationId)
        .then((next) => {
          if (cancelled) return
          setState(next)
          setReadAt(new Date())
        })
        .catch(() => undefined)
    load()
    const timer = window.setInterval(load, 30000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [token, locationId, refreshKey])

  if (!state) return null

  if (!state.turn || !state.summary) {
    return (
      <section className="pos-live" aria-label="Arqueo al momento">
        <div className="pos-live-head">
          <h3>Arqueo al momento</h3>
          {onCut && <button type="button" className="pos-btn pos-btn-primary" onClick={onCut}>Abrir turno</button>}
        </div>
        <p className="pos-hint">
          No hay turno abierto, así que no hay caja que contar.
          {state.last?.closedAt ? ` El último turno cerró con ${fmt(state.last.countedCash || 0)} contados${Number(state.last.difference) === 0 ? ' y cuadró.' : `, ${Number(state.last.difference) > 0 ? 'sobraron' : 'faltaron'} ${fmt(Math.abs(Number(state.last.difference)))}.`}` : ''}
        </p>
      </section>
    )
  }

  const summary = state.summary
  const net = Number(summary.sales) - Number(summary.cashExpenses)
  const other = Number(summary.sales) - Number(summary.cash)
  return (
    <section className="pos-live" aria-label="Arqueo al momento">
      <div className="pos-live-head">
        <h3>Arqueo al momento</h3>
        <span className="pos-hint">Turno de {state.turn.openedByName}, desde {turnSince(state.turn.openedAt).text}{readAt ? `, actualizado a las ${clock.format(readAt)}` : ''}</span>
        {onCut && <button type="button" className="pos-btn pos-btn-primary" onClick={onCut}>Corte de caja</button>}
      </div>
      {turnSince(state.turn.openedAt).stale && (
        <p className="pos-alert pos-alert-error" role="alert">
          Este turno sigue abierto desde {turnSince(state.turn.openedAt).text}: por eso junta las ventas y los gastos de varios días. Mientras no se cierre no se pueden abrir cuentas nuevas. Ciérralo en Sala y abre el de hoy.
        </p>
      )}
      <div className="pos-live-grid">
        <dl>
          <div><dt>Vendido en el turno</dt><dd className="q-mono">{fmt(summary.sales)}</dd></div>
          <div><dt>Gastos de caja</dt><dd className="q-mono">{fmt(-Number(summary.cashExpenses))}</dd></div>
          <div className="is-total"><dt>Ventas menos gastos</dt><dd className="q-mono">{fmt(net)}</dd></div>
        </dl>
        <dl>
          <div><dt>Fondo de caja</dt><dd className="q-mono">{fmt(state.turn.openingCash || 0)}</dd></div>
          <div><dt>Cobrado en efectivo</dt><dd className="q-mono">{fmt(summary.cash)}</dd></div>
          <div><dt>Gastos de caja</dt><dd className="q-mono">{fmt(-Number(summary.cashExpenses))}</dd></div>
          {Number(summary.cashWithdrawn || 0) > 0 && <div><dt>Retiros de caja</dt><dd className="q-mono">{fmt(-Number(summary.cashWithdrawn))}</dd></div>}
          {Number(summary.cashAdded || 0) > 0 && <div><dt>Ingresos a caja</dt><dd className="q-mono">{fmt(Number(summary.cashAdded))}</dd></div>}
          <div className="is-total"><dt>Efectivo que debe haber en caja</dt><dd className="q-mono">{fmt(summary.expectedCash)}</dd></div>
        </dl>
      </div>
      <p className="pos-hint">
        {summary.orders === 1 ? '1 cuenta cobrada' : `${summary.orders} cuentas cobradas`}
        {other > 0 ? `, ${fmt(other)} con tarjeta, transferencia u otra forma` : ''}
        {Number(summary.tips) > 0 ? `, ${fmt(summary.tips)} de propinas aparte` : ''}
        {summary.openOrders > 0 ? `. ${summary.openOrders === 1 ? 'Hay 1 cuenta abierta' : `Hay ${summary.openOrders} cuentas abiertas`} que aún no cuenta.` : '.'}
      </p>
    </section>
  )
}
