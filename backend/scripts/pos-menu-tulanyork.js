// Carga el menú de Tulanyork en el punto de venta.
// Fuente: la carta en PDF que envió María el 14 de diciembre de 2026.
// Cada platillo o bebida es un producto; tamaños, salsas, proteínas y extras
// son modificadores, como aparecen en la carta.
//
// Solo carga en un negocio que se llame Tulanyork: con cualquier otro se detiene.
//
// Uso, dentro de backend/:
//   node scripts/pos-menu-tulanyork.js --revisar                 solo lista, no toca la base
//   node scripts/pos-menu-tulanyork.js --revisar --detalle       lista cada producto con sus opciones
//   node scripts/pos-menu-tulanyork.js correo@ejemplo.com        carga si el negocio no tiene menú
//   node scripts/pos-menu-tulanyork.js correo@ejemplo.com --reemplazar   borra el menú actual y carga este
require('dotenv').config();

// ---------- Modificadores ----------
// El texto entre paréntesis al final del nombre solo distingue grupos con
// precios distintos; la pantalla no lo muestra.
const groups = {};
function group(name, min, max, options) {
  if (groups[name]) throw new Error(`Grupo repetido: ${name}`);
  groups[name] = { min, max, options };
  return name;
}
// Elección obligatoria de una opción; el precio base es el de la primera.
function choice(label, options) {
  const signature = options.filter(([, delta]) => delta).map(([, delta]) => `+${delta}`).join(' ');
  const name = signature ? `${label} (${signature})` : label;
  if (!groups[name]) groups[name] = { min: 1, max: 1, options };
  return name;
}

const salsas = [['Ultra Hot', 0], ['Mango habanero', 0], ["Flamin' Hot", 0], ['BBQ', 0], ['Pimienta limón', 0], ['Parmesano', 0]];
const SALSA = group('Salsa', 1, 1, salsas);
const SALSAS = group('Salsas', 1, 2, salsas);
const EXTRAS_BURGER = group('Agrega', 0, 4, [['Queso', 15], ['Aros de cebolla', 20], ['Guacamole', 25], ['Carne smash', 30]]);
const ARRACHERA_35 = group('Agrega arrachera', 0, 1, [['Arrachera', 35]]);
const CHISTORRA_35 = group('Agrega chistorra', 0, 1, [['Chistorra', 35]]);
const QUESO_15 = group('Agrega queso', 0, 1, [['Queso', 15]]);
const CONSOME = group('Agrega consomé', 0, 1, [['Consomé de pollo', 45]]);
const BEBIDA_KIDS = choice('Bebida kids, 120 ml', [['Limonada', 0], ['Naranjada', 0], ['Jugo', 0]]);
const kids = [BEBIDA_KIDS, CONSOME];
const SALSA_VERDE_ROJA = choice('Salsa del platillo', [['Verde', 0], ['Roja', 0]]);
const PROTEINA_TACO = choice('Proteína', [['Pollo', 0], ['Arrachera', 0], ['Milanesa de pollo', 0], ['Chistorra', 0], ['Pescado rebozado', 0]]);

// Cerveza: la presentación cambia el precio; el preparado y el escarchado se suman aparte.
const PREPARADO = group('Prepárala', 0, 1, [['Cubana', 10], ['Chelada', 10], ['Chamochela', 10], ['Michelada con Clamato', 15]]);
const ESCARCHADO = group('Escarchado especial', 0, 1, [['Mango chamoy', 10], ['Tamarindo chamoy', 10], ['Fresa chamoy', 10]]);
const cerveza = (chica, litro) => [choice('Presentación de cerveza', [['355 ml', 0], ['Litro', litro - chica]]), PREPARADO, ESCARCHADO];
const coctel = (chico, litro) => [choice('Tamaño del coctel', [['355 ml', 0], ['Litro', litro - chico]])];
const copaBotella = (copa, botella) => [choice('Presentación de vino', [['Copa', 0], ['Botella', botella - copa]])];
const destilado = (copa, litro, botella) => [choice('Presentación', [['Copa', 0], ['Litro', litro - copa], ['Botella', botella - copa]])];
const mezcal = (copa, botella) => [choice('Presentación de mezcal', [['Copa', 0], ['Botella', botella - copa]])];

