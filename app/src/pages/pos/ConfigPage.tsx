import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { AdminCategory, AdminConfig, AdminProduct, AdminStation } from '../../lib/posApi'
import { useAuth } from '../../state/auth'
import './pos.css'

const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']

type Save = (action: () => Promise<unknown>, done?: string) => Promise<void>

function ProductRow({ product, busy, onSave }: { product: AdminProduct; busy: boolean; onSave: (payload: { name?: string; price?: number; active?: boolean }) => void }) {
  const [name, setName] = useState(product.name)
  const [price, setPrice] = useState(Number(product.price).toFixed(2))
  const dirty = name.trim() !== product.name || Number(price) !== Number(product.price)
  const valid = name.trim().length > 0 && price !== '' && Number(price) >= 0

  return (
    <li className={`pos-cfg-row${product.active ? '' : ' is-off'}`}>
      <input aria-label="Nombre del producto" value={name} onChange={(event) => setName(event.target.value)} />
      <label className="pos-field">
        <span className="pos-sr">Precio</span>
        $
        <input type="number" min={0} step="0.01" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
      </label>
      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !dirty || !valid} onClick={() => onSave({ name: name.trim(), price: Number(price) })}>
        Guardar
      </button>
      <button type="button" className="pos-btn" disabled={busy} onClick={() => onSave({ active: !product.active })}>
        {product.active ? 'Ocultar' : 'Mostrar'}
      </button>
    </li>
  )
}

function StationCard({ station, categories, busy, onSave }: {
  station: AdminStation
  categories: AdminCategory[]
  busy: boolean
  onSave: (payload: { name?: string; warnAfterMin?: number; lateAfterMin?: number; active?: boolean; categoryIds?: string[] }) => void
}) {
  const [name, setName] = useState(station.name)
  const [warn, setWarn] = useState(station.warnAfterMin)
  const [late, setLate] = useState(station.lateAfterMin)
  const [selected, setSelected] = useState<string[]>(station.categories.map((item) => item.categoryId))
  const valid = name.trim().length > 0 && warn >= 1 && late > warn

  function toggle(categoryId: string) {
    setSelected((previous) => (previous.includes(categoryId) ? previous.filter((value) => value !== categoryId) : [...previous, categoryId]))
  }

  return (
    <article className={`pos-cfg-card${station.active ? '' : ' is-off'}`}>
      <div className="pos-inline-form">
        <input aria-label="Nombre de la estación" value={name} onChange={(event) => setName(event.target.value)} />
        <span className="pos-hint">{station.kind === 'DESPACHO' ? 'Despacho' : 'Producción'}</span>
      </div>
      <div className="pos-inline-form">
        <label className="pos-field">
          Por vencer a los
          <input type="number" min={1} max={240} value={warn} onChange={(event) => setWarn(Number(event.target.value))} />
          min
        </label>
        <label className="pos-field">
          Atrasada a los
          <input type="number" min={1} max={240} value={late} onChange={(event) => setLate(Number(event.target.value))} />
          min
        </label>
      </div>
      {!valid && <p className="pos-hint is-warn">El atraso debe ser mayor que el aviso.</p>}
      {station.kind === 'PRODUCCION' && (
        <fieldset className="pos-group">
          <legend>Categorías que prepara</legend>
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              aria-pressed={selected.includes(category.id)}
              className={`pos-tab${selected.includes(category.id) ? ' is-active' : ''}`}
              onClick={() => toggle(category.id)}
            >
              {category.name}
            </button>
          ))}
        </fieldset>
      )}
      <div className="pos-actions">
        <button
          type="button"
          className="pos-btn pos-btn-primary"
          disabled={busy || !valid}
          onClick={() => onSave({ name: name.trim(), warnAfterMin: warn, lateAfterMin: late, ...(station.kind === 'PRODUCCION' ? { categoryIds: selected } : {}) })}
        >
          Guardar estación
        </button>
        <button type="button" className="pos-btn" disabled={busy} onClick={() => onSave({ active: !station.active })}>
          {station.active ? 'Desactivar' : 'Activar'}
        </button>
      </div>
    </article>
  )
}

