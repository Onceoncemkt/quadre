import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { ProductStats as Stats, StatRow } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
const dayOf = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const daysAgo = (count: number) => dayOf(new Date(Date.now() - count * 24 * 60 * 60 * 1000))
const weekdayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'a. m.' : 'p. m.'}`

const presets = [
  { label: 'Hoy', from: () => daysAgo(0) },
  { label: '7 días', from: () => daysAgo(6) },
  { label: '30 días', from: () => daysAgo(29) },
  { label: 'Este mes', from: () => `${daysAgo(0).slice(0, 8)}01` },
]

// Barra proporcional: deja comparar renglones de un vistazo.
function Bar({ share }: { share: number }) {
  return (
    <span className="pos-stat-bar" aria-hidden="true">
      <span style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
    </span>
  )
}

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

export function ProductStats({ token, locationId }: { token: string; locationId: string }) {
  const [from, setFrom] = useState(() => daysAgo(6))
  const [to, setTo] = useState(() => daysAgo(0))
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')
  const [order, setOrder] = useState<'total' | 'quantity'>('total')
  const [category, setCategory] = useState('')

  useEffect(() => {
    if (!from || !to || from > to) return
    let cancelled = false
    posApi
      .productStats(token, locationId, from, to)
      .then((data) => {
        if (cancelled) return
        setStats(data)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer las estadísticas')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, from, to])

  const rows: StatRow[] = stats
    ? [...stats.products]
        .filter((row) => !category || row.category === category)
        .sort((a, b) => (order === 'total' ? Number(b.total) - Number(a.total) : b.quantity - a.quantity))
    : []
  const top = rows.reduce((max, row) => Math.max(max, order === 'total' ? Number(row.total) : row.quantity), 0) || 1
  const topCategory = stats ? Math.max(1, ...stats.categories.map((row) => Number(row.total))) : 1
  const topHour = stats ? Math.max(1, ...stats.hours.map((row) => Number(row.total))) : 1
  const topDay = stats ? Math.max(1, ...stats.weekdays.map((row) => Number(row.total))) : 1
  const gross = Number(stats?.summary.gross || 0) || 1
  const withCost = rows.some((row) => row.cost !== undefined)

  return (
    <section className="pos-stats">
      <div className="pos-inline-form">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`pos-btn${from === preset.from() && to === daysAgo(0) ? ' is-active' : ''}`}
            onClick={() => { setFrom(preset.from()); setTo(daysAgo(0)) }}
          >
            {preset.label}
          </button>
        ))}
        <label className="pos-field">
          Del
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="pos-field">
          al
          <input type="date" value={to} min={from} max={daysAgo(0)} onChange={(event) => setTo(event.target.value)} />
        </label>
      </div>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!stats && !error && <p className="pos-hint">Cargando estadísticas...</p>}

      {stats && stats.summary.orders === 0 && <p className="pos-empty">No hay cuentas cobradas en estas fechas.</p>}

      {stats && stats.summary.orders > 0 && (
        <>
          <dl className="pos-mine-nums">
            <div><dt>Vendido</dt><dd>{fmt(stats.summary.total)}</dd><small>{stats.days === 1 ? 'en el día' : `en ${stats.days} días`}</small></div>
            <div><dt>Cuentas</dt><dd>{stats.summary.orders}</dd><small>{stats.summary.guests} personas</small></div>
            <div><dt>Ticket promedio</dt><dd>{fmt(stats.summary.averageTicket)}</dd><small>por cuenta</small></div>
            <div><dt>Productos</dt><dd>{stats.summary.pieces}</dd><small>piezas vendidas</small></div>
            {stats.costing.foodCost !== null && (
              <div><dt>Food cost</dt><dd>{stats.costing.foodCost}%</dd><small>de lo que tiene receta ({stats.costing.coverage}% de la venta)</small></div>
            )}
            {Number(stats.summary.discounts) > 0 && (
              <div><dt>Descuentos</dt><dd>{fmt(stats.summary.discounts)}</dd><small>ya restados de lo vendido</small></div>
            )}
          </dl>

          <div className="pos-cfg-card">
            <div className="pos-mine-head">
              <h3>Por producto</h3>
              <button
                type="button"
                className="pos-btn"
                onClick={() =>
                  download(`ventas-por-producto-${stats.from}-a-${stats.to}.csv`, [
                    ['Producto', 'Categoría', 'Piezas', 'Vendido', 'Costo', 'Utilidad sin IVA', 'Food cost %'],
                    ...rows.map((row) => [row.name, row.category || '', String(row.quantity), row.total, row.cost || '', row.profit || '', row.foodCost !== undefined ? String(row.foodCost) : '']),
                  ])
                }
              >
                Descargar para Excel
              </button>
            </div>
            <div className="pos-inline-form">
              <button type="button" className={`pos-btn${order === 'total' ? ' is-active' : ''}`} aria-pressed={order === 'total'} onClick={() => setOrder('total')}>Por dinero</button>
              <button type="button" className={`pos-btn${order === 'quantity' ? ' is-active' : ''}`} aria-pressed={order === 'quantity'} onClick={() => setOrder('quantity')}>Por piezas</button>
              <select aria-label="Categoría" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Todas las categorías</option>
                {stats.categories.map((row) => (
                  <option key={row.name} value={row.name}>{row.name}</option>
                ))}
              </select>
            </div>
            <table className="pos-stat-table">
              <thead>
                <tr>
                  <th scope="col">Producto</th><th scope="col">Piezas</th><th scope="col">Vendido</th><th scope="col">Del total</th>
                  {withCost && <><th scope="col">Utilidad</th><th scope="col">Food cost</th></>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.name}>
                    <th scope="row">
                      <span className="pos-stat-rank">{index + 1}</span> {row.name}
                      <Bar share={(order === 'total' ? Number(row.total) : row.quantity) / top} />
                    </th>
                    <td>{row.quantity}</td>
                    <td>{fmt(row.total)}</td>
                    <td>{((Number(row.total) / gross) * 100).toFixed(1)}%</td>
                    {withCost && <><td>{row.profit ? fmt(row.profit) : ''}</td><td>{row.foodCost !== undefined ? `${row.foodCost}%` : ''}</td></>}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="pos-hint">Lo vendido de cada producto incluye sus extras y va antes de descuentos.{withCost ? ' La utilidad es la venta sin IVA menos el costo de su receta, con los costos de hoy.' : ''}</p>
          </div>

          <div className="pos-stat-grid">
            <div className="pos-cfg-card">
              <h3>Por categoría</h3>
              <ul className="pos-stat-list">
                {stats.categories.map((row) => (
                  <li key={row.name}>
                    <span>{row.name}<Bar share={Number(row.total) / topCategory} /></span>
                    <span>{row.quantity} pz</span>
                    <strong>{fmt(row.total)}</strong>
                  </li>
                ))}
              </ul>
            </div>
            <div className="pos-cfg-card">
              <h3>Por hora de llegada</h3>
              <ul className="pos-stat-list">
                {stats.hours.map((row) => (
                  <li key={row.hour}>
                    <span>{hourLabel(row.hour)}<Bar share={Number(row.total) / topHour} /></span>
                    <span>{row.orders} {row.orders === 1 ? 'cuenta' : 'cuentas'}</span>
                    <strong>{fmt(row.total)}</strong>
                  </li>
                ))}
              </ul>
            </div>
            {stats.days > 1 && (
              <div className="pos-cfg-card">
                <h3>Por día de la semana</h3>
                <ul className="pos-stat-list">
                  {[1, 2, 3, 4, 5, 6, 0].map((weekday) => stats.weekdays[weekday]).map((row) => (
                    <li key={row.weekday}>
                      <span>{weekdayNames[row.weekday]}<Bar share={Number(row.total) / topDay} /></span>
                      <span>{row.orders} {row.orders === 1 ? 'cuenta' : 'cuentas'}</span>
                      <strong>{fmt(row.total)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {stats.options.length > 0 && (
              <div className="pos-cfg-card">
                <h3>Opciones y extras más pedidos</h3>
                <ul className="pos-stat-list">
                  {stats.options.slice(0, 15).map((row) => (
                    <li key={row.name}>
                      <span>{row.name}</span>
                      <span>{row.quantity} veces</span>
                      <strong>{Number(row.total) > 0 ? fmt(row.total) : ''}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
