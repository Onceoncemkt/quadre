import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { invoiceFileUrl, publicInvoice, requestInvoice } from '../lib/posApi'
import type { PublicInvoice } from '../lib/posApi'

// Página pública de autofactura: el cliente llega con el QR de su ticket, sin cuenta de Quadre.
const css = `
.fx{min-height:100vh;background:#f7f7f2;color:#22333d;font-family:'Archivo',system-ui,sans-serif;font-size:17px;line-height:1.5;padding:28px 18px 48px;}
.fx *{box-sizing:border-box;}
.fx-box{max-width:520px;margin:0 auto;}
.fx-brand{font-weight:900;font-size:20px;letter-spacing:-.02em;margin:0 0 22px;}
.fx h1{font-size:30px;line-height:1.1;font-weight:900;letter-spacing:-.02em;margin:0 0 6px;}
.fx-sub{color:#55656e;margin:0 0 22px;}
.fx-card{background:#fff;border:1px solid #dcded4;border-radius:14px;padding:20px;margin-bottom:16px;}
.fx-row{display:flex;justify-content:space-between;gap:12px;padding:6px 0;}
.fx-row + .fx-row{border-top:1px dotted #dcded4;}
.fx-total{font-family:'Spline Sans Mono',ui-monospace,monospace;font-weight:700;font-size:22px;}
.fx label{display:block;font-weight:700;font-size:15px;margin-top:14px;}
.fx input,.fx select{display:block;width:100%;margin-top:6px;padding:12px;font:inherit;font-weight:400;color:inherit;background:#fff;border:1.5px solid #9aa6ad;border-radius:10px;}
.fx input:focus-visible,.fx select:focus-visible,.fx-btn:focus-visible{outline:3px solid #22333d;outline-offset:2px;}
.fx-hint{font-size:14.5px;color:#55656e;font-weight:400;margin:4px 0 0;}
.fx-btn{display:block;width:100%;margin-top:20px;padding:15px;font:inherit;font-weight:800;border-radius:10px;border:2px solid #22333d;background:#22333d;color:#fff;cursor:pointer;text-align:center;text-decoration:none;}
.fx-btn:disabled{opacity:.5;cursor:default;}
.fx-btn.line{background:transparent;color:#22333d;margin-top:10px;}
.fx-alert{background:#fde8e4;border:1px solid #e0a79c;border-radius:10px;padding:12px 14px;margin:14px 0 0;}
.fx-ok{background:#c1ff72;border-radius:10px;padding:12px 14px;font-weight:700;margin:0 0 14px;}
.fx-uuid{font-family:'Spline Sans Mono',ui-monospace,monospace;font-size:14px;word-break:break-all;}
`

const STATES: Record<string, string> = {
  CANCELADA: 'Esta cuenta se canceló, así que no se puede facturar.',
  SIN_PAGAR: 'Tu factura estará disponible en cuanto se pague la cuenta. Vuelve a abrir este enlace después de pagar.',
  SIN_IMPORTE: 'Esta cuenta no tiene importe que facturar.',
  NO_DISPONIBLE: 'Este establecimiento todavía no factura en línea. Pide tu factura en caja.',
  FUERA_DE_PLAZO: 'El plazo para facturar esta cuenta terminó al cierre del mes. Pide tu factura en caja.',
}

const money = (value: string) => `$${Number(value).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function FacturaPage() {
  const { orderId = '' } = useParams()
  const [params] = useSearchParams()
  const code = params.get('c') || ''
  const [data, setData] = useState<PublicInvoice | null>(null)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ rfc: '', name: '', regime: '', zip: '', use: 'G03', email: '' })

  useEffect(() => {
    let cancelled = false
    publicInvoice(orderId, code)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'No se pudo abrir la cuenta')
      })
    return () => {
      cancelled = true
    }
  }, [orderId, code])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setFormError('')
    try {
      setData(await requestInvoice(orderId, code, form))
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'No se pudo generar la factura')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="fx">
      <style>{css}</style>
      <div className="fx-box">
        <p className="fx-brand">quadre</p>
        {error && (
          <>
            <h1>No pudimos abrir tu cuenta</h1>
            <p className="fx-alert" role="alert">{error}</p>
          </>
        )}
        {!error && !data && <p className="fx-sub" role="status">Buscando tu cuenta…</p>}
        {data && (
          <>
            <h1>{data.state === 'FACTURADA' ? 'Tu factura está lista' : 'Factura tu consumo'}</h1>
            <p className="fx-sub">{data.place}</p>
            <div className="fx-card">
              <div className="fx-row"><span>Cuenta</span><span>{data.folio}</span></div>
              {data.paidAt && <div className="fx-row"><span>Fecha</span><span>{new Date(data.paidAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>}
              <div className="fx-row"><span>Total</span><span className="fx-total">{money(data.total)}</span></div>
            </div>

            {data.state === 'FACTURADA' && data.invoice && (
              <div className="fx-card">
                <p className="fx-ok">Factura {data.invoice.serie}{data.invoice.folio} a nombre de {data.invoice.name}</p>
                <p className="fx-hint">Folio fiscal</p>
                <p className="fx-uuid">{data.invoice.uuid}</p>
                <a className="fx-btn" href={invoiceFileUrl(orderId, code, 'pdf')}>Descargar PDF</a>
                <a className="fx-btn line" href={invoiceFileUrl(orderId, code, 'xml')}>Descargar XML</a>
              </div>
            )}

            {data.state !== 'FACTURADA' && data.state !== 'DISPONIBLE' && <p className="fx-alert" role="status">{STATES[data.state]}</p>}

            {data.state === 'DISPONIBLE' && (
              <form className="fx-card" onSubmit={submit}>
                <p className="fx-hint">Escribe tus datos tal como aparecen en tu Constancia de Situación Fiscal.</p>
                <label>
                  RFC
                  <input value={form.rfc} maxLength={13} autoCapitalize="characters" autoComplete="off" onChange={(event) => setForm({ ...form, rfc: event.target.value.toUpperCase().trim() })} required />
                </label>
                <label>
                  Nombre o razón social
                  <input value={form.name} maxLength={250} onChange={(event) => setForm({ ...form, name: event.target.value.toUpperCase() })} required />
                  <span className="fx-hint">Sin "S.A. de C.V." ni otro régimen de sociedad.</span>
                </label>
                <label>
                  Código postal fiscal
                  <input value={form.zip} maxLength={5} inputMode="numeric" onChange={(event) => setForm({ ...form, zip: event.target.value.replace(/\D/g, '') })} required />
                </label>
                <label>
                  Régimen fiscal
                  <select value={form.regime} onChange={(event) => setForm({ ...form, regime: event.target.value })} required>
                    <option value="">Elige uno</option>
                    {Object.entries(data.regimes).map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
                  </select>
                </label>
                <label>
                  Uso de la factura
                  <select value={form.use} onChange={(event) => setForm({ ...form, use: event.target.value })} required>
                    {Object.entries(data.uses).map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
                  </select>
                </label>
                <label>
                  Correo para recibirla (opcional)
                  <input type="email" value={form.email} maxLength={200} autoComplete="email" onChange={(event) => setForm({ ...form, email: event.target.value.trim() })} />
                </label>
                {formError && <p className="fx-alert" role="alert">{formError}</p>}
                <button type="submit" className="fx-btn" disabled={busy}>{busy ? 'Generando tu factura…' : 'Generar factura'}</button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  )
}
