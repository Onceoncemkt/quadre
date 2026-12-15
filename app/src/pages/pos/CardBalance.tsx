import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { CardBalance, EnvelopeList } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const dayName = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const monthName = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' })
const atNoon = (day: string) => new Date(`${day}T12:00:00-06:00`)
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

// Saldo de tarjeta: lo vendido con tarjeta en el mes menos lo que se pagó con
// tarjeta. Empieza de cero cada mes.
export function CardBalanceView({ token, locationId }: { token: string; locationId: string }) {
  const [month, setMonth] = useState(today().slice(0, 7))
  const [data, setData] = useState<CardBalance | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [concept, setConcept] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [notes, setNotes] = useState('')
  const [showDays, setShowDays] = useState(false)
  const [feeOpen, setFeeOpen] = useState(false)
  const [inConcept, setInConcept] = useState('')
  const [inAmount, setInAmount] = useState('')
  const [inDate, setInDate] = useState(today())
  const [inFrom, setInFrom] = useState('FUERA')
  const [envelopes, setEnvelopes] = useState<EnvelopeList | null>(null)
  const [feeText, setFeeText] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .cardBalance(token, locationId, month)
      .then((next) => {
        if (cancelled) return
        setData(next)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el saldo de tarjeta')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, month])

  useEffect(() => {
    let cancelled = false
    posApi.envelopes(token, locationId).then((next) => { if (!cancelled) setEnvelopes(next) }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, data])

  function run(action: () => Promise<CardBalance>, done?: () => void) {
    setBusy(true)
    setError('')
    action()
      .then((next) => {
        setData(next)
        setMonth(next.month)
        done?.()
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  const ready = concept.trim().length >= 2 && Number(amount) > 0 && date !== ''
  const balance = Number(data?.balance || 0)
  return (
    <section className="pos-report" aria-label="Saldo de tarjeta">
      <div className="pos-card-head">
        <h3>Saldo de tarjeta</h3>
        <label>
          <span className="pos-sr">Mes</span>
          <input type="month" value={month} max={today().slice(0, 7)} onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} />
        </label>
      </div>
      <p className="pos-hint">Lo que se ha cobrado con tarjeta en el mes menos lo que se ha pagado con tarjeta. Empieza de cero cada mes.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!data && !error && <p className="pos-hint">Leyendo…</p>}
      {data && (
        <>
          <dl className="pos-card-nums">
            <div><dt>Vendido con tarjeta</dt><dd className="q-mono">{fmt(data.sales)}</dd><small>{data.payments === 1 ? '1 cobro' : `${data.payments} cobros`} en {monthName.format(atNoon(`${data.month}-01`))}</small></div>
            <div><dt>Comisión del banco</dt><dd className="q-mono">{fmt(-Number(data.fee))}</dd><small>{data.feePct > 0 ? `${data.feePct}% de cada cobro, IVA incluido` : 'sin configurar'}</small></div>
            <div><dt>Depósitos a la cuenta</dt><dd className="q-mono">{fmt(data.deposited)}</dd><small>{data.deposits.length === 1 ? '1 depósito' : `${data.deposits.length} depósitos`}</small></div>
            {Number(data.partners || 0) !== 0 && <div><dt>Movimientos con socios</dt><dd className="q-mono">{fmt(Number(data.partners))}</dd><small>entregado y recibido por la cuenta; se anota en Socios</small></div>}
            <div><dt>Pagado con tarjeta</dt><dd className="q-mono">{fmt(-Number(data.spent))}</dd><small>{data.expenses.length === 1 ? '1 gasto' : `${data.expenses.length} gastos`}</small></div>
            <div className="is-main"><dt>{balance < 0 ? 'Se ha pagado de más' : 'Disponible en tarjeta'}</dt><dd className={`q-mono${balance < 0 ? ' is-short' : ''}`}>{fmt(Math.abs(balance))}</dd><small>ventas y depósitos, menos comisión y gastos</small></div>
          </dl>
          <p className="pos-hint">
            Aparte entraron {fmt(data.tips)} de propinas con tarjeta, que son de los meseros{data.feePct > 0 ? '; su comisión ya está restada' : ''}.{' '}
            <button type="button" className="pos-link" aria-expanded={feeOpen} onClick={() => { setFeeText(data.feePct > 0 ? String(data.feePct) : '2.842'); setFeeOpen(!feeOpen) }}>{data.feePct > 0 ? 'Cambiar la comisión' : 'Poner la comisión del banco'}</button>
            {data.days.length > 0 && <> <button type="button" className="pos-link" aria-expanded={showDays} onClick={() => setShowDays(!showDays)}>{showDays ? 'Ocultar día por día' : 'Ver día por día'}</button></>}
          </p>
          {feeOpen && (
            <form
              className="pos-loan-pay"
              onSubmit={(event) => {
                event.preventDefault()
                if (feeText.trim() === '' || !(Number(feeText) >= 0)) return
                run(() => posApi.setCardFee(token, locationId, Number(feeText), month), () => setFeeOpen(false))
              }}
            >
              <label>
                <span>Comisión por cobro, con IVA %</span>
                <input className="q-mono" type="number" min={0} max={20} step="0.001" inputMode="decimal" value={feeText} onChange={(event) => setFeeText(event.target.value)} />
              </label>
              <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || feeText.trim() === ''}>Guardar comisión</button>
              <p className="pos-hint">Porcentaje que retiene el banco por cada cobro con tarjeta, IVA incluido. Se aplica al mes en pantalla y a los siguientes.</p>
            </form>
          )}
          {showDays && (
            <div className="pos-report-scroll">
              <table className="pos-report-table">
                <thead><tr><th>Día</th><th>Vendido con tarjeta</th><th>Pagado con tarjeta</th></tr></thead>
                <tbody>
                  {data.days.map((row) => (
                    <tr key={row.day}><th>{dayName.format(atNoon(row.day))}</th><td className="q-mono">{fmt(row.sales)}</td><td className="q-mono">{Number(row.spent) > 0 ? fmt(-Number(row.spent)) : ''}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4>Depósitos a la cuenta</h4>
          <p className="pos-hint">Depósitos a la cuenta para cubrir un pago. No son venta: solo aumentan el saldo disponible. Indica el origen para descontarlo de ahí.</p>
          <form
            className="pos-loan-pay"
            onSubmit={(event) => {
              event.preventDefault()
              if (inConcept.trim().length < 2 || !(Number(inAmount) > 0) || !inDate) return
              run(() => posApi.addCardDeposit(token, locationId, { concept: inConcept.trim(), amount: Number(inAmount), date: inDate, ...(inFrom.startsWith('SOBRE:') ? { from: 'SOBRE' as const, envelopeId: inFrom.slice(6) } : { from: inFrom as 'FUERA' | 'CAJA' }) }), () => { setInConcept(''); setInAmount('') })
            }}
          >
            <label className="is-wide">
              <span>Para qué es el depósito</span>
              <input type="text" maxLength={200} placeholder="Depósito para la renta" value={inConcept} onChange={(event) => setInConcept(event.target.value)} />
            </label>
            <label>
              <span>Cuánto $</span>
              <input className="q-mono" type="number" min={0} step="0.01" inputMode="decimal" value={inAmount} onChange={(event) => setInAmount(event.target.value)} />
            </label>
            <label>
              <span>Día</span>
              <input type="date" value={inDate} max={today()} onChange={(event) => setInDate(event.target.value)} />
            </label>
            <label>
              <span>De dónde sale el dinero</span>
              <select value={inFrom} onChange={(event) => setInFrom(event.target.value)}>
                <option value="FUERA">De fuera: alguien me lo depositó</option>
                <option value="CAJA">De la caja de hoy (venta del día)</option>
                {(envelopes?.envelopes || []).map((envelope) => <option key={envelope.id} value={`SOBRE:${envelope.id}`}>Sobre {envelope.name}{envelope.saved !== null ? `, tiene ${fmt(envelope.saved)}` : ''}</option>)}
              </select>
            </label>
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || inConcept.trim().length < 2 || !(Number(inAmount) > 0)}>Anotar depósito</button>
            <p className="pos-hint">{inFrom === 'CAJA' ? 'Sale de la caja como retiro del turno de hoy.' : inFrom.startsWith('SOBRE:') ? 'Se retira de ese sobre.' : 'No mueve la caja ni los sobres.'}</p>
          </form>
          {data.deposits.length > 0 && (
            <div className="pos-report-scroll">
              <table className="pos-report-table">
                <thead><tr><th>Día</th><th>Depósito</th><th>Monto</th><th /></tr></thead>
                <tbody>
                  {data.deposits.map((deposit) => (
                    <tr key={deposit.id}>
                      <th>{dayName.format(atNoon(deposit.day))}</th>
                      <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{deposit.concept}<small> {deposit.from === 'CAJA' ? 'salió de la caja' : deposit.from === 'SOBRE' ? `salió del sobre ${deposit.envelope || ''}` : 'vino de fuera'}, anotó {deposit.by}</small></td>
                      <td className="q-mono">{fmt(deposit.amount)}</td>
                      <td><button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.removeCardDeposit(token, locationId, deposit.id))}>Quitar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4>Gastos pagados con tarjeta</h4>
          <form
            className="pos-loan-pay"
            onSubmit={(event) => {
              event.preventDefault()
              if (!ready) return
              run(() => posApi.addCardExpense(token, locationId, { concept: concept.trim(), amount: Number(amount), date, ...(notes.trim() ? { notes: notes.trim() } : {}) }), () => { setConcept(''); setAmount(''); setNotes('') })
            }}
          >
            <label className="is-wide">
              <span>Qué se pagó</span>
              <input type="text" maxLength={120} placeholder="Pedido de Sam's" value={concept} onChange={(event) => setConcept(event.target.value)} />
            </label>
            <label>
              <span>Cuánto $</span>
              <input className="q-mono" type="number" min={0} step="0.01" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
            </label>
            <label>
              <span>Día</span>
              <input type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value)} />
            </label>
            <label className="is-wide">
              <span>Nota (opcional)</span>
              <input type="text" maxLength={300} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </label>
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !ready}>Anotar gasto con tarjeta</button>
          </form>
          {!data.expenses.length && <p className="pos-hint">Sin gastos con tarjeta este mes.</p>}
          {data.expenses.length > 0 && (
            <div className="pos-report-scroll">
              <table className="pos-report-table">
                <thead><tr><th>Día</th><th>Qué se pagó</th><th>Monto</th><th /></tr></thead>
                <tbody>
                  {data.expenses.map((expense) => (
                    <tr key={expense.id}>
                      <th>{dayName.format(atNoon(expense.day))}</th>
                      <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{expense.concept}{expense.notes ? <small> {expense.notes}</small> : null}</td>
                      <td className="q-mono">{fmt(expense.amount)}</td>
                      <td>{expense.canDelete && <button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.removeCardExpense(token, locationId, expense.id))}>Quitar</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
