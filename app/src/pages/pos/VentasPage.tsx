import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { WaiterSalesView } from './WaiterSales'
import type { ClosedTurn, DayAlert, DayReport, LogEntry, TipLog, Order, OrderStatus, PayMethod, SalesDay } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { useAuth } from '../../state/auth'
import { ProductStats } from './ProductStats'
import { LiveCash } from './LiveCash'
import { TurnPanel } from './TurnPanel'
import { EnvelopesView } from './Envelopes'
import { CardBalanceView } from './CardBalance'
import { LoanList } from './Loans'
import { PosNav } from './PosNav'
import { Toast } from './Toast'
import { usePosLocationId } from '../../lib/posLocation'
import type { SalesHistory } from '../../lib/posApi'
import { PartnersView } from './Partners'
import { SurveysView } from './Surveys'
import { PlanLock } from './PlanLock'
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

const alertLabels: Record<DayAlert['kind'], string> = {
  CUENTA_CANCELADA: 'Cuenta cancelada',
  TODO_CANCELADO: 'Se canceló todo lo de la cuenta',
  PRODUCTO_CANCELADO: 'Producto cancelado ya enviado',
  DESCUENTO: 'Descuento',
  PEDIDO_WEB_RECHAZADO: 'Pedido web rechazado',
  FALTANTE_CAJA: 'Faltante en caja',
  SOBRANTE_CAJA: 'Sobrante en caja',
  EMPLEADO_VENCIDO: 'Cuenta de la semana vencida',
  CUENTA_DE_LA_CASA: 'Cuenta de la casa, sin cobro',
  CORTESIA: 'Cortesía',
}

type SalesView = 'waiters' | 'day' | 'cuts' | 'envelopes' | 'card' | 'report' | 'tips' | 'alerts' | 'log' | 'products' | 'history' | 'partners' | 'surveys'

