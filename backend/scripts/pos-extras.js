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
    for (const group of groups) {
      for (const option of group.options) {
        const price = Number(option.priceDelta);
        if (!(price > 0)) continue;
        const name = /^extra\b/i.test(option.name.trim()) ? option.name.trim() : `Extra ${option.name.trim()}`;
        const entry = extras.get(key(name)) || { name, prices: new Set(), groups: new Set() };
        entry.prices.add(price);
        entry.groups.add(group.name);
        extras.set(key(name), entry);
      }
    }
    if (!extras.size) throw new Error(`"${business.name}" no tiene opciones con costo en sus grupos de opciones. No hay extras que armar.`);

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

    console.log(`\nCategoría "${CATEGORY}": ${category ? 'ya existe, se le agregan los que faltan' : 'se crea'}.`);
    console.log(kitchen ? `La comanda sale en la estación "${kitchen.name}".` : 'No hay una estación llamada Cocina: asigna la categoría a su estación en Configuración.');

    if (load && fresh.length) {
      await prisma.$transaction(async (tx) => {
        const target = category || (await tx.menuCategory.create({ data: { businessId: business.id, name: CATEGORY, sortOrder: Math.max(-1, ...categories.map((item) => item.sortOrder)) + 1 } }));
        if (!category && kitchen) await tx.posStationCategory.create({ data: { stationId: kitchen.id, categoryId: target.id } });
        const start = products.filter((product) => product.categoryId === target.id).length;
        await tx.menuProduct.createMany({ data: fresh.map((item, index) => ({ businessId: business.id, categoryId: target.id, name: item.name, price: item.price.toFixed(2), sortOrder: start + index })) });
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
