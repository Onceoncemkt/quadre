import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { Station, Ticket } from '../../lib/posApi'
import { useAuth } from '../../state/auth'
import { usePosLocationId } from '../../lib/posLocation'
import type { ReadyTicket } from '../../lib/posApi'
import './pos.css'

const typeLabels = { MESA: '', MOSTRADOR: 'Mostrador', PARA_LLEVAR: 'Para llevar', ENTREGA: 'Entrega' }

function ticketTitle(ticket: Ticket) {
  if (ticket.order.table) return ticket.order.table.name
  const label = typeLabels[ticket.order.type] || 'Orden'
  return `${label} ${ticket.order.externalRef || ticket.order.folio}`
}

// El folio distingue dos comandas de la misma mesa (por ejemplo, la cuenta
// anterior ya cobrada y la nueva).
function ticketSubtitle(ticket: Ticket) {
  const paid = ticket.order.status === 'PAGADA' ? ', ya cobrada' : ''
  if (ticket.order.table) return `${ticket.order.table.area.name}, folio ${ticket.order.folio}${paid}`
  const who = ticket.order.customerName || (ticket.order.channel !== 'PISO' ? ticket.order.channel.replace('_', ' ') : '')
  return `${who ? `${who}, folio` : 'Folio'} ${ticket.order.folio}${paid}`
}

type TicketLine = { key: string; ids: string[]; name: string; quantity: number; detail: string }

// Junta los productos idénticos de una comanda: "2 × Hamburguesa" en vez de dos renglones.
function ticketLines(ticket: Ticket): TicketLine[] {
  const lines = new Map<string, TicketLine>()
  ticket.items.forEach((item) => {
    const detail = [item.course === 2 ? 'Fuerte' : item.course === 3 ? 'Postre' : '', ...item.modifiers.map((modifier) => modifier.name), item.notes]
      .filter(Boolean)
      .join(', ')
    const key = `${item.name}|${detail}`
    const line = lines.get(key)
    if (line) {
      line.ids.push(item.id)
      line.quantity += item.quantity
    } else {
      lines.set(key, { key, ids: [item.id], name: item.name, quantity: item.quantity, detail })
    }
  })
  return [...lines.values()]
}

