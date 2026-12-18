const express = require('express');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { authMiddleware } = require('../middleware/auth');
const { requireRole } = require('../middleware/requireRole');
const { PLANS, TIERS, CYCLES, IVA, TRIAL_DAYS, BRANCH_DISCOUNT, catalog, priceOf, yearlyOf, lookupKey, tierOfLookup, billingState, lockedFor, ADDONS, ADDON_IDS, addonAmount, addonKey, addonOfLookup, addonsOf, addonsFor } = require('../lib/plans');

const { generateUniqueBusinessSlug } = require('../lib/slug');

const billingRouter = express.Router();
// Tope de negocios por dueño, para que nadie abra sucursales sin fin.
const MAX_BRANCHES = 20;

// Stripe solo se usa si el servidor tiene su llave. Sin ella, la pantalla de planes avisa.
let stripeClient = null;
function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripeClient) stripeClient = new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}
const appUrl = () => (process.env.APP_URL || 'https://app.quadre.mx').replace(/\/$/, '');
// El bloqueo por falta de pago se enciende a propósito, cuando las cuentas propias ya están marcadas.
const enforce = () => process.env.QUADRE_COBRO_OBLIGATORIO === '1';

// Sucursal adicional: alguno de sus dueños ya paga la suscripción de otro negocio.
async function isExtraBranch(businessId) {
  const owners = await prisma.membership.findMany({ where: { businessId, role: 'OWNER' }, select: { userId: true } });
  if (!owners.length) return false;
  const paying = await prisma.business.count({
    where: { id: { not: businessId }, stripeSubId: { not: null }, status: { in: ['ACTIVE', 'PAST_DUE'] }, memberships: { some: { role: 'OWNER', userId: { in: owners.map((owner) => owner.userId) } } } },
  });
  return paying > 0;
}

// El cupón del descuento por sucursal adicional se crea solo la primera vez.
async function branchCoupon(client) {
  const id = `quadre_sucursal_${BRANCH_DISCOUNT}`;
  try {
    return (await client.coupons.retrieve(id)).id;
  } catch (error) {
    if (error?.code !== 'resource_missing') throw error;
    return (await client.coupons.create({ id, percent_off: BRANCH_DISCOUNT, duration: 'forever', name: `Sucursal adicional ${BRANCH_DISCOUNT}%` })).id;
  }
}

// De las sucursales que siguen pagando, dice a cuál hay que quitarle el descuento: si ninguna
// paga precio completo, la más antigua deja de tenerlo. Así el 20% solo vive mientras haya otra a precio completo.
function branchToCharge(paying) {
  if (!paying.length || paying.some((branch) => !branch.discounted)) return null;
  return [...paying].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0];
}

const couponOf = (discount) => (typeof discount === 'string' ? null : discount?.coupon?.id || discount?.source?.coupon?.id || (typeof discount?.source?.coupon === 'string' ? discount.source.coupon : null));

// Cuando una sucursal deja de pagar, revisa a sus hermanas y le quita el descuento a la que toque.
async function rebalanceBranches(client, businessId) {
  const owners = await prisma.membership.findMany({ where: { businessId, role: 'OWNER' }, select: { userId: true } });
  if (!owners.length) return null;
  const siblings = await prisma.business.findMany({
    where: { id: { not: businessId }, stripeSubId: { not: null }, status: { in: ['ACTIVE', 'PAST_DUE'] }, memberships: { some: { role: 'OWNER', userId: { in: owners.map((owner) => owner.userId) } } } },
    select: { id: true, name: true, stripeSubId: true, createdAt: true },
  });
  if (!siblings.length) return null;
  const coupon = `quadre_sucursal_${BRANCH_DISCOUNT}`;
  const paying = [];
  for (const sibling of siblings) {
    const subscription = await client.subscriptions.retrieve(sibling.stripeSubId, { expand: ['discounts'] });
    const applied = [...(subscription.discounts || []), ...(subscription.discount ? [subscription.discount] : [])].map(couponOf);
    paying.push({ ...sibling, discounted: applied.includes(coupon) });
  }
  const target = branchToCharge(paying);
  if (!target) return null;
  // Sin descuentos: el siguiente cobro de esa sucursal ya sale a precio completo.
  await client.subscriptions.update(target.stripeSubId, { discounts: '' });
  console.log(`Sucursal ${target.name}: se quitó el descuento de sucursal adicional porque ya no hay otra a precio completo`);
  return target.id;
}

