// Varias sucursales de un mismo dueño: ventas de todas en un solo reporte y copia del menú de una a otra.
const express = require('express');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { HttpError, handler, posAuth, requireBusinessAccess, setupRoles, mexicoDayRange } = require('./pos');

const branchesRouter = express.Router();

const key = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const money = (value) => (Math.round(Number(value || 0) * 100) / 100).toFixed(2);
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

// Ventas de todas las sucursales del dueño en un periodo. La venta cuenta en el día en que se abrió la cuenta.
branchesRouter.get(
  '/pos/branches/report',
  posAuth,
  handler(async (req, res) => {
    if (typeof req.userId !== 'string') throw new HttpError(403, 'Este reporte es de la cuenta del dueño');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const from = isDay(req.query.from) ? req.query.from : today;
    const to = isDay(req.query.to) ? req.query.to : from;
    const first = mexicoDayRange(from);
    const last = mexicoDayRange(to);
    if (!first || !last || last.end <= first.start) throw new HttpError(400, 'Periodo inválido');
    if (last.end - first.start > 370 * 86400000) throw new HttpError(400, 'El periodo máximo es de un año');

    const owned = await prisma.membership.findMany({
      where: { userId: req.userId, role: 'OWNER' },
      select: { business: { select: { id: true, name: true, createdAt: true, locations: { select: { id: true } } } } },
    });
    const branches = [];
    for (const { business } of owned.sort((a, b) => a.business.createdAt - b.business.createdAt)) {
      const paid = { locationId: { in: business.locations.map((location) => location.id) }, status: 'PAGADA', openedAt: { gte: first.start, lt: last.end } };
      const [orders, methods, top] = await Promise.all([
        prisma.posOrder.count({ where: paid }),
        prisma.posPayment.groupBy({ by: ['method'], where: { order: paid }, _sum: { amount: true, tip: true } }),
        prisma.posOrderItem.groupBy({ by: ['name'], where: { order: paid, status: { not: 'CANCELADO' } }, _sum: { quantity: true }, orderBy: { _sum: { quantity: 'desc' } }, take: 3 }),
      ]);
      const total = methods.reduce((sum, row) => sum + Number(row._sum.amount || 0), 0);
      const tips = methods.reduce((sum, row) => sum + Number(row._sum.tip || 0), 0);
      branches.push({
        businessId: business.id,
        name: business.name,
        orders,
        total: money(total),
        tips: money(tips),
        average: money(orders ? total / orders : 0),
        methods: methods.map((row) => ({ method: row.method, amount: money(row._sum.amount) })).sort((a, b) => Number(b.amount) - Number(a.amount)),
        top: top.map((row) => ({ name: row.name, quantity: row._sum.quantity || 0 })),
      });
    }
    const total = branches.reduce((sum, branch) => sum + Number(branch.total), 0);
    const orders = branches.reduce((sum, branch) => sum + branch.orders, 0);
    res.json({
      ok: true,
      from,
      to,
      branches: branches.map((branch) => ({ ...branch, share: total > 0 ? Math.round((Number(branch.total) / total) * 1000) / 10 : 0 })),
      total: money(total),
      tips: money(branches.reduce((sum, branch) => sum + Number(branch.tips), 0)),
      orders,
      average: money(orders ? total / orders : 0),
    });
  }),
);

// Qué pasaría al copiar el menú de una sucursal a otra: qué se crea, qué cambia de precio y qué ya está igual.
async function menuDiff(fromId, toId) {
  const read = (businessId) =>
    Promise.all([
      prisma.menuCategory.findMany({ where: { businessId }, orderBy: { sortOrder: 'asc' } }),
      prisma.menuProduct.findMany({ where: { businessId }, orderBy: { sortOrder: 'asc' }, include: { modifierGroups: { include: { group: { select: { name: true } } } } } }),
      prisma.modifierGroup.findMany({ where: { businessId }, include: { options: { orderBy: { sortOrder: 'asc' } } } }),
    ]);
  const [[fromCategories, fromProducts, fromGroups], [toCategories, toProducts, toGroups]] = await Promise.all([read(fromId), read(toId)]);
  const have = new Map(toProducts.map((product) => [key(product.name), product]));
  const categoryName = new Map(fromCategories.map((category) => [category.id, category.name]));
  const create = [];
  const reprice = [];
  let same = 0;
  for (const product of fromProducts) {
    const existing = have.get(key(product.name));
    if (!existing) create.push(product);
    else if (Number(existing.price) !== Number(product.price)) reprice.push({ id: existing.id, name: existing.name, before: Number(existing.price), after: Number(product.price) });
    else same += 1;
  }
  const haveCategory = new Set(toCategories.map((category) => key(category.name)));
  const haveGroup = new Set(toGroups.map((group) => key(group.name)));
  return {
    fromCategories,
    toCategories,
    fromGroups,
    toGroups,
    categoryName,
    create,
    reprice,
    same,
    newCategories: fromCategories.filter((category) => !haveCategory.has(key(category.name))),
    newGroups: fromGroups.filter((group) => !haveGroup.has(key(group.name))),
  };
}

