import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { invoiceFileUrl, publicInvoice, requestInvoice, sendSurvey } from '../lib/posApi'
import type { PublicInvoice } from '../lib/posApi'

// Página pública de la visita: el cliente llega con el QR de su cuenta, sin registrarse,
// y desde aquí califica su visita y, si el restaurante factura, genera su factura.
const css = `
@import url('https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Spline+Sans+Mono:wght@500;700&display=swap');
.fx{--tinta:#22333d;--cuadro:#c1ff72;--papel:#f7f7f2;--gris:#55656e;--linea:#dcded4;min-height:100vh;display:flex;flex-direction:column;background:var(--tinta);color:var(--tinta);font-family:'Archivo',system-ui,sans-serif;font-size:17px;line-height:1.5;}
.fx *{box-sizing:border-box;}
.fx-top{color:var(--papel);padding:26px 22px 30px;width:100%;max-width:560px;margin:0 auto;}
.fx-brand{font-variation-settings:'wdth' 118;font-weight:900;font-size:17px;letter-spacing:-.01em;color:var(--cuadro);margin:0 0 26px;}
.fx-place{font-variation-settings:'wdth' 118;font-weight:900;font-size:clamp(34px,10vw,46px);line-height:1.02;letter-spacing:-.025em;margin:0;}
.fx-visit{color:#b9c5cb;margin:10px 0 0;font-size:16px;}
.fx-sheet{background:var(--papel);border-radius:22px 22px 0 0;flex:1;padding:26px 22px 56px;}
.fx-box{max-width:516px;margin:0 auto;}
.fx h2{font-variation-settings:'wdth' 118;font-weight:900;font-size:25px;line-height:1.12;letter-spacing:-.02em;margin:0 0 6px;}
.fx-sub{color:var(--gris);margin:0 0 20px;}
.fx-choice{display:flex;justify-content:space-between;align-items:center;gap:14px;width:100%;text-align:left;font:inherit;color:inherit;background:#fff;border:1.5px solid var(--linea);border-radius:16px;padding:20px;margin-bottom:12px;cursor:pointer;}
.fx-choice.main{background:var(--cuadro);border-color:var(--cuadro);}
.fx-choice b{display:block;font-size:19px;font-weight:800;color:var(--tinta);}
.fx-choice span{display:block;color:var(--gris);font-size:15px;}
.fx-choice.main span{color:var(--tinta);}
.fx-choice i{font-style:normal;font-size:24px;font-weight:800;line-height:1;}
.fx-choice:disabled{opacity:.6;cursor:default;}
.fx-q{border:0;padding:0;margin:0 0 22px;}
.fx-q legend{font-weight:800;font-size:18px;padding:0;margin-bottom:10px;}
.fx-scale{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;}
.fx-scale label{position:relative;display:block;}
.fx-scale input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer;}
.fx-scale span{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border:2px solid var(--tinta);border-radius:12px;font-family:'Spline Sans Mono',ui-monospace,monospace;font-weight:700;font-size:20px;background:#fff;}
.fx-scale label.on span{background:var(--cuadro);}
.fx-scale input:focus-visible + span{outline:3px solid var(--tinta);outline-offset:3px;}
.fx-ends{display:flex;justify-content:space-between;color:var(--gris);font-size:14px;margin-top:6px;}
.fx label.fx-field{display:block;font-weight:700;font-size:15px;margin-top:14px;}
.fx input.fx-in,.fx select.fx-in,.fx textarea.fx-in{display:block;width:100%;margin-top:6px;padding:12px;font:inherit;font-weight:400;color:inherit;background:#fff;border:1.5px solid #9aa6ad;border-radius:10px;}
.fx textarea.fx-in{min-height:96px;resize:vertical;}
.fx .fx-in:focus-visible,.fx-btn:focus-visible,.fx-choice:focus-visible,.fx-back:focus-visible{outline:3px solid var(--tinta);outline-offset:2px;}
.fx-opt{background:#fff;border:1.5px solid var(--linea);border-radius:14px;padding:16px;margin-top:18px;}
.fx-check{display:flex;gap:12px;align-items:flex-start;cursor:pointer;}
.fx-check input{width:22px;height:22px;margin:2px 0 0;accent-color:#22333d;flex:none;}
.fx-two{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
.fx-hint{font-size:14.5px;color:var(--gris);font-weight:400;margin:4px 0 0;}
.fx-btn{display:block;width:100%;margin-top:20px;padding:16px;font:inherit;font-weight:800;font-size:18px;border-radius:12px;border:2px solid var(--tinta);background:var(--tinta);color:#fff;cursor:pointer;text-align:center;text-decoration:none;}
.fx-btn:disabled{opacity:.45;cursor:default;}
.fx-btn.line{background:transparent;color:var(--tinta);margin-top:10px;}
.fx-back{background:none;border:0;padding:0;margin:0 0 18px;font:inherit;font-weight:700;color:var(--tinta);text-decoration:underline;text-underline-offset:4px;cursor:pointer;}
.fx-alert{background:#fde8e4;border:1px solid #e0a79c;border-radius:10px;padding:12px 14px;margin:14px 0 0;}
.fx-note{background:#fff;border:1.5px solid var(--linea);border-radius:12px;padding:14px 16px;margin:0 0 12px;}
.fx-done{background:var(--cuadro);border-radius:16px;padding:22px 20px;margin:0 0 14px;}
.fx-done b{display:block;font-variation-settings:'wdth' 118;font-weight:900;font-size:24px;line-height:1.1;letter-spacing:-.02em;}
.fx-row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;}
.fx-row + .fx-row{border-top:1px dotted var(--linea);}
.fx-total{font-family:'Spline Sans Mono',ui-monospace,monospace;font-weight:700;font-size:21px;}
.fx-uuid{font-family:'Spline Sans Mono',ui-monospace,monospace;font-size:14px;word-break:break-all;margin:2px 0 0;}
`

