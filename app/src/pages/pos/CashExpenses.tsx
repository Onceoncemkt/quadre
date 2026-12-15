import { useEffect, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { CashExpenses as Data } from '../../lib/posApi'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })

// Gastos del día pagados con efectivo de la caja. El corte los resta solo.
export function CashExpenses({ token, locationId, onClose }: { token: string; locationId: string; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [concept, setConcept] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    posApi
      .cashExpenses(token, locationId)
      .then((next) => {
        if (!cancelled) setData(next)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer los gastos')
      })
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  async function act(action: () => Promise<Data>) {
    setBusy(true)
    setError('')
    try {
      setData(await action())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  // Con catálogo cargado, todo gasto lleva categoría elegida.
  const categories = data?.categories || []
  const suppliers = data?.suppliers || []
  // Con proveedor elegido no hace falta escribir en qué se gastó.
  const valid = (concept.trim().length >= 2 || supplierId !== '') && Number(amount) > 0 && (categories.length === 0 || categoryId !== '')

  return (
    <section className="pos-mine" aria-label="Gastos de caja de hoy">
      <div className="pos-mine-head">
        <h2>Gastos de caja de hoy</h2>
        <button type="button" className="pos-btn" onClick={onClose}>Cerrar</button>
      </div>
      <p className="pos-hint">Lo que se paga con efectivo de la caja: hielo, gas, una compra de emergencia. El corte lo resta solo del efectivo que debe haber.</p>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <form
        className="pos-inline-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid) return
          act(async () => {
            const next = await posApi.addCashExpense(token, locationId, { ...(concept.trim() ? { concept: concept.trim() } : {}), amount: Number(amount), ...(categoryId ? { categoryId } : {}), ...(supplierId ? { supplierId } : {}) })
            setConcept('')
            setSupplierId('')
            setAmount('')
            return next
          })
        }}
      >
        {suppliers.length > 0 && (
          <select
            aria-label="Proveedor"
            value={supplierId}
            onChange={(event) => {
              const next = suppliers.find((supplier) => supplier.id === event.target.value)
              setSupplierId(event.target.value)
              // El proveedor trae su categoría habitual; se puede cambiar en este gasto.
              if (next?.categoryId) setCategoryId(next.categoryId)
            }}
          >
            <option value="">Sin proveedor</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
        )}
        <input aria-label="En qué se gastó" placeholder={supplierId ? 'Detalle (opcional)' : 'En qué se gastó'} maxLength={120} value={concept} onChange={(event) => setConcept(event.target.value)} />
        <label className="pos-field">
          $
          <input aria-label="Cuánto" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </label>
        <select aria-label="Categoría del gasto" required={categories.length > 0} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">{categories.length ? 'Elige la categoría' : 'Gastos de caja (general)'}</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !valid}>Registrar gasto</button>
      </form>

      {data && (
        <>
          <dl className="pos-mine-nums">
            <div><dt>Gastado hoy de la caja</dt><dd>{money.format(Number(data.total))}</dd><small>{data.expenses.length === 1 ? '1 gasto' : `${data.expenses.length} gastos`}</small></div>
            <div><dt>Por descontar en el corte</dt><dd>{money.format(Number(data.pending))}</dd><small>lo que aún no entra a un corte</small></div>
          </dl>
          {data.expenses.length > 0 && (
            <ul className="pos-mine-list">
              {data.expenses.map((expense) => (
                <li key={expense.id}>
                  <span>{expense.concept}{expense.supplier && expense.supplier !== expense.concept ? `, ${expense.supplier}` : ''}, {expense.category}{expense.by ? `, ${expense.by}` : ''}, {clock.format(new Date(expense.at))}</span>
                  <span>
                    {expense.closed ? 'ya en un corte' : (
                      <button type="button" className="pos-link" disabled={busy} onClick={() => act(() => posApi.removeCashExpense(token, locationId, expense.id))}>Quitar</button>
                    )}
                  </span>
                  <strong>{money.format(Number(expense.amount))}</strong>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
