import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { BranchReport, MenuCopyPreview } from '../../lib/posApi'
import { useAuth } from '../../state/auth'
import { PosNav } from './PosNav'
import './pos.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const methodNames: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', OTRO: 'Otra forma' }
const dayOf = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const today = () => dayOf(new Date())
const daysAgo = (days: number) => dayOf(new Date(Date.now() - days * 86400000))
const monthStart = () => `${today().slice(0, 8)}01`

type Period = 'hoy' | 'semana' | 'mes' | 'otro'

// Todas las sucursales del dueño: ventas juntas y copia del menú de una a otra.
export function SucursalesPage() {
  const { token, memberships } = useAuth()
  const owned = useMemo(() => memberships.filter((item) => item.role === 'OWNER'), [memberships])
  const [period, setPeriod] = useState<Period>('hoy')
  const [from, setFrom] = useState(today())
  const [to, setTo] = useState(today())
  const [report, setReport] = useState<BranchReport | null>(null)
  const [error, setError] = useState('')

  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  const [preview, setPreview] = useState<MenuCopyPreview | null>(null)
  const [updatePrices, setUpdatePrices] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => {
    if (!token || owned.length < 2) return
    let cancelled = false
    posApi
      .branchReport(token, from, to)
      .then((next) => {
        if (!cancelled) {
          setReport(next)
          setError('')
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el reporte')
      })
    return () => {
      cancelled = true
    }
  }, [token, from, to, owned.length])

  function choose(next: Period) {
    setPeriod(next)
    if (next === 'hoy') { setFrom(today()); setTo(today()) }
    if (next === 'semana') { setFrom(daysAgo(6)); setTo(today()) }
    if (next === 'mes') { setFrom(monthStart()); setTo(today()) }
  }

  useEffect(() => {
    setPreview(null)
    setDone('')
    setCopyError('')
    if (!token || !source || !target || source === target) return
    let cancelled = false
    posApi
      .menuCopyPreview(token, target, source)
      .then((next) => {
        if (!cancelled) setPreview(next)
      })
      .catch((caught) => {
        if (!cancelled) setCopyError(caught instanceof Error ? caught.message : 'No se pudo comparar los menús')
      })
    return () => {
      cancelled = true
    }
  }, [token, source, target])

  async function copy() {
    if (!token || !preview) return
    setBusy(true)
    setCopyError('')
    try {
      const reply = await posApi.menuCopy(token, target, source, updatePrices)
      const parts = [reply.created === 1 ? '1 producto nuevo' : `${reply.created} productos nuevos`]
      if (reply.newCategories) parts.push(reply.newCategories === 1 ? '1 categoría' : `${reply.newCategories} categorías`)
      if (reply.repriced) parts.push(reply.repriced === 1 ? '1 precio igualado' : `${reply.repriced} precios igualados`)
      setDone(`Listo: ${parts.join(', ')}.`)
      setPreview(await posApi.menuCopyPreview(token, target, source))
    } catch (caught) {
      setCopyError(caught instanceof Error ? caught.message : 'No se pudo copiar el menú')
    } finally {
      setBusy(false)
    }
  }

  const nothing = preview && preview.create === 0 && (preview.repriceCount === 0 || !updatePrices)
  const nameOf = (id: string) => owned.find((item) => item.business.id === id)?.business.name || ''

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">Todas las sucursales</span>
        </div>
        <PosNav current="sucursales" />
      </header>
      <main className="pos-plan pos-branches">
        <h2>Sucursales</h2>
        {owned.length < 2 && <p className="pos-hint">Aquí verás las ventas de todas tus sucursales juntas. Agrega la segunda desde <Link to="/pos/plan">Plan y pago</Link>.</p>}
        {owned.length >= 2 && (
          <>
            <section aria-label="Ventas de todas las sucursales" className="pos-branches-block">
              <h3>Ventas de todas las sucursales</h3>
              <div className="pos-tabs" role="group" aria-label="Periodo">
                {([['hoy', 'Hoy'], ['semana', 'Últimos 7 días'], ['mes', 'Este mes'], ['otro', 'Otro periodo']] as Array<[Period, string]>).map(([id, label]) => (
                  <button key={id} type="button" className={`pos-tab${period === id ? ' is-active' : ''}`} aria-pressed={period === id} onClick={() => choose(id)}>{label}</button>
                ))}
              </div>
              {period === 'otro' && (
                <div className="pos-branches-dates">
                  <label>Del <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
                  <label>al <input type="date" value={to} min={from} max={today()} onChange={(event) => setTo(event.target.value)} /></label>
                </div>
              )}
              {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
              {!report && !error && <p className="pos-hint">Cargando…</p>}
              {report && (
                <>
                  <dl className="pos-report-figures">
                    <div><dt>Venta total</dt><dd className="q-mono">{money.format(Number(report.total))}</dd></div>
                    <div><dt>Cuentas cobradas</dt><dd className="q-mono">{report.orders}</dd></div>
                    <div><dt>Ticket promedio</dt><dd className="q-mono">{money.format(Number(report.average))}</dd></div>
                    <div><dt>Propinas</dt><dd className="q-mono">{money.format(Number(report.tips))}</dd></div>
                  </dl>
                  <ul className="pos-branch-list">
                    {report.branches.map((branch) => (
                      <li key={branch.businessId}>
                        <div className="pos-branch-head">
                          <strong>{branch.name}</strong>
                          <strong className="q-mono">{money.format(Number(branch.total))}</strong>
                        </div>
                        <div className="pos-branch-bar" aria-hidden="true"><span style={{ width: `${branch.share}%` }} /></div>
                        <p className="pos-branch-detail">
                          {branch.share}% de la venta. {branch.orders === 1 ? '1 cuenta' : `${branch.orders} cuentas`}, ticket promedio {money.format(Number(branch.average))}, propinas {money.format(Number(branch.tips))}.
                        </p>
                        {branch.methods.length > 0 && <p className="pos-branch-detail">{branch.methods.map((row) => `${methodNames[row.method] || row.method} ${money.format(Number(row.amount))}`).join(', ')}.</p>}
                        {branch.top.length > 0 && <p className="pos-branch-detail">Lo más vendido: {branch.top.map((row) => `${row.name} (${row.quantity})`).join(', ')}.</p>}
                      </li>
                    ))}
                  </ul>
                  <p className="pos-hint">Cuenta lo cobrado en cuentas cerradas, sin propinas, en el día en que se abrió cada cuenta.</p>
                </>
              )}
            </section>

            <section aria-label="Copiar menú" className="pos-branches-block">
              <h3>Copiar menú entre sucursales</h3>
              <p className="pos-hint">Lleva las categorías, los productos con su precio y sus opciones de una sucursal a otra. Lo que ya existe con el mismo nombre no se toca. Las estaciones, recetas e inventario se arman en cada sucursal.</p>
              <div className="pos-branches-pick">
                <label>
                  Copiar de
                  <select value={source} onChange={(event) => setSource(event.target.value)}>
                    <option value="">Elige una sucursal</option>
                    {owned.map((item) => <option key={item.business.id} value={item.business.id}>{item.business.name}</option>)}
                  </select>
                </label>
                <label>
                  a
                  <select value={target} onChange={(event) => setTarget(event.target.value)}>
                    <option value="">Elige una sucursal</option>
                    {owned.filter((item) => item.business.id !== source).map((item) => <option key={item.business.id} value={item.business.id}>{item.business.name}</option>)}
                  </select>
                </label>
              </div>
              {copyError && <p className="pos-alert pos-alert-error" role="alert">{copyError}</p>}
              {done && <p className="pos-alert" role="status">{done}</p>}
              {preview && (
                <>
                  <dl className="pos-report-figures">
                    <div><dt>Productos nuevos</dt><dd className="q-mono">{preview.create}</dd></div>
                    <div><dt>Categorías nuevas</dt><dd className="q-mono">{preview.newCategories}</dd></div>
                    <div><dt>Con precio distinto</dt><dd className="q-mono">{preview.repriceCount}</dd></div>
                    <div><dt>Ya iguales</dt><dd className="q-mono">{preview.same}</dd></div>
                  </dl>
                  {preview.sample.length > 0 && <p className="pos-branch-detail">Se van a crear, entre otros: {preview.sample.map((item) => item.name).join(', ')}{preview.create > preview.sample.length ? '…' : '.'}</p>}
                  {preview.repriceCount > 0 && (
                    <>
                      <label className="pos-check">
                        <input type="checkbox" checked={updatePrices} onChange={(event) => setUpdatePrices(event.target.checked)} />
                        Igualar también los precios de los {preview.repriceCount === 1 ? 'producto' : `${preview.repriceCount} productos`} que ya existen en {nameOf(target)}
                      </label>
                      <ul className="pos-branch-prices">
                        {preview.reprice.slice(0, 8).map((item) => <li key={item.name}><span>{item.name}</span><span className="q-mono">{money.format(Number(item.before))} a {money.format(Number(item.after))}</span></li>)}
                      </ul>
                      {preview.repriceCount > 8 && <p className="pos-hint">Y {preview.repriceCount - 8} más.</p>}
                    </>
                  )}
                  {nothing ? <p className="pos-hint">No hay nada nuevo que copiar: {nameOf(target)} ya tiene todos los productos de {nameOf(source)}.</p> : (
                    <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={copy}>{busy ? 'Copiando…' : `Copiar a ${nameOf(target)}`}</button>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