function present(business, role, extraBranch = false) {
  const state = billingState(business);
  return {
    plan: business.plan,
    planName: PLANS[business.plan]?.name || business.plan,
    status: business.status,
    reason: state.reason,
    daysLeft: state.daysLeft,
    trialEndsAt: business.trialEndsAt,
    currentPeriodEnd: business.currentPeriodEnd,
    subscribed: Boolean(business.stripeSubId),
    blocked: enforce() && !state.allowed,
    canManage: role === 'OWNER',
    ready: Boolean(stripe()),
    iva: IVA,
    plans: catalog(),
    // Porcentaje de descuento que le toca al contratar, por ser sucursal adicional. Cero si no aplica.
    branchDiscount: extraBranch && !business.stripeSubId ? BRANCH_DISCOUNT : 0,
    // Funciones fuera de su plan, con el nombre del plan que las incluye. Vacío mientras los candados estén apagados.
    locked: lockedFor(business),
    // Módulos que se contratan aparte: los que aplican a su plan, con cuáles ya tiene.
    addons: addonsFor(business),
  };
}

billingRouter.get('/businesses/:businessId/billing', authMiddleware, requireRole((req) => req.params.businessId), async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({ where: { id: req.params.businessId } });
    res.json({ ok: true, ...present(business, req.membership.role, await isExtraBranch(business.id)) });
  } catch (error) {
    next(error);
  }
});

// El precio y el IVA se crean en Stripe la primera vez que se necesitan y después se reutilizan.
// Stripe responde resource_missing cuando el cliente guardado no existe en la cuenta con la que se cobra.
const customerGone = (error) => error?.code === 'resource_missing' && /customer/i.test(`${error?.param || ''} ${error?.message || ''}`);

async function priceFor(client, tier, cycle = 'MES') {
  const yearly = cycle === 'ANUAL';
  const key = lookupKey(tier, cycle);
  const found = await client.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const created = await client.prices.create({
    currency: 'mxn',
    unit_amount: (yearly ? yearlyOf(tier) : priceOf(tier)) * 100,
    recurring: { interval: yearly ? 'year' : 'month' },
    lookup_key: key,
    product_data: { name: `Quadre ${PLANS[tier].name}${yearly ? ' anual' : ''}`, metadata: { quadre_plan: tier } },
    metadata: { quadre_plan: tier, quadre_cycle: cycle },
  });
  return created.id;
}

async function ivaRate(client) {
  const rates = await client.taxRates.list({ active: true, limit: 100 });
  const found = rates.data.find((rate) => rate.metadata?.quadre === 'iva' && rate.percentage === IVA && !rate.inclusive);
  if (found) return found.id;
  const created = await client.taxRates.create({ display_name: 'IVA', percentage: IVA, inclusive: false, country: 'MX', metadata: { quadre: 'iva' } });
  return created.id;
}

