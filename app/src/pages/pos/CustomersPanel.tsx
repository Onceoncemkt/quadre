import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { CustomerHistory, PosCustomer } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const day = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Mexico_City' })

// Directorio de clientes: se llena solo con los pedidos para llevar y a domicilio.
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export function CustomersPanel({ token, locationId }: { token: string; locationId: string }) {
  const [customers, setCustomers] = useState<PosCustomer[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<PosCustomer | null>(null)
  const [confirmId, setConfirmId] = useState('')
  const [historyOf, setHistoryOf] = useState('')
  const [history, setHistory] = useState<CustomerHistory | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      posApi
        .customers(token, locationId, query.trim().length >= 3 ? query.trim() : '', true)
        .then((data) => {
          if (cancelled) return
          setCustomers(data.customers)
          setTotal(data.total)
        })
        .catch((caught) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los clientes')
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [token, locationId, query, version])

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      setEditing(null)
      setConfirmId('')
      setVersion((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pos-cfg-card">
      <h3>Clientes{total !== null ? ` (${total})` : ''}</h3>
      <p className="pos-hint">Se guardan solos al tomar un pedido para llevar o a domicilio con teléfono. La próxima vez, al escribir su teléfono o nombre salen sus datos.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <input aria-label="Buscar cliente" placeholder="Buscar por nombre o teléfono" value={query} onChange={(event) => setQuery(event.target.value)} />
      {total === 0 && <p className="pos-hint">Todavía no hay clientes guardados.</p>}
      {customers.length === 0 && total !== null && total > 0 && <p className="pos-hint">Nadie coincide con esa búsqueda.</p>}
      <ul className="pos-customer-list">
        {customers.map((customer) => (
          <li key={customer.id}>
            {editing?.id === customer.id ? (
              <form
                className="pos-form-stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  act(() => posApi.updateCustomer(token, customer.id, { name: editing.name, phone: editing.phone || '', address: editing.address || '', notes: editing.notes || '' }))
                }}
              >
                <input aria-label="Nombre" placeholder="Nombre" maxLength={80} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                <input aria-label="Teléfono" placeholder="Teléfono, 10 dígitos" inputMode="tel" maxLength={20} value={editing.phone || ''} onChange={(event) => setEditing({ ...editing, phone: event.target.value })} />
                <input aria-label="Dirección" placeholder="Dirección" maxLength={300} value={editing.address || ''} onChange={(event) => setEditing({ ...editing, address: event.target.value })} />
                <input aria-label="Notas" placeholder="Notas (opcional)" maxLength={300} value={editing.notes || ''} onChange={(event) => setEditing({ ...editing, notes: event.target.value })} />
                <div className="pos-inline-form">
                  <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !editing.name.trim()}>Guardar cliente</button>
                  <button type="button" className="pos-btn" onClick={() => setEditing(null)}>No cambiar</button>
                </div>
              </form>
            ) : (
              <>
                <div>
                  <strong>{customer.name}</strong> <span className="q-mono">{customer.phone || 'sin teléfono'}</span>
                  <small>{[customer.birthDay && customer.birthMonth ? `cumple el ${customer.birthDay} de ${MONTHS[customer.birthMonth - 1]}` : '', customer.contactOk ? 'acepta promociones' : '', customer.address, customer.notes, customer.orders ? (customer.orders === 1 ? '1 pedido en Quadre' : `${customer.orders} pedidos en Quadre`) : ''].filter(Boolean).join(', ') || 'sin dirección guardada'}</small>
                </div>
                {confirmId === customer.id ? (
                  <div className="pos-inline-form">
                    <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => act(() => posApi.deleteCustomer(token, customer.id))}>Sí, borrar</button>
                    <button type="button" className="pos-btn" onClick={() => setConfirmId('')}>No</button>
                  </div>
                ) : (
                  <div className="pos-inline-form">
                    <button
                      type="button"
                      className="pos-link"
                      onClick={() => {
                        if (historyOf === customer.id) {
                          setHistoryOf('')
                          return
                        }
                        setHistoryOf(customer.id)
                        setHistory(null)
                        posApi.customerHistory(token, customer.id).then(setHistory).catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo leer el historial'))
                      }}
                    >
                      {historyOf === customer.id ? 'Ocultar historial' : 'Historial'}
                    </button>
                    <button type="button" className="pos-link" onClick={() => setEditing(customer)}>Editar</button>
                    <button type="button" className="pos-link" onClick={() => setConfirmId(customer.id)}>Borrar</button>
                  </div>
                )}
                {historyOf === customer.id && (
                  <div className="pos-customer-history">
                    {!history && <p className="pos-hint">Cargando…</p>}
                    {history && !history.orders.length && <p className="pos-hint">Todavía no tiene pedidos en Quadre.</p>}
                    {history && history.orders.length > 0 && (
                      <>
                        <p>
                          <strong>{history.stats.orders} {history.stats.orders === 1 ? 'pedido cobrado' : 'pedidos cobrados'}</strong>, {money.format(Number(history.stats.spent))} en total, ticket promedio {money.format(Number(history.stats.averageTicket))}.
                          {history.stats.lastAt ? ` Último: ${day.format(new Date(history.stats.lastAt))}.` : ''}
                          {history.stats.cancelled ? ` ${history.stats.cancelled} ${history.stats.cancelled === 1 ? 'cancelado' : 'cancelados'}.` : ''}
                        </p>
                        {history.favorites.length > 0 && <p className="pos-hint">Lo que más pide: {history.favorites.map((item) => `${item.name} (${item.quantity})`).join(', ')}</p>}
                        <ul>
                          {history.orders.map((order) => (
                            <li key={order.id} className={order.status === 'CANCELADA' ? 'is-cancelled' : ''}>
                              <span className="q-mono">{day.format(new Date(order.at))}</span>
                              <span>{order.type}{order.status === 'CANCELADA' ? ', cancelado' : order.status !== 'PAGADA' ? ', abierto' : ''}: {order.detail || 'sin productos'}</span>
                              <strong className="q-mono">{money.format(Number(order.total))}</strong>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {total !== null && customers.length >= 500 && <p className="pos-hint">Se muestran los primeros 500. Busca para encontrar a alguien más.</p>}
    </div>
  )
}
