import { useEffect } from 'react'

// Aviso breve de que algo se hizo. Se quita solo a los pocos segundos o al tocarlo.
export function Toast({ text, onDone, seconds = 5 }: { text: string; onDone: () => void; seconds?: number }) {
  useEffect(() => {
    if (!text) return
    const timer = window.setTimeout(onDone, seconds * 1000)
    return () => window.clearTimeout(timer)
    // onDone cambia en cada render; solo importa el texto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, seconds])

  if (!text) return null
  return (
    <button type="button" className="pos-toast" role="status" onClick={onDone} aria-label={`${text}. Cerrar aviso`}>
      {text}
    </button>
  )
}
