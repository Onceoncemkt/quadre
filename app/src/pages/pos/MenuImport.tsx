import { useMemo, useState } from 'react'
import type { ChangeEvent } from 'react'
import { posApi } from '../../lib/posApi'
import { parseMenu } from '../../lib/menuImport'

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const example = 'Hamburguesa clásica\t129\tHamburguesas\nAlitas 8 piezas\t135\tAlitas\nLimonada mineral\t45\tBebidas'

// Cargar el menú completo de una vez, pegándolo desde Excel o con un archivo CSV.
export function MenuImport({ token, businessId, onDone }: { token: string; businessId: string; onDone: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ created: number; categoriesCreated: number; skippedCount: number; skipped: string[] } | null>(null)
  const parsed = useMemo(() => parseMenu(text), [text])
  const categories = useMemo(() => new Set(parsed.rows.map((row) => row.category || 'General')).size, [parsed])

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    setText(await file.text())
    setResult(null)
    event.target.value = ''
  }

  async function run() {
    if (!parsed.rows.length) return
    setBusy(true)
    setError('')
    try {
      const reply = await posApi.importMenu(token, businessId, parsed.rows)
      setResult(reply)
      setText('')
      await onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo importar el menú')
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <section className="pos-cfg-print pos-import">
        <h3>Importar menú</h3>
        <p className="pos-hint">Carga todos tus productos de una vez desde Excel, en lugar de darlos de alta uno por uno.</p>
        <button type="button" className="pos-btn" onClick={() => setOpen(true)}>Importar desde Excel</button>
      </section>
    )
  }

  return (
    <section className="pos-cfg-print pos-import" aria-label="Importar menú">
      <h3>Importar menú</h3>
      <ol className="pos-import-steps">
        <li>En Excel o Google Sheets, deja tres columnas: nombre, precio y categoría.</li>
        <li>Selecciona las celdas, copia y pega aquí abajo. También puedes subir un archivo CSV.</li>
        <li>Revisa el resumen y da clic en Importar.</li>
      </ol>
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      {result && (
        <p className="pos-alert" role="status">
          {result.created === 1 ? 'Se agregó 1 producto' : `Se agregaron ${result.created} productos`}
          {result.categoriesCreated > 0 ? ` y ${result.categoriesCreated === 1 ? '1 categoría nueva' : `${result.categoriesCreated} categorías nuevas`}` : ''}.
          {result.skippedCount > 0 ? ` ${result.skippedCount === 1 ? '1 ya existía y no se tocó' : `${result.skippedCount} ya existían y no se tocaron`}: ${result.skipped.slice(0, 6).join(', ')}${result.skippedCount > 6 ? '…' : ''}.` : ''}
        </p>
      )}
      <label className="pos-import-field">
        Tu menú
        <textarea rows={8} value={text} placeholder={example} spellCheck={false} onChange={(event) => { setText(event.target.value); setResult(null) }} />
      </label>
      <label className="pos-import-file">
        O sube un archivo CSV
        <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={readFile} />
      </label>
      {parsed.rows.length > 0 && (
        <>
          <p className="pos-import-summary">
            <strong>{parsed.rows.length === 1 ? '1 producto' : `${parsed.rows.length} productos`}</strong> en {categories === 1 ? '1 categoría' : `${categories} categorías`}, listos para importar.
          </p>
          <ul className="pos-import-preview">
            {parsed.rows.slice(0, 6).map((row) => (
              <li key={row.name}>
                <span>{row.name}<small>{row.category || 'General'}</small></span>
                <strong className="q-mono">{money.format(row.price)}</strong>
              </li>
            ))}
          </ul>
          {parsed.rows.length > 6 && <p className="pos-hint">Y {parsed.rows.length - 6} más.</p>}
        </>
      )}
      {parsed.problems.length > 0 && (
        <div className="pos-alert pos-alert-error" role="status">
          <p>{parsed.problems.length === 1 ? 'Un renglón no se va a importar:' : `${parsed.problems.length} renglones no se van a importar:`}</p>
          <ul>
            {parsed.problems.slice(0, 8).map((problem) => <li key={problem}>{problem}</li>)}
          </ul>
          {parsed.problems.length > 8 && <p>Y {parsed.problems.length - 8} más.</p>}
        </div>
      )}
      <div className="pos-import-actions">
        <button type="button" className="pos-btn pos-btn-primary" disabled={busy || parsed.rows.length === 0} onClick={run}>
          {busy ? 'Importando…' : parsed.rows.length ? `Importar ${parsed.rows.length === 1 ? '1 producto' : `${parsed.rows.length} productos`}` : 'Importar'}
        </button>
        <button type="button" className="pos-btn" onClick={() => { setOpen(false); setText(''); setResult(null); setError('') }}>Cerrar</button>
      </div>
      <p className="pos-hint">Los productos que ya existen con el mismo nombre no se cambian. Sin categoría, van a "General". Después asigna cada categoría a su estación para que salga en cocina o barra.</p>
    </section>
  )
}
