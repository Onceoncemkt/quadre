// Inventario por sucursal: existencias, entradas por compra, mermas, conteo físico y mínimos.
// La existencia esperada se calcula al momento: lo último contado, más entradas y ajustes,
// menos lo que las recetas dicen que se usó en lo que se ha enviado a producción desde entonces.
const express = require('express');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { HttpError, handler, posAuth, requireLocationAccess, staffFrom, audit, managerRoles, recipesByProduct } = require('./pos');

const inventoryRouter = express.Router();

const round4 = (value) => Math.round(Number(value) * 10000) / 10000;
const qty = z.coerce.number().min(0).max(1000000);
const text = (value) => {
  const rounded = Math.round(Number(value) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '');
};
const unitText = { PZA: 'pza', KG: 'kg', G: 'g', LT: 'l', ML: 'ml', CAJA: 'caja', PAQUETE: 'paquete', BOTELLA: 'botella' };

// El inventario lo lleva quien tiene cuenta de administración o gerencia, no un PIN de piso.
async function access(req, locationId) {
  const { location } = await requireLocationAccess(req.userId, locationId, managerRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'El inventario se lleva con una cuenta de administración o gerencia');
  return location;
}

// Existencia esperada de cada insumo que la sucursal lleva en inventario.
async function stockOf(location) {
  const stocks = await prisma.inventoryStock.findMany({ where: { locationId: location.id }, include: { item: true } });
  if (!stocks.length) return [];
  const since = new Date(Math.min(...stocks.map((stock) => stock.baseAt.getTime())));
  const [moves, sold, recipes] = await Promise.all([
    prisma.inventoryMove.findMany({ where: { locationId: location.id, kind: { in: ['ENTRADA', 'AJUSTE'] }, createdAt: { gte: since } }, select: { itemId: true, quantity: true, createdAt: true } }),
    prisma.posOrderItem.findMany({
      where: { order: { locationId: location.id, status: { not: 'CANCELADA' } }, sentAt: { gte: since }, status: { not: 'CANCELADO' }, productId: { not: null } },
      select: { quantity: true, productId: true, sentAt: true, modifiers: { select: { optionId: true } } },
    }),
    recipesByProduct(location.businessId),
  ]);
  const byItem = new Map(stocks.map((stock) => [stock.itemId, { stock, moved: 0, used: 0 }]));
  for (const move of moves) {
    const entry = byItem.get(move.itemId);
    if (entry && move.createdAt >= entry.stock.baseAt) entry.moved += Number(move.quantity);
  }
  for (const item of sold) {
    const recipe = recipes.get(item.productId);
    if (!recipe) continue;
    const lines = item.modifiers.map((modifier) => recipe.variants.get(modifier.optionId)).find(Boolean) || recipe.base;
    for (const line of lines) {
      const entry = byItem.get(line.itemId);
      if (entry && item.sentAt >= entry.stock.baseAt) entry.used += Number(line.quantity) * item.quantity;
    }
  }
  return [...byItem.values()]
    .map(({ stock, moved, used }) => {
      const expected = round4(Number(stock.baseQty) + moved - used);
      const minimum = stock.minimum === null ? null : Number(stock.minimum);
      const cost = Number(stock.item.lastPrice || 0);
      return {
        itemId: stock.itemId,
        name: stock.item.name,
        unit: stock.item.unit,
        category: stock.item.category,
        expected,
        used: round4(used),
        minimum,
        low: minimum !== null && expected <= minimum,
        cost,
        value: Math.round(Math.max(expected, 0) * cost * 100) / 100,
        countedAt: stock.baseAt,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// Renglones para el resumen del turno: solo lo que está en su mínimo o por debajo.
async function lowLines(location) {
  const low = (await stockOf(location)).filter((row) => row.low);
  if (!low.length) return [];
  return ['', '*INVENTARIO BAJO*', ...low.map((row) => `${row.name}: ${text(row.expected)} ${unitText[row.unit] || ''} (mínimo ${text(row.minimum)})`.replace('  ', ' '))];
}

async function itemOf(location, itemId) {
  const item = await prisma.item.findFirst({ where: { id: itemId, businessId: location.businessId, active: true } });
  if (!item) throw new HttpError(404, 'Insumo no encontrado');
  return item;
}
const actor = async (req) => (await prisma.user.findUnique({ where: { id: req.userId }, select: { name: true } }))?.name || null;

// Existencias, lo que falta por llevar en inventario y cuánto vale lo que hay.
inventoryRouter.get(
  '/locations/:locationId/pos/inventory',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const [rows, items] = await Promise.all([stockOf(location), prisma.item.findMany({ where: { businessId: location.businessId, active: true }, orderBy: { name: 'asc' } })]);
    const tracked = new Set(rows.map((row) => row.itemId));
    res.json({
      ok: true,
      rows,
      untracked: items.filter((item) => !tracked.has(item.id)).map((item) => ({ itemId: item.id, name: item.name, unit: item.unit })),
      lowCount: rows.filter((row) => row.low).length,
      value: (Math.round(rows.reduce((sum, row) => sum + row.value, 0) * 100) / 100).toFixed(2),
    });
  }),
);

// Entrada por compra: sube la existencia y, si viene el costo, actualiza el del insumo.
inventoryRouter.post(
  '/locations/:locationId/pos/inventory/entries',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const data = z.object({ itemId: z.string().min(1).max(60), quantity: qty.refine((value) => value > 0, 'Escribe cuánto llegó'), unitCost: z.coerce.number().min(0).max(1000000).optional(), note: z.string().trim().max(160).optional() }).parse(req.body);
    const item = await itemOf(location, data.itemId);
    // Una sola hora para todo, tomada del servidor de la app igual que la de los productos enviados.
    const now = new Date();
    await prisma.$transaction([
      prisma.inventoryStock.upsert({ where: { locationId_itemId: { locationId: location.id, itemId: item.id } }, update: {}, create: { locationId: location.id, itemId: item.id, baseAt: now } }),
      prisma.inventoryMove.create({ data: { locationId: location.id, itemId: item.id, kind: 'ENTRADA', quantity: data.quantity, unitCost: data.unitCost, note: data.note || null, byName: await actor(req), createdAt: now } }),
      ...(data.unitCost !== undefined && data.unitCost > 0 ? [prisma.item.update({ where: { id: item.id }, data: { lastPrice: data.unitCost } })] : []),
    ]);
    await audit(req, location, 'INVENTARIO_ENTRADA', `${item.name}: entraron ${text(data.quantity)} ${unitText[item.unit] || ''}`.trim());
    res.status(201).json({ ok: true });
  }),
);

