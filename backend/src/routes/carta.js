// Carta en línea: una página pública por restaurante con su menú, donde el cliente arma su pedido
// para recoger o a domicilio. El pedido entra a Sala igual que los del sitio propio, a que alguien lo acepte.
const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { allows } = require('../lib/plans');
const { HttpError, handler, posAuth, requireLocationAccess, managerRoles, setupRoles, createWebOrder, isSoldOut, soldToday, openTurnOf, turnIsStale } = require('./pos');

const cartaRouter = express.Router();
// Tope de pedidos por conexión, para que nadie inunde la caja.
const orderLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false });
const appUrl = () => (process.env.APP_URL || 'https://app.quadre.mx').replace(/\/$/, '');
const money = (value) => (Math.round(Number(value || 0) * 100) / 100).toFixed(2);

const present = (location, slug) => ({ on: location.cartaOn, url: `${appUrl()}/carta/${slug}` });

// Encender o apagar la carta, y su dirección.
cartaRouter.get(
  '/locations/:locationId/pos/carta',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const business = await prisma.business.findUnique({ where: { id: location.businessId }, select: { slug: true } });
    res.json({ ok: true, ...present(location, business.slug) });
  }),
);
cartaRouter.put(
  '/locations/:locationId/pos/carta',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    const business = await prisma.business.findUnique({ where: { id: location.businessId }, select: { slug: true } });
    if (on) {
      // Una carta por negocio: la dirección lleva el nombre del negocio.
      await prisma.location.updateMany({ where: { businessId: location.businessId, id: { not: location.id } }, data: { cartaOn: false } });
    }
    const updated = await prisma.location.update({ where: { id: location.id }, data: { cartaOn: on } });
    res.json({ ok: true, ...present(updated, business.slug) });
  }),
);

// La sucursal con la carta encendida, si su plan la incluye.
async function cartaOf(slug) {
  const business = await prisma.business.findUnique({ where: { slug: String(slug || '').toLowerCase() } });
  if (!business || !allows(business, 'menuWeb')) return null;
  const location = await prisma.location.findFirst({ where: { businessId: business.id, cartaOn: true } });
  return location ? { business, location } : null;
}

const menuOf = (businessId) =>
  prisma.menuCategory.findMany({
    where: { businessId, active: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: {
      products: {
        where: { active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { modifierGroups: { orderBy: { sortOrder: 'asc' }, include: { group: { include: { options: { where: { active: true }, orderBy: { sortOrder: 'asc' } } } } } } },
      },
    },
  });

// Lo que ve el cliente: el menú de hoy, con lo agotado marcado y si se están recibiendo pedidos.
cartaRouter.get(
  '/carta/public/:slug',
  handler(async (req, res) => {
    const found = await cartaOf(req.params.slug);
    if (!found) throw new HttpError(404, 'Esta carta no está disponible');
    const { business, location } = found;
    const [categories, turn] = await Promise.all([menuOf(business.id), openTurnOf(location.id)]);
    // Con el código de una mesa, el pedido va a la cuenta de esa mesa.
    const tableId = typeof req.query.mesa === 'string' ? req.query.mesa : '';
    const table = tableId ? await prisma.posTable.findFirst({ where: { id: tableId, active: true, area: { locationId: location.id, active: true } }, select: { id: true, name: true } }) : null;
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      table,
      name: location.name || business.name,
      address: location.address || null,
      open: Boolean(turn && !turnIsStale(turn)),
      categories: categories
        .map((category) => ({
          id: category.id,
          name: category.name,
          products: category.products.filter(soldToday).map((product) => ({
            id: product.id,
            name: product.name,
            price: money(product.price),
            soldOut: isSoldOut(product),
            groups: product.modifierGroups
              .filter((link) => link.group.active && link.group.options.length > 0)
              .map((link) => ({ id: link.group.id, name: link.group.name, min: link.group.minSelect, max: link.group.maxSelect, options: link.group.options.map((option) => ({ id: option.id, name: option.name, price: money(option.priceDelta) })) })),
          })),
        }))
        .filter((category) => category.products.length > 0),
    });
  }),
);