const burgers = [
  ['Smash Tulanyork', 155], ['Crispy', 135], ['Guacamole', 135], ['Hawaiana', 125], ['Arrachera', 145], ['Boneless Burger', 155],
];
const cocteles = [
  ['Mojito', 88, 155], ['Mojito Frutos Rojos', 98, 168], ['Mangojito', 95, 165], ['Piña Colada', 98, 155], ['Cantarito', 105, 195], ['Daiquirí', 85],
  ['Mezcalita', 120, 200], ['Perla Negra', 135], ['Cosmopolitan', 95], ['Martini', 98], ['Bloody Mary', 105], ['Tequila Sunrise', 90], ['Aperol Spritz', 105],
];

// ---------- Menú ----------
// Cada producto: [nombre, precio base, grupos de modificadores, días en que se vende (0 domingo … 6 sábado)]
const menu = [
  {
    // Promociones de la carta. Las de un día solo aparecen ese día; el horario lo cuida el mesero.
    category: 'Promos',
    station: 'Cocina',
    products: [
      ['Lunes: hamburguesa a $99', 99, [choice('Hamburguesa de la promo', burgers.map(([name]) => [name, 0])), EXTRAS_BURGER], [1]],
      ['Martes: segunda orden de alitas a $39', 39, [SALSAS], [2]],
      ['Miércoles: tacos 3x2', 80, [
        choice('Proteína del primer taco', PROTEINA_TACO_OPTIONS()),
        choice('Proteína del segundo taco', PROTEINA_TACO_OPTIONS()),
        choice('Proteína del tercer taco', PROTEINA_TACO_OPTIONS()),
      ], [3]],
      ['Jueves: coctel a $69', 69, [choice('Coctel de la promo', cocteles.map(([name]) => [name, 0]))], [4]],
      ['Tulan 3', 149, [choice('Sopa o ensalada', [['Sopa azteca', 0], ['Caldo de pollo', 0], ['Ensalada', 0]])]],
    ],
  },
  {
    category: 'Entradas',
    station: 'Cocina',
    products: [
      ['Enchiladas de charola', 70, []],
      ['Eggrolls', 95, []],
      ['Tequesitos', 90, []],
      ['Guacamole', 70, []],
      ['Taco', 40, [PROTEINA_TACO, QUESO_15]],
      ['Queso fundido', 99, [choice('Queso fundido', [['Sencillo', 0], ['Con chistorra', 26], ['Con arrachera', 41]])]],
      ['Aros de cebolla', 75, []],
    ],
  },
  {
    category: 'Sopas',
    station: 'Cocina',
    products: [
      ['Sopa azteca', 65, []],
      ['Caldo de pollo', 65, []],
    ],
  },
  {
    category: 'Fuertes',
    station: 'Cocina',
    products: [
      ['Pasta Alfredo', 125, []],
      ['Pasta Bolognesa', 115, []],
      ['Arrachera', 230, []],
      ['Enchiladas verdes o rojas', 95, [SALSA_VERDE_ROJA, choice('Relleno', [['Pollo', 0], ['Queso', 0]]), ARRACHERA_35]],
      ['Enchiladas suizas', 95, []],
      ['Pechuga de pollo', 110, [choice('Preparación de la pechuga', [['Empanizada', 0], ['Asada', 0]])]],
      ['Chilaquiles', 95, [SALSA_VERDE_ROJA, ARRACHERA_35]],
      ['Fajitas', 140, [choice('Fajitas de', [['Pollo', 0], ['Mixto', 55], ['Arrachera', 115]]), CHISTORRA_35]],
    ],
  },
  {
    category: 'Costillas BBQ',
    station: 'Cocina',
    products: [
      ['Costillar completo', 449, []],
      ['Medio costillar', 249, []],
    ],
  },
  {
    category: 'Alitas y boneless',
    station: 'Cocina',
    products: [
      ['Alitas', 128, [choice('Orden de alitas', [['8 piezas', 0], ['16 piezas', 108]]), SALSAS]],
      ['Boneless', 135, [choice('Orden de boneless', [['8 piezas', 0], ['16 piezas', 110]]), SALSAS]],
    ],
  },
  {
    category: 'Para compartir',
    station: 'Cocina',
    products: [
      ['La Cuádruple', 299, [group('Elige 4 combinaciones', 4, 4, [
        ['Boneless, 5 piezas', 0], ['Alitas, 5 piezas', 0], ['Fried Mozzarella, 2 piezas', 0], ['Mini burger, 2 piezas', 0],
        ['Papas a la francesa, 150 g', 0], ['Papas gajo, 150 g', 0], ['Tequesitos, 3 piezas', 0],
      ]), group('Salsa de la Cuádruple', 0, 2, salsas)]],
      ['Fried Mozzarella', 85, [choice('Orden de mozzarella', [['5 piezas', 0], ['7 piezas', 34]]), choice('Como los quieres', [['Con salsa marinara', 0], ['Bañados en BBQ con ranch', 0]])]],
      ['Nachos', 85, [choice('Proteína de los nachos', [['Carne molida', 0], ['Pollo', 0], ['Arrachera', 25]])]],
      ['Mini guajolote', 35, [choice('Mini guajolote de', [['Pollo', 0], ['Queso', 0]]), group('Extras del guajolote', 0, 3, [['Ingrediente extra', 15], ['Arrachera', 35]])]],
      ['Quesadilla', 55, [choice('Proteína de la quesadilla', [['Pollo', 0], ['Arrachera', 30], ['Mix', 30]])]],
      ['Papas gajo', 80, []],
      ['Papas a la francesa', 75, []],
      ['Esquites', 65, []],
    ],
  },
  {
    category: 'Hamburguesas',
    station: 'Cocina',
    products: burgers.map(([name, price]) => [`Hamburguesa ${name}`.replace('Hamburguesa Boneless Burger', 'Boneless Burger'), price, name === 'Boneless Burger' ? [SALSA, EXTRAS_BURGER] : [EXTRAS_BURGER]]),
  },
  {
    category: 'Dogos',
    station: 'Cocina',
    products: [
      ['Dogo Tulanyork', 120, []],
      ['Dogo Guacamole', 115, []],
      ['Dogo Mexicano', 115, []],
    ],
  },
  {
    category: 'Ensaladas',
    station: 'Cocina',
    products: [
      ['Ensalada Campesina', 120, []],
      ['Ensalada del César', 120, []],
      ['Ensalada Frutal', 99, []],
    ],
  },
  {
    category: 'Postres',
    station: 'Cocina',
    products: [
      ['Pastel 3 leches', 140, []],
      ['Cheesecake Lotus', 110, []],
      ['Postre secreto', 100, []],
    ],
  },
  {
    category: 'Kids club',
    station: 'Cocina',
    products: [
      ['Kids: Crispy fingers', 79, kids],
      ['Kids: Pechuga a la plancha', 79, kids],
      ['Kids: Mini burger con papas', 79, kids],
      ['Kids: Pasta blanca con pollo', 79, kids],
    ],
  },
  {
    category: 'Cerveza',
    station: 'Barra',
    products: [
      ['Cerveza de barril', 34, cerveza(34, 90)],
      ['XX Lager', 45, cerveza(45, 105)],
      ['XX Ámbar', 45, cerveza(45, 105)],
      ['Indio', 45, cerveza(45, 105)],
      ['Bohemia Clara', 50, cerveza(50, 115)],
      ['Bohemia Obscura', 50, cerveza(50, 115)],
      ['Tecate', 45, cerveza(45, 105)],
      ['Ultra', 60, cerveza(60, 135)],
      ['Noche Buena', 50, cerveza(50, 115)],
      ['Heineken', 60, cerveza(60, 135)],
      ['Heineken 0.0', 60, cerveza(60, 135)],
    ],
  },
  {
    category: 'Sin alcohol',
    station: 'Barra',
    products: [
      ['Refresco familia Coca-Cola', 38, []],
      ['Agua mineral Peñafiel', 38, []],
      ['Limonada', 40, []],
      ['Limonada de frutos rojos', 45, []],
      ['Naranjada', 40, []],
      ['Agua embotellada', 25, []],
      ['Agua del día', 35, []],
      ['Americano', 45, []],
      ['Espresso', 50, []],
      ['Latte', 55, []],
      ['Latte helado', 55, []],
    ],
  },
  {
    category: 'Mocktails',
    station: 'Barra',
    products: [
      ['Mojito Tropical', 110, []],
      ['Berry Sunset', 120, []],
      ['Mangoyork', 125, []],
      ['Romero Sunset', 125, []],
      ['Mojito Frutos Rojos sin alcohol', 120, []],
    ],
  },
  {
    category: 'Cocktails',
    station: 'Barra',
    products: cocteles.map(([name, chico, litro]) => [name, chico, litro ? coctel(chico, litro) : []]),
  },
  {
    category: 'Carajillos y digestivos',
    station: 'Barra',
    products: [
      ['Carajillo Clásico', 105, []],
      ['Carajillo Baileys', 125, []],
      ['Carajillo Mazapán', 110, []],
      ['Licor 43', 88, []],
      ['Frangelico', 88, []],
      ['Baileys', 88, []],
      ['Chinchón', 88, []],
      ['Jagger', 88, []],
      ['Kahlúa', 88, []],
    ],
  },
  {
    category: 'Vinos',
    station: 'Barra',
    products: [
      ['Cuatro Soles Afrutado', 70, copaBotella(70, 280)],
      ['Riunite Lambrusco', 80, copaBotella(80, 325)],
      ['Copa de clericot', 95, []],
      ['Jarra de clericot, 2 litros', 250, []],
      ['Diamante blanco', 85, copaBotella(85, 355)],
    ],
  },
  {
    category: 'Ron',
    station: 'Barra',
    products: [
      ['Bacardí Blanco', 70, destilado(70, 180, 740)],
      ['Bacardí Mango', 80, destilado(80, 185, 710)],
      ['Captain Morgan', 70, destilado(70, 180, 690)],
    ],
  },
  {
    category: 'Vodka',
    station: 'Barra',
    products: [
      ['Smirnoff', 70, destilado(70, 180, 740)],
      ['Smirnoff Tamarindo', 70, destilado(70, 180, 740)],
      ['Absolut Azul', 85, destilado(85, 195, 730)],
      ['Stolichnaya', 90, destilado(90, 215, 950)],
    ],
  },
  {
    category: 'Gin',
    station: 'Barra',
    products: [
      ['Tanqueray', 115, destilado(115, 220, 1215)],
      ['Bombay', 115, destilado(115, 270, 1215)],
      ['Hendricks', 150, destilado(150, 360, 1580)],
    ],
  },
  {
    category: 'Whisky y brandy',
    station: 'Barra',
    products: [
      ['Black & White', 70, destilado(70, 180, 740)],
      ['JW Etiqueta Roja', 90, destilado(90, 215, 950)],
      ['Jack Daniels', 90, destilado(90, 215, 950)],
      ["Buchanan's 12", 150, destilado(150, 360, 1580)],
      ['JW Etiqueta Negra', 150, destilado(150, 380, 1580)],
      ['Torres V', 70, destilado(70, 180, 740)],
      ['Torres X', 90, destilado(90, 215, 950)],
    ],
  },
  {
    category: 'Tequila',
    station: 'Barra',
    products: [
      ['Tradicional Reposado', 90, destilado(90, 215, 1050)],
      ['Gran Malo', 90, destilado(90, 215, 1050)],
      ['Don Julio Reposado', 150, destilado(150, 360, 1800)],
      ['Maestro Dobel', 180, destilado(180, 420, 1980)],
      ['Don Julio 70', 180, destilado(180, 420, 1980)],
    ],
  },
  {
    category: 'Mezcal',
    station: 'Barra',
    products: [
      ['Humilde', 95, mezcal(95, 999)],
      ['400 Conejos', 100, mezcal(100, 1050)],
      ['Ojo de Tigre Joven', 105, mezcal(105, 1170)],
      ['Mezcal Amores Joven', 115, mezcal(115, 1360)],
      ['Humilde Jabalí', 150, mezcal(150, 1740)],
    ],
  },
];

