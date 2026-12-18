// Arranque de una cuenta nueva: cargar el menú completo de una vez y saber qué falta para abrir el primer turno.
const express = require('express');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { HttpError, handler, posAuth, requireLocationAccess, requireBusinessAccess, setupRoles, managerRoles } = require('./pos');

const onboardingRouter = express.Router();

const key = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const clean = (value) => String(value || '').trim().replace(/\s+/g, ' ');
const DEFAULT_CATEGORY = 'General';
const MAX_ROWS = 800;

// Importar el menú: nombre, precio y categoría por renglón. Crea las categorías que falten,
// no repite productos que ya existen y no toca los que ya estaban.
onboardingRouter.post(
  '/businesses/:businessId/pos/menu-import',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const parsed = z
      .object({
        rows: z
          .array(z.object({ name: z.string().trim().min(1).max(80), price: z.coerce.number().min(0).max(1000000), category: z.string().trim().max(60).optional() }))
          .min(1, 'No hay productos que importar')
          .max(MAX_ROWS, `Se importan hasta ${MAX_ROWS} productos a la vez`),
      })
      .safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Revisa los productos: cada uno lleva nombre y precio');

    const [categories, products] = await Promise.all([
      prisma.menuCategory.findMany({ where: { businessId }, include: { _count: { select: { products: true } } } }),
      prisma.menuProduct.findMany({ where: { businessId }, select: { name: true } }),
    ]);
    const taken = new Set(products.map((product) => key(product.name)));
    const byCategory = new Map(categories.map((category) => [key(category.name), category]));
    const skipped = [];
    const fresh = [];
    for (const row of parsed.data.rows) {
      const name = clean(row.name);
      if (taken.has(key(name))) {
        skipped.push(name);
        continue;
      }
      taken.add(key(name));
      fresh.push({ name, price: Math.round(row.price * 100) / 100, category: clean(row.category) || DEFAULT_CATEGORY });
    }
    const missing = [...new Map(fresh.filter((row) => !byCategory.has(key(row.category))).map((row) => [key(row.category), row.category])).values()];

    await prisma.$transaction(async (tx) => {
      let order = categories.reduce((max, category) => Math.max(max, category.sortOrder), -1);
      for (const name of missing) {
        order += 1;
        const created = await tx.menuCategory.create({ data: { businessId, name, sortOrder: order } });
        byCategory.set(key(name), { ...created, _count: { products: 0 } });
      }
      const next = new Map();
      const data = fresh.map((row) => {
        const category = byCategory.get(key(row.category));
        const position = next.has(category.id) ? next.get(category.id) : category._count.products;
        next.set(category.id, position + 1);
        return { businessId, categoryId: category.id, name: row.name, price: row.price, sortOrder: position };
      });
      if (data.length) await tx.menuProduct.createMany({ data });
    });

    res.status(201).json({ ok: true, created: fresh.length, categoriesCreated: missing.length, skipped: skipped.slice(0, 60), skippedCount: skipped.length });
  }),
);

// Primeros pasos: qué ya está listo en la sucursal para poder abrir el primer turno.
onboardingRouter.get(
  '/locations/:locationId/pos/first-steps',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const [products, tables, staff, turns, printers] = await Promise.all([
      prisma.menuProduct.count({ where: { businessId: location.businessId, active: true } }),
      prisma.posTable.count({ where: { active: true, area: { locationId: location.id } } }),
      prisma.employee.count({ where: { businessId: location.businessId, active: true, posPinHash: { not: null } } }),
      prisma.posTurn.count({ where: { locationId: location.id } }),
      prisma.posPrinter.count({ where: { locationId: location.id } }),
    ]);
    const steps = [
      { id: 'menu', done: products > 0, count: products },
      { id: 'mesas', done: tables > 0, count: tables },
      { id: 'equipo', done: staff > 0, count: staff },
      { id: 'turno', done: turns > 0, count: turns },
    ];
    res.json({ ok: true, steps, printers, done: steps.every((step) => step.done) });
  }),
);

module.exports = { onboardingRouter };