const text = (max) => z.string().trim().max(max).optional();
const orderSchema = z.object({
  mode: z.enum(['RECOGER', 'DOMICILIO', 'MESA']),
  tableId: z.string().min(1).max(40).optional(),
  name: text(60),
  phone: text(20),
  address: text(300),
  reference: text(300),
  payment: z.enum(['Efectivo', 'Tarjeta', 'Transferencia']).optional(),
  cashWith: text(20),
  notes: text(300),
  lines: z.array(z.object({ productId: z.string().min(1).max(40), quantity: z.number().int().min(1).max(50), optionIds: z.array(z.string().min(1).max(40)).max(20).default([]), note: text(120) })).min(1).max(40),
});

// El pedido del cliente. Los precios se toman del menú, nunca de lo que mande el teléfono.
cartaRouter.post(
  '/carta/public/:slug/orders',
  orderLimiter,
  handler(async (req, res) => {
    const found = await cartaOf(req.params.slug);
    if (!found) throw new HttpError(404, 'Esta carta no está disponible');
    const { business, location } = found;
    const parsed = orderSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Revisa tu nombre, tu teléfono y tu pedido');
    const data = parsed.data;
    const atTable = data.mode === 'MESA';
    if (atTable && !data.tableId) throw new HttpError(400, 'Escanea de nuevo el código de tu mesa');
    // Para recoger o a domicilio hacen falta nombre, celular y forma de pago; en la mesa, no.
    if (!atTable && (!data.name || data.name.length < 2 || !/^[0-9 +()-]{8,20}$/.test(data.phone || '') || !data.payment)) throw new HttpError(400, 'Revisa tu nombre, tu teléfono y tu pedido');
    if (data.mode === 'DOMICILIO' && !data.address) throw new HttpError(400, 'Escribe la dirección de entrega');
    const turn = await openTurnOf(location.id);
    if (!turn || turnIsStale(turn)) throw new HttpError(409, 'En este momento no estamos recibiendo pedidos. Vuelve a intentarlo en nuestro horario de servicio.');
    const categories = await menuOf(business.id);
    const products = new Map(categories.flatMap((category) => category.products.map((product) => [product.id, { product, category }])));
    const lines = data.lines.map((line) => {
      const entry = products.get(line.productId);
      if (!entry || !soldToday(entry.product)) throw new HttpError(409, 'Un producto de tu pedido ya no está en la carta. Actualiza la página y vuelve a armarlo.');
      const { product, category } = entry;
      if (isSoldOut(product)) throw new HttpError(409, `${product.name} se agotó por hoy. Quítalo de tu pedido para continuar.`);
      const chosen = new Set(line.optionIds);
      let extra = 0;
      const details = [];
      for (const link of product.modifierGroups) {
        if (!link.group.active) continue;
        const picked = link.group.options.filter((option) => chosen.has(option.id));
        if (picked.length < link.group.minSelect || (link.group.maxSelect > 0 && picked.length > link.group.maxSelect)) throw new HttpError(400, `Revisa las opciones de ${product.name}: ${link.group.name}`);
        picked.forEach((option) => {
          extra += Number(option.priceDelta || 0);
          details.push(option.name);
          chosen.delete(option.id);
        });
      }
      if (chosen.size) throw new HttpError(400, `Revisa las opciones de ${product.name}`);
      if (line.note) details.push(`Nota: ${line.note}`);
      return { name: product.name, section: category.name, quantity: line.quantity, unitPrice: Math.round((Number(product.price) + extra) * 100) / 100, details };
    });
    // Código corto para que el cliente y la caja hablen del mismo pedido.
    const code = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
    const result = await createWebOrder(location, {
      code,
      mode: data.mode,
      name: data.name || undefined,
      tableId: atTable ? data.tableId : undefined,
      address: data.mode === 'DOMICILIO' ? data.address : undefined,
      reference: data.mode === 'DOMICILIO' ? data.reference : undefined,
      payment: atTable ? undefined : data.payment,
      cashWith: !atTable && data.payment === 'Efectivo' ? data.cashWith : undefined,
      notes: [atTable ? null : `Tel. ${data.phone}`, data.notes].filter(Boolean).join('. ') || undefined,
      lines,
    });
    const total = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
    res.status(201).json({ ok: true, code: result.code, total: money(total) });
  }),
);

module.exports = { cartaRouter };
