import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { usePosLocationId } from '../../lib/posLocation'
import { useAuth } from '../../state/auth'
import './pos.css'

type Card = { id: string; name: string; area: string; image: string }

// Hoja para imprimir: un código QR por mesa que abre la carta ya ligada a esa mesa.
export function CartaQrPage() {
  const { token, memberships } = useAuth()
  const [locationId] = usePosLocationId()
  const membership = memberships.find((item) => item.business.locations.some((place) => place.id === locationId)) || memberships[0]
  const place = membership?.business.locations.find((item) => item.id === locationId) || membership?.business.locations[0]
  const [cards, setCards] = useState<Card[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token || !place) return
    let cancelled = false
    ;(async () => {
      try {
        const [carta, floor, QRCode] = await Promise.all([posApi.carta(token, place.id), posApi.floor(token, place.id), import('qrcode')])
        if (!carta.on) throw new Error('Publica primero tu carta en Configuración > Impresoras')
        const next: Card[] = []
        for (const area of floor.areas) {
          for (const table of area.tables) {
            next.push({ id: table.id, name: table.name, area: area.name, image: await QRCode.toDataURL(`${carta.url}?mesa=${table.id}`, { margin: 1, width: 480, color: { dark: '#22333d', light: '#ffffff' } }) })
          }
        }
        if (!cancelled) setCards(next)
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudieron generar los códigos')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token, place])

  return (
    <div className="pos-shell">
    <main className="pos-qr">
      <header className="pos-qr-top">
        <div>
          <h1>Códigos QR de las mesas</h1>
          <p className="pos-hint">Cada código abre tu carta en esa mesa. Imprime, recorta y pega uno en cada mesa.</p>
        </div>
        <div className="pos-qr-actions">
          <Link className="pos-btn" to="/pos/config">Regresar</Link>
          <button type="button" className="pos-btn pos-btn-primary" disabled={!cards?.length} onClick={() => window.print()}>Imprimir</button>
        </div>
      </header>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {!cards && !error && <p className="pos-hint">Generando los códigos…</p>}
      {cards && cards.length === 0 && <p className="pos-hint">Todavía no tienes mesas. Agrégalas en Configuración.</p>}
      {cards && (
        <ul className="pos-qr-grid">
          {cards.map((card) => (
            <li key={card.id}>
              <strong>{card.name}</strong>
              <img src={card.image} alt={`Código QR de ${card.name}`} width={240} height={240} />
              <span>Escanea para ver la carta y pedir</span>
              <small>{place?.name}{card.area ? `, ${card.area}` : ''}</small>
            </li>
          ))}
        </ul>
      )}
    </main>
    </div>
  )
}
