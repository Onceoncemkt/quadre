// Carga el menú de Donde Siempre en el punto de venta.
// Fuente: menu.dondesiempre.com.mx, leído el 4 de diciembre de 2026.
// Es una primera carga: revisa precios y nombres contra el menú real.
//
// Uso, dentro de backend/:
//   node scripts/pos-menu-donde-siempre.js --revisar                 solo cuenta, no toca la base
//   node scripts/pos-menu-donde-siempre.js correo@ejemplo.com        carga si el negocio no tiene menú
//   node scripts/pos-menu-donde-siempre.js correo@ejemplo.com --reemplazar   borra el menú actual y carga este
require('dotenv').config();

// ---------- Modificadores ----------
const groups = {
  'Extras burger': {
    min: 0,
    max: 8,
    options: [
      ['Cambiar a papas gajo', 15], ['Queso extra', 15], ['Carne de res extra', 35], ['Arrachera extra', 50],
      ['Piña', 15], ['Mermelada de tocino', 15], ['Aderezo extra', 12], ['Papas a la francesa extra', 25],
    ],
  },
  'Con botana': { min: 0, max: 1, options: [['Takis', 8], ['Doritos', 8], ['Cheetos', 8]] },
  'Elige botana': { min: 1, max: 1, options: [['Takis Fuego', 0], ['Doritos Nacho', 0], ["Cheetos Flamin'", 0]] },
  'Agregar': { min: 0, max: 3, options: [['Arrachera', 50], ['Camarón', 55], ['Pollo', 35], ['Chorizo', 20], ['Queso', 15]] },
  'Leche': { min: 0, max: 1, options: [['Cambio de leche', 8]] },
  'Sabor de soda': {
    min: 1,
    max: 1,
    options: [['Mango', 0], ['Mora azul', 0], ['Kiwi', 0], ['Durazno', 0], ['Manzana verde', 0], ['Frutas de la pasión', 0]],
  },
  'Perlas': { min: 0, max: 1, options: [['Perlas explosivas', 15]] },
  'Licor en capuccino': { min: 0, max: 1, options: [['Baileys', 15], ['Licor 43', 15], ['Rompope', 15], ['Turín', 15]] },
  'Preparada 355 ml': { min: 0, max: 1, options: [['Chelada', 7], ['Michelada', 7], ['Michelada con Clamato', 10]] },
  'Preparada litro': { min: 0, max: 1, options: [['Chelada', 14], ['Michelada', 14], ['Michelada con Clamato', 20]] },
  'Preparada jarra': { min: 0, max: 1, options: [['Chelada', 25], ['Michelada', 25], ['Michelada con Clamato', 30]] },
};

// ---------- Ayudas para armar la lista ----------
const one = (items, groupNames = []) => items.map(([name, price, extra = []]) => ({ name, price, groups: [...groupNames, ...extra] }));
// Productos con dos tamaños: [nombre, precio1, precio2]; precio2 puede faltar.
const sized = (prefix, labels, items, groupNames = []) =>
  items.flatMap(([name, first, second]) => [
    { name: second === undefined ? `${prefix}${name}` : `${prefix}${name} ${labels[0]}`, price: first, groups: groupNames },
    ...(second === undefined ? [] : [{ name: `${prefix}${name} ${labels[1]}`, price: second, groups: groupNames }]),
  ]);
const beers = (items) =>
  items.flatMap(([name, small, liter, jar, smallLabel = '355 ml']) => [
    { name: `${name} ${smallLabel}`, price: small, groups: ['Preparada 355 ml'] },
    { name: `${name} litro`, price: liter, groups: ['Preparada litro'] },
    { name: `${name} jarra`, price: jar, groups: ['Preparada jarra'] },
  ]);

