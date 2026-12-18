// Demostración sin registro: cada visitante recibe un restaurante de ejemplo propio, con menú, mesas,
// turno abierto y algunas ventas, para tocar el sistema sin crear cuenta. Se borra solo al día siguiente.
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { prisma } = require('../lib/prisma');
const { signAuthToken } = require('../lib/auth');

const demoRouter = express.Router();
const DEMO_EMAIL = '@demo.quadre.mx';
const DEMO_HOURS = 24;
const MAX_LIVE = 150;
const demoLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false, message: { ok: false, error: 'Ya abriste varias demostraciones. Vuelve a intentarlo en una hora o crea tu cuenta gratis.' } });

// Borra un restaurante de demostración con todo lo suyo, en el orden que piden sus relaciones.
async function removeDemo(business) {
  const locations = await prisma.location.findMany({ where: { businessId: business.id }, select: { id: true } });
  const owners = await prisma.membership.findMany({ where: { businessId: business.id }, select: { userId: true } });
  await prisma.payrollPeriod.deleteMany({ where: { businessId: business.id } });
  await prisma.posOrder.deleteMany({ where: { locationId: { in: locations.map((location) => location.id) } } });
  await prisma.menuProduct.deleteMany({ where: { businessId: business.id } });
  await prisma.modifierGroup.deleteMany({ where: { businessId: business.id } });
  await prisma.menuCategory.deleteMany({ where: { businessId: business.id } });
  await prisma.business.delete({ where: { id: business.id } });
  await prisma.user.deleteMany({ where: { id: { in: owners.map((owner) => owner.userId) }, email: { endsWith: DEMO_EMAIL } } });
}

// Limpia unas cuantas demostraciones vencidas cada vez que alguien abre una nueva.
async function sweepDemos(limit = 4) {
  const old = await prisma.business.findMany({ where: { slug: { startsWith: 'demo-' }, createdAt: { lt: new Date(Date.now() - DEMO_HOURS * 3600000) } }, take: limit, orderBy: { createdAt: 'asc' } });
  let removed = 0;
  for (const business of old) {
    try {
      await removeDemo(business);
      removed += 1;
    } catch (error) {
      console.error('No se pudo borrar una demostración vencida', business.id, error.message);
    }
  }
  return removed;
}

const MENU = [
  { category: 'Desayunos', station: 'Cocina', products: [['Chilaquiles verdes', 139, true], ['Enchiladas suizas', 149], ['Molletes con pico de gallo', 95], ['Omelette de espinaca', 119]] },
  { category: 'Platos fuertes', station: 'Cocina', products: [['Arrachera con guarnición', 249], ['Hamburguesa de la casa', 179], ['Ensalada de pollo', 135]] },
  { category: 'Bebidas', station: 'Barra', products: [['Café de olla', 42], ['Jugo verde', 60], ['Limonada mineral', 48], ['Cerveza clara', 55]] },
  { category: 'Postres', station: 'Cocina', products: [['Tarta de queso', 89], ['Flan napolitano', 69]] },
];
const AREAS = [
  { name: 'Salón', tables: [['Mesa 1', 4, 120, 110], ['Mesa 2', 4, 360, 110], ['Mesa 3', 2, 600, 110], ['Mesa 4', 4, 120, 360], ['Mesa 5', 6, 360, 360], ['Mesa 6', 2, 600, 360]] },
  { name: 'Terraza', tables: [['Terraza 1', 4, 160, 160], ['Terraza 2', 4, 440, 160], ['Terraza 3', 2, 720, 160]] },
];

