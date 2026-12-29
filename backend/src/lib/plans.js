// Planes de Quadre. En la base se guardan como BASICO, PRO y TOTAL; al cliente se le muestran
// con su nombre comercial. Precios en pesos al mes, sin IVA, por sucursal.
const PLANS = {
  BASICO: {
    tier: 'BASICO',
    name: 'Comanda',
    list: 390,
    launch: 249,
    tagline: 'Para mostrador, cafetería y local pequeño.',
    features: ['Caja, turnos y corte', 'Mesas con mapa del salón', 'Meseros con PIN desde su celular', 'Comandas impresas por estación', 'Cuentas separadas, abonos y propinas', 'Para llevar y a domicilio', 'Descuentos y cortesías con autorización', 'Inventario con recetas', 'Encuestas en cada cuenta'],
    // Cada función con lo que le resuelve al restaurante.
    details: [{ name: 'Corte de caja guiado', text: 'Te dice cuánto efectivo debe haber y si la caja cuadró, turno por turno.' }, { name: 'Tu salón en pantalla', text: 'Ves qué mesa está libre, cuál sigue abierta y cuál ya pidió la cuenta.' }, { name: 'Meseros desde su celular', text: 'Toman la orden en la mesa con su PIN y llega sola a cocina y barra.' }, { name: 'Comandas por estación', text: 'Cada platillo se imprime donde se prepara: cocina, barra o parrilla.' }, { name: 'Cuentas por persona', text: 'Cada quien paga lo suyo, con abonos, pago mixto y propina.' }, { name: 'Para llevar y a domicilio', text: 'Los pedidos de mostrador y de reparto entran a la misma caja.' }, { name: 'Descuentos con autorización', text: 'Solo quien tú decides puede dar un descuento o una cortesía.' }, { name: 'Inventario que se descuenta solo', text: 'Cada venta baja tus insumos según la receta y te avisa cuando algo está por acabarse.' }, { name: 'Encuestas en el ticket', text: 'Tu cliente califica desde su celular y ves cómo atiende cada mesero.' }],
  },
  PRO: {
    tier: 'PRO',
    name: 'Salón',
    list: 690,
    launch: 449,
    tagline: 'Para restaurantes con meseros.',
    features: ['Todo lo de Comanda', 'Monitor de cocina y barra', 'Reservaciones y pedidos programados', 'Clientes y proveedores', 'Carta en línea con pedidos', 'Costo y margen de cada platillo', 'Facturación electrónica con 100 folios al mes'],
    // Cada función con lo que le resuelve al restaurante.
    details: [{ name: 'Todo lo de Comanda', text: 'Y además:' }, { name: 'Pantalla de cocina y barra', text: 'Los pedidos aparecen al momento y se marcan listos, sin gritos ni papelitos.' }, { name: 'Reservaciones y pedidos programados', text: 'Apartas la mesa y dejas listo el pedido de otro día.' }, { name: 'Carta en línea con pedidos', text: 'Tu menú en una página con tu nombre: tu cliente pide desde su celular y el pedido cae en tu caja.' }, { name: 'Costo y margen de cada platillo', text: 'Con la receta sabes cuánto te cuesta y cuánto te deja lo que vendes.' }, { name: 'Clientes y proveedores', text: 'Los datos de tus clientes a la mano y cada gasto ligado a su proveedor.' }, { name: 'Facturación electrónica', text: 'Tu cliente se factura solo con el QR de su ticket. 100 folios al mes.' }],
  },
  TOTAL: {
    tier: 'TOTAL',
    name: 'Dueño',
    list: 1090,
    launch: 699,
    tagline: 'Para llevar el control completo del dinero.',
    features: ['Todo lo de Salón', 'Sobres y saldo de tarjeta', 'Cuentas con socios', 'Nómina con checador', 'Bitácora y alertas', 'Histórico de ventas', 'Facturación electrónica con 300 folios al mes'],
    // Cada función con lo que le resuelve al restaurante.
    details: [{ name: 'Todo lo de Salón', text: 'Y además:' }, { name: 'Sobres para renta, luz y nómina', text: 'Apartas un poco cada noche y llegas a fin de mes con el dinero listo.' }, { name: 'Saldo de tarjeta', text: 'Sabes cuánto de lo cobrado con tarjeta ya te depositaron y cuánto se fue en comisiones.' }, { name: 'Cuentas con socios', text: 'Lo que cada socio puso y retiró, claro y al día.' }, { name: 'Nómina con checador', text: 'Subes el archivo de tu reloj y salen horas, retardos y lo que toca pagar.' }, { name: 'Bitácora y alertas', text: 'Cada cancelación, descuento, cortesía y reimpresión, con quién la hizo y a qué hora.' }, { name: 'Histórico año contra año', text: 'Comparas cada mes con el mismo del año pasado y ves si vas creciendo.' }, { name: 'Facturación electrónica', text: 'Tu cliente se factura solo con el QR de su ticket. 300 folios al mes.' }],
  },
};
const TIERS = Object.keys(PLANS);
const IVA = 16;
const TRIAL_DAYS = 14;
// Descuento permanente para cada sucursal adicional de un dueño que ya paga otra.
const BRANCH_DISCOUNT = 20;
// Precio de lanzamiento: para quien contrate antes del 1 de marzo de 2027 (hora de México). Quien ya contrató conserva su precio.
// Se apaga antes con QUADRE_PRECIO_LANZAMIENTO=0 y la fecha se mueve con QUADRE_LANZAMIENTO_HASTA.
const launchUntil = () => new Date(process.env.QUADRE_LANZAMIENTO_HASTA || '2027-03-01T06:00:00Z');
const launchOn = () => process.env.QUADRE_PRECIO_LANZAMIENTO !== '0' && Date.now() < launchUntil().getTime();
const priceOf = (tier) => (launchOn() ? PLANS[tier].launch : PLANS[tier].list);
// Pago anual: se cobran 10 meses y se usan 12.
const YEAR_MONTHS = 10;
const CYCLES = ['MES', 'ANUAL'];
const yearlyOf = (tier) => priceOf(tier) * YEAR_MONTHS;
// Cada precio de Stripe se reconoce por esta clave, así no hay que copiar identificadores a mano.
const lookupKey = (tier, cycle = 'MES') => (cycle === 'ANUAL' ? `quadre_${tier.toLowerCase()}_anual_mxn_${yearlyOf(tier)}` : `quadre_${tier.toLowerCase()}_mxn_${priceOf(tier)}`);
const tierOfLookup = (key) => TIERS.find((tier) => String(key || '').startsWith(`quadre_${tier.toLowerCase()}_`)) || null;

