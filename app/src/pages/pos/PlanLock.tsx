import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { usePlanLock } from '../../lib/plan'
import type { PlanFeature } from '../../lib/plan'
import { usePosCanSetup } from '../../lib/posLocation'
import { PosNav } from './PosNav'
import type { PosSection } from './PosNav'
import './pos.css'

// Aviso de una función que no viene en el plan del negocio.
export function PlanNotice({ name, plan }: { name: string; plan: string }) {
  const canSetup = usePosCanSetup()
  return (
    <section className="pos-card" aria-label={`${name}: disponible en el plan ${plan}`}>
      <h3>{name} está en el plan {plan}</h3>
      <p className="pos-hint">Tu plan actual no incluye esta función. Al cambiar de plan se activa al momento y conservas todo lo que ya tienes. La pantalla de cocina, la facturación y la carta en línea también se contratan como módulo.</p>
      {canSetup ? <Link className="pos-btn pos-btn-primary" to="/pos/plan">Ver planes</Link> : <p className="pos-hint">Pide a la persona dueña de la cuenta que revise los planes.</p>}
    </section>
  )
}

// Muestra el contenido si el plan lo incluye; si no, el aviso.
export function PlanLock({ feature, name, children }: { feature: PlanFeature; name: string; children: ReactNode }) {
  const plan = usePlanLock()(feature)
  return plan ? <PlanNotice name={name} plan={plan} /> : <>{children}</>
}

// Lo mismo para una pantalla completa: conserva el menú para poder salir de ahí.
export function PlanPageLock({ feature, name, section, children }: { feature: PlanFeature; name: string; section: PosSection; children: ReactNode }) {
  const plan = usePlanLock()(feature)
  if (!plan) return <>{children}</>
  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
        </div>
        <PosNav current={section} />
      </header>
      <main className="pos-plan">
        <PlanNotice name={name} plan={plan} />
      </main>
    </div>
  )
}
