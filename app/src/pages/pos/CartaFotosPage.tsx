import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { cartaPhotoUrl, posApi } from '../../lib/posApi'
import type { CartaPhotoList } from '../../lib/posApi'
import { usePosLocationId } from '../../lib/posLocation'
import { useAuth } from '../../state/auth'
import './pos.css'

const LIMIT = 200 * 1024

// Reduce la foto en el propio equipo antes de subirla: cuadrada no, solo más chica y ligera.
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  let side = 900
  let quality = 0.8
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')
    if (!context) break
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/jpeg', quality)
    if (url.length * 0.75 <= LIMIT) return url
    side = Math.round(side * 0.8)
    quality = Math.max(0.55, quality - 0.07)
  }
  throw new Error('No se pudo reducir esa foto. Prueba con otra.')
}

// Fotos de la carta: una por producto.
export function CartaFotosPage() {
  const { token, memberships } = useAuth()
  const [locationId] = usePosLocationId()
  const membership = memberships.find((item) => item.business.locations.some((place) => place.id === locationId)) || memberships[0]
  const businessId = membership?.business.id || ''
  const [list, setList] = useState<CartaPhotoList | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token || !businessId) return
    let cancelled = false
    posApi
      .cartaPhotos(token, businessId)
      .then((data) => {
        if (!cancelled) setList(data)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron leer tus productos')
      })
    return () => {
      cancelled = true
    }
  }, [token, businessId])

  const setPhoto = (productId: string, photo: number | null) =>
    setList((current) => current && { categories: current.categories.map((category) => ({ ...category, products: category.products.map((product) => (product.id === productId ? { ...product, photo } : product)) })) })

  async function upload(productId: string, file: File | undefined) {
    if (!token || !file) return
    setBusy(productId)
    setError('')
    try {
      const image = await shrink(file)
      const reply = await posApi.saveCartaPhoto(token, businessId, productId, image)
      setPhoto(productId, reply.photo)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo subir la foto')
    } finally {
      setBusy('')
    }
  }

  async function remove(productId: string) {
    if (!token) return
    setBusy(productId)
    setError('')
    try {
      await posApi.removeCartaPhoto(token, businessId, productId)
      setPhoto(productId, null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo quitar la foto')
    } finally {
      setBusy('')
    }
  }

  const total = list?.categories.reduce((sum, category) => sum + category.products.length, 0) || 0
  const withPhoto = list?.categories.reduce((sum, category) => sum + category.products.filter((product) => product.photo).length, 0) || 0

  return (
    <div className="pos-shell">
      <main className="pos-qr">
        <header className="pos-qr-top">
          <div>
            <h1>Fotos de tu carta</h1>
            <p className="pos-hint">Una foto por producto. Tómala con tu celular; se ajusta sola al subirla. {list ? `${withPhoto} de ${total} productos tienen foto.` : ''}</p>
          </div>
          <div className="pos-qr-actions">
            <Link className="pos-btn" to="/pos/config">Regresar</Link>
          </div>
        </header>
        {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
        {!list && !error && <p className="pos-hint">Cargando tus productos…</p>}
        {list && total === 0 && <p className="pos-hint">Todavía no tienes productos. Agrégalos en Menú.</p>}
        {list?.categories.map((category) => (
          <section key={category.id} aria-label={category.name} className="pos-photo-block">
            <h2>{category.name}</h2>
            <ul className="pos-photo-list">
              {category.products.map((product) => (
                <li key={product.id}>
                  {product.photo ? <img src={cartaPhotoUrl(product.id, product.photo)} alt="" width={72} height={72} /> : <span className="pos-photo-empty" aria-hidden="true" />}
                  <strong>{product.name}</strong>
                  <label className={`pos-btn${busy === product.id ? ' is-busy' : ''}`}>
                    {busy === product.id ? 'Subiendo…' : product.photo ? 'Cambiar foto' : 'Subir foto'}
                    <input type="file" accept="image/*" className="pos-sr" disabled={Boolean(busy)} aria-label={`Foto de ${product.name}`} onChange={(event) => { void upload(product.id, event.target.files?.[0]); event.target.value = '' }} />
                  </label>
                  {product.photo && <button type="button" className="pos-link" disabled={Boolean(busy)} onClick={() => remove(product.id)}>Quitar</button>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </div>
  )
}