async function bothSides(req) {
  const target = req.params.businessId;
  const from = String(req.query.from || req.body?.from || '');
  if (!from || from === target) throw new HttpError(400, 'Elige de qué sucursal copiar');
  await requireBusinessAccess(req.userId, target, setupRoles);
  await requireBusinessAccess(req.userId, from, setupRoles);
  return { target, from };
}

branchesRouter.get(
  '/businesses/:businessId/pos/menu-copy',
  posAuth,
  handler(async (req, res) => {
    const { target, from } = await bothSides(req);
    const diff = await menuDiff(from, target);
    res.json({
      ok: true,
      create: diff.create.length,
      newCategories: diff.newCategories.length,
      newGroups: diff.newGroups.length,
      same: diff.same,
      reprice: diff.reprice.slice(0, 40).map((item) => ({ name: item.name, before: money(item.before), after: money(item.after) })),
      repriceCount: diff.reprice.length,
      sample: diff.create.slice(0, 8).map((product) => ({ name: product.name, price: money(product.price), category: diff.categoryName.get(product.categoryId) || '' })),
    });
  }),
);

// Copia categorías, productos y grupos de opciones que falten. Lo que ya existe no se toca,
// salvo el precio cuando se pide igualarlo. Estaciones, recetas e inventario son de cada sucursal.
branchesRouter.post(
  '/businesses/:businessId/pos/menu-copy',
  posAuth,
  handler(async (req, res) => {
    const { target, from } = await bothSides(req);
    const updatePrices = z.object({ updatePrices: z.boolean().optional() }).parse(req.body || {}).updatePrices === true;
    const diff = await menuDiff(from, target);
    await prisma.$transaction(
      async (tx) => {
        const categories = new Map(diff.toCategories.map((category) => [key(category.name), category.id]));
        let order = diff.toCategories.reduce((max, category) => Math.max(max, category.sortOrder), -1);
        for (const category of diff.newCategories) {
          order += 1;
          const created = await tx.menuCategory.create({ data: { businessId: target, name: category.name, sortOrder: order, active: category.active } });
          categories.set(key(category.name), created.id);
        }
        const groups = new Map(diff.toGroups.map((group) => [key(group.name), group.id]));
        for (const group of diff.newGroups) {
          const created = await tx.modifierGroup.create({
            data: {
              businessId: target,
              name: group.name,
              minSelect: group.minSelect,
              maxSelect: group.maxSelect,
              active: group.active,
              options: { create: group.options.map((option) => ({ name: option.name, priceDelta: option.priceDelta, sortOrder: option.sortOrder, active: option.active })) },
            },
          });
          groups.set(key(group.name), created.id);
        }
        for (const product of diff.create) {
          const categoryId = categories.get(key(diff.categoryName.get(product.categoryId)));
          if (!categoryId) continue;
          const created = await tx.menuProduct.create({ data: { businessId: target, categoryId, name: product.name, price: product.price, sku: product.sku, sortOrder: product.sortOrder, active: product.active, days: product.days } });
          const links = product.modifierGroups.map((link) => ({ productId: created.id, groupId: groups.get(key(link.group.name)), sortOrder: link.sortOrder })).filter((link) => link.groupId);
          if (links.length) await tx.menuProductModifierGroup.createMany({ data: links });
        }
        if (updatePrices) for (const item of diff.reprice) await tx.menuProduct.update({ where: { id: item.id }, data: { price: item.after } });
      },
      { timeout: 60000 },
    );
    res.status(201).json({ ok: true, created: diff.create.length, newCategories: diff.newCategories.length, newGroups: diff.newGroups.length, repriced: updatePrices ? diff.reprice.length : 0, same: diff.same });
  }),
);

module.exports = { branchesRouter };