function clock(totalSeconds: number) {
  const seconds = Math.max(0, totalSeconds)
  const minutes = Math.floor(seconds / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

// Con el enlace para meseros no hay cuenta: la sesión del PIN trae el pase y la sucursal.
type MonitorSession = { token: string; location: { id: string; name: string }; onBack: () => void }

export function MonitorPage({ session }: { session?: MonitorSession }) {
  const auth = useAuth()
  const token = session ? session.token : auth.token
  const memberships = auth.memberships
  const sessionLocation = session?.location

  const locations = useMemo(
    () =>
      sessionLocation ? [sessionLocation] :
      memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name })),
      ),
    [memberships, sessionLocation],
  )
  const [locationId, setLocationId] = usePosLocationId()
  const location = locations.find((item) => item.id === locationId) || locations[0]

  const [stations, setStations] = useState<Station[]>([])
  const [stationId, setStationId] = useState('')
  const station = stations.find((item) => item.id === stationId) || stations[0]
  const [tickets, setTickets] = useState<Ticket[]>([])
  // Diferencia entre el reloj del servidor y el de esta pantalla, para que el
  // cronómetro no dependa de que la tablet tenga bien la hora.
  const [offsetMs, setOffsetMs] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busyId, setBusyId] = useState('')
  // Entregas: lo que ya salió de cocina y barra y falta llevar a la mesa.
  // Si se llega desde el aviso "Listo para llevar" de Sala, abre directo en Entregas.
  const [showReady, setShowReady] = useState(() => {
    try {
      const wanted = sessionStorage.getItem('quadre_monitor_entregas') === '1'
      sessionStorage.removeItem('quadre_monitor_entregas')
      return wanted
    } catch {
      return false
    }
  })
  const [ready, setReady] = useState<ReadyTicket[]>([])
  const locationKey = location?.id || ''

  const loadReady = useCallback(async () => {
    if (!token || !locationKey) return
    const data = await posApi.ready(token, locationKey)
    setReady(data.tickets)
  }, [token, locationKey])

  useEffect(() => {
    if (!locationKey) return
    const refresh = () => {
      loadReady().catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 3000)
    return () => window.clearInterval(timer)
  }, [locationKey, loadReady])

  async function deliver(ticket: ReadyTicket, itemIds?: string[]) {
    if (!token) return
    setBusyId(ticket.orderId)
    try {
      await posApi.markDelivered(token, ticket.orderId, itemIds)
      await loadReady()
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo marcar como entregado')
    } finally {
      setBusyId('')
    }
  }

  useEffect(() => {
    if (!token || !location) return
    let cancelled = false
    posApi
      .stations(token, location.id)
      .then((data) => {
        if (!cancelled) setStations(data.stations)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron cargar las estaciones')
      })
    return () => {
      cancelled = true
    }
  }, [token, location])

  const currentStationId = station?.id || ''
  const loadTickets = useCallback(async () => {
    if (!token || !currentStationId) return
    const data = await posApi.tickets(token, currentStationId)
    setTickets(data.tickets)
    setOffsetMs(new Date(data.serverTime).getTime() - Date.now())
    setLoaded(true)
    setError('')
  }, [token, currentStationId])

  // Refresca los tickets cada 3 segundos.
  useEffect(() => {
    if (!currentStationId) return
    setLoaded(false)
    setTickets([])
    const refresh = () => {
      loadTickets().catch(() => setError('Sin conexión con el servidor. Reintentando…'))
    }
    refresh()
    const timer = window.setInterval(refresh, 3000)
    return () => window.clearInterval(timer)
  }, [currentStationId, loadTickets])

  // Mueve el cronómetro cada segundo.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  async function complete(itemIds: string[], key: string) {
    if (!token || !station) return
    setBusyId(key)
    try {
      const action = station.kind === 'DESPACHO' ? posApi.itemDelivered : posApi.itemReady
      for (const itemId of itemIds) await action(token, itemId)
      await loadTickets()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo actualizar')
    } finally {
      setBusyId('')
    }
  }

  if (!locations.length) {
    return (
      <div className="pos-shell is-dark">
        <p className="pos-empty">Tu usuario aún no tiene una sucursal asignada.</p>
      </div>
    )
  }

  const doneLabel = station?.kind === 'DESPACHO' ? 'Entregado' : 'Listo'
  const seconds = (ticket: Ticket) => (ticket.since ? Math.floor((now + offsetMs - new Date(ticket.since).getTime()) / 1000) : 0)
  const levelOf = (ticket: Ticket) => {
    const minutes = seconds(ticket) / 60
    if (station && minutes >= station.lateAfterMin) return 'late'
    if (station && minutes >= station.warnAfterMin) return 'warn'
    return 'ok'
  }
  const lateCount = tickets.filter((ticket) => levelOf(ticket) === 'late').length

  return (
    <div className="pos-shell is-dark">
      <header className="pos-top">
        <div className="pos-brand">
          {session ? <span className="pos-back">Quadre</span> : <Link to="/pos" className="pos-back">Quadre</Link>}
          <span className="pos-place">{location.name}</span>
        </div>
        <nav className="pos-nav" aria-label="Secciones del punto de venta">
          {session ? <button type="button" className="pos-nav-item" onClick={session.onBack}>Sala</button> : <Link to="/pos" className="pos-nav-item">Sala</Link>}
          <span className="pos-nav-item is-current" aria-current="page">Monitor</span>
        </nav>
        <div className="pos-top-actions">
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select value={location.id} onChange={(event) => { setLocationId(event.target.value); setStationId('') }}>
                {locations.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </header>

      <div className="pos-stations">
        <div className="pos-tabs">
          {stations.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`pos-tab${!showReady && item.id === station?.id ? ' is-active' : ''}`}
              onClick={() => { setStationId(item.id); setShowReady(false) }}
            >
              {item.name}
            </button>
          ))}
          {stations.length > 0 && (
            <button type="button" className={`pos-tab${showReady ? ' is-active' : ''}`} onClick={() => setShowReady(true)}>
              Entregas
              {ready.length > 0 && <span className="pos-count" aria-label={`${ready.length} mesas con algo listo`}>{ready.length}</span>}
            </button>
          )}
        </div>
        <span className="pos-hint">
          {showReady ? `${ready.length} por entregar` : `${tickets.length} en espera${lateCount ? `, ${lateCount} atrasada${lateCount > 1 ? 's' : ''}` : ''}`}
        </span>
      </div>

      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!stations.length && !error && <p className="pos-empty">Esta sucursal aún no tiene estaciones de producción.</p>}
      {!showReady && station && loaded && !tickets.length && <p className="pos-kds-empty">Sin comandas pendientes en {station.name}.</p>}

      {showReady && (
        <section className="pos-ready" aria-label="Entregas pendientes">
          <p className="pos-hint">Lo que cocina y barra ya terminaron. Marca "Entregado" al llevarlo a la mesa.</p>
          {!ready.length && <p className="pos-ready-empty">No hay nada esperando. Aquí aparece cada platillo en cuanto lo marcan listo.</p>}
          <div className="pos-ready-list">
            {[...ready].sort((a, b) => b.minutes - a.minutes).map((ticket) => (
              <article key={ticket.orderId} className={`pos-ready-card${ticket.minutes >= 5 ? ' is-late' : ''}`}>
                <header>
                  <h3>{ticket.place}</h3>
                  <span className="q-mono">{ticket.minutes < 1 ? 'recién salió' : `${ticket.minutes} min esperando`}</span>
                </header>
                <p className="pos-hint">{[ticket.area, ticket.waiter ? `Atiende ${ticket.waiter}` : ''].filter(Boolean).join(', ')}</p>
                <ul>
                  {ticket.items.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.quantity} {item.name}</strong>
                        {(item.details.length > 0 || item.notes) && <small>{[...item.details, item.notes].filter(Boolean).join(', ')}</small>}
                        {item.station && <small>Sale de {item.station}</small>}
                      </div>
                      {ticket.items.length > 1 && (
                        <button type="button" className="pos-link" disabled={Boolean(busyId)} onClick={() => deliver(ticket, [item.id])}>Solo este</button>
                      )}
                    </li>
                  ))}
                </ul>
                <button type="button" className="pos-btn pos-btn-primary pos-btn-block" disabled={Boolean(busyId)} onClick={() => deliver(ticket)}>
                  {ticket.items.length > 1 ? `Entregados (${ticket.items.length})` : 'Entregado'}
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="pos-kds" style={showReady ? { display: 'none' } : undefined}>
        {tickets.map((ticket) => {
          const level = levelOf(ticket)
          return (
            <article key={ticket.order.id} className={`pos-ticket is-${level}`}>
              <header className="pos-ticket-head">
                <div>
                  <div className="pos-ticket-title">{ticketTitle(ticket)}</div>
                  <div className="pos-ticket-sub">
                    {ticketSubtitle(ticket)}{level === 'late' ? ', atrasada' : level === 'warn' ? ', por vencer' : ''}
                  </div>
                </div>
                <div className="pos-ticket-clock q-mono">{clock(seconds(ticket))}</div>
              </header>
              <ul className="pos-ticket-items">
                {ticketLines(ticket).map((line) => (
                  <li key={line.key}>
                    <div className="pos-ticket-line">
                      <span>{line.quantity} × {line.name}</span>
                      <button
                        type="button"
                        className="pos-btn"
                        disabled={Boolean(busyId)}
                        aria-label={`${doneLabel}: ${line.quantity} ${line.name}`}
                        onClick={() => complete(line.ids, line.key)}
                      >
                        {doneLabel}
                      </button>
                    </div>
                    {line.detail && <div className="pos-item-mods">{line.detail}</div>}
                  </li>
                ))}
              </ul>
              {ticket.items.length > 1 && (
                <button
                  type="button"
                  className="pos-btn pos-btn-primary pos-btn-block"
                  disabled={Boolean(busyId)}
                  onClick={() => complete(ticket.items.map((item) => item.id), ticket.order.id)}
                >
                  Todo {doneLabel.toLowerCase()}
                </button>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}
