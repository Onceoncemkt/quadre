import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { cartaPhotoUrl, publicCarta, sendCartaOrder } from '../../lib/posApi'
import type { CartaMenu, CartaOrder, CartaProduct } from '../../lib/posApi'
import './carta.css'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
type Line = { key: string; product: CartaProduct; optionIds: string[]; note: string; quantity: number; unit: number; detail: string }
type Step = 'menu' | 'datos' | 'listo'

const unitOf = (product: CartaProduct, optionIds: string[]) =>
  Number(product.price) + product.groups.flatMap((group) => group.options).filter((option) => optionIds.includes(option.id)).reduce((sum, option) => sum + Number(option.price), 0)
const rule = (min: number, max: number) => (min > 0 ? (max === min ? `Elige ${min}` : `Elige al menos ${min}`) : max > 0 ? `Opcional, hasta ${max}` : 'Opcional')

// Carta pública de un restaurante: el menú de hoy y el pedido para recoger o a domicilio.
export function CartaPage() {
  const { slug = '' } = useParams()
  const [search] = useSearchParams()
  const tableParam = search.get('mesa') || ''
  const [menu, setMenu] = useState<CartaMenu | null>(null)
  const [missing, setMissing] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [picking, setPicking] = useState<CartaProduct | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [step, setStep] = useState<Step>('menu')
  const [mode, setMode] = useState<CartaOrder['mode']>('RECOGER')
  const [form, setForm] = useState({ name: '', phone: '', address: '', reference: '', cashWith: '', notes: '' })
  const [payment, setPayment] = useState<CartaOrder['payment']>('Efectivo')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ code: string; total: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    publicCarta(slug, tableParam)
      .then((data) => {
        if (cancelled) return
        setMenu(data)
        document.title = `${data.name}: carta`
      })
      .catch((caught) => {
        if (!cancelled) setMissing(caught instanceof Error ? caught.message : 'Esta carta no está disponible')
      })
    return () => {
      cancelled = true
    }
  }, [slug, tableParam])

  // Con el código de una mesa, el pedido va a la cuenta de esa mesa.
  const table = menu?.table || null

  const total = useMemo(() => lines.reduce((sum, line) => sum + line.unit * line.quantity, 0), [lines])
  const count = lines.reduce((sum, line) => sum + line.quantity, 0)

  function open(product: CartaProduct) {
    setPicking(product)
    setChosen([])
    setNote('')
  }

  function toggleOption(groupId: string, optionId: string) {
    if (!picking) return
    const group = picking.groups.find((item) => item.id === groupId)
    if (!group) return
    setChosen((current) => {
      if (current.includes(optionId)) return current.filter((value) => value !== optionId)
      const inGroup = current.filter((value) => group.options.some((option) => option.id === value))
      // Al llegar al tope del grupo, la elección nueva reemplaza a la más antigua.
      const kept = group.max > 0 && inGroup.length >= group.max ? current.filter((value) => value !== inGroup[0]) : current
      return [...kept, optionId]
    })
  }

  const pendingGroup = picking?.groups.find((group) => group.options.filter((option) => chosen.includes(option.id)).length < group.min)

  function add() {
    if (!picking || pendingGroup) return
    const optionIds = [...chosen].sort()
    const key = `${picking.id}|${optionIds.join(',')}|${note.trim()}`
    const detail = [...picking.groups.flatMap((group) => group.options).filter((option) => optionIds.includes(option.id)).map((option) => option.name), note.trim()].filter(Boolean).join(', ')
    setLines((current) => {
      const existing = current.find((line) => line.key === key)
      if (existing) return current.map((line) => (line.key === key ? { ...line, quantity: Math.min(50, line.quantity + 1) } : line))
      return [...current, { key, product: picking, optionIds, note: note.trim(), quantity: 1, unit: unitOf(picking, optionIds), detail }]
    })
    setPicking(null)
  }

  const change = (key: string, by: number) => setLines((current) => current.map((line) => (line.key === key ? { ...line, quantity: Math.min(50, line.quantity + by) } : line)).filter((line) => line.quantity > 0))

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const reply = await sendCartaOrder(slug, table ? {
        mode: 'MESA',
        tableId: table.id,
        ...(form.name.trim() ? { name: form.name.trim() } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        lines: lines.map((line) => ({ productId: line.product.id, quantity: line.quantity, optionIds: line.optionIds, ...(line.note ? { note: line.note } : {}) })),
      } : {
        mode,
        name: form.name.trim(),
        phone: form.phone.trim(),
        payment,
        ...(mode === 'DOMICILIO' ? { address: form.address.trim(), reference: form.reference.trim() || undefined } : {}),
        ...(payment === 'Efectivo' && form.cashWith.trim() ? { cashWith: form.cashWith.trim() } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        lines: lines.map((line) => ({ productId: line.product.id, quantity: line.quantity, optionIds: line.optionIds, ...(line.note ? { note: line.note } : {}) })),
      })
      setSent(reply)
      setLines([])
      setStep('listo')
      window.scrollTo(0, 0)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo enviar tu pedido')
    } finally {
      setBusy(false)
    }
  }

  if (missing) return <main className="carta"><div className="carta-wrap"><h1>Carta no disponible</h1><p className="carta-soft">{missing}.</p></div></main>
  if (!menu) return <main className="carta"><div className="carta-wrap"><p className="carta-soft">Cargando la carta…</p></div></main>

  const field = (id: keyof typeof form) => ({ value: form[id], onChange: (event: { target: { value: string } }) => setForm((current) => ({ ...current, [id]: event.target.value })) })

  return (
    <main className="carta">
      <header className="carta-head">
        <div className="carta-wrap">
          <h1>{menu.name}</h1>
          {table ? <p>Estás en {table.name}. Tu pedido llega a tu mesero.</p> : menu.address && <p>{menu.address}</p>}
        </div>
      </header>

      {step === 'listo' && sent && (
        <div className="carta-wrap carta-done">
          <h2>{table ? 'Tu mesero ya tiene tu pedido' : 'Recibimos tu pedido'}</h2>
          {!table && <p className="carta-code">{sent.code}</p>}
          <p>Total: <strong>{money.format(Number(sent.total))}</strong>. {table ? `Se suma a la cuenta de ${table.name}.` : mode === 'DOMICILIO' ? 'Si hay costo de envío, te lo confirmamos por teléfono.' : 'Menciona este código al recoger.'}</p>
          <p className="carta-soft">{table ? 'En cuanto lo acepte sale a cocina. Puedes pedir algo más después.' : 'El restaurante lo está revisando. Si necesita confirmar algo, te llama al número que dejaste.'}</p>
          <button type="button" className="carta-btn" onClick={() => { setStep('menu'); setSent(null) }}>Volver a la carta</button>
        </div>
      )}

      {step === 'menu' && (
        <>
          {!menu.open && <div className="carta-wrap"><p className="carta-note" role="status">En este momento no estamos recibiendo pedidos. Puedes ver la carta y pedir en nuestro horario de servicio.</p></div>}
          <nav className="carta-nav" aria-label="Categorías">
            <div className="carta-wrap">
              {menu.categories.map((category) => <a key={category.id} href={`#c-${category.id}`}>{category.name}</a>)}
            </div>
          </nav>
          <div className="carta-wrap">
            {menu.categories.map((category) => (
              <section key={category.id} id={`c-${category.id}`} aria-label={category.name}>
                <h2>{category.name}</h2>
                <ul className="carta-list">
                  {category.products.map((product) => (
                    <li key={product.id}>
                      <button type="button" className={product.photo ? 'has-photo' : undefined} disabled={product.soldOut || !menu.open} onClick={() => open(product)}>
                        {product.photo && <img src={cartaPhotoUrl(product.id, product.photo)} alt="" width={64} height={64} loading="lazy" />}
                        <span className="carta-name">{product.name}{product.soldOut && <em>Agotado por hoy</em>}</span>
                        <span className="carta-price">{money.format(Number(product.price))}</span>
                        {!product.soldOut && menu.open && <span className="carta-add" aria-hidden="true">Agregar</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <p className="carta-foot">Carta en línea hecha con <a href="https://quadre.mx" target="_blank" rel="noreferrer">Quadre</a></p>
          </div>
          {count > 0 && (
            <div className="carta-bar">
              <button type="button" className="carta-btn" onClick={() => { setStep('datos'); window.scrollTo(0, 0) }}>
                <span>Ver mi pedido ({count})</span><span>{money.format(total)}</span>
              </button>
            </div>
          )}
        </>
      )}

      {step === 'datos' && (
        <form className="carta-wrap carta-form" onSubmit={submit}>
          <button type="button" className="carta-back" onClick={() => setStep('menu')}>Seguir viendo la carta</button>
          <h2>Tu pedido</h2>
          <ul className="carta-cart">
            {lines.map((line) => (
              <li key={line.key}>
                <div>
                  <strong>{line.product.name}</strong>
                  {line.detail && <span>{line.detail}</span>}
                  <span>{money.format(line.unit * line.quantity)}</span>
                </div>
                <div className="carta-qty">
                  <button type="button" aria-label={`Quitar uno de ${line.product.name}`} onClick={() => change(line.key, -1)}>−</button>
                  <span>{line.quantity}</span>
                  <button type="button" aria-label={`Agregar uno de ${line.product.name}`} onClick={() => change(line.key, 1)}>+</button>
                </div>
              </li>
            ))}
          </ul>
          {lines.length === 0 && <p className="carta-soft">Tu pedido está vacío.</p>}
          <p className="carta-total"><span>Total</span><strong>{money.format(total)}</strong></p>

          {table && (
            <>
              <label>Tu nombre (opcional)<input maxLength={60} autoComplete="given-name" {...field('name')} /></label>
              <label>Notas para tu mesero (opcional)<input maxLength={300} {...field('notes')} /></label>
            </>
          )}
          {!table && (<>
          <fieldset>
            <legend>¿Cómo lo quieres?</legend>
            <div className="carta-choice">
              <label><input type="radio" name="mode" checked={mode === 'RECOGER'} onChange={() => setMode('RECOGER')} />Paso a recogerlo</label>
              <label><input type="radio" name="mode" checked={mode === 'DOMICILIO'} onChange={() => setMode('DOMICILIO')} />A domicilio</label>
            </div>
          </fieldset>
          <label>Tu nombre<input required minLength={2} maxLength={60} autoComplete="name" {...field('name')} /></label>
          <label>Tu celular<input required type="tel" inputMode="tel" minLength={8} maxLength={20} autoComplete="tel" {...field('phone')} /></label>
          {mode === 'DOMICILIO' && (
            <>
              <label>Dirección de entrega<input required maxLength={300} autoComplete="street-address" {...field('address')} /></label>
              <label>Referencias (opcional)<input maxLength={300} placeholder="Color de la casa, entre qué calles" {...field('reference')} /></label>
              <p className="carta-soft">El costo de envío, si aplica, te lo confirma el restaurante.</p>
            </>
          )}
          <fieldset>
            <legend>¿Cómo pagas?</legend>
            <div className="carta-choice">
              {(['Efectivo', 'Tarjeta', 'Transferencia'] as const).map((option) => (
                <label key={option}><input type="radio" name="payment" checked={payment === option} onChange={() => setPayment(option)} />{option}</label>
              ))}
            </div>
            <p className="carta-soft">Pagas al recibir tu pedido.</p>
          </fieldset>
          {payment === 'Efectivo' && <label>¿Con cuánto pagas? (opcional)<input inputMode="numeric" maxLength={20} placeholder="Para llevarte cambio" {...field('cashWith')} /></label>}
          <label>Notas para el restaurante (opcional)<input maxLength={300} {...field('notes')} /></label>
          </>)}
          {error && <p className="carta-error" role="alert">{error}</p>}
          <button type="submit" className="carta-btn" disabled={busy || lines.length === 0}>{busy ? 'Enviando…' : table ? `Enviar a mi mesero: ${money.format(total)}` : `Enviar pedido por ${money.format(total)}`}</button>
        </form>
      )}

      {picking && (
        <div className="carta-sheet" role="dialog" aria-modal="true" aria-label={picking.name}>
          <div className="carta-sheet-box">
            {picking.photo && <img className="carta-sheet-photo" src={cartaPhotoUrl(picking.id, picking.photo)} alt="" />}
            <h2>{picking.name}</h2>
            {picking.groups.map((group) => (
              <fieldset key={group.id}>
                <legend>{group.name} <small>{rule(group.min, group.max)}</small></legend>
                {group.options.map((option) => (
                  <label key={option.id} className="carta-option">
                    <input type="checkbox" checked={chosen.includes(option.id)} onChange={() => toggleOption(group.id, option.id)} />
                    <span>{option.name}</span>
                    {Number(option.price) !== 0 && <span className="carta-price">+{money.format(Number(option.price))}</span>}
                  </label>
                ))}
              </fieldset>
            ))}
            <label>Alguna indicación (opcional)<input maxLength={120} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Sin cebolla, bien cocido" /></label>
            {pendingGroup && <p className="carta-soft">Falta elegir: {pendingGroup.name}.</p>}
            <div className="carta-sheet-actions">
              <button type="button" className="carta-btn carta-btn-ghost" onClick={() => setPicking(null)}>Cancelar</button>
              <button type="button" className="carta-btn" disabled={Boolean(pendingGroup)} onClick={add}><span>Agregar</span><span>{money.format(unitOf(picking, chosen))}</span></button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
