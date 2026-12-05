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