// Contratar o cambiar de plan: abre el cobro de Stripe. Solo un dueño.
billingRouter.post('/businesses/:businessId/billing/checkout', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const parsed = z.object({ plan: z.enum(TIERS), cycle: z.enum(CYCLES).default('MES') }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Elige un plan' });
      return;
    }
    const client = stripe();
    if (!client) {
      res.status(503).json({ ok: false, error: 'El cobro en línea todavía no está activo. Escríbenos para contratar.' });
      return;
    }
    const business = await prisma.business.findUnique({ where: { id: req.params.businessId } });
    if (business.stripeSubId && business.status !== 'CANCELLED') {
      res.status(409).json({ ok: false, error: 'Este negocio ya tiene una suscripción. Cámbiala desde "Administrar pago".' });
      return;
    }
    const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { email: true, name: true } });
    let customerId = business.stripeCustomerId;
    if (!customerId) {
      const customer = await client.customers.create({ email: user.email, name: business.name, metadata: { quadre_business: business.id } });
      customerId = customer.id;
      await prisma.business.update({ where: { id: business.id }, data: { stripeCustomerId: customerId } });
    }
    const open = (customer) => client.checkout.sessions.create({
      mode: 'subscription',
      customer,
      client_reference_id: business.id,
      line_items: [{ price, quantity: 1 }],
      subscription_data: { default_tax_rates: [taxRate], metadata: { quadre_business: business.id, quadre_plan: parsed.data.plan } },
      metadata: { quadre_business: business.id, quadre_plan: parsed.data.plan },
      // Con el descuento de sucursal adicional ya aplicado no se suman códigos de promoción.
      ...(coupon ? { discounts: [{ coupon }] } : { allow_promotion_codes: true }),
      locale: 'es-419',
      success_url: `${appUrl()}/pos/plan?pago=listo`,
      cancel_url: `${appUrl()}/pos/plan`,
    });
    const price = await priceFor(client, parsed.data.plan, parsed.data.cycle);
    const taxRate = await ivaRate(client);
    const coupon = (await isExtraBranch(business.id)) ? await branchCoupon(client) : null;
    let session;
    try {
      session = await open(customerId);
    } catch (error) {
      // El cliente guardado ya no existe en Stripe (por ejemplo, se creó en el entorno de prueba): se da de alta de nuevo.
      if (!customerGone(error)) throw error;
      const customer = await client.customers.create({ email: user.email, name: business.name, metadata: { quadre_business: business.id } });
      await prisma.business.update({ where: { id: business.id }, data: { stripeCustomerId: customer.id } });
      session = await open(customer.id);
    }
    res.json({ ok: true, url: session.url });
  } catch (error) {
    next(error);
  }
});

// El precio de un módulo se crea en Stripe la primera vez, con el mismo periodo que la suscripción.
async function addonPrice(client, id, cycle) {
  const key = addonKey(id, cycle);
  const found = await client.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const yearly = cycle === 'ANUAL';
  const created = await client.prices.create({
    currency: 'mxn',
    unit_amount: addonAmount(id, cycle) * 100,
    recurring: { interval: yearly ? 'year' : 'month' },
    lookup_key: key,
    product_data: { name: `Quadre módulo: ${ADDONS[id].name}${yearly ? ' anual' : ''}`, metadata: { quadre_modulo: id } },
    metadata: { quadre_modulo: id, quadre_cycle: cycle },
  });
  return created.id;
}

// Negocio con suscripción viva, listo para sumar o quitar un módulo. Contesta el error si no se puede.
async function addonContext(req, res) {
  const id = String(req.params.addon || req.body?.addon || '').toUpperCase();
  if (!ADDON_IDS.includes(id)) {
    res.status(400).json({ ok: false, error: 'Ese módulo no existe' });
    return null;
  }
  const client = stripe();
  if (!client) {
    res.status(503).json({ ok: false, error: 'El cobro en línea todavía no está activo. Escríbenos para contratar.' });
    return null;
  }
  const business = await prisma.business.findUnique({ where: { id: req.params.businessId } });
  if (!business.stripeSubId || !['ACTIVE', 'PAST_DUE'].includes(business.status)) {
    res.status(409).json({ ok: false, error: 'Primero contrata tu plan. Los módulos se suman a un plan contratado.' });
    return null;
  }
  return { id, client, business };
}

