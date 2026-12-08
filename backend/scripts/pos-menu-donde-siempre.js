// Carga el menú de Donde Siempre en el punto de venta.
// Fuente única: menu.dondesiempre.com.mx, leído el 4 de diciembre de 2026.
// Cada producto del menú es un producto aquí; tamaños, sabores, salsas y
// extras son modificadores, como aparecen en la página.
//
// Uso, dentro de backend/:
//   node scripts/pos-menu-donde-siempre.js --revisar                 solo lista, no toca la base
//   node scripts/pos-menu-donde-siempre.js --revisar --detalle       lista cada producto con sus opciones
//   node scripts/pos-menu-donde-siempre.js correo@ejemplo.com        carga si el negocio no tiene menú
//   node scripts/pos-menu-donde-siempre.js correo@ejemplo.com --reemplazar   borra el menú actual y carga este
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

const salsas = [
  ['Ultra picosa', 0], ['Fuego', 0], ['Takis Fuego', 8], ["Cheetos Flamin' Hot", 8], ['Mango habanero', 0],
  ['Piña habanero', 0], ['Doritos Nacho', 8], ['Buffalo', 0], ['Original', 0], ['BBQ tamarindo', 0], ['BBQ', 0],
  ['Pimienta limón', 0], ['Parmesano', 0],
];
const SALSAS = group('Salsas', 1, 2, salsas);
const SALSA = group('Salsa', 1, 1, salsas);
const BOTANA = group('Con botana', 0, 1, [['Takis', 8], ['Doritos', 8], ['Cheetos', 8]]);
const VERDURAS = group('Verduras', 0, 3, [['Sin cebolla', 0], ['Sin lechuga', 0], ['Sin jitomate', 0]]);
const PAPAS = group('Papas', 0, 1, [['Cambiar a papas gajo', 15]]);
const EXTRAS_BURGER = group('Extras', 0, 8, [
  ['Queso 15 g', 15], ['Carne de res 50 g', 35], ['Arrachera 50 g', 50], ['Piña 1 rebanada', 15],
  ['Mermelada de tocino 10 g', 15], ['Aderezo 10 g', 12], ['Papas a la francesa 50 g', 25], ['Boneless', 40],
]);
const QUESO_EXTRA = group('Agrega queso', 0, 1, [['Queso', 15]]);
const AGREGA_ARRACHERA = group('Agrega arrachera', 0, 1, [['Arrachera', 50]]);
const LECHE = group('Cambio de leche', 0, 1, [['Avena', 8], ['Almendras', 8], ['Coco', 8], ['Deslactosada', 8]]);
const VERDURA_BAGUETTE = group('Verdura', 1, 1, [['Con verdura', 0], ['Sin verdura', 0]]);
// Extras sueltos para lo que no es burger (papas con queso, con arrachera…).
// Precios tomados del menú; fruta a $20 y boneless a $40 por indicación de María.
const EXTRAS_SUELTOS = group('Extras para agregar', 0, 7, [
  ['Queso', 15], ['Aderezo extra', 12], ['Fruta', 20], ['Pollo', 35], ['Boneless', 40], ['Arrachera', 50], ['Camarones', 55],
]);
const FRUTA_EXTRA = group('Fruta extra', 0, 1, [['Fruta extra', 20]]);
const burger = [PAPAS, EXTRAS_BURGER];

// Cervezas: tamaño y preparado en una sola elección, para que el cargo del
// preparado siempre corresponda al tamaño.
function cerveza(small, liter, jar, smallLabel = '355 ml') {
  const sizes = [[smallLabel, 0, 7, 10], ['Litro', liter - small, 14, 20], ['Jarra', jar - small, 25, 30]];
  const options = sizes.flatMap(([label, base, chela, clamato]) => [
    [label, base],
    [`${label} chelada`, base + chela],
    [`${label} michelada`, base + chela],
    [`${label} michelada con Clamato`, base + clamato],
  ]);
  return choice(`Presentación ${smallLabel}`, options);
}
const copeoLitro = (copeo, litro) => choice('Presentación', [['Copeo', 0], ['Litro', litro - copeo]]);
const copaBotella = (copa, botella) => choice('Presentación de vino', [['Copa', 0], ['Botella', botella - copa]]);
const pizza = (chica, grande) => choice('Tamaño de pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', grande - chica]]);
const waffle = (entero, medio) => choice('Tamaño de waffle', [['Medio', 0], ['Entero', entero - medio]]);

