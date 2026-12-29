import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { posApi } from '../../lib/posApi'
import { Toast } from './Toast'
import { NewSupplyForm } from './NewSupplyForm'
import type { CountResult, Inventory, StockMove, StockRow, SupplyUnit } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const unitLabels: Record<SupplyUnit, string> = { PZA: 'pza', KG: 'kg', G: 'g', LT: 'l', ML: 'ml', CAJA: 'caja', PAQUETE: 'paquete', BOTELLA: 'botella' }
const amount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, ''))
const withUnit = (value: number, unit: SupplyUnit) => `${amount(value)} ${unitLabels[unit]}`
const when = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const moveLabels: Record<StockMove['kind'], string> = { ENTRADA: 'Entrada', AJUSTE: 'Merma o ajuste', CONTEO: 'Conteo' }

type Mode = 'stock' | 'count'
type Action = { kind: 'entry' | 'adjust' | 'minimum' | 'moves'; itemId: string }

// Inventario de la sucursal: existencias esperadas, entradas, mermas, conteo físico y mínimos.
export function InventoryPanel({ token, locationId, businessId }: { token: string; locationId: string; businessId?: string }) {
  const [data, setData] = useState<Inventory | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<Mode>('stock')
  const [action, setAction] = useState<Action | null>(null)
  const [quantity, setQuantity] = useState('')
  const [cost, setCost] = useState('')
  const [note, setNote] = useState('')
  const [fresh, setFresh] = useState('')
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [results, setResults] = useState<{ rows: CountResult[]; value: string } | null>(null)
  const [moves, setMoves] = useState<StockMove[]>([])

  const load = useCallback(async () => {
    setData(await posApi.inventory(token, locationId))
  }, [token, locationId])

  useEffect(() => {
    let cancelled = false
    posApi
      .inventory(token, locationId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el inventario')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  function open(next: Action, row?: StockRow) {
    setAction(next)
    setQuantity(next.kind === 'minimum' && row && row.minimum !== null ? String(row.minimum) : '')
    setCost('')
    setNote('')
    setError('')
    if (next.kind === 'moves') {
      setMoves([])
      posApi.stockMoves(token, locationId, next.itemId).then((reply) => setMoves(reply.moves)).catch(() => setMoves([]))
    }
  }

  async function run(task: () => Promise<unknown>, done: string) {
    setBusy(true)
    setError('')
    try {
      await task()
      await load()
      setAction(null)
      setToast(done)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!action) return
    const value = Number(quantity)
    if (action.kind === 'entry') run(() => posApi.stockEntry(token, locationId, { itemId: action.itemId, quantity: value, ...(cost ? { unitCost: Number(cost) } : {}), ...(note ? { note } : {}) }), 'Entrada registrada')
    if (action.kind === 'adjust') run(() => posApi.stockAdjust(token, locationId, { itemId: action.itemId, quantity: -Math.abs(value), note }), 'Merma registrada')
    if (action.kind === 'minimum') run(() => posApi.stockMinimum(token, locationId, { itemId: action.itemId, minimum: quantity === '' ? null : value }), quantity === '' ? 'Mínimo quitado' : 'Mínimo guardado')
  }

  function startCount() {
    setMode('count')
    setResults(null)
    setCounts({})
    setError('')
  }

  async function saveCount() {
    const lines = Object.entries(counts).filter(([, value]) => value !== '' && Number(value) >= 0).map(([itemId, value]) => ({ itemId, counted: Number(value) }))
    if (!lines.length) {
      setError('Escribe lo contado de al menos un insumo')
      return
    }
    setBusy(true)
    setError('')
    try {
      const reply = await posApi.stockCount(token, locationId, { lines })
      setResults({ rows: reply.results, value: reply.differenceValue })
      await load()
      setToast('Conteo guardado')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar el conteo')
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <section className="pos-cfg-print">{error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : <p className="pos-hint">Cargando…</p>}</section>
  const everything = [...data.rows.map((row) => ({ itemId: row.itemId, name: row.name, unit: row.unit, expected: row.expected as number | null })), ...data.untracked.map((item) => ({ ...item, expected: null as number | null }))]
  const current = action ? data.rows.find((row) => row.itemId === action.itemId) || data.untracked.find((item) => item.itemId === action.itemId) : null

  return (
    <section className="pos-cfg-print pos-stock" aria-label="Inventario">
      <h3>Inventario</h3>
      <p className="pos-hint">La existencia esperada parte de tu último conteo, suma las entradas y resta lo que tus recetas dicen que se usó en lo vendido. Los insumos y sus recetas se dan de alta en Recetas y costeo.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <div className="pos-tabs" role="group" aria-label="Vista del inventario">
        <button type="button" className={`pos-tab${mode === 'stock' ? ' is-active' : ''}`} aria-pressed={mode === 'stock'} onClick={() => setMode('stock')}>Existencias</button>
        <button type="button" className={`pos-tab${mode === 'count' ? ' is-active' : ''}`} aria-pressed={mode === 'count'} onClick={startCount}>Conteo físico</button>
      </div>

      {mode === 'stock' && (
        <>
          {data.lowCount > 0 && <p className="pos-alert pos-alert-error">{data.lowCount === 1 ? 'Hay 1 insumo en su mínimo o por debajo.' : `Hay ${data.lowCount} insumos en su mínimo o por debajo.`}</p>}
          <dl className="pos-report-figures">
            <div><dt>Insumos en inventario</dt><dd className="q-mono">{data.rows.length}</dd></div>
            <div><dt>Valor de lo que hay</dt><dd className="q-mono">{money.format(Number(data.value))}</dd><small>Con el último costo de cada insumo</small></div>
          </dl>
          {data.rows.length === 0 && <p className="pos-hint">Todavía no llevas ningún insumo en inventario. Elige uno abajo y registra lo que llegó, o haz tu primer conteo físico.</p>}
          {data.rows.length > 0 && (
            <ul className="pos-stock-list">
              {data.rows.map((row) => (
                <li key={row.itemId} className={row.low ? 'is-low' : undefined}>
                  <div className="pos-stock-row">
                    <span>
                      <strong>{row.name}</strong>
                      <small>{row.minimum !== null ? `Mínimo ${withUnit(row.minimum, row.unit)}. ` : ''}Usado desde el último conteo: {withUnit(row.used, row.unit)}. Contado el {when.format(new Date(row.countedAt))}</small>
                    </span>
                    <strong className="q-mono">{withUnit(row.expected, row.unit)}</strong>
                  </div>
                  <div className="pos-stock-actions">
                    <button type="button" className="pos-btn" onClick={() => open({ kind: 'entry', itemId: row.itemId })}>Entrada</button>
                    <button type="button" className="pos-btn" onClick={() => open({ kind: 'adjust', itemId: row.itemId })}>Merma</button>
                    <button type="button" className="pos-link" onClick={() => open({ kind: 'minimum', itemId: row.itemId }, row)}>Mínimo</button>
                    <button type="button" className="pos-link" onClick={() => open({ kind: 'moves', itemId: row.itemId })}>Movimientos</button>
                  </div>
                  {action && action.itemId === row.itemId && action.kind !== 'moves' && (
                    <form className="pos-stock-form" onSubmit={submit}>
                      <label>
                        {action.kind === 'entry' ? `Cuánto llegó (${unitLabels[row.unit]})` : action.kind === 'adjust' ? `Cuánto se perdió (${unitLabels[row.unit]})` : `Avisar con esta cantidad o menos (${unitLabels[row.unit]})`}
                        <input type="number" inputMode="decimal" min="0" step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} required={action.kind !== 'minimum'} autoFocus />
                      </label>
                      {action.kind === 'entry' && (
                        <label>
                          Costo por {unitLabels[row.unit]} (opcional)
                          <input type="number" inputMode="decimal" min="0" step="any" value={cost} onChange={(event) => setCost(event.target.value)} placeholder={String(row.cost)} />
                        </label>
                      )}
                      {action.kind !== 'minimum' && (
                        <label>
                          {action.kind === 'adjust' ? 'Motivo' : 'Nota (opcional)'}
                          <input type="text" maxLength={160} value={note} onChange={(event) => setNote(event.target.value)} required={action.kind === 'adjust'} minLength={action.kind === 'adjust' ? 3 : undefined} />
                        </label>
                      )}
                      <div className="pos-stock-actions">
                        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
                        <button type="button" className="pos-btn" onClick={() => setAction(null)}>Cancelar</button>
                      </div>
                      {action.kind === 'minimum' && <p className="pos-hint">Déjalo vacío para quitar el aviso.</p>}
                    </form>
                  )}
                  {action && action.itemId === row.itemId && action.kind === 'moves' && (
                    <div className="pos-stock-form">
                      {moves.length === 0 && <p className="pos-hint">Sin movimientos todavía.</p>}
                      {moves.length > 0 && (
                        <ul className="pos-stock-moves">
                          {moves.map((move) => (
                            <li key={move.id}>
                              <span>
                                {moveLabels[move.kind]}{move.note ? `: ${move.note}` : ''}
                                <small>{when.format(new Date(move.at))}{move.byName ? `, ${move.byName}` : ''}</small>
                              </span>
                              <strong className="q-mono">
                                {move.kind === 'CONTEO' ? `${withUnit(move.quantity, row.unit)}${move.expected !== null ? ` (esperado ${amount(move.expected)})` : ''}` : `${move.quantity > 0 ? '+' : ''}${withUnit(move.quantity, row.unit)}`}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button type="button" className="pos-btn" onClick={() => setAction(null)}>Cerrar</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {data.untracked.length > 0 && (
            <div className="pos-stock-add">
              <label>
                Empezar a llevar otro insumo
                <select value={fresh} onChange={(event) => { setFresh(event.target.value); if (event.target.value) open({ kind: 'entry', itemId: event.target.value }) }}>
                  <option value="">Elige un insumo</option>
                  {data.untracked.map((item) => <option key={item.itemId} value={item.itemId}>{item.name}</option>)}
                </select>
              </label>
              {action && action.kind === 'entry' && current && !('expected' in current) && (
                <form className="pos-stock-form" onSubmit={(event) => { submit(event); setFresh('') }}>
                  <label>
                    Cuánto llegó de {current.name} ({unitLabels[current.unit]})
                    <input type="number" inputMode="decimal" min="0" step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} required autoFocus />
                  </label>
                  <label>
                    Costo por {unitLabels[current.unit]} (opcional)
                    <input type="number" inputMode="decimal" min="0" step="any" value={cost} onChange={(event) => setCost(event.target.value)} />
                  </label>
                  <div className="pos-stock-actions">
                    <button type="submit" className="pos-btn pos-btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Registrar entrada'}</button>
                    <button type="button" className="pos-btn" onClick={() => { setAction(null); setFresh('') }}>Cancelar</button>
                  </div>
                </form>
              )}
            </div>
          )}
          {businessId && (
            <div className="pos-stock-add">
              <p className="pos-hint">¿Compras algo que todavía no está en la lista? Agrégalo aquí y registra lo que llegó. También queda disponible para las recetas.</p>
              <NewSupplyForm
                busy={busy}
                onCreate={async (payload) => {
                  setBusy(true)
                  setError('')
                  try {
                    const reply = await posApi.createSupply(token, businessId, payload)
                    await load()
                    setFresh(reply.item.id)
                    open({ kind: 'entry', itemId: reply.item.id })
                    setToast('Insumo agregado')
                    return reply.item
                  } catch (caught) {
                    setError(caught instanceof Error ? caught.message : 'No se pudo agregar el insumo')
                    return null
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            </div>
          )}
        </>
      )}

      {mode === 'count' && !results && (
        <>
          <p className="pos-hint">Escribe lo que contaste. Lo que dejes vacío no se toca. Al guardar, lo contado queda como la existencia nueva.</p>
          {everything.length === 0 && <p className="pos-hint">Primero da de alta tus insumos en Recetas y costeo.</p>}
          <ul className="pos-stock-list">
            {everything.map((item) => (
              <li key={item.itemId}>
                <label className="pos-stock-row">
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.expected === null ? 'Aún no se lleva en inventario' : `Esperado: ${withUnit(item.expected, item.unit)}`}</small>
                  </span>
                  <span className="pos-stock-count">
                    <input type="number" inputMode="decimal" min="0" step="any" aria-label={`Contado de ${item.name}, en ${unitLabels[item.unit]}`} value={counts[item.itemId] || ''} onChange={(event) => setCounts((before) => ({ ...before, [item.itemId]: event.target.value }))} />
                    {unitLabels[item.unit]}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {everything.length > 0 && <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={saveCount}>{busy ? 'Guardando…' : 'Guardar conteo'}</button>}
        </>
      )}

      {mode === 'count' && results && (
        <>
          <p className="pos-alert">Conteo guardado. Diferencia total: <strong className="q-mono">{money.format(Number(results.value))}</strong></p>
          <ul className="pos-stock-list">
            {results.rows.map((row) => (
              <li key={row.itemId} className={row.difference && row.difference < 0 ? 'is-low' : undefined}>
                <div className="pos-stock-row">
                  <span>
                    <strong>{row.name}</strong>
                    <small>{row.expected === null ? 'Primer conteo de este insumo' : `Esperado ${withUnit(row.expected, row.unit)}, contado ${withUnit(row.counted, row.unit)}`}</small>
                  </span>
                  <strong className="q-mono">{row.difference === null ? withUnit(row.counted, row.unit) : row.difference === 0 ? 'Cuadra' : `${row.difference > 0 ? '+' : ''}${withUnit(row.difference, row.unit)}`}</strong>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" className="pos-btn" onClick={() => setMode('stock')}>Ver existencias</button>
        </>
      )}
      <Toast text={toast} onDone={() => setToast('')} />
    </section>
  )
}