// ---------- Menú ----------
const menu = [
  {
    category: 'Burgers',
    station: 'Cocina',
    products: one(
      [
        ['Burger La de Siempre', 175], ['Baconburger', 145], ['Smash Burger sencilla', 149], ['Smash Burger doble', 179],
        ['Pizzaburger', 140], ['Burger Hawaiana', 149], ['Cangreburger', 189], ['Crazyburger', 189, ['Con botana']],
        ['Guacaburger', 145], ['Burger Clásica de pollo', 125], ['Burger Clásica de res', 139],
      ],
      ['Extras burger'],
    ),
  },
  {
    category: 'Para compartir',
    station: 'Cocina',
    products: one([
      ['Alitas 8 pz', 135], ['Boneless 250 g', 145], ['Nuggets con papas', 78], ['Tapas 6 pz', 115],
      ['Pan de ajo', 105, ['Agregar']], ['Papas gajo 300 g', 85], ['Papas francesas 250 g', 80], ['Papas callejeras', 109],
      ['Nachos con carne', 135, ['Agregar']], ['Tequesitos 6 pz', 105],
      ['Plato de Siempre individual', 165, ['Con botana']], ['Plato de Siempre grande', 279, ['Con botana']],
    ]),
  },
  {
    category: 'Tacos y quesadillas',
    station: 'Cocina',
    products: one([
      ['Tacos al pastor 3 pz', 89, ['Agregar']], ['Tacos de arrachera 6 pz', 125],
      ['Quesadillas 2 pz', 75, ['Agregar']], ['Tacos de pechuga de pollo 3 pz', 75],
    ]),
  },
  {
    category: '¿Mucha hambre?',
    station: 'Cocina',
    products: one([
      ['Enchiladas', 99, ['Agregar']], ['Chilaquiles de pollo', 109, ['Agregar']], ['Guajolote', 60, ['Agregar']],
      ['Arrachera 300 g', 259], ['Fusilli Bowl', 145, ['Agregar']], ['Pasta', 109, ['Agregar']],
      ['Ensalada frutal Veggie', 85], ['Ensalada Lorenza', 109],
    ]),
  },
  {
    category: 'Pizzas',
    station: 'Cocina',
    products: [
      ...sized('Pizza ', ['chica', 'grande'], [
        ['La de Siempre', 189, 389], ['Al pastor', 159, 335], ['Chilaquiles', 175, 388], ['Margarita Veggie', 149, 299],
        ['Del mar chica', 289], ['Pepperoni', 149, 299], ['Hawaiana', 175, 388], ['Meatzza', 195, 415], ['Manzana serrana', 189, 389],
      ]),
      ...sized('Pizza ', ['chica', 'grande'], [['de botana', 175, 388]], ['Elige botana']),
    ],
  },
  {
    category: 'Baguettes',
    station: 'Cocina',
    products: one([
      ['El Pepito de Siempre', 125], ['Baguette El Pastor', 95], ['Original Crunch', 120],
      ['El de toda la vida', 95], ['Baguette Español', 120], ['Baguette Carnívoro', 145],
    ]),
  },
  {
    category: 'Waffles',
    station: 'Cocina',
    products: sized('Waffle ', ['entero', 'medio'], [
      ['El de Siempre', 115, 75], ['Cajetoso', 109, 71], ['Kardashian', 109, 71], ['Churro', 109, 71], ['Oreo', 109, 71],
      ['Crazy', 125], ['Gansito', 139, 85], ['Chocolatoso', 139, 85], ['Fresón', 109, 71], ['Kinder Delice', 149, 99],
    ]),
  },
  {
    category: 'Postres',
    station: 'Cocina',
    products: one([
      ['Fresas con crema', 89], ['Duraznos con Lechera', 60], ['Duraznos con Lechera y rompope', 70],
      ['Banana split', 89], ['Waffle Split-acular', 125], ['Helado', 69],
    ]),
  },
  {
    category: 'Malteadas',
    station: 'Barra',
    products: one(
      [
        ['Malteada Kinder', 95], ['Malteada Nutella', 98], ['Malteada Gansito', 95], ['Malteada Mazapán', 95],
        ['Malteada Tocino', 95], ['Malteada Ferrero', 98], ['Malteada Magnum', 108], ['Malteada Kinder Delice', 108],
        ['Malteada Baileys', 108], ['Malteada Rompope', 108], ['Malteada de chocolate', 80], ['Malteada de vainilla', 80],
        ['Malteada de fresa', 80],
      ],
      ['Leche'],
    ),
  },
  {
    category: 'Frappés',
    station: 'Barra',
    products: one(
      [
        ['Frappé Oreo', 85], ['Frappé Cajeta', 83], ['Frappé Chai', 83], ['Frappé Taro', 83], ['Frappé Matcha', 83],
        ['Frappé Chocolate blanco', 83], ['Frapuccino', 83], ['Frappé Fresandía', 83], ['Frappé Mango chamoy', 83],
        ['Frappé Pelón Pelonete', 90],
      ],
      ['Leche'],
    ),
  },
  {
    category: 'Smoothies y sodas',
    station: 'Barra',
    products: one([
      ['Smoothie de mango', 68], ['Smoothie de durazno', 68], ['Smoothie de fresa', 68], ['Smoothie de frutos rojos', 72],
      ['Soda italiana', 60, ['Sabor de soda', 'Perlas']],
    ]),
  },
  {
    category: 'Café y calientes',
    station: 'Barra',
    products: one(
      [
        ['Espresso', 38], ['Americano', 45], ['Café de olla', 40], ['Capuccino natural', 48],
        ['Capuccino sabor', 55, ['Licor en capuccino']], ['Flat white', 48], ['Latte', 65], ['Bombón latte', 68],
        ['Té clásico', 35], ['Té especial', 38], ['Chocolate Abuelita', 60], ['Chocolate blanco caliente', 75],
        ['Tisana', 60], ['Chai caliente', 75], ['Taro caliente', 75], ['Matcha caliente', 75],
      ],
      ['Leche'],
    ),
  },
  {
    category: 'Bebidas frías',
    station: 'Barra',
    products: one(
      [
        ['Nutella latte', 88], ['Mazapán latte', 88], ['Affogato tradicional', 88], ['Affogato Baileys', 100],
        ['Oreo latte', 88], ['Chai sucio', 88], ['Caramel latte', 88], ['Mazapán helado', 78], ['Chai helado', 78],
        ['Taro helado', 78], ['Oreo helado', 78], ['Matcha helado', 78], ['Coconut matcha', 90],
        ['Strawberry matcha', 88], ['Mango matcha', 88],
      ],
      ['Leche'],
    ),
  },
  {
    category: 'Sin alcohol',
    station: 'Barra',
    products: one([
      ['Limonada', 60], ['Naranjada', 60], ['Limonada de fresa', 68], ['Limonada de mango', 68],
      ['Limonada de frutos rojos', 75], ['Refresco', 38], ['Agua embotellada', 25], ['Topo Chico', 45],
      ['Sangría preparada', 55], ['Agua rusa', 48], ['Clamato preparado', 65], ['Piñada', 75], ['Helado flotante', 60],
      ['Mojito virgen', 65], ['Mojito virgen de frutos rojos', 80],
    ]),
  },
  {
    category: 'Cervezas',
    station: 'Barra',
    products: [
      ...beers([
        ['XX Lager', 48, 120, 230], ['XX Ámbar', 48, 120, 230], ['Indio', 45, 115, 220], ['Bohemia', 52, 128, 246],
        ['Amstel Ultra', 55, 135, 260], ['Miller', 55, 135, 260],
        ['Heineken', 55, 135, 260, '250 ml'], ['Heineken 0.0', 55, 135, 260, '250 ml'],
      ]),
      ...one([['Tritón 5 L natural', 445], ['Tritón 5 L preparado', 520]]),
    ],
  },
  {
    category: 'Coctelería',
    station: 'Barra',
    products: one([
      ['Aperol Spritz', 135], ['Piña colada', 95], ['Gin tonic', 105], ['Gin frutos rojos', 120], ['Mojito', 85],
      ['Mojito de frutos rojos', 100], ['Dragon Vodka', 95], ['Tequila Sunrise', 90], ['Carajillo clásico', 110],
      ['Carajillo mazapán', 115], ['Carajillo taro', 110], ['Paloma', 75], ['Margarita clásica', 95],
      ['Frozen margarita', 100], ['Cosmopolitan', 95], ['Tom Collins', 90], ['Daiquirí clásico', 75],
      ['Daiquirí de fresa', 85], ['Daiquirí de mango', 85], ['Bloody Mary', 95], ['Jarra Clericot 2 L', 310],
      ['Tinto de verano', 85], ['Mezcalita', 120],
    ]),
  },
  {
    category: 'Destilados y vino',
    station: 'Barra',
    products: [
      ...sized('', ['copeo', 'litro'], [
        ['Bacardí Blanco', 80, 170], ['Capitán Morgan', 75, 160], ['Bacardí Mango', 95, 225],
        ['Smirnoff Tamarindo', 75, 165], ['Smirnoff', 70, 165], ['Don Julio Reposado', 180, 420],
        ['Tequila Tradicional', 130, 265], ['José Cuervo Especial', 75, 170], ['Torres V', 110, 230], ['Torres X', 120, 250],
        ['Red Label', 115, 240], ['Black & White', 80, 170],
      ]),
      ...one([['Mezcal Lorenzo Rivera copeo', 125], ['Mezcal 400 Conejos copeo', 205], ['Mezcal Amarás copeo', 205]]),
      ...sized('', ['copa', 'botella'], [['Riunite Lambrusco', 120, 460], ['Don Simón', 70, 210], ['Cuatro Soles', 105, 390]]),
    ],
  },
];

