// Quién está usando la tablet: el empleado que se identificó con su PIN.
// Vive solo en esta pestaña; al cerrar el navegador hay que volver a escribirlo.
export type PosStaff = { token: string; id: string; name: string; manager: boolean }

const KEY = 'quadre_pos_staff'

export function getPosStaff(): PosStaff | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as PosStaff) : null
  } catch {
    return null
  }
}

export function setPosStaff(staff: PosStaff | null) {
  try {
    if (staff) sessionStorage.setItem(KEY, JSON.stringify(staff))
    else sessionStorage.removeItem(KEY)
  } catch {
    // Sin almacenamiento disponible, la sesión dura lo que dure la pantalla abierta.
  }
}

// Sesión del enlace para meseros: no hay cuenta de Quadre, solo el pase que
// da el PIN. Se guarda en el teléfono hasta que se bloquea o vence.
export type PosTerminal = {
  code: string
  token: string
  location: { id: string; name: string }
  staff: { id: string; name: string; manager: boolean }
}

const TERMINAL_KEY = 'quadre_pos_terminal'

export function getPosTerminal(code: string): PosTerminal | null {
  try {
    const raw = localStorage.getItem(TERMINAL_KEY)
    const session = raw ? (JSON.parse(raw) as PosTerminal) : null
    return session && session.code === code ? session : null
  } catch {
    return null
  }
}

export function setPosTerminal(session: PosTerminal | null) {
  try {
    if (session) localStorage.setItem(TERMINAL_KEY, JSON.stringify(session))
    else localStorage.removeItem(TERMINAL_KEY)
  } catch {
    // Sin almacenamiento, la sesión dura lo que dure la pantalla abierta.
  }
}