// Merma o corrección: baja o sube la existencia, siempre con su motivo.
inventoryRouter.post(
  '/locations/:locationId/pos/inventory/adjustments',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const data = z.object({ itemId: z.string().min(1).max(60), quantity: z.coerce.number().min(-1000000).max(1000000).refine((value) => value !== 0, 'Escribe la cantidad'), note: z.string().trim().min(3, 'Escribe el motivo').max(160) }).parse(req.body);
    const item = await itemOf(location, data.itemId);
    const stock = await prisma.inventoryStock.findUnique({ where: { locationId_itemId: { locationId: location.id, itemId: item.id } } });
    if (!stock) throw new HttpError(409, 'Este insumo todavía no se lleva en inventario. Registra una entrada o un conteo primero.');
    await prisma.inventoryMove.create({ data: { locationId: location.id, itemId: item.id, kind: 'AJUSTE', quantity: data.quantity, note: data.note, byName: await actor(req), createdAt: new Date() } });
    await audit(req, location, 'INVENTARIO_AJUSTE', `${item.name}: ${data.quantity > 0 ? '+' : ''}${text(data.quantity)} ${unitText[item.unit] || ''}. ${data.note}`.trim());
    res.status(201).json({ ok: true });
  }),
);

// Conteo físico: guarda lo contado contra lo esperado y deja lo contado como nueva existencia.
inventoryRouter.post(
  '/locations/:locationId/pos/inventory/counts',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const data = z.object({ lines: z.array(z.object({ itemId: z.string().min(1).max(60), counted: qty })).min(1).max(400), note: z.string().trim().max(160).optional() }).parse(req.body);
    if (new Set(data.lines.map((line) => line.itemId)).size !== data.lines.length) throw new HttpError(400, 'Un insumo viene dos veces en el conteo');
    const items = await prisma.item.findMany({ where: { id: { in: data.lines.map((line) => line.itemId) }, businessId: location.businessId, active: true } });
    if (items.length !== data.lines.length) throw new HttpError(404, 'Insumo no encontrado');
    const expected = new Map((await stockOf(location)).map((row) => [row.itemId, row.expected]));
    const byName = await actor(req);
    const now = new Date();
    const results = data.lines.map((line) => {
      const item = items.find((candidate) => candidate.id === line.itemId);
      const before = expected.has(line.itemId) ? expected.get(line.itemId) : null;
      return { itemId: line.itemId, name: item.name, unit: item.unit, expected: before, counted: line.counted, difference: before === null ? null : round4(line.counted - before), cost: Number(item.lastPrice || 0) };
    });
    await prisma.$transaction(
      results.flatMap((row) => [
        prisma.inventoryStock.upsert({
          where: { locationId_itemId: { locationId: location.id, itemId: row.itemId } },
          update: { baseQty: row.counted, baseAt: now },
          create: { locationId: location.id, itemId: row.itemId, baseQty: row.counted, baseAt: now },
        }),
        prisma.inventoryMove.create({ data: { locationId: location.id, itemId: row.itemId, kind: 'CONTEO', quantity: row.counted, expected: row.expected, note: data.note || null, byName, createdAt: now } }),
      ]),
    );
    const off = results.filter((row) => row.difference);
    const money = Math.round(off.reduce((sum, row) => sum + row.difference * row.cost, 0) * 100) / 100;
    await audit(req, location, 'INVENTARIO_CONTEO', `Conteo de ${results.length} ${results.length === 1 ? 'insumo' : 'insumos'}: ${off.length ? `${off.length} con diferencia` : 'sin diferencias'}`);
    res.status(201).json({ ok: true, results, differenceValue: money.toFixed(2) });
  }),
);

