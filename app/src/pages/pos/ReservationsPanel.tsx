import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { posApi } from '../../lib/posApi'
import type { Reservation, ReservationStatus } from '../../lib/posApi'
import { TakeoutForm } from './TakeoutForm'
import type { TakeoutRequest } from './TakeoutForm'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const dayOf = (value: string) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const hourOf = (value: string) => new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' }).format(new Date(value))
const shortDay = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
import { clockLabel } from '../../lib/clock'

const todayInMexico = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const dayLabel = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' })

const statusLabels: Record<ReservationStatus, string> = {
  PENDIENTE: 'Por confirmar',
  CONFIRMADA: 'Confirmada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
  LLEGO: 'Ya llegaron',
  NO_LLEGO: 'No llegaron',
}

// Mensaje listo para avisarle al cliente por WhatsApp.
function whatsapp(reservation: Reservation, place: string, accepted: boolean) {
  if (!reservation.phone) return ''
  const when = `${dayLabel.format(new Date(reservation.at))} a las ${clockLabel(reservation.time)}`
  const text = accepted
    ? `Hola ${reservation.name}, tu reservación en ${place} quedó confirmada: ${when}, ${reservation.guests} ${reservation.guests === 1 ? 'persona' : 'personas'}. Te esperamos.`
    : `Hola ${reservation.name}, gracias por escribirnos. Para ${when} ya no tenemos lugar en ${place}. ¿Te acomoda otro horario?`
  return `https://wa.me/52${reservation.phone}?text=${encodeURIComponent(text)}`
}

type Props = {
  token: string
  locationId: string
  place: string
  canManage: boolean
  tables: Array<{ id: string; label: string }>
  onChanged: () => void
  // Pedidos para llevar o a domicilio programados para otro día.
  scheduled?: Array<{ id: string; name: string; total: string; at: string; locked: boolean }>
  busyOrder?: boolean
  onNewOrder?: (request: TakeoutRequest) => void
  onOpenOrder?: (id: string) => void
}

