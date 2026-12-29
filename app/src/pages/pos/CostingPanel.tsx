import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { Toast } from './Toast'
import { NewSupplyForm } from './NewSupplyForm'
import type { CostedProduct, Costing, RecipeLine, Supply, SupplyUnit } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: number) => money.format(value)
const VAT = 1.16
const TARGET = 30
const unitLabels: Record<SupplyUnit, string> = { PZA: 'pieza', KG: 'kg', G: 'g', LT: 'litro', ML: 'ml', CAJA: 'caja', PAQUETE: 'paquete', BOTELLA: 'botella' }
const units = Object.keys(unitLabels) as SupplyUnit[]

// El food cost va sobre el precio sin IVA: costo ÷ (precio ÷ 1.16).
const foodCost = (cost: number, price: number) => (price > 0 ? (cost / (price / VAT)) * 100 : 0)
const health = (percent: number) => (percent <= TARGET ? 'Saludable' : percent <= TARGET + 5 ? 'A revisar' : 'Deficitario')
const healthClass = (percent: number) => (percent <= TARGET ? 'is-listo' : percent <= TARGET + 5 ? 'is-enviado' : 'is-cancelado')
const idealPrice = (cost: number) => (cost / (TARGET / 100)) * VAT

type DraftLine = { itemId: string; quantity: string }

