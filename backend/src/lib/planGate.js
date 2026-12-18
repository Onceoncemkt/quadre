// Candados por plan: frena en el servidor las funciones que el plan del negocio no incluye.
// Solo actúa con QUADRE_CANDADOS=1; apagado, deja pasar todo.
const { prisma } = require('./prisma');
const { FEATURES, PLANS, gatesOn, allows } = require('./plans');

const WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];
// Cada regla dice qué función protege y cómo se llega al negocio desde la dirección.
const RULES = [
  { re: /^\/locations\/([^/]+)\/pos\/partners(\/|$)/, feature: 'socios', by: 'location' },
  { re: /^\/locations\/([^/]+)\/pos\/(card-balance|card-deposits)(\/|$)/, feature: 'tarjeta', by: 'location' },
  { re: /^\/locations\/([^/]+)\/pos\/sales-history$/, feature: 'historico', by: 'location' },
  { re: /^\/locations\/([^/]+)\/pos\/log$/, feature: 'bitacora', by: 'location' },
  { re: /^\/locations\/([^/]+)\/pos\/payroll\//, feature: 'nomina', by: 'location' },
  { re: /^\/businesses\/([^/]+)\/payroll-periods$/, feature: 'nomina', by: 'business' },
  { re: /^\/businesses\/([^/]+)\/pos\/(costing|recipes|supplies)(\/|$)/, feature: 'costeo', by: 'business' },
  { re: /^\/locations\/([^/]+)\/pos\/inventory(\/|$)/, feature: 'inventario', by: 'location' },
  { re: /^\/locations\/([^/]+)\/pos\/(envelopes|envelopes-fund)(\/|$)/, feature: 'sobres', by: 'location', methods: WRITE },
  { re: /^\/locations\/([^/]+)\/pos\/reservations$/, feature: 'reservaciones', by: 'location', methods: WRITE },
  { re: /^\/pos\/web\/([^/]+)\/reservations$/, feature: 'reservaciones', by: 'webKey' },
  { re: /^\/locations\/([^/]+)\/pos\/carta$/, feature: 'menuWeb', by: 'location', methods: WRITE },
  { re: /^\/businesses\/([^/]+)\/pos\/carta-photos\//, feature: 'menuWeb', by: 'business', methods: WRITE },
  { re: /^\/pos\/web\/([^/]+)\/orders$/, feature: 'menuWeb', by: 'webKey' },
  { re: /^\/locations\/([^/]+)\/pos\/web-key$/, feature: 'menuWeb', by: 'location', methods: WRITE },
  { re: /^\/pos\/stations\/([^/]+)\/tickets$/, feature: 'monitor', by: 'station' },
  { re: /^\/pos\/customers\/([^/]+)\/history$/, feature: 'clientes', by: 'customer' },
  { re: /^\/locations\/([^/]+)\/pos\/suppliers(\/|$)/, feature: 'proveedores', by: 'location', methods: WRITE },
  { re: /^\/locations\/([^/]+)\/pos\/fiscal(\/|$)/, feature: 'facturacion', by: 'location', methods: WRITE },
];

async function businessOf(by, value) {
  if (by === 'business') return prisma.business.findUnique({ where: { id: value } });
  let location = null;
  if (by === 'location') location = await prisma.location.findUnique({ where: { id: value }, include: { business: true } });
  if (by === 'webKey') location = await prisma.location.findUnique({ where: { webOrderKey: value }, include: { business: true } });
  if (by === 'terminal') location = await prisma.location.findUnique({ where: { posCode: value }, include: { business: true } });
  if (by === 'station') {
    const station = await prisma.posStation.findUnique({ where: { id: value }, include: { location: { include: { business: true } } } });
    location = station ? station.location : null;
  }
  if (by === 'customer') {
    const customer = await prisma.posCustomer.findUnique({ where: { id: value }, include: { business: true } });
    return customer ? customer.business : null;
  }
  return location ? location.business : null;
}

async function planGate(req, res, next) {
  if (!gatesOn() || req.method === 'OPTIONS') return next();
  const rule = RULES.find((item) => (!item.methods || item.methods.includes(req.method)) && item.re.test(req.path));
  if (!rule) return next();
  try {
    const business = await businessOf(rule.by, decodeURIComponent(rule.re.exec(req.path)[1]));
    // Si no se encuentra, la ruta contestará su propio error.
    if (!business || allows(business, rule.feature)) return next();
    const plan = PLANS[FEATURES[rule.feature]].name;
    return res.status(402).json({ ok: false, code: 'PLAN', feature: rule.feature, plan, error: `Esta función está disponible desde el plan ${plan}.` });
  } catch (error) {
    // Una falla al revisar el plan no debe parar la operación.
    console.error('No se pudo revisar el plan', error);
    return next();
  }
}

module.exports = { planGate, RULES };
