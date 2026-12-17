import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../state/auth'
import { posApi } from '../../lib/posApi'
import type { ExpenseHistory } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { PosNav } from './PosNav'
import { Toast } from './Toast'
import { usePosLocationId } from '../../lib/posLocation'
import { SuppliersPanel } from './Suppliers'
import type { Supplier } from '../../lib/posApi'
import { PlanLock } from './PlanLock'
import './pos.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const dayOf = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const daysAgo = (count: number) => dayOf(new Date(Date.now() - count * 24 * 60 * 60 * 1000))
const longDay = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']

const presets = [
  { label: 'Hoy', from: () => daysAgo(0) },
  { label: '7 días', from: () => daysAgo(6) },
  { label: 'Este mes', from: () => `${daysAgo(0).slice(0, 8)}01` },
  { label: '90 días', from: () => daysAgo(89) },
]

function download(name: string, rows: string[][]) {
  const csv = rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Histórico de los gastos pagados con efectivo de la caja.
export function GastosPage() {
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
  const [locationId, setLocationId] = usePosLocationId()
  const location = locations.find((item) => item.id === locationId) || locations[0]
  const canManage = !getPosStaff() && Boolean(location && managerRoles.includes(location.role))
  const [from, setFrom] = useState(presets[2].from)
  const [to, setTo] = useState(() => daysAgo(0))
  const [data, setData] = useState<ExpenseHistory | null>(null)
  const [error, setError] = useState('')
  // Barra para teclear un gasto nuevo sin salir de la página.
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [concept, setConcept] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [supplierId, setSupplierId] = useState('')
  const [suppliersOpen, setSuppliersOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [movingId, setMovingId] = useState('')
  const [comment, setComment] = useState('')
  // Gasto al que se le está escribiendo comentario, y el texto.
  const [noting, setNoting] = useState<{ id: string; text: string } | null>(null)
  const [reload, setReload] = useState(0)

  const currentLocationId = location?.id || ''
  useEffect(() => {
    if (!token || !currentLocationId || !canManage) return
    let cancelled = false
    posApi
      .expenseHistory(token, currentLocationId, from, to)
      .then((next) => {
        if (cancelled) return
        setData(next)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los gastos')
      })
    return () => {
      cancelled = true
    }
  }, [token, currentLocationId, canManage, from, to, reload])

  useEffect(() => {
    if (!token || !currentLocationId || !canManage) return
    let cancelled = false
    posApi
      .cashExpenses(token, currentLocationId)
      .then((today) => {
        if (cancelled) return
        setCategories(today.categories)
        setSuppliers(today.suppliers || [])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, currentLocationId, canManage])

  const ready = (concept.trim().length >= 2 || supplierId !== '') && Number(amount) > 0 && (categories.length === 0 || categoryId !== '')

  async function act(action: () => Promise<string>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setNotice(await action())
      setReload((value) => value + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  function addExpense() {
    if (!token || !ready) return
    act(async () => {
      const supplierName = suppliers.find((supplier) => supplier.id === supplierId)?.name || ''
      await posApi.addCashExpense(token, currentLocationId, { ...(concept.trim() ? { concept: concept.trim() } : {}), amount: Number(amount), ...(categoryId ? { categoryId } : {}), ...(supplierId ? { supplierId } : {}), ...(comment.trim() ? { notes: comment.trim() } : {}) })
      setComment('')
      const saved = `Gasto registrado: ${concept.trim() || supplierName}, ${fmt(amount)}`
      setConcept('')
      setSupplierId('')
      setAmount('')
      return saved
    })
  }

  if (!location) {
    return (
      <div className="pos-shell">
        <p className="pos-alert pos-alert-error">Tu cuenta no tiene una sucursal asignada.</p>
      </div>
    )
  }

  const days = data ? [...new Set(data.expenses.map((expense) => expense.day))] : []
  const top = data && data.byCategory.length ? Number(data.byCategory[0].total) : 0

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <PosNav current="gastos" />
        <div className="pos-top-actions">
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select value={location.id} onChange={(event) => setLocationId(event.target.value)}>
                {locations.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </header>

      {!canManage && <p className="pos-alert pos-alert-error" role="alert">El histórico de gastos lo ve la administración, desde su cuenta y sin PIN.</p>}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}

      <Toast text={notice} onDone={() => setNotice('')} />

      {canManage && (
        <form className="pos-expense-bar" aria-label="Gasto nuevo" onSubmit={(event) => { event.preventDefault(); addExpense() }}>
          {suppliers.length > 0 && (
            <select
              aria-label="Proveedor"
              value={supplierId}
              onChange={(event) => {
                const next = suppliers.find((supplier) => supplier.id === event.target.value)
                setSupplierId(event.target.value)
                // El proveedor trae su categoría habitual; se puede cambiar en este gasto.
                if (next?.categoryId) setCategoryId(next.categoryId)
              }}
            >
              <option value="">Sin proveedor</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
              ))}
            </select>
          )}
          <input aria-label="En qué se gastó" placeholder={supplierId ? 'Detalle (opcional)' : 'Gasto nuevo: en qué se gastó'} maxLength={120} value={concept} onChange={(event) => setConcept(event.target.value)} />
          <label className="pos-field">
            $
            <input aria-label="Cuánto" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <select aria-label="Categoría del gasto" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">{categories.length ? 'Elige la categoría' : 'Gastos de caja (general)'}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
          <input aria-label="Comentario del gasto" placeholder="Comentario (opcional)" maxLength={300} value={comment} onChange={(event) => setComment(event.target.value)} />
          <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !ready}>Registrar gasto</button>
        </form>
      )}

      {canManage && token && (
        <p className="pos-supplier-toggle">
          <button type="button" className="pos-link" aria-expanded={suppliersOpen} onClick={() => setSuppliersOpen(!suppliersOpen)}>
            {suppliersOpen ? 'Ocultar proveedores' : `Proveedores (${suppliers.length})`}
          </button>
        </p>
      )}
      {canManage && token && suppliersOpen && <PlanLock feature="proveedores" name="El catálogo de proveedores"><SuppliersPanel token={token} locationId={currentLocationId} suppliers={suppliers} categories={categories} onChange={setSuppliers} /></PlanLock>}

      {canManage && (
        <>
          <div className="pos-inline-form">
            {presets.map((preset) => (
              <button key={preset.label} type="button" className={`pos-tab${from === preset.from() && to === daysAgo(0) ? ' is-active' : ''}`} onClick={() => { setFrom(preset.from()); setTo(daysAgo(0)) }}>
                {preset.label}
              </button>
            ))}
            <label className="pos-field">
              Del
              <input type="date" value={from} max={to} onChange={(event) => event.target.value && setFrom(event.target.value)} />
            </label>
            <label className="pos-field">
              al
              <input type="date" value={to} min={from} max={daysAgo(0)} onChange={(event) => event.target.value && setTo(event.target.value)} />
            </label>
            {data && data.count > 0 && (
              <button
                type="button"
                className="pos-btn"
                onClick={() =>
                  download(`gastos-de-caja-${data.from}-a-${data.to}.csv`, [
                    ['Día', 'Hora', 'Concepto', 'Proveedor', 'Comentario', 'Categoría', 'Quién lo registró', 'Monto', 'En un corte'],
                    ...data.expenses.map((expense) => [expense.day, clock.format(new Date(expense.at)), expense.concept, expense.supplier || '', expense.notes || '', expense.category, expense.by || '', expense.amount, expense.closed ? 'Sí' : 'No']),
                  ])
                }
              >
                Descargar en Excel
              </button>
            )}
          </div>

          {!data && !error && <p className="pos-hint">Cargando…</p>}
          {data && (
            <>
              <section className="pos-sales-top" aria-label="Total del periodo">
                <div className="pos-sales-total">
                  <span className="pos-hint">Gastado de la caja</span>
                  <strong className="q-mono">{fmt(data.total)}</strong>
                  <span className="pos-hint">{data.count === 1 ? '1 gasto' : `${data.count} gastos`} en {days.length === 1 ? '1 día' : `${days.length} días`}</span>
                </div>
                {data.byCategory.length > 0 && (
                  <ul className="pos-expense-cats">
                    {data.byCategory.map((category) => (
                      <li key={category.name}>
                        <span>{category.name}</span>
                        <span className="pos-stat-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, Math.round((Number(category.total) / (top || 1)) * 100))}%` }} /></span>
                        <strong className="q-mono">{fmt(category.total)}</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {data.count === 0 && <p className="pos-hint">Sin gastos de caja en estas fechas. Regístralos arriba o desde Sala con "Gasto de caja".</p>}

              {days.map((day) => {
                const rows = data.expenses.filter((expense) => expense.day === day)
                return (
                  <section key={day} aria-label={`Gastos del ${day}`}>
                    <h3 className="pos-expense-day">
                      <span>{longDay.format(new Date(`${day}T00:00:00Z`))}</span>
                      <span className="q-mono">{fmt(data.byDay.find((item) => item.day === day)?.total || 0)}</span>
                    </h3>
                    <ul className="pos-detail-list">
                      {rows.map((expense) => (
                        <li key={expense.id}>
                          <span>
                            {expense.concept}
                            {expense.notes && noting?.id !== expense.id && <small className="pos-expense-note">{expense.notes}</small>}
                            {noting?.id === expense.id && (
                              <form
                                className="pos-inline-form"
                                onSubmit={(event) => {
                                  event.preventDefault()
                                  if (!token) return
                                  const text = noting.text.trim()
                                  setNoting(null)
                                  act(async () => {
                                    await posApi.noteCashExpense(token, currentLocationId, expense.id, text)
                                    return text ? `Comentario guardado en ${expense.concept}` : `Comentario quitado de ${expense.concept}`
                                  })
                                }}
                              >
                                <input aria-label={`Comentario de ${expense.concept}`} placeholder="Comentario" maxLength={300} autoFocus value={noting.text} onChange={(event) => setNoting({ id: expense.id, text: event.target.value })} />
                                <button type="submit" className="pos-btn pos-btn-primary" disabled={busy}>Guardar</button>
                                <button type="button" className="pos-btn" onClick={() => setNoting(null)}>No cambiar</button>
                              </form>
                            )}
                            <small>{[expense.supplier && expense.supplier !== expense.concept ? expense.supplier : '', expense.category, expense.by ? `lo registró ${expense.by}` : '', clock.format(new Date(expense.at)), expense.closed ? 'ya en un corte' : 'aún sin corte'].filter(Boolean).join(', ')}</small>
                          </span>
                          <span className="pos-expense-row-end">
                            {movingId === expense.id ? (
                              <select
                                aria-label={`Categoría de ${expense.concept}`}
                                autoFocus
                                disabled={busy}
                                value=""
                                onBlur={() => setMovingId('')}
                                onChange={(event) => {
                                  const next = event.target.value
                                  setMovingId('')
                                  if (!token || !next) return
                                  act(async () => `${expense.concept} ahora está en ${(await posApi.moveCashExpense(token, currentLocationId, expense.id, next)).category}`)
                                }}
                              >
                                <option value="">Elige la categoría</option>
                                {categories.map((category) => (
                                  <option key={category.id} value={category.id}>{category.name}</option>
                                ))}
                              </select>
                            ) : (
                              categories.length > 1 && <button type="button" className="pos-link" onClick={() => setMovingId(expense.id)}>Cambiar categoría</button>
                            )}
                            {noting?.id !== expense.id && (
                              <button type="button" className="pos-link" onClick={() => setNoting({ id: expense.id, text: expense.notes || '' })}>{expense.notes ? 'Editar comentario' : 'Agregar comentario'}</button>
                            )}
                            <span className="q-mono">{fmt(expense.amount)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })}
            </>
          )}
        </>
      )}
    </div>
  )
}