// Las vistas van en tres grupos: lo del día, el dinero apartado y los reportes.
const viewGroups: Array<{ id: string; label: string; views: Array<{ id: SalesView; label: string }> }> = [
  { id: 'hoy', label: 'Hoy', views: [{ id: 'day', label: 'Ventas del día' }, { id: 'alerts', label: 'Alertas' }, { id: 'cuts', label: 'Cortes' }] },
  { id: 'dinero', label: 'Dinero', views: [{ id: 'envelopes', label: 'Sobres' }, { id: 'card', label: 'Tarjeta' }, { id: 'partners', label: 'Socios' }, { id: 'tips', label: 'Propinas' }] },
  { id: 'reportes', label: 'Reportes', views: [{ id: 'report', label: 'Reporte del día' }, { id: 'waiters', label: 'Por mesero' }, { id: 'history', label: 'Histórico' }, { id: 'products', label: 'Por producto' }, { id: 'surveys', label: 'Encuestas' }, { id: 'log', label: 'Bitácora' }] },
]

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
  const [locationId, setLocationId] = usePosLocationId()
  const location = locations.find((item) => item.id === locationId) || locations[0]
  // Con un mesero identificado por PIN, sus permisos mandan sobre los de la cuenta.
  const staff = getPosStaff()
  // Administrar (ventas, corte, configuración, mapa) es solo de la cuenta; quien entra con PIN no.
  const canManage = !staff && Boolean(location && managerRoles.includes(location.role))
  const [view, setView] = useState<SalesView>('day')
  const currentGroup = viewGroups.find((group) => group.views.some((item) => item.id === view)) || viewGroups[0]
  // El corte de caja también se puede hacer desde aquí, sin ir a Sala.
  const [cutOpen, setCutOpen] = useState(false)
  const [cutNotice, setCutNotice] = useState('')
  const [cutKey, setCutKey] = useState(0)
  const [date, setDate] = useState(todayInMexico)
  const [day, setDay] = useState<SalesDay | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // Cuenta abierta en el historial: qué consumió y cómo pagó.
  const [openOrderId, setOpenOrderId] = useState('')
  const [detail, setDetail] = useState<Order | null>(null)

  function toggleOrder(orderId: string) {
    if (openOrderId === orderId) {
      setOpenOrderId('')
      return
    }
    setOpenOrderId(orderId)
    setDetail(null)
    if (!token) return
    posApi
      .order(token, orderId)
      .then((data) => setDetail(data.order))
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo abrir la cuenta'))
  }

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
  const alerts = day?.alerts || []
  const paidTotal = Number(summary?.total || 0)

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <PosNav current="ventas" />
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
          {viewGroups.map((group) => (
            <button key={group.id} type="button" className={`pos-tab${currentGroup.id === group.id ? ' is-active' : ''}`} aria-pressed={currentGroup.id === group.id} onClick={() => { if (currentGroup.id !== group.id) setView(group.views[0].id) }}>
              {group.label}{group.id === 'hoy' && alerts.length > 0 && <span className="pos-alert-count">{alerts.length}</span>}
            </button>
          ))}
          <label className="pos-field" hidden={view === 'products' || view === 'history' || view === 'partners' || view === 'surveys'}>
            Día
            <input
              type="date"
              value={date}
              max={todayInMexico()}
              onChange={(event) => { setDate(event.target.value || todayInMexico()); setNotice('') }}
            />
          </label>
        </div>
      </header>

      <div className="pos-tabs pos-subtabs" role="group" aria-label={currentGroup.label}>
        {currentGroup.views.map((item) => (
          <button key={item.id} type="button" className={`pos-tab${view === item.id ? ' is-active' : ''}`} aria-pressed={view === item.id} onClick={() => setView(item.id)}>
            {item.label}{item.id === 'alerts' && alerts.length > 0 && <span className="pos-alert-count">{alerts.length}</span>}
          </button>
        ))}
      </div>

      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <Toast text={notice} onDone={() => setNotice('')} />
      {view === 'day' && !day && !error && <p className="pos-hint">Cargando…</p>}
      {view === 'products' && token && <ProductStats token={token} locationId={location.id} />}

      {view === 'history' && token && <PlanLock feature="historico" name="El histórico de ventas"><SalesHistoryView token={token} locationId={currentLocationId} /></PlanLock>}
      {view === 'report' && token && <DayReportView token={token} locationId={currentLocationId} date={date} />}
      {view === 'waiters' && token && <WaiterSalesView token={token} locationId={currentLocationId} date={date} />}

      {cutNotice && <p className="pos-alert" role="status">{cutNotice}</p>}
      {cutOpen && token && (
        <TurnPanel
          token={token}
          locationId={currentLocationId}
          onClose={() => setCutOpen(false)}
          onChanged={(message) => {
            setCutOpen(false)
            setCutNotice(message)
            setCutKey((value) => value + 1)
            setView('cuts')
          }}
        />
      )}
      {view === 'cuts' && token && <LoanList token={token} locationId={currentLocationId} refreshKey={cutKey} onChanged={() => setCutKey((value) => value + 1)} />}
      {view === 'cuts' && token && <TurnHistory key={cutKey} token={token} locationId={currentLocationId} />}
      {view === 'surveys' && token && <SurveysView token={token} locationId={currentLocationId} />}
      {view === 'partners' && token && <PlanLock feature="socios" name="Cuentas con socios"><PartnersView token={token} locationId={currentLocationId} /></PlanLock>}
      {view === 'card' && token && <PlanLock feature="tarjeta" name="El saldo de tarjeta"><CardBalanceView token={token} locationId={currentLocationId} /></PlanLock>}
      {view === 'envelopes' && token && <PlanLock feature="sobres" name="Los sobres"><EnvelopesView token={token} locationId={currentLocationId} /></PlanLock>}

      {view === 'tips' && token && <TipsView token={token} locationId={currentLocationId} date={date} />}

      {view === 'log' && token && <PlanLock feature="bitacora" name="La bitácora"><DayLog token={token} locationId={currentLocationId} date={date} /></PlanLock>}

      {view === 'alerts' && day && (
        <section aria-label="Alertas del día">
          <h3>Alertas del día</h3>
          {!alerts.length && <p className="pos-hint">Sin incidencias este día: no hubo cancelaciones, descuentos ni pedidos rechazados.</p>}
          <ul className="pos-alerts">
            {alerts.map((alert, index) => (
              <li key={index} className={alert.kind === 'CUENTA_CANCELADA' || alert.kind === 'TODO_CANCELADO' || alert.kind === 'FALTANTE_CAJA' ? 'is-serious' : ''}>
                <span className="q-mono">{hour.format(new Date(alert.at))}</span>
                <div>
                  <h4>{alertLabels[alert.kind]}: {alert.place}{alert.folio ? `, folio ${alert.folio}` : ''}</h4>
                  <p>{alert.detail}</p>
                  <p>
                    {[alert.waiter ? `Atendía ${alert.waiter}` : '', alert.by ? `lo hizo ${alert.by}` : '', alert.reason ? `motivo: ${alert.reason}` : ''].filter(Boolean).join(', ')}
                  </p>
                  {alert.orderId && <button type="button" className="pos-link" onClick={() => { setView('day'); if (openOrderId !== alert.orderId) toggleOrder(alert.orderId as string) }}>Ver la cuenta</button>}
                </div>
                <strong className="q-mono">{fmt(alert.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}


      {view === 'day' && day && summary && (
        <>
          {token && date === todayInMexico() && <LiveCash token={token} locationId={currentLocationId} refreshKey={cutKey} onCut={() => { setCutNotice(''); setCutOpen(true); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />}
          <section className="pos-sales-top" aria-label="Resumen del día">
            <div className="pos-sales-total">
              <span className="pos-hint">Vendido y cobrado</span>
              <strong className="q-mono">{fmt(summary.total)}</strong>
              <span className="pos-hint">
                {summary.sales} {summary.sales === 1 ? 'cuenta' : 'cuentas'}, {summary.guests} {summary.guests === 1 ? 'persona' : 'personas'}
              </span>
              {summary.open > 0 && (
                <span className="pos-sales-with-open">
                  Venta total, incluye cuentas abiertas: <strong className="q-mono">{fmt(Number(summary.total) + Number(summary.openTotal))}</strong>
                </span>
              )}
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
            {(day.turns || []).length > 0 && (
              <>
                <h3>Turno</h3>
                <ul className="pos-detail-list">
                  {(day.turns || []).map((turn) => (
                    <li key={turn.id}>
                      <span>
                        Abrió {turn.openedByName} a las {hour.format(new Date(turn.openedAt))} con fondo de {fmt(turn.openingCash || 0)}
                        <small>
                          {turn.closedAt
                            ? `Cerró ${turn.closedByName} a las ${hour.format(new Date(turn.closedAt))}. Debía haber ${fmt(turn.expectedCash || 0)} y se contaron ${fmt(turn.countedCash || 0)}.${turn.notes ? ` Notas: ${turn.notes}` : ''}`
                            : 'Sigue abierto.'}
                        </small>
                      </span>
                      <strong className="q-mono">
                        {turn.closedAt ? (Number(turn.difference) === 0 ? 'Cuadra' : `${Number(turn.difference) > 0 ? 'Sobrante' : 'Faltante'} ${fmt(Math.abs(Number(turn.difference)))}`) : ''}
                      </strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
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

          {day.byWaiter.length > 0 && (
            <section aria-label="Ventas por mesero">
              <h3>Ventas por mesero</h3>
              <div className="pos-table-scroll">
                <table className="pos-data">
                  <thead>
                    <tr><th>Atendió</th><th className="is-num">Cuentas</th><th className="is-num">Vendió</th><th className="is-num">Propinas</th></tr>
                  </thead>
                  <tbody>
                    {day.byWaiter.map((entry) => (
                      <tr key={entry.name}>
                        <td>{entry.name}</td>
                        <td className="is-num q-mono">{entry.sales}</td>
                        <td className="is-num q-mono">{fmt(entry.total)}</td>
                        <td className="is-num q-mono">{fmt(entry.tips)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section aria-label="Cuentas del día">
            <h3>Cuentas del día</h3>
            {day.orders.length > 0 && <p className="pos-hint">Toca una cuenta para ver qué consumió y cómo pagó.</p>}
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
                      <Fragment key={order.id}>
                        <tr
                          className={`is-clickable${order.status === 'CANCELADA' ? ' is-off' : ''}${openOrderId === order.id ? ' is-open' : ''}`}
                          tabIndex={0}
                          aria-expanded={openOrderId === order.id}
                          onClick={() => toggleOrder(order.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              toggleOrder(order.id)
                            }
                          }}
                        >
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
                        {openOrderId === order.id && (
                          <tr className="pos-order-detail">
                            <td colSpan={9}>
                              {!detail || detail.id !== order.id ? <p className="pos-hint">Abriendo la cuenta...</p> : <OrderDetail order={detail} />}
                            </td>
                          </tr>
                        )}
                      </Fragment>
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

// Lo que se consumió en una cuenta y cómo se pagó.
function OrderDetail({ order }: { order: Order }) {
  const items = order.items.filter((item) => item.status !== 'CANCELADO')
  const cancelled = order.items.filter((item) => item.status === 'CANCELADO')
  const lineTotal = (item: Order['items'][number]) =>
    (Number(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDelta), 0)) * item.quantity
  const payments = order.payments || []
  const tips = payments.reduce((sum, payment) => sum + Number(payment.tip), 0)
  return (
    <div className="pos-order-detail-grid">
      <div>
        <h4>Consumo</h4>
        {!items.length && <p className="pos-hint">Sin productos.</p>}
        <ul className="pos-detail-list">
          {items.map((item) => (
            <li key={item.id}>
              <span>
                <span className="q-mono">{item.quantity}</span> {item.name}
                {item.seat ? <small>Comensal {item.seat}</small> : null}
                {item.modifiers.map((modifier) => <small key={modifier.id}>{modifier.name}</small>)}
                {item.notes && <small>Nota: {item.notes}</small>}
              </span>
              <span className="q-mono">{fmt(lineTotal(item))}</span>
            </li>
          ))}
          {cancelled.map((item) => (
            <li key={item.id} className="is-off">
              <span><span className="q-mono">{item.quantity}</span> {item.name}<small>Cancelado{item.sentAt ? ', ya estaba en cocina' : ', antes de enviar'}{item.cancelReason ? `. Motivo: ${item.cancelReason}` : ''}</small></span>
              <span className="q-mono">{fmt(0)}</span>
            </li>
          ))}
        </ul>
        {order.notes && <p className="pos-hint" style={{ whiteSpace: 'pre-line' }}>{order.notes}</p>}
      </div>
      <div>
        <h4>Pago</h4>
        <ul className="pos-detail-list">
          <li><span>Consumo</span><span className="q-mono">{fmt(order.subtotal)}</span></li>
          {Number(order.discount) > 0 && <li><span>Descuento</span><span className="q-mono">{fmt(-Number(order.discount))}</span></li>}
          <li><strong>Total</strong><strong className="q-mono">{fmt(order.total)}</strong></li>
        </ul>
        {order.status === 'CANCELADA' && <p className="pos-hint">Cuenta cancelada{order.cancelReason ? `: ${order.cancelReason}` : ''}.</p>}
        {order.status !== 'CANCELADA' && !payments.length && <p className="pos-hint">Pendiente de cobro.</p>}
        {payments.length > 0 && (
          <ul className="pos-detail-list">
            {payments.map((payment) => (
              <li key={payment.id}>
                <span>
                  {methodLabels[payment.method]}
                  <small>{hour.format(new Date(payment.createdAt))}{payment.reference ? `, ref. ${payment.reference}` : ''}{Number(payment.tip) > 0 ? `, propina ${fmt(payment.tip)}` : ''}</small>
                </span>
                <span className="q-mono">{fmt(payment.amount)}</span>
              </li>
            ))}
            {tips > 0 && <li><span>Propinas</span><span className="q-mono">{fmt(tips)}</span></li>}
            {order.status === 'ABIERTA' && Number(order.due) > 0 && <li><span>Falta por cobrar</span><span className="q-mono">{fmt(order.due || 0)}</span></li>}
          </ul>
        )}
      </div>
    </div>
  )
}

const logLabels: Record<string, string> = {
  TURNO_ABIERTO: 'Abrió el turno',
  TURNO_CERRADO: 'Cerró el turno',
  CORTE_CORREGIDO: 'Corrigió un corte',
  PRESTAMO_CAJA: 'Préstamo a la caja',
  PRESTAMO_PAGADO: 'Pagó un préstamo de la caja',
  SOBRE_NUEVO: 'Creó un sobre',
  GASTO_TARJETA: 'Anotó un gasto con tarjeta',
  COMISION_TARJETA: 'Cambió la comisión de tarjeta',
  DEPOSITO_TARJETA: 'Anotó un depósito a la cuenta',
  NOMINA_PAGADA: 'Pagó nómina',
  NOMINA_PAGO_DESHECHO: 'Deshizo un pago de nómina',
  SOBRE_META: 'Cambió la meta de un sobre',
  DEPOSITO_TARJETA_BORRADO: 'Quitó un depósito a la cuenta',
  GASTO_TARJETA_BORRADO: 'Quitó un gasto con tarjeta',
  SOBRE_ABONO: 'Abonó a un sobre',
  SOBRE_RETIRO: 'Retiró de un sobre',
  DESCUENTO: 'Dio un descuento',
  CORTESIA: 'Dio una cortesía',
  RETIRO: 'Retiró efectivo de la caja',
  INGRESO_CAJA: 'Metió efectivo a la caja',
  CAMBIO_PRECIO: 'Cambió un precio',
  IMPRESION_CUENTA: 'Imprimió una cuenta',
  REIMPRESION: 'Volvió a imprimir una cuenta',
  CAMBIO_MESA: 'Cambió una cuenta de mesa',
  CUENTA_ELIMINADA: 'Eliminó una cuenta sin consumo',
  CUENTA_DE_LA_CASA: 'Cambió una cuenta de la casa',
  DESCUENTO_DE_CUENTA: 'Cambió el descuento de una cuenta común',
  REPARTO_PROPINAS: 'Cambió el reparto de propinas',
  PROPINA_ENTREGADA: 'Anotó una propina entregada',
  PRODUCTOS_MOVIDOS: 'Pasó productos a otra mesa',
  MESAS_JUNTAS: 'Juntó dos mesas',
}
// Lo que conviene mirar dos veces.
const logWatch = ['REIMPRESION', 'CORTESIA', 'DESCUENTO', 'CAMBIO_PRECIO', 'CUENTA_ELIMINADA', 'CUENTA_DE_LA_CASA', 'DESCUENTO_DE_CUENTA']

// Bitácora del día: quién hizo qué y a qué hora.
const monthNames = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const whole = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
const dayLabel = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
// Cambio contra una base, en porcentaje con signo; vacío si no hay base.
const change = (now: number, before: number) => (before > 0 ? `${now >= before ? '+' : ''}${(((now - before) / before) * 100).toFixed(1)}%` : '')

// Histórico: la venta de cada mes, año contra año, con lo de este punto de venta y lo del sistema anterior.
function SalesHistoryView({ token, locationId }: { token: string; locationId: string }) {
  const [data, setData] = useState<SalesHistory | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .salesHistory(token, locationId)
      .then((next) => {
        if (cancelled) return
        setData(next)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el histórico')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  if (error) return <p className="pos-alert pos-alert-error" role="alert">{error}</p>
  if (!data) return <p className="pos-hint">Cargando…</p>
  if (!data.years.length) return <p className="pos-hint">Aún no hay ventas para comparar.</p>

  const years = data.years
  const current = years[years.length - 1]
  const previous = years.length > 1 ? years[years.length - 2] : null
  const monthTotal = (year: string, index: number) => Number(data.months.find((row) => row.month === `${year}-${String(index + 1).padStart(2, '0')}`)?.total || 0)
  // El mes que va corriendo no se compara contra un mes completo.
  const inProgress = (year: string, index: number) => data.today.date.slice(0, 7) === `${year}-${String(index + 1).padStart(2, '0')}`
  const methodNames = [...new Set(years.flatMap((year) => year.methods.map((row) => row.name)))]
  const originNames = [...new Set(years.flatMap((year) => year.origins.map((row) => row.name)))]
  const amountOf = (rows: Array<{ name: string; total: string }>, name: string) => Number(rows.find((row) => row.name === name)?.total || 0)

  return (
    <section className="pos-report" aria-label="Histórico de ventas">
      <h3>Histórico de ventas</h3>
      <p className="pos-hint">Venta de cada mes, año contra año.{data.imported > 0 ? ` Incluye ${data.imported.toLocaleString('es-MX')} días traídos del sistema anterior.` : ''}</p>
      <dl className="pos-card-nums pos-envelope-nums">
        <div className="is-main">
          <dt>{current.year}, al día de hoy</dt>
          <dd className="q-mono">{whole.format(Number(current.toDate))}</dd>
          {previous && <small>{change(Number(current.toDate), Number(previous.toDate))} contra {whole.format(Number(previous.toDate))} a la misma fecha de {previous.year}</small>}
        </div>
        <div>
          <dt>Ticket promedio de {current.year}</dt>
          <dd className="q-mono">{current.orders ? whole.format(Number(current.total) / current.orders) : ''}</dd>
          {previous && previous.orders > 0 && <small>{whole.format(Number(previous.total) / previous.orders)} en {previous.year}</small>}
        </div>
        <div>
          <dt>Hoy hace un año</dt>
          <dd className="q-mono">{data.sameDayLastYear.total === null ? 'Sin dato' : whole.format(Number(data.sameDayLastYear.total))}</dd>
          <small>{dayLabel.format(new Date(`${data.sameDayLastYear.date}T12:00:00Z`))}{data.today.total !== null ? `; hoy van ${whole.format(Number(data.today.total))}` : ''}</small>
        </div>
      </dl>
      <div className="pos-report-scroll">
        <table className="pos-report-table">
          <thead>
            <tr>
              <th>Mes</th>
              {years.map((year) => <th key={year.year}>{year.year}</th>)}
              {previous && <th>{current.year} contra {previous.year}</th>}
            </tr>
          </thead>
          <tbody>
            {monthNames.map((name, index) => (
              <tr key={name}>
                <th>{name}</th>
                {years.map((year) => <td key={year.year} className="q-mono">{monthTotal(year.year, index) > 0 ? whole.format(monthTotal(year.year, index)) : ''}</td>)}
                {previous && <td className="q-mono">{monthTotal(current.year, index) <= 0 ? '' : inProgress(current.year, index) ? 'En curso' : change(monthTotal(current.year, index), monthTotal(previous.year, index))}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Total del año</th>
              {years.map((year) => <td key={year.year} className="q-mono">{whole.format(Number(year.total))}</td>)}
              {previous && <td />}
            </tr>
            <tr>
              <th>Cuentas</th>
              {years.map((year) => <td key={year.year} className="q-mono">{year.orders.toLocaleString('es-MX')}</td>)}
              {previous && <td className="q-mono">{change(current.orders, previous.orders)}</td>}
            </tr>
            <tr>
              <th>Días con venta</th>
              {years.map((year) => <td key={year.year} className="q-mono">{year.days}</td>)}
              {previous && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
      {[{ title: 'Por forma de pago', names: methodNames, of: (year: SalesHistory['years'][number]) => year.methods }, { title: 'Por origen', names: originNames, of: (year: SalesHistory['years'][number]) => year.origins }].map((block) => (
        <div key={block.title} className="pos-report-scroll">
          <table className="pos-report-table">
            <thead>
              <tr>
                <th>{block.title}</th>
                {years.map((year) => <th key={year.year}>{year.year}</th>)}
              </tr>
            </thead>
            <tbody>
              {block.names.map((name) => (
                <tr key={name}>
                  <th>{name}</th>
                  {years.map((year) => <td key={year.year} className="q-mono">{amountOf(block.of(year), name) > 0 ? whole.format(amountOf(block.of(year), name)) : ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  )
}

function DayLog({ token, locationId, date }: { token: string; locationId: string; date: string }) {
  const [entries, setEntries] = useState<LogEntry[] | null>(null)
  const [error, setError] = useState('')
  const [only, setOnly] = useState(false)

  useEffect(() => {
    let cancelled = false
    posApi
      .log(token, locationId, date)
      .then((data) => {
        if (cancelled) return
        setEntries(data.entries)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer la bitácora')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, date])

  const shown = (entries || []).filter((entry) => !only || logWatch.includes(entry.action))
  return (
    <section aria-label="Bitácora del día">
      <h3>Bitácora del día</h3>
      <p className="pos-hint">Quién hizo cada movimiento sensible y a qué hora. Las cancelaciones están en Alertas.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {entries && entries.length > 0 && (
        <button type="button" className={`pos-tab${only ? ' is-active' : ''}`} aria-pressed={only} onClick={() => setOnly(!only)}>Solo lo que conviene revisar</button>
      )}
      {entries && !shown.length && <p className="pos-hint">{entries.length ? 'Nada de eso este día.' : 'Sin movimientos registrados este día.'}</p>}
      <ul className="pos-alerts">
        {shown.map((entry) => (
          <li key={entry.id} className={entry.action === 'REIMPRESION' || entry.action === 'CUENTA_ELIMINADA' ? 'is-serious' : ''}>
            <span className="q-mono">{hour.format(new Date(entry.at))}</span>
            <div>
              <h4>{entry.by}: {(logLabels[entry.action] || entry.action).toLowerCase()}</h4>
              <p>{entry.detail}</p>
            </div>
            <strong className="q-mono">{entry.amount !== null ? fmt(entry.amount) : ''}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

const minutes = (value: number | null) => (value === null ? 'sin dato' : `${value} min`)
const hourLabel = (value: number) => `${value % 12 === 0 ? 12 : value % 12} ${value < 12 ? 'a.m.' : 'p.m.'}`

// Reporte del día: resumen, comparación con la semana pasada, horas, meseros y cocina.
function DayReportView({ token, locationId, date }: { token: string; locationId: string; date: string }) {
  const [report, setReport] = useState<DayReport | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .report(token, locationId, date)
      .then((data) => {
        if (cancelled) return
        setReport(data)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo armar el reporte')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, date])

  if (error) return <p className="pos-alert pos-alert-error" role="alert">{error}</p>
  if (!report) return <p className="pos-hint">Cargando…</p>
  const { summary, lastWeek, byHour, byWaiter, kitchen, tipShare } = report
  const peak = Math.max(1, ...byHour.map((slot) => Math.max(Number(slot.total), Number(slot.lastWeek))))
  const best = byHour.reduce<DayReport['byHour'][number] | null>((top, slot) => (!top || Number(slot.total) > Number(top.total) ? slot : top), null)
  return (
    <section className="pos-report" aria-label="Reporte del día">
      <h3>Resumen del día</h3>
      <dl className="pos-report-figures">
        <div>
          <dt>Venta cobrada</dt>
          <dd className="q-mono">{fmt(summary.total)}</dd>
          <small>
            {lastWeek.change === null
              ? 'Sin venta el mismo día de la semana pasada'
              : `${lastWeek.change >= 0 ? 'Arriba' : 'Abajo'} ${Math.abs(lastWeek.change)}% contra el mismo día de la semana pasada (${fmt(lastWeek.total)})`}
          </small>
        </div>
        <div>
          <dt>Cuentas cobradas</dt>
          <dd className="q-mono">{summary.orders}</dd>
          <small>Ticket promedio {fmt(summary.averageTicket)}{summary.open ? `, ${summary.open} todavía abiertas` : ''}</small>
        </div>
        <div>
          <dt>Propinas</dt>
          <dd className="q-mono">{fmt(summary.tips)}</dd>
          <small>{Number(summary.total) > 0 ? `${Math.round((Number(summary.tips) / Number(summary.total)) * 100)}% de la venta` : 'Sin venta todavía'}</small>
        </div>
        <div className={Number(summary.cancelledAmount) + Number(summary.discounts) > 0 ? 'is-watch' : ''}>
          <dt>Lo que no se cobró</dt>
          <dd className="q-mono">{fmt(Number(summary.cancelledAmount) + Number(summary.discounts))}</dd>
          <small>{fmt(summary.discounts)} en descuentos y cortesías, {fmt(summary.cancelledAmount)} en {summary.cancelledItems} productos cancelados ya enviados</small>
        </div>
      </dl>

      <h3>Venta por hora</h3>
      {!byHour.length && <p className="pos-hint">Todavía no hay cuentas cobradas este día.</p>}
      {byHour.length > 0 && (
        <>
          <p className="pos-hint">
            La hora cuenta desde que se abrió la cuenta. {best && Number(best.total) > 0 ? `La más fuerte: ${hourLabel(best.hour)}, con ${fmt(best.total)}.` : ''} La barra clara es la semana pasada.
          </p>
          <ul className="pos-report-hours">
            {byHour.map((slot) => (
              <li key={slot.hour}>
                <span>{hourLabel(slot.hour)}</span>
                <div>
                  <i style={{ width: `${(Number(slot.total) / peak) * 100}%` }} />
                  <i className="is-before" style={{ width: `${(Number(slot.lastWeek) / peak) * 100}%` }} />
                </div>
                <strong className="q-mono">{fmt(slot.total)}</strong>
                <small>{slot.orders} {slot.orders === 1 ? 'cuenta' : 'cuentas'}</small>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Por mesero</h3>
      {!byWaiter.length && <p className="pos-hint">Sin cuentas este día.</p>}
      {byWaiter.length > 0 && (
        <div className="pos-report-scroll">
          <table className="pos-report-table">
            <thead>
              <tr>
                <th>Mesero</th>
                <th>Venta</th>
                <th>Cuentas</th>
                <th>Ticket promedio</th>
                <th>Propinas</th>
                <th>Descuentos</th>
                <th>Cancelado ya enviado</th>
                <th>Tarda en llevar</th>
              </tr>
            </thead>
            <tbody>
              {byWaiter.map((row) => (
                <tr key={row.name}>
                  <th>{row.name}</th>
                  <td className="q-mono">{fmt(row.sales)}</td>
                  <td className="q-mono">{row.orders}</td>
                  <td className="q-mono">{fmt(row.averageTicket)}</td>
                  <td className="q-mono">{fmt(row.tips)}</td>
                  <td className="q-mono">{fmt(row.discounts)}</td>
                  <td className="q-mono">{row.cancelled ? `${row.cancelled} (${fmt(row.cancelledAmount)})` : '0'}</td>
                  <td className="q-mono">{row.delivered ? minutes(row.deliveryMinutes) : 'sin dato'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="pos-hint">"Tarda en llevar" es el tiempo entre que cocina marca listo y el mesero marca "Entregado" en Entregas. Las cuentas de empleados y comunes no entran aquí.</p>

      <h3>Reparto de propinas</h3>
      <p className="pos-hint">
        Cada mesero se queda sus propinas y este día entrega el {tipShare.percent}% de {tipShare.base === 'VENTA' ? 'su venta' : 'sus propinas'} a barra y cocina. En total les toca {fmt(tipShare.pool)}. El porcentaje de cada día se cambia en Configuración, en Equipo.
      </p>
      <p className="pos-hint">El detalle por mesero y lo que cada quien entregó está en la pestaña Propinas.</p>

      <h3>Cocina y barra</h3>
      {!kitchen.byStation.length && <p className="pos-hint">Sin dato: aparece cuando cocina o barra marcan "listo" en su monitor.</p>}
      {kitchen.byStation.length > 0 && (
        <>
          <ul className="pos-report-stations">
            {kitchen.byStation.map((station) => (
              <li key={station.name} className={station.late ? 'is-watch' : ''}>
                <strong>{station.name}</strong>
                <span className="q-mono">{minutes(station.averageMinutes)}</span>
                <small>en promedio, {station.items} productos. {station.late ? `${station.late} pasaron de ${station.lateAfter} min` : 'Ninguno atrasado'}</small>
              </li>
            ))}
          </ul>
          <h4>Lo que más tarda en salir</h4>
          <ol className="pos-report-slow">
            {kitchen.slowest.map((product) => (
              <li key={product.name}>
                <span>{product.name}</span>
                <strong className="q-mono">{minutes(product.averageMinutes)}</strong>
                <small>{product.items} {product.items === 1 ? 'vez' : 'veces'}</small>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}

const shortDay = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const shiftDate = (date: string, days: number) => new Date(new Date(`${date}T12:00:00-06:00`).getTime() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

// Propinas: lo que cada mesero recibió, lo que le toca entregar a barra y cocina
// y lo que de verdad entregó, anotado a mano. Abajo, el registro por fechas.
function TipsView({ token, locationId, date }: { token: string; locationId: string; date: string }) {
  const [report, setReport] = useState<DayReport | null>(null)
  const [given, setGiven] = useState<Record<string, string>>({})
  const [range, setRange] = useState<'week' | 'month'>('week')
  const [log, setLog] = useState<TipLog | null>(null)
  const [saving, setSaving] = useState('')
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [team, setTeam] = useState<string[]>([])
  const [extraName, setExtraName] = useState('')
  const [extraAmount, setExtraAmount] = useState('')
  const [dayGiven, setDayGiven] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    posApi
      .report(token, locationId, date)
      .then((data) => {
        if (cancelled) return
        setReport(data)
        setGiven(Object.fromEntries(data.byWaiter.map((row) => [row.name, Number(row.tipDelivered) > 0 ? String(Number(row.tipDelivered)) : ''])))
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer las propinas')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, date])

  useEffect(() => {
    let cancelled = false
    posApi
      .tipLog(token, locationId, shiftDate(date, range === 'week' ? -6 : -29), date)
      .then((data) => {
        if (!cancelled) setLog(data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, date, range, version])

  useEffect(() => {
    let cancelled = false
    posApi
      .employees(token, locationId)
      .then((data) => {
        if (!cancelled) setTeam(data.employees.map((person) => person.name))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  // Anota lo que alguien entregó cualquier día, haya tenido cuentas o no.
  async function saveFor(day: string, name: string, amount: number, before: number) {
    if (!name || !Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) === Math.round(before * 100)) return
    setSaving(`${day}|${name}`)
    setError('')
    try {
      const data = await posApi.tipHandover(token, locationId, day, name, amount)
      if (day === date && report) setReport({ ...report, byWaiter: report.byWaiter.map((item) => (item.name === name ? { ...item, tipDelivered: data.delivered, tipDeliveredBy: data.by } : item)) })
      setDayGiven((current) => { const next = { ...current }; delete next[`${day}|${name}`]; return next })
      setVersion((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setSaving('')
    }
  }

  async function save(name: string) {
    if (!report) return
    const row = report.byWaiter.find((item) => item.name === name)
    const amount = Math.max(0, Number(given[name] || 0))
    if (!row || !Number.isFinite(amount) || Math.round(amount * 100) === Math.round(Number(row.tipDelivered) * 100)) return
    setSaving(name)
    setError('')
    try {
      const data = await posApi.tipHandover(token, locationId, date, name, amount)
      setReport({ ...report, byWaiter: report.byWaiter.map((item) => (item.name === name ? { ...item, tipDelivered: data.delivered, tipDeliveredBy: data.by } : item)) })
      setVersion((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setSaving('')
    }
  }

  if (error && !report) return <p className="pos-alert pos-alert-error" role="alert">{error}</p>
  if (!report) return <p className="pos-hint">Cargando…</p>
  const delivered = report.byWaiter.reduce((sum, row) => sum + Number(row.tipDelivered), 0)
  // Quien entregó ese día sin tener cuentas a su nombre (apoyó en piso, por ejemplo).
  const withAccounts = new Set(report.byWaiter.map((row) => row.name))
  const extras = (log?.rows || []).filter((row) => row.day === date && !withAccounts.has(row.waiter) && Number(row.delivered) > 0)
  const extraTotal = extras.reduce((sum, row) => sum + Number(row.delivered), 0)
  const canAdd = team.filter((name) => !withAccounts.has(name) && !extras.some((row) => row.waiter === name))
  const deliveredAll = delivered + extraTotal
  const missing = Number(report.tipShare.pool) - deliveredAll
  return (
    <section className="pos-report" aria-label="Propinas">
      <h3>Propinas del día</h3>
      <p className="pos-hint">
        Cada mesero se queda sus propinas y este día entrega el {report.tipShare.percent}% de {report.tipShare.base === 'VENTA' ? 'su venta' : 'sus propinas'} a barra y cocina. Anota en "Entregó" lo que cada quien dejó; se guarda al salir de la casilla.
      </p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!report.byWaiter.length && !extras.length && <p className="pos-hint">Nadie tuvo cuentas este día.</p>}
      {(report.byWaiter.length > 0 || extras.length > 0) && (
        <div className="pos-report-scroll">
          <table className="pos-report-table">
            <thead>
              <tr>
                <th>Mesero</th>
                <th>Propinas</th>
                <th>Con tarjeta</th>
                <th>Le toca entregar</th>
                <th>Entregó</th>
                <th>Diferencia</th>
              </tr>
            </thead>
            <tbody>
              {report.byWaiter.map((row) => {
                const difference = Number(row.tipDelivered) - Number(row.tipShare)
                return (
                  <tr key={row.name}>
                    <th>{row.name}{row.tipDeliveredBy ? <small> anotó {row.tipDeliveredBy}</small> : null}</th>
                    <td className="q-mono">{fmt(row.tips)}</td>
                    <td className="q-mono">{fmt(row.tipsNotCash)}</td>
                    <td className="q-mono">{fmt(row.tipShare)}</td>
                    <td>
                      <input
                        aria-label={`Lo que entregó ${row.name}`}
                        className="pos-tip-input q-mono"
                        type="number"
                        min={0}
                        step="0.5"
                        inputMode="decimal"
                        placeholder="0"
                        disabled={saving === row.name}
                        value={given[row.name] ?? ''}
                        onChange={(event) => setGiven({ ...given, [row.name]: event.target.value })}
                        onBlur={() => save(row.name)}
                        onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
                      />
                    </td>
                    <td className={`q-mono${Math.round(difference * 100) < 0 ? ' is-short' : ''}`}>{Math.round(difference * 100) === 0 ? 'Completo' : `${difference > 0 ? '+' : '-'}${fmt(Math.abs(difference))}`}</td>
                  </tr>
                )
              })}
              {extras.map((row) => {
                const key = `${row.day}|${row.waiter}`
                return (
                  <tr key={key}>
                    <th>{row.waiter}<small> sin cuentas a su nombre{row.by ? `, anotó ${row.by}` : ''}</small></th>
                    <td className="q-mono">{fmt(0)}</td>
                    <td className="q-mono">{fmt(0)}</td>
                    <td className="q-mono">{fmt(0)}</td>
                    <td>
                      <input
                        aria-label={`Lo que entregó ${row.waiter}`}
                        className="pos-tip-input q-mono"
                        type="number"
                        min={0}
                        step="0.5"
                        inputMode="decimal"
                        disabled={saving === key}
                        value={dayGiven[key] ?? String(Number(row.delivered))}
                        onChange={(event) => setDayGiven({ ...dayGiven, [key]: event.target.value })}
                        onBlur={() => saveFor(row.day, row.waiter, Math.max(0, Number(dayGiven[key] ?? row.delivered)), Number(row.delivered))}
                        onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
                      />
                    </td>
                    <td className="q-mono">+{fmt(row.delivered)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th>Total para barra y cocina</th>
                <td className="q-mono">{fmt(report.summary.tips)}</td>
                <td />
                <td className="q-mono">{fmt(report.tipShare.pool)}</td>
                <td className="q-mono">{fmt(deliveredAll)}</td>
                <td className={`q-mono${Math.round(missing * 100) > 0 ? ' is-short' : ''}`}>{Math.round(missing * 100) > 0 ? `Faltan ${fmt(missing)}` : 'Completo'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {canAdd.length > 0 && (
        <form
          className="pos-inline-form"
          onSubmit={(event) => {
            event.preventDefault()
            saveFor(date, extraName, Number(extraAmount), 0).then(() => { setExtraName(''); setExtraAmount('') })
          }}
        >
          <label>
            <span className="pos-sr">Quién más trabajó este día</span>
            <select value={extraName} onChange={(event) => setExtraName(event.target.value)}>
              <option value="">Agregar a alguien que trabajó este día</option>
              {canAdd.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <input aria-label="Cuánto entregó" className="pos-tip-input q-mono" type="number" min={0} step="0.5" inputMode="decimal" placeholder="Cuánto" value={extraAmount} onChange={(event) => setExtraAmount(event.target.value)} />
          <button type="submit" className="pos-btn" disabled={!extraName || !(Number(extraAmount) > 0) || saving !== ''}>Anotar</button>
        </form>
      )}
      <p className="pos-hint">Las propinas con tarjeta (o transferencia) las tiene la caja: hay que dárselas al mesero.</p>

      <h3>Registro de propinas</h3>
      <div className="pos-inline-form">
        <button type="button" className={`pos-tab${range === 'week' ? ' is-active' : ''}`} aria-pressed={range === 'week'} onClick={() => setRange('week')}>Últimos 7 días</button>
        <button type="button" className={`pos-tab${range === 'month' ? ' is-active' : ''}`} aria-pressed={range === 'month'} onClick={() => setRange('month')}>Últimos 30 días</button>
        <span className="pos-hint">Hasta el día elegido arriba.</span>
      </div>
      {log && !log.rows.length && <p className="pos-hint">Sin propinas en esas fechas.</p>}
      {log && log.rows.length > 0 && (
        <>
          <div className="pos-report-scroll">
            <table className="pos-report-table">
              <thead>
                <tr>
                  <th>Mesero</th>
                  <th>Días</th>
                  <th>Propinas</th>
                  <th>Le tocaba entregar</th>
                  <th>Entregó</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {log.byWaiter.map((row) => (
                  <tr key={row.waiter}>
                    <th>{row.waiter}</th>
                    <td className="q-mono">{row.days}</td>
                    <td className="q-mono">{fmt(row.tips)}</td>
                    <td className="q-mono">{fmt(row.due)}</td>
                    <td className="q-mono">{fmt(row.delivered)}</td>
                    <td className={`q-mono${Number(row.difference) < 0 ? ' is-short' : ''}`}>{Number(row.difference) === 0 ? 'Completo' : `${Number(row.difference) > 0 ? '+' : '-'}${fmt(Math.abs(Number(row.difference)))}`}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <td />
                  <td className="q-mono">{fmt(log.totals.tips)}</td>
                  <td className="q-mono">{fmt(log.totals.due)}</td>
                  <td className="q-mono">{fmt(log.totals.delivered)}</td>
                  <td className={`q-mono${Number(log.totals.difference) < 0 ? ' is-short' : ''}`}>{Number(log.totals.difference) === 0 ? 'Completo' : `${Number(log.totals.difference) > 0 ? '+' : '-'}${fmt(Math.abs(Number(log.totals.difference)))}`}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <h4>Día por día</h4>
          <p className="pos-hint">Aquí también se corrige: cambia lo de "Entregó" en cualquier día y se guarda al salir de la casilla.</p>
          <div className="pos-report-scroll">
            <table className="pos-report-table">
              <thead>
                <tr>
                  <th>Día</th>
                  <th>Mesero</th>
                  <th>Propinas</th>
                  <th>Le tocaba</th>
                  <th>Entregó</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {log.rows.map((row) => (
                  <tr key={`${row.day}-${row.waiter}`}>
                    <th>{shortDay.format(new Date(`${row.day}T12:00:00-06:00`))}</th>
                    <td style={{ textAlign: 'left' }}>{row.waiter}</td>
                    <td className="q-mono">{fmt(row.tips)}</td>
                    <td className="q-mono">{fmt(row.due)} <small>({row.percent}%)</small></td>
                    <td>
                      <input
                        aria-label={`Lo que entregó ${row.waiter} el ${row.day}`}
                        className="pos-tip-input q-mono"
                        type="number"
                        min={0}
                        step="0.5"
                        inputMode="decimal"
                        placeholder="0"
                        disabled={saving === `${row.day}|${row.waiter}`}
                        value={dayGiven[`${row.day}|${row.waiter}`] ?? (Number(row.delivered) > 0 ? String(Number(row.delivered)) : '')}
                        onChange={(event) => setDayGiven({ ...dayGiven, [`${row.day}|${row.waiter}`]: event.target.value })}
                        onBlur={() => saveFor(row.day, row.waiter, Math.max(0, Number(dayGiven[`${row.day}|${row.waiter}`] ?? row.delivered)), Number(row.delivered))}
                        onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
                      />
                    </td>
                    <td className={`q-mono${Number(row.difference) < 0 ? ' is-short' : ''}`}>{Number(row.difference) === 0 ? 'Completo' : `${Number(row.difference) > 0 ? '+' : '-'}${fmt(Math.abs(Number(row.difference)))}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

const turnDay = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' })

// Historial de cortes: cada turno cerrado con lo que se vendió y si la caja cuadró.
function TurnHistory({ token, locationId }: { token: string; locationId: string }) {
  const [turns, setTurns] = useState<ClosedTurn[] | null>(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .turns(token, locationId)
      .then((data) => {
        if (!cancelled) setTurns(data.turns)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los cortes')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  return (
    <section className="pos-report" aria-label="Cortes de caja">
      <h3>Cortes de caja</h3>
      <p className="pos-hint">Un corte por cada turno cerrado. El corte se hace al terminar el turno con el botón "Corte de caja", en Ventas del día o en Sala.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {turns && !turns.length && <p className="pos-hint">Todavía no hay turnos cerrados.</p>}
      {turns && turns.length > 0 && (
        <div className="pos-report-scroll">
          <table className="pos-report-table">
            <thead>
              <tr>
                <th>Turno</th>
                <th>Venta</th>
                <th>Cuentas</th>
                <th>Efectivo esperado</th>
                <th>Efectivo contado</th>
                <th>Diferencia</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {turns.map((turn) => {
                const gap = Number(turn.difference || 0)
                const open = openId === turn.id
                return [
                  <tr key={turn.id}>
                    <th>
                      {turnDay.format(new Date(turn.openedAt))}
                      <small>{hour.format(new Date(turn.openedAt))} a {hour.format(new Date(turn.closedAt))}, cerró {turn.closedByName || 'sin nombre'}</small>
                    </th>
                    <td className="q-mono">{fmt(turn.summary?.sales || 0)}</td>
                    <td className="q-mono">{turn.summary?.orders ?? 0}</td>
                    <td className="q-mono">{fmt(turn.expectedCash || 0)}</td>
                    <td className="q-mono">{fmt(turn.countedCash || 0)}</td>
                    <td className={`q-mono${gap < 0 ? ' is-short' : ''}`}>{gap === 0 ? 'Cuadró' : gap < 0 ? `Faltan ${fmt(-gap)}` : `Sobran ${fmt(gap)}`}</td>
                    <td><button type="button" className="pos-link" aria-expanded={open} onClick={() => setOpenId(open ? '' : turn.id)}>{open ? 'Ocultar' : 'Detalle'}</button></td>
                  </tr>,
                  open && (
                    <tr key={`${turn.id}-detail`}>
                      <td colSpan={7} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
                        <CutDetail turn={turn} token={token} locationId={locationId} onFixed={(next) => setTurns((list) => (list || []).map((item) => (item.id === next.id ? next : item)))} />
                      </td>
                    </tr>
                  ),
                ]
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// El detalle de un corte, en tres bloques: cómo se cobró, la cuenta de la caja y los descuentos.
function CutDetail({ turn, token, locationId, onFixed }: { turn: ClosedTurn; token: string; locationId: string; onFixed: (turn: ClosedTurn) => void }) {
  const [editing, setEditing] = useState(false)
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sum = turn.summary
  const gap = Number(turn.difference || 0)
  const discounts = sum?.discountDetail || []
  const cashIn = (sum?.methods || []).find((entry) => entry.method === 'EFECTIVO')
  const row = (label: string, value: string, extra = '') => (
    <li className={extra}><span>{label}</span><strong className="q-mono">{value}</strong></li>
  )
  return (
    <div className="pos-cut">
      <section>
        <h4>Cómo se cobró</h4>
        <ul>
          {(sum?.methods || []).map((entry) => <li key={entry.method}><span>{methodNames[entry.method] || entry.method}</span><strong className="q-mono">{fmt(entry.amount)}</strong></li>)}
          {row('Venta del turno', fmt(sum?.sales || 0), 'is-total')}
          {row('Propinas (aparte)', fmt(sum?.tips || 0))}
          {row('Cuentas cobradas', String(sum?.orders ?? 0))}
          {row('Cuentas canceladas', String(sum?.cancelled ?? 0))}
        </ul>
      </section>
      <section>
        <h4>Caja</h4>
        <ul>
          {row('Fondo con que abrió', fmt(turn.openingCash || 0))}
          {row('Más cobrado en efectivo', fmt(cashIn?.amount || 0))}
          {Number(sum?.cashAdded || 0) > 0 && row('Más ingresos a caja', fmt(sum?.cashAdded || 0))}
          {row('Menos gastos pagados de la caja', fmt(-Number(sum?.cashExpenses || 0)))}
          {Number(sum?.cashWithdrawn || 0) > 0 && row('Menos retiros', fmt(-Number(sum?.cashWithdrawn || 0)))}
          {row('Debía haber', fmt(turn.expectedCash || 0), 'is-total')}
          {row('Se contó', fmt(turn.countedCash || 0))}
          {row(gap === 0 ? 'Cuadró' : gap < 0 ? 'Faltan' : 'Sobran', fmt(Math.abs(gap)), gap < 0 ? 'is-total is-short' : 'is-total')}
        </ul>
      </section>
      <section>
        <h4>Descuentos</h4>
        {discounts.length ? (
          <table className="pos-cut-table">
            <thead><tr><th>Tipo</th><th>Cuentas</th><th>Consumo</th><th>%</th><th>Descontado</th></tr></thead>
            <tbody>
              {discounts.map((entry) => (
                <tr key={entry.kind}>
                  <th>{(entry.label || 'Descuentos').replace(' (100%)', '')}</th>
                  <td className="q-mono">{entry.count}</td>
                  <td className="q-mono">{fmt(entry.consumed)}</td>
                  <td className="q-mono">{entry.percent !== null && entry.percent !== undefined ? `${entry.percent}%` : ''}</td>
                  <td className="q-mono">{fmt(entry.amount)}</td>
                </tr>
              ))}
              <tr className="is-total"><th>Total</th><td /><td /><td /><td className="q-mono">{fmt(sum?.discounts || 0)}</td></tr>
            </tbody>
          </table>
        ) : (
          <ul>{row('Total descontado', fmt(sum?.discounts || 0))}</ul>
        )}
      </section>
      <div className="pos-cut-foot">
        <p>Abrió {turn.openedByName || 'sin nombre'}, cerró {turn.closedByName || 'sin nombre'}.{turn.notes ? ` Nota: ${turn.notes}` : ''}</p>
        {!editing && (
          <button type="button" className="pos-btn" onClick={() => { setCounted(String(Number(turn.countedCash || 0))); setNote(turn.notes || ''); setError(''); setEditing(true) }}>Corregir este corte</button>
        )}
        {editing && (
          <form
            className="pos-cut-fix"
            onSubmit={(event) => {
              event.preventDefault()
              if (counted.trim() === '' || !(Number(counted) >= 0)) return
              setBusy(true)
              setError('')
              posApi
                .fixTurn(token, locationId, turn.id, Number(counted), note.trim())
                .then((data) => { onFixed(data.turn); setEditing(false) })
                .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
                .finally(() => setBusy(false))
            }}
          >
            <label>
              <span>Efectivo que se contó $</span>
              <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" value={counted} onChange={(event) => setCounted(event.target.value)} autoFocus />
            </label>
            <label className="is-wide">
              <span>Nota</span>
              <input type="text" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Por qué se corrige" />
            </label>
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || counted.trim() === ''}>Guardar corrección</button>
            <button type="button" className="pos-btn" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
            <p className="pos-hint">Solo cambia lo contado y la nota; lo vendido no se mueve. Queda anotado en la Bitácora.</p>
            {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
          </form>
        )}
      </div>
    </div>
  )
}

const methodNames: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', OTRO: 'Otra forma' }
