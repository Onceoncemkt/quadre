import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { FirstSteps as Steps } from '../../lib/posApi'

const copy: Record<string, { title: string; text: string; to?: string; action?: string }> = {
  menu: { title: 'Carga tu menú', text: 'Impórtalo desde Excel o da de alta tus productos.', to: '/pos/menu', action: 'Ir a Menú' },
  mesas: { title: 'Arma tu salón', text: 'Crea tus áreas y mesas y acomódalas en el mapa.', to: '/pos/config', action: 'Ir a Configuración' },
  equipo: { title: 'Da de alta a tu equipo', text: 'Cada mesero y cajero entra con su propio PIN.', to: '/pos/config', action: 'Ir a Equipo' },
  turno: { title: 'Abre tu primer turno', text: 'Aquí en Sala, con el botón Caja y tu fondo inicial.' },
}
const hiddenKey = (locationId: string) => `quadre_primeros_pasos_${locationId}`

type View = 'open' | 'min' | 'off'

// Guía de arranque en la Sala: qué falta para operar. "Ocultar" la deja en un renglón del que se
// puede volver a abrir; "Quitar" la retira para siempre. Desaparece sola al terminar.
export function FirstSteps({ token, locationId }: { token: string; locationId: string }) {
  const [data, setData] = useState<Steps | null>(null)
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem(hiddenKey(locationId))
      // "1" es de la primera versión, que ocultaba sin regreso: ahora queda minimizada.
      return saved === 'off' ? 'off' : saved === 'min' || saved === '1' ? 'min' : 'open'
    } catch {
      return 'open'
    }
  })
  const hidden = view === 'off'
  const show = (next: View) => {
    try {
      if (next === 'open') localStorage.removeItem(hiddenKey(locationId))
      else localStorage.setItem(hiddenKey(locationId), next)
    } catch {
      // Sin almacenamiento, el cambio vale solo en esta visita.
    }
    setView(next)
  }

  useEffect(() => {
    if (hidden) return
    let cancelled = false
    posApi
      .firstSteps(token, locationId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId, hidden])

  if (hidden || !data || data.done) return null
  const left = data.steps.filter((step) => !step.done).length
  const summary = left === 1 ? 'Te falta 1 paso para operar con Quadre.' : `Te faltan ${left} pasos para operar con Quadre.`

  if (view === 'min') {
    return (
      <section className="pos-first pos-first-min" aria-label="Primeros pasos">
        <p><strong>Primeros pasos.</strong> {summary}</p>
        <div className="pos-first-actions">
          <button type="button" className="pos-link" onClick={() => show('open')}>Mostrar</button>
          <button type="button" className="pos-link" onClick={() => show('off')}>Quitar</button>
        </div>
      </section>
    )
  }

  return (
    <section className="pos-first" aria-label="Primeros pasos">
      <div className="pos-first-head">
        <div>
          <h2>Primeros pasos</h2>
          <p>{summary}</p>
        </div>
        <button type="button" className="pos-link" onClick={() => show('min')}>Ocultar</button>
      </div>
      <ol className="pos-first-list">
        {data.steps.map((step) => {
          const item = copy[step.id]
          if (!item) return null
          return (
            <li key={step.id} className={step.done ? 'is-done' : undefined}>
              <span className="pos-first-mark" aria-hidden="true" />
              <span className="pos-first-text">
                <strong>{item.title}{step.done ? ' (listo)' : ''}</strong>
                <small>{item.text}</small>
              </span>
              {!step.done && item.to && <Link to={item.to} className="pos-btn">{item.action}</Link>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
