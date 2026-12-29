import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { changePassword } from '../../lib/api'
import type { AdminCategory, AdminConfig, AdminProduct, AdminStation, ModifierGroup, PrintSettings, StaffMember } from '../../lib/posApi'
import { TicketFooter, TicketHeader, TicketStyle } from './ticket'
import { PrintersPanel } from './PrintersPanel'
import { PlanLock } from './PlanLock'
import { usePlanLock } from '../../lib/plan'
import { FiscalPanel } from './FiscalPanel'
import { CustomersPanel } from './CustomersPanel'
import { PosNav } from './PosNav'
import { ModifiersPanel } from './ModifiersPanel'
import { CostingPanel } from './CostingPanel'
import { InventoryPanel } from './InventoryPanel'
import { MenuImport } from './MenuImport'
import { getPosStaff } from '../../lib/posStaff'
import { useAuth } from '../../state/auth'
import { Toast } from './Toast'
import { usePosLocationId } from '../../lib/posLocation'
import { canSetupRole } from '../../lib/posLocation'
import './pos.css'

const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']

type Save = (action: () => Promise<unknown>, done?: string) => Promise<void>

function ProductRow({ product, groups, busy, onSave, categories, onMove, onRemove }: {
  product: AdminProduct
  groups: ModifierGroup[]
  busy: boolean
  onSave: (payload: { name?: string; price?: number; active?: boolean; categoryId?: string; modifierGroupIds?: string[]; days?: number[] }) => void
  categories: AdminCategory[]
  onMove: (step: -1 | 1) => void
  onRemove: () => void
}) {
  const [more, setMore] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [dayPicking, setDayPicking] = useState(false)
  const days = product.days || []
  const [choosing, setChoosing] = useState(false)
  const [filter, setFilter] = useState('')
  const current = product.modifierGroups.map((entry) => entry.groupId)
  const [chosen, setChosen] = useState<string[]>(current)
  const needle = filter.trim().toLowerCase()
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
      <button type="button" className="pos-btn" aria-expanded={choosing} onClick={() => { setChoosing(!choosing); setChosen(current); setFilter('') }}>
        Opciones ({current.length})
      </button>
      <button type="button" className="pos-btn" aria-expanded={dayPicking} onClick={() => setDayPicking(!dayPicking)}>
        {days.length ? [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => dayNames[day]).join(', ') : 'Todos los días'}
      </button>
      {dayPicking && (
        <div className="pos-mod-choose">
          <span className="pos-hint">Días en que se vende. Sin marcar ninguno, se vende todos los días.</span>
          <div className="pos-inline-form">
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <button
                key={day}
                type="button"
                className={`pos-btn${days.includes(day) ? ' is-active' : ''}`}
                aria-pressed={days.includes(day)}
                disabled={busy}
                onClick={() => onSave({ days: days.includes(day) ? days.filter((value) => value !== day) : [...days, day] })}
              >
                {dayNames[day]}
              </button>
            ))}
            <button type="button" className="pos-btn" onClick={() => setDayPicking(false)}>Cerrar</button>
          </div>
        </div>
      )}
      {choosing && (
        <div className="pos-mod-choose">
          <input aria-label="Buscar grupo de opciones" placeholder="Buscar grupo" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <ul>
            {[...groups]
              .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)) || a.name.localeCompare(b.name, 'es'))
              .filter((group) => !needle || group.name.toLowerCase().includes(needle))
              .map((group) => (
                <li key={group.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={chosen.includes(group.id)}
                      onChange={(event) => setChosen(event.target.checked ? [...chosen, group.id] : chosen.filter((id) => id !== group.id))}
                    />
                    <span>
                      <strong>{group.name}</strong>
                      <small>{group.options.map((option) => option.name).join(', ')}</small>
                    </span>
                  </label>
                </li>
              ))}
          </ul>
          <div className="pos-inline-form">
            <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => onSave({ modifierGroupIds: chosen })}>Guardar opciones</button>
            <button type="button" className="pos-btn" onClick={() => setChoosing(false)}>Cerrar</button>
          </div>
        </div>
      )}
      <button type="button" className="pos-btn" aria-expanded={more} onClick={() => { setMore(!more); setRemoving(false) }}>Más</button>
      {more && (
        <div className="pos-mod-choose">
          <div className="pos-inline-form">
            <button type="button" className="pos-btn" disabled={busy} onClick={() => onMove(-1)}>Subir</button>
            <button type="button" className="pos-btn" disabled={busy} onClick={() => onMove(1)}>Bajar</button>
            <select aria-label={`Mover ${product.name} a otra categoría`} disabled={busy} value="" onChange={(event) => event.target.value && onSave({ categoryId: event.target.value })}>
              <option value="">Mover a otra categoría</option>
              {categories.filter((item) => item.id !== product.categoryId).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            {!removing && <button type="button" className="pos-link" onClick={() => setRemoving(true)}>Eliminar producto</button>}
            {removing && (
              <>
                <span className="pos-hint is-warn">Sale del menú para siempre. Las ventas pasadas se conservan.</span>
                <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={onRemove}>Sí, eliminar</button>
                <button type="button" className="pos-btn" onClick={() => setRemoving(false)}>No</button>
              </>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

// Mueve un id un lugar hacia arriba o hacia abajo dentro de la lista.
function shifted(ids: string[], id: string, step: -1 | 1) {
  const from = ids.indexOf(id)
  const to = from + step
  if (from < 0 || to < 0 || to >= ids.length) return ids
  const next = [...ids]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

function CategoryTools({ name, index, count, empty, busy, onRename, onMove, onRemove }: {
  name: string
  index: number
  count: number
  empty: boolean
  busy: boolean
  onRename: (name: string) => void
  onMove: (step: -1 | 1) => void
  onRemove: () => void
}) {
  const [value, setValue] = useState(name)
  const [removing, setRemoving] = useState(false)
  return (
    <div className="pos-inline-form">
      <input aria-label="Nombre de la categoría" maxLength={60} value={value} onChange={(event) => setValue(event.target.value)} />
      <button type="button" className="pos-btn" disabled={busy || !value.trim() || value.trim() === name} onClick={() => onRename(value.trim())}>Renombrar</button>
      <button type="button" className="pos-btn" disabled={busy || index <= 0} onClick={() => onMove(-1)}>Subir categoría</button>
      <button type="button" className="pos-btn" disabled={busy || index >= count - 1} onClick={() => onMove(1)}>Bajar categoría</button>
      {empty && !removing && <button type="button" className="pos-link" onClick={() => setRemoving(true)}>Eliminar categoría</button>}
      {empty && removing && (
        <>
          <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={onRemove}>Sí, eliminar</button>
          <button type="button" className="pos-btn" onClick={() => setRemoving(false)}>No</button>
        </>
      )}
    </div>
  )
}

const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

const parseTips = (text: string) =>
  [...new Set(text.split(',').map((part) => Math.round(Number(part.trim()))).filter((value) => value >= 1 && value <= 50))].sort((a, b) => a - b).slice(0, 4)

// Áreas del equipo. Gerente y Administración autorizan descuentos y cancelaciones con su PIN.
const staffAreas = ['Mesas', 'Cocina', 'Barra', 'Gerente', 'Administración']
const managerAreas = ['Gerente', 'Administración']
// Quien se dio de alta antes de que hubiera áreas se acomoda por lo que ya se sabe de él.
const areaOf = (member: StaffMember) => (staffAreas.includes(member.position) ? member.position : member.posManager ? 'Gerente' : member.hasPin ? 'Mesas' : 'Cocina')

function StaffRow({ member, busy, canSetup, onSave, onRemove }: { member: StaffMember; busy: boolean; canSetup: boolean; onSave: (payload: { pin?: string | null; posManager?: boolean; position?: string; houseAccount?: boolean; canCharge?: boolean }, done: string) => void; onRemove: () => void }) {
  const [pin, setPin] = useState('')
  const [confirming, setConfirming] = useState(false)
  // La fila muestra lo esencial; lo demás se abre al tocar Editar.
  const [open, setOpen] = useState(false)
  // Quien autoriza, cobra o tiene cuenta de la casa solo lo cambia un dueño o administrador.
  const locked = !canSetup && Boolean(member.posManager || member.canCharge || member.houseAccount)
  return (
    <li className="pos-cfg-row pos-staff-row">
      <span className="pos-staff-name">
        <strong>{member.name}</strong>
        <span className="pos-hint">{areaOf(member)}{managerAreas.includes(areaOf(member)) ? ', puede autorizar' : ''}{member.hasPin ? (member.canCharge ? ', puede cobrar' : ', no cobra: solo imprime la cuenta') : ''}{member.houseAccount ? ', cuenta de la casa al 100%' : ''}</span>
      </span>
      <span className={`pos-chip${member.hasPin ? ' is-listo' : ''}`}>{member.hasPin ? 'Con PIN' : 'Sin PIN'}</span>
      {locked ? (
        <span className="pos-hint">Lo cambia un dueño o administrador</span>
      ) : (
        <button type="button" className="pos-btn" aria-expanded={open} onClick={() => { setOpen(!open); setConfirming(false) }}>{open ? 'Cerrar' : 'Editar'}</button>
      )}
      {open && !locked && (
      <div className="pos-staff-card">
      <input
        aria-label={`PIN nuevo para ${member.name}`}
        placeholder="PIN nuevo"
        inputMode="numeric"
        maxLength={4}
        value={pin}
        onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
      />
      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || pin.length !== 4} onClick={() => { onSave({ pin }, 'PIN guardado'); setPin('') }}>
        Guardar PIN
      </button>
      <select aria-label={`Área de ${member.name}`} disabled={busy} value={areaOf(member)} onChange={(event) => onSave({ position: event.target.value }, `${member.name} ahora es de ${event.target.value}`)}>
        {staffAreas.filter((area) => canSetup || !managerAreas.includes(area)).map((area) => (
          <option key={area} value={area}>{area}</option>
        ))}
      </select>
      {canSetup && member.hasPin && (
        <button
          type="button"
          className={`pos-tab${member.canCharge ? ' is-active' : ''}`}
          aria-pressed={Boolean(member.canCharge)}
          disabled={busy}
          title="Sin esto, con su PIN solo imprime la cuenta y la cobra la caja"
          onClick={() => onSave({ canCharge: !member.canCharge }, member.canCharge ? `${member.name} ya no cobra: solo imprime la cuenta` : `${member.name} ya puede cobrar con su PIN`)}
        >
          Puede cobrar
        </button>
      )}
      {canSetup && (
      <button
        type="button"
        className={`pos-tab${member.houseAccount ? ' is-active' : ''}`}
        aria-pressed={Boolean(member.houseAccount)}
        disabled={busy}
        title="Todo lo que se le comande va al 100% de descuento, siempre"
        onClick={() => onSave({ houseAccount: !member.houseAccount }, member.houseAccount ? `${member.name} vuelve a la regla normal de empleados` : `Lo que se comande a nombre de ${member.name} va al 100% de descuento`)}
      >
        Cuenta de la casa 100%
      </button>
      )}
      {member.hasPin && (
        <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => onSave({ pin: null }, 'PIN eliminado')}>
          Quitar PIN
        </button>
      )}
      {!confirming && (
        <button type="button" className="pos-link" disabled={busy} onClick={() => setConfirming(true)}>Eliminar</button>
      )}
      {confirming && (
        <span className="pos-inline-form">
          <span className="pos-hint is-warn">Se da de baja también en Nómina. Sus ventas se conservan.</span>
          <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => { setConfirming(false); onRemove() }}>Sí, eliminar a {member.name}</button>
          <button type="button" className="pos-btn" onClick={() => setConfirming(false)}>No</button>
        </span>
      )}
      </div>
      )}
    </li>
  )
}

// Cuentas comunes: grupos que consumen a crédito durante la semana, como un negocio vecino.
const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] || char)

// Stickers para las mesas: un código QR por mesa que abre el menú ya sabiendo qué mesa es.
function TableQrCard({ token, locationId, place }: { token: string; locationId: string; place: string }) {
  const storageKey = `quadre_menu_url_${locationId}`
  const [url, setUrl] = useState(() => {
    try {
      return window.localStorage.getItem(storageKey) || ''
    } catch {
      return ''
    }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clean = url.trim()
  const valid = /^https?:\/\/[^\s]+\.[^\s]+$/.test(clean)

  async function print() {
    setBusy(true)
    setError('')
    // La ventana se abre con el toque; se llena cuando están listos los códigos.
    const sheet = window.open('', '_blank')
    try {
      try {
        window.localStorage.setItem(storageKey, clean)
      } catch {
        // Sin almacenamiento solo no se recuerda la dirección.
      }
      const QRCode = await import('qrcode')
      const floor = await posApi.floor(token, locationId)
      const tables = floor.areas.flatMap((area) => area.tables.map((table) => ({ id: table.id, name: table.name, area: area.name })))
      if (!tables.length) throw new Error('Todavía no hay mesas en el mapa')
      const cards = await Promise.all(
        tables.map(async (table) => {
          const link = `${clean}${clean.includes('?') ? '&' : '?'}mesa=${encodeURIComponent(table.id)}&n=${encodeURIComponent(table.name)}`
          const svg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
          return `<article><p class="place">${escapeHtml(place)}</p>${svg}<h2>${escapeHtml(table.name)}</h2><p>Escanea para ver el menú y pedir desde tu mesa</p><small>${escapeHtml(table.area)}</small></article>`
        }),
      )
      if (!sheet) throw new Error('El navegador bloqueó la ventana. Permite ventanas emergentes para Quadre e inténtalo otra vez.')
      sheet.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Códigos QR de las mesas</title><style>
        *{box-sizing:border-box}body{margin:0;padding:8mm;font-family:Arial,Helvetica,sans-serif;color:#111}
        main{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}
        article{border:1.5px dashed #999;border-radius:4mm;padding:5mm;text-align:center;break-inside:avoid}
        article svg{width:100%;max-width:48mm;height:auto}
        h2{margin:2mm 0 1mm;font-size:22pt}p{margin:0;font-size:10pt}.place{font-weight:700;margin-bottom:2mm}small{color:#666;font-size:8pt}
        .tip{margin:0 0 6mm;font-size:10pt}@media print{.tip{display:none}@page{margin:8mm}body{padding:0}}
      </style></head><body><p class="tip">Imprime en papel adhesivo o en hoja normal para enmicar. Recorta por la línea punteada.</p><main>${cards.join('')}</main><script>window.onload=function(){window.print()}</script></body></html>`)
      sheet.document.close()
    } catch (caught) {
      if (sheet) sheet.close()
      setError(caught instanceof Error ? caught.message : 'No se pudieron armar los códigos')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Códigos QR de las mesas">
      <h3>Códigos QR de las mesas</h3>
      <p className="pos-hint">Un sticker por mesa. El cliente lo escanea, ve tu menú y pide desde su celular; el pedido le llega al mesero para aceptarlo. Usa la misma llave de los pedidos del menú web.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <label className="pos-field">
        Dirección de tu menú en internet
        <input aria-label="Dirección de tu menú en internet" type="url" inputMode="url" placeholder="https://tumenu.com" value={url} onChange={(event) => setUrl(event.target.value)} />
      </label>
      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !valid} onClick={print}>
        {busy ? 'Armando los códigos…' : 'Imprimir stickers de todas las mesas'}
      </button>
      <p className="pos-hint">Si cambias el nombre de una mesa, vuelve a imprimir su sticker para que diga el nombre nuevo. El código sigue sirviendo.</p>
    </section>
  )
}

// Resumen automático al cerrar el turno: Quadre lo manda a un flujo (n8n) que lo reenvía por WhatsApp.
function SummaryCard({ token, locationId }: { token: string; locationId: string }) {
  const [url, setUrl] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .summaryWebhook(token, locationId)
      .then((data) => {
        if (cancelled) return
        setUrl(data.url)
        setSaved(data.url)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  if (saved === null) return null

  async function act(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setSent('')
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Resumen al cerrar el turno">
      <h3>Resumen al cerrar el turno</h3>
      <p className="pos-hint">Cada vez que se cierra un turno, Quadre manda el resumen (venta, formas de pago, propinas, descuentos, gastos y si la caja cuadró) a la dirección que pongas aquí. Pega la dirección de producción del nodo Webhook de tu flujo de n8n, y el flujo te lo reenvía por WhatsApp.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <label className="pos-field">
        Dirección del flujo
        <input aria-label="Dirección del flujo" type="url" inputMode="url" placeholder="https://tu-n8n.com/webhook/cierre-de-turno" value={url} onChange={(event) => setUrl(event.target.value)} />
      </label>
      <div className="pos-inline-form">
        <button
          type="button"
          className="pos-btn pos-btn-primary"
          disabled={busy || url.trim() === saved}
          onClick={() => act(async () => {
            const data = await posApi.saveSummaryWebhook(token, locationId, url.trim())
            setUrl(data.url)
            setSaved(data.url)
          })}
        >
          {url.trim() === saved ? 'Guardado' : url.trim() ? 'Guardar dirección' : 'Dejar de mandarlo'}
        </button>
        <button
          type="button"
          className="pos-btn"
          disabled={busy || !saved || url.trim() !== saved}
          onClick={() => act(async () => {
            const data = await posApi.testSummaryWebhook(token, locationId)
            setSent(data.text)
          })}
        >
          Mandar una prueba
        </button>
      </div>
      {sent && (
        <>
          <p className="pos-hint">Prueba enviada. Esto es lo que recibió tu flujo en el campo "text":</p>
          <pre className="pos-summary-preview">{sent}</pre>
        </>
      )}
    </section>
  )
}

const weekDays = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
// Empieza en lunes, como la semana laboral.
const weekOrder = [1, 2, 3, 4, 5, 6, 0]

// Parte de sus propinas que cada mesero entrega a barra y cocina, por día.
// Descuento al personal: cuánto se rebaja a la cuenta de un empleado si la paga en la semana.
// Permiso para que la gerencia dé de alta productos nuevos.
function ManagerProductsCard({ token, businessId, initial }: { token: string; businessId: string; initial: boolean }) {
  const [enabled, setEnabled] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle(next: boolean) {
    setBusy(true)
    setError('')
    try {
      setEnabled((await posApi.setManagerProducts(token, businessId, next)).managerAddsProducts)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Permisos de la gerencia">
      <h2>Permisos de la gerencia</h2>
      <label className="pos-check">
        <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
        La gerencia puede agregar productos al menú
      </label>
      <p className="pos-hint">Con esto, quien tenga rol de gerente da de alta productos nuevos con su precio y categoría. Cambiar precios, renombrar o quitar productos sigue reservado a la administración. Cada alta queda en la bitácora.</p>
      {error && <p className="pos-error" role="alert">{error}</p>}
    </section>
  )
}

// Alta de un producto por la gerencia: solo nombre, precio y categoría.
function ManagerAddProduct({ token, businessId, categories, onAdded }: { token: string; businessId: string; categories: AdminCategory[]; onAdded: () => Promise<void> }) {
  const [categoryId, setCategoryId] = useState('')
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const amount = Number(price)
  const valid = Boolean(categoryId) && name.trim() !== '' && price.trim() !== '' && amount >= 0

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    setBusy(true)
    setError('')
    setDone('')
    try {
      await posApi.createProduct(token, businessId, { categoryId, name: name.trim(), price: amount })
      setDone(`${name.trim()} ya está en el menú.`)
      setName('')
      setPrice('')
      await onAdded()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo agregar')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Agregar producto">
      <h2>Agregar producto</h2>
      <p className="pos-hint">Da de alta un producto nuevo. Para cambiar el precio o el nombre de uno que ya existe, pídelo a la administración.</p>
      <form className="pos-inline-form" onSubmit={add}>
        <label className="pos-field">
          Categoría
          <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} required>
            <option value="">Elige una</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <label className="pos-field">
          Nombre
          <input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="pos-field">
          Precio
          <input type="number" min={0} step="0.5" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} required />
        </label>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid}>Agregar</button>
      </form>
      {error && <p className="pos-error" role="alert">{error}</p>}
      {done && <p className="pos-hint" role="status">{done}</p>}
    </section>
  )
}

function StaffDiscountCard({ token, locationId, initial }: { token: string; locationId: string; initial: number }) {
  const [text, setText] = useState(String(initial))
  const [saved, setSaved] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const percent = Number(text)
  const valid = text.trim() !== '' && Number.isInteger(percent) && percent >= 0 && percent <= 100

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    setBusy(true)
    setError('')
    setDone(false)
    try {
      const data = await posApi.setStaffDiscount(token, locationId, percent)
      setSaved(data.staffDiscountPct)
      setDone(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Descuento al personal">
      <h2>Descuento al personal</h2>
      <p className="pos-hint">Porcentaje que se descuenta a la cuenta de un empleado si la paga dentro de la semana. Las promociones y lo que pase de la semana se cobran completos. Hoy es {saved}%.</p>
      <form className="pos-inline-form" onSubmit={save}>
        <label className="pos-field">
          Descuento %
          <input type="number" min={0} max={100} step={1} inputMode="numeric" value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid || percent === saved}>Guardar</button>
      </form>
      {error && <p className="pos-error" role="alert">{error}</p>}
      {done && <p className="pos-hint" role="status">Guardado. Las cuentas de empleado abiertas ya usan {saved}%.</p>}
    </section>
  )
}

function TipShareCard({ token, locationId }: { token: string; locationId: string }) {
  const [days, setDays] = useState<string[] | null>(null)
  const [base, setBase] = useState<'PROPINAS' | 'VENTA'>('PROPINAS')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .tipShare(token, locationId)
      .then((data) => {
        if (cancelled) return
        setDays(data.days.map(String))
        setBase(data.base || 'PROPINAS')
        setSaved(`${data.base || 'PROPINAS'}:${data.days.join(',')}`)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  if (!days) return null
  const values = days.map((value) => Math.round(Number(value) * 100) / 100)
  const valid = days.every((value) => value.trim() !== '') && values.every((value) => Number.isFinite(value) && value >= 0 && value <= 100)
  const changed = `${base}:${values.join(',')}` !== saved
  const onSales = base === 'VENTA'
  const highest = valid ? Math.max(...values) : 0
  const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })

  return (
    <section className="pos-card" aria-label="Reparto de propinas">
      <h3>Reparto de propinas</h3>
      <p className="pos-hint">Cada mesero se queda sus propinas y entrega una parte a barra y cocina. Lo ve en "Mis ventas" y tú en Ventas, en Reporte y en Por mesero.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <label className="pos-field">
        El porcentaje se calcula sobre
        <select aria-label="Sobre qué se calcula el reparto" value={base} onChange={(event) => setBase(event.target.value === 'VENTA' ? 'VENTA' : 'PROPINAS')}>
          <option value="PROPINAS">Las propinas del mesero</option>
          <option value="VENTA">La venta del mesero</option>
        </select>
      </label>
      {valid && (
        <p className="pos-hint">
          {onSales
            ? `Con el porcentaje más alto, quien venda ${pesos.format(10000)} en el día entrega ${pesos.format((10000 * highest) / 100)}, tenga la propina que tenga. Acepta decimales, por ejemplo 2.5.`
            : `Con el porcentaje más alto, quien reciba ${pesos.format(1000)} de propina en el día entrega ${pesos.format((1000 * highest) / 100)}.`}
        </p>
      )}
      <div className="pos-inline-form">
        {weekOrder.map((day) => (
          <label key={day} className="pos-field">
            {weekDays[day]}
            <input
              aria-label={`Porcentaje del ${weekDays[day].toLowerCase()}`}
              type="number"
              min={0}
              max={100}
              step={0.5}
              inputMode="decimal"
              style={{ width: 72 }}
              value={days[day]}
              onChange={(event) => setDays(days.map((value, index) => (index === day ? event.target.value : value)))}
            />
            %
          </label>
        ))}
      </div>
      <button
        type="button"
        className="pos-btn pos-btn-primary"
        disabled={busy || !valid || !changed}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            const data = await posApi.saveTipShare(token, locationId, values, base)
            setSaved(`${data.base}:${data.days.join(',')}`)
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
          } finally {
            setBusy(false)
          }
        }}
      >
        {changed ? 'Guardar reparto' : 'Guardado'}
      </button>
    </section>
  )
}

function PasswordCard({ token, onChanged }: { token: string; onChanged: (token: string) => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    setDone(false)
    if (next.length < 8) return setError('La contraseña nueva debe tener al menos 8 caracteres')
    if (next !== again) return setError('Las dos contraseñas nuevas no coinciden')
    setBusy(true)
    setError('')
    try {
      const data = await changePassword(token, current, next)
      onChanged(data.token)
      setCurrent('')
      setNext('')
      setAgain('')
      setDone(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo cambiar la contraseña')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pos-card" aria-label="Tu contraseña">
      <h2>Tu contraseña</h2>
      <p className="pos-hint">Al cambiarla se cierra la sesión en los demás dispositivos. Este conserva la sesión.</p>
      <form className="pos-inline-form" onSubmit={save}>
        <input type="password" aria-label="Contraseña actual" placeholder="Contraseña actual" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
        <input type="password" aria-label="Contraseña nueva" placeholder="Nueva, 8 o más caracteres" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} />
        <input type="password" aria-label="Repite la contraseña nueva" placeholder="Repite la nueva" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !current || !next || !again}>Cambiar contraseña</button>
      </form>
      {error && <p className="pos-error" role="alert">{error}</p>}
      {done && <p className="pos-hint" role="status">Contraseña actualizada. Se cerró la sesión en los demás dispositivos.</p>}
    </section>
  )
}

function AccountsCard({ token, locationId }: { token: string; locationId: string }) {
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; discountPct?: number }>>([])
  const [name, setName] = useState('')
  const [percent, setPercent] = useState('10')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    posApi
      .accounts(token, locationId)
      .then((data) => {
        if (!cancelled) setAccounts(data.accounts)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, version])

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      setName('')
      setVersion((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pos-cfg-card">
      <h3>Cuentas comunes</h3>
      <p className="pos-hint">Para un grupo que consume durante la semana y paga en una sola cuenta. Cada una aparece como pestaña en Sala. Si paga dentro de la semana (lunes a domingo) lleva el descuento que le pongas aquí; lo que se pase de la semana se cobra completo.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <ul className="pos-cfg-rows">
        {!accounts.length && <li className="pos-hint">Aún no hay cuentas comunes.</li>}
        {accounts.map((account) => (
          <li key={account.id} className="pos-cfg-row">
            <strong>{account.name}</strong>
            <label className="pos-field">
              Descuento si paga en la semana
              <input
                key={`${account.id}-${account.discountPct}`}
                aria-label={`Descuento de ${account.name}`}
                type="number"
                min={0}
                max={100}
                step={1}
                inputMode="numeric"
                style={{ width: 80 }}
                defaultValue={account.discountPct ?? 10}
                disabled={busy}
                onBlur={(event) => {
                  const next = Math.round(Number(event.target.value))
                  if (Number.isFinite(next) && next >= 0 && next <= 100 && next !== (account.discountPct ?? 10)) act(() => posApi.updateAccount(token, locationId, account.id, next))
                }}
              />
              %
            </label>
            <button type="button" className="pos-link" disabled={busy} onClick={() => act(() => posApi.removeAccount(token, locationId, account.id))}>Quitar</button>
          </li>
        ))}
      </ul>
      <form className="pos-inline-form" onSubmit={(event) => { event.preventDefault(); if (name.trim().length >= 2) act(() => posApi.createAccount(token, locationId, name.trim(), Math.min(100, Math.max(0, Math.round(Number(percent) || 0))))) }}>
        <input aria-label="Nombre de la cuenta común" placeholder="Nombre, ej. Las Uñas" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
        <label className="pos-field">
          Descuento
          <input aria-label="Descuento de la cuenta nueva" type="number" min={0} max={100} step={1} inputMode="numeric" style={{ width: 80 }} value={percent} onChange={(event) => setPercent(event.target.value)} />
          %
        </label>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || name.trim().length < 2}>Agregar cuenta</button>
      </form>
    </div>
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

// La misma pantalla sirve a tres secciones del menú principal: Menú, Clientes y Configuración.
export function ConfigPage({ section = 'config' }: { section?: 'menu' | 'clientes' | 'config' }) {
  const { token, memberships, setToken } = useAuth()
  const locations = useMemo(
    () =>
      memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name, role: membership.role })),
      ),
    [memberships],
  )
  const [locationId, setLocationId] = usePosLocationId()
  const location = locations.find((item) => item.id === locationId) || locations[0]
  // Con un mesero identificado por PIN, sus permisos mandan sobre los de la cuenta.
  const staff = getPosStaff()
  // Administrar (ventas, corte, configuración, mapa) es solo de la cuenta; quien entra con PIN no.
  const canManage = !staff && Boolean(location && managerRoles.includes(location.role))

  const [config, setConfig] = useState<AdminConfig | null>(null)
  // La gerencia opera el equipo de piso; menú, estaciones, impresoras y reglas son de dueños y administradores.
  const canSetup = canSetupRole(location?.role)
  // Nombre del plan que muestra costo y margen, o null si este negocio ya lo tiene.
  const costsPlan = usePlanLock()('costeo')
  const [tab, setTab] = useState<'menu' | 'options' | 'costing' | 'inventory' | 'stations' | 'team' | 'customers' | 'print' | 'fiscal'>(section === 'menu' ? 'menu' : section === 'clientes' ? 'customers' : 'team')
  const [print, setPrint] = useState<PrintSettings | null>(null)
  const [tipsText, setTipsText] = useState('')
  const [team, setTeam] = useState<StaffMember[]>([])
  const [newMember, setNewMember] = useState({ name: '', pin: '', position: 'Mesas' })
  const [linkCode, setLinkCode] = useState<string | null>(null)
  const [confirmNewLink, setConfirmNewLink] = useState(false)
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
    const data = await posApi.adminConfig(token, currentLocationId)
    setConfig(data)
    setPrint(data.print)
    setTipsText(data.print.tips.join(', '))
    setTeam((await posApi.staffList(token, data.businessId)).staff)
    setLinkCode((await posApi.terminalLink(token, currentLocationId)).code)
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
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <PosNav current={section} />
        {section === 'menu' && canSetup && (
          <div className="pos-tabs">
            <button type="button" className={`pos-tab${tab === 'menu' ? ' is-active' : ''}`} onClick={() => setTab('menu')}>Productos</button>
            <button type="button" className={`pos-tab${tab === 'options' ? ' is-active' : ''}`} onClick={() => setTab('options')}>Opciones</button>
            <button type="button" className={`pos-tab${tab === 'costing' ? ' is-active' : ''}`} onClick={() => setTab('costing')}>{costsPlan ? 'Recetas' : 'Recetas y costeo'}</button>
            <button type="button" className={`pos-tab${tab === 'inventory' ? ' is-active' : ''}`} onClick={() => setTab('inventory')}>Inventario</button>
          </div>
        )}
        {section === 'config' && (
          <div className="pos-tabs">
            <button type="button" className={`pos-tab${tab === 'team' ? ' is-active' : ''}`} onClick={() => setTab('team')}>Equipo</button>
            {canSetup && <button type="button" className={`pos-tab${tab === 'stations' ? ' is-active' : ''}`} onClick={() => setTab('stations')}>Estaciones</button>}
            {canSetup && <button type="button" className={`pos-tab${tab === 'print' ? ' is-active' : ''}`} onClick={() => setTab('print')}>Impresión y pedidos web</button>}
            {canSetup && !getPosStaff() && <button type="button" className={`pos-tab${tab === 'fiscal' ? ' is-active' : ''}`} onClick={() => setTab('fiscal')}>Facturación</button>}
          </div>
        )}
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
      <Toast text={notice} onDone={() => setNotice('')} />
      {unrouted.length > 0 && (
        <p className="pos-alert pos-alert-error" role="status">
          Sin estación asignada, no saldrán en ningún monitor: {unrouted.map((item) => item.name).join(', ')}
        </p>
      )}

      {canSetup && tab === 'menu' && token && businessId && location && <MenuImport token={token} businessId={businessId} onDone={async () => setConfig(await posApi.adminConfig(token, location.id))} />}
      {canSetup && tab === 'menu' && (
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
                <CategoryTools
                  key={`${category.id}-${category.name}`}
                  name={category.name}
                  index={categories.findIndex((item) => item.id === category.id)}
                  count={categories.length}
                  empty={category.products.length === 0}
                  busy={busy}
                  onRename={(name) => save(() => posApi.patchCategory(token, businessId, category.id, { name }), 'Categoría renombrada')}
                  onMove={(step) => save(() => posApi.menuOrder(token, businessId, { categoryIds: shifted(categories.map((item) => item.id), category.id, step) }))}
                  onRemove={() => save(() => posApi.removeCategory(token, businessId, category.id), 'Categoría eliminada')}
                />
                <ul className="pos-cfg-rows">
                  {!category.products.length && <li className="pos-hint">Esta categoría aún no tiene productos.</li>}
                  {category.products.map((product) => (
                    <ProductRow
                      key={`${product.id}-${product.name}-${product.price}-${product.active}-${product.modifierGroups.map((entry) => entry.groupId).join()}-${(product.days || []).join()}`}
                      product={product}
                      groups={config?.modifierGroups || []}
                      busy={busy}
                      onSave={(payload) => save(() => posApi.patchProduct(token, businessId, product.id, payload))}
                      categories={categories}
                      onMove={(step) => save(() => posApi.menuOrder(token, businessId, { categoryId: category.id, productIds: shifted(category.products.map((item) => item.id), product.id, step) }))}
                      onRemove={() => save(() => posApi.removeProduct(token, businessId, product.id), 'Producto eliminado')}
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

      {tab === 'team' && (
        <section className="pos-main" aria-label="Equipo">
          <div className="pos-panel-head">
            <h2>Equipo y PIN</h2>
            <span className="pos-hint">En cuanto alguien tiene PIN, la sala pide PIN para entrar.</span>
          </div>
          <ul className="pos-cfg-rows">
            {!team.length && <li className="pos-hint">Aún no hay personal registrado. Agrega al primero abajo.</li>}
            {team.map((member) => (
              <StaffRow
                key={member.id}
                member={member}
                busy={busy}
                canSetup={canSetup}
                onSave={(payload, done) => save(() => posApi.staffPatch(token, businessId, member.id, payload), done)}
                onRemove={() => save(() => posApi.staffRemove(token, businessId, member.id), 'Eliminado del equipo')}
              />
            ))}
          </ul>
          <p className="pos-hint">Con PIN puede usar el punto de venta. Sin PIN (cocina, barra) solo queda en el equipo para tener su cuenta de empleado. Gerente y Administración necesitan PIN, porque son quienes autorizan descuentos y cancelaciones.</p>
          <div className="pos-inline-form">
            <input aria-label="Nombre de la persona nueva" placeholder="Nombre" value={newMember.name} onChange={(event) => setNewMember((previous) => ({ ...previous, name: event.target.value }))} />
            <input
              aria-label="PIN de la persona nueva"
              placeholder="PIN de 4 dígitos (opcional)"
              inputMode="numeric"
              maxLength={4}
              value={newMember.pin}
              onChange={(event) => setNewMember((previous) => ({ ...previous, pin: event.target.value.replace(/\D/g, '').slice(0, 4) }))}
            />
            <select aria-label="Área de la persona nueva" value={newMember.position} onChange={(event) => setNewMember((previous) => ({ ...previous, position: event.target.value }))}>
              {staffAreas.filter((area) => canSetup || !managerAreas.includes(area)).map((area) => (
                <option key={area} value={area}>{area}</option>
              ))}
            </select>
            <button
              type="button"
              className="pos-btn pos-btn-primary"
              disabled={busy || !newMember.name.trim() || (newMember.pin.length !== 4 && (newMember.pin.length > 0 || managerAreas.includes(newMember.position)))}
              onClick={() => save(async () => {
                await posApi.staffCreate(token, businessId, { name: newMember.name.trim(), ...(newMember.pin ? { pin: newMember.pin } : {}), position: newMember.position })
                setNewMember({ name: '', pin: '', position: 'Mesas' })
              }, 'Persona agregada')}
            >
              Agregar
            </button>
          </div>
          <p className="pos-hint">Un gerente entra a todas las mesas, da descuentos y cancela productos ya enviados a cocina. No ve ventas, corte ni configuración. El equipo es el mismo de Nómina.</p>

          <div className="pos-cfg-card">
            <h3>Enlace para meseros</h3>
            <p className="pos-hint">
              Lo abren en su celular y entran solo con su PIN, sin cuenta de Quadre. Sirve únicamente para {location.name}.
            </p>
            {linkCode && (
              <div className="pos-inline-form">
                <input aria-label="Enlace para meseros" readOnly value={`${window.location.origin}/m/${linkCode}`} onFocus={(event) => event.target.select()} />
                <button
                  type="button"
                  className="pos-btn pos-btn-primary"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(`${window.location.origin}/m/${linkCode}`)
                      .then(() => { setError(''); setNotice('Enlace copiado') })
                      .catch(() => setNotice('Selecciona el enlace y cópialo a mano'))
                  }}
                >
                  Copiar
                </button>
              </div>
            )}
            {!linkCode && (
              <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => save(() => posApi.newTerminalLink(token, location.id), 'Enlace creado')}>
                Crear enlace
              </button>
            )}
            {linkCode && !confirmNewLink && canSetup && (
              <button type="button" className="pos-link" onClick={() => setConfirmNewLink(true)}>Cambiar por un enlace nuevo</button>
            )}
            {linkCode && confirmNewLink && (
              <div className="pos-inline-form">
                <span className="pos-hint is-warn">El enlace actual dejará de funcionar para todos.</span>
                <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => { setConfirmNewLink(false); save(() => posApi.newTerminalLink(token, location.id), 'Enlace nuevo creado') }}>
                  Sí, cambiarlo
                </button>
                <button type="button" className="pos-btn" onClick={() => setConfirmNewLink(false)}>No</button>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === 'team' && token && !getPosStaff() && <PasswordCard token={token} onChanged={setToken} />}
      {tab === 'team' && canSetup && !getPosStaff() && (
        <section className="pos-card" aria-label="Cuentas con correo">
          <h2>Cuentas con correo y contraseña</h2>
          <p className="pos-hint">Para dar acceso de dueño, administrador o gerente a otra persona, o cambiarle la contraseña.</p>
          <Link to="/app" className="pos-btn">Abrir Equipo</Link>
        </section>
      )}
      {tab === 'team' && canSetup && token && location && <StaffDiscountCard key={`${location.id}-${config?.staffDiscountPct ?? ''}`} token={token} locationId={location.id} initial={config?.staffDiscountPct ?? 50} />}
      {tab === 'team' && canSetup && token && businessId && !getPosStaff() && <ManagerProductsCard key={`${businessId}-${config?.managerAddsProducts ? 1 : 0}`} token={token} businessId={businessId} initial={Boolean(config?.managerAddsProducts)} />}
      {tab === 'team' && canSetup && token && location && <AccountsCard token={token} locationId={location.id} />}
      {tab === 'team' && canSetup && token && location && <TipShareCard token={token} locationId={location.id} />}
      {!canSetup && section === 'menu' && !(config?.managerAddsProducts && !getPosStaff()) && <p className="pos-alert" role="status">El menú y los precios los cambia un dueño o administrador.</p>}
      {!canSetup && section === 'menu' && config?.managerAddsProducts && !getPosStaff() && token && businessId && (
        <ManagerAddProduct token={token} businessId={businessId} categories={categories.filter((category) => category.active !== false)} onAdded={async () => setConfig(await posApi.adminConfig(token, location.id))} />
      )}
      {tab === 'fiscal' && canSetup && token && location && <PlanLock feature="facturacion" name="La facturación electrónica"><FiscalPanel key={location.id} token={token} locationId={location.id} /></PlanLock>}
      {tab === 'print' && token && location && <PlanLock feature="menuWeb" name="El pedido desde la mesa"><TableQrCard token={token} locationId={location.id} place={location.name} /></PlanLock>}
      {tab === 'print' && token && location && <SummaryCard token={token} locationId={location.id} />}

      {canSetup && tab === 'options' && (
        <ModifiersPanel token={token} businessId={businessId} groups={config?.modifierGroups || []} categories={categories} busy={busy} save={save} />
      )}

      {canSetup && tab === 'costing' && businessId && <CostingPanel token={token} businessId={businessId} showCosts={!costsPlan} costsPlan={costsPlan || ''} />}
      {canSetup && tab === 'inventory' && token && location && <PlanLock feature="inventario" name="Inventario"><InventoryPanel token={token} locationId={location.id} businessId={businessId} /></PlanLock>}

      {tab === 'customers' && token && location && <PlanLock feature="clientes" name="El directorio de clientes"><CustomersPanel token={token} locationId={location.id} /></PlanLock>}

      {tab === 'print' && print && (
        <section className="pos-cfg-print">
          <PrintersPanel token={token} location={location} stations={stations} onStationsChanged={load} />
          <div className="pos-cfg-card">
            <h3>Cómo se ve la cuenta</h3>
            <p className="pos-hint">Aplica a todas las cuentas que se impriman en {location.name}.</p>
            <div className="pos-inline-form">
              <span className="pos-form-label">Papel</span>
              {([80, 58] as const).map((paper) => (
                <button key={paper} type="button" className={`pos-btn${print.paper === paper ? ' is-active' : ''}`} onClick={() => setPrint({ ...print, paper })}>
                  {paper} mm{paper === 80 ? ' (grande)' : ' (chica)'}
                </button>
              ))}
            </div>
            <div className="pos-inline-form">
              <span className="pos-form-label">Letra</span>
              {(['NORMAL', 'GRANDE'] as const).map((textSize) => (
                <button key={textSize} type="button" className={`pos-btn${print.textSize === textSize ? ' is-active' : ''}`} onClick={() => setPrint({ ...print, textSize })}>
                  {textSize === 'NORMAL' ? 'Normal' : 'Grande'}
                </button>
              ))}
            </div>
            <label className="pos-form-stack">
              Nombre que sale arriba
              <input maxLength={60} placeholder={location.name} value={print.title} onChange={(event) => setPrint({ ...print, title: event.target.value })} />
            </label>
            <label className="pos-form-stack">
              Encabezado, un renglón por línea
              <textarea rows={3} maxLength={400} placeholder={'Dirección\nTeléfono\nRFC'} value={print.header} onChange={(event) => setPrint({ ...print, header: event.target.value })} />
            </label>
            <label className="pos-form-stack">
              Propinas sugeridas en porcentaje, separadas por coma. Déjalo vacío para no sugerir.
              <input inputMode="numeric" placeholder="10, 15, 20" value={tipsText} onChange={(event) => setTipsText(event.target.value.replace(/[^0-9, ]/g, ''))} />
            </label>
            <label className="pos-form-stack">
              Mensaje al final, un renglón por línea
              <textarea rows={3} maxLength={400} value={print.footer} onChange={(event) => setPrint({ ...print, footer: event.target.value })} />
            </label>
            <div className="pos-inline-form">
              <button
                type="button"
                className="pos-btn pos-btn-primary"
                disabled={busy}
                onClick={() => save(() => posApi.savePrint(token, location.id, { ...print, tips: parseTips(tipsText) }), 'Impresión guardada')}
              >
                Guardar
              </button>
              <button type="button" className="pos-btn" onClick={() => window.print()}>Ver en el navegador</button>
            </div>
            <p className="pos-hint">
              El papel y la letra de aquí son para imprimir desde el navegador. En las impresoras de arriba, el papel es el de cada una y el resto se toma de aquí.
            </p>
          </div>
        </section>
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
      {print && (
        <section className="pos-print" aria-hidden="true">
          <TicketStyle print={print} />
          <TicketHeader print={print} place={location.name} />
          <p className="pos-print-center">Cuenta de prueba</p>
          <div className="pos-print-rule" />
          <div className="pos-print-row"><span>Mesa 1</span><span>Folio 0</span></div>
          <div className="pos-print-rule" />
          <div className="pos-print-row"><span>2 Producto de ejemplo</span><span>$240.00</span></div>
          <div className="pos-print-row"><span>1 Bebida de ejemplo</span><span>$45.00</span></div>
          <div className="pos-print-rule" />
          <div className="pos-print-row pos-print-total"><span>Total</span><span>$285.00</span></div>
          <div className="pos-print-rule" />
          <TicketFooter print={{ ...print, tips: parseTips(tipsText) }} total={285} />
        </section>
      )}
    </div>
  )
}
