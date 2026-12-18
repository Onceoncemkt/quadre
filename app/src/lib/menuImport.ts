// Lee un menú pegado desde Excel o un archivo CSV: un producto por renglón, con nombre, precio y categoría.
export type MenuRow = { name: string; price: number; category: string }
export type MenuParse = { rows: MenuRow[]; problems: string[] }

const headerWords = /^(nombre|producto|productos|platillo|art[ií]culo|descripci[oó]n|precio|precios|costo|categor[ií]a|categorias|categorías|grupo)$/i

// "$1,250.50", "85,5" o "120" como número; null si no es un precio.
export function parsePrice(text: string): number | null {
  let value = text.replace(/\$|mxn|\s/gi, '')
  if (!value || !/^[\d.,]+$/.test(value)) return null
  if (value.includes(',') && value.includes('.')) value = value.replace(/,/g, '')
  else if (/,\d{1,2}$/.test(value)) value = value.replace(',', '.')
  else value = value.replace(/,/g, '')
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null
}

function split(line: string, delimiter: string): string[] {
  if (delimiter === '\t') return line.split('\t').map((cell) => cell.trim())
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (const char of line) {
    if (char === '"') quoted = !quoted
    else if (char === delimiter && !quoted) {
      cells.push(current.trim())
      current = ''
    } else current += char
  }
  cells.push(current.trim())
  return cells
}

export function parseMenu(text: string): MenuParse {
  const lines = text.split(/\r?\n/).map((line, index) => ({ line, number: index + 1 })).filter((item) => item.line.trim())
  if (!lines.length) return { rows: [], problems: [] }
  const count = (char: string) => lines.reduce((sum, item) => sum + item.line.split(char).length - 1, 0)
  const delimiter = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : ','
  const rows: MenuRow[] = []
  const problems: string[] = []
  const seen = new Set<string>()
  for (const { line, number } of lines) {
    const cells = split(line, delimiter).filter((cell) => cell !== '')
    if (!cells.length) continue
    const priceAt = cells.findIndex((cell) => parsePrice(cell) !== null)
    if (priceAt === -1) {
      // El renglón de encabezados se salta sin avisar.
      if (!cells.every((cell) => headerWords.test(cell))) problems.push(`Renglón ${number}: falta el precio de "${cells[0]}"`)
      continue
    }
    const words = cells.filter((_, index) => index !== priceAt)
    const name = (words[0] || '').replace(/\s+/g, ' ')
    if (!name) {
      problems.push(`Renglón ${number}: falta el nombre del producto`)
      continue
    }
    if (name.length > 80) {
      problems.push(`Renglón ${number}: el nombre pasa de 80 letras`)
      continue
    }
    const key = name.toLowerCase()
    if (seen.has(key)) {
      problems.push(`Renglón ${number}: "${name}" está repetido`)
      continue
    }
    seen.add(key)
    rows.push({ name, price: parsePrice(cells[priceAt]) as number, category: (words[1] || '').replace(/\s+/g, ' ').slice(0, 60) })
  }
  return { rows, problems }
}
