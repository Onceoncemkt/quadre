import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { EnvelopeList, EnvelopeMoves } from '../../lib/posApi'
import { LoanList } from './Loans'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number | null) => money.format(Number(value || 0))
const day = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })

// Sobres de ahorro: cuánto hay en cada uno, abonos y retiros con su concepto,
// y lo que la caja les debe por préstamos.
export function EnvelopesView({ token, locationId }: { token: string; locationId: string }) {
  const [list, setList] = useState<EnvelopeList | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [act, setAct] = useState<{ id: string; kind: 'ABONO' | 'RETIRO' } | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [openId, setOpenId] = useState('')
  const [moves, setMoves] = useState<EnvelopeMoves | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    posApi
      .envelopes(token, locationId)
      .then((data) => {
        if (!cancelled) setList(data)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los sobres')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, version])

  useEffect(() => {
    if (!openId) return
    let cancelled = false
    posApi
      .envelopeMoves(token, locationId, openId)
      .then((data) => {
        if (!cancelled) setMoves(data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, openId, version])

  function run(action: () => Promise<EnvelopeList>, done: () => void) {
    setBusy(true)
    setError('')
    action()
      .then((data) => {
        setList(data)
        setVersion((value) => value + 1)
        done()
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  if (!list) return error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : <p className="pos-hint">Leyendo los sobres…</p>
  if (!list.canManage) return <p className="pos-hint">Los sobres se manejan desde la cuenta de administración, sin PIN.</p>
  return (
    <section className="pos-report" aria-label="Sobres">
      <h3>Sobres</h3>
      <p className="pos-hint">El ahorro del negocio, apartado por concepto. Cada abono y cada retiro lleva su motivo. En total hay {fmt(list.total)} guardados.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!list.envelopes.length && <p className="pos-hint">Todavía no hay sobres. Crea el primero aquí abajo.</p>}
      {list.envelopes.length > 0 && (
        <ul className="pos-envelopes">
          {list.envelopes.map((envelope) => {
            const acting = act?.id === envelope.id ? act : null
            const open = openId === envelope.id
            return (
              <li key={envelope.id}>
                <div className="pos-envelope-row">
                  <span>
                    <strong>{envelope.name}</strong>
                    {Number(envelope.target) > 0 && <small>Meta {fmt(envelope.target)}</small>}
                  </span>
                  <strong className="q-mono pos-envelope-saved">{fmt(envelope.saved)}</strong>
                  <span className="pos-envelope-actions">
                    <button type="button" className="pos-btn" aria-expanded={acting?.kind === 'ABONO'} onClick={() => { setAct(acting?.kind === 'ABONO' ? null : { id: envelope.id, kind: 'ABONO' }); setAmount(''); setNote('') }}>Abonar</button>
                    <button type="button" className="pos-btn" aria-expanded={acting?.kind === 'RETIRO'} onClick={() => { setAct(acting?.kind === 'RETIRO' ? null : { id: envelope.id, kind: 'RETIRO' }); setAmount(''); setNote('') }}>Retirar</button>
                    <button type="button" className="pos-link" aria-expanded={open} onClick={() => { setMoves(null); setOpenId(open ? '' : envelope.id) }}>{open ? 'Ocultar' : 'Movimientos'}</button>
                  </span>
                </div>
                {acting && (
                  <form
                    className="pos-loan-pay"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (!(Number(amount) > 0) || note.trim().length < 2) return
                      run(() => posApi.moveEnvelope(token, locationId, envelope.id, acting.kind, Number(amount), note.trim()), () => setAct(null))
                    }}
                  >
                    <label>
                      <span>{acting.kind === 'ABONO' ? 'Cuánto se abona $' : 'Cuánto se retira $'}</span>
                      <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} />
                    </label>
                    <label className="is-wide">
                      <span>Concepto</span>
                      <input type="text" maxLength={200} placeholder={acting.kind === 'ABONO' ? 'De dónde viene' : 'Para qué se usa'} value={note} onChange={(event) => setNote(event.target.value)} />
                    </label>
                    <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !(Number(amount) > 0) || note.trim().length < 2}>{acting.kind === 'ABONO' ? 'Guardar abono' : 'Guardar retiro'}</button>
                  </form>
                )}
                {open && (
                  <div className="pos-envelope-moves">
                    {!moves && <p className="pos-hint">Leyendo…</p>}
                    {moves && !moves.moves.length && <p className="pos-hint">Sin movimientos todavía.</p>}
                    {moves && moves.moves.length > 0 && (
                      <ul>
                        {moves.moves.map((move) => (
                          <li key={move.id}>
                            <span>{day.format(new Date(`${move.day}T12:00:00-06:00`))}</span>
                            <span>{move.kind === 'ABONO' ? 'Abono' : 'Retiro'}{move.note ? `: ${move.note}` : ''}</span>
                            <strong className={`q-mono${move.kind === 'RETIRO' ? ' is-short' : ''}`}>{move.kind === 'RETIRO' ? '-' : '+'}{fmt(move.amount)}</strong>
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
      <form
        className="pos-loan-pay"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim().length < 2) return
          run(() => posApi.addEnvelope(token, locationId, name.trim(), Number(target) || 0), () => { setName(''); setTarget('') })
        }}
      >
        <label className="is-wide">
          <span>Sobre nuevo, concepto</span>
          <input type="text" maxLength={60} placeholder="Renta, aguinaldos, Sam's…" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          <span>Meta $ (opcional)</span>
          <input className="q-mono" type="number" min={0} step="1" inputMode="decimal" value={target} onChange={(event) => setTarget(event.target.value)} />
        </label>
        <button type="submit" className="pos-btn" disabled={busy || name.trim().length < 2}>Crear sobre</button>
      </form>

      <LoanList token={token} locationId={locationId} refreshKey={version} history onChanged={() => setVersion((value) => value + 1)} />
    </section>
  )
}
