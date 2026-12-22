// HQ: la vista de quien opera Quadre. Quién se registró, en qué va su prueba, quién paga y quién ya vende.
const express = require('express');
const { prisma } = require('../lib/prisma');
const { authMiddleware } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/requireSuperAdmin');
const { PLANS, priceOf, billingState, addonsOf, ADDONS } = require('../lib/plans');

const hqRouter = express.Router();
const DAY = 86400000;

// Hasta dónde llegó cada cuenta en ponerse a operar.
function stageOf({ products, turns, recentOrders }) {
  if (recentOrders > 0) return 'VENDIENDO';
  if (turns > 0) return 'ABRIO_TURNO';
  if (products > 0) return 'CON_MENU';
  return 'SIN_MENU';
}

hqRouter.get('/hq/accounts', authMiddleware, requireSuperAdmin, async (_req, res, next) => {
  try {
    const now = new Date();
    const [businesses, productCounts, turns, orders, recent, demos] = await Promise.all([
      // Las demostraciones sin registro no son cuentas: se cuentan aparte.
      prisma.business.findMany({
        where: { NOT: { slug: { startsWith: 'demo-' } } },
        orderBy: { createdAt: 'desc' },
        include: { locations: { select: { id: true } }, memberships: { where: { role: 'OWNER' }, take: 1, select: { user: { select: { name: true, email: true, phone: true } } } } },
      }),
      prisma.menuProduct.groupBy({ by: ['businessId'], _count: { _all: true } }),
      prisma.posTurn.groupBy({ by: ['locationId'], _count: { _all: true }, _max: { openedAt: true } }),
      prisma.posOrder.groupBy({ by: ['locationId'], where: { status: 'PAGADA' }, _count: { _all: true }, _max: { openedAt: true } }),
      prisma.posOrder.groupBy({ by: ['locationId'], where: { status: 'PAGADA', openedAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _count: { _all: true } }),
      prisma.business.count({ where: { slug: { startsWith: 'demo-' }, createdAt: { gte: new Date(now.getTime() - DAY) } } }),
    ]);
    const products = new Map(productCounts.map((row) => [row.businessId, row._count._all]));
    const byLocation = (rows) => new Map(rows.map((row) => [row.locationId, row]));
    const turnMap = byLocation(turns);
    const orderMap = byLocation(orders);
    const recentMap = byLocation(recent);
    const accounts = businesses.map((business) => {
      const ids = business.locations.map((location) => location.id);
      const sum = (map) => ids.reduce((total, id) => total + (map.get(id)?._count._all || 0), 0);
      const last = (map) => ids.reduce((latest, id) => { const at = map.get(id)?._max?.openedAt; return at && (!latest || at > latest) ? at : latest; }, null);
      const state = billingState(business, now);
      const counts = { products: products.get(business.id) || 0, turns: sum(turnMap), recentOrders: sum(recentMap) };
      const owner = business.memberships[0]?.user || null;
      const paying = state.reason === 'ACTIVA' || state.reason === 'PAGO_PENDIENTE';
      // Estimado mensual: precio vigente del plan más sus módulos. No considera descuentos ni pago anual.
      const monthly = paying ? priceOf(business.plan) + addonsOf(business).reduce((total, id) => total + ADDONS[id].price, 0) : 0;
      return {
        id: business.id,
        name: business.name,
        createdAt: business.createdAt,
        owner: owner ? { name: owner.name, email: owner.email, phone: owner.phone } : null,
        plan: PLANS[business.plan]?.name || business.plan,
        addons: addonsOf(business).map((id) => ADDONS[id].name),
        reason: state.reason,
        daysLeft: state.daysLeft,
        monthly,
        locations: ids.length,
        products: counts.products,
        turns: counts.turns,
        orders: sum(orderMap),
        ordersWeek: counts.recentOrders,
        lastTurnAt: last(turnMap),
        lastOrderAt: last(orderMap),
        stage: stageOf(counts),
      };
    });
    const since = (days) => accounts.filter((account) => now.getTime() - new Date(account.createdAt).getTime() < days * DAY).length;
    const count = (reasons) => accounts.filter((account) => reasons.includes(account.reason)).length;
    res.json({
      ok: true,
      totals: {
        accounts: accounts.length,
        signupsWeek: since(7),
        signupsMonth: since(30),
        trials: count(['PRUEBA']),
        trialsEnding: accounts.filter((account) => account.reason === 'PRUEBA' && account.daysLeft !== null && account.daysLeft <= 3).length,
        paying: count(['ACTIVA', 'PAGO_PENDIENTE']),
        courtesy: count(['CORTESIA']),
        expired: count(['PRUEBA_VENCIDA', 'VENCIDA', 'PAGO_INCOMPLETO', 'CANCELADA']),
        monthly: accounts.reduce((total, account) => total + account.monthly, 0),
        demosToday: demos,
      },
      accounts,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = { hqRouter };
