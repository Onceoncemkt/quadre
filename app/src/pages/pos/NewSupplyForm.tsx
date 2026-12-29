import { useState } from 'react'
import type { Supply, SupplyUnit } from '../../lib/posApi'

const unitLabels: Record<SupplyUnit, string> = { PZA: 'pieza', KG: 'kg', G: 'g', LT: 'litro', ML: 'ml', CAJA: 'caja', PAQUETE: 'paquete', BOTELLA: 'botella' }
const units = Object.keys(unitLabels) as SupplyUnit[]

// Alta de un insumo: nombre, unidad en que se compra y lo que cuesta cada unidad.
export function NewSupplyForm({ busy, onCreate }: { busy: boolean; onCreate: (payload: { name: string; unit: SupplyUnit; cost: number }) => Promise<Supply | null> }) {
  const [name, setName] = useState('')
  const [unit, setUnit] = useState<SupplyUnit>('KG')
  const [cost, setCost] = useState('')
  const ready = name.trim() !== '' && cost !== '' && Number(cost) >= 0

  return (
    <form
      className="pos-inline-form"
      aria-label="Insumo nuevo"
      onSubmit={async (event) => {
        event.preventDefault()
        const created = await onCreate({ name: name.trim(), unit, cost: Number(cost) })
        if (created) {
          setName('')
          setCost('')
        }
      }}
    >
      <label className="pos-field">
        Insumo nuevo
        <input aria-label="Nombre del insumo" placeholder="Por ejemplo, Queso manchego" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="pos-field">
        Se compra por
        <select aria-label="Unidad del insumo" value={unit} onChange={(event) => setUnit(event.target.value as SupplyUnit)}>
          {units.map((value) => (
            <option key={value} value={value}>{unitLabels[value]}</option>
          ))}
        </select>
      </label>
      <label className="pos-field">
        Costo por {unitLabels[unit]} $
        <input aria-label="Costo del insumo" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" style={{ width: 110 }} value={cost} onChange={(event) => setCost(event.target.value)} />
      </label>
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !ready}>Agregar insumo</button>
    </form>
  )
}