// Sumar un módulo al plan contratado. Se cobra en ese momento la parte proporcional con la tarjeta guardada
// y después va en el mismo recibo del plan. Si el cobro no pasa, el módulo no se agrega.
billingRouter.post('/businesses/:businessId/billing/addons', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const context = await addonContext(req, res);
    if (!context) return;
    const { id, client, business } = context;
    if (!ADDONS[id].tiers.includes(business.plan)) {
      res.status(400).json({ ok: false, error: `Tu plan ${PLANS[business.plan].name} ya incluye esto o no lo admite como módulo.` });
      return;
    }
    if (addonsOf(business).includes(id)) {
      res.status(409).json({ ok: false, error: 'Ya tienes este módulo' });
      return;
    }
    const subscription = await client.subscriptions.retrieve(business.stripeSubId);
    const items = subscription.items?.data || [];
    if (items.some((item) => addonOfLookup(item.price?.lookup_key) === id)) {
      await prisma.business.update({ where: { id: business.id }, data: { addons: [...new Set([...addonsOf(business), id])] } });
      res.json({ ok: true, ...present(await prisma.business.findUnique({ where: { id: business.id } }), req.membership.role) });
      return;
    }
    const cycle = items.some((item) => item.price?.recurring?.interval === 'year') ? 'ANUAL' : 'MES';
    const price = await addonPrice(client, id, cycle);
    try {
      await client.subscriptionItems.create({ subscription: subscription.id, price, quantity: 1, proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' });
    } catch (error) {
      if (error?.type === 'StripeCardError' || /payment|card|tarjeta/i.test(String(error?.code || ''))) {
        res.status(402).json({ ok: false, error: 'No se pudo cobrar a tu tarjeta guardada. Actualízala en "Administrar pago" y vuelve a intentarlo.' });
        return;
      }
      throw error;
    }
    const updated = await prisma.business.update({ where: { id: business.id }, data: { addons: [...new Set([...addonsOf(business), id])] } });
    res.status(201).json({ ok: true, ...present(updated, req.membership.role) });
  } catch (error) {
    next(error);
  }
});

// Quitar un módulo: deja de cobrarse y lo no usado del periodo se abona al siguiente recibo.
billingRouter.delete('/businesses/:businessId/billing/addons/:addon', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const context = await addonContext(req, res);
    if (!context) return;
    const { id, client, business } = context;
    const subscription = await client.subscriptions.retrieve(business.stripeSubId);
    const item = (subscription.items?.data || []).find((candidate) => addonOfLookup(candidate.price?.lookup_key) === id);
    if (item) await client.subscriptionItems.del(item.id, { proration_behavior: 'create_prorations' });
    const updated = await prisma.business.update({ where: { id: business.id }, data: { addons: addonsOf(business).filter((value) => value !== id) } });
    res.json({ ok: true, ...present(updated, req.membership.role) });
  } catch (error) {
    next(error);
  }
});

// Otra sucursal del mismo dueño. Cada sucursal es un negocio aparte: lleva su propio menú, mesas,
// caja y equipo, y su propio plan, que arranca con la prueba gratis y se contrata por separado.
billingRouter.post('/businesses/:businessId/branches', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Escribe el nombre de la sucursal' });
      return;
    }
    const owned = await prisma.membership.findMany({ where: { userId: req.userId, role: 'OWNER' }, select: { business: { select: { name: true } } } });
    if (owned.length >= MAX_BRANCHES) {
      res.status(409).json({ ok: false, error: 'Llegaste al máximo de sucursales por cuenta. Escríbenos para ampliarlo.' });
      return;
    }
    if (owned.some((item) => item.business.name.trim().toLowerCase() === parsed.data.name.toLowerCase())) {
      res.status(409).json({ ok: false, error: 'Ya tienes una sucursal con ese nombre' });
      return;
    }
    const slug = await generateUniqueBusinessSlug(prisma, parsed.data.name);
    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86400000);
    const created = await prisma.$transaction(async (tx) => {
      const business = await tx.business.create({ data: { name: parsed.data.name, slug, status: 'TRIAL', trialEndsAt } });
      const location = await tx.location.create({ data: { businessId: business.id, name: parsed.data.name } });
      await tx.membership.create({ data: { userId: req.userId, businessId: business.id, role: 'OWNER' } });
      return { business, location };
    });
    res.status(201).json({ ok: true, business: { id: created.business.id, name: created.business.name, trialEndsAt }, location: { id: created.location.id, name: created.location.name } });
  } catch (error) {
    next(error);
  }
});