// Arma el restaurante con las mismas rutas que usa cualquier cuenta, para que quede igual que uno real.
async function seedDemo({ base, token, businessId, locationId }) {
  const call = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${path}: ${json.error || response.status}`);
    return json;
  };
  const protein = await call('POST', `/businesses/${businessId}/menu/modifier-groups`, { name: 'Proteína', minSelect: 1, maxSelect: 1, options: [{ name: 'Pollo' }, { name: 'Huevo' }, { name: 'Arrachera', priceDelta: 45 }] });
  const products = {};
  const stationCategories = {};
  for (const block of MENU) {
    const category = (await call('POST', `/businesses/${businessId}/menu/categories`, { name: block.category })).category;
    (stationCategories[block.station] = stationCategories[block.station] || []).push(category.id);
    for (const [name, price, withProtein] of block.products) {
      const created = await call('POST', `/businesses/${businessId}/menu/products`, { categoryId: category.id, name, price, ...(withProtein ? { modifierGroupIds: [protein.group.id] } : {}) });
      products[name] = created.product.id;
    }
  }
  for (const [name, categoryIds] of Object.entries(stationCategories)) await call('POST', `/locations/${locationId}/pos/stations`, { name, categoryIds });
  const tables = {};
  for (const block of AREAS) {
    const area = (await call('POST', `/locations/${locationId}/pos/areas`, { name: block.name })).area;
    const layout = [];
    for (const [name, seats, posX, posY] of block.tables) {
      const table = (await call('POST', `/pos/areas/${area.id}/tables`, { name, seats })).table;
      tables[name] = table.id;
      layout.push({ id: table.id, posX, posY });
    }
    await call('PUT', `/pos/areas/${area.id}/layout`, { tables: layout });
  }
  await call('POST', `/locations/${locationId}/pos/turn/open`, { openingCash: 1000 });
  const pollo = protein.group.options.find((option) => option.name === 'Pollo');
  const arrachera = protein.group.options.find((option) => option.name === 'Arrachera');
  // Unas cuentas ya cobradas, para que ventas y corte tengan qué mostrar, y dos mesas a medio servicio.
  const order = async (tableName, guests, items) => {
    const opened = (await call('POST', `/locations/${locationId}/pos/orders`, { tableId: tables[tableName], guests })).order;
    const added = await call('POST', `/pos/orders/${opened.id}/items`, { items });
    await call('POST', `/pos/orders/${opened.id}/send`);
    return { id: opened.id, total: Number(added.order?.total || 0) };
  };
  const paid = [
    ['Mesa 3', 2, [{ productId: products['Chilaquiles verdes'], quantity: 2, modifierOptionIds: [pollo.id] }, { productId: products['Café de olla'], quantity: 2 }], 'EFECTIVO', 40],
    ['Terraza 2', 4, [{ productId: products['Arrachera con guarnición'], quantity: 2 }, { productId: products['Hamburguesa de la casa'], quantity: 2 }, { productId: products['Cerveza clara'], quantity: 4 }], 'TARJETA', 120],
    ['Mesa 6', 2, [{ productId: products['Enchiladas suizas'], quantity: 1 }, { productId: products['Ensalada de pollo'], quantity: 1 }, { productId: products['Limonada mineral'], quantity: 2 }], 'TRANSFERENCIA', 0],
  ];
  for (const [tableName, guests, items, method, tip] of paid) {
    const made = await order(tableName, guests, items);
    if (made.total > 0) await call('POST', `/pos/orders/${made.id}/pay`, { payments: [{ method, amount: made.total, ...(tip ? { tip } : {}) }] });
  }
  await order('Mesa 1', 3, [{ productId: products['Chilaquiles verdes'], quantity: 1, modifierOptionIds: [arrachera.id] }, { productId: products['Omelette de espinaca'], quantity: 2 }, { productId: products['Jugo verde'], quantity: 3 }]);
  await order('Mesa 5', 5, [{ productId: products['Hamburguesa de la casa'], quantity: 3 }, { productId: products['Arrachera con guarnición'], quantity: 2 }, { productId: products['Limonada mineral'], quantity: 5 }, { productId: products['Tarta de queso'], quantity: 2 }]);
}

demoRouter.post('/demo/start', demoLimiter, async (req, res, next) => {
  try {
    await sweepDemos();
    const live = await prisma.business.count({ where: { slug: { startsWith: 'demo-' } } });
    if (live >= MAX_LIVE) {
      res.status(503).json({ ok: false, error: 'Hay muchas demostraciones abiertas en este momento. Vuelve a intentarlo en unos minutos o crea tu cuenta gratis.' });
      return;
    }
    const stamp = crypto.randomBytes(6).toString('hex');
    const user = await prisma.user.create({ data: { email: `demo-${stamp}${DEMO_EMAIL}`, passwordHash: crypto.randomBytes(24).toString('hex'), name: 'Visitante' } });
    const business = await prisma.business.create({ data: { name: 'Casa Olmo', slug: `demo-${stamp}`, status: 'TRIAL', trialEndsAt: new Date(Date.now() + DEMO_HOURS * 3600000) } });
    const location = await prisma.location.create({ data: { businessId: business.id, name: 'Casa Olmo' } });
    await prisma.membership.create({ data: { userId: user.id, businessId: business.id, role: 'OWNER' } });
    const token = signAuthToken({ userId: user.id });
    let complete = true;
    try {
      await seedDemo({ base: `http://127.0.0.1:${req.socket.localPort}`, token, businessId: business.id, locationId: location.id });
    } catch (error) {
      // Con lo que haya alcanzado a crearse la demostración sigue sirviendo.
      complete = false;
      console.error('La demostración quedó incompleta:', error.message);
    }
    res.status(201).json({ ok: true, token, complete, hours: DEMO_HOURS });
  } catch (error) {
    next(error);
  }
});

module.exports = { demoRouter, removeDemo, sweepDemos, DEMO_EMAIL };
