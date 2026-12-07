import { useMemo, useState } from 'react'
import { posApi } from '../../lib/posApi'
import type { AdminCategory, GroupDraft, ModifierGroup } from '../../lib/posApi'

type Save = (action: () => Promise<unknown>, done?: string) => Promise<void>
type OptionRow = { id?: string; name: string; price: string }
type Draft = { name: string; min: string; max: string; options: OptionRow[] }

const emptyDraft: Draft = { name: '', min: '0', max: '1', options: [{ name: '', price: '' }] }

function toDraft(group: ModifierGroup): Draft {
  return {
    name: group.name,
    min: String(group.minSelect),
    max: String(group.maxSelect),
    options: group.options.map((option) => ({ id: option.id, name: option.name, price: Number(option.priceDelta) ? String(Number(option.priceDelta)) : '' })),
  }
}

function toPayload(draft: Draft): GroupDraft | null {
  const options = draft.options.filter((option) => option.name.trim())
  const min = Number(draft.min)
  const max = Number(draft.max)
  if (!draft.name.trim() || !options.length) return null
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || min > max || min > options.length) return null
  if (options.some((option) => Number(option.price || 0) < 0 || Number.isNaN(Number(option.price || 0)))) return null
  return {
    name: draft.name.trim(),
    minSelect: min,
    maxSelect: max,
    options: options.map((option) => ({ ...(option.id ? { id: option.id } : {}), name: option.name.trim(), priceDelta: Number(option.price || 0) })),
  }
}

// Cómo se le explica al mesero cuántas opciones elegir.
function rule(min: number, max: number) {
  if (min === 0) return max === 1 ? 'Opcional, una' : `Opcional, hasta ${max}`
  if (min === max) return min === 1 ? 'Obligatorio, una' : `Obligatorio, ${min}`
  return `Obligatorio, de ${min} a ${max}`
}