// Reservaciones: las que llegan del sitio por confirmar y las del día.
export function ReservationsPanel({ token, locationId, place, canManage, tables, onChanged, scheduled = [], busyOrder = false, onNewOrder, onOpenOrder }: Props) {
  // Qué se anota: una reservación de mesa o un pedido para otro día.
  const [ordering, setOrdering] = useState(false)
  const [date, setDate] = useState(todayInMexico)
  const [day, setDay] = useState<Reservation[] | null>(null)
  const [pending, setPending] = useState<Reservation[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', time: '20:00', guests: '2', tableId: '', notes: '' })
  // Mesa elegida para cada reservación por confirmar.
  const [tableFor, setTableFor] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const data = await posApi.reservations(token, locationId, date)
    setDay(data.day)
    setPending(data.pending)
  }, [token, locationId, date])

  useEffect(() => {
    let cancelled = false
    const refresh = () =>
      load().catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer las reservaciones')
      })
    refresh()
    const timer = window.setInterval(refresh, 20000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [load])

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await load()
      onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  function add(event: FormEvent) {
    event.preventDefault()
    act(async () => {
      await posApi.createReservation(token, locationId, {
        name: form.name.trim(),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        date,
        time: form.time,
        guests: Math.max(1, Math.round(Number(form.guests) || 1)),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        tableId: form.tableId || null,
      })
      setForm({ name: '', phone: '', time: form.time, guests: '2', tableId: '', notes: '' })
      setAdding(false)
    })
  }

  const tableSelect = (value: string, onChange: (next: string) => void, label: string) => (
    <select aria-label={label} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)}>
      <option value="">Sin mesa asignada</option>
      {tables.map((table) => (
        <option key={table.id} value={table.id}>{table.label}</option>
      ))}
    </select>
  )

  const active = (day || []).filter((row) => row.status === 'CONFIRMADA' || row.status === 'PENDIENTE')
  const seats = active.reduce((sum, row) => sum + row.guests, 0)

  return (
    <section className="pos-book" aria-label="Reservaciones">
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}

      {pending.length > 0 && (
        <div className="pos-book-pending">
          <h3>Por confirmar ({pending.length})</h3>
          <p className="pos-hint">Llegaron de tu página. Confirma o rechaza y avísale al cliente por WhatsApp.</p>
          {pending.map((row) => (
            <article key={row.id} className="pos-book-card is-pending">
              <header>
                <h4>{row.name}</h4>
                <strong className="q-mono">{row.guests} {row.guests === 1 ? 'persona' : 'personas'}</strong>
              </header>
              <p>{dayLabel.format(new Date(row.at))}, {clockLabel(row.time)}{row.phone ? `, tel. ${row.phone}` : ''}</p>
              {row.notes && <p className="pos-hint">{row.notes}</p>}
              {canManage ? (
                <div className="pos-actions">
                  {tableSelect(tableFor[row.id] || '', (next) => setTableFor({ ...tableFor, [row.id]: next }), `Mesa para ${row.name}`)}
                  <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => act(() => posApi.updateReservation(token, row.id, { status: 'CONFIRMADA', tableId: tableFor[row.id] || null }))}>Confirmar</button>
                  <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => act(() => posApi.updateReservation(token, row.id, { status: 'RECHAZADA' }))}>Rechazar</button>
                  {row.phone && <a className="pos-link" href={whatsapp(row, place, false)} target="_blank" rel="noreferrer">Escribirle por WhatsApp</a>}
                </div>
              ) : (
                <p className="pos-hint">La confirma un gerente.</p>
              )}
            </article>
          ))}
        </div>
      )}

      <div className="pos-book-head">
        <label className="pos-field">
          Día
          <input type="date" value={date} onChange={(event) => { if (event.target.value) setDate(event.target.value) }} />
        </label>
        <p className="pos-hint">{active.length ? `${active.length} ${active.length === 1 ? 'reservación' : 'reservaciones'}, ${seats} personas` : 'Sin reservaciones este día'}</p>
        {canManage && !adding && !ordering && <button type="button" className="pos-btn pos-btn-primary" onClick={() => setAdding(true)}>Anotar reservación</button>}
        {onNewOrder && !adding && !ordering && <button type="button" className="pos-btn" onClick={() => setOrdering(true)}>Anotar pedido para llevar</button>}
      </div>

      {onNewOrder && ordering && (
        <div className="pos-book-order">
          <h4>Pedido para otro día</h4>
          <p className="pos-hint">Para llevar o a domicilio. Al guardarlo se abre para capturar los productos y, si quieren, registrar el anticipo.</p>
          <TakeoutForm token={token} locationId={locationId} busy={busyOrder} scheduledOnly defaultDate={date} onOpen={(request) => { setOrdering(false); onNewOrder(request) }} />
          <button type="button" className="pos-link" onClick={() => setOrdering(false)}>Cancelar</button>
        </div>
      )}

      {canManage && adding && (
        <form className="pos-book-form" onSubmit={add}>
          <label className="pos-field">A nombre de<input value={form.name} maxLength={60} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label className="pos-field">Teléfono<input value={form.phone} inputMode="tel" maxLength={20} placeholder="Opcional" onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
          <label className="pos-field">Hora<input type="time" value={form.time} onChange={(event) => setForm({ ...form, time: event.target.value })} /></label>
          <label className="pos-field">Personas<input type="number" min={1} max={60} inputMode="numeric" value={form.guests} onChange={(event) => setForm({ ...form, guests: event.target.value })} /></label>
          <label className="pos-field">Mesa{tableSelect(form.tableId, (next) => setForm({ ...form, tableId: next }), 'Mesa de la reservación')}</label>
          <label className="pos-field pos-book-notes">Comentario<input value={form.notes} maxLength={300} placeholder="Cumpleaños, silla para bebé…" onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
          <div className="pos-actions">
            <button type="button" className="pos-btn" onClick={() => setAdding(false)}>Regresar</button>
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || form.name.trim().length < 2 || !form.time}>Guardar para el {dayLabel.format(new Date(`${date}T12:00:00-06:00`))}</button>
          </div>
        </form>
      )}

      {scheduled.filter((row) => dayOf(row.at) === date).length > 0 && (
        <>
          <h4>Pedidos para llevar de este día</h4>
          <ul className="pos-book-list">
            {scheduled.filter((row) => dayOf(row.at) === date).map((row) => (
              <li key={row.id} className="pos-book-card">
                <span className="q-mono pos-book-time">{hourOf(row.at)}</span>
                <div>
                  <h4>{row.name} <small>{money.format(Number(row.total))}</small></h4>
                  <p className="pos-hint">Pedido programado. No sale a cocina hasta ese día.</p>
                </div>
                {onOpenOrder && <div className="pos-actions"><button type="button" className="pos-btn" disabled={row.locked} onClick={() => onOpenOrder(row.id)}>Abrir pedido</button></div>}
              </li>
            ))}
          </ul>
        </>
      )}
      {scheduled.filter((row) => dayOf(row.at) !== date).length > 0 && (
        <p className="pos-hint">
          Pedidos programados en otros días:{' '}
          {scheduled.filter((row) => dayOf(row.at) !== date).map((row) => (
            <button key={row.id} type="button" className="pos-link" onClick={() => setDate(dayOf(row.at))}>{row.name}, {shortDay.format(new Date(row.at))}</button>
          )).reduce<ReactNode[]>((list, node, index) => (index ? [...list, '; ', node] : [node]), [])}
        </p>
      )}

      <ul className="pos-book-list">
        {(day || []).filter((row) => row.status !== 'PENDIENTE').map((row) => (
          <li key={row.id} className={`pos-book-card is-${row.status.toLowerCase().replace('_', '-')}`}>
            <span className="q-mono pos-book-time">{clockLabel(row.time)}</span>
            <div>
              <h4>{row.name} <small>{row.guests} {row.guests === 1 ? 'persona' : 'personas'}</small></h4>
              <p className="pos-hint">
                {[row.table || 'Sin mesa', row.phone ? `Tel. ${row.phone}` : '', row.notes, row.source === 'WEB' ? 'Reservó en la página' : row.createdBy ? `Anotó ${row.createdBy}` : ''].filter(Boolean).join('. ')}
              </p>
              {row.status !== 'CONFIRMADA' && <span className="pos-chip">{statusLabels[row.status]}</span>}
            </div>
            {canManage && row.status === 'CONFIRMADA' && (
              <div className="pos-actions">
                {tableSelect(row.tableId || '', (next) => act(() => posApi.updateReservation(token, row.id, { tableId: next || null })), `Mesa de ${row.name}`)}
                <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => act(() => posApi.updateReservation(token, row.id, { status: 'LLEGO' }))}>Ya llegaron</button>
                <button type="button" className="pos-btn" disabled={busy} onClick={() => act(() => posApi.updateReservation(token, row.id, { status: 'NO_LLEGO' }))}>No llegaron</button>
                <button type="button" className="pos-link" disabled={busy} onClick={() => act(() => posApi.updateReservation(token, row.id, { status: 'CANCELADA' }))}>Cancelar</button>
                {row.phone && <a className="pos-link" href={whatsapp(row, place, true)} target="_blank" rel="noreferrer">Confirmarle por WhatsApp</a>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