export function ConfigPage() {
  const { token, memberships } = useAuth()
  const locations = useMemo(
    () =>
      memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name, role: membership.role })),
      ),
    [memberships],
  )
  const [locationId, setLocationId] = useState('')
  const location = locations.find((item) => item.id === locationId) || locations[0]
  const canManage = Boolean(location && managerRoles.includes(location.role))

  const [config, setConfig] = useState<AdminConfig | null>(null)
  const [tab, setTab] = useState<'menu' | 'stations'>('menu')
  const [categoryId, setCategoryId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [newProduct, setNewProduct] = useState({ name: '', price: '' })
  const [newStation, setNewStation] = useState<{ name: string; kind: 'PRODUCCION' | 'DESPACHO' }>({ name: '', kind: 'PRODUCCION' })

  const currentLocationId = location?.id || ''
  const load = useCallback(async () => {
    if (!token || !currentLocationId) return
    setConfig(await posApi.adminConfig(token, currentLocationId))
  }, [token, currentLocationId])

  useEffect(() => {
    if (!canManage) return
    load().catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo cargar la configuración'))
  }, [load, canManage])

  const save: Save = async (action, done = 'Guardado') => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await load()
      setNotice(done)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  if (!locations.length || !token) {
    return (
      <div className="pos-shell">
        <p className="pos-empty">Tu usuario aún no tiene una sucursal asignada.</p>
      </div>
    )
  }
  if (!canManage) {
    return (
      <div className="pos-shell">
        <p className="pos-empty">La configuración solo está disponible para gerentes, administradores y dueños.</p>
        <Link to="/pos" className="pos-btn pos-btn-link">Volver a sala</Link>
      </div>
    )
  }

  const categories = config?.categories || []
  const category = categories.find((item) => item.id === categoryId) || categories[0]
  const stations = config?.stations || []
  const businessId = config?.businessId || ''
  // Categorías activas que ninguna estación de producción activa prepara.
  const routed = new Set(stations.filter((item) => item.active && item.kind === 'PRODUCCION').flatMap((item) => item.categories.map((link) => link.categoryId)))
  const unrouted = categories.filter((item) => item.active && !routed.has(item.id))

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/app" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <nav className="pos-nav" aria-label="Secciones del punto de venta">
          <Link to="/pos" className="pos-nav-item">Sala</Link>
          <Link to="/pos/monitor" className="pos-nav-item">Cocina</Link>
          <Link to="/pos/ventas" className="pos-nav-item">Ventas</Link>
          <span className="pos-nav-item is-current" aria-current="page">Configuración</span>
        </nav>
        <div className="pos-tabs">
          <button type="button" className={`pos-tab${tab === 'menu' ? ' is-active' : ''}`} onClick={() => setTab('menu')}>Menú</button>
          <button type="button" className={`pos-tab${tab === 'stations' ? ' is-active' : ''}`} onClick={() => setTab('stations')}>Estaciones</button>
        </div>
        <div className="pos-top-actions">
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select value={location.id} onChange={(event) => { setLocationId(event.target.value); setCategoryId(''); setConfig(null) }}>
                {locations.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </header>

      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {notice && <p className="pos-alert" role="status">{notice}</p>}
      {unrouted.length > 0 && (
        <p className="pos-alert pos-alert-error" role="status">
          Sin estación asignada, no saldrán en ningún monitor: {unrouted.map((item) => item.name).join(', ')}
        </p>
      )}

      {tab === 'menu' && (
        <div className="pos-body">
          <section className="pos-card" aria-label="Categorías">
            <h2>Categorías</h2>
            <div className="pos-cfg-list">
              {categories.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`pos-cat${item.id === category?.id ? ' is-active' : ''}${item.active ? '' : ' is-off'}`}
                  onClick={() => setCategoryId(item.id)}
                >
                  {item.name} ({item.products.length})
                </button>
              ))}
            </div>
            <div className="pos-inline-form">
              <input aria-label="Nombre de la categoría nueva" placeholder="Categoría nueva" value={newCategory} onChange={(event) => setNewCategory(event.target.value)} />
              <button
                type="button"
                className="pos-btn"
                disabled={busy || !newCategory.trim()}
                onClick={() => save(async () => {
                  const created = await posApi.createCategory(token, businessId, newCategory.trim())
                  setNewCategory('')
                  setCategoryId(created.category.id)
                }, 'Categoría creada')}
              >
                Agregar
              </button>
            </div>
          </section>

          <section className="pos-main" aria-label="Productos">
            {!category && <p className="pos-empty">Crea la primera categoría para empezar a cargar productos.</p>}
            {category && (
              <>
                <div className="pos-panel-head">
                  <h2>{category.name}{category.active ? '' : ' (oculta)'}</h2>
                  <button
                    type="button"
                    className="pos-btn"
                    disabled={busy}
                    onClick={() => save(() => posApi.patchCategory(token, businessId, category.id, { active: !category.active }))}
                  >
                    {category.active ? 'Ocultar categoría' : 'Mostrar categoría'}
                  </button>
                </div>
                <ul className="pos-cfg-rows">
                  {!category.products.length && <li className="pos-hint">Esta categoría aún no tiene productos.</li>}
                  {category.products.map((product) => (
                    <ProductRow
                      key={`${product.id}-${product.name}-${product.price}-${product.active}`}
                      product={product}
                      busy={busy}
                      onSave={(payload) => save(() => posApi.patchProduct(token, businessId, product.id, payload))}
                    />
                  ))}
                </ul>
                <div className="pos-inline-form">
                  <input aria-label="Nombre del producto nuevo" placeholder="Producto nuevo" value={newProduct.name} onChange={(event) => setNewProduct((previous) => ({ ...previous, name: event.target.value }))} />
                  <label className="pos-field">
                    <span className="pos-sr">Precio del producto nuevo</span>
                    $
                    <input type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={newProduct.price} onChange={(event) => setNewProduct((previous) => ({ ...previous, price: event.target.value }))} />
                  </label>
                  <button
                    type="button"
                    className="pos-btn pos-btn-primary"
                    disabled={busy || !newProduct.name.trim() || newProduct.price === '' || Number(newProduct.price) < 0}
                    onClick={() => save(async () => {
                      await posApi.createProduct(token, businessId, { categoryId: category.id, name: newProduct.name.trim(), price: Number(newProduct.price) })
                      setNewProduct({ name: '', price: '' })
                    }, 'Producto agregado')}
                  >
                    Agregar producto
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {tab === 'stations' && (
        <div className="pos-cfg-stations">
          {stations.map((station) => (
            <StationCard
              key={`${station.id}-${station.name}-${station.warnAfterMin}-${station.lateAfterMin}-${station.active}-${station.categories.length}`}
              station={station}
              categories={categories.filter((item) => item.active)}
              busy={busy}
              onSave={(payload) => save(() => posApi.patchStation(token, station.id, payload))}
            />
          ))}
          <article className="pos-cfg-card">
            <h3>Estación nueva</h3>
            <div className="pos-inline-form">
              <input aria-label="Nombre de la estación nueva" placeholder="Ej. Cocina fría" value={newStation.name} onChange={(event) => setNewStation((previous) => ({ ...previous, name: event.target.value }))} />
              <select aria-label="Tipo de estación" value={newStation.kind} onChange={(event) => setNewStation((previous) => ({ ...previous, kind: event.target.value as 'PRODUCCION' | 'DESPACHO' }))}>
                <option value="PRODUCCION">Producción</option>
                <option value="DESPACHO">Despacho</option>
              </select>
              <button
                type="button"
                className="pos-btn pos-btn-primary"
                disabled={busy || !newStation.name.trim()}
                onClick={() => save(async () => {
                  await posApi.createStation(token, location.id, { name: newStation.name.trim(), kind: newStation.kind })
                  setNewStation({ name: '', kind: 'PRODUCCION' })
                }, 'Estación creada')}
              >
                Agregar estación
              </button>
            </div>
            <p className="pos-hint">Producción prepara platillos o bebidas. Despacho junta lo que ya está listo antes de salir.</p>
          </article>
        </div>
      )}
    </div>
  )
}