// ---------- Menú ----------
// Cada producto: [nombre, precio base, grupos de modificadores]
const menu = [
  {
    // Promos por día. El sistema no revisa qué día es: el mesero elige la del día.
    // Promos por día: el cuarto dato de cada producto son los días en que se vende
    // (0 domingo … 6 sábado). Fuera de su día no aparecen en el comandero.
    category: 'Promos',
    station: 'Cocina',
    products: [
      ['Lunes de clásicas: 2 burgers', 199, [
        choice('Carne de la primera Clásica', [['Pollo', 0], ['Res', 0]]),
        choice('Carne de la segunda Clásica', [['Pollo', 0], ['Res', 0]]),
        VERDURAS, ...burger,
      ], [1]],
      ['Miércoles: tacos al pastor 2x1 (6 pz)', 89, [QUESO_EXTRA], [3]],
      // En la promo no entran las salsas con botana (Takis, Cheetos, Doritos).
      ['Jueves: alita por pieza', 12, [group('Salsa de las alitas por pieza', 1, 2, salsas.filter(([, extra]) => !extra).map(([name]) => [name, 0]))], [4]],
      // Viernes: la segunda pizza, de igual o menor precio, a mitad de precio.
      ['Viernes: 2.ª Pizza La de Siempre al 50%', 94.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 100]])], [5]],
      ['Viernes: 2.ª Pizza Al pastor al 50%', 79.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 88]])], [5]],
      ['Viernes: 2.ª Pizza Chilaquiles al 50%', 87.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 106.5]])], [5]],
      ["Viernes: 2.ª Pizza Takis Fuego, Doritos Nacho o Cheetos Flamin' al 50%", 87.5, [choice('Botana de la pizza', [['Takis Fuego', 0], ['Doritos Nacho', 0], ["Cheetos Flamin'", 0]]), choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 106.5]])], [5]],
      ['Viernes: 2.ª Pizza Margarita al 50%', 74.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 75]])], [5]],
      ['Viernes: 2.ª Pizza Del mar al 50%', 144.5, [], [5]],
      ['Viernes: 2.ª Pizza Pepperoni al 50%', 74.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 75]])], [5]],
      ['Viernes: 2.ª Pizza Hawaiana al 50%', 87.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 106.5]])], [5]],
      ['Viernes: 2.ª Pizza Meatzza al 50%', 97.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 110]])], [5]],
      ['Viernes: 2.ª Pizza Manzana serrana al 50%', 94.5, [choice('Tamaño de la segunda pizza', [['Chica, 8 rebanadas', 0], ['Grande, 12 rebanadas', 100]])], [5]],
    ],
  },
  {
    category: 'Burgers',
    station: 'Cocina',
    products: [
      ['Burger La de Siempre', 175, [VERDURAS, ...burger]],
      ['Baconburger', 145, [VERDURAS, ...burger]],
      ['Smash Burger', 149, [choice('Carne', [['Sencilla', 0], ['Carne doble', 30]]), choice('Queso de la Smash', [['Cheddar', 0], ['Manchego', 0]]), ...burger]],
      ['Pizzaburger', 140, [VERDURAS, ...burger]],
      ['Burger Hawaiana', 149, [VERDURAS, ...burger]],
      ['Cangreburger', 189, [VERDURAS, ...burger]],
      ['Crazyburger', 189, [SALSA, BOTANA, ...burger]],
      ['Guacaburger', 145, [VERDURAS, ...burger]],
      ['Burger Clásica', 125, [choice('Carne de la Clásica', [['Pollo', 0], ['Res', 14]]), VERDURAS, ...burger]],
    ],
  },
  {
    category: 'Para compartir',
    station: 'Cocina',
    products: [
      ['Alitas 8 pz', 135, [SALSAS]],
      ['Boneless 250 g', 145, [SALSAS]],
      ['Nuggets con papas', 78, [EXTRAS_SUELTOS]],
      ['Tapas', 115, [group('Extra en las 6 tapas', 0, 2, [['Arrachera en las 6', 72], ['Camarones en las 6', 72]])]],
      ['Pan de ajo', 105, [group('Agrega al pan de ajo', 0, 2, [['Chorizo', 20], ['Arrachera', 50]])]],
      ['Papas gajo 300 g', 85, [EXTRAS_SUELTOS]],
      ['Papas francesas 250 g', 80, [EXTRAS_SUELTOS]],
      ['Papas callejeras', 109, [EXTRAS_SUELTOS]],
      ['Nachos con carne', 135, [choice('Carne de los nachos', [['Res', 0], ['Pollo', 0]]), AGREGA_ARRACHERA]],
      ['Tequesitos 6 pz', 105, []],
      ['Plato de Siempre', 165, [choice('Tamaño del plato', [['Individual', 0], ['Grande', 114]]), SALSA, BOTANA]],
    ],
  },
  {
    category: 'Tacos y quesadillas',
    station: 'Cocina',
    products: [
      ['Tacos al pastor 3 pz', 89, [QUESO_EXTRA]],
      ['Tacos de arrachera', 125, [choice('Tortilla', [['Harina, 6 mini tacos', 0], ['Maíz, 3 pz', 0]])]],
      ['Quesadillas 2 pz', 75, [group('Agrega proteína', 0, 1, [['Pollo', 35], ['Arrachera', 50]])]],
      ['Tacos de pechuga de pollo 3 pz', 75, []],
    ],
  },
  {
    category: '¿Mucha hambre?',
    station: 'Cocina',
    products: [
      ['Enchiladas', 99, [choice('Proteína de las enchiladas', [['Queso', 0], ['Pollo', 0], ['Pastor', 0], ['Arrachera', 50], ['Camarón', 55]])]],
      ['Chilaquiles pollo', 109, [group('Cambia el pollo', 0, 1, [['Arrachera', 50]])]],
      ['Guajolote', 60, [choice('Proteína del guajolote', [['Queso', 0], ['Chorizo', 0], ['Pollo', 0], ['Pastor', 0], ['Arrachera', 50]]), QUESO_EXTRA]],
      ['Arrachera 300 g', 259, [choice('Guarnición', [['Papas francesas', 0], ['Dobladitas', 0]])]],
      ['Fusilli Bowl', 145, [choice('Proteína del bowl', [['Pollo', 0], ['Camarón', 55], ['Arrachera', 50], ['Mixto: pollo, camarón y arrachera', 65]])]],
      ['Pasta', 109, [
        choice('Tipo de pasta', [['Spaghetti', 0], ['Fusilli', 15]]),
        choice('Salsa de la pasta', [['Salsa blanca con pollo', 0], ['Bolognesa', 0], ['Salsa blanca con camarones', 55]]),
        AGREGA_ARRACHERA,
      ]],
      ['Ensalada frutal', 85, []],
      ['Ensalada Lorenza', 109, []],
    ],
  },
  {
    category: 'Pizzas',
    station: 'Cocina',
    products: [
      ['Pizza La de Siempre', 189, [pizza(189, 389)]],
      ['Pizza Al pastor', 159, [pizza(159, 335)]],
      ['Pizza Chilaquiles', 175, [pizza(175, 388)]],
      ["Pizza Takis Fuego, Doritos Nacho o Cheetos Flamin'", 175, [choice('Botana de la pizza', [['Takis Fuego', 0], ['Doritos Nacho', 0], ["Cheetos Flamin'", 0]]), pizza(175, 388)]],
      ['Pizza Margarita', 149, [pizza(149, 299)]],
      ['Pizza Del mar', 289, []],
      ['Pizza Pepperoni', 149, [pizza(149, 299)]],
      ['Pizza Hawaiana', 175, [pizza(175, 388)]],
      ['Pizza Meatzza', 195, [pizza(195, 415)]],
      ['Pizza Manzana serrana', 189, [pizza(189, 389)]],
    ],
  },
  {
    category: 'Baguettes',
    station: 'Cocina',
    products: [
      ['Baguette El Pepito de Siempre', 125, [VERDURA_BAGUETTE]], ['Baguette El Pastor', 95, [VERDURA_BAGUETTE]], ['Baguette Original Crunch', 120, [VERDURA_BAGUETTE]],
      ['Baguette El de toda la vida', 95, [VERDURA_BAGUETTE]], ['Baguette Español', 120, [VERDURA_BAGUETTE]], ['Baguette Carnívoro', 145, [VERDURA_BAGUETTE]],
    ],
  },
  {
    category: 'Waffles',
    station: 'Cocina',
    products: [
      ['Waffle El de Siempre', 75, [
        waffle(115, 75),
        choice('Fruta', [['Plátano', 0], ['Fresa', 0]]),
        choice('Helado', [['Vainilla', 0], ['Chocolate', 0], ['Fresa', 0]]),
        FRUTA_EXTRA,
      ]],
      ['Waffle Cajetoso', 71, [waffle(109, 71), FRUTA_EXTRA]],
      ['Waffle Kardashian', 71, [waffle(109, 71), FRUTA_EXTRA]],
      ['Waffle Churro', 71, [waffle(109, 71), FRUTA_EXTRA]],
      ['Waffle Oreo', 71, [waffle(109, 71), FRUTA_EXTRA]],
      ['Crazy Waffle', 125, []],
      ['Waffle Gansito', 85, [waffle(139, 85), FRUTA_EXTRA]],
      ['Waffle Chocolatoso', 85, [waffle(139, 85), FRUTA_EXTRA]],
      ['Waffle Fresón', 71, [waffle(109, 71), FRUTA_EXTRA]],
      ['Waffle Kinder Delice', 99, [waffle(149, 99), FRUTA_EXTRA]],
    ],
  },
  {
    category: 'Postres',
    station: 'Cocina',
    products: [
      ['Fresas con crema', 89, []],
      ['Duraznos con Lechera', 60, [group('Con rompope', 0, 1, [['Rompope', 10]])]],
      ['Banana split', 89, []],
      ['Waffle Split-acular', 125, []],
      ['Helado', 69, [group('Sabores de las dos bolitas', 1, 2, [['Vainilla', 0], ['Chocolate', 0], ['Fresa', 0]])]],
    ],
  },
  {
    category: 'Malteadas',
    station: 'Barra',
    products: [
      ['Malteada Kinder', 95, [LECHE]], ['Malteada Nutella', 98, [LECHE]], ['Malteada Gansito', 95, [LECHE]],
      ['Malteada Mazapán', 95, [LECHE]], ['Malteada Tocino', 95, [LECHE]], ['Malteada Ferrero', 98, [LECHE]],
      ['Malteada Magnum', 108, [LECHE]], ['Malteada Kinder Delice', 108, [LECHE]],
      ['Malteada Baileys o Rompope', 108, [choice('Licor de la malteada', [['Baileys', 0], ['Rompope', 0]]), LECHE]],
      ['Malteada chocolate, vainilla o fresa', 80, [choice('Sabor de la malteada', [['Chocolate', 0], ['Vainilla', 0], ['Fresa', 0]]), LECHE]],
    ],
  },
  {
    category: 'Frappés',
    station: 'Barra',
    products: [
      ['Frappé Oreo', 85, [LECHE]], ['Frappé Cajeta', 83, [LECHE]], ['Frappé Chai', 83, [LECHE]], ['Frappé Taro', 83, [LECHE]],
      ['Frappé Matcha', 83, [LECHE]], ['Frappé Chocolate blanco', 83, [LECHE]], ['Frapuccino', 83, [LECHE]],
      ['Frappé Fresandía o mango chamoy', 83, [choice('Sabor del frappé', [['Fresandía', 0], ['Mango chamoy', 0]]), LECHE]],
      ['Frappé Pelón Pelonete', 90, [LECHE]],
    ],
  },
  {
    category: 'Smoothies',
    station: 'Barra',
    products: [
      ['Smoothie Mango', 68, []], ['Smoothie Durazno', 68, []], ['Smoothie Fresa', 68, []], ['Smoothie Frutos rojos', 72, []],
    ],
  },
  {
    category: 'Sodas italianas',
    station: 'Barra',
    products: [
      ['Soda italiana', 60, [
        choice('Sabor de la soda', [['Mango', 0], ['Mora azul', 0], ['Kiwi', 0], ['Durazno', 0], ['Manzana verde', 0], ['Frutas de la pasión', 0]]),
        group('Perlas', 0, 1, [['Perlas explosivas', 15]]),
      ]],
    ],
  },
  {
    category: 'Café y bebidas calientes',
    station: 'Barra',
    products: [
      ['Espresso', 38, []], ['Americano', 45, []], ['Café de olla', 40, []],
      ['Capuccino natural', 48, [LECHE]],
      ['Capuccino sabor', 55, [group('Con licor', 0, 1, [['Baileys', 15], ['Licor 43', 15], ['Rompope', 15], ['Turín', 15]]), LECHE]],
      ['Flat white', 48, [LECHE]], ['Latte', 65, [LECHE]], ['Bombón latte', 68, [LECHE]],
      ['Té clásico', 35, []], ['Té especial', 38, []],
      ['Chocolate Abuelita', 60, [LECHE]], ['Chocolate blanco', 75, [LECHE]],
      ['Tisana', 60, [choice('Sabor de la tisana', [['Fresa-kiwi', 0], ['Ponche guayaba', 0], ['Locura moras', 0]])]],
      ['Chai, taro o matcha', 75, [choice('Sabor caliente', [['Chai', 0], ['Taro', 0], ['Matcha', 0]]), LECHE]],
    ],
  },
  {
    category: 'Bebidas frías',
    station: 'Barra',
    products: [
      ['Nutella o Mazapán latte', 88, [choice('Sabor del latte', [['Nutella', 0], ['Mazapán', 0]]), LECHE]],
      ['Affogato tradicional', 88, []], ['Affogato Baileys', 100, []],
      ['Oreo latte', 88, [LECHE]], ['Chai sucio', 88, [LECHE]], ['Caramel latte', 88, [LECHE]],
      ['Mazapán helado', 78, [LECHE]], ['Chai helado', 78, [LECHE]], ['Taro helado', 78, [LECHE]],
      ['Oreo helado', 78, [LECHE]], ['Matcha helado', 78, [LECHE]], ['Coconut matcha', 90, []],
      ['Strawberry o mango matcha o taro', 88, [choice('Fruta de la bebida', [['Strawberry', 0], ['Mango', 0]]), choice('Base de la bebida', [['Matcha', 0], ['Taro', 0]]), LECHE]],
    ],
  },
  {
    category: 'Sin alcohol',
    station: 'Barra',
    products: [
      ['Limonada o naranjada', 60, [choice('Limonada o naranjada', [['Limonada', 0], ['Naranjada', 0]])]],
      ['Limonada de fresa o mango', 68, [choice('Sabor de la limonada', [['Fresa', 0], ['Mango', 0]])]],
      ['Limonada de frutos rojos', 75, []], ['Refresco', 38, []], ['Agua embotellada', 25, []], ['Topo Chico', 45, []],
      ['Sangría preparada', 55, []], ['Agua rusa', 48, []], ['Clamato preparado', 65, []], ['Piñada', 75, []],
      ['Helado flotante', 60, []], ['Mojito virgen', 65, []], ['Mojito virgen de frutos rojos', 80, []],
    ],
  },
  {
    category: 'Cervezas',
    station: 'Barra',
    products: [
      ['XX Lager', 48, [cerveza(48, 120, 230)]], ['XX Ámbar', 48, [cerveza(48, 120, 230)]],
      ['Indio', 45, [cerveza(45, 115, 220)]], ['Bohemia', 52, [cerveza(52, 128, 246)]],
      ['Amstel Ultra', 55, [cerveza(55, 135, 260)]], ['Miller', 55, [cerveza(55, 135, 260)]],
      ['Heineken', 55, [cerveza(55, 135, 260, '250 ml')]], ['Heineken 0.0', 55, [cerveza(55, 135, 260, '250 ml')]],
      ['Tritón 5 L', 445, [choice('Tritón', [['Natural', 0], ['Preparado', 75]])]],
    ],
  },
  {
    category: 'Coctelería',
    station: 'Barra',
    products: [
      ['Aperol Spritz', 135, []], ['Piña colada', 95, []], ['Gin tonic', 105, []], ['Gin frutos rojos', 120, []],
      ['Mojito', 85, [group('Mojito de frutos rojos', 0, 1, [['Frutos rojos', 15]])]],
      ['Dragon Vodka', 95, []], ['Tequila Sunrise', 90, []], ['Carajillo clásico', 110, []], ['Carajillo mazapán', 115, []],
      ['Carajillo taro', 110, []], ['Paloma', 75, []], ['Margarita clásica', 95, []], ['Frozen margarita', 100, []],
      ['Cosmopolitan', 95, []], ['Tom Collins', 90, []],
      ['Daiquirí clásico', 75, [group('Sabor del daiquirí', 0, 1, [['Fresa', 10], ['Mango', 10]])]],
      ['Bloody Mary', 95, []], ['Jarra Clericot 2 L', 310, []], ['Tinto de verano', 85, []], ['Mezcalita', 120, []],
    ],
  },
  {
    category: 'Destilados y vino',
    station: 'Barra',
    products: [
      ['Bacardí Blanco', 80, [copeoLitro(80, 170)]], ['Capitán Morgan', 75, [copeoLitro(75, 160)]],
      ['Bacardí Mango', 95, [copeoLitro(95, 225)]], ['Smirnoff Tamarindo', 75, [copeoLitro(75, 165)]],
      ['Smirnoff', 70, [copeoLitro(70, 165)]], ['Don Julio Reposado', 180, [copeoLitro(180, 420)]],
      ['Tradicional', 130, [copeoLitro(130, 265)]], ['José Cuervo Especial', 75, [copeoLitro(75, 170)]],
      ['Torres V', 110, [copeoLitro(110, 230)]], ['Torres X', 120, [copeoLitro(120, 250)]],
      ['Lorenzo Rivera', 125, []], ['400 Conejos', 205, []], ['Amarás', 205, []],
      ['Red Label', 115, [copeoLitro(115, 240)]], ['Black & White', 80, [copeoLitro(80, 170)]],
      ['Riunite Lambrusco', 120, [copaBotella(120, 460)]], ['Don Simón', 70, [copaBotella(70, 210)]],
      ['Cuatro Soles', 105, [copaBotella(105, 390)]],
      // Martes de tapas: al comprar unas tapas van dos copas de Don Simón sin costo.
      ['Copa de Don Simón, martes de tapas', 0, [], [2]],
    ],
  },
];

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
    // Recargar borra los productos y, con ellos, sus recetas. Si ya hay recetas, se pide confirmarlo.
    const recipeLines = await prisma.recipeLine.count({ where: { product: { businessId: business.id } } });
    if (replace && recipeLines > 0 && !args.includes('--borrar-recetas')) {
      throw new Error(
        `"${business.name}" ya tiene recetas cargadas y recargar el menú las borraría. Cambia el menú desde Configuración; ` +
          'si de verdad quieres recargarlo, agrega --borrar-recetas y después vuelve a correr pos-recetas-donde-siempre.js.',
      );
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