const INVOICE_STATES: Record<string, string> = {
  SIN_PAGAR: 'Tu factura estará disponible en cuanto se pague la cuenta. Vuelve a abrir este código después de pagar.',
  FUERA_DE_PLAZO: 'El plazo para facturar esta cuenta terminó al cierre del mes. Pide tu factura en caja.',
}
const QUESTIONS: Array<{ key: 'service' | 'food' | 'wait' | 'recommend'; label: string; low: string; high: string }> = [
  { key: 'service', label: 'La atención que recibiste', low: 'Mala', high: 'Excelente' },
  { key: 'food', label: 'Tu comida y bebida', low: 'Mala', high: 'Excelente' },
  { key: 'wait', label: 'El tiempo de espera', low: 'Muy lento', high: 'Muy ágil' },
  { key: 'recommend', label: '¿Nos recomendarías?', low: 'Para nada', high: 'Sin duda' },
]

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

const money = (value: string) => `$${Number(value).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function FacturaPage() {
  const { orderId = '' } = useParams()
  const [params] = useSearchParams()
  const code = params.get('c') || ''
  const [data, setData] = useState<PublicInvoice | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'menu' | 'survey' | 'invoice'>('menu')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [scores, setScores] = useState<Record<string, number>>({})
  const [comment, setComment] = useState('')
  // Datos de contacto: opcionales, y solo se envían si la persona marca que acepta.
  const [contact, setContact] = useState({ consent: false, name: '', phone: '', day: '', month: '' })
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

  async function run(action: () => Promise<PublicInvoice>, fallback: string) {
    setBusy(true)
    setFormError('')
    try {
      setData(await action())
      return true
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : fallback)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function submitSurvey(event: FormEvent) {
    event.preventDefault()
    const sent = await run(() => sendSurvey(orderId, code, { service: scores.service, food: scores.food, wait: scores.wait, recommend: scores.recommend, comment: comment.trim(), ...(contact.consent ? { contact: { consent: true as const, name: contact.name.trim(), phone: contact.phone, ...(contact.day && contact.month ? { birthDay: Number(contact.day), birthMonth: Number(contact.month) } : {}) } } : {}) }), 'No se pudo enviar tu opinión')
    if (sent) setMode('menu')
  }

  function submitInvoice(event: FormEvent) {
    event.preventDefault()
    void run(() => requestInvoice(orderId, code, form), 'No se pudo generar la factura')
  }

  const canInvoice = data ? ['DISPONIBLE', 'FACTURADA', 'SIN_PAGAR', 'FUERA_DE_PLAZO'].includes(data.state) : false
  const allAnswered = QUESTIONS.every((question) => scores[question.key])
  const visit = data ? [data.table, data.waiter ? `te atendió ${data.waiter}` : ''].filter(Boolean).join(', ') : ''

  return (
    <main className="fx">
      <style>{css}</style>
      <header className="fx-top">
        <p className="fx-brand">quadre</p>
        <h1 className="fx-place">{data ? data.place : error ? 'No pudimos abrir tu cuenta' : 'Buscando tu cuenta…'}</h1>
        {data && <p className="fx-visit">{visit ? `${visit.charAt(0).toUpperCase()}${visit.slice(1)}. ` : ''}Cuenta {data.folio}</p>}
      </header>
      <div className="fx-sheet">
        <div className="fx-box">
          {error && <p className="fx-alert" role="alert">{error}</p>}

          {data && mode === 'menu' && (
            <>
              {data.survey.done && (
                <div className="fx-done" role="status">
                  <b>Gracias por tu opinión</b>
                  <span>La leerá directamente el equipo de {data.place}.</span>
                </div>
              )}
              {!data.survey.done && <h2>Gracias por tu visita</h2>}
              {!data.survey.done && <p className="fx-sub">{canInvoice ? 'Elige lo que quieres hacer.' : 'Tu opinión nos ayuda a atenderte mejor.'}</p>}
              {data.survey.open && (
                <button type="button" className="fx-choice main" onClick={() => { setFormError(''); setMode('survey') }}>
                  <span><b>Calificar mi visita</b><span>Cuatro preguntas, menos de un minuto</span></span>
                  <i aria-hidden="true">›</i>
                </button>
              )}
              {canInvoice && (
                <button type="button" className="fx-choice" onClick={() => { setFormError(''); setMode('invoice') }}>
                  <span><b>{data.state === 'FACTURADA' ? 'Ver mi factura' : 'Facturar mi consumo'}</b><span>{data.state === 'FACTURADA' ? 'Descarga el PDF y el XML' : `Total de la cuenta: ${money(data.total)}`}</span></span>
                  <i aria-hidden="true">›</i>
                </button>
              )}
              {!data.survey.open && !data.survey.done && !canInvoice && <p className="fx-note">Esta cuenta ya no está disponible.</p>}
            </>
          )}

          {data && mode === 'survey' && (
            <form onSubmit={submitSurvey}>
              <button type="button" className="fx-back" onClick={() => setMode('menu')}>Volver</button>
              <h2>¿Cómo te fue hoy?</h2>
              <p className="fx-sub">Del 1 al 5, donde 5 es lo mejor.</p>
              {QUESTIONS.map((question) => (
                <fieldset key={question.key} className="fx-q">
                  <legend>{question.label}</legend>
                  <div className="fx-scale">
                    {[1, 2, 3, 4, 5].map((value) => (
                      <label key={value} className={scores[question.key] === value ? 'on' : ''}>
                        <input type="radio" name={question.key} value={value} checked={scores[question.key] === value} aria-label={`${value} de 5`} onChange={() => setScores({ ...scores, [question.key]: value })} />
                        <span aria-hidden="true">{value}</span>
                      </label>
                    ))}
                  </div>
                  <div className="fx-ends" aria-hidden="true"><span>{question.low}</span><span>{question.high}</span></div>
                </fieldset>
              ))}
              <label className="fx-field">
                ¿Algo que quieras contarnos? (opcional)
                <textarea className="fx-in" value={comment} maxLength={600} onChange={(event) => setComment(event.target.value)} />
              </label>
              <div className="fx-opt">
                <label className="fx-check">
                  <input type="checkbox" checked={contact.consent} onChange={(event) => setContact({ ...contact, consent: event.target.checked })} />
                  <span><b>Quiero recibir promociones y un detalle en mi cumpleaños</b> (opcional)</span>
                </label>
                {contact.consent && (
                  <>
                    <label className="fx-field">
                      Tu nombre
                      <input className="fx-in" value={contact.name} maxLength={80} autoComplete="name" onChange={(event) => setContact({ ...contact, name: event.target.value })} required />
                    </label>
                    <label className="fx-field">
                      Tu celular, a 10 dígitos
                      <input className="fx-in" value={contact.phone} maxLength={10} inputMode="numeric" autoComplete="tel-national" onChange={(event) => setContact({ ...contact, phone: event.target.value.replace(/\D/g, '') })} required />
                    </label>
                    <div className="fx-two" role="group" aria-label="Tu cumpleaños">
                      <label className="fx-field">
                        Cumpleaños: día
                        <select className="fx-in" value={contact.day} onChange={(event) => setContact({ ...contact, day: event.target.value })}>
                          <option value="">Día</option>
                          {Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
                        </select>
                      </label>
                      <label className="fx-field">
                        Mes
                        <select className="fx-in" value={contact.month} onChange={(event) => setContact({ ...contact, month: event.target.value })}>
                          <option value="">Mes</option>
                          {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                        </select>
                      </label>
                    </div>
                    <p className="fx-hint">Al enviar aceptas que {data.place} guarde estos datos y te contacte por WhatsApp o teléfono con promociones. Puedes pedirle que los borre cuando quieras.</p>
                  </>
                )}
              </div>
              {formError && <p className="fx-alert" role="alert">{formError}</p>}
              <button type="submit" className="fx-btn" disabled={busy || !allAnswered || (contact.consent && (contact.name.trim().length < 2 || contact.phone.length !== 10))}>{busy ? 'Enviando…' : 'Enviar mi opinión'}</button>
              {!allAnswered && <p className="fx-hint">Contesta las cuatro preguntas para enviar.</p>}
            </form>
          )}

          {data && mode === 'invoice' && (
            <>
              <button type="button" className="fx-back" onClick={() => setMode('menu')}>Volver</button>
              <div className="fx-note">
                <div className="fx-row"><span>Cuenta</span><span>{data.folio}</span></div>
                {data.paidAt && <div className="fx-row"><span>Fecha</span><span>{new Date(data.paidAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>}
                <div className="fx-row"><span>Total</span><span className="fx-total">{money(data.total)}</span></div>
              </div>

              {data.state === 'FACTURADA' && data.invoice && (
                <>
                  <div className="fx-done" role="status">
                    <b>Tu factura está lista</b>
                    <span>Factura {data.invoice.serie}{data.invoice.folio} a nombre de {data.invoice.name}</span>
                  </div>
                  <p className="fx-hint">Folio fiscal</p>
                  <p className="fx-uuid">{data.invoice.uuid}</p>
                  <a className="fx-btn" href={invoiceFileUrl(orderId, code, 'pdf')}>Descargar PDF</a>
                  <a className="fx-btn line" href={invoiceFileUrl(orderId, code, 'xml')}>Descargar XML</a>
                </>
              )}

              {INVOICE_STATES[data.state] && <p className="fx-alert" role="status">{INVOICE_STATES[data.state]}</p>}

              {data.state === 'DISPONIBLE' && (
                <form onSubmit={submitInvoice}>
                  <h2>Factura tu consumo</h2>
                  <p className="fx-sub">Escribe tus datos tal como aparecen en tu Constancia de Situación Fiscal.</p>
                  <label className="fx-field">
                    RFC
                    <input className="fx-in" value={form.rfc} maxLength={13} autoCapitalize="characters" autoComplete="off" onChange={(event) => setForm({ ...form, rfc: event.target.value.toUpperCase().trim() })} required />
                  </label>
                  <label className="fx-field">
                    Nombre o razón social
                    <input className="fx-in" value={form.name} maxLength={250} onChange={(event) => setForm({ ...form, name: event.target.value.toUpperCase() })} required />
                    <span className="fx-hint">Sin "S.A. de C.V." ni otro régimen de sociedad.</span>
                  </label>
                  <label className="fx-field">
                    Código postal fiscal
                    <input className="fx-in" value={form.zip} maxLength={5} inputMode="numeric" onChange={(event) => setForm({ ...form, zip: event.target.value.replace(/\D/g, '') })} required />
                  </label>
                  <label className="fx-field">
                    Régimen fiscal
                    <select className="fx-in" value={form.regime} onChange={(event) => setForm({ ...form, regime: event.target.value })} required>
                      <option value="">Elige uno</option>
                      {Object.entries(data.regimes).map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
                    </select>
                  </label>
                  <label className="fx-field">
                    Uso de la factura
                    <select className="fx-in" value={form.use} onChange={(event) => setForm({ ...form, use: event.target.value })} required>
                      {Object.entries(data.uses).map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
                    </select>
                  </label>
                  <label className="fx-field">
                    Correo para recibirla (opcional)
                    <input className="fx-in" type="email" value={form.email} maxLength={200} autoComplete="email" onChange={(event) => setForm({ ...form, email: event.target.value.trim() })} />
                  </label>
                  {formError && <p className="fx-alert" role="alert">{formError}</p>}
                  <button type="submit" className="fx-btn" disabled={busy}>{busy ? 'Generando tu factura…' : 'Generar factura'}</button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  )
}