function RecipeEditor({ product, items, busy, showCosts, onSave, onNewSupply }: {
  showCosts: boolean
  product: CostedProduct
  items: Supply[]
  busy: boolean
  onSave: (optionId: string | null, lines: RecipeLine[]) => void
  onNewSupply: (payload: { name: string; unit: SupplyUnit; cost: number }) => Promise<Supply | null>
}) {
  const [optionId, setOptionId] = useState('')
  const stored = optionId ? product.variants.find((variant) => variant.optionId === optionId)?.lines || [] : product.lines
  const [lines, setLines] = useState<DraftLine[]>(() => stored.map((line) => ({ itemId: line.itemId, quantity: String(line.quantity) })))
  const [fresh, setFresh] = useState<{ name: string; unit: SupplyUnit; cost: string }>({ name: '', unit: 'KG', cost: '' })
  const option = product.options.find((candidate) => candidate.id === optionId)
  const price = product.price + (option ? option.priceDelta : 0)
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const cost = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * (itemById.get(line.itemId)?.cost || 0), 0)
  const valid = lines.every((line) => line.itemId && Number(line.quantity) > 0) && new Set(lines.map((line) => line.itemId)).size === lines.length
  const percent = foodCost(cost, price)

  function pickVariant(next: string) {
    setOptionId(next)
    const source = next ? product.variants.find((variant) => variant.optionId === next)?.lines || [] : product.lines
    setLines(source.map((line) => ({ itemId: line.itemId, quantity: String(line.quantity) })))
  }
  const setLine = (index: number, patch: Partial<DraftLine>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)))

  return (
    <div className="pos-mod-editor">
      {product.options.length > 0 && (
        <label className="pos-form-stack">
          Receta de
          <select value={optionId} onChange={(event) => pickVariant(event.target.value)}>
            <option value="">La receta normal</option>
            {product.options.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                Cuando se elige: {candidate.name}{product.variants.some((variant) => variant.optionId === candidate.id) ? ' (tiene receta propia)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {optionId && <p className="pos-hint">Una receta de variante sustituye a la normal cuando el mesero elige esa opción. Déjala vacía si la opción no cambia lo que lleva el platillo.</p>}
      <ul className="pos-cfg-rows">
        {lines.map((line, index) => {
          const item = itemById.get(line.itemId)
          return (
            <li key={index} className="pos-cfg-row">
              <select aria-label={`Insumo ${index + 1}`} value={line.itemId} onChange={(event) => setLine(index, { itemId: event.target.value })}>
                <option value="">Elige el insumo</option>
                {items.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>{candidate.name} ({fmt(candidate.cost)} por {unitLabels[candidate.unit]})</option>
                ))}
              </select>
              <label className="pos-field">
                <span className="pos-sr">Cantidad</span>
                <input type="number" min={0} step="0.001" inputMode="decimal" placeholder="0" value={line.quantity} onChange={(event) => setLine(index, { quantity: event.target.value })} />
                {item ? unitLabels[item.unit] : ''}
              </label>
              {showCosts && <strong className="q-mono">{fmt(Number(line.quantity || 0) * (item?.cost || 0))}</strong>}
              <button type="button" className="pos-link" onClick={() => setLines(lines.filter((_, i) => i !== index))}>Quitar</button>
            </li>
          )
        })}
      </ul>
      <button type="button" className="pos-link" onClick={() => setLines([...lines, { itemId: '', quantity: '' }])}>Agregar insumo a la receta</button>

      <form
        className="pos-inline-form"
        onSubmit={async (event) => {
          event.preventDefault()
          const created = await onNewSupply({ name: fresh.name.trim(), unit: fresh.unit, cost: Number(fresh.cost) })
          if (created) {
            setLines([...lines, { itemId: created.id, quantity: '' }])
            setFresh({ name: '', unit: 'KG', cost: '' })
          }
        }}
      >
        <span className="pos-hint">¿No está en la lista?</span>
        <input aria-label="Nombre del insumo nuevo" placeholder="Insumo nuevo" maxLength={80} value={fresh.name} onChange={(event) => setFresh({ ...fresh, name: event.target.value })} />
        <select aria-label="Unidad" value={fresh.unit} onChange={(event) => setFresh({ ...fresh, unit: event.target.value as SupplyUnit })}>
          {units.map((unit) => (
            <option key={unit} value={unit}>por {unitLabels[unit]}</option>
          ))}
        </select>
        <label className="pos-field">
          $
          <input aria-label="Costo del insumo nuevo" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={fresh.cost} onChange={(event) => setFresh({ ...fresh, cost: event.target.value })} />
        </label>
        <button type="submit" className="pos-btn" disabled={busy || !fresh.name.trim() || !(Number(fresh.cost) >= 0) || fresh.cost === ''}>Crear insumo</button>
      </form>

      {showCosts && <dl className="pos-mine-nums">
        <div><dt>Costo</dt><dd>{fmt(cost)}</dd><small>materia prima</small></div>
        <div><dt>Precio</dt><dd>{fmt(price)}</dd><small>con IVA{option ? `, con ${option.name}` : ''}</small></div>
        <div><dt>Food cost</dt><dd>{cost > 0 ? `${percent.toFixed(1)}%` : 'Sin receta'}</dd><small>{cost > 0 ? health(percent) : `meta ${TARGET}%`}</small></div>
        <div><dt>Utilidad</dt><dd>{fmt(price / VAT - cost)}</dd><small>por platillo, sin IVA</small></div>
        {cost > 0 && <div><dt>Precio ideal</dt><dd>{fmt(idealPrice(cost))}</dd><small>para llegar a {TARGET}%</small></div>}
      </dl>}
      <div className="pos-inline-form">
        <button
          type="button"
          className="pos-btn pos-btn-primary"
          disabled={busy || !valid}
          onClick={() => onSave(optionId || null, lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })))}
        >
          Guardar receta
        </button>
        {!valid && <span className="pos-hint is-warn">Revisa que cada renglón tenga insumo y cantidad, sin repetir insumos.</span>}
      </div>
    </div>
  )
}

