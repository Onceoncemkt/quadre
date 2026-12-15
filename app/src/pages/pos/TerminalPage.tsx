import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import { getPosTerminal, setPosStaff, setPosTerminal, setTerminalCode } from '../../lib/posStaff'
import type { PosTerminal } from '../../lib/posStaff'
import { PinLock } from './PinLock'
import { MonitorPage } from './MonitorPage'
import { PosPage } from './PosPage'
import './pos.css'

// Enlace para meseros: abre la sala de una sucursal pidiendo solo el PIN.
export function TerminalPage() {
  const { code = '' } = useParams()
  const [session, setSession] = useState<PosTerminal | null>(() => getPosTerminal(code))
  const [place, setPlace] = useState('')
  const [error, setError] = useState('')
  // Dentro del enlace se puede pasar de la sala al monitor de cocina y regresar.
  const [view, setView] = useState<'sala' | 'cocina'>('sala')

  useEffect(() => {
    // En este modo el pase del PIN es la única credencial.
    setPosStaff(null)
    let cancelled = false
    posApi
      .terminalInfo(code)
      .then((data) => {
        if (cancelled) return
        setPlace(data.location.name)
        setTerminalCode(code)
      })
      .catch((caught) => {
        if (cancelled) return
        setPosTerminal(null)
        setSession(null)
        // Solo se olvida el enlace si el servidor dijo que ya no existe, no por falta de internet.
        if (caught instanceof Error && caught.message.includes('enlace')) setTerminalCode(null)
        setError(caught instanceof Error ? caught.message : 'No se pudo abrir el enlace')
      })
    return () => {
      cancelled = true
    }
  }, [code])

  // Al instalar la app desde este enlace, que abra aquí (pide PIN) y no en la entrada con correo
  // y contraseña. En iPhone la app instalada no comparte datos con Safari, así que no basta
  // con recordar el enlace: la dirección de inicio tiene que ser esta misma.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    if (!link || !code) return
    const original = link.href
    const origin = window.location.origin
    const start = `${origin}/m/${encodeURIComponent(code)}`
    const manifest = {
      name: place ? `Quadre, ${place}` : 'Quadre',
      short_name: 'Quadre',
      lang: 'es-MX',
      id: start,
      start_url: start,
      scope: `${origin}/`,
      display: 'standalone',
      background_color: '#F7F7F2',
      theme_color: '#22333D',
      icons: [
        { src: `${origin}/quadre-icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `${origin}/quadre-icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ],
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }))
    link.href = url
    return () => {
      link.href = original
      URL.revokeObjectURL(url)
    }
  }, [code, place])

  function lock() {
    setPosTerminal(null)
    setSession(null)
  }

  if (error) {
    return (
      <div className="pos-shell pos-lock">
        <div className="pos-lock-box">
          <span className="pos-back">Quadre</span>
          <p className="pos-alert pos-alert-error" role="alert">{error}</p>
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <PinLock
        place={place}
        accountLink
        check={async (pin) => {
          const data = await posApi.terminalLogin(code, pin)
          const next: PosTerminal = { code, token: data.token, location: data.location, staff: data.staff }
          setPosTerminal(next)
          setSession(next)
        }}
      />
    )
  }

  if (view === 'cocina') {
    return <MonitorPage session={{ token: session.token, location: session.location, onBack: () => setView('sala') }} />
  }

  // La llave obliga a montar la sala de nuevo cuando cambia de mesero.
  return (
    <PosPage
      key={session.staff.id}
      session={{ token: session.token, location: session.location, staff: session.staff, onLock: () => { setView('sala'); lock() }, onMonitor: () => setView('cocina') }}
    />
  )
}
