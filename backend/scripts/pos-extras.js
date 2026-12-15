// Arma la categoría "Extras" del menú con todas las opciones con costo que ya existen
// en los grupos de opciones (extra queso, extra tocino…), para poder cobrarlas sueltas
// en cualquier cuenta aunque el producto no las ofrezca.
//
// Uso:
//   node scripts/pos-extras.js correo@ejemplo.com            (solo muestra lo que haría)
//   node scripts/pos-extras.js correo@ejemplo.com --cargar   (lo guarda)
// Si el correo pertenece a varios negocios, agrega el nombre: … correo@ejemplo.com "Tulanyork"
// No cambia ni borra nada de lo que ya hay: solo agrega la categoría y los productos que falten.
require('dotenv').config({ quiet: true });

const CATEGORY = 'Extras';
const key = (text) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const money = (value) => `$${Number(value).toFixed(2).replace(/\.00$/, '')}`;

async function main() {
  const args = process.argv.slice(2);
  const [email, wanted] = args.filter((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-extras.js correo@ejemplo.com');
  const load = args.includes('--cargar');
  // Grupos de opciones de donde salen los extras. Sin --grupos se toman los que se llaman como extras;
  // los de tamaño o presentación (litro, jarra, grande) no son extras y se quedan fuera.
  const chosen = (args.find((arg) => arg.startsWith('--grupos=')) || '').slice(9).split(',').map((name) => key(name)).filter(Boolean);
  const looksExtra = (name) => /extra|adicional|agrega|ingrediente|topping|complemento/.test(key(name));

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { business: { include: { locations: true } } } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const businesses = [...new Map(user.memberships.map((item) => [item.business.id, item.business])).values()];
    const matches = wanted ? businesses.filter((item) => key(item.name).includes(key(wanted))) : businesses;
    if (matches.length !== 1) {
      throw new Error(`Ese correo tiene ${businesses.length} negocios (${businesses.map((item) => item.name).join(', ')}). Agrega al final el nombre del que quieres, entre comillas.`);
    }
    const business = matches[0];

    // Una consulta a la vez: con una sola conexión basta y no se satura la base.
    const groups = await prisma.modifierGroup.findMany({ where: { businessId: business.id, active: true }, include: { options: { where: { active: true } } } });
    const products = await prisma.menuProduct.findMany({ where: { businessId: business.id } });
    const categories = await prisma.menuCategory.findMany({ where: { businessId: business.id }, include: { stations: { include: { station: true } } } });

    // Una entrada por nombre. Si la misma opción tiene precios distintos según el producto, se queda el más alto y se avisa.
    const extras = new Map();
    const paid = groups.filter((group) => group.options.some((option) => Number(option.priceDelta) > 0));
    const used = paid.filter((group) => (chosen.length ? chosen.includes(key(group.name)) : looksExtra(group.name)));
    const describe = (group) => `"${group.name}": ${group.options.filter((option) => Number(option.priceDelta) > 0).map((option) => `${option.name} ${money(option.priceDelta)}`).join(', ')}`;
    console.log('Grupos que se toman como extras:');
    for (const group of used) console.log(`  ${describe(group)}`);
    console.log('\nGrupos con costo que se dejan fuera (para incluir alguno: --grupos="Nombre 1,Nombre 2", con todos los que quieras):');
    for (const group of paid.filter((item) => !used.includes(item))) console.log(`  ${describe(group)}`);
    console.log('');
    for (const group of used) {
      for (const option of group.options) {
        const price = Number(option.priceDelta);
        if (!(price > 0)) continue;
        // "Aderezo extra" y "Fruta extra" son el mismo extra que "Aderezo" y "Fruta".
        const plain = option.name.trim().replace(/\s+extra$/i, '').replace(/^extra\s+/i, '');
        const name = `Extra ${plain}`;
        const entry = extras.get(key(name)) || { name, prices: new Set(), groups: new Set() };
        entry.prices.add(price);
        entry.groups.add(group.name);
        extras.set(key(name), entry);
      }
    }
    // "Queso" y "Queso 15 g" al mismo precio son lo mismo: se queda el que dice la porción.
    for (const [id, entry] of [...extras]) {
      const base = extras.get(id.replace(/ \d+ ?g$/, ''));
      if (base && base !== entry && Math.max(...base.prices) === Math.max(...entry.prices)) {
        for (const price of base.prices) entry.prices.add(price);
        extras.delete(key(base.name));
      }
    }
    if (!extras.size) throw new Error('Con esos grupos no hay extras que armar. Elige los grupos con --grupos="Nombre 1,Nombre 2".');

    const category = categories.find((item) => key(item.name) === key(CATEGORY));
    // La comanda de los extras sale donde sale la cocina.
    const stations = [...new Map(categories.flatMap((item) => item.stations.map((link) => [link.station.id, link.station]))).values()];
    const kitchen = stations.find((station) => /cocina/i.test(station.name)) || null;

    const taken = new Set(products.map((product) => key(product.name)));
    const list = [...extras.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const fresh = [];
    for (const entry of list) {
      const price = Math.max(...entry.prices);
      const note = entry.prices.size > 1 ? `  (tiene precios distintos: ${[...entry.prices].sort((a, b) => a - b).map(money).join(', ')}; se queda el más alto)` : '';
      if (taken.has(key(entry.name))) {
        console.log(`  ya existe   ${entry.name}`);
        continue;
      }
      console.log(`  nuevo       ${entry.name}  ${money(price)}${note}`);
      fresh.push({ name: entry.name, price });
    }

    const already = category ? products.filter((product) => product.categoryId === category.id) : [];
    console.log(`\nCategoría "${CATEGORY}": ${category ? `ya existe con ${already.length} productos (${already.map((product) => `${product.name} ${money(product.price)}`).join(', ') || 'vacía'}); se le agregan los que faltan` : 'se crea'}.`);
    console.log(kitchen ? `La comanda sale en la estación "${kitchen.name}".` : 'No hay una estación llamada Cocina: asigna la categoría a su estación en Configuración.');

    if (load && fresh.length) {
      // Sin transacción larga: los productos entran en una sola operación, que se guarda completa o no se guarda.
      const target = category || (await prisma.menuCategory.create({ data: { businessId: business.id, name: CATEGORY, sortOrder: Math.max(-1, ...categories.map((item) => item.sortOrder)) + 1 } }));
      if (!category && kitchen) await prisma.posStationCategory.create({ data: { stationId: kitchen.id, categoryId: target.id } });
      const start = products.filter((product) => product.categoryId === target.id).length;
      await prisma.menuProduct.createMany({
        data: fresh.map((item, index) => ({ businessId: business.id, categoryId: target.id, name: item.name, price: item.price.toFixed(2), sortOrder: start + index })),
        skipDuplicates: true,
      });
    }
    console.log(`\n${load ? 'Listo' : 'Revisión'} en "${business.name}": ${fresh.length} extras nuevos, ${list.length - fresh.length} que ya estaban.${load ? '' : ' Agrega --cargar para guardarlos.'}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
