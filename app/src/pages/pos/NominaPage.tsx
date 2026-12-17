import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../state/auth'
import { posApi } from '../../lib/posApi'
import type { AttendanceBucket, AttendancePunch, EnvelopeList, ImportPreview, ImportResult, PayrollEmployee, PayrollPeriod, PayrollRow } from '../../lib/posApi'
import { getPosStaff } from '../../lib/posStaff'
import { PosNav } from './PosNav'
import { usePosLocationId } from '../../lib/posLocation'
import { canSetupRole } from '../../lib/posLocation'
import './pos.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number | null | undefined) => money.format(Number(value || 0))
const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const atNoon = (day: string) => new Date(`${day}T12:00:00-06:00`)
const shift = (day: string, count: number) => new Date(atNoon(day).getTime() + count * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const longDay = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' })
const shortDay = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' })
const timeOf = (iso: string | null) => (iso ? clock.format(new Date(iso)).replace(/^24/, '00') : '')
// La hora que se teclea es hora de México; si la salida es menor que la entrada, es del día siguiente.
const stamp = (day: string, time: string) => `${day}T${time}:00-06:00`
const hoursText = (hours: number) => (hours > 0 ? `${Math.round(hours * 100) / 100} h` : '')
// El lunes de la semana de un día.
const mondayOf = (day: string) => shift(day, -((atNoon(day).getUTCDay() + 6) % 7))
const fromNames: Record<string, string> = { CAJA: 'de la caja', SOBRE: 'de un sobre', TARJETA: 'con tarjeta o transferencia', OTRO: 'por fuera' }

type Tab = 'hours' | 'month' | 'file' | 'periods' | 'rates'

// ---------- Horas del día, a mano ----------

function DayRow({ token, day, bucket, onSaved }: { token: string; day: string; bucket: AttendanceBucket; onSaved: () => void }) {
  // Si hay varios registros ese día, se trabaja sobre el que tiene entrada y salida.
  const all = bucket.days[day] || []
  const punch: AttendancePunch | undefined = all.find((item) => item.clockOut) || all[0]
  const extra = all.length - 1
  const usual = bucket.employee.payType === 'HOURLY' ? bucket.employee.hourlyRate : null
  // Quien cubre dos puestos tiene dos sueldos por hora: se elige con cuál trabajó ese día.
  const second = bucket.employee.payType === 'HOURLY' && Number(bucket.employee.hourlyRate2) > 0 ? Number(bucket.employee.hourlyRate2) : 0
  const saved = { start: timeOf(punch?.clockIn || null), end: timeOf(punch?.clockOut || null), rate: punch?.hourlyRate != null ? String(punch.hourlyRate) : '', late: punch?.lateMinutes != null ? String(punch.lateMinutes) : '' }
  const [start, setStart] = useState(saved.start)
  const [end, setEnd] = useState(saved.end)
  const [rate, setRate] = useState(saved.rate)
  const [late, setLate] = useState(saved.late)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setStart(timeOf(punch?.clockIn || null))
    setEnd(timeOf(punch?.clockOut || null))
    setRate(punch?.hourlyRate != null ? String(punch.hourlyRate) : '')
    setLate(punch?.lateMinutes != null ? String(punch.lateMinutes) : '')
  }, [punch?.id, punch?.clockIn, punch?.clockOut, punch?.hourlyRate, punch?.lateMinutes])

  async function save(next: { start: string; end: string; rate: string; late: string }) {
    if (next.start === saved.start && next.end === saved.end && next.rate === saved.rate && next.late === saved.late) return
    setBusy(true)
    setError('')
    try {
      if (!next.start) {
        if (next.end || next.rate || next.late) throw new Error('Pon primero la hora de entrada')
        if (punch) await posApi.removeAttendance(token, punch.id)
      } else {
        const clockIn = stamp(day, next.start)
        const clockOut = next.end ? stamp(next.end <= next.start ? shift(day, 1) : day, next.end) : null
        const more = { hourlyRate: next.rate.trim() === '' ? null : Math.max(0, Number(next.rate) || 0), lateMinutes: next.late.trim() === '' ? null : Math.max(0, Math.round(Number(next.late) || 0)) }
        if (punch) await posApi.patchAttendance(token, punch.id, clockIn, clockOut, more)
        else await posApi.addAttendance(token, bucket.employee.id, clockIn, clockOut || undefined, more)
      }
      onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  const now = { start, end, rate, late }
  const hours = (bucket.days[day] || []).reduce((sum, item) => sum + item.hours, 0)
  const hourly = bucket.employee.payType === 'HOURLY'
  return (
    <tr>
      <th>
        {bucket.employee.name}
        <small>{bucket.employee.position}{punch && punch.source === 'BIOMETRIC' && !punch.adjusted ? ', del checador' : ''}{extra > 0 ? `, ${extra + 1} registros este día` : ''}</small>
        {extra > 0 && punch && (
          <small>
            <button
              type="button"
              className="pos-link"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  for (const other of all) if (other.id !== punch.id) await posApi.removeAttendance(token, other.id)
                  onSaved()
                } catch (caught) {
                  setError(caught instanceof Error ? caught.message : 'No se pudo quitar')
                } finally {
                  setBusy(false)
                }
              }}
            >
              Quitar {extra === 1 ? 'la checada repetida' : `las ${extra} checadas de más`}
            </button>
          </small>
        )}
        {error && <small className="is-short">{error}</small>}
      </th>
      <td><input aria-label={`Entrada de ${bucket.employee.name}`} className="pos-time-input q-mono" type="time" disabled={busy} value={start} onChange={(event) => setStart(event.target.value)} onBlur={() => save(now)} /></td>
      <td><input aria-label={`Salida de ${bucket.employee.name}`} className="pos-time-input q-mono" type="time" disabled={busy} value={end} onChange={(event) => setEnd(event.target.value)} onBlur={() => save(now)} /></td>
      <td className="q-mono">{hoursText(hours)}</td>
      <td>
        {hourly && second ? (
          <select
            aria-label={`Con cuál sueldo trabajó ${bucket.employee.name} este día`}
            disabled={busy}
            value={rate === '' ? '' : Number(rate) === second ? 'two' : 'other'}
            onChange={(event) => { const next = event.target.value === 'two' ? String(second) : ''; setRate(next); save({ ...now, rate: next }) }}
          >
            <option value="">{bucket.employee.rateLabel || 'Sueldo 1'}, {fmt(usual)}</option>
            <option value="two">{bucket.employee.rateLabel2 || 'Sueldo 2'}, {fmt(second)}</option>
            {rate !== '' && Number(rate) !== second && <option value="other">Otra tarifa, {fmt(rate)}</option>}
          </select>
        ) : hourly ? (
          <input aria-label={`Tarifa por hora de ${bucket.employee.name} este día`} className="pos-tip-input q-mono" type="number" min={0} step="0.01" inputMode="decimal" placeholder={usual ? String(usual) : 'sin tarifa'} disabled={busy} value={rate} onChange={(event) => setRate(event.target.value)} onBlur={() => save(now)} onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
        ) : (
          <small>{bucket.employee.payType === 'FIXED' ? 'Sueldo fijo' : 'Por día'}</small>
        )}
      </td>
      <td><input aria-label={`Minutos de retardo de ${bucket.employee.name}`} className="pos-tip-input q-mono" type="number" min={0} step="1" inputMode="numeric" placeholder="auto" disabled={busy} value={late} onChange={(event) => setLate(event.target.value)} onBlur={() => save(now)} onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} /></td>
      <td>{punch && <button type="button" className="pos-link" disabled={busy} onClick={() => save({ start: '', end: '', rate: '', late: '' })}>Borrar</button>}</td>
    </tr>
  )
}

