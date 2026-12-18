import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { addAddon, addBranch, removeAddon, removeBranch, getBilling, openBillingPortal, startCheckout } from '../../lib/api'
import { forgetPlanLocks } from '../../lib/plan'
import type { Billing } from '../../lib/api'
import { usePosLocationId } from '../../lib/posLocation'
import { useAuth } from '../../state/auth'
import { PosNav } from './PosNav'
import './pos.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
const dateText = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' })

// Cómo está la cuenta, dicho en una línea.
function statusLine(billing: Billing) {
  if (billing.reason === 'PRUEBA') return `Prueba gratis: ${billing.daysLeft === 1 ? 'queda 1 día' : `quedan ${billing.daysLeft} días`}. Durante la prueba tienes todas las funciones.`
  if (billing.reason === 'PRUEBA_VENCIDA') return 'Tu prueba gratis terminó. Elige un plan para seguir operando; tus datos siguen guardados.'
  if (billing.reason === 'ACTIVA') return `Plan ${billing.planName} activo.${billing.currentPeriodEnd ? ` Próximo cobro: ${dateText.format(new Date(billing.currentPeriodEnd))}.` : ''}`
  if (billing.reason === 'CORTESIA') return `Plan ${billing.planName} de cortesía${billing.currentPeriodEnd ? `, vigente hasta el ${dateText.format(new Date(billing.currentPeriodEnd))}` : ''}.`
  if (billing.reason === 'PAGO_PENDIENTE') return 'No se pudo cobrar tu último pago. Actualiza tu tarjeta para mantener el servicio.'
  if (billing.reason === 'PAGO_INCOMPLETO') return 'Tu pago quedó a medias. Termínalo para activar tu plan.'
  if (billing.reason === 'CANCELADA') return 'Tu suscripción está cancelada. Elige un plan para volver a operar; tus datos siguen guardados.'
  return 'Tu plan venció. Elige un plan para seguir operando; tus datos siguen guardados.'
}