// Eliminar una sucursal vacía. Solo el dueño, solo si no tiene ventas ni una suscripción viva,
// y nunca la última que le queda. Pide el nombre exacto para no borrar por error.
billingRouter.delete('/businesses/:businessId/branches', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const business = await prisma.business.findUnique({ where: { id: req.params.businessId } });
    if (!business) {
      res.status(404).json({ ok: false, error: 'Sucursal no encontrada' });
      return;
    }
    if (String(req.body?.name || '').trim().toLowerCase() !== business.name.trim().toLowerCase()) {
      res.status(400).json({ ok: false, error: 'Escribe el nombre de la sucursal tal como aparece para confirmar' });
      return;
    }
    const others = await prisma.membership.count({ where: { userId: req.userId, role: 'OWNER', businessId: { not: business.id } } });
    if (!others) {
      res.status(409).json({ ok: false, error: 'Es tu única sucursal: no se puede eliminar' });
      return;
    }
    if (business.stripeSubId && business.status !== 'CANCELLED') {
      res.status(409).json({ ok: false, error: 'Esta sucursal tiene un plan contratado. Cancélalo primero en "Administrar pago".' });
      return;
    }
    const orders = await prisma.posOrder.count({ where: { location: { businessId: business.id } } });
    if (orders > 0) {
      res.status(409).json({ ok: false, error: 'Esta sucursal ya tiene ventas registradas y no se puede eliminar' });
      return;
    }
    try {
      await prisma.business.delete({ where: { id: business.id } });
    } catch (error) {
      console.error('No se pudo eliminar la sucursal', business.id, error.message);
      res.status(409).json({ ok: false, error: 'Esta sucursal ya tiene información registrada y no se puede eliminar desde aquí. Escríbenos y la damos de baja.' });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Cambiar tarjeta, cambiar de plan, ver recibos o cancelar: el portal de Stripe.
billingRouter.post('/businesses/:businessId/billing/portal', authMiddleware, requireRole((req) => req.params.businessId, ['OWNER']), async (req, res, next) => {
  try {
    const client = stripe();
    const business = await prisma.business.findUnique({ where: { id: req.params.businessId } });
    if (!client || !business.stripeCustomerId) {
      res.status(409).json({ ok: false, error: 'Este negocio todavía no tiene un pago registrado' });
      return;
    }
    let session;
    try {
      session = await client.billingPortal.sessions.create({ customer: business.stripeCustomerId, return_url: `${appUrl()}/pos/plan` });
    } catch (error) {
      if (/configuration/i.test(String(error?.message || ''))) {
        res.status(503).json({ ok: false, error: 'El portal de pagos todavía no está activado en Stripe. Actívalo en Configuración > Facturación > Portal de clientes.' });
        return;
      }
      if (!customerGone(error)) throw error;
      // La suscripción guardada no existe en Stripe: se limpia para que el negocio pueda contratar de nuevo.
      await prisma.business.update({ where: { id: business.id }, data: { stripeCustomerId: null, stripeSubId: null, status: 'CANCELLED' } });
      res.status(409).json({ ok: false, error: 'La suscripción de este negocio ya no existe en el sistema de cobro. Elige un plan para contratar de nuevo.' });
      return;
    }
    res.json({ ok: true, url: session.url });
  } catch (error) {
    next(error);
  }
});

const statusOf = { active: 'ACTIVE', trialing: 'ACTIVE', past_due: 'PAST_DUE', unpaid: 'PAST_DUE', incomplete: 'INCOMPLETE', incomplete_expired: 'CANCELLED', canceled: 'CANCELLED', paused: 'PAST_DUE' };

// Lo que cambia en la suscripción de Stripe se refleja en el negocio.
async function applySubscription(subscription, businessId) {
  const items = subscription.items?.data || [];
  // El plan es el concepto cuyo precio corresponde a un plan; los demás son módulos.
  const item = items.find((candidate) => tierOfLookup(candidate.price?.lookup_key)) || items[0];
  const addons = [...new Set(items.map((candidate) => addonOfLookup(candidate.price?.lookup_key)).filter(Boolean))];
  // La fecha de corte vive en la suscripción o, en versiones nuevas de Stripe, en su primer concepto.
  const periodEnd = subscription.current_period_end || item?.current_period_end || null;
  const tier = tierOfLookup(item?.price?.lookup_key) || (TIERS.includes(subscription.metadata?.quadre_plan) ? subscription.metadata.quadre_plan : null);
  const where = businessId ? { id: businessId } : { stripeSubId: subscription.id };
  const business = await prisma.business.findFirst({ where });
  if (!business) return false;
  await prisma.business.update({
    where: { id: business.id },
    data: {
      stripeSubId: subscription.id,
      status: statusOf[subscription.status] || business.status,
      ...(tier ? { plan: tier } : {}),
      // Los módulos son los que trae la suscripción; al cancelarse se quedan sin efecto.
      ...(items.length ? { addons: ['canceled', 'incomplete_expired'].includes(subscription.status) ? [] : addons } : {}),
      ...(periodEnd ? { currentPeriodEnd: new Date(periodEnd * 1000) } : {}),
    },
  });
  return true;
}

// Stripe avisa aquí. Va con el cuerpo sin interpretar para poder comprobar la firma.
async function billingWebhook(req, res) {
  const client = stripe();
  if (!client || !process.env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ ok: false, error: 'Cobro no configurado' });
    return;
  }
  let event;
  try {
    event = client.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    res.status(400).json({ ok: false, error: 'Firma inválida' });
    return;
  }
  try {
    const object = event.data.object;
    // Suscripción que dejó de pagar en este aviso, si la hay.
    let left = null;
    if (event.type === 'checkout.session.completed' && object.mode === 'subscription' && object.subscription) {
      const subscription = await client.subscriptions.retrieve(String(object.subscription));
      const businessId = object.client_reference_id || object.metadata?.quadre_business;
      if (object.customer && businessId) await prisma.business.updateMany({ where: { id: businessId, stripeCustomerId: null }, data: { stripeCustomerId: String(object.customer) } });
      await applySubscription(subscription, businessId);
    } else if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
      await applySubscription(object, object.metadata?.quadre_business || null);
      if (['canceled', 'unpaid', 'incomplete_expired'].includes(object.status)) left = object.id;
    } else if (event.type === 'customer.subscription.deleted') {
      await prisma.business.updateMany({ where: { stripeSubId: object.id }, data: { status: 'CANCELLED', addons: [] } });
      left = object.id;
    } else if (event.type === 'invoice.payment_failed' && object.customer) {
      await prisma.business.updateMany({ where: { stripeCustomerId: String(object.customer), status: 'ACTIVE', stripeSubId: { not: null } }, data: { status: 'PAST_DUE' } });
    }
    if (left) {
      // El descuento de sucursal adicional depende de que otra pague completo: se revisa aparte para no tumbar el aviso.
      try {
        const gone = await prisma.business.findFirst({ where: { stripeSubId: left }, select: { id: true } });
        if (gone) await rebalanceBranches(client, gone.id);
      } catch (error) {
        console.error('No se pudo revisar el descuento de las otras sucursales:', error.message);
      }
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Aviso de Stripe sin aplicar:', error.message);
    res.status(500).json({ ok: false });
  }
}

module.exports = { billingRouter, billingWebhook, applySubscription, branchToCharge };
