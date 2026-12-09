import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { CashLoan, CashLoans, EnvelopeList, LoanSource } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const day = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })

// Elegir quién puso el dinero: uno de los sobres de ahorro o una persona.
export function LoanSourcePicker({ token, locationId, value, onChange }: { token: string; locationId: string; value: LoanSource; onChange: (next: LoanSource) => void }) {
  const [list, setList] = useState<EnvelopeList | null>(null)
  const [other, setOther] = useState(false)

  useEffect(() => {
    let cancelled = false
    posApi
      .envelopes(token, locationId)
      .then((data) => {
        if (!cancelled) setList(data)
      })
      .catch(() => {
        if (!cancelled) setList({ canManage: false, total: null, envelopes: [] })
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  const none = !list || !list.envelopes.length
  const typing = other || none
  return (
    <div className="pos-loan-source">
      {!none && (
        <label>
          <span>De dónde salió el dinero</span>
          <select
            value={other ? 'otra' : value.envelopeId || ''}
            onChange={(event) => {
              const picked = event.target.value
              setOther(picked === 'otra')
              onChange(picked && picked !== 'otra' ? { envelopeId: picked } : {})
            }}
          >
            <option value="">Elige</option>
            {list.envelopes.map((envelope) => (
              <option key={envelope.id} value={envelope.id}>Sobre {envelope.name}{envelope.saved !== null ? `, tiene ${fmt(envelope.saved)}` : ''}</option>
            ))}
            <option value="otra">Otra persona o lugar</option>
          </select>
        </label>
      )}
      {typing && (
        <label>
          <span>Quién puso el dinero</span>
          <input type="text" maxLength={80} placeholder="Nombre" value={value.lender || ''} onChange={(event) => onChange({ lender: event.target.value })} />
        </label>
      )}
    </div>
  )
}


function PayLoan({ loan, busy, onPay }: { loan: CashLoan; busy: boolean; onPay: (amount: number, fromCash: boolean) => void }) {
  const [amount, setAmount] = useState(String(Number(loan.owed)))
  const [fromCash, setFromCash] = useState(true)
  const valid = Number(amount) > 0 && Math.round(Number(amount) * 100) <= Math.round(Number(loan.owed) * 100)
  return (
    <form
      className="pos-loan-pay"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid) onPay(Number(amount), fromCash)
      }}
    >
      <label>
        <span>Cuánto se paga $</span>
        <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <label>
        <span>De dónde</span>
        <select value={fromCash ? 'caja' : 'fuera'} onChange={(event) => setFromCash(event.target.value === 'caja')}>
          <option value="caja">De la caja de hoy</option>
          <option value="fuera">Por fuera de la caja</option>
        </select>
      </label>
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid}>Registrar pago</button>
      <p className="pos-hint">
        {fromCash
          ? `Sale como retiro de caja del turno${loan.envelopeId ? ' y regresa al sobre' : ''}.`
          : 'Solo se anota como pagado; no mueve la caja ni el sobre.'}
      </p>
    </form>
  )
}

// Lo que la caja debe: cada préstamo pendiente con su botón para pagarlo.
// Con `history` también lista los ya pagados. No dibuja nada si no hay préstamos.
export function LoanList({ token, locationId, refreshKey = 0, history = false, onChanged }: { token: string; locationId: string; refreshKey?: number; history?: boolean; onChanged?: () => void }) {
  const [data, setData] = useState<CashLoans | null>(null)
  const [payId, setPayId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .loans(token, locationId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, refreshKey])

  if (!data || (!data.pending.length && !(history && data.settled.length))) {
    return history && data ? <p className="pos-hint">La caja no le debe a nadie.</p> : null
  }
  return (
    <section className="pos-loans" aria-label="Préstamos a la caja">
      {data.pending.length > 0 && (
        <>
          <h3>La caja debe {fmt(data.owed)}</h3>
          <p className="pos-hint">Dinero que alguien puso para cubrir pagos de la caja. Se paga de la caja de los días siguientes, completo o en partes.</p>
          {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
          <ul>
            {data.pending.map((loan) => (
              <li key={loan.id}>
                <div className="pos-loan-row">
                  <span>
                    <strong>{loan.lender}</strong>
                    <small>{day.format(new Date(loan.at))}{loan.reason ? `, ${loan.reason}` : ''}{Number(loan.paid) > 0 ? `. Prestó ${fmt(loan.amount)}, ya se pagaron ${fmt(loan.paid)}` : ''}</small>
                  </span>
                  <strong className="q-mono">{fmt(loan.owed)}</strong>
                  <button type="button" className="pos-btn" aria-expanded={payId === loan.id} onClick={() => { setError(''); setPayId(payId === loan.id ? '' : loan.id) }}>{payId === loan.id ? 'Cerrar' : 'Pagar'}</button>
                </div>
                {payId === loan.id && (
                  <PayLoan
                    loan={loan}
                    busy={busy}
                    onPay={(amount, fromCash) => {
                      setBusy(true)
                      setError('')
                      posApi
                        .payLoan(token, locationId, loan.id, amount, fromCash)
                        .then((next) => {
                          setData(next)
                          setPayId('')
                          onChanged?.()
                        })
                        .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo registrar el pago'))
                        .finally(() => setBusy(false))
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {history && data.settled.length > 0 && (
        <>
          <h4>Préstamos ya pagados</h4>
          <ul>
            {data.settled.map((loan) => (
              <li key={loan.id}>
                <div className="pos-loan-row">
                  <span>
                    <strong>{loan.lender}</strong>
                    <small>Prestó el {day.format(new Date(loan.at))}, quedó pagado el {loan.settledAt ? day.format(new Date(loan.settledAt)) : ''}</small>
                  </span>
                  <strong className="q-mono">{fmt(loan.amount)}</strong>
                  <span />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
