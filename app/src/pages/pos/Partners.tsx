import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { EnvelopeItem, PartnerItem, PartnerList, PartnerVia } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number | null | undefined) => money.format(Number(value || 0))
const day = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const atNoon = (value: string) => new Date(`${value}T12:00:00-06:00`)
const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })

type Direction = 'SALE' | 'ENTRA'
const viaLabel: Record<PartnerVia, string> = { CAJA: 'caja del día', SOBRE: 'sobre', TARJETA: 'tarjeta', FUERA: 'por fuera' }

// Cómo queda la cuenta de un socio, dicho en palabras.
function balanceText(partner: PartnerItem) {
  const balance = Number(partner.balance)
  if (balance > 0) return `Le debe al negocio ${fmt(balance)}`
  if (balance < 0) return `El negocio le debe ${fmt(-balance)}`
  return 'En ceros'
}

// Socios: préstamos y abonos en los dos sentidos, con el saldo de cada uno. Según por dónde
// pasa el dinero se ajusta la caja del turno, un sobre o el disponible en tarjeta.
export function PartnersView({ token, locationId }: { token: string; locationId: string }) {
  const [list, setList] = useState<PartnerList | null>(null)
  const [envelopes, setEnvelopes] = useState<EnvelopeItem[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [act, setAct] = useState<{ id: string; direction: Direction } | null>(null)
  const [openId, setOpenId] = useState('')
  const [removeId, setRemoveId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [via, setVia] = useState<PartnerVia>('FUERA')
  const [envelopeId, setEnvelopeId] = useState('')
  const [date, setDate] = useState(todayIso())
  const [name, setName] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .partners(token, locationId)
      .then((data) => {
        if (cancelled) return
        setList(data)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer las cuentas con socios')
      })
    posApi
      .envelopes(token, locationId)
      .then((data) => {
        if (!cancelled) setEnvelopes(data.envelopes)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  function run(action: () => Promise<PartnerList>, done: () => void) {
    setBusy(true)
    setError('')
    action()
      .then((data) => {
        setList(data)
        done()
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  function start(partner: PartnerItem, direction: Direction) {
    const same = act?.id === partner.id && act.direction === direction
    setAct(same ? null : { id: partner.id, direction })
    setError('')
    setAmount('')
    setNote('')
    setVia('FUERA')
    setEnvelopeId('')
    setDate(todayIso())
  }

  if (!list) return error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : <p className="pos-hint">Cargando…</p>
  const ready = Number(amount) > 0 && note.trim().length >= 2 && (via !== 'SOBRE' || Boolean(envelopeId))
  return (
    <section className="pos-report" aria-label="Socios">
      <h3>Socios</h3>
      <p className="pos-hint">La cuenta de cada socio con el negocio: lo que se le presta o se le paga, y lo que abona o le presta al negocio. Indica por dónde pasa el dinero para que la caja, el sobre o la tarjeta queden ajustados.</p>
      <dl className="pos-card-nums pos-envelope-nums">
        <div><dt>Los socios le deben al negocio</dt><dd className="q-mono">{fmt(list.owedToBusiness)}</dd></div>
        <div><dt>El negocio les debe a los socios</dt><dd className="q-mono">{fmt(list.owedToPartners)}</dd></div>
      </dl>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!list.partners.length && <p className="pos-hint">Todavía no hay socios. Agrega el primero aquí abajo.</p>}
      {list.partners.length > 0 && (
        <ul className="pos-envelopes">
          {list.partners.map((partner) => {
            const acting = act?.id === partner.id ? act : null
            const open = openId === partner.id
            const balance = Number(partner.balance)
            return (
              <li key={partner.id}>
                <div className="pos-envelope-row">
                  <span>
                    <strong>{partner.name}</strong>
                    <small>{balanceText(partner)}</small>
                  </span>
                  <strong className={`q-mono pos-envelope-saved${balance < 0 ? ' is-short' : ''}`}>{fmt(Math.abs(balance))}</strong>
                  <span className="pos-envelope-actions">
                    <button type="button" className="pos-btn" aria-expanded={acting?.direction === 'SALE'} onClick={() => start(partner, 'SALE')}>Entregarle dinero</button>
                    <button type="button" className="pos-btn" aria-expanded={acting?.direction === 'ENTRA'} onClick={() => start(partner, 'ENTRA')}>Recibir dinero</button>
                    <button type="button" className="pos-link" aria-expanded={open} onClick={() => { setRemoveId(''); setOpenId(open ? '' : partner.id) }}>{open ? 'Ocultar' : `Movimientos (${partner.moves.length})`}</button>
                    {balance === 0 && <button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.updatePartner(token, locationId, partner.id, { active: false }), () => setAct(null))}>Quitar</button>}
                  </span>
                </div>
                {acting && (
                  <form
                    className="pos-loan-pay"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (!ready) return
                      run(
                        () => posApi.addPartnerMove(token, locationId, partner.id, { direction: acting.direction, amount: Number(amount), via, note: note.trim(), ...(via === 'SOBRE' ? { envelopeId } : {}), ...(via !== 'CAJA' ? { date } : {}) }),
                        () => { setAct(null); setOpenId(partner.id) },
                      )
                    }}
                  >
                    <p className="pos-hint">
                      {acting.direction === 'SALE'
                        ? 'Dinero que el negocio le entrega: un préstamo al socio, o un pago de lo que el negocio le debe.'
                        : 'Dinero que el socio entrega: un abono a lo que debe, o un préstamo que le hace al negocio.'}
                    </p>
                    <label>
                      <span>Cuánto $</span>
                      <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} />
                    </label>
                    <label>
                      <span>{acting.direction === 'SALE' ? 'De dónde sale' : 'A dónde entra'}</span>
                      <select value={via} onChange={(event) => setVia(event.target.value as PartnerVia)}>
                        <option value="FUERA">Por fuera, sin tocar caja ni sobres</option>
                        <option value="CAJA">Caja del día</option>
                        <option value="SOBRE">Un sobre</option>
                        <option value="TARJETA">Tarjeta o cuenta del negocio</option>
                      </select>
                    </label>
                    {via === 'SOBRE' && (
                      <label>
                        <span>Sobre</span>
                        <select value={envelopeId} onChange={(event) => setEnvelopeId(event.target.value)}>
                          <option value="">Elige el sobre</option>
                          {envelopes.map((envelope) => <option key={envelope.id} value={envelope.id}>{envelope.name}{envelope.saved !== null ? `, ${fmt(envelope.saved)}` : ''}</option>)}
                        </select>
                      </label>
                    )}
                    {via !== 'CAJA' && (
                      <label>
                        <span>Fecha</span>
                        <input type="date" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
                      </label>
                    )}
                    <label className="is-wide">
                      <span>Concepto</span>
                      <input type="text" maxLength={200} placeholder={acting.direction === 'SALE' ? 'Préstamo, pago de lo que se le debía…' : 'Abono, préstamo al negocio…'} value={note} onChange={(event) => setNote(event.target.value)} />
                    </label>
                    <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !ready}>{acting.direction === 'SALE' ? 'Guardar entrega' : 'Guardar lo recibido'}</button>
                  </form>
                )}
                {open && (
                  <div className="pos-envelope-moves">
                    {!partner.moves.length && <p className="pos-hint">Sin movimientos todavía.</p>}
                    {partner.moves.length > 0 && (
                      <ul>
                        {partner.moves.map((move) => (
                          <li key={move.id}>
                            <span>{day.format(atNoon(move.day))}</span>
                            <span>
                              {move.direction === 'SALE' ? 'Se le entregó' : 'Entregó al negocio'}, {move.via === 'SOBRE' && move.envelope ? `sobre ${move.envelope}` : viaLabel[move.via]}
                              {move.note ? `: ${move.note}` : ''}. Lo anotó {move.by}.{' '}
                              {removeId === move.id ? (
                                <>
                                  <button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.removePartnerMove(token, locationId, partner.id, move.id), () => setRemoveId(''))}>Sí, quitarlo</button>{' '}
                                  <button type="button" className="pos-link" onClick={() => setRemoveId('')}>Cancelar</button>
                                </>
                              ) : (
                                <button type="button" className="pos-link" onClick={() => setRemoveId(move.id)}>Quitar</button>
                              )}
                            </span>
                            <strong className={`q-mono${move.direction === 'ENTRA' ? '' : ' is-short'}`}>{move.direction === 'ENTRA' ? '+' : '-'}{fmt(move.amount)}</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <h4>Socio nuevo</h4>
      <form
        className="pos-loan-pay"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim().length < 2) return
          run(() => posApi.addPartner(token, locationId, name.trim()), () => setName(''))
        }}
      >
        <label className="is-wide">
          <span>Nombre</span>
          <input type="text" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || name.trim().length < 2}>Agregar socio</button>
      </form>
    </section>
  )
}
