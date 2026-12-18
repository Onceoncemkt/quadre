import { CartaCard } from './CartaCard'
import { useCallback, useEffect, useState } from 'react'
import { API_URL, posApi } from '../../lib/posApi'
import type { AdminStation, Printing } from '../../lib/posApi'
import { Toast } from './Toast'
import template from './agent.bat.txt?raw'

const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const jobLabels = { PENDIENTE: 'En espera', IMPRESO: 'Impreso', ERROR: 'Falló', VENCIDO: 'No se imprimió a tiempo' } as const

// El programa lleva la llave y la dirección del servidor escritas dentro, para
// que en la computadora del restaurante solo haya que abrirlo.
function buildProgram(key: string, place: string) {
  const plain = place.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/['"%`$]/g, '')
  return template
    .replace('__API__', API_URL.replace(/\/$/, ''))
    .replace('__KEY__', key)
    .replace('__PLACE__', plain)
    .replace(/\r?\n/g, '\r\n')
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function PrintersPanel({ token, location, stations, onStationsChanged }: {
  token: string
  location: { id: string; name: string }
  stations: AdminStation[]
  onStationsChanged: () => Promise<void>
}) {
  const [data, setData] = useState<Printing | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmKey, setConfirmKey] = useState(false)
  const [webKey, setWebKey] = useState<string | null | undefined>(undefined)
  const [confirmWeb, setConfirmWeb] = useState(false)
  const [draft, setDraft] = useState<{ name: string; systemName: string; paper: 80 | 58 }>({ name: '', systemName: '', paper: 80 })

  const load = useCallback(async () => {
    setData(await posApi.printing(token, location.id))
  }, [token, location.id])

  useEffect(() => {
    let cancelled = false
    posApi
      .webKey(token, location.id)
      .then((data) => {
        if (!cancelled) setWebKey(data.key)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, location.id])

  // Se refresca solo para ver si el equipo está conectado y cómo van los tickets.
  useEffect(() => {
    let cancelled = false
    const tick = () => {
      posApi
        .printing(token, location.id)
        .then((next) => {
          if (!cancelled) setData(next)
        })
        .catch((caught) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo leer el estado de impresión')
        })
    }
    tick()
    const timer = window.setInterval(tick, 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [token, location.id])

  async function act(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await load()
      setNotice(done)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Algo salió mal')
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <p className="pos-hint">Cargando…</p>

  const { agent, printers } = data
  const unused = agent.printers.filter((name) => !printers.some((printer) => printer.systemName === name))

  return (
    <>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <Toast text={notice} onDone={() => setNotice('')} />

      <div className="pos-cfg-card">
        <h3>Computadora del restaurante</h3>
        <p>
          <span className={`pos-chip${agent.online ? ' is-listo' : ''}`}>{agent.online ? 'Conectada' : agent.linked ? 'Sin conexión' : 'Sin instalar'}</span>{' '}
          {agent.online && 'Lista para imprimir.'}
          {!agent.online && agent.linked && (agent.seenAt ? `Última señal a las ${clock.format(new Date(agent.seenAt))}. Revisa que esté prendida, con internet y con la ventana de Quadre impresión abierta.` : 'Todavía no se ha abierto el programa en la computadora.')}
          {!agent.linked && 'Instala el programa en la computadora Windows que tiene las impresoras conectadas.'}
        </p>
        {(!agent.linked || confirmKey) && (
          <div className="pos-inline-form">
            {confirmKey && <span className="pos-hint is-warn">El programa instalado antes dejará de funcionar; hay que abrir el nuevo.</span>}
            <button
              type="button"
              className="pos-btn pos-btn-primary"
              disabled={busy}
              onClick={() => {
                setConfirmKey(false)
                act(async () => {
                  const { key } = await posApi.newAgentKey(token, location.id)
                  download('Quadre impresion.bat', buildProgram(key, location.name))
                }, 'Programa descargado. Pásalo a la computadora del restaurante y ábrelo con doble clic.')
              }}
            >
              Descargar programa
            </button>
            {confirmKey && <button type="button" className="pos-btn" onClick={() => setConfirmKey(false)}>Cancelar</button>}
          </div>
        )}
        {agent.linked && !confirmKey && (
          <button type="button" className="pos-link" onClick={() => setConfirmKey(true)}>Descargar el programa otra vez</button>
        )}
        <p className="pos-hint">
          Se descarga desde esta página, así que ábrela en la computadora del restaurante o pásale el archivo. Al abrirlo, Windows puede avisar que no lo reconoce: elige «Más información» y «Ejecutar de todas formas». Después de la primera vez se abre solo al prender la computadora y, si alguien cierra la ventana, se vuelve a abrir en un par de minutos.
        </p>
      </div>

      <div className="pos-cfg-card">
        <h3>Impresoras</h3>
        {printers.length === 0 && <p className="pos-hint">Aún no agregas ninguna.</p>}
        <ul className="pos-cfg-rows">
          {printers.map((printer) => (
            <li key={printer.id} className="pos-cfg-row">
              <span className="pos-staff-name">
                <strong>{printer.name}</strong>
                <span className="pos-hint">
                  {printer.systemName}, {printer.paper} mm
                  {agent.linked && agent.printers.length > 0 && !agent.printers.includes(printer.systemName) ? '. La computadora no tiene una impresora con ese nombre.' : ''}
                </span>
              </span>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => act(() => posApi.testPrinter(token, printer.id), `Prueba enviada a ${printer.name}`)}>
                Imprimir prueba
              </button>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => act(() => posApi.patchPrinter(token, printer.id, { paper: printer.paper === 80 ? 58 : 80 }), 'Papel cambiado')}>
                Cambiar a {printer.paper === 80 ? 58 : 80} mm
              </button>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => act(() => posApi.patchPrinter(token, printer.id, { accents: !printer.accents }), 'Guardado')}>
                {printer.accents ? 'Quitar acentos' : 'Imprimir acentos'}
              </button>
              <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => act(() => posApi.removePrinter(token, printer.id), 'Impresora eliminada')}>
                Eliminar
              </button>
            </li>
          ))}
        </ul>
        <form
          className="pos-inline-form"
          onSubmit={(event) => {
            event.preventDefault()
            act(async () => {
              await posApi.createPrinter(token, location.id, draft)
              setDraft({ name: '', systemName: '', paper: 80 })
            }, 'Impresora agregada')
          }}
        >
          <input aria-label="Nombre de la impresora" placeholder="Nombre, por ejemplo Cocina" maxLength={40} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          {agent.printers.length > 0 ? (
            <select aria-label="Impresora en la computadora" value={draft.systemName} onChange={(event) => setDraft({ ...draft, systemName: event.target.value })}>
              <option value="">Elige la impresora de la computadora</option>
              {unused.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          ) : (
            <input aria-label="Nombre en Windows" placeholder="Nombre exacto en Windows" value={draft.systemName} onChange={(event) => setDraft({ ...draft, systemName: event.target.value })} />
          )}
          <select aria-label="Papel" value={draft.paper} onChange={(event) => setDraft({ ...draft, paper: Number(event.target.value) === 58 ? 58 : 80 })}>
            <option value={80}>80 mm</option>
            <option value={58}>58 mm</option>
          </select>
          <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !draft.name.trim() || !draft.systemName}>Agregar</button>
        </form>
        {agent.printers.length === 0 && <p className="pos-hint">Cuando la computadora se conecte, aquí aparecerá la lista de sus impresoras para elegir.</p>}
        <p className="pos-hint">Si la impresora no reconoce acentos, desactívalos: se imprime «Angel» en lugar de «Ángel».</p>
      </div>

      {printers.length > 0 && (
        <div className="pos-cfg-card">
          <h3>Qué sale en cada impresora</h3>
          <label className="pos-cfg-row">
            <span className="pos-staff-name">
              <strong>Cuenta del cliente</strong>
              <span className="pos-hint">Al tocar «Imprimir cuenta», también desde el celular de un mesero.</span>
            </span>
            <select
              aria-label="Impresora de la cuenta"
              disabled={busy}
              value={data.billPrinterId || ''}
              onChange={(event) => act(() => posApi.setBillPrinter(token, location.id, event.target.value || null), 'Guardado')}
            >
              <option value="">No imprimir aquí (usar la ventana del navegador)</option>
              {printers.map((printer) => (
                <option key={printer.id} value={printer.id}>{printer.name}</option>
              ))}
            </select>
          </label>
          {stations.filter((station) => station.active && station.kind === 'PRODUCCION').map((station) => (
            <label key={station.id} className="pos-cfg-row">
              <span className="pos-staff-name">
                <strong>Comandas de {station.name}</strong>
                <span className="pos-hint">Al enviar a cocina, además del monitor.</span>
              </span>
              <select
                aria-label={`Impresora de ${station.name}`}
                disabled={busy}
                value={station.printerId || ''}
                onChange={(event) =>
                  act(async () => {
                    await posApi.patchStation(token, station.id, { printerId: event.target.value || null })
                    await onStationsChanged()
                  }, 'Guardado')
                }
              >
                <option value="">Solo en el monitor</option>
                {printers.map((printer) => (
                  <option key={printer.id} value={printer.id}>{printer.name}</option>
                ))}
              </select>
            </label>
          ))}
          <p className="pos-hint">Un producto sale en la impresora de su estación. Las estaciones y sus categorías se arman en la pestaña Estaciones.</p>
        </div>
      )}

      <CartaCard token={token} locationId={location.id} canEdit />

      <div className="pos-cfg-card">
        <h3>Pedidos desde tu sitio web</h3>
        <p className="pos-hint">Si ya tienes un sitio propio con tu menú, con estos dos datos manda sus pedidos a esta sucursal. Llegan a Sala para que alguien los acepte, y se imprime un aviso en la impresora de la cuenta.</p>
        {webKey && (
          <>
            <label className="pos-form-stack">
              Dirección del servidor
              <input readOnly value={API_URL.replace(/\/$/, '')} onFocus={(event) => event.target.select()} />
            </label>
            <label className="pos-form-stack">
              Llave de la sucursal
              <input readOnly value={webKey} onFocus={(event) => event.target.select()} />
            </label>
          </>
        )}
        {webKey === null && (
          <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => act(async () => setWebKey((await posApi.newWebKey(token, location.id)).key), 'Llave creada')}>
            Activar pedidos web
          </button>
        )}
        {webKey && !confirmWeb && <button type="button" className="pos-link" onClick={() => setConfirmWeb(true)}>Cambiar la llave</button>}
        {webKey && confirmWeb && (
          <div className="pos-inline-form">
            <span className="pos-hint is-warn">El menú en línea dejará de mandar pedidos hasta que se le ponga la llave nueva.</span>
            <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => { setConfirmWeb(false); act(async () => setWebKey((await posApi.newWebKey(token, location.id)).key), 'Llave nueva creada') }}>Sí, cambiarla</button>
            <button type="button" className="pos-btn" onClick={() => setConfirmWeb(false)}>No</button>
          </div>
        )}
      </div>

      {data.recent.length > 0 && (
        <div className="pos-cfg-card">
          <h3>Últimos tickets</h3>
          <ul className="pos-mine-list">
            {data.recent.map((job) => (
              <li key={job.id}>
                <span>{job.title}, {job.printer}</span>
                <span>{clock.format(new Date(job.createdAt))}</span>
                <strong className={job.status === 'ERROR' || job.status === 'VENCIDO' ? 'is-bad' : ''}>
                  {jobLabels[job.status]}{job.status === 'ERROR' && job.error ? `: ${job.error}` : ''}
                </strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
