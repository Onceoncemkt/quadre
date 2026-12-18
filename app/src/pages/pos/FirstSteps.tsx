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

// Guía de arranque en la Sala: qué falta para operar. Desaparece sola al terminar o al ocultarla.
export function FirstSteps({ token, locationId }: { token: string; locationId: string }) {
  const [data, setData] = useState<Steps | null>(null)
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(hiddenKey(locationId)) === '1'
    } catch {
      return false
    }
  })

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

  return (
    <section className="pos-first" aria-label="Primeros pasos">
      <div className="pos-first-head">
        <div>
          <h2>Primeros pasos</h2>
          <p>{left === 1 ? 'Te falta 1 paso para operar con Quadre.' : `Te faltan ${left} pasos para operar con Quadre.`}</p>
        </div>
        <button
          type="button"
          className="pos-link"
          onClick={() => {
            try {
              localStorage.setItem(hiddenKey(locationId), '1')
            } catch {
              // Sin almacenamiento, se oculta solo en esta visita.
            }
            setHidden(true)
          }}
        >
          Ocultar
        </button>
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