function PROTEINA_TACO_OPTIONS() {
  return [['Pollo', 0], ['Arrachera', 0], ['Milanesa de pollo', 0], ['Chistorra', 0], ['Pescado rebozado', 0]];
}


// ---------- Revisión de la lista ----------
const allProducts = menu.flatMap((entry) => entry.products);
const names = new Set();
for (const [name, price, groupNames] of allProducts) {
  if (names.has(name)) throw new Error(`Nombre repetido en el menú: ${name}`);
  names.add(name);
  if (!(price >= 0)) throw new Error(`Precio inválido en ${name}`);
  for (const groupName of groupNames) {
    if (!groups[groupName]) throw new Error(`"${name}" usa un grupo que no existe: ${groupName}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--revisar')) {
    const withOptions = allProducts.filter(([, , groupNames]) => groupNames.length).length;
    console.log(`${menu.length} categorías, ${allProducts.length} productos (${withOptions} con opciones), ${Object.keys(groups).length} grupos de modificadores.`);
    menu.forEach((entry) => console.log(`  ${entry.category} (${entry.station}): ${entry.products.length}`));
    if (args.includes('--detalle')) {
      allProducts.forEach(([name, price, groupNames]) => {
        console.log(`\n${name}  $${price}`);
        groupNames.forEach((groupName) => {
          const item = groups[groupName];
          const options = item.options.map(([label, delta]) => (delta ? `${label} +$${delta}` : label)).join(' | ');
          console.log(`   ${groupName.replace(/\s*\(.*\)$/, '')} [${item.min} a ${item.max}]: ${options}`);
        });
      });
    }
    return;
  }

  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-menu-tulanyork.js correo@ejemplo.com');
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
    // Este menú es solo de Tulanyork: con cualquier otro negocio no se toca nada.
    if (!/tulanyork/i.test(business.name)) throw new Error(`Ese correo es del negocio "${business.name}", no de Tulanyork. No se cargó nada.`);
    const location = business.locations.find((item) => item.id === membership.locationId) || business.locations[0];
    if (!location) throw new Error(`El negocio "${business.name}" no tiene sucursales.`);

    const existing = await prisma.menuCategory.count({ where: { businessId: business.id } });
    if (existing && !replace) {
      throw new Error(`"${business.name}" ya tiene menú. Para borrarlo y cargar este, agrega --reemplazar al comando.`);
    }
    // Recargar borra los productos y, con ellos, sus recetas. Si ya hay recetas, se pide confirmarlo.
    const recipeLines = await prisma.recipeLine.count({ where: { product: { businessId: business.id } } });
    if (replace && recipeLines > 0 && !args.includes('--borrar-recetas')) {
      throw new Error(`"${business.name}" ya tiene recetas cargadas y recargar el menú las borraría. Si de verdad quieres recargarlo, agrega --borrar-recetas.`);
    }
    // Todo o nada: si algo falla a medias, el menú queda como estaba.
    await prisma.$transaction(
      async (tx) => {
      if (replace) {
        // Las órdenes ya hechas conservan el nombre y precio de cada producto.
        await tx.menuProduct.deleteMany({ where: { businessId: business.id } });
        await tx.modifierGroup.deleteMany({ where: { businessId: business.id } });
        await tx.menuCategory.deleteMany({ where: { businessId: business.id } });
      }

      const groupIds = {};
      for (const [name, item] of Object.entries(groups)) {
        const created = await tx.modifierGroup.create({
          data: {
            businessId: business.id,
            name,
            minSelect: item.min,
            maxSelect: item.max,
            options: { create: item.options.map(([optionName, priceDelta], sortOrder) => ({ name: optionName, priceDelta, sortOrder })) },
          },
        });
        groupIds[name] = created.id;
      }

      const stationIds = {};
      for (const [index, name] of [...new Set(menu.map((entry) => entry.station))].entries()) {
        const station =
          (await tx.posStation.findFirst({ where: { locationId: location.id, name } })) ||
          (await tx.posStation.create({ data: { locationId: location.id, name, sortOrder: index } }));
        stationIds[name] = station.id;
      }

      for (const [index, entry] of menu.entries()) {
        const category = await tx.menuCategory.create({ data: { businessId: business.id, name: entry.category, sortOrder: index } });
        await tx.posStationCategory.create({ data: { stationId: stationIds[entry.station], categoryId: category.id } });
        for (const [sortOrder, [name, price, groupNames, days = []]] of entry.products.entries()) {
          await tx.menuProduct.create({
            data: {
              businessId: business.id,
              categoryId: category.id,
              name,
              price,
              sortOrder,
              days,
              modifierGroups: { create: groupNames.map((groupName, position) => ({ groupId: groupIds[groupName], sortOrder: position })) },
            },
          });
        }
      }
      },
      { maxWait: 20000, timeout: 180000 },
    );

    console.log(`Listo en "${business.name}": ${menu.length} categorías, ${allProducts.length} productos y ${Object.keys(groups).length} grupos de modificadores.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
