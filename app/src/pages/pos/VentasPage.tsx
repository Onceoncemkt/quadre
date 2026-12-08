import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { ClosingDraft, OrderStatus, PayMethod, SalesDay } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { useAuth } from '../../state/auth'
import { ProductStats } from './ProductStats'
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
  // Con un mesero identificado por PIN, sus permisos mandan sobre los de la cuenta.
  const staff = getPosStaff()
  // Administrar (ventas, corte, configuración, mapa) es solo de la cuenta; quien entra con PIN no.
  const canManage = !staff && Boolean(location && managerRoles.includes(location.role))
  const [view, setView] = useState<'day' | 'products'>('day')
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
          <button type="button" className={`pos-tab${view === 'day' ? ' is-active' : ''}`} aria-pressed={view === 'day'} onClick={() => setView('day')}>Ventas del día</button>
          <button type="button" className={`pos-tab${view === 'products' ? ' is-active' : ''}`} aria-pressed={view === 'products'} onClick={() => { setView('products'); setDraft(null) }}>Por producto</button>
          <label className="pos-field" hidden={view !== 'day'}>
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
