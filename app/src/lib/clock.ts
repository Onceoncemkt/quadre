// "20:30" se lee "8:30 p.m.".
export function clockLabel(time: string) {
  const [hours, minutes] = time.split(':').map(Number)
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'a.m.' : 'p.m.'}`
}