// ---------- Revisión de la lista ----------
const allProducts = menu.flatMap((entry) => entry.products);
const names = new Set();
for (const product of allProducts) {
  if (names.has(product.name)) throw new Error(`Nombre repetido en el menú: ${product.name}`);
  names.add(product.name);
  for (const groupName of product.groups) {
    if (!groups[groupName]) throw new Error(`"${product.name}" usa un grupo que no existe: ${groupName}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--revisar')) {
    console.log(`${menu.length} categorías, ${allProducts.length} productos, ${Object.keys(groups).length} grupos de modificadores.`);
    menu.forEach((entry) => console.log(`  ${entry.category} (${entry.station}): ${entry.products.length}`));
    return;
  }

  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-menu-donde-siempre.js correo@ejemplo.com');
  const replace = args.includes('--reemplazar');

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { memberships: { include: { business: { include: { locations: true } } } } },
    });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const membership = user.memberships[0];
    if (!membership) throw new Error('Ese usuario no pertenece a ningún negocio.');
    const business = membership.business;
    const location = business.locations.find((item) => item.id === membership.locationId) || business.locations[0];
    if (!location) throw new Error(`El negocio "${business.name}" no tiene sucursales.`);

    const existing = await prisma.menuCategory.count({ where: { businessId: business.id } });
    if (existing && !replace) {
      throw new Error(`"${business.name}" ya tiene menú. Para borrarlo y cargar este, agrega --reemplazar al comando.`);
    }
    if (existing) {
      // Las órdenes ya hechas conservan el nombre y precio de cada producto.
      await prisma.menuProduct.deleteMany({ where: { businessId: business.id } });
      await prisma.modifierGroup.deleteMany({ where: { businessId: business.id } });
      await prisma.menuCategory.deleteMany({ where: { businessId: business.id } });
    }

    const groupIds = {};
    for (const [name, group] of Object.entries(groups)) {
      const created = await prisma.modifierGroup.create({
        data: {
          businessId: business.id,
          name,
          minSelect: group.min,
          maxSelect: group.max,
          options: { create: group.options.map(([optionName, priceDelta], sortOrder) => ({ name: optionName, priceDelta, sortOrder })) },
        },
      });
      groupIds[name] = created.id;
    }

    const stationIds = {};
    for (const [index, name] of [...new Set(menu.map((entry) => entry.station))].entries()) {
      const station =
        (await prisma.posStation.findFirst({ where: { locationId: location.id, name } })) ||
        (await prisma.posStation.create({ data: { locationId: location.id, name, sortOrder: index } }));
      stationIds[name] = station.id;
    }

    for (const [index, entry] of menu.entries()) {
      const category = await prisma.menuCategory.create({ data: { businessId: business.id, name: entry.category, sortOrder: index } });
      await prisma.posStationCategory.create({ data: { stationId: stationIds[entry.station], categoryId: category.id } });
      for (const [sortOrder, product] of entry.products.entries()) {
        await prisma.menuProduct.create({
          data: {
            businessId: business.id,
            categoryId: category.id,
            name: product.name,
            price: product.price,
            sortOrder,
            modifierGroups: { create: product.groups.map((groupName, position) => ({ groupId: groupIds[groupName], sortOrder: position })) },
          },
        });
      }
    }

    console.log(`Listo en "${business.name}": ${menu.length} categorías y ${allProducts.length} productos.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