function GroupEditor({ draft, setDraft, busy, onSave, onCancel, onRemove, usedBy }: {
  draft: Draft
  setDraft: (draft: Draft) => void
  busy: boolean
  onSave: (payload: GroupDraft) => void
  onCancel: () => void
  onRemove?: () => void
  usedBy?: string[]
}) {
  const [confirming, setConfirming] = useState(false)
  const payload = toPayload(draft)
  const setOption = (index: number, patch: Partial<OptionRow>) =>
    setDraft({ ...draft, options: draft.options.map((option, i) => (i === index ? { ...option, ...patch } : option)) })

  return (
    <div className="pos-mod-editor">
      <label className="pos-form-stack">
        Nombre del grupo
        <input maxLength={80} placeholder="Por ejemplo: Término, Salsas, Extras" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <div className="pos-inline-form">
        <label className="pos-field">
          Mínimo a elegir
          <input type="number" min={0} max={20} inputMode="numeric" value={draft.min} onChange={(event) => setDraft({ ...draft, min: event.target.value })} />
        </label>
        <label className="pos-field">
          Máximo
          <input type="number" min={1} max={20} inputMode="numeric" value={draft.max} onChange={(event) => setDraft({ ...draft, max: event.target.value })} />
        </label>
        <span className="pos-hint">Mínimo 0 lo hace opcional; mínimo 1 obliga a elegir.</span>
      </div>
      <ul className="pos-cfg-rows">
        {draft.options.map((option, index) => (
          <li key={index} className="pos-cfg-row">
            <input aria-label={`Opción ${index + 1}`} maxLength={80} placeholder="Opción" value={option.name} onChange={(event) => setOption(index, { name: event.target.value })} />
            <label className="pos-field">
              <span className="pos-sr">Costo extra</span>
              + $
              <input type="number" min={0} step="0.01" inputMode="decimal" placeholder="0" value={option.price} onChange={(event) => setOption(index, { price: event.target.value })} />
            </label>
            <button type="button" className="pos-link" disabled={draft.options.length === 1} onClick={() => setDraft({ ...draft, options: draft.options.filter((_, i) => i !== index) })}>
              Quitar
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="pos-link" onClick={() => setDraft({ ...draft, options: [...draft.options, { name: '', price: '' }] })}>Agregar opción</button>
      {usedBy && (
        <p className="pos-hint">
          {usedBy.length ? `Lo usan: ${usedBy.slice(0, 12).join(', ')}${usedBy.length > 12 ? ` y ${usedBy.length - 12} más` : ''}.` : 'Ningún producto lo usa todavía. Se asigna en cada producto, en la pestaña Menú.'}
        </p>
      )}
      <div className="pos-inline-form">
        <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !payload} onClick={() => payload && onSave(payload)}>Guardar</button>
        <button type="button" className="pos-btn" onClick={onCancel}>Cerrar</button>
        {onRemove && !confirming && <button type="button" className="pos-link" onClick={() => setConfirming(true)}>Eliminar grupo</button>}
        {onRemove && confirming && (
          <>
            <span className="pos-hint is-warn">Se quita de {usedBy?.length || 0} productos.</span>
            <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={onRemove}>Sí, eliminar</button>
            <button type="button" className="pos-btn" onClick={() => setConfirming(false)}>No</button>
          </>
        )}
      </div>
    </div>
  )
}

export function ModifiersPanel({ token, businessId, groups, categories, busy, save }: {
  token: string
  businessId: string
  groups: ModifierGroup[]
  categories: AdminCategory[]
  busy: boolean
  save: Save
}) {
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState('')
  const [draft, setDraft] = useState<Draft>(emptyDraft)

  const usedBy = useMemo(() => {
    const map = new Map<string, string[]>()
    categories.forEach((category) =>
      category.products.forEach((product) =>
        product.modifierGroups.forEach(({ groupId }) => map.set(groupId, [...(map.get(groupId) || []), product.name])),
      ),
    )
    return map
  }, [categories])

  const needle = query.trim().toLowerCase()
  const shown = [...groups]
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .filter((group) => !needle || group.name.toLowerCase().includes(needle) || group.options.some((option) => option.name.toLowerCase().includes(needle)))

  return (
    <section className="pos-cfg-print">
      <div className="pos-cfg-card">
        <h3>Opciones de los productos</h3>
        <p className="pos-hint">
          Un grupo es una pregunta que el mesero contesta al comandar: término, salsas, extras. Si el nombre termina con algo entre paréntesis, eso no se muestra al comandar; sirve para distinguir grupos parecidos.
        </p>
        <div className="pos-inline-form">
          <input aria-label="Buscar grupo u opción" placeholder="Buscar grupo u opción" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="button" className="pos-btn pos-btn-primary" onClick={() => { setOpenId('new'); setDraft(emptyDraft) }}>Nuevo grupo</button>
        </div>
        {openId === 'new' && (
          <GroupEditor
            draft={draft}
            setDraft={setDraft}
            busy={busy}
            onCancel={() => setOpenId('')}
            onSave={(payload) => save(async () => { await posApi.createGroup(token, businessId, payload); setOpenId('') }, 'Grupo creado')}
          />
        )}
      </div>

      <ul className="pos-mod-list">
        {!shown.length && <li className="pos-hint">Ningún grupo coincide.</li>}
        {shown.map((group) => (
          <li key={group.id} className="pos-cfg-card">
            <div className="pos-mod-head">
              <span className="pos-staff-name">
                <strong>{group.name}</strong>
                <span className="pos-hint">
                  {rule(group.minSelect, group.maxSelect)}. {group.options.map((option) => `${option.name}${Number(option.priceDelta) ? ` +$${Number(option.priceDelta)}` : ''}`).join(', ')}
                </span>
              </span>
              <span className="pos-hint">{(usedBy.get(group.id) || []).length} productos</span>
              {openId !== group.id && (
                <button type="button" className="pos-btn" onClick={() => { setOpenId(group.id); setDraft(toDraft(group)) }}>Editar</button>
              )}
            </div>
            {openId === group.id && (
              <GroupEditor
                draft={draft}
                setDraft={setDraft}
                busy={busy}
                usedBy={usedBy.get(group.id) || []}
                onCancel={() => setOpenId('')}
                onSave={(payload) => save(async () => { await posApi.saveGroup(token, businessId, group.id, payload); setOpenId('') }, 'Grupo guardado')}
                onRemove={() => save(async () => { await posApi.removeGroup(token, businessId, group.id); setOpenId('') }, 'Grupo eliminado')}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
