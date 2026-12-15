import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { EnvelopeGoal, EnvelopeItem, EnvelopeList, EnvelopeMoves } from '../../lib/posApi'
import { LoanList } from './Loans'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number | null | undefined) => money.format(Number(value || 0))
const day = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const atNoon = (value: string) => new Date(`${value}T12:00:00-06:00`)

type Mode = 'ABONO' | 'RETIRO' | 'META'

// Meta y fecha de pago: cada mes un día fijo o una sola fecha.
function GoalFields({ target, setTarget, when, setWhen, dueDay, setDueDay, dueDate, setDueDate }: { target: string; setTarget: (v: string) => void; when: 'mes' | 'fecha'; setWhen: (v: 'mes' | 'fecha') => void; dueDay: string; setDueDay: (v: string) => void; dueDate: string; setDueDate: (v: string) => void }) {
  return (
    <>
      <label>
        <span>Cuánto hay que juntar $</span>
        <input className="q-mono" type="number" min={0} step="1" inputMode="decimal" value={target} onChange={(event) => setTarget(event.target.value)} />
      </label>
      <label>
        <span>Cuándo se paga</span>
        <select value={when} onChange={(event) => setWhen(event.target.value as 'mes' | 'fecha')}>
          <option value="mes">Cada mes</option>
          <option value="fecha">Una sola fecha</option>
        </select>
      </label>
      {when === 'mes' ? (
        <label>
          <span>Día del mes</span>
          <input className="q-mono" type="number" min={1} max={31} step="1" inputMode="numeric" placeholder="1 a 31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} />
        </label>
      ) : (
        <label>
          <span>Fecha de pago</span>
          <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        </label>
      )}
    </>
  )
}

const goalOf = (target: string, when: 'mes' | 'fecha', dueDay: string, dueDate: string): EnvelopeGoal => ({
  target: Number(target) || 0,
  ...(when === 'mes' && Number(dueDay) >= 1 ? { dueDay: Number(dueDay) } : {}),
  ...(when === 'fecha' && dueDate ? { dueDate } : {}),
})

