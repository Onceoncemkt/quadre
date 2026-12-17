import { useEffect, useState } from 'react'
import * as posApi from '../../lib/posApi'
import type { SurveyResults } from '../../lib/posApi'

// Fecha AAAA-MM-DD en hora del centro de México, hace tantos días.
function dayAgo(days: number) {
  return new Date(Date.now() - 6 * 3600000 - days * 86400000).toISOString().slice(0, 10)
}

const PERIODS = [
  { id: 'today', label: 'Hoy', days: 0 },
  { id: 'week', label: 'Últimos 7 días', days: 6 },
  { id: 'month', label: 'Últimos 30 días', days: 29 },
]
const QUESTIONS: Array<{ key: 'service' | 'food' | 'wait' | 'recommend'; label: string }> = [
  { key: 'service', label: 'Atención' },
  { key: 'food', label: 'Comida y bebida' },
  { key: 'wait', label: 'Tiempo de espera' },
  { key: 'recommend', label: 'Recomendación' },
]
const score = (value: number | null) => (value === null ? 'Sin datos' : value.toFixed(1))

export function SurveysView({ token, locationId }: { token: string; locationId: string }) {
  const [period, setPeriod] = useState('week')
  const [onlyLow, setOnlyLow] = useState(false)
  const [data, setData] = useState<SurveyResults | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    const days = PERIODS.find((item) => item.id === period)?.days ?? 6
    posApi
      .surveys(token, locationId, dayAgo(days), dayAgo(0))
      .then((result) => {
        if (!cancelled) {
          setData(result)
          setError('')
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron cargar las encuestas')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId, period])

  const low = data ? data.answers.filter((answer) => answer.low) : []
  const shown = data ? (onlyLow ? low : data.answers) : []
  return (
    <section className="pos-report" aria-label="Encuestas de clientes">
      <h3>Encuestas de clientes</h3>
      <p className="pos-hint">Lo que contestan tus clientes desde el código de su cuenta. Cada respuesta trae su mesa y quién la atendió.</p>
      <div className="pos-inline-form" role="group" aria-label="Periodo">
        {PERIODS.map((item) => (
          <button key={item.id} type="button" className={`pos-tab${period === item.id ? ' is-active' : ''}`} aria-pressed={period === item.id} onClick={() => setPeriod(item.id)}>{item.label}</button>
        ))}
      </div>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {data && data.count === 0 && <p className="pos-alert" role="status">Todavía no hay encuestas en este periodo. El código sale al final de cada cuenta impresa.</p>}
      {data && data.count > 0 && (
        <>
          {low.length > 0 && (
            <p className="pos-alert pos-alert-error" role="status">
              {low.length === 1 ? 'Hay 1 calificación baja' : `Hay ${low.length} calificaciones bajas`} en este periodo (alguna respuesta de 1 o 2).{' '}
              <button type="button" className="pos-link" onClick={() => setOnlyLow(!onlyLow)}>{onlyLow ? 'Ver todas' : 'Ver solo esas'}</button>
            </p>
          )}
          <dl className="pos-report-figures">
            <div><dt>Calificación general</dt><dd className="q-mono">{score(data.average)}</dd><small>De 5, en {data.count === 1 ? '1 encuesta' : `${data.count} encuestas`}</small></div>
            {QUESTIONS.map((question) => (
              <div key={question.key}><dt>{question.label}</dt><dd className="q-mono">{score(data.questions[question.key])}</dd></div>
            ))}
          </dl>

          <h3>Por mesero</h3>
          <table className="pos-report-table pos-survey-table">
            <thead><tr><th>Mesero</th><th>Encuestas</th><th>Atención</th><th>General</th></tr></thead>
            <tbody>
              {data.waiters.map((waiter) => (
                <tr key={waiter.name}><td>{waiter.name}</td><td>{waiter.count}</td><td>{score(waiter.service)}</td><td>{score(waiter.average)}</td></tr>
              ))}
            </tbody>
          </table>

          <h3>{onlyLow ? 'Calificaciones bajas' : 'Respuestas'}</h3>
          <div className="pos-survey-scroll">
          <table className="pos-report-table pos-survey-table">
            <thead><tr><th>Fecha</th><th>Mesa</th><th>Mesero</th><th>Atención</th><th>Comida</th><th>Espera</th><th>Recomienda</th><th>Comentario</th></tr></thead>
            <tbody>
              {shown.map((answer) => (
                <tr key={answer.id} className={answer.low ? 'is-low' : undefined}>
                  <td>{new Date(answer.at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{answer.place || ''}{answer.folio ? ` (cuenta ${answer.folio})` : ''}</td>
                  <td>{answer.waiter || ''}</td>
                  <td>{answer.service}</td><td>{answer.food}</td><td>{answer.wait}</td><td>{answer.recommend}</td>
                  <td>{answer.comment || ''}{answer.contact ? `${answer.comment ? ' ' : ''}(Dejó sus datos: ${answer.contact})` : ''}</td>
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
