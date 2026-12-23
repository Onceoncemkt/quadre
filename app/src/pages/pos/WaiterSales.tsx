import { Fragment, useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { WaiterSales } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const dayText = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const shift = (date: string, days: number) => new Date(new Date(`${date}T12:00:00-06:00`).getTime() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
type Period = 'dia' | 'semana' | 'quincena' | 'mes' | 'otro'
const periods: Array<[Period, string]> = [['dia', 'Este día'], ['semana', '7 días'], ['quincena', '15 días'], ['mes', 'Mes en curso'], ['otro', 'Otro periodo']]

// Venta total de cada mesero en el periodo, con su detalle por día. El periodo termina en la fecha elegida arriba.
export function WaiterSalesView({ token, locationId, date }: { token: string; locationId: string; date: string }) {
  const [period, setPeriod] = useState<Period>('semana')
  const [customFrom, setCustomFrom] = useState(shift(date, -6))
  const [customTo, setCustomTo] = useState(date)
  const [data, setData] = useState<WaiterSales | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState('')

  const from = period === 'dia' ? date : period === 'semana' ? shift(date, -6) : period === 'quincena' ? shift(date, -14) : period === 'mes' ? `${date.slice(0, 8)}01` : customFrom
  const to = period === 'otro' ? customTo : date

  useEffect(() => {
    if (from > to) return
    let cancelled = false
    posApi
      .waiterSales(token, locationId, from, to)
      .then((next) => {
        if (cancelled) return
        setData(next)
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer las ventas por mesero')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, from, to])

  function download() {
    if (!data) return
    const lines = [['Mesero', 'Dia', 'Venta', 'Cuentas', 'Ticket promedio', 'Propinas', 'Toca entregar', 'Entrego', 'Descuentos']]
    data.waiters.forEach((waiter) => {
      waiter.days.forEach((row) => lines.push([waiter.name, row.day, row.sales, String(row.orders), row.averageTicket, row.tips, row.tipDue, row.tipDelivered, row.discounts]))
      lines.push([waiter.name, 'TOTAL', waiter.sales, String(waiter.orders), waiter.averageTicket, waiter.tips, waiter.tipDue, waiter.tipDelivered, waiter.discounts])
    })
    const text = lines.map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `Ventas por mesero ${data.from} a ${data.to}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const cell = (value: string) => money.format(Number(value))

  return (
    <section className="pos-waiters" aria-label="Ventas por mesero">
      <div className="pos-tabs pos-waiters-periods" role="group" aria-label="Periodo">
        {periods.map(([id, label]) => (
          <button key={id} type="button" className={`pos-tab${period === id ? ' is-active' : ''}`} aria-pressed={period === id} onClick={() => setPeriod(id)}>{label}</button>
        ))}
      </div>
      {period === 'otro' && (
        <div className="pos-inline-form">
          <label className="pos-field">Del <input type="date" value={customFrom} max={customTo} onChange={(event) => setCustomFrom(event.target.value)} /></label>
          <label className="pos-field">al <input type="date" value={customTo} min={customFrom} onChange={(event) => setCustomTo(event.target.value)} /></label>
        </div>
      )}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!data && !error && <p className="pos-hint">Cargando…</p>}
      {data && (
        <>
          <p className="pos-hint">
            Del {dayText.format(new Date(`${data.from}T12:00:00-06:00`))} al {dayText.format(new Date(`${data.to}T12:00:00-06:00`))}. Cuenta las cuentas ya cobradas, sin propina, en el día en que se abrieron. No entran las cuentas de empleados ni de la casa. Lo que toca entregar a barra y cocina se calcula día por día sobre {data.tipBase === 'VENTA' ? 'la venta' : 'las propinas'} de cada mesero, con el porcentaje de ese día.
          </p>
          <dl className="pos-report-figures">
            <div><dt>Venta del periodo</dt><dd className="q-mono">{cell(data.totals.sales)}</dd></div>
            <div><dt>Cuentas</dt><dd className="q-mono">{data.totals.orders}</dd></div>
            <div><dt>Ticket promedio</dt><dd className="q-mono">{cell(data.totals.averageTicket)}</dd></div>
            <div><dt>Propinas</dt><dd className="q-mono">{cell(data.totals.tips)}</dd></div>
            <div><dt>Toca entregar</dt><dd className="q-mono">{cell(data.totals.tipDue)}</dd></div>
            <div><dt>Entregado</dt><dd className="q-mono">{cell(data.totals.tipDelivered)}</dd></div>
          </dl>
          {data.waiters.length === 0 && <p className="pos-hint">No hay cuentas cobradas en este periodo.</p>}
          {data.waiters.length > 0 && (
            <div className="pos-survey-scroll">
              <table className="pos-waiters-table">
                <thead>
                  <tr><th scope="col">Mesero</th><th scope="col">Venta</th><th scope="col">Parte</th><th scope="col">Cuentas</th><th scope="col">Ticket</th><th scope="col">Propinas</th><th scope="col">Toca entregar</th><th scope="col">Entregó</th></tr>
                </thead>
                <tbody>
                  {data.waiters.map((waiter) => (
                    <Fragment key={waiter.name}>
                      <tr className="is-waiter">
                        <th scope="row">
                          <button type="button" className="pos-link" aria-expanded={open === waiter.name} onClick={() => setOpen(open === waiter.name ? '' : waiter.name)}>{waiter.name}</button>
                          <span>{waiter.worked === 1 ? '1 día con ventas' : `${waiter.worked} días con ventas`}</span>
                        </th>
                        <td className="q-mono"><strong>{cell(waiter.sales)}</strong></td>
                        <td className="q-mono">{waiter.share}%</td>
                        <td className="q-mono">{waiter.orders}</td>
                        <td className="q-mono">{cell(waiter.averageTicket)}</td>
                        <td className="q-mono">{cell(waiter.tips)}</td>
                        <td className="q-mono">{cell(waiter.tipDue)}</td>
                        <td className="q-mono">{cell(waiter.tipDelivered)}</td>
                      </tr>
                      {open === waiter.name && waiter.days.map((row) => (
                        <tr key={row.day} className="is-day">
                          <th scope="row">{dayText.format(new Date(`${row.day}T12:00:00-06:00`))}</th>
                          <td className="q-mono">{cell(row.sales)}</td>
                          <td />
                          <td className="q-mono">{row.orders}</td>
                          <td className="q-mono">{cell(row.averageTicket)}</td>
                          <td className="q-mono">{cell(row.tips)}</td>
                          <td className="q-mono">{cell(row.tipDue)}</td>
                          <td className="q-mono">{cell(row.tipDelivered)}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row">Total</th><td className="q-mono"><strong>{cell(data.totals.sales)}</strong></td><td className="q-mono">100%</td><td className="q-mono">{data.totals.orders}</td><td className="q-mono">{cell(data.totals.averageTicket)}</td><td className="q-mono">{cell(data.totals.tips)}</td><td className="q-mono">{cell(data.totals.tipDue)}</td><td className="q-mono">{cell(data.totals.tipDelivered)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
          {data.waiters.length > 0 && <button type="button" className="pos-btn" onClick={download}>Descargar en Excel</button>}
          <p className="pos-hint">Toca el nombre de un mesero para ver su venta día por día.</p>
        </>
      )}
    </section>
  )
}