// Mínimo de un insumo: con esa cantidad o menos sale el aviso. Vacío lo quita.
inventoryRouter.put(
  '/locations/:locationId/pos/inventory/minimum',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const data = z.object({ itemId: z.string().min(1).max(60), minimum: qty.nullable() }).parse(req.body);
    const item = await itemOf(location, data.itemId);
    await prisma.inventoryStock.upsert({ where: { locationId_itemId: { locationId: location.id, itemId: item.id } }, update: { minimum: data.minimum }, create: { locationId: location.id, itemId: item.id, minimum: data.minimum, baseAt: new Date() } });
    res.json({ ok: true });
  }),
);

// Deja de llevar un insumo en inventario. Su historial se conserva.
inventoryRouter.delete(
  '/locations/:locationId/pos/inventory/:itemId',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    await prisma.inventoryStock.deleteMany({ where: { locationId: location.id, itemId: req.params.itemId } });
    res.json({ ok: true });
  }),
);

// Últimos movimientos de un insumo.
inventoryRouter.get(
  '/locations/:locationId/pos/inventory/moves',
  posAuth,
  handler(async (req, res) => {
    const location = await access(req, req.params.locationId);
    const itemId = z.string().min(1).max(60).parse(req.query.itemId);
    const moves = await prisma.inventoryMove.findMany({ where: { locationId: location.id, itemId }, orderBy: { createdAt: 'desc' }, take: 40 });
    res.json({
      ok: true,
      moves: moves.map((move) => ({ id: move.id, kind: move.kind, quantity: Number(move.quantity), expected: move.expected === null ? null : Number(move.expected), unitCost: move.unitCost === null ? null : Number(move.unitCost), note: move.note, byName: move.byName, at: move.createdAt })),
    });
  }),
);

module.exports = { inventoryRouter, stockOf, lowLines };