// Sobres de ahorro: cuánto hay en cada uno, cuánto toca guardar al día para
// pagar a tiempo, abonos y retiros con su concepto, y lo que la caja les debe.
export function EnvelopesView({ token, locationId }: { token: string; locationId: string }) {
  const [list, setList] = useState<EnvelopeList | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [act, setAct] = useState<{ id: string; mode: Mode } | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [fromCash, setFromCash] = useState(true)
  // Fondeo por fuera: abonar a varios sobres de una vez con dinero que no sale de la caja del día.
  const [fundOpen, setFundOpen] = useState(false)
  const [fundAmounts, setFundAmounts] = useState<Record<string, string>>({})
  const [fundNote, setFundNote] = useState('Fondeo para poner al día')
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [when, setWhen] = useState<'mes' | 'fecha'>('mes')
  const [dueDay, setDueDay] = useState('')
  const [dueDate, setDueDate] = useState('')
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

  function start(envelope: EnvelopeItem, mode: Mode) {
    const same = act?.id === envelope.id && act.mode === mode
    setAct(same ? null : { id: envelope.id, mode })
    setError('')
    setNote('')
    setAmount(mode === 'ABONO' && Number(envelope.dueToday) > 0 ? String(Number(envelope.dueToday)) : '')
    if (mode === 'META') {
      setTarget(Number(envelope.target) > 0 ? String(Number(envelope.target)) : '')
      setWhen(envelope.monthly || !envelope.due ? 'mes' : 'fecha')
      setDueDay(envelope.dueDay ? String(envelope.dueDay) : '')
      setDueDate(!envelope.monthly && envelope.due ? envelope.due : '')
    }
  }

  if (!list) return error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : <p className="pos-hint">Cargando…</p>
  if (!list.canManage) return <p className="pos-hint">Los sobres se manejan desde la cuenta de administración, sin PIN.</p>
  const pendingToday = Number(list.dueTodayTotal || 0)
  return (
    <section className="pos-report" aria-label="Sobres">
      <h3>Sobres</h3>
      <p className="pos-hint">Fondos reservados por concepto. Con la meta y la fecha de pago de cada sobre se calcula cuánto guardar al día para llegar a tiempo.</p>
      <dl className="pos-card-nums pos-envelope-nums">
        <div><dt>Guardado en total</dt><dd className="q-mono">{fmt(list.total)}</dd></div>
        <div><dt>Toca guardar al día</dt><dd className="q-mono">{fmt(list.dailyTotal)}</dd><small>entre todos los sobres con fecha de pago</small></div>
        <div className="is-main"><dt>{pendingToday > 0 ? 'Falta guardar hoy' : 'Lo de hoy ya está guardado'}</dt><dd className="q-mono">{fmt(pendingToday)}</dd></div>
      </dl>
      {list.envelopes.length > 0 && (
        <div className="pos-envelope-source" role="group" aria-label="De dónde salen los abonos">
          <span>Los abonos salen de</span>
          <div className="pos-tabs">
            <button type="button" className={`pos-tab${fromCash ? ' is-active' : ''}`} aria-pressed={fromCash} onClick={() => setFromCash(true)}>Caja de hoy</button>
            <button type="button" className={`pos-tab${fromCash ? '' : ' is-active'}`} aria-pressed={!fromCash} onClick={() => setFromCash(false)}>Dinero externo</button>
          </div>
          <p className="pos-hint">{fromCash ? 'Cada abono se registra como retiro de la caja del turno: se resta del arqueo de hoy y se suma al sobre.' : 'El dinero viene de fuera del negocio del día: se suma al sobre sin tocar la caja ni el arqueo.'}</p>
        </div>
      )}
      {list.envelopes.length > 0 && (
        <p>
          <button
            type="button"
            className="pos-btn"
            aria-expanded={fundOpen}
            onClick={() => {
              // Se propone lo que le falta a cada sobre mensual para ir al día; se puede cambiar.
              setFundAmounts(Object.fromEntries(list.envelopes.map((envelope) => [envelope.id, Number(envelope.behind || 0) > 0 ? String(Number(envelope.behind)) : ''])))
              setFundOpen(!fundOpen)
              setError('')
            }}
          >
            Abonar a varios sobres a la vez
          </button>
        </p>
      )}
      {fundOpen && (() => {
        const rows = list.envelopes.map((envelope) => ({ envelope, value: Number(fundAmounts[envelope.id] || 0) })).filter((row) => row.value > 0)
        const total = rows.reduce((sum, row) => sum + row.value, 0)
        return (
          <form
            className="pos-loan-pay"
            onSubmit={(event) => {
              event.preventDefault()
              if (!rows.length || fundNote.trim().length < 2) return
              run(() => posApi.fundEnvelopes(token, locationId, rows.map((row) => ({ envelopeId: row.envelope.id, amount: row.value })), fundNote.trim(), fromCash), () => setFundOpen(false))
            }}
          >
            <p className="pos-hint">{fromCash ? 'Sale de la caja de hoy: cada abono queda como retiro del turno y se resta del arqueo.' : 'Dinero externo: no cuenta como retiro ni cambia el arqueo.'} En los sobres de cada mes se propone lo que falta para ir al día; cambia o borra la cantidad que quieras.</p>
            {list.envelopes.map((envelope) => (
              <label key={envelope.id}>
                <span>{envelope.name}, tiene {fmt(envelope.saved)}</span>
                <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" value={fundAmounts[envelope.id] || ''} onChange={(event) => setFundAmounts({ ...fundAmounts, [envelope.id]: event.target.value })} />
              </label>
            ))}
            <label className="is-wide">
              <span>Concepto</span>
              <input type="text" maxLength={200} value={fundNote} onChange={(event) => setFundNote(event.target.value)} />
            </label>
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !rows.length || fundNote.trim().length < 2}>{rows.length ? `Abonar ${fmt(total)} a ${rows.length === 1 ? '1 sobre' : `${rows.length} sobres`}, ${fromCash ? 'de la caja' : 'externo'}` : 'Abonar'}</button>
            <button type="button" className="pos-btn" onClick={() => setFundOpen(false)}>Cancelar</button>
          </form>
        )
      })()}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!list.envelopes.length && <p className="pos-hint">Todavía no hay sobres. Crea el primero aquí abajo.</p>}
      {list.envelopes.length > 0 && (
        <ul className="pos-envelopes">
          {list.envelopes.map((envelope) => {
            const acting = act?.id === envelope.id ? act : null
            const open = openId === envelope.id
            const today = Number(envelope.dueToday || 0)
            const hasPlan = Boolean(envelope.due)
            const done = Number(envelope.target) > 0 && Number(envelope.remaining) === 0
            return (
              <li key={envelope.id}>
                <div className="pos-envelope-row">
                  <span>
                    <strong>{envelope.name}</strong>
                    {Number(envelope.target) > 0 ? (
                      <small>
                        Meta {fmt(envelope.target)}
                        {hasPlan && envelope.due ? `, se paga el ${day.format(atNoon(envelope.due))}${envelope.daysLeft === 1 ? ' (hoy)' : ` (faltan ${(envelope.daysLeft || 1) - 1} ${(envelope.daysLeft || 1) - 1 === 1 ? 'día' : 'días'})`}` : ', sin fecha de pago'}
                        {done ? '. Ya está completo' : `. Faltan ${fmt(envelope.remaining)}`}
                      </small>
                    ) : (
                      <small>Sin meta</small>
                    )}
                    {hasPlan && !done && (
                      <small className="pos-envelope-daily">
                        Hay que guardar {fmt(envelope.daily)} al día.{' '}
                        {today > 0 ? (Number(envelope.savedToday) > 0 ? `Hoy van ${fmt(envelope.savedToday)}, faltan ${fmt(today)}.` : 'Hoy no se ha guardado.') : 'Lo de hoy ya está.'}
                      </small>
                    )}
                  </span>
                  <strong className="q-mono pos-envelope-saved">{fmt(envelope.saved)}</strong>
                  <span className="pos-envelope-actions">
                    {today > 0 && (
                      <button
                        type="button"
                        className="pos-btn pos-btn-primary"
                        disabled={busy}
                        onClick={() => run(() => posApi.moveEnvelope(token, locationId, envelope.id, 'ABONO', today, 'Ahorro del día', fromCash), () => setAct(null))}
                      >
                        Abonar lo de hoy, {fmt(today)}, {fromCash ? 'de la caja' : 'externo'}
                      </button>
                    )}
                    <button type="button" className="pos-btn" aria-expanded={acting?.mode === 'ABONO'} onClick={() => start(envelope, 'ABONO')}>{today > 0 ? 'Otra cantidad' : 'Abonar'}</button>
                    <button type="button" className="pos-btn" aria-expanded={acting?.mode === 'RETIRO'} onClick={() => start(envelope, 'RETIRO')}>Retirar</button>
                    <button type="button" className="pos-link" aria-expanded={acting?.mode === 'META'} onClick={() => start(envelope, 'META')}>Meta y fecha</button>
                    <button type="button" className="pos-link" aria-expanded={open} onClick={() => { setMoves(null); setOpenId(open ? '' : envelope.id) }}>{open ? 'Ocultar' : 'Movimientos'}</button>
                  </span>
                </div>
                {acting && acting.mode !== 'META' && (
                  <form
                    className="pos-loan-pay"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (!(Number(amount) > 0) || note.trim().length < 2) return
                      const mode = acting.mode as 'ABONO' | 'RETIRO'
                      run(() => posApi.moveEnvelope(token, locationId, envelope.id, mode, Number(amount), note.trim(), mode === 'ABONO' && fromCash), () => setAct(null))
                    }}
                  >
                    <label>
                      <span>{acting.mode === 'ABONO' ? 'Cuánto se abona $' : 'Cuánto se retira $'}</span>
                      <input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} />
                    </label>
                    <label className="is-wide">
                      <span>Concepto</span>
                      <input type="text" maxLength={200} placeholder={acting.mode === 'ABONO' ? 'Ahorro del día' : 'Para qué se usa'} value={note} onChange={(event) => setNote(event.target.value)} />
                    </label>
                    <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !(Number(amount) > 0) || note.trim().length < 2}>{acting.mode === 'ABONO' ? `Guardar abono, ${fromCash ? 'de la caja' : 'externo'}` : 'Guardar retiro'}</button>
                  </form>
                )}
                {acting?.mode === 'META' && (
                  <form
                    className="pos-loan-pay"
                    onSubmit={(event) => {
                      event.preventDefault()
                      run(() => posApi.setEnvelopeGoal(token, locationId, envelope.id, goalOf(target, when, dueDay, dueDate)), () => setAct(null))
                    }}
                  >
                    <GoalFields target={target} setTarget={setTarget} when={when} setWhen={setWhen} dueDay={dueDay} setDueDay={setDueDay} dueDate={dueDate} setDueDate={setDueDate} />
                    <button type="submit" className="pos-btn pos-btn-primary" disabled={busy}>Guardar meta</button>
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
                            <span>{day.format(atNoon(move.day))}</span>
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

      <h4>Sobre nuevo</h4>
      <form
        className="pos-loan-pay"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim().length < 2 || act) return
          run(() => posApi.addEnvelope(token, locationId, name.trim(), goalOf(target, when, dueDay, dueDate)), () => { setName(''); setTarget(''); setDueDay(''); setDueDate('') })
        }}
      >
        <label className="is-wide">
          <span>Concepto</span>
          <input type="text" maxLength={60} placeholder="Renta, aguinaldos, luz…" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        {!act && <GoalFields target={target} setTarget={setTarget} when={when} setWhen={setWhen} dueDay={dueDay} setDueDay={setDueDay} dueDate={dueDate} setDueDate={setDueDate} />}
        <button type="submit" className="pos-btn" disabled={busy || name.trim().length < 2 || Boolean(act)}>Crear sobre</button>
      </form>

      <LoanList token={token} locationId={locationId} refreshKey={version} history onChanged={() => setVersion((value) => value + 1)} />
    </section>
  )
}
