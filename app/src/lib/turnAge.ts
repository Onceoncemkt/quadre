// El día de operación cambia a las 5 a.m.: la madrugada cuenta como la noche anterior.
const dayKey = (value: Date) => new Date(value.getTime() - 5 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const dayName = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' })

// Desde cuándo está abierto un turno: "las 01:31 p.m." si es de hoy, o
// "el martes 8 de diciembre a las 01:31 p.m." si viene de otro día.
export function turnSince(openedAt: string) {
  const opened = new Date(openedAt)
  const stale = dayKey(opened) !== dayKey(new Date())
  return { stale, text: stale ? `el ${dayName.format(opened)} a las ${clock.format(opened)}` : `las ${clock.format(opened)}` }
}
