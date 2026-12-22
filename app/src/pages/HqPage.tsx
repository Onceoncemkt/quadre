import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getHq } from '../lib/api'
import type { HqAccount, HqData } from '../lib/api'
import { useAuth } from '../state/auth'
import './pos/pos.css'
import './hq.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
const day = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Mexico_City' })
const ago = (value: string | null) => {
  if (!value) return 'Nunca'
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86400000)
  return days <= 0 ? 'Hoy' : days === 1 ? 'Ayer' : `Hace ${days} días`
}
const stateText = (account: HqAccount) => {
  if (account.reason === 'PRUEBA') return account.daysLeft === 1 ? 'En prueba, le queda 1 día' : `En prueba, le quedan ${account.daysLeft} días`
  return ({ ACTIVA: 'Pagando', PAGO_PENDIENTE: 'Pago pendiente', CORTESIA: 'Cortesía', PRUEBA_VENCIDA: 'Prueba vencida', VENCIDA: 'Vencida', PAGO_INCOMPLETO: 'Pago sin terminar', CANCELADA: 'Cancelada' } as Record<string, string>)[account.reason] || account.reason
}
const stageText = { SIN_MENU: 'Sin menú', CON_MENU: 'Cargó su menú', ABRIO_TURNO: 'Abrió turno', VENDIENDO: 'Vendiendo esta semana' }
type Filter = 'todas' | 'prueba' | 'pagando' | 'vencidas' | 'cortesia'
const inFilter = (account: HqAccount, filter: Filter) =>
  filter === 'todas' ||
  (filter === 'prueba' && account.reason === 'PRUEBA') ||
  (filter === 'pagando' && ['ACTIVA', 'PAGO_PENDIENTE'].includes(account.reason)) ||
  (filter === 'cortesia' && account.reason === 'CORTESIA') ||
  (filter === 'vencidas' && ['PRUEBA_VENCIDA', 'VENCIDA', 'PAGO_INCOMPLETO', 'CANCELADA'].includes(account.reason))

// HQ: quién se registró en Quadre, en qué va y a quién conviene escribirle hoy.
export function HqPage() {
  const { token, user } = useAuth()
  const [data, setData] = useState<HqData | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('todas')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!token || !user?.isSuperAdmin) return
    let cancelled = false
    getHq({ token })
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el HQ')
      })
    return () => {
      cancelled = true
    }
  }, [token, user?.isSuperAdmin])

  const rows = useMemo(() => {
    const text = query.trim().toLowerCase()
    return (data?.accounts || []).filter((account) => inFilter(account, filter) && (!text || `${account.name} ${account.owner?.name || ''} ${account.owner?.email || ''}`.toLowerCase().includes(text)))
  }, [data, filter, query])

  if (user && !user.isSuperAdmin) return <main className="pos-demo-wait"><h1>Quadre</h1><p>Esta página es solo para quien opera Quadre.</p><Link className="pos-btn" to="/pos">Volver a mi restaurante</Link></main>

  const totals = data?.totals
  const filters: Array<[Filter, string, number | undefined]> = [['todas', 'Todas', totals?.accounts], ['prueba', 'En prueba', totals?.trials], ['pagando', 'Pagando', totals?.paying], ['vencidas', 'Vencidas', totals?.expired], ['cortesia', 'Cortesía', totals?.courtesy]]

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">HQ</span>
        </div>
      </header>
      <main className="hq">
        <h2>Cuentas de Quadre</h2>
        {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
        {!data && !error && <p className="pos-hint">Cargando…</p>}
        {totals && (
          <>
            <dl className="hq-figures">
              <div><dt>Registros en 7 días</dt><dd>{totals.signupsWeek}</dd><small>{totals.signupsMonth} en 30 días</small></div>
              <div><dt>En prueba</dt><dd>{totals.trials}</dd><small>{totals.trialsEnding === 1 ? '1 vence en 3 días o menos' : `${totals.trialsEnding} vencen en 3 días o menos`}</small></div>
              <div><dt>Pagando</dt><dd>{totals.paying}</dd><small>{totals.expired === 1 ? '1 vencida o cancelada' : `${totals.expired} vencidas o canceladas`}</small></div>
              <div><dt>Ingreso mensual estimado</dt><dd>{money.format(totals.monthly)}</dd><small>Sin IVA, a precio vigente</small></div>
            </dl>
            <p className="pos-hint">Demostraciones abiertas en las últimas 24 horas: {totals.demosToday}. El ingreso estimado suma el precio vigente del plan y los módulos de quien paga; no descuenta promociones ni reparte los pagos anuales.</p>
            <div className="hq-tools">
              <div className="pos-tabs" role="group" aria-label="Filtrar cuentas">
                {filters.map(([id, label, total]) => (
                  <button key={id} type="button" className={`pos-tab${filter === id ? ' is-active' : ''}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}{total !== undefined ? ` (${total})` : ''}</button>
                ))}
              </div>
              <label className="hq-search">Buscar<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Negocio, nombre o correo" /></label>
            </div>
            {rows.length === 0 && <p className="pos-hint">No hay cuentas con ese filtro.</p>}
            {rows.length > 0 && (
              <div className="hq-scroll">
                <table className="hq-table">
                  <thead><tr><th scope="col">Negocio</th><th scope="col">Registro</th><th scope="col">Estado</th><th scope="col">Plan</th><th scope="col">Avance</th><th scope="col">Última venta</th><th scope="col">Contacto</th></tr></thead>
                  <tbody>
                    {rows.map((account) => (
                      <tr key={account.id}>
                        <th scope="row"><strong>{account.name}</strong><span>{account.owner?.name || 'Sin dueño registrado'}</span></th>
                        <td>{day.format(new Date(account.createdAt))}<span>{ago(account.createdAt)}</span></td>
                        <td><span className={`hq-state is-${account.reason.toLowerCase()}`}>{stateText(account)}</span></td>
                        <td>{account.plan}{account.monthly > 0 && <span>{money.format(account.monthly)} al mes</span>}{account.addons.length > 0 && <span>Módulos: {account.addons.join(', ')}</span>}</td>
                        <td>{stageText[account.stage]}<span>{account.products} productos, {account.turns} turnos, {account.orders} cuentas cobradas</span></td>
                        <td>{ago(account.lastOrderAt)}<span>{account.ordersWeek} en 7 días</span></td>
                        <td>{account.owner ? <a href={`mailto:${account.owner.email}`}>{account.owner.email}</a> : 'Sin correo'}{account.owner?.phone && <span>{account.owner.phone}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}
