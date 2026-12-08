// Liga un renglón del menú web con un producto del menú de Quadre.
// El sitio y Quadre no nombran igual ("Pastor · 3 pz" contra "Tacos al
// pastor 3 pz"), así que se prueba de lo más exacto a lo más flexible.
const plain = (value) =>
  String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const filler = new Set(['o', 'y', 'de', 'del', 'al', 'la', 'el', 'los', 'las', 'con', 'pz', 'ml', 'l']);
const singular = (word) => (word.length > 3 ? word.replace(/s$/, '') : word);
const words = (value) => plain(value).split(' ').filter((word) => word && !filler.has(word) && !/^\d+$/.test(word)).map(singular);

// products: [{ id, name, category: { id, name } }]
// line: { name, section, details }
function matchWebProduct(products, line) {
  const section = plain(line.section);
  const sectionOne = section.replace(/s$/, '');
  const name = String(line.name || '').replace(/\s*\/\s*/g, ' o ');
  const base = plain(name.split(',')[0]);
  const wanted = [plain(name), base, `${sectionOne} ${base}`, `${section} ${base}`];
  const exact =
    products.find((product) => wanted.includes(plain(product.name))) ||
    products.find((product) => plain(product.category.name) === section && plain(product.name).startsWith(base));
  if (exact) return exact;

  // "XX Lager / XX Ámbar": el sitio lo vende como uno y el cliente elige; en
  // Quadre son productos aparte. Gana el que aparece en lo que eligió.
  if (String(line.name || '').includes('/')) {
    const chosen = ` ${plain((line.details || []).join(' '))} `;
    const options = String(line.name).split('/').map((part) => plain(part.split(',')[0].replace(/\(.*?\)/g, ''))).filter(Boolean);
    const named = products
      .filter((product) => chosen.includes(` ${plain(product.name)} `))
      .sort((a, b) => plain(b.name).length - plain(a.name).length)[0];
    const first = options.map((option) => products.find((product) => plain(product.name) === option)).find(Boolean);
    if (named && options.some((option) => plain(named.name).startsWith(option) || option.startsWith(plain(named.name)))) return named;
    if (first) return first;
  }

  // Por palabras: se comparan sin las de relleno y sin las de la categoría.
  const sectionWords = new Set(words(line.section));
  const near = products.filter((product) => words(product.category.name).some((word) => sectionWords.has(word)));
  const pool = near.length ? near : products;
  const lineWords = new Set(words(String(line.name || '').split('·')[0]).filter((word) => !sectionWords.has(word)));
  if (!lineWords.size) return null;
  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const product of pool) {
    const categoryWords = new Set(words(product.category.name));
    const productWords = new Set(words(product.name).filter((word) => !categoryWords.has(word) && !sectionWords.has(word)));
    if (!productWords.size) continue;
    const shared = [...lineWords].filter((word) => productWords.has(word)).length;
    const score = shared / (lineWords.size + productWords.size - shared);
    if (score > bestScore) {
      best = product;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }
  return bestScore >= 0.6 && !tie ? best : null;
}

module.exports = { matchWebProduct, plain };
