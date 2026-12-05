// Carga datos de ejemplo del punto de venta en el negocio de un usuario,
// para poder ver la pantalla de sala con algo adentro.
//
// Uso, dentro de backend/:  node scripts/pos-demo-seed.js correo@ejemplo.com
// Solo agrega: si el negocio ya tiene menú o áreas, no hace nada.
require('dotenv').config();

const { prisma } = require('../src/lib/prisma');

const menu = [
  { category: 'Alitas', station: 'Cocina', modifiers: true, products: [['Alitas BBQ', 189], ['Alitas búfalo', 189], ['Boneless mango habanero', 175]] },
  { category: 'Hamburguesas', station: 'Cocina', products: [['Hamburguesa clásica', 165], ['Hamburguesa doble', 215]] },
  { category: 'Entradas', station: 'Cocina', products: [['Papas gajo', 85], ['Nachos con arrachera', 165], ['Sopa de tortilla', 95]] },
  { category: 'Bebidas', station: 'Barra', products: [['Cerveza clara', 55], ['Cerveza oscura', 55], ['Refresco', 40], ['Limonada', 45]] },
];

// Posiciones en la cuadrícula del mapa (1000 x 600).
const areas = [
  {
    name: 'Salón',
    tables: [
      ['Mesa 1', 4, 'CUADRADA', 140, 130], ['Mesa 2', 4, 'CUADRADA', 340, 130], ['Mesa 3', 4, 'CUADRADA', 540, 130],
      ['Mesa 4', 6, 'RECTANGULAR', 800, 130], ['Mesa 5', 2, 'REDONDA', 140, 330], ['Mesa 6', 2, 'REDONDA', 340, 330],
      ['Mesa 7', 6, 'RECTANGULAR', 600, 330], ['Mesa 8', 4, 'CUADRADA', 860, 330], ['Mesa 9', 8, 'RECTANGULAR', 240, 500],
      ['Mesa 10', 4, 'CUADRADA', 600, 500],
    ],
  },
  { name: 'Terraza', tables: [['Terraza 1', 4, 'REDONDA', 200, 200], ['Terraza 2', 4, 'REDONDA', 500, 200], ['Terraza 3', 4, 'REDONDA', 800, 200]] },
];

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-demo-seed.js correo@ejemplo.com');

  const user = await prisma.user.findUnique({
    where: { email },
    include: { memberships: { include: { business: { include: { locations: true } } } } },
  });
  if (!user) throw new Error(`No existe un usuario con el correo ${email}. Regístrate primero en la app.`);
  const membership = user.memberships[0];
  if (!membership) throw new Error('Ese usuario no pertenece a ningún negocio.');
  const business = membership.business;
  const location = business.locations.find((item) => item.id === membership.locationId) || business.locations[0];
  if (!location) throw new Error(`El negocio "${business.name}" no tiene sucursales.`);

  const [existingCategories, existingAreas] = await Promise.all([
    prisma.menuCategory.count({ where: { businessId: business.id } }),
    prisma.posArea.count({ where: { locationId: location.id } }),
  ]);
  if (existingCategories || existingAreas) {
    console.log(`"${business.name}" ya tiene menú o áreas cargadas. No se agregó nada.`);
    return;
  }

  const group = await prisma.modifierGroup.create({
    data: {
      businessId: business.id,
      name: 'Aderezo',
      minSelect: 0,
      maxSelect: 2,
      options: { create: [{ name: 'Ranch', sortOrder: 0 }, { name: 'Blue cheese', sortOrder: 1 }, { name: 'Extra aderezo', priceDelta: 15, sortOrder: 2 }] },
    },
  });

  const stationIds = {};
  for (const [index, name] of ['Cocina', 'Barra'].entries()) {
    const station = await prisma.posStation.create({ data: { locationId: location.id, name, sortOrder: index } });
    stationIds[name] = station.id;
  }

  let products = 0;
  for (const [index, entry] of menu.entries()) {
    const category = await prisma.menuCategory.create({ data: { businessId: business.id, name: entry.category, sortOrder: index } });
    await prisma.posStationCategory.create({ data: { stationId: stationIds[entry.station], categoryId: category.id } });
    for (const [position, [name, price]] of entry.products.entries()) {
      await prisma.menuProduct.create({
        data: {
          businessId: business.id,
          categoryId: category.id,
          name,
          price,
          sortOrder: position,
          ...(entry.modifiers ? { modifierGroups: { create: [{ groupId: group.id }] } } : {}),
        },
      });
      products += 1;
    }
  }

  let tables = 0;
  for (const [index, entry] of areas.entries()) {
    const area = await prisma.posArea.create({ data: { locationId: location.id, name: entry.name, sortOrder: index } });
    for (const [position, [name, seats, shape, posX, posY]] of entry.tables.entries()) {
      await prisma.posTable.create({ data: { areaId: area.id, name, seats, shape, posX, posY, sortOrder: position } });
      tables += 1;
    }
  }

  console.log(`Listo en "${business.name}" / ${location.name}: ${products} productos, ${tables} mesas, 2 estaciones.`);
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
