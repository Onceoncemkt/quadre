import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { ClosingDraft, DayAlert, DayReport, LogEntry, TipLog, Order, OrderStatus, PayMethod, SalesDay } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { useAuth } from '../../state/auth'
import { ProductStats } from './ProductStats'
import { LiveCash } from './LiveCash'
import { PosNav } from './PosNav'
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
  // Con un mesero identificado por PIN, sus permisos mandan sobre los de la cuenta.
  const staff = getPosStaff()
  // Administrar (ventas, corte, configuración, mapa) es solo de la cuenta; quien entra con PIN no.
  const canManage = !staff && Boolean(location && managerRoles.includes(location.role))
  const [view, setView] = useState<'day' | 'report' | 'tips' | 'alerts' | 'log' | 'products'>('day')
  const [date, setDate] = useState(todayInMexico)
  const [day, setDay] = useState<SalesDay | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  // Corte de caja
  const [draft, setDraft] = useState<ClosingDraft | null>(null)
  const [shiftType, setShiftType] = useState<'UNICO' | 'MATUTINO' | 'VESPERTINO' | 'NOCTURNO'>('UNICO')
  const [openingCash, setOpeningCash] = useState('1500')
  const [cashWithdrawn, setCashWithdrawn] = useState('0')
  const [countedCash, setCountedCash] = useState('')
  const [closingNotes, setClosingNotes] = useState('')
  const [busy, setBusy] = useState(false)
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
  }, [token, currentLocationId, canManage, date, reload])

  async function startClosing() {
    if (!token || !currentLocationId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await posApi.closingDraft(token, currentLocationId, date)
      if (!data.lines.length) {
        setNotice(
          data.alreadyClosed > 0
            ? 'Las ventas de este día ya están en un corte. Puedes verlo en Quadre, en Cierres de turno.'
            : 'Aún no hay cuentas cobradas este día, así que no hay nada que cortar.',
        )
        return
      }
      setDraft(data)
      setCountedCash('')
      // El turno cerrado de ese día ya trae el fondo y lo que se contó.
      const closed = (day?.turns || []).filter((turn) => turn.closedAt).pop()
      if (closed) {
        setOpeningCash(String(Number(closed.openingCash || 0)))
        setCountedCash(String(Number(closed.countedCash || 0)))
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo preparar el corte')
    } finally {
      setBusy(false)
    }
  }

  const cashSales = draft ? draft.lines.filter((line) => line.method === 'EFECTIVO').reduce((sum, line) => sum + line.gross, 0) : 0
  const cashExpenses = draft ? draft.cashExpenses || 0 : 0
  const expectedCash = Number(openingCash || 0) + cashSales - Number(cashWithdrawn || 0) - cashExpenses
  const difference = countedCash === '' ? null : Math.round((Number(countedCash) - expectedCash) * 100) / 100

  async function saveClosing() {
    if (!token || !currentLocationId || !draft || countedCash === '') return
    setBusy(true)
    setError('')
    try {
      const result = await posApi.createClosing(token, currentLocationId, {
        date,
        type: shiftType,
        openingCash: Number(openingCash || 0),
        cashWithdrawn: Number(cashWithdrawn || 0),
        includeCashExpenses: true,
        countedCash: Number(countedCash),
        ticketCount: draft.ticketCount,
        ...(closingNotes.trim() ? { notes: closingNotes.trim() } : {}),
        lines: draft.lines,
      })
      const gap = Number(result.closing.difference)
      setNotice(
        gap === 0
          ? 'Corte guardado. La caja cuadró.'
          : gap > 0
            ? `Corte guardado con un sobrante de ${fmt(gap)}.`
            : `Corte guardado con un faltante de ${fmt(-gap)}.`,
      )
      setDraft(null)
      setClosingNotes('')
      setReload((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar el corte')
    } finally {
      setBusy(false)
    }
  }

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
          <Link to="/app" className="pos-back">Quadre</Link>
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
          <button type="button" className={`pos-tab${view === 'day' ? ' is-active' : ''}`} aria-pressed={view === 'day'} onClick={() => setView('day')}>Ventas del día</button>
          <button type="button" className={`pos-tab${view === 'alerts' ? ' is-active' : ''}`} aria-pressed={view === 'alerts'} onClick={() => { setView('alerts'); setDraft(null) }}>
            Alertas{alerts.length > 0 && <span className="pos-alert-count">{alerts.length}</span>}
          </button>
          <button type="button" className={`pos-tab${view === 'report' ? ' is-active' : ''}`} aria-pressed={view === 'report'} onClick={() => { setView('report'); setDraft(null) }}>Reporte</button>
          <button type="button" className={`pos-tab${view === 'tips' ? ' is-active' : ''}`} aria-pressed={view === 'tips'} onClick={() => { setView('tips'); setDraft(null) }}>Propinas</button>
          <button type="button" className={`pos-tab${view === 'log' ? ' is-active' : ''}`} aria-pressed={view === 'log'} onClick={() => { setView('log'); setDraft(null) }}>Bitácora</button>
          <button type="button" className={`pos-tab${view === 'products' ? ' is-active' : ''}`} aria-pressed={view === 'products'} onClick={() => { setView('products'); setDraft(null) }}>Por producto</button>
          <label className="pos-field" hidden={view === 'products'}>
            Día
            <input
              type="date"
              value={date}
              max={todayInMexico()}
              onChange={(event) => { setDate(event.target.value || todayInMexico()); setDraft(null); setNotice('') }}
            />
          </label>
          {!draft && view === 'day' && (
            <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !day} onClick={startClosing}>
              Hacer corte de caja
            </button>
          )}
        </div>
      </header>

      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {notice && <p className="pos-alert" role="status">{notice}</p>}
      {view === 'day' && !day && !error && <p className="pos-hint">Cargando las ventas…</p>}
      {view === 'products' && token && <ProductStats token={token} locationId={location.id} />}

      {view === 'report' && token && <DayReportView token={token} locationId={currentLocationId} date={date} />}

      {view === 'tips' && token && <TipsView token={token} locationId={currentLocationId} date={date} />}

      {view === 'log' && token && <DayLog token={token} locationId={currentLocationId} date={date} />}

      {view === 'alerts' && day && (
        <section aria-label="Alertas del día">
          <h3>Alertas del día</h3>
          {!alerts.length && <p className="pos-hint">Nada que revisar este día: sin cancelaciones, descuentos ni pedidos rechazados.</p>}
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

      {view === 'day' && draft && (
        <section className="pos-closing" aria-label="Corte de caja">
          <div className="pos-panel-head">
            <h2>Corte de caja</h2>
            <span className="pos-hint">
              {draft.ticketCount} {draft.ticketCount === 1 ? 'cuenta cobrada' : 'cuentas cobradas'} sin corte
            </span>
          </div>
          {draft.stillOpen > 0 && (
            <p className="pos-alert pos-alert-error">
              {draft.stillOpen === 1
                ? 'Queda 1 cuenta abierta que no entra en este corte. Cóbrala o cancélala antes si debe contar hoy.'
                : `Quedan ${draft.stillOpen} cuentas abiertas que no entran en este corte. Cóbralas o cancélalas antes si deben contar hoy.`}
            </p>
          )}
          <div className="pos-closing-body">
            <div className="pos-table-scroll">
              <table className="pos-data">
                <thead>
                  <tr><th>Ventas que entran al corte</th><th className="is-num">Importe</th></tr>
                </thead>
                <tbody>
                  {draft.lines.map((line) => (
                    <tr key={`${line.channel}-${line.method}`}>
                      <td>{methodLabels[line.method]}{line.channel !== 'PISO' ? `, ${line.channel.replace('_', ' ').toLowerCase()}` : ''}</td>
                      <td className="is-num q-mono">{fmt(line.gross)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td><strong>Total vendido</strong></td>
                    <td className="is-num q-mono"><strong>{fmt(draft.lines.reduce((sum, line) => sum + line.gross, 0))}</strong></td>
                  </tr>
                </tbody>
              </table>
              {Number(draft.tips) > 0 && (
                <p className="pos-hint">Propinas del día: {fmt(draft.tips)}. No son venta; si hay propinas en efectivo en la caja, sepáralas antes de contar.</p>
              )}
            </div>
            <div className="pos-closing-form">
              <label className="pos-field">
                Turno
                <select value={shiftType} onChange={(event) => setShiftType(event.target.value as typeof shiftType)}>
                  <option value="UNICO">Único</option>
                  <option value="MATUTINO">Matutino</option>
                  <option value="VESPERTINO">Vespertino</option>
                  <option value="NOCTURNO">Nocturno</option>
                </select>
              </label>
              <label className="pos-field">
                Fondo con el que abrió la caja
                <input type="number" min={0} step="0.01" inputMode="decimal" value={openingCash} onChange={(event) => setOpeningCash(event.target.value)} />
              </label>
              <label className="pos-field">
                Retiros de efectivo en el turno
                <input type="number" min={0} step="0.01" inputMode="decimal" value={cashWithdrawn} onChange={(event) => setCashWithdrawn(event.target.value)} />
              </label>
              <div className="pos-closing-line">
                <span>Gastos pagados de la caja</span>
                <strong className="q-mono">{cashExpenses > 0 ? `−${fmt(cashExpenses)}` : fmt(0)}</strong>
              </div>
              <p className="pos-hint">Se registran en Sala, botón «Gasto de caja». No los repitas en retiros.</p>
              <div className="pos-closing-line">
                <span>Efectivo que debe haber</span>
                <strong className="q-mono">{fmt(expectedCash)}</strong>
              </div>
              <label className="pos-field">
                Efectivo que contaste
                <input type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={countedCash} onChange={(event) => setCountedCash(event.target.value)} />
              </label>
              {difference !== null && (
                <div className={`pos-closing-line${difference < 0 ? ' is-short' : ''}`}>
                  <span>{difference === 0 ? 'La caja cuadra' : difference > 0 ? 'Sobrante' : 'Faltante'}</span>
                  <strong className="q-mono">{fmt(Math.abs(difference))}</strong>
                </div>
              )}
              <input aria-label="Notas del corte" placeholder="Notas del corte (opcional)" value={closingNotes} onChange={(event) => setClosingNotes(event.target.value)} />
              <div className="pos-actions">
                <button type="button" className="pos-btn" disabled={busy} onClick={() => setDraft(null)}>Regresar</button>
                <button type="button" className="pos-btn pos-btn-primary" disabled={busy || countedCash === ''} onClick={saveClosing}>
                  Guardar corte
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {view === 'day' && day && summary && (
        <>
          {token && date === todayInMexico() && <LiveCash token={token} locationId={currentLocationId} refreshKey={reload} />}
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
        {order.status !== 'CANCELADA' && !payments.length && <p className="pos-hint">Todavía no se cobra.</p>}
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
  if (!report) return <p className="pos-hint">Armando el reporte…</p>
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
      <p className="pos-hint">"Tarda en llevar" es el tiempo entre que cocina marca listo y el mesero marca "Ya lo llevé" en Entregas. Las cuentas de empleados y comunes no entran aquí.</p>

      <h3>Reparto de propinas</h3>
      <p className="pos-hint">
        Cada mesero se queda sus propinas y este día entrega el {tipShare.percent}% a barra y cocina. En total les toca {fmt(tipShare.pool)}. El porcentaje de cada día se cambia en Configuración, en Equipo.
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
  if (!report) return <p className="pos-hint">Leyendo las propinas…</p>
  const delivered = report.byWaiter.reduce((sum, row) => sum + Number(row.tipDelivered), 0)
  const missing = Number(report.tipShare.pool) - delivered
  return (
    <section className="pos-report" aria-label="Propinas">
      <h3>Propinas del día</h3>
      <p className="pos-hint">
        Cada mesero se queda sus propinas y este día entrega el {report.tipShare.percent}% a barra y cocina. Anota en "Entregó" lo que cada quien dejó; se guarda al salir de la casilla.
      </p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!report.byWaiter.length && <p className="pos-hint">Nadie tuvo cuentas este día.</p>}
      {report.byWaiter.length > 0 && (
        <div className="pos-report-scroll">
          <table className="pos-report-table">
            <thead>
              <tr>
                <th>Mesero</th>
                <th>Propinas</th>
                <th>No fue en efectivo</th>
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
            </tbody>
            <tfoot>
              <tr>
                <th>Total para barra y cocina</th>
                <td className="q-mono">{fmt(report.summary.tips)}</td>
                <td />
                <td className="q-mono">{fmt(report.tipShare.pool)}</td>
                <td className="q-mono">{fmt(delivered)}</td>
                <td className={`q-mono${Math.round(missing * 100) > 0 ? ' is-short' : ''}`}>{Math.round(missing * 100) > 0 ? `Faltan ${fmt(missing)}` : 'Completo'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="pos-hint">Las propinas que no fueron en efectivo (tarjeta o transferencia) las tiene la caja: hay que dárselas al mesero.</p>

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
                    <td className="q-mono">{fmt(row.delivered)}</td>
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