function catalog() {
  return TIERS.map((tier) => ({ tier, name: PLANS[tier].name, tagline: PLANS[tier].tagline, features: PLANS[tier].features, details: PLANS[tier].details, list: PLANS[tier].list, price: priceOf(tier), yearly: yearlyOf(tier), launch: launchOn(), launchUntil: launchOn() ? launchUntil().toISOString() : null }));
}

// Módulos que se contratan aparte del plan, en pesos al mes sin IVA. Cada uno dice en qué planes
// se ofrece, qué función abre y cuántos folios de factura suma al mes.
const ADDONS = {
  FACTURACION: { id: 'FACTURACION', name: 'Facturación electrónica', price: 99, tiers: ['BASICO'], feature: 'facturacion', folios: 50, text: 'Tu cliente se factura solo con el QR de su ticket. 50 folios al mes.' },
  MONITOR: { id: 'MONITOR', name: 'Pantalla de cocina y barra', price: 99, tiers: ['BASICO'], feature: 'monitor', folios: 0, text: 'Los pedidos aparecen al momento en cocina y barra y se marcan listos.' },
  CARTA: { id: 'CARTA', name: 'Carta en línea con pedidos', price: 99, tiers: ['BASICO'], feature: 'menuWeb', folios: 0, text: 'Tu menú en una página con tu nombre: tu cliente pide desde su celular y el pedido cae en tu caja.' },
  FOLIOS: { id: 'FOLIOS', name: '100 folios más', price: 99, tiers: ['PRO', 'TOTAL'], feature: null, folios: 100, text: '100 facturas más cada mes, además de las de tu plan.' },
};
const ADDON_IDS = Object.keys(ADDONS);
const addonAmount = (id, cycle = 'MES') => ADDONS[id].price * (cycle === 'ANUAL' ? YEAR_MONTHS : 1);
const addonKey = (id, cycle = 'MES') => `quadre_modulo_${id.toLowerCase()}_${cycle === 'ANUAL' ? 'anual_' : ''}mxn_${addonAmount(id, cycle)}`;
const addonOfLookup = (key) => ADDON_IDS.find((id) => String(key || '').startsWith(`quadre_modulo_${id.toLowerCase()}_`)) || null;
const addonsOf = (business) => (Array.isArray(business?.addons) ? business.addons.filter((id) => ADDONS[id]) : []);
// Folios de factura que suman al mes los módulos contratados.
const addonFolios = (business) => addonsOf(business).reduce((sum, id) => sum + ADDONS[id].folios, 0);
// Módulos que este negocio puede ver: los de su plan y los que ya tiene.
function addonsFor(business) {
  const active = addonsOf(business);
  return ADDON_IDS.filter((id) => ADDONS[id].tiers.includes(business.plan) || active.includes(id)).map((id) => ({ id, name: ADDONS[id].name, text: ADDONS[id].text, price: ADDONS[id].price, active: active.includes(id) }));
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
  // El inventario va en todos los planes, con sus insumos y recetas; el costo y el margen, desde Salón.
  inventario: 'BASICO',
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
const allows = (business, feature) => !FEATURES[feature] || TIERS.indexOf(effectiveTier(business)) >= TIERS.indexOf(FEATURES[feature]) || addonsOf(business).some((id) => ADDONS[id].feature === feature);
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
  FEATURES, gatesOn, effectiveTier, allows, lockedFor, PLANS, TIERS, IVA, TRIAL_DAYS, BRANCH_DISCOUNT, catalog, priceOf, yearlyOf, CYCLES, lookupKey, ADDONS, ADDON_IDS, addonAmount, addonKey, addonOfLookup, addonsOf, addonFolios, addonsFor, tierOfLookup, billingState, launchOn };
