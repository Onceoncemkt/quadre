import { useState } from 'react'
import type { FormEvent } from 'react'
import { posApi } from '../../lib/posApi'
import type { Supplier } from '../../lib/posApi'

type Category = { id: string; name: string }

// Proveedores del negocio: nombre y la categoría en la que suele caer lo que se les compra.
// Al capturar un gasto se elige el proveedor y la categoría se pone sola.
export function SuppliersPanel({ token, locationId, suppliers, categories, onChange }: { token: string; locationId: string; suppliers: Supplier[]; categories: Category[]; onChange: (next: Supplier[]) => void }) {
  const [name, setName] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState('')

  async function run(action: () => Promise<{ suppliers: Supplier[] }>) {
    setBusy(true)
    setError('')
    try {
      onChange((await action()).suppliers)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
      setRemoving('')
    }
  }

  function add(event: FormEvent) {
    event.preventDefault()
    if (name.trim().length < 2) return
    run(async () => {
      const next = await posApi.addSupplier(token, locationId, { name: name.trim(), categoryId: categoryId || null })
      setName('')
      setCategoryId('')
      return next
    })
  }

  return (
    <section className="pos-card" aria-label="Proveedores">
      <h2>Proveedores</h2>
      <p className="pos-hint">Cada proveedor con su categoría habitual. Al registrar un gasto eliges el proveedor y la categoría se llena sola; se puede cambiar en ese gasto.</p>
      {error && <p className="pos-error" role="alert">{error}</p>}
      <form className="pos-inline-form" onSubmit={add}>
        <input aria-label="Nombre del proveedor" placeholder="Proveedor nuevo" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        <select aria-label="Categoría del proveedor nuevo" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">Sin categoría fija</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
        <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || name.trim().length < 2}>Agregar proveedor</button>
      </form>
      {!suppliers.length && <p className="pos-hint">Aún no hay proveedores registrados.</p>}
      {suppliers.length > 0 && (
        <ul className="pos-supplier-list">
          {suppliers.map((supplier) => (
            <li key={supplier.id}>
              <strong>{supplier.name}</strong>
              <select
                aria-label={`Categoría de ${supplier.name}`}
                disabled={busy}
                value={supplier.categoryId || ''}
                onChange={(event) => run(() => posApi.patchSupplier(token, locationId, supplier.id, { categoryId: event.target.value || null }))}
              >
                <option value="">Sin categoría fija</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
              {removing === supplier.id ? (
                <span className="pos-inline-form">
                  <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => run(() => posApi.patchSupplier(token, locationId, supplier.id, { active: false }))}>Sí, quitar</button>
                  <button type="button" className="pos-btn" onClick={() => setRemoving('')}>No</button>
                </span>
              ) : (
                <button type="button" className="pos-link" disabled={busy} onClick={() => setRemoving(supplier.id)}>Quitar</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
