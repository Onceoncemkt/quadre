// Agrega productos sueltos al menú de un negocio, sin tocar lo que ya existe.
//
// Uso (cada producto va como "Categoría|Nombre|Precio"):
//   node scripts/pos-agregar-productos.js correo@ejemplo.com "Negocio" --producto="Billar|Billar 1 hora|50" --producto="Cafetería|Capuccino|64"
//   …y al final --cargar para guardarlo. Sin --cargar solo muestra lo que haría.
// Si la categoría no existe, se crea. Con --estacion="Barra" la categoría nueva sale en esa estación.
// Un producto que ya existe con ese nombre no se duplica ni se le cambia el precio.
require('dotenv').config({ quiet: true });

const key = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const money = (value) => `$${Number(value).toFixed(2).replace(/\.00$/, '')}`;

async function main() {
  const args = process.argv.slice(2);
  const [email, wanted] = args.filter((arg) => !arg.startsWith('--'));
  if (!email || !wanted) throw new Error('Uso: node scripts/pos-agregar-productos.js correo@ejemplo.com "Negocio" --producto="Categoría|Nombre|Precio" [--estacion="Barra"] [--cargar]');
  const load = args.includes('--cargar');
  const stationName = (args.find((arg) => arg.startsWith('--estacion=')) || '').slice(11);
  const items = args
    .filter((arg) => arg.startsWith('--producto='))
    .map((arg) => arg.slice(11).split('|').map((part) => part.trim()))
    .map(([category, name, price]) => ({ category, name, price: Number(price) }));
  if (!items.length) throw new Error('Falta al menos un --producto="Categoría|Nombre|Precio".');
  for (const item of items) {
    if (!item.category || !item.name || !(item.price >= 0)) throw new Error(`Producto mal escrito: "${item.category}|${item.name}|${item.price}". Va como Categoría|Nombre|Precio.`);
  }

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { memberships: { include: { business: { include: { locations: true } } } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const matches = user.memberships.map((item) => item.business).filter((business) => key(business.name).includes(key(wanted)));
    if (matches.length !== 1) throw new Error(`Con "${wanted}" encontré ${matches.length} negocios de ese correo (${user.memberships.map((item) => item.business.name).join(', ')}).`);
    const business = matches[0];

    // Una consulta a la vez: con una sola conexión basta.
    const categories = await prisma.menuCategory.findMany({ where: { businessId: business.id } });
    const products = await prisma.menuProduct.findMany({ where: { businessId: business.id }, select: { name: true, price: true, categoryId: true } });
    const stations = stationName ? await prisma.posStation.findMany({ where: { locationId: { in: business.locations.map((location) => location.id) }, active: true } }) : [];
    const station = stationName ? stations.find((item) => key(item.name) === key(stationName)) : null;
    if (stationName && !station) throw new Error(`No hay una estación llamada "${stationName}". Las que hay: ${stations.map((item) => item.name).join(', ') || 'ninguna'}.`);

    const taken = new Map(products.map((product) => [key(product.name), product]));
    const plan = [];
    for (const item of items) {
      const category = categories.find((row) => key(row.name) === key(item.category));
      const existing = taken.get(key(item.name));
      if (existing) {
        console.log(`  ya existe   ${item.name}  ${money(existing.price)}`);
        continue;
      }
      console.log(`  nuevo       ${item.name}  ${money(item.price)}  en ${category ? category.name : `${item.category} (categoría nueva${station ? `, sale en ${station.name}` : ''})`}`);
      plan.push({ ...item, categoryId: category ? category.id : null });
    }

    if (load && plan.length) {
      const created = new Map();
      let order = Math.max(-1, ...categories.map((row) => row.sortOrder));
      for (const item of plan) {
        let categoryId = item.categoryId || created.get(key(item.category));
        if (!categoryId) {
          order += 1;
          const category = await prisma.menuCategory.create({ data: { businessId: business.id, name: item.category, sortOrder: order } });
          if (station) await prisma.posStationCategory.create({ data: { stationId: station.id, categoryId: category.id } });
          categoryId = category.id;
          created.set(key(item.category), categoryId);
        }
        const position = products.filter((product) => product.categoryId === categoryId).length + plan.filter((row) => row.done && row.categoryKey === categoryId).length;
        await prisma.menuProduct.create({ data: { businessId: business.id, categoryId, name: item.name, price: item.price.toFixed(2), sortOrder: position } });
        item.done = true;
        item.categoryKey = categoryId;
      }
    }
    console.log(`\n${load ? 'Listo' : 'Revisión'} en "${business.name}": ${plan.length} productos nuevos, ${items.length - plan.length} que ya estaban.${load ? '' : ' Agrega --cargar para guardarlos.'}`);
    if (!load) console.log(`Categorías que ya existen: ${categories.map((row) => row.name).sort((a, b) => a.localeCompare(b, 'es')).join(', ')}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
