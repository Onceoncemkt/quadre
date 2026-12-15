// Fecha y hora de un pedido programado. La hora que se escribe es la del restaurante
// (centro de México), se abra el punto de venta desde donde se abra.
export const scheduleIso = (date: string, time: string) => new Date(`${date}T${time || '12:00'}:00-06:00`).toISOString()
export const tomorrowIso = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
