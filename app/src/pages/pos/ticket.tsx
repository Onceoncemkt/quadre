import type { PrintSettings } from '../../lib/posApi'

const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })

// Ajusta la hoja al papel elegido. Va dentro del ticket para ganarle a la hoja de estilos.
export function TicketStyle({ print }: { print: PrintSettings }) {
  const paper = print.paper === 58 ? 58 : 80
  const margin = paper === 58 ? 2 : 4
  const size = print.textSize === 'GRANDE' ? (paper === 58 ? 10.5 : 13) : paper === 58 ? 9 : 11
  return (
    <style>{`@media print { @page { size: ${paper}mm auto; margin: ${margin}mm; } .pos-print { width: ${paper - margin * 2}mm; font-size: ${size}pt; } }`}</style>
  )
}

export function TicketHeader({ print, place }: { print: PrintSettings; place: string }) {
  const lines = print.header.split('\n').map((line) => line.trim()).filter(Boolean)
  return (
    <>
      <h1>{print.title || place}</h1>
      {lines.map((line, index) => (
        <p key={index} className="pos-print-center">{line}</p>
      ))}
    </>
  )
}

export function TicketFooter({ print, total }: { print: PrintSettings; total: number }) {
  const lines = print.footer.split('\n').map((line) => line.trim()).filter(Boolean)
  return (
    <>
      {print.tips.length > 0 && (
        <>
          <p>Propina sugerida</p>
          {print.tips.map((percent) => (
            <div key={percent} className="pos-print-row">
              <span>{percent}%</span>
              <span>{fmt.format(Math.round(total * percent) / 100)}</span>
            </div>
          ))}
          <div className="pos-print-rule" />
        </>
      )}
      {lines.map((line, index) => (
        <p key={index} className="pos-print-center">{line}</p>
      ))}
    </>
  )
}
