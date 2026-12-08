import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../state/auth'
import { posApi } from '../../lib/posApi'
import type { ExpenseHistory } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { CashExpenses } from './CashExpenses'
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
  const [locationId, setLocationId] = useState('')
  const location = locations.find((item) => item.id === locationId) || locations[0]
  const canManage = !getPosStaff() && Boolean(location && managerRoles.includes(location.role))
  const [from, setFrom] = useState(presets[2].from)
  const [to, setTo] = useState(() => daysAgo(0))
  const [data, setData] = useState<ExpenseHistory | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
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
          <Link to="/app" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <nav className="pos-nav" aria-label="Secciones del punto de venta">
          <Link to="/pos" className="pos-nav-item">Sala</Link>
          <Link to="/pos/monitor" className="pos-nav-item">Cocina</Link>
          <Link to="/pos/ventas" className="pos-nav-item">Ventas</Link>
          <span className="pos-nav-item is-current" aria-current="page">Gastos</span>
          <Link to="/pos/config" className="pos-nav-item">Configuración</Link>
        </nav>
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
          {canManage && <button type="button" className="pos-btn pos-btn-primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>Registrar gasto de hoy</button>}
        </div>
      </header>

      {!canManage && <p className="pos-alert pos-alert-error" role="alert">El histórico de gastos lo ve la administración, desde su cuenta y sin PIN.</p>}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}

      {canManage && adding && token && (
        <CashExpenses token={token} locationId={location.id} onClose={() => { setAdding(false); setReload((value) => value + 1) }} />
      )}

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
                    ['Día', 'Hora', 'Concepto', 'Categoría', 'Quién lo registró', 'Monto', 'En un corte'],
                    ...data.expenses.map((expense) => [expense.day, clock.format(new Date(expense.at)), expense.concept, expense.category, expense.by || '', expense.amount, expense.closed ? 'Sí' : 'No']),
                  ])
                }
              >
                Descargar en Excel
              </button>
            )}
          </div>

          {!data && !error && <p className="pos-hint">Leyendo los gastos...</p>}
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

              {data.count === 0 && <p className="pos-hint">No hay gastos de caja en estas fechas. Se registran desde Sala, con el botón Gasto de caja, o aquí arriba.</p>}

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
                            <small>{[expense.category, expense.by ? `lo registró ${expense.by}` : '', clock.format(new Date(expense.at)), expense.closed ? 'ya en un corte' : 'aún sin corte'].filter(Boolean).join(', ')}</small>
                          </span>
                          <span className="q-mono">{fmt(expense.amount)}</span>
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
