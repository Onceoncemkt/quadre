// Planes de Quadre. En la base se guardan como BASICO, PRO y TOTAL; al cliente se le muestran
// con su nombre comercial. Precios en pesos al mes, sin IVA, por sucursal.
const PLANS = {
  BASICO: {
    tier: 'BASICO',
    name: 'Comanda',
    list: 390,
    launch: 249,
    tagline: 'Para mostrador, cafetería y local pequeño.',
    features: ['Caja, turnos y corte', 'Mesas con mapa del salón', 'Meseros con PIN desde su celular', 'Comandas impresas por estación', 'Cuentas separadas, abonos y propinas', 'Para llevar y a domicilio', 'Descuentos y cortesías con autorización', 'Encuestas en cada cuenta'],
  },
  PRO: {
    tier: 'PRO',
    name: 'Salón',
    list: 690,
    launch: 449,
    tagline: 'Para restaurantes con meseros.',
    features: ['Todo lo de Comanda', 'Monitor de cocina y barra', 'Reservaciones y pedidos programados', 'Clientes y proveedores', 'Menú en línea con pedidos', 'Recetas, costeo e inventario', 'Facturación electrónica con 100 folios al mes'],
  },
  TOTAL: {
    tier: 'TOTAL',
    name: 'Dueño',
    list: 1090,
    launch: 699,
    tagline: 'Para llevar el control completo del dinero.',
    features: ['Todo lo de Salón', 'Sobres y saldo de tarjeta', 'Cuentas con socios', 'Nómina con checador', 'Bitácora y alertas', 'Histórico de ventas', 'Facturación electrónica con 300 folios al mes'],
  },
};
const TIERS = Object.keys(PLANS);
const IVA = 16;
const TRIAL_DAYS = 14;
// Descuento permanente para cada sucursal adicional de un dueño que ya paga otra.
const BRANCH_DISCOUNT = 20;
// Precio de lanzamiento activo salvo que se apague con QUADRE_PRECIO_LANZAMIENTO=0.
const launchOn = () => process.env.QUADRE_PRECIO_LANZAMIENTO !== '0';
const priceOf = (tier) => (launchOn() ? PLANS[tier].launch : PLANS[tier].list);
// Pago anual: se cobran 10 meses y se usan 12.
const YEAR_MONTHS = 10;
const CYCLES = ['MES', 'ANUAL'];
const yearlyOf = (tier) => priceOf(tier) * YEAR_MONTHS;
// Cada precio de Stripe se reconoce por esta clave, así no hay que copiar identificadores a mano.
const lookupKey = (tier, cycle = 'MES') => (cycle === 'ANUAL' ? `quadre_${tier.toLowerCase()}_anual_mxn_${yearlyOf(tier)}` : `quadre_${tier.toLowerCase()}_mxn_${priceOf(tier)}`);
const tierOfLookup = (key) => TIERS.find((tier) => String(key || '').startsWith(`quadre_${tier.toLowerCase()}_`)) || null;

function catalog() {
  return TIERS.map((tier) => ({ tier, name: PLANS[tier].name, tagline: PLANS[tier].tagline, features: PLANS[tier].features, list: PLANS[tier].list, price: priceOf(tier), yearly: yearlyOf(tier), launch: launchOn() }));
}

// Desde qué plan está cada función. Lo que no aparece aquí viene en todos.
const FEATURES = {
  monitor: 'PRO',
  reservaciones: 'PRO',
  clientes: 'PRO',
  proveedores: 'PRO',
  menuWeb: 'PRO',
  facturacion: 'PRO',
  costeo: 'PRO',
  inventario: 'PRO',
  sobres: 'TOTAL',
  tarjeta: 'TOTAL',
  socios: 'TOTAL',
  nomina: 'TOTAL',
  bitacora: 'TOTAL',
  historico: 'TOTAL',
};
// Los candados se encienden a propósito, cuando las cuentas propias ya tienen su plan marcado.
const gatesOn = () => process.env.QUADRE_CANDADOS === '1';
// El plan que cuenta para los candados: durante la prueba se usa todo.
function effectiveTier(business, now = new Date()) {
  if (!gatesOn()) return 'TOTAL';
  if (business.status === 'TRIAL' && business.trialEndsAt && new Date(business.trialEndsAt).getTime() > now.getTime()) return 'TOTAL';
  return TIERS.includes(business.plan) ? business.plan : 'BASICO';
}
const allows = (business, feature) => !FEATURES[feature] || TIERS.indexOf(effectiveTier(business)) >= TIERS.indexOf(FEATURES[feature]);
// Funciones que este negocio no tiene, con el nombre del plan que las incluye.
function lockedFor(business) {
  const locked = {};
  Object.keys(FEATURES).forEach((feature) => {
    if (!allows(business, feature)) locked[feature] = PLANS[FEATURES[feature]].name;
  });
  return locked;
}

// Días de gracia después de vencido el periodo pagado, mientras se reintenta el cobro.
const GRACE_DAYS = 5;

// Estado de la cuenta de un negocio: si puede operar y por qué.
function billingState(business, now = new Date()) {
  const day = 86400000;
  const trialEnd = business.trialEndsAt ? new Date(business.trialEndsAt).getTime() : 0;
  const periodEnd = business.currentPeriodEnd ? new Date(business.currentPeriodEnd).getTime() : 0;
  let allowed = false;
  let reason = 'VENCIDA';
  let daysLeft = null;
  if (business.status === 'TRIAL') {
    allowed = trialEnd > now.getTime();
    reason = allowed ? 'PRUEBA' : 'PRUEBA_VENCIDA';
    daysLeft = Math.max(0, Math.ceil((trialEnd - now.getTime()) / day));
  } else if (business.status === 'ACTIVE') {
    // Sin fecha de corte: cuenta de cortesía sin límite.
    allowed = !periodEnd || periodEnd + GRACE_DAYS * day > now.getTime();
    reason = allowed ? (business.stripeSubId ? 'ACTIVA' : 'CORTESIA') : 'VENCIDA';
    daysLeft = periodEnd ? Math.max(0, Math.ceil((periodEnd - now.getTime()) / day)) : null;
  } else if (business.status === 'PAST_DUE') {
    allowed = periodEnd + GRACE_DAYS * day > now.getTime();
    reason = 'PAGO_PENDIENTE';
  } else if (business.status === 'INCOMPLETE') {
    allowed = trialEnd > now.getTime();
    reason = 'PAGO_INCOMPLETO';
  } else {
    reason = 'CANCELADA';
  }
  return { allowed, reason, daysLeft };
}

module.exports = {
  FEATURES, gatesOn, effectiveTier, allows, lockedFor, PLANS, TIERS, IVA, TRIAL_DAYS, BRANCH_DISCOUNT, catalog, priceOf, yearlyOf, CYCLES, lookupKey, tierOfLookup, billingState, launchOn };