const weekdayShort = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', timeZone: 'America/Mexico_City' })

function HoursTab({ token, locationId }: { token: string; locationId: string }) {
  const [day, setDay] = useState(today())
  const [items, setItems] = useState<AttendanceBucket[] | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  // Se lee la semana completa, de lunes a domingo, para verla entera y capturar cualquier día.
  const monday = mondayOf(day)
  const week = [0, 1, 2, 3, 4, 5, 6].map((offset) => shift(monday, offset))
  const sunday = week[6]

  useEffect(() => {
    let cancelled = false
    posApi
      .attendance(token, locationId, monday, sunday)
      .then((data) => {
        if (cancelled) return
        setItems(data.items.filter((item) => item.employee.active !== false || Object.keys(item.days).length > 0))
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer la asistencia')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, monday, sunday, version])

  const hoursOn = (bucket: AttendanceBucket, date: string) => (bucket.days[date] || []).reduce((sum, punch) => sum + punch.hours, 0)
  const worked = (items || []).filter((item) => (item.days[day] || []).length > 0)
  const total = worked.reduce((sum, item) => sum + hoursOn(item, day), 0)
  const cell = (bucket: AttendanceBucket, date: string) => {
    const punch = (bucket.days[date] || []).find((item) => item.clockOut) || (bucket.days[date] || [])[0]
    if (!punch) return ''
    return `${timeOf(punch.clockIn)} a ${punch.clockOut ? timeOf(punch.clockOut) : 'sin salida'}`
  }
  return (
    <section className="pos-report" aria-label="Horas">
      <div className="pos-card-head">
        <h3>Horas del {longDay.format(atNoon(day))}</h3>
        <div className="pos-inline-form">
          <button type="button" className="pos-btn" onClick={() => setDay(shift(day, -7))}>Semana anterior</button>
          <input aria-label="Día" type="date" value={day} max={today()} onChange={(event) => { if (event.target.value) setDay(event.target.value) }} />
          <button type="button" className="pos-btn" disabled={shift(day, 7) > today()} onClick={() => setDay(shift(day, 7))}>Semana siguiente</button>
        </div>
      </div>
      <div className="pos-week" role="group" aria-label="Día de la semana">
        {week.map((date) => {
          const sum = (items || []).reduce((acc, item) => acc + hoursOn(item, date), 0)
          const people = (items || []).filter((item) => (item.days[date] || []).length > 0).length
          return (
            <button key={date} type="button" className={`pos-week-day${date === day ? ' is-active' : ''}`} aria-pressed={date === day} disabled={date > today()} onClick={() => setDay(date)}>
              <strong>{weekdayShort.format(atNoon(date))}</strong>
              <small>{people ? `${people} ${people === 1 ? 'persona' : 'personas'}, ${hoursText(sum)}` : date > today() ? '' : 'sin captura'}</small>
            </button>
          )
        })}
      </div>
      <p className="pos-hint">Elige el día y anota a qué hora entró y salió cada quien. Se guarda al salir de la casilla; quien no trabajó se deja en blanco. La tarifa solo se llena si ese día ganó distinto a lo de siempre; quien tiene dos sueldos elige con cuál trabajó. El retardo se calcula solo con su hora de entrada; si escribes los minutos, se cobran esos, a $2 cada uno.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!items && !error && <p className="pos-hint">Leyendo…</p>}
      {items && !items.length && <p className="pos-hint">No hay nadie dado de alta en el equipo. Agrégalos en Configuración.</p>}
      {items && items.length > 0 && (
        <>
          <div className="pos-report-scroll">
            <table className="pos-report-table">
              <thead><tr><th>Persona</th><th>Entrada</th><th>Salida</th><th>Horas</th><th>Tarifa por hora</th><th>Retardo, min</th><th /></tr></thead>
              <tbody>
                {items.map((bucket) => <DayRow key={`${bucket.employee.id}-${day}`} token={token} day={day} bucket={bucket} onSaved={() => setVersion((value) => value + 1)} />)}
              </tbody>
              <tfoot><tr><th>{worked.length === 1 ? '1 persona trabajó' : `${worked.length} personas trabajaron`}</th><td /><td /><td className="q-mono">{hoursText(total)}</td><td /><td /><td /></tr></tfoot>
            </table>
          </div>

          <h4>La semana completa, del {shortDay.format(atNoon(monday))} al {shortDay.format(atNoon(sunday))}</h4>
          <p className="pos-hint">Toca cualquier casilla para capturar o corregir ese día.</p>
          <div className="pos-report-scroll">
            <table className="pos-report-table pos-week-table">
              <thead>
                <tr><th>Persona</th>{week.map((date) => <th key={date}>{weekdayShort.format(atNoon(date))}</th>)}<th>Horas</th></tr>
              </thead>
              <tbody>
                {items.map((bucket) => (
                  <tr key={bucket.employee.id}>
                    <th>{bucket.employee.name}</th>
                    {week.map((date) => (
                      <td key={date}>
                        <button type="button" className={`pos-week-cell${date === day ? ' is-active' : ''}`} disabled={date > today()} aria-label={`${bucket.employee.name}, ${longDay.format(atNoon(date))}`} onClick={() => { setDay(date); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                          {cell(bucket, date) ? <><span className="q-mono">{cell(bucket, date)}</span><small className="q-mono">{hoursText(hoursOn(bucket, date))}</small></> : <small>{date > today() ? '' : 'sin horas'}</small>}
                        </button>
                      </td>
                    ))}
                    <td className="q-mono"><strong>{hoursText(week.reduce((sum, date) => sum + hoursOn(bucket, date), 0))}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

// ---------- Resumen del mes ----------

const monthTitle = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' })

// Lo trabajado en el mes por persona: días, horas, cómo se repartió por semana y cuánto va de sueldo.
function MonthTab({ token, locationId }: { token: string; locationId: string }) {
  const [month, setMonth] = useState(today().slice(0, 7))
  const [items, setItems] = useState<AttendanceBucket[] | null>(null)
  const [error, setError] = useState('')
  const first = `${month}-01`
  const [year, monthNumber] = month.split('-').map(Number)
  const last = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, '0')}`

  useEffect(() => {
    let cancelled = false
    posApi
      .attendance(token, locationId, first, last)
      .then((data) => {
        if (cancelled) return
        setItems(data.items.filter((item) => Object.keys(item.days).length > 0))
        setError('')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el mes')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, first, last])

  // Las semanas del mes, de lunes a domingo, recortadas al mes.
  const weeks: Array<{ from: string; to: string }> = []
  for (let start = mondayOf(first); start <= last; start = shift(start, 7)) weeks.push({ from: start < first ? first : start, to: shift(start, 6) > last ? last : shift(start, 6) })

  const rows = (items || []).map((bucket) => {
    const days = Object.keys(bucket.days).filter((date) => date >= first && date <= last)
    const hoursOn = (date: string) => (bucket.days[date] || []).reduce((sum, punch) => sum + punch.hours, 0)
    const hours = days.reduce((sum, date) => sum + hoursOn(date), 0)
    const late = days.reduce((sum, date) => sum + (bucket.days[date] || []).reduce((inner, punch) => inner + (punch.lateMinutes || 0), 0), 0)
    const open = days.filter((date) => (bucket.days[date] || []).some((punch) => !punch.clockOut)).length
    const employee = bucket.employee
    // Sueldo que lleva, sin retardos ni bonos: el cálculo fino sale en el periodo.
    const pay =
      employee.payType === 'HOURLY'
        ? days.reduce((sum, date) => sum + (bucket.days[date] || []).reduce((inner, punch) => inner + punch.hours * (punch.hourlyRate ?? employee.hourlyRate ?? 0), 0), 0)
        : employee.payType === 'DAILY'
          ? days.length * (employee.dailyRate || 0)
          : // Sueldo fijo por semana: cuenta cada semana en la que trabajó. Si la semana se parte
            // entre dos meses, a cada mes le toca la parte de sus días.
            weeks.reduce((sum, week) => {
              const worked = days.some((date) => date >= week.from && date <= week.to)
              const span = Math.round((atNoon(week.to).getTime() - atNoon(week.from).getTime()) / 86400000) + 1
              return worked ? sum + ((employee.dailyRate || 0) * span) / 7 : sum
            }, 0)
    return { bucket, days: days.length, hours, late, open, pay, byWeek: weeks.map((week) => days.filter((date) => date >= week.from && date <= week.to).reduce((sum, date) => sum + hoursOn(date), 0)) }
  }).sort((a, b) => b.hours - a.hours)

  const totalHours = rows.reduce((sum, row) => sum + row.hours, 0)
  const totalPay = rows.reduce((sum, row) => sum + row.pay, 0)
  const totalDays = rows.reduce((sum, row) => sum + row.days, 0)
  return (
    <section className="pos-report" aria-label="Resumen del mes">
      <div className="pos-card-head">
        <h3>Resumen de {monthTitle.format(atNoon(first))}</h3>
        <label>
          <span className="pos-sr">Mes</span>
          <input type="month" value={month} max={today().slice(0, 7)} onChange={(event) => { if (event.target.value) setMonth(event.target.value) }} />
        </label>
      </div>
      <p className="pos-hint">Lo trabajado en el mes con las horas que ya están anotadas. El sueldo es lo que lleva cada quien por sus horas o días, o su sueldo fijo por cada semana trabajada, antes de retardos, bonos y descuentos; lo definitivo sale en "Periodos y pagos".</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!items && !error && <p className="pos-hint">Leyendo…</p>}
      {items && !rows.length && <p className="pos-hint">No hay horas anotadas en este mes.</p>}
      {rows.length > 0 && (
        <>
          <dl className="pos-card-nums pos-envelope-nums">
            <div><dt>Horas trabajadas</dt><dd className="q-mono">{Math.round(totalHours * 10) / 10}</dd><small>{rows.length === 1 ? '1 persona' : `${rows.length} personas`}, {totalDays} {totalDays === 1 ? 'jornada' : 'jornadas'}</small></div>
            <div><dt>Promedio por jornada</dt><dd className="q-mono">{totalDays ? `${Math.round((totalHours / totalDays) * 10) / 10} h` : ''}</dd></div>
            <div className="is-main"><dt>Sueldos que lleva el mes</dt><dd className="q-mono">{fmt(Math.round(totalPay))}</dd><small>con sueldos fijos; sin retardos, bonos ni descuentos por faltas</small></div>
          </dl>
          <div className="pos-report-scroll">
            <table className="pos-report-table">
              <thead>
                <tr>
                  <th>Persona</th>
                  <th>Días</th>
                  <th>Horas</th>
                  {weeks.map((week) => <th key={week.from}>{Number(week.from.slice(8))} al {Number(week.to.slice(8))}</th>)}
                  <th>Retardo anotado</th>
                  <th>Sueldo que lleva</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.bucket.employee.id}>
                    <th>{row.bucket.employee.name}<small>{row.bucket.employee.position}{row.open > 0 ? `, ${row.open} ${row.open === 1 ? 'día' : 'días'} sin salida anotada` : ''}</small></th>
                    <td className="q-mono">{row.days}</td>
                    <td className="q-mono"><strong>{hoursText(row.hours)}</strong></td>
                    {row.byWeek.map((hours, index) => <td key={weeks[index].from} className="q-mono">{hoursText(hours)}</td>)}
                    <td className="q-mono">{row.late > 0 ? `${row.late} min` : ''}</td>
                    <td className="q-mono">{fmt(Math.round(row.pay))}{row.bucket.employee.payType === 'FIXED' ? <small> fijo</small> : null}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <td className="q-mono">{totalDays}</td>
                  <td className="q-mono">{hoursText(totalHours)}</td>
                  {weeks.map((week, index) => <td key={week.from} className="q-mono">{hoursText(rows.reduce((sum, row) => sum + row.byWeek[index], 0))}</td>)}
                  <td />
                  <td className="q-mono">{fmt(Math.round(totalPay))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

// ---------- Archivo del checador ----------

function FileTab({ token, locationId, onSeeWeek }: { token: string; locationId: string; onSeeWeek: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function read(picked: File | null) {
    setFile(picked)
    setPreview(null)
    setResult(null)
    setError('')
    if (!picked) return
    setBusy(true)
    posApi
      .previewImport(token, locationId, picked, 0)
      .then(setPreview)
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo leer el archivo'))
      .finally(() => setBusy(false))
  }

  return (
    <section className="pos-report" aria-label="Archivo del checador">
      <h3>Archivo del checador</h3>
      <p className="pos-hint">Sube el archivo que exporta el checador de huella. Primero se muestra lo que trae; no se guarda nada hasta que lo confirmes. Las checadas que ya estaban cargadas no se duplican. Lo cargado se ve y se corrige en "Horas de la semana".</p>
      <label className="pos-file">
        <span className="pos-btn pos-btn-primary">{file ? 'Elegir otro archivo' : 'Elegir archivo'}</span>
        <input type="file" accept=".csv,.txt,.xls,.xlsx,.dat" onChange={(event) => read(event.target.files?.[0] || null)} />
        {file && <span className="pos-hint">{file.name}</span>}
      </label>
      {busy && <p className="pos-hint">Leyendo…</p>}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {preview && !result && (
        <>
          <p className="pos-hint">El archivo trae {preview.rows.length} checadas de {preview.countsByEmployee.length} {preview.countsByEmployee.length === 1 ? 'persona' : 'personas'}.</p>
          {preview.warnings.length > 0 && (
            <ul className="pos-alert" role="status">
              {preview.warnings.slice(0, 8).map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          <div className="pos-report-scroll">
            <table className="pos-report-table">
              <thead><tr><th>Persona</th><th>Checadas</th><th /></tr></thead>
              <tbody>
                {preview.countsByEmployee.map((row) => (
                  <tr key={row.personId}>
                    <th>{row.empleado}</th>
                    <td className="q-mono">{row.count}</td>
                    <td style={{ textAlign: 'left' }}>{row.isNewEmployee ? 'No estaba en el equipo: se da de alta para revisar' : row.isInactiveEmployee ? 'Dado de baja: sus checadas no se cargan' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="pos-btn pos-btn-primary"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError('')
              posApi
                .importAttendance(token, locationId, preview.rows, preview.offsetHours || 0)
                .then(setResult)
                .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo cargar'))
                .finally(() => setBusy(false))
            }}
          >
            Cargar estas checadas
          </button>
        </>
      )}
      {result && (
        <p className="pos-alert" role="status">
          Se cargaron {result.creados} {result.creados === 1 ? 'registro' : 'registros'} de asistencia.
          {result.saltados > 0 ? ` ${result.saltados} ya estaban y no se repitieron.` : ''}
          {result.nuevosCreados ? ` Se dieron de alta ${result.nuevosCreados} personas nuevas: ponles su sueldo en "Sueldos".` : ''}{' '}
          <button type="button" className="pos-link" onClick={onSeeWeek}>Ver y corregir las horas de la semana</button>
        </p>
      )}
    </section>
  )
}

// ---------- Periodos, cálculo y pagos ----------

function ExtraInput({ label, value, disabled, onSave }: { label: string; value: number; disabled: boolean; onSave: (next: number) => void }) {
  const [text, setText] = useState(value > 0 ? String(value) : '')
  useEffect(() => setText(value > 0 ? String(value) : ''), [value])
  return (
    <input
      aria-label={label}
      className="pos-tip-input q-mono"
      type="number"
      min={0}
      step="0.5"
      inputMode="decimal"
      placeholder="0"
      disabled={disabled}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => { const next = Math.max(0, Number(text) || 0); if (Math.round(next * 100) !== Math.round(value * 100)) onSave(next) }}
      onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
    />
  )
}

function PeriodDetail({ token, locationId, periodId, role, onChanged }: { token: string; locationId: string; periodId: string; role: string; onChanged: () => void }) {
  const [data, setData] = useState<{ period: PayrollPeriod; rows: PayrollRow[] } | null>(null)
  const [envelopes, setEnvelopes] = useState<EnvelopeList | null>(null)
  const [source, setSource] = useState('CAJA')
  const [openId, setOpenId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    posApi
      .payrollPeriod(token, periodId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el periodo')
      })
    return () => {
      cancelled = true
    }
  }, [token, periodId, version])

  useEffect(() => {
    let cancelled = false
    posApi.envelopes(token, locationId).then((next) => { if (!cancelled) setEnvelopes(next) }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, version])

  function run(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true)
    setError('')
    action()
      .then(() => {
        setVersion((value) => value + 1)
        after?.()
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  if (!data) return error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : <p className="pos-hint">Calculando…</p>
  const { period, rows } = data
  const closed = period.status === 'CLOSED'
  const shown = rows.filter((row) => row.daysWorked > 0 || row.total !== 0 || row.bonuses > 0 || row.deductions > 0 || (row.absences || 0) > 0)
  const twoDecimals = (value: number) => Math.round(value * 100) / 100
  const total = shown.reduce((sum, row) => sum + row.total, 0)
  const paid = shown.filter((row) => row.paidAt).reduce((sum, row) => sum + row.total, 0)
  const pending = shown.filter((row) => !row.paidAt && row.total > 0)
  const pay = (row: PayrollRow) => (source.startsWith('SOBRE:') ? posApi.payPayroll(token, locationId, period.id, row.employeeId, 'SOBRE', source.slice(6)) : posApi.payPayroll(token, locationId, period.id, row.employeeId, source as 'CAJA' | 'TARJETA' | 'OTRO'))
  return (
    <div className="pos-payroll">
      <dl className="pos-card-nums pos-envelope-nums">
        <div><dt>Nómina del periodo</dt><dd className="q-mono">{fmt(total)}</dd><small>{shown.length === 1 ? '1 persona' : `${shown.length} personas`}</small></div>
        <div><dt>{closed ? 'Ya pagado' : 'Estado'}</dt><dd className="q-mono">{closed ? fmt(paid) : 'Abierto'}</dd><small>{closed ? '' : 'se recalcula solo con cada hora que se anota'}</small></div>
        <div className="is-main"><dt>{closed ? 'Falta pagar' : 'Lleva hasta hoy'}</dt><dd className="q-mono">{fmt(closed ? total - paid : total)}</dd></div>
      </dl>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!shown.length && <p className="pos-hint">Nadie tiene horas anotadas en estas fechas. Captúralas en "Horas de la semana" o sube el archivo del checador.</p>}
      {closed && pending.length > 0 && (
        <div className="pos-loan-pay">
          <label>
            <span>Los pagos salen de</span>
            <select value={source} onChange={(event) => setSource(event.target.value)}>
              <option value="CAJA">La caja de hoy</option>
              {(envelopes?.envelopes || []).map((envelope) => <option key={envelope.id} value={`SOBRE:${envelope.id}`}>Sobre {envelope.name}{envelope.saved !== null ? `, tiene ${fmt(envelope.saved)}` : ''}</option>)}
              <option value="TARJETA">Tarjeta o transferencia</option>
              <option value="OTRO">Por fuera, solo anotarlo</option>
            </select>
          </label>
          <p className="pos-hint">{source === 'CAJA' ? 'Cada pago sale como retiro de caja del turno.' : source.startsWith('SOBRE:') ? 'Cada pago se retira de ese sobre.' : source === 'TARJETA' ? 'Cada pago se resta del saldo de tarjeta del mes.' : 'Queda registrado sin mover la caja, los sobres ni la tarjeta.'}</p>
        </div>
      )}
      {shown.length > 0 && (
        <div className="pos-report-scroll">
          <table className={`pos-report-table pos-payroll-table${closed ? ' is-closed' : ''}`}>
            <thead>
              <tr><th>Persona</th><th>Días</th><th>Horas</th><th>Sueldo</th><th>Retardos y faltas</th><th>Bonos</th><th>Descuentos</th><th>A pagar</th><th>{closed ? 'Pago' : ''}</th></tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const open = openId === row.employeeId
                const missed = row.absenceDiscount || 0
                const penalty = row.tardinessDiscount + row.noCheckFine + missed
                return [
                  <tr key={row.employeeId}>
                    <th>
                      {row.employee.name}
                      <small>
                        {row.employee.payType === 'HOURLY' ? `${fmt(row.employee.hourlyRate)} por hora` : row.employee.payType === 'FIXED' ? `${fmt(row.employee.dailyRate)} fijo` : `${fmt(row.employee.dailyRate)} por día${Number(row.employee.halfDayPay) > 0 ? `, medio día ${fmt(row.employee.halfDayPay)}` : ''}`}{' '}
                        <button type="button" className="pos-link" aria-expanded={open} onClick={() => setOpenId(open ? '' : row.employeeId)}>{open ? 'Ocultar días' : 'Ver días'}</button>
                      </small>
                    </th>
                    <td className="q-mono">{row.daysWorked}</td>
                    <td className="q-mono">{twoDecimals(row.regularHours)}</td>
                    <td className="q-mono">{fmt(row.basePay + missed)}</td>
                    <td className={`q-mono${penalty > 0 ? ' is-short' : ''}`}>{penalty > 0 ? `-${fmt(penalty)}` : ''}</td>
                    <td>{closed ? <span className="q-mono">{row.bonuses > 0 ? fmt(row.bonuses) : ''}</span> : <ExtraInput label={`Bonos de ${row.employee.name}`} value={row.bonuses} disabled={busy} onSave={(next) => run(() => posApi.setPayrollExtras(token, period.id, row.employeeId, { bonuses: next }))} />}</td>
                    <td>{closed ? <span className="q-mono">{row.deductions > 0 ? `-${fmt(row.deductions)}` : ''}</span> : <ExtraInput label={`Descuentos de ${row.employee.name}`} value={row.deductions} disabled={busy} onSave={(next) => run(() => posApi.setPayrollExtras(token, period.id, row.employeeId, { deductions: next }))} />}</td>
                    <td className="q-mono"><strong>{fmt(row.total)}</strong></td>
                    <td style={{ whiteSpace: 'normal' }}>
                      {closed && row.paidAt && (
                        <small>
                          Pagado el {shortDay.format(new Date(row.paidAt))} {fromNames[row.paidFrom || 'OTRO']}{row.paidBy ? `, anotó ${row.paidBy}` : ''}.{' '}
                          <button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.unpayPayroll(token, locationId, period.id, row.employeeId), onChanged)}>Deshacer</button>
                        </small>
                      )}
                      {closed && !row.paidAt && row.total > 0 && <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => run(() => pay(row), onChanged)}>Pagar</button>}
                    </td>
                  </tr>,
                  open && (
                    <tr key={`${row.employeeId}-days`}>
                      <td colSpan={9} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
                        <ul className="pos-payroll-days">
                          {row.days.map((item) => (
                            <li key={item.date}>
                              <span>{shortDay.format(atNoon(item.date))}</span>
                              {item.absent ? <span className="is-short">No vino. Le tocaba entrar a las {item.pactada}{item.scheduledEnd ? ` y salir a las ${item.scheduledEnd}` : ''}</span> : <span>
                                {item.clockInLabel || 'sin entrada'} a {item.clockOutLabel || 'sin salida'}, {twoDecimals(item.hours)} h
                                {item.halfDay ? ', medio día' : ''}{item.dayDiscount > 0 ? `, ${item.tardinessMin} min de retardo, -${fmt(item.dayDiscount)}` : item.tardinessMin > 0 ? `, llegó ${item.tardinessMin} min tarde, dentro de la tolerancia` : ''}
                                {item.missingPunch === 'SALIDA' ? ', faltó checar la salida: se le cuentan 8 horas' : item.missingPunch === 'ENTRADA' ? ', faltó checar la entrada: se cuenta desde su hora pactada' : ''}
                              </span>}
                              <strong className="q-mono">{fmt(item.dayPay - item.dayDiscount - item.dayFine)}</strong>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ),
                ]
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="pos-inline-form">
        {!closed && shown.length > 0 && !confirming && <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => setConfirming(true)}>Cerrar periodo para pagar</button>}
        {!closed && confirming && (
          <>
            <span>Al cerrar, los totales quedan fijos y la nómina se registra como gasto de sueldos por {fmt(total)}.</span>
            <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => run(() => posApi.closePayroll(token, period.id), () => { setConfirming(false); onChanged() })}>Sí, cerrar</button>
            <button type="button" className="pos-btn" disabled={busy} onClick={() => setConfirming(false)}>Todavía no</button>
          </>
        )}
        {closed && pending.length > 1 && (
          <button
            type="button"
            className="pos-btn"
            disabled={busy}
            onClick={() => run(async () => { for (const row of pending) await pay(row) }, onChanged)}
          >
            Pagar a los {pending.length} que faltan, {fmt(pending.reduce((sum, row) => sum + row.total, 0))}
          </button>
        )}
        {closed && role === 'OWNER' && paid === 0 && <button type="button" className="pos-link" disabled={busy} onClick={() => run(() => posApi.reopenPayroll(token, period.id), onChanged)}>Reabrir para corregir</button>}
      </div>
    </div>
  )
}

function PeriodsTab({ token, locationId, businessId, role }: { token: string; locationId: string; businessId: string; role: string }) {
  const lastMonday = shift(mondayOf(today()), -7)
  const [periods, setPeriods] = useState<PayrollPeriod[] | null>(null)
  const [openId, setOpenId] = useState('')
  const [start, setStart] = useState(mondayOf(today()))
  const [end, setEnd] = useState(shift(mondayOf(today()), 6))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    posApi
      .payrollPeriods(token, businessId)
      .then((data) => {
        if (cancelled) return
        setPeriods(data.items)
        setOpenId((current) => current || data.items.find((item) => item.status !== 'CLOSED')?.id || '')
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los periodos')
      })
    return () => {
      cancelled = true
    }
  }, [token, businessId, version])

  return (
    <section className="pos-report" aria-label="Periodos de nómina">
      <h3>Periodos de nómina</h3>
      <p className="pos-hint">Cada periodo suma las horas anotadas entre sus fechas y calcula cuánto le toca a cada quien. Mientras está abierto se recalcula solo; al cerrarlo quedan fijos los totales y se registran los pagos.</p>
      <form
        className="pos-loan-pay"
        onSubmit={(event) => {
          event.preventDefault()
          setBusy(true)
          setError('')
          posApi
            .addPayrollPeriod(token, businessId, start, end)
            .then((data) => { setOpenId(data.period.id); setVersion((value) => value + 1) })
            .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo crear el periodo'))
            .finally(() => setBusy(false))
        }}
      >
        <label><span>Periodo nuevo, del</span><input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label>
        <label><span>al</span><input type="date" value={end} min={start} onChange={(event) => setEnd(event.target.value)} /></label>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !start || !end || end < start}>Crear periodo</button>
        <button type="button" className="pos-link" onClick={() => { setStart(lastMonday); setEnd(shift(lastMonday, 6)) }}>Usar la semana pasada</button>
      </form>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {periods && !periods.length && <p className="pos-hint">Todavía no hay periodos. Crea el de esta semana para empezar.</p>}
      {periods && periods.length > 0 && (
        <ul className="pos-envelopes">
          {periods.map((period) => {
            const open = openId === period.id
            return (
              <li key={period.id}>
                <div className="pos-envelope-row">
                  <span>
                    <strong>Del {shortDay.format(atNoon(period.startDate))} al {shortDay.format(atNoon(period.endDate))}</strong>
                    <small>{period.status === 'CLOSED' ? 'Cerrado' : 'Abierto, se sigue calculando'}</small>
                  </span>
                  <strong className="q-mono pos-envelope-saved">{fmt(period.total)}</strong>
                  <span className="pos-envelope-actions"><button type="button" className="pos-btn" aria-expanded={open} onClick={() => setOpenId(open ? '' : period.id)}>{open ? 'Ocultar' : period.status === 'CLOSED' ? 'Ver y pagar' : 'Ver cálculo'}</button></span>
                </div>
                {open && <PeriodDetail token={token} locationId={locationId} periodId={period.id} role={role} onChanged={() => setVersion((value) => value + 1)} />}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// ---------- Sueldos ----------

// De lunes a domingo, como se arma la semana; el número es el día para el sistema (0 = domingo).
const weekDays: Array<{ weekday: number; label: string }> = [
  { weekday: 1, label: 'Lun' }, { weekday: 2, label: 'Mar' }, { weekday: 3, label: 'Mié' }, { weekday: 4, label: 'Jue' }, { weekday: 5, label: 'Vie' }, { weekday: 6, label: 'Sáb' }, { weekday: 0, label: 'Dom' },
]

// Segundo sueldo por hora, para quien cubre dos puestos, con el nombre de cada uno.
function SecondRate({ token, businessId, employee, onSaved }: { token: string; businessId: string; employee: PayrollEmployee; onSaved: (next: PayrollEmployee) => void }) {
  const [label, setLabel] = useState(employee.rateLabel || '')
  const [label2, setLabel2] = useState(employee.rateLabel2 || '')
  const [rate2, setRate2] = useState(employee.hourlyRate2 ? String(employee.hourlyRate2) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  return (
    <form
      className="pos-loan-pay pos-schedule"
      onSubmit={(event) => {
        event.preventDefault()
        setBusy(true)
        setError('')
        posApi
          .setPayRate(token, businessId, employee.id, { rateLabel: label.trim() || null, rateLabel2: label2.trim() || null, hourlyRate2: Number(rate2) > 0 ? Number(rate2) : null })
          .then((data) => { onSaved({ ...data.employee, schedule: data.employee.schedule || employee.schedule }); setSaved(true) })
          .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
          .finally(() => setBusy(false))
      }}
    >
      <p className="pos-hint">Para quien cubre dos puestos con sueldo distinto. Al anotar sus horas se elige con cuál trabajó ese día.</p>
      <label><span>Nombre del sueldo de siempre</span><input type="text" maxLength={30} placeholder="Barra" value={label} onChange={(event) => { setSaved(false); setLabel(event.target.value) }} /></label>
      <label><span>Nombre del segundo</span><input type="text" maxLength={30} placeholder="Mesas" value={label2} onChange={(event) => { setSaved(false); setLabel2(event.target.value) }} /></label>
      <label><span>Segundo sueldo por hora $</span><input className="q-mono" type="number" min={0} step="0.0001" inputMode="decimal" placeholder="0" value={rate2} onChange={(event) => { setSaved(false); setRate2(event.target.value) }} /></label>
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy}>Guardar segundo sueldo</button>
      {saved && <span className="pos-hint" role="status">Guardado</span>}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
    </form>
  )
}

// Medio día para quien cobra por día: hasta cuántas horas cuenta como medio día y cuánto se paga.
function HalfDay({ token, businessId, employee, onSaved }: { token: string; businessId: string; employee: PayrollEmployee; onSaved: (next: PayrollEmployee) => void }) {
  const [hours, setHours] = useState(employee.halfDayHours ? String(employee.halfDayHours) : '5')
  const [pay, setPay] = useState(employee.halfDayPay ? String(employee.halfDayPay) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const send = (payload: { halfDayHours: number | null; halfDayPay: number | null }) => {
    setBusy(true)
    setError('')
    posApi
      .setPayRate(token, businessId, employee.id, payload)
      .then((data) => { onSaved({ ...data.employee, schedule: data.employee.schedule || employee.schedule }); setSaved(true) })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }
  return (
    <form className="pos-loan-pay pos-schedule" onSubmit={(event) => { event.preventDefault(); if (Number(hours) > 0 && Number(pay) > 0) send({ halfDayHours: Number(hours), halfDayPay: Number(pay) }) }}>
      <p className="pos-hint">Si ese día trabaja hasta estas horas, cobra el medio día. Con más horas cobra el día completo ({fmt(employee.dailyRate)}), sin importar cuántas sean.</p>
      <label><span>Medio día es hasta, horas</span><input className="q-mono" type="number" min={0} max={24} step="0.5" inputMode="decimal" value={hours} onChange={(event) => { setSaved(false); setHours(event.target.value) }} /></label>
      <label><span>El medio día paga $</span><input className="q-mono" type="number" min={0} step="0.5" inputMode="decimal" placeholder="225" value={pay} onChange={(event) => { setSaved(false); setPay(event.target.value) }} /></label>
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !(Number(hours) > 0) || !(Number(pay) > 0)}>Guardar medio día</button>
      {Number(employee.halfDayPay) > 0 && <button type="button" className="pos-link" disabled={busy} onClick={() => { setPay(''); send({ halfDayHours: null, halfDayPay: null }) }}>Quitar medio día</button>}
      {saved && <span className="pos-hint" role="status">Guardado</span>}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
    </form>
  )
}

// Hora de entrada pactada de una persona, por día. Con ella se calculan los retardos.
function ScheduleEditor({ token, employee, onSaved }: { token: string; employee: PayrollEmployee; onSaved: (schedule: Array<{ weekday: number; startTime: string; endTime?: string | null; dayPay?: number | null }>) => void }) {
  const [times, setTimes] = useState<Record<number, string>>(() => Object.fromEntries((employee.schedule || []).map((entry) => [entry.weekday, entry.startTime])))
  const [ends, setEnds] = useState<Record<number, string>>(() => Object.fromEntries((employee.schedule || []).filter((entry) => entry.endTime).map((entry) => [entry.weekday, entry.endTime as string])))
  const [pays, setPays] = useState<Record<number, string>>(() => Object.fromEntries((employee.schedule || []).filter((entry) => entry.dayPay != null).map((entry) => [entry.weekday, String(entry.dayPay)])))
  const [all, setAll] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const fixed = employee.payType === 'FIXED'
  const daily = employee.payType === 'DAILY'
  const hoursOf = (weekday: number) => {
    if (!times[weekday] || !ends[weekday]) return 0
    const [h1, m1] = times[weekday].split(':').map(Number)
    const [h2, m2] = ends[weekday].split(':').map(Number)
    const minutes = h2 * 60 + m2 - (h1 * 60 + m1)
    return (minutes <= 0 ? minutes + 1440 : minutes) / 60
  }
  const weekHours = weekDays.reduce((sum, day) => sum + hoursOf(day.weekday), 0)

  function save() {
    setBusy(true)
    setError('')
    const schedule = weekDays.filter((day) => times[day.weekday]).map((day) => ({ weekday: day.weekday, startTime: times[day.weekday], endTime: ends[day.weekday] || null, dayPay: (daily || fixed) && Number(pays[day.weekday]) > 0 ? Number(pays[day.weekday]) : null }))
    posApi
      .setSchedule(token, employee.id, schedule)
      .then((data) => { onSaved(data.schedule); setSaved(true) })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  return (
    <div className="pos-schedule">
      <p className="pos-hint">
        A qué hora le toca entrar cada día. Deja en blanco los días que descansa o que no tiene hora fija: esos días no cuentan retardo.
        {fixed ? ' Como tiene sueldo fijo, pon en "Si falta" cuánto se le descuenta el día que le toca y no viene. Los días en blanco no le tocan.' : daily ? ' Si algún día de la semana gana distinto, pon cuánto en "Paga"; en blanco gana su sueldo de siempre.' : ' La salida es opcional.'}
      </p>
      <div className="pos-schedule-days">
        {weekDays.map((day) => (
          <div key={day.weekday} className="pos-schedule-day">
            <strong>{day.label}</strong>
            <label><span>Entra</span><input className="pos-time-input q-mono" type="time" value={times[day.weekday] || ''} onChange={(event) => { setSaved(false); setTimes({ ...times, [day.weekday]: event.target.value }) }} /></label>
            <label><span>Sale</span><input className="pos-time-input q-mono" type="time" disabled={!times[day.weekday]} value={ends[day.weekday] || ''} onChange={(event) => { setSaved(false); setEnds({ ...ends, [day.weekday]: event.target.value }) }} /></label>
            {(daily || fixed) && <label><span>{fixed ? 'Si falta $' : 'Paga $'}</span><input className="pos-time-input q-mono" type="number" min={0} step="0.5" inputMode="decimal" disabled={!times[day.weekday]} placeholder={fixed ? '0' : employee.dailyRate ? String(employee.dailyRate) : '0'} value={pays[day.weekday] || ''} onChange={(event) => { setSaved(false); setPays({ ...pays, [day.weekday]: event.target.value }) }} /></label>}
          </div>
        ))}
      </div>
      {daily && weekDays.some((day) => times[day.weekday]) && (
        <p className="pos-hint">Si trabaja todos sus días gana {fmt(weekDays.filter((day) => times[day.weekday]).reduce((sum, day) => sum + (Number(pays[day.weekday]) > 0 ? Number(pays[day.weekday]) : Number(employee.dailyRate) || 0), 0))} a la semana. El día que no viene, no se le paga.</p>
      )}
      {fixed && Number(employee.dailyRate) > 0 && weekDays.some((day) => times[day.weekday]) && (
        <p className="pos-hint">
          Cumpliendo sus {weekDays.filter((day) => times[day.weekday]).length} días cobra {fmt(employee.dailyRate)} completos.{' '}
          {weekDays.some((day) => Number(pays[day.weekday]) > 0)
            ? `Si falta: ${weekDays.filter((day) => Number(pays[day.weekday]) > 0).map((day) => `${day.label} -${fmt(pays[day.weekday])}`).join(', ')}.`
            : weekHours > 0
              ? `Sin monto por falta, se descuentan las horas del día a ${fmt(Number(employee.dailyRate) / weekHours)} la hora.`
              : 'Sin monto por falta ni hora de salida, no se le descuenta nada.'}
        </p>
      )}
      <div className="pos-inline-form">
        <label className="pos-field">
          <span>Misma entrada para todos los días</span>
          <input className="pos-time-input q-mono" type="time" value={all} onChange={(event) => setAll(event.target.value)} />
        </label>
        <button type="button" className="pos-btn" disabled={!all} onClick={() => { setSaved(false); setTimes(Object.fromEntries(weekDays.map((day) => [day.weekday, all]))) }}>Poner en los 7 días</button>
        <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={save}>Guardar horario</button>
        {saved && <span className="pos-hint" role="status">Guardado</span>}
      </div>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
    </div>
  )
}

function RateRow({ token, businessId, employee, onSaved }: { token: string; businessId: string; employee: PayrollEmployee; onSaved: (next: PayrollEmployee) => void }) {
  const [type, setType] = useState<'DAILY' | 'HOURLY' | 'FIXED'>(employee.payType)
  const current = type === 'HOURLY' ? employee.hourlyRate : employee.dailyRate
  const [rate, setRate] = useState(current ? String(current) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [secondOpen, setSecondOpen] = useState(false)
  const set = employee.schedule || []
  const sameTime = set.length > 0 && set.every((entry) => entry.startTime === set[0].startTime)

  function save(nextType: 'DAILY' | 'HOURLY' | 'FIXED', nextRate: string) {
    const amount = Math.max(0, Number(nextRate) || 0)
    const before = nextType === 'HOURLY' ? employee.hourlyRate : employee.dailyRate
    if (nextType === employee.payType && Math.round(amount * 100) === Math.round(Number(before || 0) * 100)) return
    setBusy(true)
    setError('')
    posApi
      .setPayRate(token, businessId, employee.id, nextType === 'HOURLY' ? { payType: 'HOURLY', hourlyRate: amount } : { payType: nextType, dailyRate: amount })
      .then((data) => onSaved({ ...data.employee, schedule: data.employee.schedule || employee.schedule }))
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'No se pudo guardar'))
      .finally(() => setBusy(false))
  }

  return [
    <tr key={employee.id}>
      <th>{employee.name}<small>{employee.position}</small>{error && <small className="is-short">{error}</small>}</th>
      <td>
        <select aria-label={`Cómo se le paga a ${employee.name}`} disabled={busy} value={type} onChange={(event) => { const next = event.target.value as 'DAILY' | 'HOURLY' | 'FIXED'; setType(next); const kept = next === 'HOURLY' ? employee.hourlyRate : next === employee.payType ? employee.dailyRate : null; setRate(kept ? String(kept) : '') }}>
          <option value="HOURLY">Por hora</option>
          <option value="DAILY">Por día trabajado</option>
          <option value="FIXED">Sueldo fijo por semana</option>
        </select>
      </td>
      <td>
        <input aria-label={`Sueldo de ${employee.name}`} className="pos-tip-input q-mono" type="number" min={0} step="0.0001" inputMode="decimal" placeholder="0" disabled={busy} value={rate} onChange={(event) => setRate(event.target.value)} onBlur={() => save(type, rate)} onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
      </td>
      <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>
        {type === 'HOURLY' && Number(rate) > 0 && (
          <>
            {Number(employee.hourlyRate2) > 0 ? `${employee.rateLabel || 'Sueldo 1'}. ${employee.rateLabel2 || 'Sueldo 2'}: ${fmt(employee.hourlyRate2)} por hora` : ''}{' '}
            <button type="button" className="pos-link" aria-expanded={secondOpen} onClick={() => setSecondOpen(!secondOpen)}>{secondOpen ? 'Cerrar' : Number(employee.hourlyRate2) > 0 ? 'Cambiar segundo sueldo' : 'Agregar segundo sueldo'}</button>{' '}
          </>
        )}
        {type === 'DAILY' && Number(rate) > 0 && (
          <>
            {Number(employee.halfDayPay) > 0 ? `Medio día (hasta ${employee.halfDayHours} h): ${fmt(employee.halfDayPay)}` : ''}{' '}
            <button type="button" className="pos-link" aria-expanded={secondOpen} onClick={() => setSecondOpen(!secondOpen)}>{secondOpen ? 'Cerrar' : Number(employee.halfDayPay) > 0 ? 'Cambiar medio día' : 'Agregar medio día'}</button>{' '}
          </>
        )}
        {Number(rate) > 0 ? (type === 'FIXED' ? 'Se paga completo cada semana; con su horario puesto, el día que falta se le descuenta' : '') : <span className="is-short">Sin sueldo: no se le calcula nada</span>}</td>
      <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>
        {set.length ? (sameTime ? `Entra a las ${set[0].startTime}, ${set.length === 7 ? 'todos los días' : `${set.length} días`}` : `Hora de entrada en ${set.length} días`) : 'Sin hora de entrada: no se le cuentan retardos'}{type === 'FIXED' && !set.some((entry) => entry.endTime || entry.dayPay != null) ? '. Sin monto por falta no se le descuenta nada' : ''}{' '}
        <button type="button" className="pos-link" aria-expanded={scheduleOpen} onClick={() => setScheduleOpen(!scheduleOpen)}>{scheduleOpen ? 'Cerrar' : 'Cambiar horario'}</button>
      </td>
    </tr>,
    secondOpen && type === 'HOURLY' && (
      <tr key={`${employee.id}-second`}>
        <td colSpan={5} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
          <SecondRate token={token} businessId={businessId} employee={employee} onSaved={onSaved} />
        </td>
      </tr>
    ),
    secondOpen && type === 'DAILY' && (
      <tr key={`${employee.id}-half`}>
        <td colSpan={5} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
          <HalfDay token={token} businessId={businessId} employee={employee} onSaved={onSaved} />
        </td>
      </tr>
    ),
    scheduleOpen && (
      <tr key={`${employee.id}-schedule`}>
        <td colSpan={5} style={{ textAlign: 'left', whiteSpace: 'normal' }}>
          <ScheduleEditor token={token} employee={employee} onSaved={(schedule) => onSaved({ ...employee, schedule })} />
        </td>
      </tr>
    ),
  ]
}

function RatesTab({ token, businessId }: { token: string; businessId: string }) {
  const [items, setItems] = useState<PayrollEmployee[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .payrollEmployees(token, businessId)
      .then((data) => {
        if (!cancelled) setItems(data.items)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el equipo')
      })
    return () => {
      cancelled = true
    }
  }, [token, businessId])

  return (
    <section className="pos-report" aria-label="Sueldos">
      <h3>Sueldos</h3>
      <p className="pos-hint">Cuánto gana cada quien: por hora, por día trabajado o un sueldo fijo por semana. Con esto y las horas anotadas se calcula la nómina. Se guarda al salir de la casilla. La hora de entrada sirve para los retardos: después de 6 minutos se descuentan $2 por minuto.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {items && !items.length && <p className="pos-hint">No hay nadie en el equipo. Agrégalos en Configuración.</p>}
      {items && items.length > 0 && (
        <div className="pos-report-scroll">
          <table className="pos-report-table">
            <thead><tr><th>Persona</th><th>Cómo se le paga</th><th>Cuánto $</th><th /><th>Hora de entrada</th></tr></thead>
            <tbody>
              {items.map((employee) => <RateRow key={employee.id} token={token} businessId={businessId} employee={employee} onSaved={(next) => setItems((list) => (list || []).map((item) => (item.id === next.id ? next : item)))} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// Nómina: horas por día (a mano o del checador), cálculo por periodo y registro de pagos.
export function NominaPage() {
  const { token, memberships } = useAuth()
  const locations = useMemo(
    () =>
      memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name, role: membership.role, businessId: membership.business.id })),
      ),
    [memberships],
  )
  const [locationId, setLocationId] = usePosLocationId()
  const [tab, setTab] = useState<Tab>('hours')
  const location = locations.find((item) => item.id === locationId) || locations[0]
  const canManage = !getPosStaff() && Boolean(location && managerRoles.includes(location.role))

  if (!location) {
    return (
      <div className="pos-shell">
        <p className="pos-alert pos-alert-error">Tu cuenta no tiene una sucursal asignada.</p>
      </div>
    )
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'hours', label: 'Horas de la semana' },
    { id: 'month', label: 'Resumen del mes' },
    { id: 'file', label: 'Archivo del checador' },
    { id: 'periods', label: 'Periodos y pagos' },
    ...(canSetupRole(location?.role) ? [{ id: 'rates' as Tab, label: 'Sueldos' }] : []),
  ]
  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">{location.name}</span>
        </div>
        <PosNav current="nomina" />
        <div className="pos-top-actions">
          {tabs.map((item) => (
            <button key={item.id} type="button" className={`pos-tab${tab === item.id ? ' is-active' : ''}`} aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>
          ))}
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select value={location.id} onChange={(event) => setLocationId(event.target.value)}>
                {locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          )}
        </div>
      </header>
      {!canManage && <p className="pos-alert pos-alert-error" role="alert">La nómina la maneja la administración, desde su cuenta y sin PIN.</p>}
      {canManage && token && tab === 'hours' && <HoursTab token={token} locationId={location.id} />}
      {canManage && token && tab === 'month' && <MonthTab token={token} locationId={location.id} />}
      {canManage && token && tab === 'file' && <FileTab token={token} locationId={location.id} onSeeWeek={() => setTab('hours')} />}
      {canManage && token && tab === 'periods' && <PeriodsTab token={token} locationId={location.id} businessId={location.businessId} role={location.role} />}
      {canManage && token && tab === 'rates' && <RatesTab token={token} businessId={location.businessId} />}
    </div>
  )
}
