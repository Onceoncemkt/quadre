import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import * as posApi from '../../lib/posApi'
import type { FiscalView, InvoiceRow } from '../../lib/posApi'

// Lee un archivo del SAT y lo entrega en base64, que es como lo pide el servicio de timbrado.
function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'))
    reader.readAsDataURL(file)
  })
}

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

export function FiscalPanel({ token, locationId }: { token: string; locationId: string }) {
  const [view, setView] = useState<FiscalView | null>(null)
  const [form, setForm] = useState({ rfc: '', name: '', regime: '', zip: '' })
  const [cer, setCer] = useState<File | null>(null)
  const [key, setKey] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const [invoices, setInvoices] = useState<InvoiceRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function apply(data: FiscalView) {
    setView(data)
    setForm({ rfc: data.fiscal.rfc, name: data.fiscal.name, regime: data.fiscal.regime, zip: data.fiscal.zip })
  }

  useEffect(() => {
    let cancelled = false
    posApi
      .fiscal(token, locationId)
      .then((data) => {
        if (!cancelled) apply(data)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo cargar la facturación')
      })
    posApi
      .invoices(token, locationId)
      .then((data) => {
        if (!cancelled) setInvoices(data.invoices)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, locationId])

  async function act(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar')
    } finally {
      setBusy(false)
    }
  }

  function saveFiscal(event: FormEvent) {
    event.preventDefault()
    void act(async () => {
      apply(await posApi.saveFiscal(token, locationId, form))
      setNotice('Datos fiscales guardados.')
    })
  }

  function uploadCsd(event: FormEvent) {
    event.preventDefault()
    if (!cer || !key) return
    void act(async () => {
      apply(await posApi.uploadCsd(token, locationId, { certificate: await toBase64(cer), privateKey: await toBase64(key), password }))
      setCer(null)
      setKey(null)
      setPassword('')
      setNotice('Sellos cargados. Tus cuentas ya salen con el código para facturar.')
    })
  }

  if (!view) return error ? <p className="pos-alert pos-alert-error" role="alert">{error}</p> : null

  const hasFiscal = Boolean(view.fiscal.rfc)
  // Los sellos se cargan para el RFC guardado: con cambios sin guardar se mandarían al RFC anterior.
  const unsaved = form.rfc !== view.fiscal.rfc || form.name !== view.fiscal.name || form.regime !== view.fiscal.regime || form.zip !== view.fiscal.zip
  return (
    <>
      <section className="pos-card" aria-label="Facturación electrónica">
        <h3>Facturación electrónica</h3>
        <p className="pos-hint">
          Con esto activo, cada cuenta impresa lleva un código QR para que tu cliente genere su factura por su cuenta, con tu RFC. Estado: <strong>{view.ready ? 'activa' : hasFiscal ? 'faltan los sellos digitales' : 'sin configurar'}</strong>.
        </p>
        {!view.connected && <p className="pos-alert" role="status">El servicio de timbrado todavía no está conectado en este servidor.</p>}
        {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
        {notice && <p className="pos-alert" role="status">{notice}</p>}
        <p className="pos-hint">
          Folios de este mes: <strong>{view.usage.used}</strong> de {view.usage.included} incluidos en tu plan{view.usage.extra > 0 ? `, ${view.usage.extra} adicionales` : ''}.
        </p>
      </section>

      <section className="pos-card" aria-label="Datos fiscales">
        <h3>Datos fiscales del restaurante</h3>
        <p className="pos-hint">Escríbelos tal como aparecen en tu Constancia de Situación Fiscal. La razón social va sin "S.A. de C.V." ni otro régimen de sociedad.</p>
        <form onSubmit={saveFiscal}>
          <label className="pos-field">
            RFC
            <input aria-label="RFC" value={form.rfc} maxLength={13} autoCapitalize="characters" onChange={(event) => setForm({ ...form, rfc: event.target.value.toUpperCase() })} required />
          </label>
          <label className="pos-field">
            Nombre o razón social
            <input aria-label="Nombre o razón social" value={form.name} maxLength={250} onChange={(event) => setForm({ ...form, name: event.target.value.toUpperCase() })} required />
          </label>
          <label className="pos-field">
            Régimen fiscal
            <select aria-label="Régimen fiscal" value={form.regime} onChange={(event) => setForm({ ...form, regime: event.target.value })} required>
              <option value="">Elige uno</option>
              {Object.entries(view.regimes).map(([code, label]) => (
                <option key={code} value={code}>{code} {label}</option>
              ))}
            </select>
          </label>
          <label className="pos-field">
            Código postal fiscal
            <input aria-label="Código postal fiscal" value={form.zip} maxLength={5} inputMode="numeric" onChange={(event) => setForm({ ...form, zip: event.target.value.replace(/\D/g, '') })} required />
          </label>
          <div className="pos-inline-form">
            <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !unsaved}>Guardar datos fiscales</button>
          </div>
          {unsaved && hasFiscal && <p className="pos-hint is-warn">Tienes cambios sin guardar. Guárdalos antes de cargar los sellos.</p>}
        </form>
      </section>

      {hasFiscal && (
        <section className="pos-card" aria-label="Sellos digitales">
          <h3>Sellos digitales (CSD)</h3>
          <p className="pos-hint">
            Son los dos archivos que entrega el SAT para facturar, con su contraseña. No es tu e.firma. Se cargan para el RFC {view.fiscal.rfc} y sirven para todas tus sucursales que facturen con ese RFC. Se envían al servicio de timbrado y Quadre no los guarda.
            {view.csdAt ? ` Cargados el ${day(view.csdAt)}${view.csdExpires ? `; vencen el ${day(view.csdExpires)}` : ''}.` : ''}
          </p>
          <form onSubmit={uploadCsd}>
            <label className="pos-field">
              Certificado (.cer)
              <input aria-label="Certificado (.cer)" type="file" accept=".cer" onChange={(event) => setCer(event.target.files?.[0] || null)} required />
            </label>
            <label className="pos-field">
              Llave privada (.key)
              <input aria-label="Llave privada (.key)" type="file" accept=".key" onChange={(event) => setKey(event.target.files?.[0] || null)} required />
            </label>
            <label className="pos-field">
              Contraseña de la llave
              <input aria-label="Contraseña de la llave" type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            <div className="pos-inline-form">
              <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || unsaved || !cer || !key || !password}>{view.csdAt ? 'Reemplazar sellos' : 'Cargar sellos'}</button>
              {view.csdAt && (
                <button
                  type="button"
                  className="pos-btn"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      apply(await posApi.removeCsd(token, locationId))
                      setNotice('Sellos retirados. Las sucursales con este RFC dejan de llevar el código para facturar.')
                    })
                  }
                >
                  Retirar sellos
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {invoices.length > 0 && (
        <section className="pos-card" aria-label="Facturas emitidas">
          <h3>Facturas emitidas</h3>
          <table className="pos-report-table">
            <thead>
              <tr><th>Factura</th><th>Fecha</th><th>Cuenta</th><th>Cliente</th><th>Total</th><th>Archivos</th></tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>{invoice.serie}{invoice.folio}</td>
                  <td>{day(invoice.createdAt)}</td>
                  <td>{invoice.orderFolio ?? ''}</td>
                  <td>{invoice.rfc}</td>
                  <td>${Number(invoice.total).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</td>
                  <td>{invoice.url ? <a href={invoice.url} target="_blank" rel="noreferrer">Abrir</a> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}
