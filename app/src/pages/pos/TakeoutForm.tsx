import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { PosCustomer } from '../../lib/posApi'
import { scheduleIso, tomorrowIso } from '../../lib/schedule'

export type TakeoutRequest = { type: 'PARA_LLEVAR' | 'ENTREGA'; customerName: string; customerPhone?: string; customerAddress?: string; scheduledAt?: string }

// Pedido para llevar o a domicilio. Al escribir el teléfono o el nombre busca
// en el directorio, para no volver a pedirle sus datos a quien ya es cliente.
export function TakeoutForm({ token, locationId, busy, onOpen, scheduledOnly = false, defaultDate }: { token: string; locationId: string; busy: boolean; onOpen: (request: TakeoutRequest) => void; scheduledOnly?: boolean; defaultDate?: string }) {
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [delivery, setDelivery] = useState(false)
  // Pedido para otro día: se guarda con su fecha y no sale a cocina hasta entonces.
  const [later, setLater] = useState(scheduledOnly)
  const [date, setDate] = useState(defaultDate && defaultDate >= tomorrowIso() ? defaultDate : tomorrowIso())
  const [time, setTime] = useState('14:00')
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<PosCustomer[]>([])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      posApi
        .customers(token, locationId, q)
        .then((data) => {
          if (!cancelled) setMatches(data.customers)
        })
        .catch(() => undefined)
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, token, locationId])

  const shown = query.trim().length >= 3 ? matches : []
  const digits = phone.replace(/\D/g, '')
  const phoneOk = digits.length === 0 || digits.length >= 10
  const ready = name.trim().length > 0 && phoneOk && (!delivery || address.trim().length > 3) && (!later || (Boolean(date) && Boolean(time)))

  function pick(customer: PosCustomer) {
    setName(customer.name)
    setPhone(customer.phone || '')
    setAddress(customer.address || '')
    setQuery('')
    setMatches([])
  }

  return (
    <form
      className="pos-takeout-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        onOpen({
          type: delivery ? 'ENTREGA' : 'PARA_LLEVAR',
          customerName: name.trim(),
          ...(digits ? { customerPhone: digits } : {}),
          ...(address.trim() ? { customerAddress: address.trim() } : {}),
          ...(later ? { scheduledAt: scheduleIso(date, time) } : {}),
        })
        setLater(scheduledOnly)
        setPhone('')
        setName('')
        setAddress('')
        setDelivery(false)
        setQuery('')
        setMatches([])
      }}
    >
      <div className="pos-seg" role="group" aria-label="Tipo de pedido">
        <button type="button" className={delivery ? '' : 'is-on'} aria-pressed={!delivery} onClick={() => setDelivery(false)}>Para llevar</button>
        <button type="button" className={delivery ? 'is-on' : ''} aria-pressed={delivery} onClick={() => setDelivery(true)}>A domicilio</button>
      </div>
      <div className="pos-inline-form">
        <input aria-label="Teléfono del cliente" placeholder="Teléfono" inputMode="tel" maxLength={20} value={phone} onChange={(event) => { setPhone(event.target.value); setQuery(event.target.value) }} />
        <input aria-label="Nombre del cliente" placeholder="Nombre del cliente" maxLength={60} value={name} onChange={(event) => { setName(event.target.value); setQuery(event.target.value) }} />
      </div>
      {shown.length > 0 && (
        <ul className="pos-customer-matches" aria-label="Clientes que coinciden">
          {shown.map((customer) => (
            <li key={customer.id}>
              <button type="button" onClick={() => pick(customer)}>
                <strong>{customer.name}</strong>
                <span className="q-mono">{customer.phone || 'sin teléfono'}</span>
                <small>{customer.address || 'sin dirección guardada'}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {delivery && (
        <input aria-label="Dirección de entrega" placeholder="Dirección de entrega y referencias" maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} />
      )}
      {!phoneOk && <p className="pos-hint is-warn">El teléfono lleva 10 dígitos.</p>}
      {!scheduledOnly && (
        <label className="pos-check">
          <input type="checkbox" checked={later} onChange={(event) => setLater(event.target.checked)} />
          Es para otro día
        </label>
      )}
      {later && (
        <div className="pos-inline-form">
          <input type="date" aria-label="Día del pedido" min={tomorrowIso()} value={date} onChange={(event) => setDate(event.target.value)} />
          <input type="time" aria-label="Hora del pedido" value={time} onChange={(event) => setTime(event.target.value)} />
        </div>
      )}
      {later && <p className="pos-hint">Se guarda con su fecha: no ocupa mesa, no sale a cocina y no impide cerrar el turno hasta ese día.</p>}
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !ready}>{later ? 'Guardar pedido programado' : delivery ? 'Nuevo pedido a domicilio' : 'Nuevo pedido para llevar'}</button>
    </form>
  )
}