// Plan y pago: el estado de la cuenta, los tres planes y el acceso al cobro.
export function PlanPage() {
  const { token, memberships, refreshMe } = useAuth()
  const [locationId, setLocationId] = usePosLocationId()
  const [branchName, setBranchName] = useState('')
  const [removing, setRemoving] = useState(false)
  const [removeName, setRemoveName] = useState('')
  const membership = memberships.find((item) => item.business.locations.some((location) => location.id === locationId)) || memberships[0]
  const businessId = membership?.business.id || ''
  const [billing, setBilling] = useState<Billing | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [cycle, setCycle] = useState<'MES' | 'ANUAL'>('MES')
  // Módulo que se está por contratar o quitar, en espera de confirmación.
  const [addonAsk, setAddonAsk] = useState('')
  const [addonDone, setAddonDone] = useState('')
  const paid = new URLSearchParams(window.location.search).get('pago') === 'listo'
  // El plan que la persona eligió en el sitio antes de registrarse.
  const wanted = (() => {
    try {
      return localStorage.getItem('quadre_plan_interes') || ''
    } catch {
      return ''
    }
  })()

  useEffect(() => {
    if (!token || !businessId) return
    let cancelled = false
    const load = () =>
      getBilling({ token, businessId })
        .then((data) => {
          if (!cancelled) setBilling(data)
        })
        .catch((caught) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer tu plan')
        })
    load()
    // Al volver de pagar, Stripe tarda unos segundos en avisar: se vuelve a consultar.
    const timer = paid ? window.setInterval(load, 3000) : 0
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [token, businessId, paid])

  function go(action: () => Promise<{ url: string }>, key: string) {
    setBusy(key)
    setError('')
    action()
      .then((data) => {
        window.location.href = data.url
      })
      .catch((caught) => {
        setError(caught instanceof Error ? caught.message : 'No se pudo abrir el cobro')
        setBusy('')
        // El servidor pudo haber corregido el estado de la cuenta: se vuelve a leer.
        if (token) getBilling({ token, businessId }).then(setBilling).catch(() => undefined)
      })
  }

  // Otra sucursal: se crea, se recarga la lista de negocios y se pasa a ella.
  async function createBranch(event: FormEvent) {
    event.preventDefault()
    if (!token || !branchName.trim()) return
    setBusy('branch')
    setError('')
    try {
      const created = await addBranch({ token, businessId, name: branchName.trim() })
      await refreshMe()
      setBranchName('')
      setBilling(null)
      setLocationId(created.location.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo crear la sucursal')
    } finally {
      setBusy('')
    }
  }

  // Eliminar la sucursal que se está viendo: pide escribir su nombre y regresa a otra.
  async function deleteBranch(event: FormEvent) {
    event.preventDefault()
    if (!token) return
    setBusy('remove')
    setError('')
    try {
      await removeBranch({ token, businessId, name: removeName })
      setRemoving(false)
      setRemoveName('')
      setBilling(null)
      setLocationId('')
      await refreshMe()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo eliminar la sucursal')
    } finally {
      setBusy('')
    }
  }

  const off = billing?.branchDiscount || 0
  if (!membership) {
    return <div className="pos-shell"><p className="pos-alert pos-alert-error">Tu cuenta no tiene un negocio asignado.</p></div>
  }
  async function changeAddon(id: string, name: string, active: boolean) {
    if (!token) return
    setBusy(`addon-${id}`)
    setError('')
    setAddonDone('')
    try {
      const next = active ? await removeAddon({ token, businessId, addon: id }) : await addAddon({ token, businessId, addon: id })
      setBilling(next)
      forgetPlanLocks()
      setAddonDone(active ? `Se quitó el módulo ${name}.` : `Módulo ${name} activo.`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo cambiar el módulo')
    } finally {
      setBusy('')
      setAddonAsk('')
    }
  }

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          <Link to="/pos" className="pos-back">Quadre</Link>
          <span className="pos-place">{membership.business.name}</span>
        </div>
        <PosNav current="plan" />
      </header>
      <main className="pos-plan">
        <h2>Plan y pago</h2>
        {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
        {!billing && !error && <p className="pos-hint">Cargando…</p>}
        {billing && (
          <>
            {paid && billing.reason !== 'ACTIVA' && <p className="pos-alert">Recibimos tu pago. Tu plan se activa en unos segundos.</p>}
            {paid && billing.reason === 'ACTIVA' && <p className="pos-alert">Pago confirmado. Tu plan {billing.planName} ya está activo.</p>}
            <p className={`pos-plan-status${billing.blocked ? ' is-blocked' : ''}`}>{statusLine(billing)}</p>
            {billing.subscribed && billing.canManage && (
              <p>
                <button type="button" className="pos-btn" disabled={Boolean(busy)} onClick={() => token && go(() => openBillingPortal({ token, businessId }), 'portal')}>
                  {busy === 'portal' ? 'Abriendo…' : 'Administrar pago, tarjeta y recibos'}
                </button>
              </p>
            )}
            {!billing.canManage && <p className="pos-hint">El plan lo contrata y lo cambia el dueño del negocio.</p>}
            {!billing.subscribed && (
              <div className="pos-tabs" role="group" aria-label="Forma de pago">
                <button type="button" className={`pos-tab${cycle === 'MES' ? ' is-active' : ''}`} aria-pressed={cycle === 'MES'} onClick={() => setCycle('MES')}>Pago mensual</button>
                <button type="button" className={`pos-tab${cycle === 'ANUAL' ? ' is-active' : ''}`} aria-pressed={cycle === 'ANUAL'} onClick={() => setCycle('ANUAL')}>Pago anual, 2 meses gratis</button>
              </div>
            )}
            {off > 0 && !billing.subscribed && <p className="pos-alert">Por ser una sucursal adicional, este plan tiene {off}% de descuento mientras tu otra sucursal siga contratada. Ya está aplicado en los precios.</p>}
            <ul className="pos-plan-list">
              {billing.plans.map((plan) => {
                const current = billing.subscribed && billing.plan === plan.tier
                const yearly = cycle === 'ANUAL' && !billing.subscribed
                return (
                  <li key={plan.tier} className={`pos-plan-card${current || (!billing.subscribed && wanted === plan.tier) ? ' is-picked' : ''}`}>
                    <h3>{plan.name}</h3>
                    <p className="pos-hint">{plan.tagline}</p>
                    <p className="pos-plan-price">
                      <strong>{money.format(Math.round((yearly ? plan.yearly : plan.price) * (1 - off / 100)))}</strong>
                      <span>{yearly ? ' al año + IVA' : ' al mes + IVA'}</span>
                      {yearly && <small>Pagas 10 meses y usas 12.</small>}
                      {off > 0 && !billing.subscribed && <small>Precio sin descuento: {money.format(yearly ? plan.yearly : plan.price)}.</small>}
                      {!yearly && plan.launch && plan.price < plan.list && <small>Precio de lanzamiento{plan.launchUntil ? ` si contratas antes del ${dateText.format(new Date(plan.launchUntil))}` : ''}. Precio regular: {money.format(plan.list)}.</small>}
                    </p>
                    <ul className="pos-plan-features">
                      {plan.details
                        ? plan.details.map((item) => <li key={item.name}><b>{item.name}</b><span>{item.text}</span></li>)
                        : plan.features.map((feature) => <li key={feature}><b>{feature}</b></li>)}
                    </ul>
                    {current ? (
                      <p className="pos-plan-current">Tu plan actual</p>
                    ) : billing.canManage && !billing.subscribed ? (
                      <button type="button" className="pos-btn pos-btn-primary pos-btn-block" disabled={Boolean(busy) || !billing.ready} onClick={() => token && go(() => startCheckout({ token, businessId, plan: plan.tier, cycle }), plan.tier)}>
                        {busy === plan.tier ? 'Abriendo el pago…' : `Contratar ${plan.name}`}
                      </button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            {billing.subscribed && billing.canManage && <p className="pos-hint">Para cambiar de plan o cancelar, entra a "Administrar pago".</p>}
            {!billing.ready && billing.canManage && <p className="pos-hint">El pago en línea se activa en breve. Si quieres contratar hoy, escríbenos.</p>}
            <p className="pos-hint">Precio por sucursal, con usuarios y dispositivos ilimitados. Sin plazo forzoso: cancelas cuando quieras.</p>
            {billing.addons && billing.addons.length > 0 && billing.reason !== 'CORTESIA' && (
              <section className="pos-plan-addons" aria-label="Módulos">
                <h3>Módulos</h3>
                <p className="pos-hint">
                  {billing.subscribed
                    ? 'Súmalos a tu plan cuando los necesites. Se cobran en el mismo recibo y los quitas cuando quieras.'
                    : billing.reason === 'PRUEBA'
                      ? 'Durante la prueba ya los tienes. Al contratar tu plan podrás sumar los que quieras conservar.'
                      : 'Se suman a un plan contratado. Elige primero tu plan.'}
                </p>
                {addonDone && <p className="pos-alert" role="status">{addonDone}</p>}
                <ul className="pos-addon-list">
                  {billing.addons.map((addon) => (
                    <li key={addon.id}>
                      <div>
                        <b>{addon.name}</b>
                        <span>{addon.text}</span>
                      </div>
                      <div className="pos-addon-side">
                        <strong>{money.format(addon.price)}<small> al mes + IVA</small></strong>
                        {addon.active && <span className="pos-addon-on">Activo</span>}
                        {billing.subscribed && billing.canManage && addonAsk !== addon.id && (
                          <button type="button" className={addon.active ? 'pos-link' : 'pos-btn'} disabled={Boolean(busy)} onClick={() => { setAddonAsk(addon.id); setAddonDone('') }}>{addon.active ? 'Quitar' : 'Agregar'}</button>
                        )}
                      </div>
                      {addonAsk === addon.id && (
                        <div className="pos-addon-confirm">
                          <p className="pos-hint">
                            {addon.active
                              ? 'Deja de cobrarse y la función se apaga en este momento. Lo que no usaste del periodo se abona a tu siguiente recibo.'
                              : 'Se cobra ahora a tu tarjeta guardada la parte que corresponde a lo que queda de tu periodo, y después va en el recibo de tu plan. Con pago anual se cobra por año, con los mismos 2 meses gratis.'}
                          </p>
                          <button type="button" className={`pos-btn ${addon.active ? 'pos-btn-danger' : 'pos-btn-primary'}`} disabled={Boolean(busy)} onClick={() => changeAddon(addon.id, addon.name, addon.active)}>
                            {busy === `addon-${addon.id}` ? 'Un momento…' : addon.active ? 'Quitar módulo' : 'Confirmar y pagar'}
                          </button>
                          <button type="button" className="pos-btn" disabled={Boolean(busy)} onClick={() => setAddonAsk('')}>Cancelar</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {billing.canManage && (
              <section className="pos-plan-branch" aria-label="Otra sucursal">
                <h3>Otra sucursal</h3>
                <p className="pos-hint">Cada sucursal lleva su propio menú, sus mesas, su caja y su plan, y las ves todas con esta misma cuenta. La nueva empieza con 14 días de prueba y después se contrata aparte, con 20% de descuento mientras tengas otra sucursal pagando precio completo.</p>
                {memberships.length > 1 && <p className="pos-hint">Tus sucursales: {memberships.map((item) => item.business.name).join(', ')}.</p>}
                <form className="pos-inline-form" onSubmit={createBranch}>
                  <label className="pos-sr" htmlFor="branch-name">Nombre de la sucursal</label>
                  <input id="branch-name" type="text" maxLength={80} minLength={2} required placeholder="Nombre de la sucursal" value={branchName} onChange={(event) => setBranchName(event.target.value)} />
                  <button type="submit" className="pos-btn" disabled={Boolean(busy)}>{busy === 'branch' ? 'Creando…' : 'Agregar sucursal'}</button>
                </form>
                {memberships.filter((item) => item.role === 'OWNER').length > 1 && !billing.subscribed && (
                  <div className="pos-plan-remove">
                    {!removing && <button type="button" className="pos-link" onClick={() => { setRemoving(true); setRemoveName(''); setError('') }}>Eliminar la sucursal {membership.business.name}</button>}
                    {removing && (
                      <form className="pos-inline-form" onSubmit={deleteBranch}>
                        <p className="pos-hint">Solo se elimina una sucursal sin ventas. Se borran su menú, sus mesas y su equipo, y no se puede deshacer. Escribe <strong>{membership.business.name}</strong> para confirmar.</p>
                        <label className="pos-sr" htmlFor="remove-name">Nombre de la sucursal a eliminar</label>
                        <input id="remove-name" type="text" maxLength={80} required placeholder={membership.business.name} value={removeName} onChange={(event) => setRemoveName(event.target.value)} />
                        <button type="submit" className="pos-btn pos-btn-danger" disabled={Boolean(busy)}>{busy === 'remove' ? 'Eliminando…' : 'Eliminar sucursal'}</button>
                        <button type="button" className="pos-btn" onClick={() => setRemoving(false)}>Cancelar</button>
                      </form>
                    )}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}