function SupplyRow({ item, busy, onSave }: { item: Supply; busy: boolean; onSave: (payload: Partial<{ name: string; unit: SupplyUnit; cost: number }>) => void }) {
  const [name, setName] = useState(item.name)
  const [unit, setUnit] = useState<SupplyUnit>(item.unit)
  const [cost, setCost] = useState(item.cost.toFixed(2))
  const dirty = name.trim() !== item.name || unit !== item.unit || Number(cost) !== item.cost
  return (
    <li className="pos-cfg-row">
      <input aria-label="Nombre del insumo" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
      <select aria-label={`Unidad de ${item.name}`} value={unit} onChange={(event) => setUnit(event.target.value as SupplyUnit)}>
        {units.map((value) => (
          <option key={value} value={value}>por {unitLabels[value]}</option>
        ))}
      </select>
      <label className="pos-field">
        $
        <input aria-label={`Costo de ${item.name}`} type="number" min={0} step="0.01" inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} />
      </label>
      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !dirty || !name.trim() || cost === '' || Number(cost) < 0} onClick={() => onSave({ name: name.trim(), unit, cost: Number(cost) })}>
        Guardar
      </button>
    </li>
  )
}

// Con showCosts apagado quedan los insumos y las recetas, que usa el inventario; el costo y el margen son del plan Salón.
export function CostingPanel({ token, businessId, showCosts = true, costsPlan = '' }: { token: string; businessId: string; showCosts?: boolean; costsPlan?: string }) {
  const [data, setData] = useState<Costing | null>(null)
  const [view, setView] = useState<'products' | 'supplies'>('products')
  const [filter, setFilter] = useState<'all' | 'with' | 'without' | 'bad'>(showCosts ? 'with' : 'all')
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setData(await posApi.costing(token, businessId))
  }, [token, businessId])

  useEffect(() => {
    let cancelled = false
    posApi
      .costing(token, businessId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el costeo')
      })
    return () => {
      cancelled = true
    }
  }, [token, businessId])

  async function act<T>(action: () => Promise<T>, done: string): Promise<T | null> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await action()
      await load()
      setNotice(done)
      return result
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
      return null
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <p className="pos-hint">{error || 'Cargando…'}</p>

  const needle = query.trim().toLowerCase()
  const costed = data.products.filter((product) => product.cost !== null)
  const average = costed.length ? costed.reduce((sum, product) => sum + foodCost(Number(product.cost), product.price), 0) / costed.length : 0
  const shown = data.products.filter((product) => {
    if (needle && !product.name.toLowerCase().includes(needle) && !product.category.toLowerCase().includes(needle)) return false
    if (filter === 'with') return product.cost !== null
    if (filter === 'without') return product.cost === null
    if (filter === 'bad') return product.cost !== null && foodCost(Number(product.cost), product.price) > TARGET + 5
    return true
  })
  const count = (test: (percent: number) => boolean) => costed.filter((product) => test(foodCost(Number(product.cost), product.price))).length

  return (
    <section className="pos-cfg-print pos-costing">
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <Toast text={notice} onDone={() => setNotice('')} />
      <div className="pos-inline-form">
        <button type="button" className={`pos-tab${view === 'products' ? ' is-active' : ''}`} aria-pressed={view === 'products'} onClick={() => setView('products')}>Platillos</button>
        <button type="button" className={`pos-tab${view === 'supplies' ? ' is-active' : ''}`} aria-pressed={view === 'supplies'} onClick={() => setView('supplies')}>Insumos ({data.items.length})</button>
      </div>

      {view === 'products' && (
        <>
          {!showCosts && <p className="pos-hint">Con la receta de cada platillo, el inventario baja solo con cada venta. Llevas {costed.length} de {data.products.length} productos con receta. El costo y el margen de cada platillo se ven desde el plan {costsPlan || 'Salón'}. <Link to="/pos/plan">Ver planes</Link></p>}
          {showCosts && <dl className="pos-mine-nums">
            <div><dt>Con receta</dt><dd>{costed.length}</dd><small>de {data.products.length} productos</small></div>
            <div><dt>Food cost promedio</dt><dd>{costed.length ? `${average.toFixed(1)}%` : 'Sin datos'}</dd><small>meta {TARGET}%, sobre precio sin IVA</small></div>
            <div><dt>Saludables</dt><dd>{count((percent) => percent <= TARGET)}</dd><small>hasta {TARGET}%</small></div>
            <div><dt>A revisar</dt><dd>{count((percent) => percent > TARGET && percent <= TARGET + 5)}</dd><small>de {TARGET} a {TARGET + 5}%</small></div>
            <div><dt>Deficitarios</dt><dd>{count((percent) => percent > TARGET + 5)}</dd><small>más de {TARGET + 5}%</small></div>
          </dl>}
          <div className="pos-inline-form">
            <input aria-label="Buscar platillo" placeholder="Buscar platillo o categoría" value={query} onChange={(event) => setQuery(event.target.value)} />
            {([['with', 'Con receta'], ['bad', 'Deficitarios'], ['without', 'Sin receta'], ['all', 'Todos']] as const).filter(([value]) => showCosts || value !== 'bad').map(([value, label]) => (
              <button key={value} type="button" className={`pos-btn${filter === value ? ' is-active' : ''}`} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
            ))}
          </div>
          <ul className="pos-mod-list">
            {!shown.length && <li className="pos-hint">Ningún platillo coincide.</li>}
            {shown.map((product) => {
              const cost = product.cost === null ? null : Number(product.cost)
              const percent = cost === null ? null : foodCost(cost, product.price)
              return (
                <li key={product.id} className="pos-cfg-card">
                  <div className="pos-cost-head">
                    <span className="pos-staff-name">
                      <strong>{product.name}</strong>
                      <span className="pos-hint">{product.category}{product.active ? '' : ', oculto'}{product.variants.length ? `, ${product.variants.length} variante con receta` : ''}</span>
                    </span>
                    <span className="q-mono">{fmt(product.price)}</span>
                    <span className="q-mono">{cost === null ? 'Sin receta' : showCosts ? fmt(cost) : 'Con receta'}</span>
                    <span>{percent === null || !showCosts ? '' : <span className={`pos-chip ${healthClass(percent)}`}>{percent.toFixed(1)}% {health(percent)}</span>}</span>
                    <button type="button" className="pos-btn" onClick={() => setOpenId(openId === product.id ? '' : product.id)}>{openId === product.id ? 'Cerrar' : cost === null ? 'Crear receta' : 'Ver receta'}</button>
                  </div>
                  {openId === product.id && (
                    <RecipeEditor
                      key={`${product.id}-${product.lines.length}-${product.variants.length}`}
                      product={product}
                      items={data.items}
                      showCosts={showCosts}
                      busy={busy}
                      onSave={(optionId, lines) => act(() => posApi.saveRecipe(token, businessId, product.id, { optionId, lines }), 'Receta guardada')}
                      onNewSupply={async (payload) => (await act(() => posApi.createSupply(token, businessId, payload), 'Insumo creado'))?.item || null}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {view === 'supplies' && (
        <div className="pos-cfg-card">
          <h3>Insumos</h3>
          <p className="pos-hint">{showCosts ? 'Al cambiar el costo de un insumo se actualiza el costo de todos los platillos que lo llevan.' : 'El costo es lo que pagas por cada unidad del insumo.'} Son los mismos insumos del inventario.</p>
          <NewSupplyForm busy={busy} onCreate={async (payload) => (await act(() => posApi.createSupply(token, businessId, payload), 'Insumo agregado'))?.item || null} />
          <input aria-label="Buscar insumo" placeholder="Buscar insumo" value={query} onChange={(event) => setQuery(event.target.value)} />
          <ul className="pos-cfg-rows">
            {data.items.filter((item) => !needle || item.name.toLowerCase().includes(needle)).map((item) => (
              <SupplyRow key={`${item.id}-${item.name}-${item.unit}-${item.cost}`} item={item} busy={busy} onSave={(payload) => act(() => posApi.patchSupply(token, businessId, item.id, payload), 'Insumo guardado')} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
