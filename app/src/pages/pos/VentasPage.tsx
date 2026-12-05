import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { OrderStatus, PayMethod, SalesDay } from '../../lib/posApi'
import { useAuth } from '../../state/auth'
import './pos.css'

const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const hour = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const todayInMexico = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

const statusLabels: Record<OrderStatus, string> = {
  ABIERTA: 'Abierta',
  PIDIO_CUENTA: 'Pidió la cuenta',
  PAGADA: 'Cobrada',
  CANCELADA: 'Cancelada',
}
const methodLabels: Record<PayMethod, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  TRANSFERENCIA: 'Transferencia',
  APP: 'Plataforma',
  OTRO: 'Otro',
}

export function VentasPage() {
  const { token, memberships } = useAuth()
  const locations = useMemo(
    () =>
      memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name, role: membership.role })),
      ),
    [memberships],
  )
  const [locationId, setLocationId] = useState('')
  const location = locations.find((item) => item.id === locationId) || locations[0]
  const canManage = Boolean(location && managerRoles.includes(location.role))
  const [date, setDate] = useState(todayInMexico)
  const [day, setDay] = useState<SalesDay | null>(null)
  const [error, setError] = useState('')

  const currentLocationId = location?.id || ''
  useEffect(() => {
    if (!token || !currentLocationId || !canManage) return
    let cancelled = false
    setDay(null)
    setError('')
    posApi
      .sales(token, currentLocationId, date)
      .then((data) => {
        if (!cancelled) setDay(data)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron cargar las ventas')
      })
    return () => {
      cancelled = true
    }
  }, [token, currentLocationId, canManage, date])

  if (!locations.length) {
    return (
      <div className="pos-shell">
        <p className="pos-empty">Tu usuario aún no tiene una sucursal asignada.</p>
      </div>
    )
  }
  if (!canManage) {
    return (
      <div className="pos-shell">
        <p className="pos-empty">Las ventas solo están disponibles para gerentes, administradores y dueños.</p>
        <Link to="/pos" className="pos-btn pos-btn-link">Volver a sala</Link>
      </div>
    )
  }

  const summary = day?.summary
  const paidTotal = Number(summary?.total || 0)

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/app" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <nav className="pos-nav" aria-label="Secciones del punto de venta">
          <Link to="/pos" className="pos-nav-item">Sala</Link>
          <Link to="/pos/monitor" className="pos-nav-item">Cocina</Link>
          <span className="pos-nav-item is-current" aria-current="page">Ventas</span>
          <Link to="/pos/config" className="pos-nav-item">Configuración</Link>
        </nav>
        <div className="pos-top-actions">
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select value={location.id} onChange={(event) => setLocationId(event.target.value)}>
                {locations.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
          <label className="pos-field">
            Día
            <input type="date" value={date} max={todayInMexico()} onChange={(event) => setDate(event.target.value || todayInMexico())} />
          </label>
        </div>
      </header>

      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!day && !error && <p className="pos-hint">Cargando las ventas…</p>}

      {day && summary && (
        <>
          <section className="pos-sales-top" aria-label="Resumen del día">
            <div className="pos-sales-total">
              <span className="pos-hint">Vendido y cobrado</span>
              <strong className="q-mono">{fmt(summary.total)}</strong>
              <span className="pos-hint">
                {summary.sales} {summary.sales === 1 ? 'cuenta' : 'cuentas'}, {summary.guests} {summary.guests === 1 ? 'persona' : 'personas'}
              </span>
            </div>
            <dl className="pos-sales-facts">
              <div><dt>Ticket promedio</dt><dd className="q-mono">{fmt(summary.averageTicket)}</dd></div>
              <div><dt>Consumo por persona</dt><dd className="q-mono">{fmt(summary.averagePerGuest)}</dd></div>
              <div><dt>Propinas</dt><dd className="q-mono">{fmt(summary.tips)}</dd></div>
              <div><dt>Descuentos</dt><dd className="q-mono">{fmt(summary.discounts)}</dd></div>
              <div>
                <dt>Cuentas abiertas</dt>
                <dd className="q-mono">{summary.open}{summary.open > 0 ? ` por ${fmt(summary.openTotal)}` : ''}</dd>
              </div>
              <div><dt>Canceladas</dt><dd className="q-mono">{summary.cancelled}</dd></div>
            </dl>
          </section>

          <section aria-label="Formas de pago">
            <h3>Formas de pago, para el corte</h3>
            {!day.byMethod.length && <p className="pos-hint">Aún no hay cuentas cobradas este día.</p>}
            {day.byMethod.length > 0 && (
              <div className="pos-table-scroll">
                <table className="pos-data">
                  <thead>
                    <tr><th>Forma de pago</th><th className="is-num">Ventas</th><th className="is-num">Propinas</th><th className="is-num">Entró en total</th><th className="is-num">Parte del día</th></tr>
                  </thead>
                  <tbody>
                    {day.byMethod.map((entry) => (
                      <tr key={entry.method}>
                        <td>{methodLabels[entry.method]}</td>
                        <td className="is-num q-mono">{fmt(entry.amount)}</td>
                        <td className="is-num q-mono">{fmt(entry.tips)}</td>
                        <td className="is-num q-mono">{fmt(Number(entry.amount) + Number(entry.tips))}</td>
                        <td className="is-num q-mono">{paidTotal ? `${Math.round((Number(entry.amount) / paidTotal) * 100)}%` : '0%'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Cuentas del día">
            <h3>Cuentas del día</h3>
            {!day.orders.length && <p className="pos-hint">No se abrió ninguna cuenta este día.</p>}
            {day.orders.length > 0 && (
              <div className="pos-table-scroll">
                <table className="pos-data">
                  <thead>
                    <tr>
                      <th>Folio</th><th>Mesa</th><th>Atendió</th><th>Abrió</th><th>Cerró</th><th>Estado</th>
                      <th className="is-num">Personas</th><th className="is-num">Propina</th><th className="is-num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {day.orders.map((order) => (
                      <tr key={order.id} className={order.status === 'CANCELADA' ? 'is-off' : ''}>
                        <td className="q-mono">{order.folio}</td>
                        <td>{order.table || 'Sin mesa'}</td>
                        <td>{order.waiter || ''}</td>
                        <td className="q-mono">{hour.format(new Date(order.openedAt))}</td>
                        <td className="q-mono">{order.closedAt ? hour.format(new Date(order.closedAt)) : ''}</td>
                        <td><span className={`pos-chip is-${order.status === 'PAGADA' ? 'listo' : order.status === 'CANCELADA' ? 'cancelado' : 'enviado'}`}>{statusLabels[order.status]}</span></td>
                        <td className="is-num q-mono">{order.guests}</td>
                        <td className="is-num q-mono">{Number(order.tips) > 0 ? fmt(order.tips) : ''}</td>
                        <td className="is-num q-mono">{fmt(order.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
