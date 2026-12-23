// ============================================================
// PUNTO DE VENTA — FASE 1
// Configuración (sala, estaciones, menú), órdenes, monitores de
// producción y cobro. Los montos se calculan en centavos enteros.
// ============================================================
const crypto = require('crypto');
const express = require('express');
const { Router } = express;
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { matchWebProduct } = require('../lib/webMatch');
const { verifyAuthToken } = require('../lib/auth');
const { sessionRevoked, REVOKED } = require('../lib/sessions');
const { kitchenTicket, billTicket, testTicket, webOrderTicket, turnTicket } = require('../lib/escpos');
const invoicing = require('../lib/invoicing');

const posRouter = Router();
const managerRoles = ['OWNER', 'ADMIN', 'MANAGER'];
// Armar el negocio (menú y precios, estaciones, impresoras, enlaces, reglas de dinero) es de
// dueños y administradores. La gerencia opera: turno, ventas, sobres, tarjeta, nómina y mapa.
const setupRoles = ['OWNER', 'ADMIN'];
const setupOnly = 'Esto lo configura un dueño o administrador';
const openOrderStatuses = ['ABIERTA', 'PIDIO_CUENTA'];
const id = z.string().trim().min(1);

const areaSchema = z.object({ name: z.string().trim().min(1), sortOrder: z.coerce.number().int().optional() });
const tableSchema = z.object({
  name: z.string().trim().min(1),
  shape: z.enum(['CUADRADA', 'REDONDA', 'RECTANGULAR', 'RECTANGULAR_VERTICAL']).optional(),
  posX: z.coerce.number().int().min(0).max(3000).optional(),
  posY: z.coerce.number().int().min(0).max(1800).optional(),
  seats: z.coerce.number().int().min(1).max(99).optional(),
  sortOrder: z.coerce.number().int().optional(),
});
const areaPatchSchema = z.object({ name: z.string().trim().min(1) });
const tablePatchSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    seats: z.coerce.number().int().min(1).max(99).optional(),
    shape: z.enum(['CUADRADA', 'REDONDA', 'RECTANGULAR', 'RECTANGULAR_VERTICAL']).optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'Debes enviar al menos un campo' });
const layoutSchema = z.object({
  tables: z
    .array(
      z.object({
        id,
        posX: z.coerce.number().int().min(0).max(3000),
        posY: z.coerce.number().int().min(0).max(1800),
      }),
    )
    .min(1),
});
const stationSchema = z
  .object({
    name: z.string().trim().min(1),
    kind: z.enum(['PRODUCCION', 'DESPACHO']).optional(),
    warnAfterMin: z.coerce.number().int().min(1).max(240).optional(),
    lateAfterMin: z.coerce.number().int().min(1).max(240).optional(),
    sortOrder: z.coerce.number().int().optional(),
    categoryIds: z.array(id).optional(),
  })
  .refine((d) => (d.warnAfterMin ?? 10) < (d.lateAfterMin ?? 15), {
    message: 'warnAfterMin debe ser menor que lateAfterMin',
  });
const categorySchema = z.object({ name: z.string().trim().min(1), sortOrder: z.coerce.number().int().optional() });
const productSchema = z.object({
  categoryId: id,
  name: z.string().trim().min(1),
  price: z.coerce.number().min(0),
  sku: z.string().trim().min(1).optional(),
  sortOrder: z.coerce.number().int().optional(),
  modifierGroupIds: z.array(id).optional(),
  days: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
});
const modifierGroupSchema = z
  .object({
    name: z.string().trim().min(1),
    minSelect: z.coerce.number().int().min(0).optional(),
    maxSelect: z.coerce.number().int().min(1).optional(),
    options: z
      .array(z.object({ name: z.string().trim().min(1), priceDelta: z.coerce.number().optional() }))
      .min(1),
  })
  .refine((d) => (d.minSelect ?? 0) <= (d.maxSelect ?? 1), { message: 'minSelect no puede ser mayor que maxSelect' });
const atLeastOne = { message: 'Debes enviar al menos un campo' };
const categoryPatchSchema = z
  .object({ name: z.string().trim().min(1).optional(), sortOrder: z.coerce.number().int().optional(), active: z.boolean().optional() })
  .refine((data) => Object.keys(data).length > 0, atLeastOne);
const productPatchSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    price: z.coerce.number().min(0).optional(),
    categoryId: id.optional(),
    active: z.boolean().optional(),
    modifierGroupIds: z.array(id).max(30).optional(),
    days: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, atLeastOne);
const modifierGroupEditSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    minSelect: z.coerce.number().int().min(0).max(20),
    maxSelect: z.coerce.number().int().min(1).max(20),
    options: z
      .array(z.object({ id: id.optional(), name: z.string().trim().min(1).max(80), priceDelta: z.coerce.number().min(0).max(100000).optional() }))
      .min(1)
      .max(60),
  })
  .refine((d) => d.minSelect <= d.maxSelect, { message: 'El mínimo no puede ser mayor que el máximo' })
  .refine((d) => d.minSelect <= d.options.length, { message: 'El mínimo no puede ser mayor que el número de opciones' });
const stationPatchSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    warnAfterMin: z.coerce.number().int().min(1).max(240).optional(),
    lateAfterMin: z.coerce.number().int().min(1).max(240).optional(),
    active: z.boolean().optional(),
    categoryIds: z.array(id).optional(),
    printerId: id.nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, atLeastOne);
const orderSchema = z.object({
  tableId: id.optional(),
  type: z.enum(['MESA', 'MOSTRADOR', 'PARA_LLEVAR', 'ENTREGA', 'EMPLEADO', 'CUENTA']).optional(),
  accountId: id.optional(),
  employeeId: id.optional(),
  channel: z.enum(['PISO', 'RAPPI', 'UBER_EATS', 'DIDI_FOOD', 'EVENTO', 'OTRO']).optional(),
  guests: z.coerce.number().int().min(1).max(99).optional(),
  separate: z.boolean().optional(),
  customerName: z.string().trim().min(1).optional(),
  customerPhone: z.string().trim().max(30).optional(),
  customerAddress: z.string().trim().max(300).optional(),
  externalRef: z.string().trim().min(1).optional(),
  notes: z.string().trim().min(1).optional(),
  scheduledAt: z.string().datetime().optional(),
});
const addItemsSchema = z.object({
  items: z
    .array(
      z.object({
        productId: id,
        quantity: z.coerce.number().int().min(1).max(99).optional(),
        course: z.coerce.number().int().min(1).max(9).optional(),
        notes: z.string().trim().min(1).optional(),
        seat: z.coerce.number().int().min(1).max(99).optional(),
        modifierOptionIds: z.array(id).optional(),
      }),
    )
    .min(1),
});
const cancelSchema = z.object({ reason: z.string().trim().min(1) });
const moveSchema = z.object({ tableId: id });
const moveItemsSchema = z.object({ tableId: id, itemIds: z.array(id).min(1).max(80) });
const deliveredSchema = z.object({ itemIds: z.array(id).max(80).optional() });
const itemNoteSchema = z
  .object({ notes: z.string().trim().max(200).optional(), course: z.coerce.number().int().min(1).max(3).optional() })
  .refine((value) => value.notes !== undefined || value.course !== undefined, atLeastOne);
const sendSchema = z.object({ course: z.coerce.number().int().min(1).max(3).optional() });
const courseNames = { 1: 'Entrada', 2: 'Fuerte', 3: 'Postre' };
const paySchema = z.object({
  discount: z.coerce.number().min(0).optional(),
  // Todo descuento lleva su motivo. Cortesía = la cuenta completa sin cobro.
  discountReason: z.string().trim().max(200).optional(),
  courtesy: z.boolean().optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'APP', 'OTRO']),
        amount: z.coerce.number().positive(),
        tip: z.coerce.number().min(0).optional(),
        moneyAccountId: id.optional(),
        reference: z.string().trim().min(1).optional(),
      }),
    )
    // Sin pagos solo cuando no queda nada por cobrar (una cortesía).
    .max(12),
});

const pin = z.string().regex(/^\d{4}$/, 'El PIN son 4 dígitos');
// Área de cada persona del equipo. Gerente y Administración autorizan
// descuentos y cancelaciones con su PIN; las demás no.
const staffAreas = ['Mesas', 'Cocina', 'Barra', 'Gerente', 'Administración'];
const managerAreas = ['Gerente', 'Administración'];
// El PIN es opcional: quien no usa la tablet (cocina, barra) se da de alta sin él.
const staffCreateSchema = z.object({ name: z.string().trim().min(1), pin: pin.optional(), posManager: z.boolean().optional(), position: z.string().trim().min(1).optional(), canCharge: z.boolean().optional() });
const staffPatchSchema = z
  .object({ pin: z.union([pin, z.null()]).optional(), posManager: z.boolean().optional(), position: z.enum(staffAreas).optional(), houseAccount: z.boolean().optional(), canCharge: z.boolean().optional() })
  .refine((data) => Object.keys(data).length > 0, { message: 'Debes enviar al menos un campo' });
const staffLoginSchema = z.object({ pin });

// Cuentas que duran la semana y llevan la regla del 50%: las de empleado y las comunes.
const tabTypes = ['EMPLEADO', 'CUENTA'];
const toCents = (value) => Math.round(Number(value || 0) * 100);
const fromCents = (cents) => (cents / 100).toFixed(2);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Envuelve un handler: valida errores de negocio y de zod con el formato del proyecto.
function handler(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ ok: false, error: error.message });
        return;
      }
      if (error instanceof z.ZodError) {
        res.status(400).json({ ok: false, error: 'Datos inválidos', details: error.flatten() });
        return;
      }
      if (error && error.code === 'P2025') {
        res.status(409).json({ ok: false, error: 'El registro cambió o ya no está disponible; vuelve a cargar' });
        return;
      }
      if (error && error.code === 'P2002') {
        res.status(409).json({ ok: false, error: 'Ya existe un registro con ese nombre' });
        return;
      }
      next(error);
    }
  };
}

// Entrada al punto de venta por dos caminos: la sesión de una cuenta de
// Quadre, o el pase de un empleado que entró solo con su PIN desde el enlace
// para meseros. En el segundo caso req.userId es un objeto con sus datos.
const isStaffSession = (actor) => Boolean(actor) && typeof actor === 'object';
const accountId = (req) => (typeof req.userId === 'string' ? req.userId : null);

function posAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ ok: false, error: 'Token Bearer requerido' });
    return;
  }
  try {
    const payload = verifyAuthToken(token);
    if (payload && payload.userId) {
      sessionRevoked(payload)
        .then((revoked) => {
          if (revoked) {
            res.status(401).json(REVOKED);
            return;
          }
          req.userId = payload.userId;
          next();
        })
        .catch(next);
      return;
    }
  } catch (_error) {
    // No es de cuenta; puede ser el pase de un empleado.
  }
  try {
    const payload = jwt.verify(token, staffSecret());
    req.userId = { staffId: payload.staffId, businessId: payload.businessId, locationId: payload.locationId || null };
    next();
  } catch (_error) {
    res.status(401).json({ ok: false, error: 'Tu sesión venció. Vuelve a escribir tu PIN.' });
  }
}

async function activeStaff(staffId, businessId) {
  return prisma.employee.findFirst({
    where: { id: staffId, businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
    select: { id: true, name: true, posManager: true, posCanCharge: true },
  });
}

async function requireBusinessAccess(userId, businessId, roles = []) {
  if (isStaffSession(userId)) {
    if (userId.businessId !== businessId) throw new HttpError(403, 'No autorizado para esta acción');
    const employee = await activeStaff(userId.staffId, businessId);
    if (!employee) throw new HttpError(401, 'Tu PIN ya no es válido. Vuelve a escribirlo.');
    // Quien entra con PIN nunca administra, aunque sea gerente de piso: ser
    // gerente da acceso a todas las mesas, descuentos y cancelaciones, no a
    // ventas, corte ni configuración.
    const role = 'STAFF';
    if (roles.length && !roles.includes(role)) throw new HttpError(403, 'No autorizado para esta acción');
    return { role, locationId: userId.locationId };
  }
  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId, businessId } },
  });
  if (!membership || (roles.length && !roles.includes(membership.role))) {
    throw new HttpError(403, 'No autorizado para esta acción');
  }
  return membership;
}

// Valida que el usuario pertenezca al negocio de la sucursal y, si su
// membresía está limitada a una sucursal, que sea esta.
async function requireLocationAccess(userId, locationId, roles = []) {
  const location = await prisma.location.findUnique({ where: { id: locationId } });
  if (!location) throw new HttpError(404, 'Sucursal no encontrada');
  const membership = await requireBusinessAccess(userId, location.businessId, roles);
  if (membership.locationId && membership.locationId !== locationId) {
    throw new HttpError(403, 'No autorizado para esta sucursal');
  }
  return { location, membership };
}

// ---------- Personal del punto de venta ----------
// El PIN identifica a quien usa la tablet. Va en el encabezado X-Pos-Staff
// como un pase firmado de un turno; la sesión de la cuenta sigue siendo la
// del dispositivo.
const staffSecret = () => `${process.env.JWT_SECRET || 'change-me'}:pos-staff`;
const signStaff = (employee, locationId) =>
  jwt.sign({ staffId: employee.id, businessId: employee.businessId, ...(locationId ? { locationId } : {}) }, staffSecret(), { expiresIn: '16h' });

async function staffFrom(req, businessId) {
  if (isStaffSession(req.userId)) {
    if (req.userId.businessId !== businessId) return null;
    const employee = await activeStaff(req.userId.staffId, businessId);
    if (!employee) throw new HttpError(401, 'Tu PIN ya no es válido. Vuelve a escribirlo.');
    return employee;
  }
  const raw = req.headers['x-pos-staff'];
  if (!raw) return null;
  let payload;
  try {
    payload = jwt.verify(String(raw), staffSecret());
  } catch (_error) {
    throw new HttpError(401, 'Tu PIN expiró. Vuelve a escribirlo.');
  }
  const employee = await prisma.employee.findFirst({
    where: { id: payload.staffId, businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
    select: { id: true, name: true, posManager: true, posCanCharge: true },
  });
  if (!employee) throw new HttpError(401, 'Tu PIN ya no es válido. Vuelve a escribirlo.');
  return employee;
}

// Quién puede autorizar: si hay alguien identificado con PIN, manda su
// permiso; si no, el rol de la cuenta.
async function requireAuthorizer(req, location, membership) {
  const staff = await staffFrom(req, location.businessId);
  const allowed = staff ? staff.posManager : managerRoles.includes(membership.role);
  if (!allowed) throw new HttpError(403, 'Requiere autorización de un gerente');
  return staff;
}

// ---------- Turno ----------
const turnMethodLabels = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', APP: 'App', OTRO: 'Otro' };
const openTurnOf = (locationId) => prisma.posTurn.findFirst({ where: { locationId, closedAt: null }, orderBy: { openedAt: 'desc' } });

// Toda venta cae en un turno: sin turno abierto no se abren cuentas ni se cobra.
async function requireOpenTurn(locationId) {
  const turn = await openTurnOf(locationId);
  if (!turn) throw new HttpError(409, 'No hay turno abierto. Pídele a un gerente que abra el turno.');
  return turn;
}

// Día de operación en México: cambia a las 5 a.m., para que la madrugada siga
// contando como la noche anterior.
const operatingDay = (value) => new Date(new Date(value).getTime() - 11 * 60 * 60 * 1000).toISOString().slice(0, 10);
const turnIsStale = (turn) => operatingDay(turn.openedAt) !== operatingDay(Date.now());

// Para abrir cuentas nuevas el turno tiene que ser de hoy. Cobrar y cerrar sí se puede con el de ayer.
async function requireFreshTurn(locationId) {
  const turn = await requireOpenTurn(locationId);
  if (turnIsStale(turn)) throw new HttpError(409, 'El turno abierto es de un día anterior. Ciérralo y abre el de hoy para poder abrir cuentas nuevas.');
  return turn;
}

// Nombre de quien hace algo: el del PIN o, sin PIN, el de la cuenta.
async function actorName(req, staff) {
  if (staff) return staff.name;
  const id = accountId(req);
  const user = id ? await prisma.user.findUnique({ where: { id }, select: { name: true } }) : null;
  return user ? user.name : 'Administración';
}

// Bitácora. Nunca debe tumbar la operación: si falla, solo se avisa en el registro.
async function audit(req, location, action, detail, extra = {}) {
  try {
    const staff = await staffFrom(req, location.businessId);
    await prisma.posLog.create({ data: { locationId: location.id, byName: await actorName(req, staff), action, detail: String(detail).slice(0, 400), ...extra } });
  } catch (error) {
    console.error('No se pudo escribir en la bitácora', error);
  }
}

// Separa los descuentos de unas cuentas cobradas por tipo.
function discountBreakdown(orders) {
  const groups = new Map();
  orders.forEach((order) => {
    const amount = toCents(order.discount);
    if (amount <= 0) return;
    let key = 'given';
    let label = 'Descuentos autorizados';
    if (order.type === 'EMPLEADO' && order.houseAccount) {
      key = 'house';
      label = 'Cuentas de la casa (100%)';
    } else if (order.type === 'EMPLEADO') {
      key = 'staff';
      label = 'Descuento de empleados';
    } else if (order.type === 'CUENTA') {
      const name = order.account ? order.account.name : 'Cuenta común';
      key = `account:${name}`;
      label = `Descuento de ${name}`;
    } else if (order.discountKind === 'CORTESIA') {
      key = 'courtesy';
      label = 'Cortesías';
    }
    const group = groups.get(key) || { kind: key, label, count: 0, amount: 0, base: 0 };
    group.count += 1;
    group.amount += amount;
    group.base += toCents(order.subtotal);
    groups.set(key, group);
  });
  const order = ['given', 'courtesy', 'staff', 'house'];
  return [...groups.values()]
    .sort((a, b) => (order.indexOf(a.kind) === -1 ? 9 : order.indexOf(a.kind)) - (order.indexOf(b.kind) === -1 ? 9 : order.indexOf(b.kind)) || a.label.localeCompare(b.label))
    .map((group) => ({ kind: group.kind, label: group.label, count: group.count, amount: fromCents(group.amount), consumed: fromCents(group.base), percent: group.base > 0 ? Math.round((group.amount / group.base) * 100) : null }));
}

// Lo cobrado desde que abrió el turno y el efectivo que debe haber en caja.
// Las propinas se cuentan aparte: no forman parte del efectivo esperado.
// Pedidos programados: mientras su día no llega, no cuentan como cuenta abierta del turno ni salen a cocina.
const scheduledAhead = (order) => Boolean(order.scheduledAt && new Date(order.scheduledAt).getTime() >= mexicoDayRange(mexicoToday()).end.getTime());
const notScheduledAhead = () => ({ OR: [{ scheduledAt: null }, { scheduledAt: { lt: mexicoDayRange(mexicoToday()).end } }] });
const scheduleLabel = (value) => new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' }).format(new Date(value));

async function turnSummary(turn, until = new Date()) {
  const during = { gte: turn.openedAt, lt: until };
  const [payments, paidOrders, cancelled, expenses, openOrders, withdrawals, deposits] = await Promise.all([
    prisma.posPayment.findMany({ where: { createdAt: during, order: { locationId: turn.locationId } }, select: { method: true, amount: true, tip: true } }),
    prisma.posOrder.findMany({ where: { locationId: turn.locationId, status: 'PAGADA', closedAt: during }, select: { discount: true, subtotal: true, type: true, houseAccount: true, discountKind: true, account: { select: { name: true } } } }),
    prisma.posOrder.count({ where: { locationId: turn.locationId, status: 'CANCELADA', cancelledAt: during } }),
    prisma.expense.aggregate({ where: { locationId: turn.locationId, paidFromCash: true, createdAt: during }, _sum: { amount: true } }),
    // Las cuentas de empleado duran toda la semana: no impiden cerrar el turno.
    prisma.posOrder.count({ where: { locationId: turn.locationId, status: { in: openOrderStatuses }, type: { notIn: tabTypes }, ...notScheduledAhead() } }),
    prisma.posCashMove.aggregate({ where: { locationId: turn.locationId, createdAt: during, kind: 'RETIRO' }, _sum: { amount: true } }),
    prisma.posCashMove.aggregate({ where: { locationId: turn.locationId, createdAt: during, kind: 'INGRESO' }, _sum: { amount: true } }),
  ]);
  const methods = new Map();
  let tips = 0;
  payments.forEach((payment) => {
    methods.set(payment.method, (methods.get(payment.method) || 0) + toCents(payment.amount));
    tips += toCents(payment.tip);
  });
  const sales = [...methods.values()].reduce((sum, cents) => sum + cents, 0);
  const cash = methods.get('EFECTIVO') || 0;
  const cashExpenses = toCents(expenses._sum.amount || 0);
  const cashWithdrawn = toCents(withdrawals._sum.amount || 0);
  const cashAdded = toCents(deposits._sum.amount || 0);
  return {
    orders: paidOrders.length,
    cancelled,
    openOrders,
    methods: [...methods.entries()].map(([method, cents]) => ({ method, amount: fromCents(cents) })),
    sales: fromCents(sales),
    tips: fromCents(tips),
    discounts: fromCents(paidOrders.reduce((sum, order) => sum + toCents(order.discount), 0)),
    // El mismo total, separado por tipo: cuánto se rebajó, en cuántas cuentas y qué porcentaje fue de su consumo.
    discountDetail: discountBreakdown(paidOrders),
    cash: fromCents(cash),
    cashExpenses: fromCents(cashExpenses),
    cashWithdrawn: fromCents(cashWithdrawn),
    cashAdded: fromCents(cashAdded),
    expectedCash: fromCents(toCents(turn.openingCash) + cash + cashAdded - cashExpenses - cashWithdrawn),
  };
}

const money2 = (value) => (value === null || value === undefined ? null : fromCents(toCents(value)));
const presentTurn = (turn) =>
  turn && {
    id: turn.id,
    openedAt: turn.openedAt,
    // Sigue abierto desde un día anterior: hay que cerrarlo antes de abrir cuentas nuevas.
    stale: !turn.closedAt && turnIsStale(turn),
    openedByName: turn.openedByName,
    openingCash: money2(turn.openingCash),
    closedAt: turn.closedAt,
    closedByName: turn.closedByName,
    expectedCash: money2(turn.expectedCash),
    countedCash: money2(turn.countedCash),
    difference: money2(turn.difference),
    notes: turn.notes,
    summary: turn.summary || null,
  };

async function pinTaken(businessId, pinValue, exceptId) {
  const others = await prisma.employee.findMany({
    where: { businessId, posPinHash: { not: null }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { posPinHash: true },
  });
  for (const other of others) {
    if (await bcrypt.compare(pinValue, other.posPinHash)) return true;
  }
  return false;
}

// Un mesero con PIN solo trabaja sus propias cuentas; quien puede autorizar
// entra a todas. Sin PIN (cuenta de administración) no hay restricción.
const billPrintedMessage = 'La cuenta ya se imprimió: el descuento o la cortesía se ponen antes de imprimirla';

// Personal con permisos delicados: autoriza descuentos, cobra o consume al 100%.
const staffIsProtected = (employee) => Boolean(employee.posManager || employee.posCanCharge || employee.posHouseAccount);

// Cobrar es de la caja (la cuenta de administración, sin PIN) y de quien tenga el permiso.
// Con PIN y sin permiso solo se imprime la cuenta.
function requireCanCharge(staff) {
  if (staff && !staff.posCanCharge) throw new HttpError(403, 'Tu usuario no tiene permiso de cobro. Imprime la cuenta; el cobro se realiza en caja.');
}

async function requireOwnOrder(req, order, businessId) {
  const staff = await staffFrom(req, businessId);
  if (staff && !staff.posManager && order.staffId && order.staffId !== staff.id) {
    const owner = await prisma.employee.findUnique({ where: { id: order.staffId }, select: { name: true } });
    throw new HttpError(403, `Esta mesa la atiende ${owner ? owner.name : 'otra persona'}`);
  }
  return staff;
}

const presentStaff = (employee) => ({
  id: employee.id,
  name: employee.name,
  position: employee.position,
  hasPin: Boolean(employee.posPinHash),
  posManager: employee.posManager,
  canCharge: Boolean(employee.posCanCharge),
  houseAccount: Boolean(employee.posHouseAccount),
  active: employee.active && employee.status === 'ACTIVO',
});

async function requireOrderAccess(userId, orderId, roles = []) {
  const order = await prisma.posOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new HttpError(404, 'Orden no encontrada');
  const access = await requireLocationAccess(userId, order.locationId, roles);
  return { order, ...access };
}

function lineCents(item) {
  const modifiers = (item.modifiers || []).reduce((sum, m) => sum + toCents(m.priceDelta), 0);
  return (toCents(item.unitPrice) + modifiers) * item.quantity;
}

function orderSubtotalCents(items) {
  return items.filter((item) => item.status !== 'CANCELADO').reduce((sum, item) => sum + lineCents(item), 0);
}

const orderInclude = {
  table: { select: { id: true, name: true, area: { select: { id: true, name: true } } } },
  openedBy: { select: { id: true, name: true } },
  staff: { select: { id: true, name: true } },
  items: { include: { modifiers: true }, orderBy: { createdAt: 'asc' } },
  payments: true,
};

// ---------- Cuentas de empleados ----------

// Lunes 00:00 de la semana laboral en curso (lunes a domingo), hora de México.
function mexicoWeekStart(now = new Date()) {
  const local = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - sinceMonday) + 6 * 60 * 60 * 1000);
}

// El descuento de empleado lo calcula el sistema y nadie lo puede cambiar:
// 50% de lo que se comandó esta semana; lo de semanas anteriores y las promociones van a precio completo.
// Descuento de la semana: 50% en cuentas de empleado; en las comunes, el que
// tenga configurado la cuenta (10% si no se ha tocado).
const tabPctOf = (order) => (Number.isInteger(order.tabPct) ? order.tabPct : order.type === 'CUENTA' ? 10 : 50);
// Descuento al personal de la sucursal si paga en la semana; 50% mientras no se cambie.
const staffPctOf = (location) => (Number.isInteger(location.posStaffDiscountPct) ? location.posStaffDiscountPct : 50);

function employeeDeal(items, now = new Date(), house = false, pct = 50) {
  const weekStart = mexicoWeekStart(now);
  const live = items.filter((item) => item.status !== 'CANCELADO');
  const cents = (rows) => rows.reduce((sum, item) => sum + lineCents(item), 0);
  // Cuenta de la casa: todo va al 100%, sin importar la semana ni si es promoción.
  if (house) return { discountCents: cents(live), thisWeekCents: 0, lateCents: 0, promoCents: 0, house: true, until: new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000) };
  // Las promociones ya traen su precio especial: se pagan completas siempre.
  const promo = cents(live.filter((item) => item.promo));
  const thisWeek = cents(live.filter((item) => !item.promo && item.createdAt >= weekStart));
  const late = cents(live.filter((item) => !item.promo && item.createdAt < weekStart));
  return { discountCents: Math.floor((thisWeek * pct) / 100), percent: pct, thisWeekCents: thisWeek, lateCents: late, promoCents: promo, until: new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000) };
}

const isTab = (order) => tabTypes.includes(order.type);
const isOpenEmployeeOrder = (order) => isTab(order) && openOrderStatuses.includes(order.status);

function presentOrder(order) {
  const subtotal = orderSubtotalCents(order.items);
  const deal = isOpenEmployeeOrder(order) ? employeeDeal(order.items, new Date(), order.houseAccount, tabPctOf(order)) : null;
  const discount = deal ? deal.discountCents : toCents(order.discount);
  return {
    ...order,
    // Quien atiende: el empleado identificado con PIN o, si no hay, la cuenta que abrió.
    openedBy: order.staff || order.openedBy || null,
    subtotal: fromCents(subtotal),
    total: fromCents(Math.max(0, subtotal - discount)),
    // Cuando se cobra por partes: lo ya pagado y lo que falta.
    paid: fromCents(paidCents(order.payments)),
    billPrinted: Boolean(order.billPrintedAt),
    due: fromCents(Math.max(0, subtotal - discount - paidCents(order.payments))),
    ...(deal
      ? {
          discount: fromCents(deal.discountCents),
          employeeDeal: { discount: fromCents(deal.discountCents), thisWeek: fromCents(deal.thisWeekCents), fullPrice: fromCents(deal.lateCents), promo: fromCents(deal.promoCents), house: Boolean(deal.house), percent: deal.house ? 100 : deal.percent, until: deal.until },
        }
      : {}),
  };
}

function paidCents(payments) {
  return (payments || []).reduce((sum, payment) => sum + toCents(payment.amount), 0);
}

// ---------- Configuración ----------

posRouter.get(
  '/locations/:locationId/pos/config',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    // all=true incluye lo desactivado; lo usa la pantalla de configuración.
    const onlyActive = req.query.all === 'true' ? {} : { active: true };
    const [areas, stations, categories, modifierGroups] = await Promise.all([
      prisma.posArea.findMany({
        where: { locationId: location.id, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { tables: { where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      }),
      prisma.posStation.findMany({
        where: { locationId: location.id, ...onlyActive },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { categories: { select: { categoryId: true } } },
      }),
      prisma.menuCategory.findMany({
        where: { businessId: location.businessId, ...onlyActive },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: {
          products: {
            where: onlyActive,
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { modifierGroups: { select: { groupId: true }, orderBy: { sortOrder: 'asc' } } },
          },
        },
      }),
      prisma.modifierGroup.findMany({
        where: { businessId: location.businessId, active: true },
        include: { options: { where: { active: true }, orderBy: { sortOrder: 'asc' } } },
      }),
    ]);
    // El comandero solo ve lo que se vende hoy; la configuración ve todo.
    if (req.query.all !== 'true') {
      categories.forEach((category) => {
        category.products = category.products.filter(soldToday);
      });
    }
    categories.forEach((category) => {
      category.products = category.products.map((product) => ({ ...product, soldOut: isSoldOut(product) }));
    });
    // Lo más vendido de los últimos 30 días en esta sucursal, para tenerlo a la mano al comandar.
    let frequent = [];
    if (req.query.all !== 'true') {
      try {
        const top = await prisma.posOrderItem.groupBy({
          by: ['productId'],
          where: { order: { locationId: location.id }, status: { not: 'CANCELADO' }, productId: { not: null }, createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
          _sum: { quantity: true },
          orderBy: { _sum: { quantity: 'desc' } },
          take: 12,
        });
        frequent = top.map((row) => row.productId);
      } catch (error) {
        console.error('No se pudieron calcular los productos frecuentes', error);
      }
    }
    const owner = await prisma.business.findUnique({ where: { id: location.businessId }, select: { managerAddsProducts: true } });
    res.json({ ok: true, frequent, managerAddsProducts: Boolean(owner && owner.managerAddsProducts), staffDiscountPct: staffPctOf(location), role: membership.role, businessId: location.businessId, areas, stations, categories: req.query.all === 'true' ? categories : categories.filter((category) => category.products.length > 0), modifierGroups, print: printSettings(location), billPrinter: Boolean(location.posBillPrinterId) });
  }),
);

// Impresión de la cuenta. Lo que no se ha configurado toma estos valores.
const printDefaults = {
  paper: 80,
  textSize: 'NORMAL',
  title: '',
  header: '',
  footer: 'Este ticket no es un comprobante fiscal.\nGracias por su visita.',
  tips: [10, 15, 20],
};
const printSchema = z.object({
  paper: z.union([z.literal(80), z.literal(58)]),
  textSize: z.enum(['NORMAL', 'GRANDE']),
  title: z.string().trim().max(60),
  header: z.string().max(400),
  footer: z.string().max(400),
  tips: z.array(z.number().int().min(1).max(50)).max(4),
});
function printSettings(location) {
  const saved = location.posPrint && typeof location.posPrint === 'object' ? location.posPrint : {};
  const parsed = printSchema.safeParse({ ...printDefaults, ...saved });
  return parsed.success ? parsed.data : printDefaults;
}

posRouter.put(
  '/locations/:locationId/pos/print',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const data = printSchema.parse(req.body);
    data.tips = [...new Set(data.tips)].sort((a, b) => a - b);
    const updated = await prisma.location.update({ where: { id: location.id }, data: { posPrint: data } });
    res.json({ ok: true, print: printSettings(updated) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/areas',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const data = areaSchema.parse(req.body);
    // Una sala nueva entra al final de las pestañas.
    const last = await prisma.posArea.aggregate({ where: { locationId: location.id, active: true }, _max: { sortOrder: true } });
    const area = await prisma.posArea.create({ data: { sortOrder: (last._max.sortOrder || 0) + 1, ...data, locationId: location.id } });
    res.status(201).json({ ok: true, area });
  }),
);

// Orden en que aparecen las salas. Se manda la lista completa, ya acomodada.
posRouter.put(
  '/locations/:locationId/pos/areas/order',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const { areaIds } = z.object({ areaIds: z.array(z.string().min(1)).min(1).max(50) }).parse(req.body);
    const ids = [...new Set(areaIds)];
    const found = await prisma.posArea.count({ where: { id: { in: ids }, locationId: location.id, active: true } });
    if (found !== ids.length) throw new HttpError(400, 'Alguna sala no pertenece a esta sucursal');
    await prisma.$transaction(ids.map((id, index) => prisma.posArea.update({ where: { id }, data: { sortOrder: index + 1 } })));
    res.json({ ok: true });
  }),
);

posRouter.patch(
  '/pos/areas/:areaId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posArea.findUnique({ where: { id: req.params.areaId } });
    if (!current || !current.active) throw new HttpError(404, 'Área no encontrada');
    await requireLocationAccess(req.userId, current.locationId, managerRoles);
    const { name } = areaPatchSchema.parse(req.body);
    const area = await prisma.posArea.update({ where: { id: current.id }, data: { name } });
    res.json({ ok: true, area });
  }),
);

// Eliminar un área la oculta junto con sus mesas. No se borra de la base para
// que las cuentas ya cobradas conserven su mesa en el historial.
posRouter.delete(
  '/pos/areas/:areaId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posArea.findUnique({ where: { id: req.params.areaId } });
    if (!current || !current.active) throw new HttpError(404, 'Área no encontrada');
    await requireLocationAccess(req.userId, current.locationId, managerRoles);
    const open = await prisma.posOrder.count({
      where: { status: { in: openOrderStatuses }, table: { areaId: current.id } },
    });
    if (open) throw new HttpError(409, `No se puede eliminar: tiene ${open} ${open === 1 ? 'cuenta abierta' : 'cuentas abiertas'}`);
    await prisma.$transaction([
      prisma.posTable.updateMany({ where: { areaId: current.id }, data: { active: false } }),
      prisma.posArea.update({
        where: { id: current.id },
        // El nombre se libera para poder crear otra área que se llame igual.
        data: { active: false, name: `${current.name} (eliminada ${Date.now()})` },
      }),
    ]);
    res.json({ ok: true, deleted: true });
  }),
);

posRouter.post(
  '/pos/areas/:areaId/tables',
  posAuth,
  handler(async (req, res) => {
    const area = await prisma.posArea.findUnique({ where: { id: req.params.areaId } });
    if (!area) throw new HttpError(404, 'Área no encontrada');
    await requireLocationAccess(req.userId, area.locationId, managerRoles);
    const data = tableSchema.parse(req.body);
    // Si una mesa quitada tenía ese nombre, se le cede a la nueva.
    const retired = await prisma.posTable.findFirst({ where: { areaId: area.id, name: data.name, active: false } });
    if (retired) await prisma.posTable.update({ where: { id: retired.id }, data: { name: `${retired.name} (quitada ${retired.id.slice(-4)})` } });
    const table = await prisma.posTable.create({ data: { ...data, areaId: area.id } });
    res.status(201).json({ ok: true, table });
  }),
);

posRouter.patch(
  '/pos/tables/:tableId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posTable.findUnique({ where: { id: req.params.tableId }, include: { area: true } });
    if (!current) throw new HttpError(404, 'Mesa no encontrada');
    await requireLocationAccess(req.userId, current.area.locationId, managerRoles);
    const data = tablePatchSchema.parse(req.body);
    if (data.active === false) {
      const busy = await prisma.posOrder.findFirst({
        where: { tableId: current.id, status: { in: openOrderStatuses } },
        select: { id: true },
      });
      if (busy) throw new HttpError(409, 'La mesa tiene una orden abierta');
    }
    if (data.name && data.name !== current.name) {
      const other = await prisma.posTable.findFirst({ where: { areaId: current.areaId, name: data.name, id: { not: current.id } } });
      if (other && other.active) throw new HttpError(409, `Ya hay una mesa "${data.name}" en esta sala`);
      // Una mesa quitada conserva su nombre en el historial: se le cede el nombre a la nueva.
      if (other) await prisma.posTable.update({ where: { id: other.id }, data: { name: `${other.name} (quitada ${other.id.slice(-4)})` } });
    }
    const table = await prisma.posTable.update({ where: { id: current.id }, data });
    res.json({ ok: true, table });
  }),
);

// Guarda de una vez la posición de las mesas de un área en el mapa.
posRouter.put(
  '/pos/areas/:areaId/layout',
  posAuth,
  handler(async (req, res) => {
    const area = await prisma.posArea.findUnique({ where: { id: req.params.areaId } });
    if (!area) throw new HttpError(404, 'Área no encontrada');
    await requireLocationAccess(req.userId, area.locationId, managerRoles);
    const { tables } = layoutSchema.parse(req.body);
    const ids = [...new Set(tables.map((table) => table.id))];
    const found = await prisma.posTable.count({ where: { id: { in: ids }, areaId: area.id } });
    if (found !== ids.length) throw new HttpError(400, 'Alguna mesa no pertenece a esta área');
    await prisma.$transaction(
      tables.map((table) =>
        prisma.posTable.update({ where: { id: table.id }, data: { posX: table.posX, posY: table.posY } }),
      ),
    );
    res.json({ ok: true, saved: tables.length });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/stations',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const { categoryIds = [], ...data } = stationSchema.parse(req.body);
    if (categoryIds.length) {
      const found = await prisma.menuCategory.count({
        where: { id: { in: categoryIds }, businessId: location.businessId },
      });
      if (found !== new Set(categoryIds).size) throw new HttpError(400, 'Alguna categoría no pertenece a este negocio');
    }
    const station = await prisma.posStation.create({
      data: {
        ...data,
        locationId: location.id,
        categories: { create: [...new Set(categoryIds)].map((categoryId) => ({ categoryId })) },
      },
      include: { categories: { select: { categoryId: true } } },
    });
    res.status(201).json({ ok: true, station });
  }),
);

posRouter.post(
  '/businesses/:businessId/menu/categories',
  posAuth,
  handler(async (req, res) => {
    await requireBusinessAccess(req.userId, req.params.businessId, setupRoles);
    const data = categorySchema.parse(req.body);
    const category = await prisma.menuCategory.create({ data: { ...data, businessId: req.params.businessId } });
    res.status(201).json({ ok: true, category });
  }),
);

posRouter.post(
  '/businesses/:businessId/menu/modifier-groups',
  posAuth,
  handler(async (req, res) => {
    await requireBusinessAccess(req.userId, req.params.businessId, setupRoles);
    const { options, ...data } = modifierGroupSchema.parse(req.body);
    const group = await prisma.modifierGroup.create({
      data: {
        ...data,
        businessId: req.params.businessId,
        options: {
          create: options.map((option, index) => ({
            name: option.name,
            priceDelta: fromCents(toCents(option.priceDelta)),
            sortOrder: index,
          })),
        },
      },
      include: { options: true },
    });
    res.status(201).json({ ok: true, group });
  }),
);

// Marca un producto como agotado por hoy (o lo regresa). Lo puede hacer un
// gerente de piso con su PIN o la cuenta de gerente; mañana vuelve solo.
posRouter.post(
  '/pos/products/:productId/sold-out',
  posAuth,
  handler(async (req, res) => {
    const { soldOut } = z.object({ soldOut: z.boolean() }).parse(req.body);
    const product = await prisma.menuProduct.findUnique({ where: { id: req.params.productId } });
    if (!product) throw new HttpError(404, 'Producto no encontrado');
    const membership = await requireBusinessAccess(req.userId, product.businessId);
    await requireAuthorizer(req, { businessId: product.businessId }, membership);
    await prisma.menuProduct.update({
      where: { id: product.id },
      data: { soldOutOn: soldOut ? new Date(`${mexicoDate()}T00:00:00.000Z`) : null },
    });
    res.json({ ok: true, soldOut });
  }),
);

// Guarda el orden en que salen las categorías o los productos de una categoría.
posRouter.put(
  '/businesses/:businessId/menu/order',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = z
      .object({ categoryIds: z.array(id).max(200).optional(), categoryId: id.optional(), productIds: z.array(id).max(500).optional() })
      .refine((value) => Boolean(value.categoryIds) !== Boolean(value.productIds), { message: 'Manda el orden de las categorías o el de los productos' })
      .parse(req.body);
    if (data.categoryIds) {
      const owned = await prisma.menuCategory.count({ where: { id: { in: data.categoryIds }, businessId } });
      if (owned !== new Set(data.categoryIds).size) throw new HttpError(400, 'Alguna categoría no es de este negocio');
      await prisma.$transaction(data.categoryIds.map((categoryId, sortOrder) => prisma.menuCategory.update({ where: { id: categoryId }, data: { sortOrder } })));
    } else {
      const owned = await prisma.menuProduct.count({ where: { id: { in: data.productIds }, businessId, ...(data.categoryId ? { categoryId: data.categoryId } : {}) } });
      if (owned !== new Set(data.productIds).size) throw new HttpError(400, 'Algún producto no es de esta categoría');
      await prisma.$transaction(data.productIds.map((productId, sortOrder) => prisma.menuProduct.update({ where: { id: productId }, data: { sortOrder } })));
    }
    res.json({ ok: true });
  }),
);

// Elimina un producto del menú. Las cuentas ya hechas conservan su nombre y precio.
posRouter.delete(
  '/businesses/:businessId/menu/products/:productId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, productId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const current = await prisma.menuProduct.findFirst({ where: { id: productId, businessId } });
    if (!current) throw new HttpError(404, 'Producto no encontrado');
    const open = await prisma.posOrderItem.count({ where: { productId, status: 'CAPTURADO', order: { status: { in: openOrderStatuses } } } });
    if (open > 0) throw new HttpError(409, 'Hay una mesa con este producto sin enviar a cocina; envíalo o cancélalo primero');
    await prisma.menuProduct.delete({ where: { id: productId } });
    res.json({ ok: true });
  }),
);

posRouter.delete(
  '/businesses/:businessId/menu/categories/:categoryId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, categoryId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const current = await prisma.menuCategory.findFirst({ where: { id: categoryId, businessId } });
    if (!current) throw new HttpError(404, 'Categoría no encontrada');
    const products = await prisma.menuProduct.count({ where: { categoryId } });
    if (products > 0) throw new HttpError(409, `Esta categoría tiene ${products === 1 ? '1 producto' : `${products} productos`}; muévelos o elimínalos primero`);
    await prisma.menuCategory.delete({ where: { id: categoryId } });
    res.json({ ok: true });
  }),
);

// Edita un grupo de opciones completo: nombre, cuántas se eligen y sus opciones.
// Las opciones que ya no vienen se eliminan; las ventas pasadas guardan su copia.
posRouter.put(
  '/businesses/:businessId/menu/modifier-groups/:groupId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, groupId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = modifierGroupEditSchema.parse(req.body);
    const current = await prisma.modifierGroup.findFirst({ where: { id: groupId, businessId }, include: { options: true } });
    if (!current) throw new HttpError(404, 'Grupo de opciones no encontrado');
    const known = new Set(current.options.map((option) => option.id));
    if (data.options.some((option) => option.id && !known.has(option.id))) throw new HttpError(400, 'Alguna opción no es de este grupo');
    const kept = new Set(data.options.map((option) => option.id).filter(Boolean));
    await prisma.$transaction([
      prisma.modifierGroup.update({ where: { id: groupId }, data: { name: data.name, minSelect: data.minSelect, maxSelect: data.maxSelect } }),
      prisma.modifierOption.deleteMany({ where: { groupId, id: { notIn: [...kept] } } }),
      ...data.options.map((option, sortOrder) =>
        option.id
          ? prisma.modifierOption.update({ where: { id: option.id }, data: { name: option.name, priceDelta: fromCents(toCents(option.priceDelta)), sortOrder, active: true } })
          : prisma.modifierOption.create({ data: { groupId, name: option.name, priceDelta: fromCents(toCents(option.priceDelta)), sortOrder } }),
      ),
    ]);
    const group = await prisma.modifierGroup.findUnique({ where: { id: groupId }, include: { options: { orderBy: { sortOrder: 'asc' } } } });
    res.json({ ok: true, group });
  }),
);

posRouter.delete(
  '/businesses/:businessId/menu/modifier-groups/:groupId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, groupId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const current = await prisma.modifierGroup.findFirst({ where: { id: groupId, businessId } });
    if (!current) throw new HttpError(404, 'Grupo de opciones no encontrado');
    await prisma.modifierGroup.delete({ where: { id: groupId } });
    res.json({ ok: true });
  }),
);

posRouter.post(
  '/businesses/:businessId/menu/products',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    const membership = await requireBusinessAccess(req.userId, businessId, managerRoles);
    // La gerencia solo da de alta productos nuevos, y solo si la administración se lo permitió.
    const full = setupRoles.includes(membership.role);
    const parsed = productSchema.parse(req.body);
    if (!full) {
      const business = await prisma.business.findUnique({ where: { id: businessId } });
      if (!business.managerAddsProducts) throw new HttpError(403, 'Agregar productos está reservado a la administración');
    }
    const { modifierGroupIds = [], price, ...data } = full ? parsed : { categoryId: parsed.categoryId, name: parsed.name, price: parsed.price };
    const category = await prisma.menuCategory.findFirst({ where: { id: data.categoryId, businessId } });
    if (!category) throw new HttpError(400, 'La categoría no pertenece a este negocio');
    if (!full) {
      const taken = await prisma.menuProduct.findFirst({ where: { businessId, name: { equals: data.name, mode: 'insensitive' } } });
      if (taken) throw new HttpError(409, 'Ya existe un producto con ese nombre. Los cambios a productos existentes los hace la administración.');
    }
    const groupIds = [...new Set(modifierGroupIds)];
    if (groupIds.length) {
      const found = await prisma.modifierGroup.count({ where: { id: { in: groupIds }, businessId } });
      if (found !== groupIds.length) throw new HttpError(400, 'Algún grupo de modificadores no pertenece a este negocio');
    }
    const product = await prisma.menuProduct.create({
      data: {
        ...data,
        businessId,
        price: fromCents(toCents(price)),
        modifierGroups: { create: groupIds.map((groupId, index) => ({ groupId, sortOrder: index })) },
      },
    });
    const place = await prisma.location.findFirst({ where: { businessId, ...(membership.locationId ? { id: membership.locationId } : {}) }, orderBy: { name: 'asc' } });
    if (place) await audit(req, place, 'PRODUCTO_NUEVO', `${product.name} a $${fromCents(toCents(price))} en ${category.name}`, { amount: fromCents(toCents(price)) });
    res.status(201).json({ ok: true, product });
  }),
);

// Si la gerencia puede dar de alta productos. Lo decide la administración, sin PIN.
posRouter.put(
  '/businesses/:businessId/pos/manager-products',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    if (await staffFrom(req, businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await prisma.business.update({ where: { id: businessId }, data: { managerAddsProducts: enabled } });
    const place = await prisma.location.findFirst({ where: { businessId }, orderBy: { name: 'asc' } });
    if (place) await audit(req, place, 'PERMISO_GERENCIA', enabled ? 'La gerencia ya puede agregar productos' : 'La gerencia ya no puede agregar productos');
    res.json({ ok: true, managerAddsProducts: enabled });
  }),
);

posRouter.patch(
  '/businesses/:businessId/menu/categories/:categoryId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, categoryId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = categoryPatchSchema.parse(req.body);
    const current = await prisma.menuCategory.findFirst({ where: { id: categoryId, businessId } });
    if (!current) throw new HttpError(404, 'Categoría no encontrada');
    const category = await prisma.menuCategory.update({ where: { id: categoryId }, data });
    res.json({ ok: true, category });
  }),
);

posRouter.patch(
  '/businesses/:businessId/menu/products/:productId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, productId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const { price, modifierGroupIds, ...data } = productPatchSchema.parse(req.body);
    const current = await prisma.menuProduct.findFirst({ where: { id: productId, businessId } });
    if (!current) throw new HttpError(404, 'Producto no encontrado');
    if (modifierGroupIds) {
      const ids = [...new Set(modifierGroupIds)];
      const found = await prisma.modifierGroup.count({ where: { id: { in: ids }, businessId, active: true } });
      if (found !== ids.length) throw new HttpError(400, 'Algún grupo de opciones no pertenece a este negocio');
      await prisma.$transaction([
        prisma.menuProductModifierGroup.deleteMany({ where: { productId } }),
        prisma.menuProductModifierGroup.createMany({ data: ids.map((groupId, sortOrder) => ({ productId, groupId, sortOrder })) }),
      ]);
    }
    if (data.categoryId) {
      const category = await prisma.menuCategory.findFirst({ where: { id: data.categoryId, businessId } });
      if (!category) throw new HttpError(400, 'La categoría no pertenece a este negocio');
    }
    const product = await prisma.menuProduct.update({
      where: { id: productId },
      data: { ...data, ...(price === undefined ? {} : { price: fromCents(toCents(price)) }) },
    });
    if (price !== undefined && toCents(price) !== toCents(current.price)) {
      // El menú es del negocio: el cambio de precio se anota en cada sucursal.
      const places = await prisma.location.findMany({ where: { businessId } });
      for (const place of places) {
        await audit(req, place, 'CAMBIO_PRECIO', `${product.name}: de $${fromCents(toCents(current.price))} a $${fromCents(toCents(price))}`, { amount: fromCents(toCents(price)) });
      }
    }
    res.json({ ok: true, product });
  }),
);

posRouter.patch(
  '/pos/stations/:stationId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posStation.findUnique({ where: { id: req.params.stationId } });
    if (!current) throw new HttpError(404, 'Estación no encontrada');
    const { location } = await requireLocationAccess(req.userId, current.locationId, setupRoles);
    const { categoryIds, ...data } = stationPatchSchema.parse(req.body);
    const warn = data.warnAfterMin ?? current.warnAfterMin;
    const late = data.lateAfterMin ?? current.lateAfterMin;
    if (warn >= late) throw new HttpError(400, 'El aviso debe ser antes que el atraso');
    if (data.printerId) {
      const printer = await prisma.posPrinter.findFirst({ where: { id: data.printerId, locationId: current.locationId } });
      if (!printer) throw new HttpError(400, 'Esa impresora no es de esta sucursal');
    }
    const operations = [prisma.posStation.update({ where: { id: current.id }, data })];
    if (categoryIds) {
      const ids = [...new Set(categoryIds)];
      const found = await prisma.menuCategory.count({ where: { id: { in: ids }, businessId: location.businessId } });
      if (found !== ids.length) throw new HttpError(400, 'Alguna categoría no pertenece a este negocio');
      operations.push(
        prisma.posStationCategory.deleteMany({ where: { stationId: current.id } }),
        prisma.posStationCategory.createMany({ data: ids.map((categoryId) => ({ stationId: current.id, categoryId })) }),
      );
    }
    await prisma.$transaction(operations);
    const station = await prisma.posStation.findUnique({
      where: { id: current.id },
      include: { categories: { select: { categoryId: true } } },
    });
    res.json({ ok: true, station });
  }),
);

// ---------- Personal ----------

// ---------- Enlace para meseros ----------
// El enlace es público, así que el PIN tiene límite de intentos por conexión.
const pinLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Demasiados intentos. Espera unos minutos y vuelve a probar tu PIN.' },
});

async function locationByCode(code) {
  const location = await prisma.location.findFirst({
    where: { posCode: code, active: true },
    include: { business: { select: { id: true, name: true } } },
  });
  if (!location) throw new HttpError(404, 'Este enlace ya no es válido. Pide el enlace nuevo a tu gerente.');
  return location;
}

posRouter.get(
  '/pos/terminal/:code',
  handler(async (req, res) => {
    const location = await locationByCode(req.params.code);
    res.json({ ok: true, location: { id: location.id, name: location.name }, business: location.business.name });
  }),
);

posRouter.post(
  '/pos/terminal/:code/login',
  pinLimiter,
  handler(async (req, res) => {
    const location = await locationByCode(req.params.code);
    const { pin: pinValue } = staffLoginSchema.parse(req.body);
    const candidates = await prisma.employee.findMany({
      where: { businessId: location.businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
    });
    let found = null;
    for (const employee of candidates) {
      if (await bcrypt.compare(pinValue, employee.posPinHash)) {
        found = employee;
        break;
      }
    }
    if (!found) throw new HttpError(401, 'PIN incorrecto');
    res.json({
      ok: true,
      token: signStaff(found, location.id),
      staff: { id: found.id, name: found.name, manager: found.posManager, canCharge: Boolean(found.posCanCharge) },
      location: { id: location.id, name: location.name },
    });
  }),
);

posRouter.get(
  '/locations/:locationId/pos/terminal-link',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    res.json({ ok: true, code: location.posCode || null });
  }),
);

// Crea el enlace o lo cambia por uno nuevo; el anterior deja de funcionar.
posRouter.post(
  '/locations/:locationId/pos/terminal-link',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const code = crypto.randomBytes(9).toString('base64url');
    await prisma.location.update({ where: { id: location.id }, data: { posCode: code } });
    res.json({ ok: true, code });
  }),
);

// Para la pantalla de bloqueo: si esta sucursal pide PIN.
posRouter.get(
  '/locations/:locationId/pos/staff',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const withPin = await prisma.employee.count({
      where: { businessId: location.businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
    });
    res.json({ ok: true, requirePin: withPin > 0 });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/staff/login',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const { pin: pinValue } = staffLoginSchema.parse(req.body);
    const candidates = await prisma.employee.findMany({
      where: { businessId: location.businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
    });
    let found = null;
    for (const employee of candidates) {
      if (await bcrypt.compare(pinValue, employee.posPinHash)) {
        found = employee;
        break;
      }
    }
    if (!found) throw new HttpError(401, 'PIN incorrecto');
    res.json({ ok: true, token: signStaff(found), staff: { id: found.id, name: found.name, manager: found.posManager, canCharge: Boolean(found.posCanCharge) } });
  }),
);

posRouter.get(
  '/businesses/:businessId/pos/staff',
  posAuth,
  handler(async (req, res) => {
    await requireBusinessAccess(req.userId, req.params.businessId, managerRoles);
    const employees = await prisma.employee.findMany({
      where: { businessId: req.params.businessId, active: true, status: 'ACTIVO' },
      orderBy: { name: 'asc' },
    });
    res.json({ ok: true, staff: employees.map(presentStaff) });
  }),
);

posRouter.post(
  '/businesses/:businessId/pos/staff',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    const membership = await requireBusinessAccess(req.userId, businessId, managerRoles);
    const data = staffCreateSchema.parse(req.body);
    if (data.pin && (await pinTaken(businessId, data.pin))) throw new HttpError(409, 'Ese PIN ya lo usa otra persona; elige otro');
    // El área elegida manda sobre el permiso: gerencia y administración autorizan.
    if (staffAreas.includes(data.position)) data.posManager = managerAreas.includes(data.position);
    // La gerencia da de alta al personal de piso; quién autoriza y quién cobra lo decide un dueño o administrador.
    if (!setupRoles.includes(membership.role) && (data.posManager || data.canCharge)) throw new HttpError(403, 'Dar permiso de autorizar o de cobrar lo decide un dueño o administrador');
    if (!data.pin && data.posManager) throw new HttpError(400, 'Gerencia y administración necesitan PIN para poder autorizar');
    const employee = await prisma.employee.create({
      data: {
        businessId,
        name: data.name,
        position: data.position || (data.pin ? 'Mesero' : 'Equipo'),
        posManager: Boolean(data.posManager),
        posCanCharge: Boolean(data.canCharge),
        posPinHash: data.pin ? await bcrypt.hash(data.pin, 8) : null,
      },
    });
    res.status(201).json({ ok: true, staff: presentStaff(employee) });
  }),
);

posRouter.patch(
  '/businesses/:businessId/pos/staff/:employeeId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, employeeId } = req.params;
    const membership = await requireBusinessAccess(req.userId, businessId, managerRoles);
    const data = staffPatchSchema.parse(req.body);
    const current = await prisma.employee.findFirst({ where: { id: employeeId, businessId } });
    if (!current) throw new HttpError(404, 'Empleado no encontrado');
    if (!setupRoles.includes(membership.role)) {
      // La gerencia maneja el PIN y el área del personal de piso. No toca a quien autoriza, cobra
      // o tiene cuenta de la casa, ni reparte esos permisos.
      if (staffIsProtected(current)) throw new HttpError(403, `${current.name} tiene permisos que solo cambia un dueño o administrador`);
      const grants = data.posManager !== undefined || data.canCharge !== undefined || data.houseAccount !== undefined || (data.position && managerAreas.includes(data.position));
      if (grants) throw new HttpError(403, 'Dar permiso de autorizar, de cobrar o cuenta de la casa lo decide un dueño o administrador');
    }
    const update = {};
    if (data.posManager !== undefined) update.posManager = data.posManager;
    if (data.position) {
      update.position = data.position;
      update.posManager = managerAreas.includes(data.position);
    }
    if (data.canCharge !== undefined) {
      // Quién cobra lo decide la administración: con un PIN puesto no se puede cambiar.
      if (await staffFrom(req, businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
      update.posCanCharge = data.canCharge;
    }
    if (data.houseAccount !== undefined) {
      // Dar o quitar el 100% es de la administración: con un PIN puesto no se puede.
      if (await staffFrom(req, businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
      update.posHouseAccount = data.houseAccount;
      // Si ya tiene una cuenta abierta, toma la regla nueva desde ahora.
      await prisma.posOrder.updateMany({ where: { employeeId, type: 'EMPLEADO', status: { in: openOrderStatuses } }, data: { houseAccount: data.houseAccount } });
      for (const place of await prisma.location.findMany({ where: { businessId } })) {
        await audit(req, place, 'CUENTA_DE_LA_CASA', `${current.name}: ${data.houseAccount ? 'activada, todo va al 100%' : 'desactivada, vuelve a la regla normal'}`);
      }
    }
    if (data.pin === null) update.posPinHash = null;
    if (typeof data.pin === 'string') {
      if (await pinTaken(businessId, data.pin, employeeId)) throw new HttpError(409, 'Ese PIN ya lo usa otra persona; elige otro');
      update.posPinHash = await bcrypt.hash(data.pin, 8);
    }
    const employee = await prisma.employee.update({ where: { id: employeeId }, data: update });
    res.json({ ok: true, staff: presentStaff(employee) });
  }),
);

// Eliminar del equipo: se da de baja (no se borra) para conservar sus ventas.
posRouter.delete(
  '/businesses/:businessId/pos/staff/:employeeId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, employeeId } = req.params;
    const membership = await requireBusinessAccess(req.userId, businessId, managerRoles);
    const current = await prisma.employee.findFirst({ where: { id: employeeId, businessId } });
    if (!current) throw new HttpError(404, 'Empleado no encontrado');
    if (!setupRoles.includes(membership.role) && staffIsProtected(current)) throw new HttpError(403, `${current.name} tiene permisos que solo cambia un dueño o administrador`);
    const open = await prisma.posOrder.count({ where: { staffId: employeeId, status: { in: openOrderStatuses } } });
    if (open > 0) throw new HttpError(409, `${current.name} tiene ${open === 1 ? '1 mesa abierta' : `${open} mesas abiertas`}. Cóbralas o cancélalas primero.`);
    await prisma.employee.update({
      where: { id: employeeId },
      data: { active: false, status: 'INACTIVO', posPinHash: null, posManager: false, fechaBaja: current.fechaBaja || new Date() },
    });
    res.json({ ok: true });
  }),
);

// ---------- Equipo local e impresoras ----------

const printerSchema = z.object({
  name: z.string().trim().min(1).max(40),
  systemName: z.string().trim().min(1).max(200),
  paper: z.union([z.literal(80), z.literal(58)]),
  accents: z.boolean().optional(),
});
const printerPatchSchema = printerSchema.partial().refine((data) => Object.keys(data).length > 0, atLeastOne);
const hashKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');
// Un ticket que nadie imprimió en este tiempo ya no sirve: se descarta para que
// al prender la computadora no salgan comandas viejas.
const PRINT_JOB_TTL_MS = 15 * 60 * 1000;
const AGENT_ONLINE_MS = 30 * 1000;

const presentPrinter = (printer) => ({
  id: printer.id,
  name: printer.name,
  systemName: printer.systemName,
  paper: printer.paper,
  accents: printer.accents,
});

async function queueJob(printer, title, data) {
  return prisma.posPrintJob.create({ data: { locationId: printer.locationId, printerId: printer.id, title, data } });
}

// Cómo se le dice a una cuenta en los tickets: su mesa, o "Para llevar" con el nombre del cliente.
function placeName(order) {
  if (order.table) return order.table.name;
  if (order.type === 'EMPLEADO') return order.customerName ? `Empleado: ${order.customerName}` : 'Empleado';
  if (order.type === 'CUENTA') return order.customerName || 'Cuenta común';
  if (order.type === 'PARA_LLEVAR' || order.type === 'ENTREGA') {
    const label = order.type === 'ENTREGA' ? 'A domicilio' : 'Para llevar';
    return order.customerName ? `${label}: ${order.customerName}` : label;
  }
  return null;
}

async function queueKitchenTickets(order, itemIds, stations, reprint = false) {
  const withPrinter = stations.filter((station) => station.printerId);
  if (!withPrinter.length) return 0;
  let queued = 0;
  const printers = await prisma.posPrinter.findMany({ where: { id: { in: withPrinter.map((station) => station.printerId) } } });
  const sent = order.items.filter((item) => itemIds.includes(item.id));
  for (const station of withPrinter) {
    const printer = printers.find((candidate) => candidate.id === station.printerId);
    const items = sent.filter((item) => item.stationId === station.id);
    if (!printer || !items.length) continue;
    const table = placeName(order);
    await queueJob(
      printer,
      `Comanda ${table || `cuenta ${order.folio}`}`,
      kitchenTicket(printer, {
        station: station.name,
        table,
        folio: order.folio,
        waiter: order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : null,
        reprint,
        items: items.map((item) => ({
          quantity: item.quantity,
          name: item.name,
          notes: item.notes,
          seat: order.separate ? item.seat : null,
          course: item.course > 1 ? courseNames[item.course] || `Tiempo ${item.course}` : null,
          modifiers: item.modifiers.map((modifier) => modifier.name),
        })),
      }),
    );
    queued += 1;
  }
  return queued;
}

// Estado de la impresión para la pantalla de configuración.
posRouter.get(
  '/locations/:locationId/pos/printing',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [printers, recent] = await Promise.all([
      prisma.posPrinter.findMany({ where: { locationId: location.id }, orderBy: { name: 'asc' } }),
      prisma.posPrintJob.findMany({
        where: { locationId: location.id, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { id: true, title: true, status: true, error: true, createdAt: true, printer: { select: { name: true } } },
      }),
    ]);
    res.json({
      ok: true,
      agent: {
        linked: Boolean(location.posAgentHash),
        seenAt: location.posAgentSeenAt,
        online: Boolean(location.posAgentSeenAt && Date.now() - location.posAgentSeenAt.getTime() < AGENT_ONLINE_MS),
        printers: Array.isArray(location.posAgentPrinters) ? location.posAgentPrinters : [],
      },
      printers: printers.map(presentPrinter),
      billPrinterId: location.posBillPrinterId,
      recent: recent.map((job) => ({ id: job.id, title: job.title, status: job.status, error: job.error, createdAt: job.createdAt, printer: job.printer.name })),
    });
  }),
);

// Genera la llave del equipo local. Solo se muestra esta vez; la anterior deja de servir.
posRouter.post(
  '/locations/:locationId/pos/agent-key',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const key = `qd_${crypto.randomBytes(24).toString('base64url')}`;
    await prisma.location.update({
      where: { id: location.id },
      data: { posAgentHash: hashKey(key), posAgentSeenAt: null, posAgentPrinters: [] },
    });
    res.json({ ok: true, key });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/printers',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const data = printerSchema.parse(req.body);
    const printer = await prisma.posPrinter.create({ data: { locationId: location.id, ...data } });
    res.status(201).json({ ok: true, printer: presentPrinter(printer) });
  }),
);

async function requirePrinter(req) {
  const printer = await prisma.posPrinter.findUnique({ where: { id: req.params.printerId } });
  if (!printer) throw new HttpError(404, 'Impresora no encontrada');
  const { location } = await requireLocationAccess(req.userId, printer.locationId, setupRoles);
  return { printer, location };
}

posRouter.patch(
  '/pos/printers/:printerId',
  posAuth,
  handler(async (req, res) => {
    const { printer } = await requirePrinter(req);
    const data = printerPatchSchema.parse(req.body);
    const updated = await prisma.posPrinter.update({ where: { id: printer.id }, data });
    res.json({ ok: true, printer: presentPrinter(updated) });
  }),
);

posRouter.delete(
  '/pos/printers/:printerId',
  posAuth,
  handler(async (req, res) => {
    const { printer, location } = await requirePrinter(req);
    if (location.posBillPrinterId === printer.id) {
      await prisma.location.update({ where: { id: location.id }, data: { posBillPrinterId: null } });
    }
    await prisma.posPrinter.delete({ where: { id: printer.id } });
    res.json({ ok: true });
  }),
);

posRouter.post(
  '/pos/printers/:printerId/test',
  posAuth,
  handler(async (req, res) => {
    const { printer, location } = await requirePrinter(req);
    await queueJob(printer, 'Prueba', testTicket(printer, { place: location.name, name: printer.name }));
    res.status(201).json({ ok: true });
  }),
);

// Elige (o quita, con null) la impresora donde sale la cuenta del cliente.
posRouter.put(
  '/locations/:locationId/pos/bill-printer',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const { printerId } = z.object({ printerId: id.nullable() }).parse(req.body);
    if (printerId) {
      const printer = await prisma.posPrinter.findFirst({ where: { id: printerId, locationId: location.id } });
      if (!printer) throw new HttpError(400, 'Esa impresora no es de esta sucursal');
    }
    await prisma.location.update({ where: { id: location.id }, data: { posBillPrinterId: printerId } });
    res.json({ ok: true, billPrinterId: printerId });
  }),
);

// Manda la cuenta a la impresora de la sucursal. Sirve desde cualquier
// dispositivo, también desde el celular de un mesero.
posRouter.post(
  '/pos/orders/:orderId/print-bill',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!location.posBillPrinterId) throw new HttpError(409, 'No hay impresora configurada para las cuentas');
    const printer = await prisma.posPrinter.findUnique({ where: { id: location.posBillPrinterId } });
    if (!printer) throw new HttpError(409, 'No hay impresora configurada para las cuentas');
    const { seat, items: chosen } = z
      .object({
        seat: z.coerce.number().int().min(1).max(99).optional(),
        // Cuenta parcial: solo estos productos, con la cantidad de cada uno.
        items: z.array(z.object({ itemId: id, quantity: z.coerce.number().int().min(1).max(99) })).min(1).max(200).optional(),
      })
      .parse(req.body || {});
    const full = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
    const everything = full.items.filter((item) => item.status !== 'CANCELADO');
    if (everything.some((item) => item.status === 'CAPTURADO')) throw new HttpError(409, 'Envía a cocina lo pendiente antes de imprimir la cuenta');
    // Con comensal, sale solo lo suyo; con productos elegidos, solo esos; sin nada, la cuenta completa.
    const partial = Boolean(seat || chosen);
    let items = seat ? everything.filter((item) => item.seat === seat) : everything;
    if (chosen) {
      if (new Set(chosen.map((entry) => entry.itemId)).size !== chosen.length) throw new HttpError(400, 'Hay un producto repetido en la selección');
      items = chosen.map((entry) => {
        const item = everything.find((candidate) => candidate.id === entry.itemId);
        if (!item) throw new HttpError(400, 'Alguno de los productos no está en esta cuenta');
        if (entry.quantity > item.quantity) throw new HttpError(400, `De ${item.name} solo hay ${item.quantity}`);
        return { ...item, quantity: entry.quantity };
      });
    }
    if (!items.length) throw new HttpError(409, seat ? `El comensal ${seat} no tiene productos` : 'La cuenta no tiene productos');
    const discount = partial ? 0 : toCents(full.discount);
    const total = !partial && full.status === 'PAGADA' ? toCents(full.total) : Math.max(0, orderSubtotalCents(items) - discount);
    // En la cuenta completa de una mesa abierta se descuenta lo que ya pagaron.
    const paid = !partial && openOrderStatuses.includes(full.status) ? Math.min(total, paidCents(full.payments)) : 0;
    const table = [placeName(full), seat ? `comensal ${seat}` : chosen ? 'cuenta parcial' : null].filter(Boolean).join(', ') || null;
    await queueJob(
      printer,
      `Cuenta ${table || full.folio}`,
      billTicket(printer, {
        place: location.name,
        settings: printSettings(location),
        table,
        folio: full.folio,
        guests: partial ? 1 : full.guests,
        waiter: full.staff ? full.staff.name : full.openedBy ? full.openedBy.name : null,
        items: items.map((item) => ({
          quantity: item.quantity,
          name: item.name,
          amount: fromCents((toCents(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + toCents(modifier.priceDelta), 0)) * item.quantity),
          modifiers: item.modifiers.map((modifier) => modifier.name),
        })),
        discount: fromCents(discount),
        total: fromCents(total),
        paid: fromCents(paid),
        // La cuenta completa lleva el código para calificar la visita y, si la sucursal factura, facturarse.
        invoiceUrl: !partial ? invoicing.invoiceUrl(full.id) : null,
        canInvoice: invoicing.fiscalReady(location),
      }),
    );
    // La cuenta completa ya está en manos del cliente: desde aquí no se le mueve el descuento.
    if (!partial && openOrderStatuses.includes(full.status)) await prisma.posOrder.update({ where: { id: full.id }, data: { billPrintedAt: new Date() } });
    const printedBefore = await prisma.posLog.count({ where: { orderId: full.id, action: { in: ['IMPRESION_CUENTA', 'REIMPRESION'] } } });
    await audit(req, location, printedBefore ? 'REIMPRESION' : 'IMPRESION_CUENTA', `${table || `Cuenta ${full.folio}`}${printedBefore ? `, impresión número ${printedBefore + 1}` : ''}`, { amount: fromCents(total - paid), orderId: full.id });
    res.status(201).json({ ok: true, printer: printer.name });
  }),
);

// --- Lo que llama el programa de la computadora del restaurante ---

const agentLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false });

async function agentLocation(req) {
  const key = req.headers['x-agent-key'];
  if (!key || typeof key !== 'string') throw new HttpError(401, 'Falta la llave del equipo');
  const location = await prisma.location.findUnique({ where: { posAgentHash: hashKey(key) } });
  if (!location) throw new HttpError(401, 'La llave del equipo no es válida. Genera una nueva en Configuración.');
  return location;
}

// El equipo avisa que está vivo, dice qué impresoras tiene y recoge lo pendiente.
posRouter.post(
  '/pos/agent/poll',
  agentLimiter,
  handler(async (req, res) => {
    const location = await agentLocation(req);
    const body = z.object({ printers: z.array(z.string().max(200)).max(40).optional() }).parse(req.body || {});
    await prisma.location.update({
      where: { id: location.id },
      data: { posAgentSeenAt: new Date(), ...(body.printers ? { posAgentPrinters: body.printers } : {}) },
    });
    await prisma.posPrintJob.updateMany({
      where: { locationId: location.id, status: 'PENDIENTE', createdAt: { lt: new Date(Date.now() - PRINT_JOB_TTL_MS) } },
      data: { status: 'VENCIDO' },
    });
    const jobs = await prisma.posPrintJob.findMany({
      where: { locationId: location.id, status: 'PENDIENTE' },
      orderBy: { createdAt: 'asc' },
      take: 10,
      include: { printer: { select: { systemName: true } } },
    });
    res.json({ ok: true, jobs: jobs.map((job) => ({ id: job.id, printer: job.printer.systemName, title: job.title, data: job.data })) });
  }),
);

posRouter.post(
  '/pos/agent/jobs/:jobId',
  agentLimiter,
  handler(async (req, res) => {
    const location = await agentLocation(req);
    const body = z.object({ ok: z.boolean(), error: z.string().max(300).optional() }).parse(req.body);
    const job = await prisma.posPrintJob.findFirst({ where: { id: req.params.jobId, locationId: location.id } });
    if (!job) throw new HttpError(404, 'Ticket no encontrado');
    await prisma.posPrintJob.update({
      where: { id: job.id },
      data: body.ok ? { status: 'IMPRESO', printedAt: new Date(), error: null } : { status: 'ERROR', error: body.error || 'No se pudo imprimir' },
    });
    res.json({ ok: true });
  }),
);

// ---------- Sala ----------

posRouter.get(
  '/locations/:locationId/pos/floor',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const viewer = await staffFrom(req, location.businessId);
    const [areas, orders] = await Promise.all([
      prisma.posArea.findMany({
        where: { locationId: location.id, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { tables: { where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      }),
      prisma.posOrder.findMany({
        where: { locationId: location.id, status: { in: openOrderStatuses } },
        include: { items: { include: { modifiers: true } }, openedBy: { select: { name: true } }, staff: { select: { name: true } } },
        orderBy: { openedAt: 'asc' },
      }),
    ]);
    const summaries = orders.map((order) => ({
      id: order.id,
      folio: order.folio,
      tableId: order.tableId,
      type: order.type,
      channel: order.channel,
      status: order.status,
      guests: order.guests,
      customerName: order.customerName,
      scheduledAt: order.scheduledAt,
      // Programado para otro día: todavía no es un pedido de hoy.
      scheduledAhead: scheduledAhead(order),
      waiter: order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : null,
      // La mesa es de otro mesero: se ve ocupada pero no se puede abrir.
      locked: Boolean(viewer && !viewer.posManager && order.staffId && order.staffId !== viewer.id),
      openedAt: order.openedAt,
      total: fromCents(Math.max(0, orderSubtotalCents(order.items) - (isTab(order) ? employeeDeal(order.items, new Date(), order.houseAccount, tabPctOf(order)).discountCents : toCents(order.discount)))),
      employeeId: order.employeeId,
      accountId: order.accountId,
      pendingInKitchen: order.items.filter((item) => item.status === 'ENVIADO').length,
      unsent: order.items.filter((item) => item.status === 'CAPTURADO').length,
      // Tiempos en espera: fuerte o postre capturados cuando ya se mandó algo de esta cuenta.
      held: order.items.some((item) => item.sentAt && item.status !== 'CANCELADO') ? order.items.filter((item) => item.status === 'CAPTURADO' && item.course > 1).length : 0,
      // Ya salió de cocina o barra y falta llevarlo a la mesa.
      ready: order.items.filter((item) => item.status === 'LISTO').length,
    }));
    const byTable = new Map(summaries.filter((s) => s.tableId).map((s) => [s.tableId, s]));
    // Reservaciones confirmadas de hoy que todavía no llegan, por mesa.
    const todayRange = mexicoDayRange(mexicoToday());
    const reserved = await prisma.posReservation.findMany({
      where: { locationId: location.id, status: 'CONFIRMADA', tableId: { not: null }, at: { gte: new Date(Math.max(todayRange.start.getTime(), Date.now() - 45 * 60 * 1000)), lt: todayRange.end } },
      orderBy: { at: 'desc' },
      select: { tableId: true, name: true, at: true, guests: true },
    });
    const reservedByTable = new Map(reserved.map((row) => [row.tableId, { name: row.name, at: row.at, time: reservationClock(row.at).time, guests: row.guests }]));
    res.json({
      ok: true,
      areas: areas.map((area) => ({
        ...area,
        tables: area.tables.map((table) => ({ ...table, order: byTable.get(table.id) || null, reservation: reservedByTable.get(table.id) || null })),
      })),
      ordersWithoutTable: summaries.filter((s) => !s.tableId),
      turn: await openTurnOf(location.id).then((turn) => (turn ? { id: turn.id, openedAt: turn.openedAt, openedByName: turn.openedByName } : null)),
    });
  }),
);

// ---------- Órdenes ----------

posRouter.post(
  '/locations/:locationId/pos/orders',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    await requireFreshTurn(location.id);
    const { customerPhone, customerAddress, ...data } = orderSchema.parse(req.body);
    const staff = await staffFrom(req, location.businessId);
    const type = data.type || (data.tableId ? 'MESA' : 'MOSTRADOR');
    if (data.scheduledAt) {
      if (type !== 'PARA_LLEVAR' && type !== 'ENTREGA') throw new HttpError(400, 'Solo un pedido para llevar o a domicilio se puede programar');
      if (new Date(data.scheduledAt).getTime() < Date.now()) throw new HttpError(400, 'La fecha del pedido ya pasó');
      data.scheduledAt = new Date(data.scheduledAt);
    }
    if (type === 'ENTREGA' && !customerAddress) throw new HttpError(400, 'Un pedido a domicilio necesita la dirección');
    if (type === 'EMPLEADO') {
      if (!data.employeeId) throw new HttpError(400, 'Elige de quién es la cuenta');
      // Con PIN de mesero solo se abre la cuenta propia; un gerente o la administración abre la de cualquiera.
      if (staff && !staff.posManager && staff.id !== data.employeeId) throw new HttpError(403, 'Solo puedes abrir tu propia cuenta. La de alguien más la abre un gerente.');
      const employee = await prisma.employee.findFirst({ where: { id: data.employeeId, businessId: location.businessId, active: true, status: 'ACTIVO' }, select: { id: true, name: true, posHouseAccount: true } });
      if (!employee) throw new HttpError(404, 'Esa persona no está en el equipo');
      // Una sola cuenta abierta por persona: si ya tiene, se sigue en esa.
      const existing = await prisma.posOrder.findFirst({ where: { locationId: location.id, type: 'EMPLEADO', employeeId: employee.id, status: { in: openOrderStatuses } }, include: orderInclude });
      if (existing) {
        res.json({ ok: true, order: presentOrder(existing) });
        return;
      }
      data.customerName = employee.name;
      data.houseAccount = employee.posHouseAccount;
      data.tabPct = staffPctOf(location);
      data.tableId = undefined;
    } else {
      data.employeeId = undefined;
    }
    let sharedAccount = false;
    if (type === 'CUENTA') {
      if (!data.accountId) throw new HttpError(400, 'Elige la cuenta');
      const account = await prisma.posAccount.findFirst({ where: { id: data.accountId, locationId: location.id, active: true } });
      if (!account) throw new HttpError(404, 'Esa cuenta no existe');
      // Una sola cuenta abierta: todo lo que pidan se va sumando ahí.
      const existing = await prisma.posOrder.findFirst({ where: { locationId: location.id, type: 'CUENTA', accountId: account.id, status: { in: openOrderStatuses } }, include: orderInclude });
      if (existing) {
        res.json({ ok: true, order: presentOrder(existing) });
        return;
      }
      data.customerName = account.name;
      data.tabPct = account.discountPct;
      data.tableId = undefined;
      sharedAccount = true;
    } else {
      data.accountId = undefined;
    }
    // Para llevar y a domicilio: el cliente queda en el directorio, por su teléfono.
    const phone = phoneDigits(customerPhone);
    if (customerPhone && !phone) throw new HttpError(400, 'El teléfono debe tener 10 dígitos');
    if ((type === 'PARA_LLEVAR' || type === 'ENTREGA') && data.customerName) {
      if (phone) {
        const customer = await prisma.posCustomer.upsert({
          where: { businessId_phone: { businessId: location.businessId, phone } },
          create: { businessId: location.businessId, phone, name: data.customerName, address: customerAddress || null, source: 'QUADRE' },
          update: { name: data.customerName, ...(customerAddress ? { address: customerAddress } : {}) },
        });
        data.customerId = customer.id;
      }
      const lines = [phone ? `Tel. ${phone}` : null, type === 'ENTREGA' ? `Dirección: ${customerAddress}` : null, data.notes || null].filter(Boolean);
      if (lines.length) data.notes = lines.join('\n');
    }
    if (type === 'MESA' && !data.tableId) throw new HttpError(400, 'Una orden de mesa necesita tableId');

    if (data.tableId) {
      const table = await prisma.posTable.findFirst({
        where: { id: data.tableId, active: true, area: { locationId: location.id } },
      });
      if (!table) throw new HttpError(400, 'La mesa no pertenece a esta sucursal');
      const busy = await prisma.posOrder.findFirst({
        where: { tableId: table.id, status: { in: openOrderStatuses } },
        select: { id: true },
      });
      if (busy) throw new HttpError(409, 'La mesa ya tiene una orden abierta');
    }

    // Folio consecutivo por sucursal. Si dos órdenes chocan, se reintenta.
    let order = null;
    for (let attempt = 0; attempt < 3 && !order; attempt += 1) {
      const last = await prisma.posOrder.aggregate({ where: { locationId: location.id }, _max: { folio: true } });
      try {
        order = await prisma.posOrder.create({
          data: {
            ...data,
            type,
            locationId: location.id,
            folio: (last._max.folio || 0) + 1,
            openedById: accountId(req),
            // Una cuenta común no es de un mesero: cualquiera del equipo le puede agregar.
            staffId: staff && !sharedAccount ? staff.id : null,
          },
          include: orderInclude,
        });
      } catch (error) {
        if (!error || error.code !== 'P2002' || attempt === 2) throw error;
      }
    }
    res.status(201).json({ ok: true, order: presentOrder(order) });
  }),
);

posRouter.get(
  '/pos/orders/:orderId',
  posAuth,
  handler(async (req, res) => {
    const access = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, access.order, access.location.businessId);
    const order = await prisma.posOrder.findUnique({ where: { id: req.params.orderId }, include: orderInclude });
    res.json({ ok: true, order: presentOrder(order) });
  }),
);

// Agrega productos a una cuenta abierta, con el precio y las opciones vigentes del menú.
// Lo usan la captura normal y "repetir ronda".
async function addItemsToOrder(order, location, items) {
  const products = await prisma.menuProduct.findMany({
    where: { id: { in: items.map((item) => item.productId) }, businessId: location.businessId, active: true },
    include: { category: { select: { name: true } }, modifierGroups: { include: { group: { include: { options: { where: { active: true } } } } } } },
  });
  const productById = new Map(products.map((product) => [product.id, product]));
  const gone = products.find(isSoldOut);
  if (gone) throw new HttpError(409, `${gone.name} está agotado hoy`);
  const offDay = products.find((product) => !soldToday(product));
  if (offDay) {
    throw new HttpError(409, `${offDay.name} solo se vende los ${offDay.days.map((day) => weekdayNames[day]).join(', ')}`);
  }

  const rows = items.map((item) => {
    const product = productById.get(item.productId);
    if (!product) throw new HttpError(400, 'Algún producto no existe o está inactivo');
    const chosen = new Set(item.modifierOptionIds || []);
    const modifiers = [];
    for (const { group } of product.modifierGroups) {
      const picked = group.options.filter((option) => chosen.has(option.id));
      if (picked.length < group.minSelect || picked.length > group.maxSelect) {
        throw new HttpError(400, `Revisa "${group.name}" en ${product.name}`);
      }
      picked.forEach((option) => {
        chosen.delete(option.id);
        modifiers.push({ optionId: option.id, name: option.name, priceDelta: option.priceDelta });
      });
    }
    if (chosen.size) throw new HttpError(400, `Algún modificador no aplica a ${product.name}`);
    return {
      orderId: order.id,
      productId: product.id,
      // Promoción: se vende solo ciertos días o está en la categoría de promos.
      promo: (product.days || []).length > 0 || /promo/i.test(product.category.name),
      name: product.name,
      unitPrice: product.price,
      quantity: item.quantity || 1,
      course: item.course || 1,
      notes: item.notes,
      seat: item.seat || null,
      modifiers: { create: modifiers },
    };
  });

  await prisma.$transaction(rows.map((data) => prisma.posOrderItem.create({ data })));
  // Si ya había pedido la cuenta y agregan algo, la orden vuelve a abierta
  // y la cuenta impresa deja de valer: hay que imprimirla otra vez.
  const updated = await prisma.posOrder.update({
    where: { id: order.id },
    data: { status: 'ABIERTA', billPrintedAt: null },
    include: orderInclude,
  });
  return updated;
}

posRouter.post(
  '/pos/orders/:orderId/items',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const { items } = addItemsSchema.parse(req.body);
    const updated = await addItemsToOrder(order, location, items);
    res.status(201).json({ ok: true, order: presentOrder(updated) });
  }),
);

// Cambiar al mesero de una cuenta abierta: lo hace un gerente o la administración. La venta y la
// propina de esa cuenta pasan a contar para el mesero nuevo.
posRouter.get(
  '/pos/orders/:orderId/waiters',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireAuthorizer(req, location, membership);
    const staff = await prisma.employee.findMany({
      where: { businessId: location.businessId, active: true, status: 'ACTIVO', posPinHash: { not: null } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    res.json({ ok: true, current: order.staffId, waiters: staff });
  }),
);

posRouter.patch(
  '/pos/orders/:orderId/waiter',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireAuthorizer(req, location, membership);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (tabTypes.includes(order.type)) throw new HttpError(400, 'Esta cuenta no lleva mesero');
    const { staffId } = z.object({ staffId: z.string().trim().min(1).max(60) }).parse(req.body);
    if (staffId === order.staffId) throw new HttpError(400, 'La cuenta ya es de ese mesero');
    const next = await activeStaff(staffId, location.businessId);
    if (!next) throw new HttpError(400, 'Ese mesero no está activo en el equipo');
    const before = order.staffId ? await prisma.employee.findUnique({ where: { id: order.staffId }, select: { name: true } }) : null;
    const updated = await prisma.posOrder.update({ where: { id: order.id }, data: { staffId: next.id }, include: orderInclude });
    await audit(req, location, 'CAMBIO_MESERO', `${placeName(updated) || `Cuenta ${updated.folio}`}: de ${before ? before.name : 'sin mesero'} a ${next.name}`);
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Programar un pedido para llevar o a domicilio para otro día, cambiarle la fecha o pasarlo a hoy.
posRouter.patch(
  '/pos/orders/:orderId/schedule',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (order.type !== 'PARA_LLEVAR' && order.type !== 'ENTREGA') throw new HttpError(400, 'Solo un pedido para llevar o a domicilio se puede programar');
    const { scheduledAt } = z.object({ scheduledAt: z.string().datetime().nullable() }).parse(req.body);
    if (scheduledAt) {
      if (new Date(scheduledAt).getTime() < Date.now()) throw new HttpError(400, 'La fecha del pedido ya pasó');
      const sent = await prisma.posOrderItem.count({ where: { orderId: order.id, sentAt: { not: null }, status: { not: 'CANCELADO' } } });
      if (sent && scheduledAhead({ scheduledAt })) throw new HttpError(409, 'Este pedido ya tiene productos en cocina; no se puede programar para otro día');
    }
    const updated = await prisma.posOrder.update({ where: { id: order.id }, data: { scheduledAt: scheduledAt ? new Date(scheduledAt) : null }, include: orderInclude });
    await audit(req, location, 'PEDIDO_PROGRAMADO', `${placeName(updated) || `Cuenta ${updated.folio}`}: ${scheduledAt ? `para el ${scheduleLabel(scheduledAt)}` : 'se pasó a hoy'}`);
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Reimprimir una comanda ya enviada: sale otra vez en la impresora de su estación, marcada como
// reimpresión. No vuelve a mandar nada al monitor ni cambia la cuenta.
posRouter.post(
  '/pos/orders/:orderId/reprint',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    const { sentAt, itemId } = z.object({ sentAt: z.string().datetime().optional(), itemId: z.string().trim().min(1).max(60).optional() }).parse(req.body || {});
    const full = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
    const sent = full.items.filter((item) => item.sentAt && item.status !== 'CANCELADO');
    if (!sent.length) throw new HttpError(409, 'Esta cuenta aún no tiene una comanda enviada');
    // Un solo producto, una comanda por su hora o, sin indicar cuál, la última que se envió.
    const wanted = sentAt ? new Date(sentAt).getTime() : Math.max(...sent.map((item) => item.sentAt.getTime()));
    const round = itemId ? sent.filter((item) => item.id === itemId) : sent.filter((item) => item.sentAt.getTime() === wanted);
    if (!round.length) throw new HttpError(404, itemId ? 'Ese producto no está enviado en esta cuenta' : 'Esa comanda ya no está en la cuenta');
    const stations = await prisma.posStation.findMany({ where: { locationId: full.locationId, active: true, kind: 'PRODUCCION' } });
    const printed = await queueKitchenTickets(full, round.map((item) => item.id), stations, true);
    if (!printed) throw new HttpError(409, itemId ? 'Ese producto sale en una estación sin impresora; se ve en el Monitor' : 'Esos productos salen en una estación sin impresora; se ven en el Monitor');
    await audit(req, location, 'COMANDA_REIMPRESA', `${placeName(full) || `Cuenta ${full.folio}`}: ${round.map((item) => `${item.quantity} ${item.name}`).join(', ')}`);
    res.json({ ok: true, printed, items: round.length });
  }),
);

// Repetir ronda: vuelve a capturar lo último que se envió de esta cuenta, sin enviarlo todavía.
posRouter.post(
  '/pos/orders/:orderId/repeat-round',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const sent = await prisma.posOrderItem.findMany({
      where: { orderId: order.id, status: { not: 'CANCELADO' }, sentAt: { not: null } },
      include: { modifiers: true },
      orderBy: { sentAt: 'desc' },
    });
    if (!sent.length) throw new HttpError(409, 'Esta cuenta aún no tiene una ronda enviada');
    const last = sent[0].sentAt.getTime();
    const round = sent.filter((item) => item.sentAt.getTime() === last);
    const missing = round.find((item) => !item.productId);
    if (missing) throw new HttpError(409, `${missing.name} ya no está en el menú; captura la ronda a mano`);
    const updated = await addItemsToOrder(
      order,
      location,
      round.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        notes: item.notes || undefined,
        seat: item.seat || undefined,
        course: item.course || 1,
        modifierOptionIds: item.modifiers.map((modifier) => modifier.optionId).filter(Boolean),
      })),
    );
    res.status(201).json({ ok: true, repeated: round.length, order: presentOrder(updated) });
  }),
);

// Envía a producción lo capturado y lo rutea a la estación de su categoría.
posRouter.post(
  '/pos/orders/:orderId/send',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (scheduledAhead(order)) throw new HttpError(409, `Este pedido está programado para el ${scheduleLabel(order.scheduledAt)}. Ese día se envía a cocina; si lo quieren antes, pásalo a hoy.`);
    const { course } = sendSchema.parse(req.body || {});

    const [pending, stations] = await Promise.all([
      prisma.posOrderItem.findMany({
        // Con "course" se manda solo ese tiempo; lo demás se queda en espera.
        where: { orderId: order.id, status: 'CAPTURADO', ...(course ? { course } : {}) },
        include: { product: { select: { categoryId: true } } },
      }),
      prisma.posStation.findMany({
        where: { locationId: order.locationId, active: true, kind: 'PRODUCCION' },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { categories: { select: { categoryId: true } } },
      }),
    ]);
    if (!pending.length) throw new HttpError(409, course ? `No hay nada de ${courseNames[course].toLowerCase()} por enviar` : 'No hay productos nuevos por enviar');

    const stationByCategory = new Map();
    stations.forEach((station) => {
      station.categories.forEach(({ categoryId }) => {
        if (!stationByCategory.has(categoryId)) stationByCategory.set(categoryId, station.id);
      });
    });

    const sentAt = new Date();
    const withoutStation = [];
    await prisma.$transaction(
      pending.map((item) => {
        const stationId = (item.product && stationByCategory.get(item.product.categoryId)) || null;
        if (!stationId) withoutStation.push(item.name);
        return prisma.posOrderItem.update({ where: { id: item.id }, data: { status: 'ENVIADO', stationId, sentAt } });
      }),
    );
    const updated = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
    // Si la estación tiene impresora, su comanda queda en espera del equipo local.
    // Que falle la impresión nunca debe impedir que la orden llegue al monitor.
    try {
      await queueKitchenTickets(updated, pending.map((item) => item.id), stations);
    } catch (error) {
      console.error('No se pudo encolar la comanda', error);
    }
    // withoutStation: productos cuya categoría no tiene estación; no aparecen en ningún monitor.
    res.json({ ok: true, order: presentOrder(updated), sent: pending.length, withoutStation });
  }),
);

// Cambia cuántas personas son o si la mesa va junta o con cuentas separadas.
posRouter.patch(
  '/pos/orders/:orderId',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const data = z
      .object({ guests: z.coerce.number().int().min(1).max(99).optional(), separate: z.boolean().optional() })
      .refine((value) => Object.keys(value).length > 0, atLeastOne)
      .parse(req.body);
    if (data.guests !== undefined) {
      const highest = await prisma.posOrderItem.aggregate({ where: { orderId: order.id, status: { not: 'CANCELADO' } }, _max: { seat: true } });
      if ((highest._max.seat || 0) > data.guests) throw new HttpError(409, `El comensal ${highest._max.seat} ya tiene productos; pásalos a otro antes de quitarlo`);
    }
    const updated = await prisma.posOrder.update({ where: { id: order.id }, data, include: orderInclude });
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Pasa un producto a otro comensal (o a "para compartir", con null).
posRouter.post(
  '/pos/order-items/:itemId/seat',
  posAuth,
  handler(async (req, res) => {
    const { seat } = z.object({ seat: z.coerce.number().int().min(1).max(99).nullable() }).parse(req.body);
    const current = await requireItemAccess(req.userId, req.params.itemId);
    if (!openOrderStatuses.includes(current.order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (current.paidAt) throw new HttpError(409, 'Este producto ya está pagado');
    const access = await requireLocationAccess(req.userId, current.order.locationId);
    await requireOwnOrder(req, current.order, access.location.businessId);
    if (seat && seat > current.order.guests) throw new HttpError(400, `En esta mesa hay ${current.order.guests} comensales`);
    await prisma.posOrderItem.update({ where: { id: current.id }, data: { seat } });
    const updated = await prisma.posOrder.findUnique({ where: { id: current.orderId }, include: orderInclude });
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Cambia la cuenta completa a otra mesa libre de la misma sucursal.
posRouter.post(
  '/pos/orders/:orderId/move',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const { tableId } = moveSchema.parse(req.body);
    if (tableId === order.tableId) throw new HttpError(400, 'La cuenta ya está en esa mesa');
    const table = await prisma.posTable.findFirst({
      where: { id: tableId, active: true, area: { locationId: order.locationId, active: true } },
    });
    if (!table) throw new HttpError(400, 'La mesa no pertenece a esta sucursal');
    const busy = await prisma.posOrder.findFirst({
      where: { tableId, status: { in: openOrderStatuses } },
      select: { id: true },
    });
    if (busy) throw new HttpError(409, 'Esa mesa ya tiene una cuenta abierta');
    const updated = await prisma.posOrder.update({
      where: { id: order.id },
      data: { tableId, type: 'MESA' },
      include: orderInclude,
    });
    const origin = order.tableId ? await prisma.posTable.findUnique({ where: { id: order.tableId }, select: { name: true } }) : null;
    await audit(req, location, 'CAMBIO_MESA', `Cuenta ${order.folio}: de ${origin ? origin.name : 'sin mesa'} a ${table.name}`, { orderId: order.id });
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Pasa algunos productos a otra mesa: a la cuenta que ya tenga abierta o, si
// está libre, a una cuenta nueva del mismo mesero.
posRouter.post(
  '/pos/orders/:orderId/move-items',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (isTab(order)) throw new HttpError(400, 'De esta cuenta no se pasan productos a una mesa');
    const { tableId, itemIds } = moveItemsSchema.parse(req.body);
    if (tableId === order.tableId) throw new HttpError(400, 'Esos productos ya están en esa mesa');
    const wanted = [...new Set(itemIds)];
    const items = await prisma.posOrderItem.findMany({ where: { id: { in: wanted }, orderId: order.id } });
    if (items.length !== wanted.length) throw new HttpError(400, 'Alguno de esos productos no es de esta cuenta');
    if (items.some((item) => item.status === 'CANCELADO')) throw new HttpError(400, 'Un producto cancelado no se puede pasar');
    if (items.some((item) => item.paidAt)) throw new HttpError(409, 'Un producto ya pagado no se puede pasar');
    const table = await prisma.posTable.findFirst({
      where: { id: tableId, active: true, area: { locationId: order.locationId, active: true } },
    });
    if (!table) throw new HttpError(400, 'La mesa no pertenece a esta sucursal');
    let target = await prisma.posOrder.findFirst({ where: { tableId, status: { in: openOrderStatuses } } });
    if (target) {
      await requireOwnOrder(req, target, location.businessId);
    } else {
      await requireFreshTurn(location.id);
      for (let attempt = 0; attempt < 3 && !target; attempt += 1) {
        const last = await prisma.posOrder.aggregate({ where: { locationId: location.id }, _max: { folio: true } });
        try {
          target = await prisma.posOrder.create({
            data: { type: 'MESA', tableId, locationId: location.id, folio: (last._max.folio || 0) + 1, openedById: accountId(req), staffId: order.staffId },
          });
        } catch (error) {
          if (!error || error.code !== 'P2002' || attempt === 2) throw error;
        }
      }
    }
    // En la otra mesa los comensales son otros: el producto llega "para compartir".
    await prisma.posOrderItem.updateMany({ where: { id: { in: wanted }, orderId: order.id }, data: { orderId: target.id, seat: null } });
    const [from, to] = await Promise.all([
      prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude }),
      prisma.posOrder.findUnique({ where: { id: target.id }, include: orderInclude }),
    ]);
    const names = items.map((item) => `${item.quantity} ${item.name}`).join(', ');
    await audit(req, location, 'PRODUCTOS_MOVIDOS', `De ${placeName(from) || `cuenta ${from.folio}`} a ${table.name}: ${names}`, { orderId: order.id, amount: fromCents(orderSubtotalCents(items)) });
    res.json({ ok: true, order: presentOrder(from), target: presentOrder(to) });
  }),
);

// Junta esta cuenta con la de otra mesa: todo lo que tenía se va a la otra
// cuenta y esta mesa queda libre.
posRouter.post(
  '/pos/orders/:orderId/merge',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (isTab(order)) throw new HttpError(400, 'Esta cuenta no se junta con una mesa');
    const { tableId } = moveSchema.parse(req.body);
    if (tableId === order.tableId) throw new HttpError(400, 'Es la misma mesa');
    const target = await prisma.posOrder.findFirst({ where: { tableId, locationId: order.locationId, status: { in: openOrderStatuses } }, include: { table: { select: { name: true } } } });
    if (!target) throw new HttpError(409, 'Esa mesa no tiene cuenta abierta. Para pasarla a una mesa libre usa "Cambiar de mesa".');
    await requireOwnOrder(req, target, location.businessId);
    const [payments, items] = await Promise.all([
      prisma.posPayment.count({ where: { orderId: order.id } }),
      prisma.posOrderItem.findMany({ where: { orderId: order.id } }),
    ]);
    if (payments > 0) throw new HttpError(409, 'Esta cuenta ya tiene cobros; termina de cobrarla en su mesa');
    const live = items.filter((item) => item.status !== 'CANCELADO');
    const origin = placeName({ ...order, table: order.tableId ? await prisma.posTable.findUnique({ where: { id: order.tableId }, select: { name: true } }) : null }) || `Cuenta ${order.folio}`;
    // Lo cancelado también se va, para que su historial no se pierda al cerrar esta cuenta.
    await prisma.$transaction([
      prisma.posOrderItem.updateMany({ where: { orderId: order.id }, data: { orderId: target.id, seat: null } }),
      prisma.posOrder.update({ where: { id: target.id }, data: { guests: Math.min(99, target.guests + order.guests), status: 'ABIERTA' } }),
      prisma.posOrder.delete({ where: { id: order.id } }),
    ]);
    const merged = await prisma.posOrder.findUnique({ where: { id: target.id }, include: orderInclude });
    await audit(req, location, 'MESAS_JUNTAS', `${origin} (cuenta ${order.folio}) se juntó con ${target.table ? target.table.name : `cuenta ${target.folio}`}: ${live.length} productos`, { orderId: target.id, amount: fromCents(orderSubtotalCents(live)) });
    res.json({ ok: true, order: presentOrder(merged) });
  }),
);

// Lo que ya salió de cocina o barra y falta llevar a la mesa.
posRouter.get(
  '/locations/:locationId/pos/ready',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await staffFrom(req, location.businessId);
    const items = await prisma.posOrderItem.findMany({
      where: { status: 'LISTO', order: { locationId: location.id, status: { in: openOrderStatuses } } },
      orderBy: { readyAt: 'asc' },
      include: {
        modifiers: true,
        station: { select: { name: true } },
        order: { include: { table: { select: { name: true, area: { select: { name: true } } } }, staff: { select: { id: true, name: true } }, openedBy: { select: { name: true } } } },
      },
    });
    const now = Date.now();
    const tickets = new Map();
    items.forEach(({ order, ...item }) => {
      if (!tickets.has(order.id)) {
        tickets.set(order.id, {
          orderId: order.id,
          folio: order.folio,
          place: placeName(order) || `Cuenta ${order.folio}`,
          area: order.table && order.table.area ? order.table.area.name : null,
          waiter: order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : null,
          // Con PIN de mesero: lo suyo va primero. Lo que no tiene mesero es de todos.
          mine: Boolean(staff && (!order.staffId || order.staffId === staff.id)),
          since: item.readyAt,
          items: [],
        });
      }
      tickets.get(order.id).items.push({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        notes: item.notes,
        details: item.modifiers.map((modifier) => modifier.name),
        station: item.station ? item.station.name : null,
        readyAt: item.readyAt,
      });
    });
    const list = [...tickets.values()].map((ticket) => ({ ...ticket, minutes: ticket.since ? Math.floor((now - new Date(ticket.since).getTime()) / 60000) : 0 }));
    res.json({ ok: true, tickets: list, total: items.length });
  }),
);

// El mesero marca que ya llevó a la mesa todo lo que estaba listo (o solo algunos productos).
posRouter.post(
  '/pos/orders/:orderId/delivered',
  posAuth,
  handler(async (req, res) => {
    const { order } = await requireOrderAccess(req.userId, req.params.orderId);
    const { itemIds } = deliveredSchema.parse(req.body || {});
    const done = await prisma.posOrderItem.updateMany({
      where: { orderId: order.id, status: 'LISTO', ...(itemIds && itemIds.length ? { id: { in: itemIds } } : {}) },
      data: { status: 'ENTREGADO', deliveredAt: new Date() },
    });
    res.json({ ok: true, delivered: done.count });
  }),
);

posRouter.post(
  '/pos/orders/:orderId/request-bill',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireOwnOrder(req, order, location.businessId);
    if (order.status !== 'ABIERTA') throw new HttpError(409, 'La orden no está abierta');
    const updated = await prisma.posOrder.update({
      where: { id: order.id },
      // Pedir la cuenta es imprimirla (también cuando sale por el navegador, sin impresora).
      data: { status: 'PIDIO_CUENTA', billPrintedAt: new Date() },
      include: orderInclude,
    });
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// ---------- Monitores de producción ----------

posRouter.get(
  '/pos/stations/:stationId/tickets',
  posAuth,
  handler(async (req, res) => {
    const station = await prisma.posStation.findUnique({ where: { id: req.params.stationId } });
    if (!station) throw new HttpError(404, 'Estación no encontrada');
    await requireLocationAccess(req.userId, station.locationId);

    // Producción ve lo enviado a su estación; despacho ve todo lo que ya está listo.
    const where =
      station.kind === 'DESPACHO'
        ? { status: 'LISTO', order: { locationId: station.locationId, status: { not: 'CANCELADA' } } }
        : { status: 'ENVIADO', stationId: station.id, order: { status: { not: 'CANCELADA' } } };
    const items = await prisma.posOrderItem.findMany({
      where,
      orderBy: { sentAt: 'asc' },
      include: {
        modifiers: true,
        order: {
          select: {
            id: true,
            folio: true,
            status: true,
            type: true,
            channel: true,
            customerName: true,
            externalRef: true,
            table: { select: { name: true, area: { select: { name: true } } } },
          },
        },
      },
    });

    const now = Date.now();
    const tickets = new Map();
    items.forEach(({ order, ...item }) => {
      if (!tickets.has(order.id)) tickets.set(order.id, { order, since: item.sentAt, items: [] });
      tickets.get(order.id).items.push(item);
    });
    const list = [...tickets.values()].map((ticket) => {
      const minutes = ticket.since ? Math.floor((now - new Date(ticket.since).getTime()) / 60000) : 0;
      let level = 'A_TIEMPO';
      if (minutes >= station.lateAfterMin) level = 'ATRASADA';
      else if (minutes >= station.warnAfterMin) level = 'POR_VENCER';
      return { ...ticket, minutes, level };
    });
    res.json({ ok: true, station, serverTime: new Date(now).toISOString(), tickets: list });
  }),
);

async function requireItemAccess(userId, itemId, roles = []) {
  const item = await prisma.posOrderItem.findUnique({ where: { id: itemId }, include: { order: true } });
  if (!item) throw new HttpError(404, 'Producto de la orden no encontrado');
  await requireLocationAccess(userId, item.order.locationId, roles);
  return item;
}

// Comentario para cocina. Solo mientras el producto no se ha enviado: después
// la cocina ya lo está preparando con lo que vio en su monitor.
posRouter.patch(
  '/pos/order-items/:itemId',
  posAuth,
  handler(async (req, res) => {
    const { notes, course } = itemNoteSchema.parse(req.body);
    const item = await requireItemAccess(req.userId, req.params.itemId);
    const itemLocation = await prisma.location.findUnique({ where: { id: item.order.locationId }, select: { businessId: true } });
    await requireOwnOrder(req, item.order, itemLocation.businessId);
    if (item.status !== 'CAPTURADO') throw new HttpError(409, 'Este producto ya se envió a cocina; el comentario ya no se puede cambiar');
    const updated = await prisma.posOrderItem.update({ where: { id: item.id }, data: { ...(notes !== undefined ? { notes: notes || null } : {}), ...(course !== undefined ? { course } : {}) } });
    res.json({ ok: true, item: updated });
  }),
);

posRouter.post(
  '/pos/order-items/:itemId/ready',
  posAuth,
  handler(async (req, res) => {
    const item = await requireItemAccess(req.userId, req.params.itemId);
    if (item.status !== 'ENVIADO') throw new HttpError(409, 'Este producto no está en producción');
    const updated = await prisma.posOrderItem.update({
      where: { id: item.id },
      data: { status: 'LISTO', readyAt: new Date() },
    });
    res.json({ ok: true, item: updated });
  }),
);

posRouter.post(
  '/pos/order-items/:itemId/delivered',
  posAuth,
  handler(async (req, res) => {
    const item = await requireItemAccess(req.userId, req.params.itemId);
    if (item.status !== 'LISTO') throw new HttpError(409, 'Este producto aún no está listo');
    const updated = await prisma.posOrderItem.update({
      where: { id: item.id },
      data: { status: 'ENTREGADO', deliveredAt: new Date() },
    });
    res.json({ ok: true, item: updated });
  }),
);

// Lo capturado y aún no enviado lo cancela quien lo capturó; lo ya enviado
// a producción requiere gerente o superior, siempre con motivo.
posRouter.post(
  '/pos/order-items/:itemId/cancel',
  posAuth,
  handler(async (req, res) => {
    const { reason } = cancelSchema.parse(req.body);
    const current = await requireItemAccess(req.userId, req.params.itemId);
    if (current.status === 'CANCELADO') throw new HttpError(409, 'Este producto ya está cancelado');
    if (!openOrderStatuses.includes(current.order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (current.paidAt) throw new HttpError(409, 'Este producto ya está pagado');
    const access = await requireLocationAccess(req.userId, current.order.locationId);
    await requireOwnOrder(req, current.order, access.location.businessId);
    const staff =
      current.status !== 'CAPTURADO'
        ? await requireAuthorizer(req, access.location, access.membership)
        : await staffFrom(req, access.location.businessId);
    const updated = await prisma.posOrderItem.update({
      where: { id: current.id },
      data: {
        status: 'CANCELADO',
        cancelledAt: new Date(),
        cancelledById: accountId(req),
        cancelledByStaffId: staff ? staff.id : null,
        cancelReason: reason,
      },
    });
    res.json({ ok: true, item: updated });
  }),
);

// ---------- Cobro ----------

posRouter.post(
  '/pos/orders/:orderId/pay',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const { payments, discount, discountReason, courtesy } = paySchema.parse(req.body);
    const cashier = await requireOwnOrder(req, order, location.businessId);
    requireCanCharge(cashier);
    await requireOpenTurn(location.id);

    const items = await prisma.posOrderItem.findMany({ where: { orderId: order.id }, include: { modifiers: true } });
    const active = items.filter((item) => item.status !== 'CANCELADO');
    if (!active.length) throw new HttpError(409, 'La orden no tiene productos por cobrar');
    if (active.some((item) => item.status === 'CAPTURADO')) {
      throw new HttpError(409, 'Hay productos sin enviar a producción; envíalos o cancélalos antes de cobrar');
    }

    const subtotal = orderSubtotalCents(items);
    // En cuentas de empleado el descuento lo pone el sistema; lo que mande la pantalla se ignora.
    const isEmployee = isTab(order);
    if (isEmployee && order.houseAccount) throw new HttpError(409, 'Esta es una cuenta de la casa: se cierra sin cobro');
    // Si ya se cobraron productos por separado, aquí solo se cobra lo que falta.
    const before = paidCents(await prisma.posPayment.findMany({ where: { orderId: order.id }, select: { amount: true } }));
    // Cortesía: se regala todo lo que falta por cobrar.
    // Si la cuenta ya trae un descuento autorizado y no se manda otro, se cobra con ese.
    const stored = !isEmployee && order.discountByName ? toCents(order.discount) : 0;
    const discountCents = isEmployee ? employeeDeal(items, new Date(), order.houseAccount, tabPctOf(order)).discountCents : courtesy ? subtotal - before : discount === undefined ? stored : toCents(discount);
    if (discountCents > subtotal - before) throw new HttpError(400, 'El descuento no puede ser mayor que lo que falta por cobrar');
    let discountByName = null;
    const preApproved = !courtesy && stored > 0 && discountCents === stored;
    if (preApproved) {
      // Ya lo autorizó alguien al ponerlo: cualquiera puede cobrarlo.
      discountByName = order.discountByName;
    } else if (discountCents > 0 && !isEmployee) {
      if (order.billPrintedAt) throw new HttpError(409, billPrintedMessage);
      const authorizer = await requireAuthorizer(req, location, membership);
      if (!discountReason || discountReason.length < 2) throw new HttpError(400, courtesy ? 'Escribe el motivo de la cortesía' : 'Escribe el motivo del descuento');
      discountByName = await actorName(req, authorizer);
    }
    const total = subtotal - discountCents;
    const due = total - before;
    const paid = payments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
    if (paid !== due) {
      throw new HttpError(400, `Los pagos suman $${fromCents(paid)} y ${before ? 'falta por cobrar' : 'el total es'} $${fromCents(due)}`);
    }

    const accountIds = [...new Set(payments.map((payment) => payment.moneyAccountId).filter(Boolean))];
    if (accountIds.length) {
      const found = await prisma.moneyAccount.count({
        where: { id: { in: accountIds }, businessId: location.businessId, active: true },
      });
      if (found !== accountIds.length) throw new HttpError(400, 'Alguna cuenta no pertenece a este negocio');
    }

    const closedAt = new Date();
    const [, , updated] = await prisma.$transaction([
      prisma.posOrderItem.updateMany({ where: { orderId: order.id, status: { not: 'CANCELADO' }, paidAt: null }, data: { paidAt: closedAt } }),
      prisma.posPayment.createMany({
        data: payments.map((payment) => ({
          orderId: order.id,
          method: payment.method,
          amount: fromCents(toCents(payment.amount)),
          tip: fromCents(toCents(payment.tip)),
          moneyAccountId: payment.moneyAccountId,
          reference: payment.reference,
          createdById: accountId(req),
          staffId: cashier ? cashier.id : null,
        })),
      }),
      prisma.posOrder.update({
        // El status en el where evita cobrar dos veces la misma orden.
        where: { id: order.id, status: { in: openOrderStatuses } },
        data: {
          status: 'PAGADA',
          subtotal: fromCents(subtotal),
          discount: fromCents(discountCents),
          total: fromCents(total),
          closedAt,
          ...(preApproved ? {} : discountByName ? { discountByName, discountReason, discountKind: courtesy ? 'CORTESIA' : null } : { discountByName: null, discountReason: null, discountKind: null }),
        },
        include: orderInclude,
      }),
    ]);
    if (discountByName && !preApproved) {
      await audit(req, location, courtesy ? 'CORTESIA' : 'DESCUENTO', `${placeName(updated) || `Cuenta ${updated.folio}`}: ${discountReason}`, { amount: fromCents(discountCents), orderId: order.id });
    }
    res.json({ ok: true, order: updated });
  }),
);

// Pone o quita un descuento en una cuenta abierta, antes de cobrarla. Así la
// cuenta impresa ya sale con el descuento. Con 0 se quita.
posRouter.post(
  '/pos/orders/:orderId/discount',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if (isTab(order)) throw new HttpError(400, 'El descuento de esta cuenta lo pone el sistema');
    if (order.billPrintedAt) throw new HttpError(409, billPrintedMessage);
    const authorizer = await requireAuthorizer(req, location, membership);
    const { discount, discountReason } = z.object({ discount: z.coerce.number().min(0).max(1000000), discountReason: z.string().trim().max(200).optional() }).parse(req.body);
    const [items, payments] = await Promise.all([
      prisma.posOrderItem.findMany({ where: { orderId: order.id }, include: { modifiers: true } }),
      prisma.posPayment.count({ where: { orderId: order.id } }),
    ]);
    if (payments > 0) throw new HttpError(409, 'Esta cuenta ya tiene cobros; el descuento se pone al cobrar lo que falta');
    const cents = toCents(discount);
    const subtotal = orderSubtotalCents(items);
    if (cents > subtotal) throw new HttpError(400, 'El descuento no puede ser mayor que la cuenta');
    if (cents > 0 && (!discountReason || discountReason.length < 2)) throw new HttpError(400, 'Escribe el motivo del descuento');
    const by = await actorName(req, authorizer);
    const updated = await prisma.posOrder.update({
      where: { id: order.id },
      data: cents > 0 ? { discount: fromCents(cents), discountByName: by, discountReason, discountKind: null } : { discount: 0, discountByName: null, discountReason: null, discountKind: null },
      include: orderInclude,
    });
    await audit(req, location, cents > 0 ? 'DESCUENTO' : 'DESCUENTO_QUITADO', `${placeName(updated) || `Cuenta ${updated.folio}`}: ${cents > 0 ? discountReason : 'se quitó el descuento antes de cobrar'}`, { amount: fromCents(cents), orderId: order.id });
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// Cobra solo algunos productos de la cuenta (cada quien paga lo suyo). La
// cuenta sigue abierta hasta que todo quede pagado; entonces se cierra sola.
const payItemsSchema = z.object({
  items: z.array(z.object({ itemId: id, quantity: z.coerce.number().int().min(1).max(99) })).min(1),
  payments: paySchema.shape.payments,
});

posRouter.post(
  '/pos/orders/:orderId/pay-items',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const { items: picked, payments } = payItemsSchema.parse(req.body);
    const cashier = await requireOwnOrder(req, order, location.businessId);
    requireCanCharge(cashier);
    if (isTab(order)) throw new HttpError(409, 'Esta cuenta se cobra completa, para aplicar bien su descuento de la semana');
    if (toCents(order.discount) > 0) throw new HttpError(409, 'Esta cuenta tiene un descuento: cóbrala completa o quita el descuento para cobrar por producto');
    await requireOpenTurn(location.id);

    const items = await prisma.posOrderItem.findMany({ where: { orderId: order.id }, include: { modifiers: true } });
    const active = items.filter((item) => item.status !== 'CANCELADO');
    if (active.some((item) => item.status === 'CAPTURADO')) {
      throw new HttpError(409, 'Hay productos sin enviar a producción; envíalos o cancélalos antes de cobrar');
    }
    if (new Set(picked.map((entry) => entry.itemId)).size !== picked.length) throw new HttpError(400, 'Hay un producto repetido en la selección');

    let amount = 0;
    const plan = picked.map((entry) => {
      const item = active.find((candidate) => candidate.id === entry.itemId);
      if (!item) throw new HttpError(400, 'Alguno de los productos no está en esta cuenta');
      if (item.paidAt) throw new HttpError(409, `${item.name} ya está pagado`);
      if (entry.quantity > item.quantity) throw new HttpError(400, `De ${item.name} solo hay ${item.quantity}`);
      amount += (lineCents(item) / item.quantity) * entry.quantity;
      return { item, quantity: entry.quantity };
    });
    const paid = payments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
    if (paid !== amount) throw new HttpError(400, `Los pagos suman $${fromCents(paid)} y lo seleccionado es $${fromCents(amount)}`);
    // Con abonos, lo que falta puede ser menos que los productos sin pagar.
    const remaining = orderSubtotalCents(items) - paidCents(await prisma.posPayment.findMany({ where: { orderId: order.id }, select: { amount: true } }));
    if (amount > remaining) throw new HttpError(409, `Esta cuenta tiene abonos y solo faltan $${fromCents(remaining)}. Cobra el resto completo.`);

    const accountIds = [...new Set(payments.map((payment) => payment.moneyAccountId).filter(Boolean))];
    if (accountIds.length) {
      const found = await prisma.moneyAccount.count({ where: { id: { in: accountIds }, businessId: location.businessId, active: true } });
      if (found !== accountIds.length) throw new HttpError(400, 'Alguna cuenta no pertenece a este negocio');
    }

    const now = new Date();
    const everythingPaid = amount === remaining || active.every((item) => {
      if (item.paidAt) return true;
      const chosen = plan.find((entry) => entry.item.id === item.id);
      return Boolean(chosen && chosen.quantity === item.quantity);
    });
    const subtotal = orderSubtotalCents(items);

    await prisma.$transaction(async (tx) => {
      // Vuelve a revisar dentro de la transacción que nadie cerró la cuenta mientras tanto.
      const fresh = await tx.posOrder.findUnique({ where: { id: order.id }, select: { status: true } });
      if (!fresh || !openOrderStatuses.includes(fresh.status)) throw new HttpError(409, 'La orden ya está cerrada');
      for (const { item, quantity } of plan) {
        if (quantity === item.quantity) {
          const changed = await tx.posOrderItem.updateMany({ where: { id: item.id, paidAt: null }, data: { paidAt: now } });
          if (changed.count !== 1) throw new HttpError(409, `${item.name} ya está pagado`);
        } else {
          // Se paga solo una parte de la cantidad: esa parte se separa en su propio renglón.
          const changed = await tx.posOrderItem.updateMany({
            where: { id: item.id, paidAt: null, quantity: item.quantity },
            data: { quantity: item.quantity - quantity },
          });
          if (changed.count !== 1) throw new HttpError(409, `${item.name} cambió mientras cobrabas; vuelve a intentar`);
          await tx.posOrderItem.create({
            data: {
              orderId: item.orderId,
              productId: item.productId,
              stationId: item.stationId,
              name: item.name,
              unitPrice: item.unitPrice,
              quantity,
              course: item.course,
              notes: item.notes,
              seat: item.seat,
              status: item.status,
              createdAt: item.createdAt,
              sentAt: item.sentAt,
              readyAt: item.readyAt,
              deliveredAt: item.deliveredAt,
              paidAt: now,
              modifiers: { create: item.modifiers.map((modifier) => ({ optionId: modifier.optionId, name: modifier.name, priceDelta: modifier.priceDelta })) },
            },
          });
        }
      }
      await tx.posPayment.createMany({
        data: payments.map((payment) => ({
          orderId: order.id,
          method: payment.method,
          amount: fromCents(toCents(payment.amount)),
          tip: fromCents(toCents(payment.tip)),
          moneyAccountId: payment.moneyAccountId,
          reference: payment.reference,
          createdById: accountId(req),
          staffId: cashier ? cashier.id : null,
        })),
      });
      if (everythingPaid) {
        await tx.posOrderItem.updateMany({ where: { orderId: order.id, status: { not: 'CANCELADO' }, paidAt: null }, data: { paidAt: now } });
        await tx.posOrder.update({
          where: { id: order.id },
          data: { status: 'PAGADA', subtotal: fromCents(subtotal), discount: 0, total: fromCents(subtotal), closedAt: now },
        });
      }
    });
    const updated = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
    res.json({ ok: true, order: presentOrder(updated), closed: everythingPaid });
  }),
);

// Abono: alguien paga una cantidad a cuenta. La mesa sigue abierta y debe menos.
posRouter.post(
  '/pos/orders/:orderId/deposit',
  posAuth,
  handler(async (req, res) => {
    const { order, location } = await requireOrderAccess(req.userId, req.params.orderId);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    const { payments } = z.object({ payments: paySchema.shape.payments }).parse(req.body);
    if (!payments.length) throw new HttpError(400, 'Escribe el monto del abono');
    const cashier = await requireOwnOrder(req, order, location.businessId);
    requireCanCharge(cashier);
    if (isTab(order)) throw new HttpError(409, 'Esta cuenta se cobra completa, para aplicar bien su descuento de la semana');
    await requireOpenTurn(location.id);

    const items = await prisma.posOrderItem.findMany({ where: { orderId: order.id }, include: { modifiers: true } });
    // Un pedido programado recibe su anticipo antes de mandarse a cocina.
    if (!scheduledAhead(order) && items.some((item) => item.status === 'CAPTURADO')) throw new HttpError(409, 'Hay productos sin enviar a producción; envíalos o cancélalos antes de cobrar');
    const before = paidCents(await prisma.posPayment.findMany({ where: { orderId: order.id }, select: { amount: true } }));
    const due = orderSubtotalCents(items) - (order.discountByName ? toCents(order.discount) : 0) - before;
    const amount = payments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
    if (amount >= due) throw new HttpError(400, `Faltan $${fromCents(Math.max(0, due))} por cobrar: un abono es por menos. Para liquidar, cobra la cuenta.`);

    const accountIds = [...new Set(payments.map((payment) => payment.moneyAccountId).filter(Boolean))];
    if (accountIds.length) {
      const found = await prisma.moneyAccount.count({ where: { id: { in: accountIds }, businessId: location.businessId, active: true } });
      if (found !== accountIds.length) throw new HttpError(400, 'Alguna cuenta no pertenece a este negocio');
    }
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.posOrder.findUnique({ where: { id: order.id }, select: { status: true } });
      if (!fresh || !openOrderStatuses.includes(fresh.status)) throw new HttpError(409, 'La orden ya está cerrada');
      await tx.posPayment.createMany({
        data: payments.map((payment) => ({
          orderId: order.id,
          method: payment.method,
          amount: fromCents(toCents(payment.amount)),
          tip: fromCents(toCents(payment.tip)),
          moneyAccountId: payment.moneyAccountId,
          reference: payment.reference,
          createdById: accountId(req),
          staffId: cashier ? cashier.id : null,
        })),
      });
    });
    await audit(req, location, 'ABONO', `Abono a la cuenta ${order.folio}; faltan $${fromCents(due - amount)}`, { amount: fromCents(amount), orderId: order.id });
    const updated = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
    res.status(201).json({ ok: true, order: presentOrder(updated) });
  }),
);

// Descuento al personal: el porcentaje que se rebaja a su cuenta si la paga en la semana.
posRouter.put(
  '/locations/:locationId/pos/staff-discount',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    const { percent } = z.object({ percent: z.coerce.number().int().min(0).max(100) }).parse(req.body);
    const before = staffPctOf(location);
    await prisma.$transaction([
      prisma.location.update({ where: { id: location.id }, data: { posStaffDiscountPct: percent } }),
      // Las cuentas de empleado abiertas toman el porcentaje nuevo desde ahora.
      prisma.posOrder.updateMany({ where: { locationId: location.id, type: 'EMPLEADO', status: { in: openOrderStatuses } }, data: { tabPct: percent } }),
    ]);
    await audit(req, location, 'DESCUENTO_A_PERSONAL', `Descuento al personal si paga en la semana: de ${before}% a ${percent}%`);
    res.json({ ok: true, staffDiscountPct: percent });
  }),
);

// ---------- Histórico de ventas ----------
// Venta por día de todos los años: lo que se cobró en este punto de venta y lo que se trajo
// del sistema anterior. Si un día está en los dos, vale el del sistema anterior, que tenía
// la venta completa mientras se hacía el cambio.
const methodNames = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', APP: 'App', OTRO: 'Otro' };
const mexicoDayOf = (date) => date.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

async function dailySalesOf(location) {
  const [history, orders] = await Promise.all([
    prisma.posSalesHistory.findMany({ where: { locationId: location.id }, orderBy: { date: 'asc' }, select: { date: true, total: true, orders: true, byMethod: true, byOrigin: true } }),
    prisma.posOrder.findMany({ where: { locationId: location.id, status: 'PAGADA' }, select: { openedAt: true, total: true, type: true, payments: { select: { method: true, amount: true } } } }),
  ]);
  const days = new Map();
  history.forEach((row) => {
    days.set(row.date.toISOString().slice(0, 10), { total: toCents(row.total), orders: row.orders, methods: row.byMethod || {}, origins: row.byOrigin || {}, imported: true });
  });
  orders.forEach((order) => {
    const key = mexicoDayOf(order.openedAt);
    const known = days.get(key);
    if (known && known.imported) return;
    const day = known || { total: 0, orders: 0, methods: {}, origins: {}, imported: false };
    day.total += toCents(order.total);
    day.orders += 1;
    order.payments.forEach((payment) => {
      const name = methodNames[payment.method] || payment.method;
      day.methods[name] = Number(day.methods[name] || 0) + Number(payment.amount);
    });
    const origin = order.type === 'DOMICILIO' ? 'Delivery' : order.type === 'PARA_LLEVAR' ? 'Mostrador' : 'Salón';
    day.origins[origin] = Number(day.origins[origin] || 0) + Number(order.total);
    days.set(key, day);
  });
  return days;
}

posRouter.get(
  '/locations/:locationId/pos/sales-history',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'El histórico se ve desde la cuenta de administración, sin PIN');
    const days = await dailySalesOf(location);
    const today = mexicoToday();
    const months = new Map();
    const years = new Map();
    for (const [date, day] of days) {
      const month = months.get(date.slice(0, 7)) || { total: 0, orders: 0, days: 0 };
      month.total += day.total;
      month.orders += day.orders;
      month.days += 1;
      months.set(date.slice(0, 7), month);
      const year = years.get(date.slice(0, 4)) || { total: 0, orders: 0, days: 0, toDate: 0, methods: {}, origins: {} };
      year.total += day.total;
      year.orders += day.orders;
      year.days += 1;
      // Lo vendido hasta este mismo día del año, para comparar años parejos.
      if (date.slice(5) <= today.slice(5)) year.toDate += day.total;
      Object.entries(day.methods).forEach(([name, amount]) => { year.methods[name] = (year.methods[name] || 0) + toCents(amount); });
      Object.entries(day.origins).forEach(([name, amount]) => { year.origins[name] = (year.origins[name] || 0) + toCents(amount); });
      years.set(date.slice(0, 4), year);
    }
    // Mismo día de la semana de hace un año: 364 días atrás.
    const lastYear = new Date(new Date(`${today}T12:00:00.000Z`).getTime() - 364 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const pick = (date) => (days.has(date) ? { date, total: fromCents(days.get(date).total), orders: days.get(date).orders } : { date, total: null, orders: 0 });
    const amounts = (group) => Object.entries(group).sort((a, b) => b[1] - a[1]).map(([name, cents]) => ({ name, total: fromCents(cents) }));
    res.json({
      ok: true,
      today: pick(today),
      sameDayLastYear: pick(lastYear),
      imported: [...days.values()].filter((day) => day.imported).length,
      years: [...years.entries()].sort().map(([year, row]) => ({
        year,
        total: fromCents(row.total),
        toDate: fromCents(row.toDate),
        orders: row.orders,
        days: row.days,
        methods: amounts(row.methods),
        origins: amounts(row.origins),
      })),
      months: [...months.entries()].sort().map(([month, row]) => ({ month, total: fromCents(row.total), orders: row.orders, days: row.days })),
    });
  }),
);

// ---------- Directorio de clientes ----------

// Un teléfono se guarda como sus últimos 10 dígitos; con menos no es válido.
function phoneDigits(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

// Editar y borrar clientes es de la administración: con un PIN puesto no se
// puede, aunque la tableta tenga abierta la cuenta del dueño.
async function requireCustomerAdmin(req, businessId) {
  await requireBusinessAccess(req.userId, businessId, managerRoles);
  if (await staffFrom(req, businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
}

const presentCustomer = (customer) => ({
  id: customer.id,
  name: customer.name,
  phone: customer.phone,
  birthDay: customer.birthDay,
  birthMonth: customer.birthMonth,
  contactOk: Boolean(customer.contactOkAt),
  email: customer.email,
  address: customer.address,
  notes: customer.notes,
  orders: customer._count ? customer._count.orders : undefined,
});

// Buscar por teléfono o por nombre. Quien toma pedidos ve pocos resultados;
// la administración puede pedir la lista completa.
posRouter.get(
  '/locations/:locationId/pos/customers',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await staffFrom(req, location.businessId);
    const manager = !staff && managerRoles.includes(membership.role);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    const digits = q.replace(/\D/g, '');
    const all = manager && req.query.all === '1';
    if (!all && q.length < 3) {
      res.json({ ok: true, customers: [], total: await prisma.posCustomer.count({ where: { businessId: location.businessId } }) });
      return;
    }
    const where = {
      businessId: location.businessId,
      ...(q.length >= 3
        ? digits.length >= 3 && !/[a-zñáéíóú]/i.test(q)
          ? { phone: { contains: digits.slice(-10) } }
          : { name: { contains: q, mode: 'insensitive' } }
        : {}),
    };
    const [customers, total] = await Promise.all([
      prisma.posCustomer.findMany({ where, orderBy: { name: 'asc' }, take: all ? 500 : 8, include: { _count: { select: { orders: true } } } }),
      prisma.posCustomer.count({ where: { businessId: location.businessId } }),
    ]);
    res.json({ ok: true, customers: customers.map(presentCustomer), total });
  }),
);

// Quiénes cumplen años en un mes, entre quienes aceptaron que el restaurante los contacte.
posRouter.get(
  '/locations/:locationId/pos/customers-birthdays',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se ve con la cuenta de gerencia o administración');
    const { month } = z.object({ month: z.coerce.number().int().min(1).max(12) }).parse(req.query);
    const customers = await prisma.posCustomer.findMany({
      where: { businessId: location.businessId, birthMonth: month, contactOkAt: { not: null } },
      orderBy: [{ birthDay: 'asc' }, { name: 'asc' }],
      take: 500,
    });
    res.json({ ok: true, month, role: membership.role, customers: customers.map(presentCustomer) });
  }),
);

// La base completa de clientes, para descargarla. Solo la administración, y queda en la bitácora.
posRouter.get(
  '/locations/:locationId/pos/customers-export',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    const customers = await prisma.posCustomer.findMany({ where: { businessId: location.businessId }, orderBy: { name: 'asc' }, include: { _count: { select: { orders: true } } } });
    await audit(req, location, 'CLIENTES_DESCARGADOS', `Base de clientes descargada (${customers.length})`);
    res.json({ ok: true, customers: customers.map((customer) => ({ ...presentCustomer(customer), source: customer.source })) });
  }),
);

const customerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().max(120).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
});

posRouter.patch(
  '/pos/customers/:customerId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posCustomer.findUnique({ where: { id: req.params.customerId } });
    if (!current) throw new HttpError(404, 'Cliente no encontrado');
    await requireCustomerAdmin(req, current.businessId);
    const data = customerSchema.partial().parse(req.body);
    if (data.phone !== undefined && data.phone !== null && data.phone !== '') {
      data.phone = phoneDigits(data.phone);
      if (!data.phone) throw new HttpError(400, 'El teléfono debe tener 10 dígitos');
    } else if (data.phone === '') data.phone = null;
    ['email', 'address', 'notes'].forEach((key) => {
      if (data[key] === '') data[key] = null;
    });
    const customer = await prisma.posCustomer.update({ where: { id: current.id }, data, include: { _count: { select: { orders: true } } } });
    res.json({ ok: true, customer: presentCustomer(customer) });
  }),
);

// Historial de un cliente: cuánto ha pedido, cuándo fue la última vez y qué pide más.
posRouter.get(
  '/pos/customers/:customerId/history',
  posAuth,
  handler(async (req, res) => {
    const customer = await prisma.posCustomer.findUnique({ where: { id: req.params.customerId } });
    if (!customer) throw new HttpError(404, 'Cliente no encontrado');
    await requireCustomerAdmin(req, customer.businessId);
    const orders = await prisma.posOrder.findMany({
      where: { customerId: customer.id },
      orderBy: { openedAt: 'desc' },
      include: { items: { include: { modifiers: true } } },
    });
    const paid = orders.filter((order) => order.status === 'PAGADA');
    const spent = paid.reduce((sum, order) => sum + toCents(order.total), 0);
    const counts = new Map();
    paid.forEach((order) => {
      order.items.filter((item) => item.status !== 'CANCELADO').forEach((item) => counts.set(item.name, (counts.get(item.name) || 0) + item.quantity));
    });
    const typeNames = { ENTREGA: 'A domicilio', PARA_LLEVAR: 'Para llevar', MESA: 'En mesa', MOSTRADOR: 'Mostrador' };
    res.json({
      ok: true,
      stats: {
        orders: paid.length,
        spent: fromCents(spent),
        averageTicket: fromCents(paid.length ? Math.round(spent / paid.length) : 0),
        lastAt: paid.length ? paid[0].openedAt : null,
        firstAt: paid.length ? paid[paid.length - 1].openedAt : null,
        cancelled: orders.filter((order) => order.status === 'CANCELADA').length,
      },
      favorites: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, quantity]) => ({ name, quantity })),
      orders: orders.slice(0, 30).map((order) => {
        const live = order.items.filter((item) => item.status !== 'CANCELADO');
        return {
          id: order.id,
          folio: order.folio,
          at: order.openedAt,
          type: typeNames[order.type] || order.type,
          status: order.status,
          total: fromCents(order.status === 'PAGADA' ? toCents(order.total) : orderSubtotalCents(order.items)),
          detail: live.map((item) => `${item.quantity} ${item.name}`).join(', '),
        };
      }),
    });
  }),
);

// Borrar un cliente no borra sus pedidos: solo dejan de estar ligados a él.
posRouter.delete(
  '/pos/customers/:customerId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posCustomer.findUnique({ where: { id: req.params.customerId } });
    if (!current) throw new HttpError(404, 'Cliente no encontrado');
    await requireCustomerAdmin(req, current.businessId);
    await prisma.posCustomer.delete({ where: { id: current.id } });
    res.json({ ok: true });
  }),
);

// ---------- Abrir y cerrar turno ----------

// Estado del turno. El detalle de lo cobrado solo lo ve quien puede autorizar.
posRouter.get(
  '/locations/:locationId/pos/turn',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await staffFrom(req, location.businessId);
    const canSee = staff ? staff.posManager : managerRoles.includes(membership.role);
    const turn = await openTurnOf(location.id);
    const last = turn ? null : await prisma.posTurn.findFirst({ where: { locationId: location.id, closedAt: { not: null } }, orderBy: { closedAt: 'desc' } });
    res.json({
      ok: true,
      turn: turn ? { id: turn.id, openedAt: turn.openedAt, stale: turnIsStale(turn), openedByName: turn.openedByName, ...(canSee ? { openingCash: money2(turn.openingCash) } : {}) } : null,
      summary: turn && canSee ? await turnSummary(turn) : null,
      last: last && canSee ? presentTurn(last) : null,
    });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/turn/open',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const { openingCash } = z.object({ openingCash: z.coerce.number().min(0).max(1000000) }).parse(req.body);
    const openedByName = await actorName(req, staff);
    const turn = await prisma.$transaction(async (tx) => {
      const open = await tx.posTurn.findFirst({ where: { locationId: location.id, closedAt: null } });
      if (open) throw new HttpError(409, `Ya hay un turno abierto por ${open.openedByName}`);
      return tx.posTurn.create({ data: { locationId: location.id, openedByName, openingCash: fromCents(toCents(openingCash)) } });
    });
    await audit(req, location, 'TURNO_ABIERTO', `Fondo de caja $${fromCents(toCents(openingCash))}`, { amount: fromCents(toCents(openingCash)) });
    res.status(201).json({ ok: true, turn: presentTurn(turn) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/turn/close',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const closing = z
      .object({ countedCash: z.coerce.number().min(0).max(10000000), notes: z.string().trim().max(500).optional(), carryOpen: z.boolean().optional(), lender: z.string().trim().min(2).max(80).optional(), envelopeId: z.string().trim().min(1).max(60).optional() })
      .parse(req.body);
    let lender = closing.lender;
    const { countedCash, notes, carryOpen, envelopeId } = closing;
    const turn = await requireOpenTurn(location.id);
    const closedAt = new Date();
    let summary = await turnSummary(turn, closedAt);
    // Con mesas todavía comiendo se puede hacer el corte: esas cuentas pasan al siguiente turno y se cobran ahí.
    if (summary.openOrders > 0 && !carryOpen) {
      throw new HttpError(409, `Hay ${summary.openOrders} ${summary.openOrders === 1 ? 'cuenta abierta' : 'cuentas abiertas'}. Cóbralas o cancélalas, o cierra el turno pasándolas al siguiente.`);
    }
    // Si de la caja se pagó más de lo que había, alguien puso la diferencia: se anota
    // como ingreso y como préstamo por pagar, y el corte se compara contra cero.
    let loanMade = null;
    if (toCents(summary.expectedCash) < 0 && (lender || envelopeId)) {
      const short = -toCents(summary.expectedCash);
      const by = await actorName(req, staff);
      const lent = envelopeId ? await lendFromEnvelope(location, envelopeId, short) : null;
      if (lent) lender = `Sobre ${lent.name}`;
      const move = await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'INGRESO', amount: fromCents(short), reason: `Préstamo de ${lender} para cubrir lo que se pagó de la caja`, byName: by, createdAt: new Date(closedAt.getTime() - 1) } });
      const loan = await prisma.posCashLoan.create({ data: { locationId: location.id, lender, envelopeId: envelopeId || null, amount: fromCents(short), reason: 'Cubrió lo que se pagó de la caja de más en el turno', byName: by } });
      loanMade = { move, loan, short, depositId: lent ? lent.depositId : null };
      summary = await turnSummary(turn, closedAt);
    }
    const expected = toCents(summary.expectedCash);
    const counted = toCents(countedCash);
    const claimed = await prisma.posTurn.updateMany({
      where: { id: turn.id, closedAt: null },
      data: {
        closedAt,
        closedByName: await actorName(req, staff),
        expectedCash: fromCents(expected),
        countedCash: fromCents(counted),
        difference: fromCents(counted - expected),
        notes: notes || null,
        summary,
      },
    });
    if (claimed.count !== 1) {
      if (loanMade) {
        await prisma.posCashMove.delete({ where: { id: loanMade.move.id } }).catch(() => undefined);
        await prisma.posCashLoan.delete({ where: { id: loanMade.loan.id } }).catch(() => undefined);
        if (loanMade.depositId) await prisma.envelopeDeposit.delete({ where: { id: loanMade.depositId } }).catch(() => undefined);
      }
      throw new HttpError(409, 'El turno ya estaba cerrado');
    }
    if (loanMade) await audit(req, location, 'PRESTAMO_CAJA', `${lender} prestó a la caja para cubrir lo que se pagó de más en el turno`, { amount: fromCents(loanMade.short) });
    const closed = await prisma.posTurn.findUnique({ where: { id: turn.id } });
    try {
      if (location.posBillPrinterId) {
        const printer = await prisma.posPrinter.findUnique({ where: { id: location.posBillPrinterId } });
        if (printer) await queueJob(printer, 'Cierre de turno', turnTicket(printer, { place: location.name, turn: presentTurn(closed), summary, methodLabels: turnMethodLabels }));
      }
    } catch (error) {
      console.error('No se pudo imprimir el cierre de turno', error);
    }
    // Resumen para la dueña: sale en segundo plano para no frenar el cierre.
    if (location.posSummaryWebhook) {
      surveyDigest(location, closed)
        .catch((error) => {
          console.error('No se pudieron sumar las encuestas al resumen', error);
          return null;
        })
        .then(async (extra) => {
          // Insumos por debajo de su mínimo: se suman al final del resumen.
          try {
            const low = await require('./inventory').lowLines(location);
            if (!low.length) return extra;
            return { ...(extra || { surveys: null, surveysWeek: null }), lines: [...(extra ? extra.lines : []), ...low] };
          } catch (error) {
            console.error('No se pudo sumar el inventario al resumen', error);
            return extra;
          }
        })
        .then((extra) => sendDigest(location.posSummaryWebhook, turnDigest(location, closed, summary, extra)))
        .then((result) => {
          if (!result.ok) console.error('No se pudo mandar el resumen del turno', result);
        })
        .catch((error) => console.error('No se pudo mandar el resumen del turno', error));
    }
    await audit(req, location, 'TURNO_CERRADO', `Debía haber $${fromCents(expected)} y se contaron $${fromCents(counted)}${counted === expected ? '' : counted > expected ? `, sobran $${fromCents(counted - expected)}` : `, faltan $${fromCents(expected - counted)}`}`, { amount: fromCents(counted) });
    res.json({ ok: true, turn: presentTurn(closed) });
  }),
);

// Historial de cortes: los turnos cerrados, del más reciente al más viejo.
posRouter.get(
  '/locations/:locationId/pos/turns',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Los cortes se ven desde la cuenta de administración, sin PIN');
    const turns = await prisma.posTurn.findMany({ where: { locationId: location.id, closedAt: { not: null } }, orderBy: { closedAt: 'desc' }, take: 90 });
    res.json({ ok: true, turns: turns.map((turn) => ({ ...presentTurn(turn), notes: turn.notes || null, summary: turn.summary || null })) });
  }),
);

// Corregir un corte ya cerrado: el efectivo contado y la nota. Lo vendido y lo
// esperado no se tocan. Solo la administración, y queda en la bitácora con el valor anterior.
posRouter.patch(
  '/locations/:locationId/pos/turns/:turnId',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Los cortes se corrigen desde la cuenta de administración, sin PIN');
    const data = z
      .object({ countedCash: z.coerce.number().min(0).max(10000000), notes: z.string().trim().max(500).optional() })
      .parse(req.body);
    const turn = await prisma.posTurn.findFirst({ where: { id: req.params.turnId, locationId: location.id, closedAt: { not: null } } });
    if (!turn) throw new HttpError(404, 'Ese corte no existe o el turno sigue abierto');
    const counted = toCents(data.countedCash);
    const expected = toCents(turn.expectedCash);
    const saved = await prisma.posTurn.update({
      where: { id: turn.id },
      data: { countedCash: fromCents(counted), difference: fromCents(counted - expected), notes: data.notes === undefined ? turn.notes : data.notes || null },
    });
    await audit(req, location, 'CORTE_CORREGIDO', `Corte del ${operatingDay(turn.openedAt)}: efectivo contado pasó de ${fromCents(toCents(turn.countedCash))} a ${fromCents(counted)}`, { amount: fromCents(counted) });
    res.json({ ok: true, turn: { ...presentTurn(saved), notes: saved.notes || null, summary: saved.summary || null } });
  }),
);

// ---------- Resumen al cerrar el turno ----------

// Solo direcciones https públicas: el servidor no debe llamar a su propia red.
function summaryUrl(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new HttpError(400, 'Esa dirección no es válida. Copia la URL completa del flujo, empezando con https://');
  }
  const host = url.hostname.toLowerCase();
  const local = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.includes(':');
  if (url.protocol !== 'https:' || local || !host.includes('.')) throw new HttpError(400, 'La dirección debe empezar con https:// y ser pública');
  return url.toString();
}

const peso = (value) => `$${Number(value || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Arma el resumen del turno: los números y un texto listo para WhatsApp.
// Encuestas para el resumen del turno: las del turno y, los lunes, las de los últimos 7 días.
async function surveyDigest(location, turn) {
  const closedAt = new Date(turn.closedAt || Date.now());
  const overall = (row) => (row.service + row.food + row.wait + row.recommend) / 4;
  const mean = (rows) => (rows.reduce((sum, row) => sum + overall(row), 0) / rows.length).toFixed(1);
  const isLow = (row) => Math.min(row.service, row.food, row.wait, row.recommend) <= 2;
  const lines = [];
  const mine = await prisma.posSurvey.findMany({ where: { locationId: location.id, createdAt: { gte: turn.openedAt, lte: closedAt } }, orderBy: { createdAt: 'asc' } });
  if (mine.length) {
    const low = mine.filter(isLow);
    lines.push('', `Encuestas del turno: ${mine.length}, calificación ${mean(mine)} de 5`);
    if (low.length) lines.push(`CALIFICACIONES BAJAS: ${low.length}`);
    low.slice(0, 8).forEach((row) => {
      lines.push(`  ${[row.place, row.staffName].filter(Boolean).join(', ') || `Cuenta ${row.orderFolio}`}: atención ${row.service}, comida ${row.food}, espera ${row.wait}, recomienda ${row.recommend}${row.comment ? `. "${row.comment.slice(0, 160)}"` : ''}`);
    });
  }
  const weekday = closedAt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Mexico_City' });
  let week = null;
  if (weekday === 'Mon') {
    const rows = await prisma.posSurvey.findMany({ where: { locationId: location.id, createdAt: { gte: new Date(closedAt.getTime() - 7 * 86400000), lte: closedAt } } });
    if (rows.length) {
      const groups = new Map();
      rows.forEach((row) => {
        const name = row.staffName || 'Sin mesero asignado';
        groups.set(name, [...(groups.get(name) || []), row]);
      });
      lines.push('', `Encuestas de los últimos 7 días: ${rows.length}, calificación ${mean(rows)} de 5, ${rows.filter(isLow).length} bajas`);
      [...groups.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([name, list]) => lines.push(`  ${name}: ${mean(list)} en ${list.length}`));
      week = { count: rows.length, average: Number(mean(rows)), low: rows.filter(isLow).length };
    }
  }
  return { lines, surveys: mine.length ? { count: mine.length, average: Number(mean(mine)), low: mine.filter(isLow).length } : null, surveysWeek: week };
}

function turnDigest(location, turn, summary, extra = null) {
  const hour = (value) => new Date(value).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' });
  const day = new Date(turn.closedAt || Date.now()).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });
  const difference = toCents(turn.difference);
  const average = summary.orders ? toCents(summary.sales) / summary.orders / 100 : 0;
  const lines = [
    `*${location.name}*: cierre del ${day}`,
    `Turno de ${hour(turn.openedAt)} a ${hour(turn.closedAt || Date.now())}; abrió ${turn.openedByName || 'sin nombre'} y cerró ${turn.closedByName || 'sin nombre'}`,
    '',
    `Venta: ${peso(summary.sales)} en ${summary.orders} ${summary.orders === 1 ? 'cuenta' : 'cuentas'}`,
    `Ticket promedio: ${peso(average)}`,
    ...(summary.methods || []).map((entry) => `  ${turnMethodLabels[entry.method] || entry.method}: ${peso(entry.amount)}`),
    `Propinas: ${peso(summary.tips)}`,
    ...((summary.discountDetail || []).length
      ? summary.discountDetail.map((entry) => `${entry.label}: ${peso(entry.amount)} en ${entry.count} ${entry.count === 1 ? 'cuenta' : 'cuentas'}${entry.percent !== null && entry.percent !== undefined ? `, ${entry.percent}% de ${peso(entry.consumed)}` : ''}`)
      : [`Descuentos y cortesías: ${peso(summary.discounts)}`]),
    `Cuentas canceladas: ${summary.cancelled}`,
    '',
    `Gastos de caja: ${peso(summary.cashExpenses)}`,
    `Retiros de caja: ${peso(summary.cashWithdrawn)}`,
    ...(Number(summary.cashAdded) > 0 ? [`Ingresos a caja: ${peso(summary.cashAdded)}`] : []),
    `Efectivo esperado: ${peso(turn.expectedCash)}`,
    `Efectivo contado: ${peso(turn.countedCash)}`,
    difference === 0 ? 'La caja cuadró.' : difference < 0 ? `FALTAN ${peso(Math.abs(difference) / 100)} en caja.` : `Sobran ${peso(difference / 100)} en caja.`,
    ...(turn.notes ? ['', `Nota del cierre: ${turn.notes}`] : []),
    ...(extra ? extra.lines : []),
  ];
  return {
    place: location.name,
    date: new Date(turn.closedAt || Date.now()).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }),
    openedAt: turn.openedAt,
    closedAt: turn.closedAt,
    openedBy: turn.openedByName,
    closedBy: turn.closedByName,
    sales: summary.sales,
    orders: summary.orders,
    averageTicket: fromCents(Math.round(average * 100)),
    tips: summary.tips,
    discounts: summary.discounts,
    cancelled: summary.cancelled,
    methods: summary.methods,
    cashExpenses: summary.cashExpenses,
    cashWithdrawn: summary.cashWithdrawn,
    cashAdded: summary.cashAdded || '0.00',
    expectedCash: money2(turn.expectedCash),
    countedCash: money2(turn.countedCash),
    difference: money2(turn.difference),
    notes: turn.notes || null,
    surveys: extra ? extra.surveys : null,
    surveysWeek: extra ? extra.surveysWeek : null,
    text: lines.join('\n'),
  };
}

// Manda el resumen. Nunca detiene el cierre: si el flujo no contesta, solo se anota.
async function sendDigest(url, digest) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(digest), signal: controller.signal, redirect: 'error' });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, status: 0, error: error && error.name === 'AbortError' ? 'No contestó en 8 segundos' : 'No se pudo conectar' };
  } finally {
    clearTimeout(timer);
  }
}

posRouter.get(
  '/locations/:locationId/pos/summary-webhook',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se ve desde la cuenta de administración, sin PIN');
    res.json({ ok: true, url: location.posSummaryWebhook || '' });
  }),
);

posRouter.put(
  '/locations/:locationId/pos/summary-webhook',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se cambia desde la cuenta de administración, sin PIN');
    const { url } = z.object({ url: z.string().trim().max(500) }).parse(req.body);
    const clean = url ? summaryUrl(url) : null;
    await prisma.location.update({ where: { id: location.id }, data: { posSummaryWebhook: clean } });
    res.json({ ok: true, url: clean || '' });
  }),
);

// Manda un resumen de ejemplo (o el del último turno cerrado) para probar el flujo.
posRouter.post(
  '/locations/:locationId/pos/summary-webhook/test',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    if (!location.posSummaryWebhook) throw new HttpError(400, 'Primero guarda la dirección del flujo');
    const last = await prisma.posTurn.findFirst({ where: { locationId: location.id, closedAt: { not: null } }, orderBy: { closedAt: 'desc' } });
    const sample = { orders: 26, cancelled: 1, methods: [{ method: 'EFECTIVO', amount: '4210.00' }, { method: 'TARJETA', amount: '4165.80' }], sales: '8375.80', tips: '712.00', discounts: '374.00', cashExpenses: '260.00', cashWithdrawn: '2000.00' };
    const digest = last && last.summary
      ? turnDigest(location, last, last.summary)
      : turnDigest(location, { openedAt: new Date(Date.now() - 9 * 60 * 60 * 1000), closedAt: new Date(), openedByName: 'Ejemplo', closedByName: 'Ejemplo', expectedCash: '3450.00', countedCash: '3400.00', difference: '-50.00', notes: null }, sample);
    digest.test = true;
    digest.text = `PRUEBA\n${digest.text}`;
    const result = await sendDigest(location.posSummaryWebhook, digest);
    if (!result.ok) throw new HttpError(502, result.error || `El flujo contestó con error ${result.status}. Revisa que esté activo y que la dirección sea la de producción.`);
    res.json({ ok: true, text: digest.text });
  }),
);

// ---------- Retiros de caja ----------

// Efectivo que se saca de la caja durante el turno para resguardarlo. Baja lo
// que debe haber al cerrar; no es un gasto.
async function cashMovesOf(location) {
  const turn = await openTurnOf(location.id);
  const moves = turn ? await prisma.posCashMove.findMany({ where: { locationId: location.id, kind: { in: ['RETIRO', 'INGRESO'] }, createdAt: { gte: turn.openedAt } }, orderBy: { createdAt: 'desc' } }) : [];
  return {
    turnOpen: Boolean(turn),
    total: fromCents(moves.filter((move) => move.kind !== 'INGRESO').reduce((sum, move) => sum + toCents(move.amount), 0)),
    added: fromCents(moves.filter((move) => move.kind === 'INGRESO').reduce((sum, move) => sum + toCents(move.amount), 0)),
    moves: moves.map((move) => ({ id: move.id, kind: move.kind === 'INGRESO' ? 'INGRESO' : 'RETIRO', amount: money2(move.amount), reason: move.reason, by: move.byName, at: move.createdAt })),
  };
}

posRouter.get(
  '/locations/:locationId/pos/cash-moves',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    res.json({ ok: true, ...(await cashMovesOf(location)) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/cash-moves',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const body = z
      .object({ amount: z.coerce.number().positive().max(1000000), reason: z.string().trim().min(2).max(200), kind: z.enum(['RETIRO', 'INGRESO']).default('RETIRO'), lender: z.string().trim().min(2).max(80).optional(), envelopeId: z.string().trim().min(1).max(60).optional() })
      .parse(req.body);
    let lender = body.lender;
    const { amount, reason, kind, envelopeId } = body;
    if ((lender || envelopeId) && kind !== 'INGRESO') throw new HttpError(400, 'Solo un ingreso a caja puede ser un préstamo');
    const turn = await requireOpenTurn(location.id);
    const summary = await turnSummary(turn);
    if (kind === 'RETIRO' && toCents(amount) > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no se puede retirar más que eso`);
    const staff = await staffFrom(req, location.businessId);
    const by = await actorName(req, staff);
    if (envelopeId) lender = `Sobre ${(await lendFromEnvelope(location, envelopeId, toCents(amount))).name}`;
    await prisma.posCashMove.create({ data: { locationId: location.id, kind, amount: fromCents(toCents(amount)), reason: lender ? `Préstamo de ${lender}: ${reason}` : reason, byName: by } });
    await audit(req, location, kind === 'INGRESO' ? 'INGRESO_CAJA' : 'RETIRO', lender ? `Préstamo de ${lender}: ${reason}` : reason, { amount: fromCents(toCents(amount)) });
    // Un ingreso que es préstamo queda pendiente de pagar a quien lo puso.
    if (lender) {
      await prisma.posCashLoan.create({ data: { locationId: location.id, lender, envelopeId: envelopeId || null, amount: fromCents(toCents(amount)), reason, byName: by } });
      await audit(req, location, 'PRESTAMO_CAJA', `${lender} prestó a la caja: ${reason}`, { amount: fromCents(toCents(amount)) });
    }
    res.status(201).json({ ok: true, ...(await cashMovesOf(location)) });
  }),
);

// ---------- Saldo de tarjeta ----------

// Lo vendido con tarjeta en el mes menos lo que se pagó con tarjeta (el pedido
// de Sam's, por ejemplo). Empieza de cero cada mes.
async function cardBalanceOf(location, month) {
  const [year, monthNumber] = month.split('-').map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`;
  const start = mexicoDayRange(`${month}-01`);
  const end = mexicoDayRange(`${next}-01`);
  if (!start || !end) throw new HttpError(400, 'Mes inválido');
  // Nómina pagada con tarjeta o transferencia: también sale de esta cuenta.
  const payroll = await prisma.payrollEntry.findMany({
    where: { paidFrom: 'TARJETA', paidAt: { gte: start.start, lt: end.start }, employee: { businessId: location.businessId, OR: [{ locationId: location.id }, { locationId: null }] } },
    orderBy: { paidAt: 'desc' },
    include: { employee: { select: { name: true } } },
  });
  const envelopeNames = new Map((await prisma.envelope.findMany({ where: { businessId: location.businessId }, select: { id: true, name: true } })).map((envelope) => [envelope.id, envelope.name]));
  const [deposits, payments, expenses] = await Promise.all([
    // Dinero que depositan a la cuenta para pagar algo (la renta, Sam's): no es venta ni pasa por la caja.
    prisma.posCashMove.findMany({ where: { locationId: location.id, kind: { startsWith: 'DEPOSITO_TARJETA' }, createdAt: { gte: start.start, lt: end.start } }, orderBy: { createdAt: 'desc' } }),
    prisma.posPayment.findMany({ where: { method: 'TARJETA', createdAt: { gte: start.start, lt: end.start }, order: { locationId: location.id } }, select: { amount: true, tip: true, createdAt: true } }),
    prisma.expense.findMany({
      where: { locationId: location.id, method: 'TARJETA', date: { gte: new Date(`${month}-01T00:00:00.000Z`), lt: new Date(`${next}-01T00:00:00.000Z`) } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { category: { select: { name: true } } },
    }),
  ]);
  // Dinero entregado a socios o recibido de ellos por la cuenta: también mueve el disponible.
  const partnerMoves = await prisma.posPartnerMove.findMany({ where: { locationId: location.id, via: 'TARJETA', date: { gte: new Date(`${month}-01T00:00:00.000Z`), lt: new Date(`${next}-01T00:00:00.000Z`) } }, select: { direction: true, amount: true } });
  const partnersNet = partnerMoves.reduce((sum, move) => sum + (move.direction === 'ENTRA' ? toCents(move.amount) : -toCents(move.amount)), 0);
  const days = new Map();
  let sales = 0;
  let tips = 0;
  // El banco cobra su comisión sobre todo el cobro, propina incluida, y redondea cobro por cobro.
  const feePct = Number(location.posCardFeePct || 0);
  let fee = 0;
  payments.forEach((payment) => {
    fee += Math.round(((toCents(payment.amount) + toCents(payment.tip)) * feePct) / 100);
    const day = new Date(payment.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const row = days.get(day) || { day, sales: 0, spent: 0 };
    row.sales += toCents(payment.amount);
    days.set(day, row);
    sales += toCents(payment.amount);
    tips += toCents(payment.tip);
  });
  const deposited = deposits.reduce((sum, move) => sum + toCents(move.amount), 0);
  let spent = 0;
  expenses.forEach((expense) => {
    const day = expense.date.toISOString().slice(0, 10);
    const row = days.get(day) || { day, sales: 0, spent: 0 };
    row.spent += toCents(expense.amount);
    days.set(day, row);
    spent += toCents(expense.amount);
  });
  const payrollRows = payroll.map((entry) => {
    const day = new Date(entry.paidAt).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const row = days.get(day) || { day, sales: 0, spent: 0 };
    row.spent += toCents(entry.total);
    days.set(day, row);
    spent += toCents(entry.total);
    return { id: `nomina-${entry.id}`, day, concept: `Nómina de ${entry.employee.name}`, notes: null, category: 'Sueldos', amount: money2(entry.total), canDelete: false };
  });
  return {
    month,
    sales: fromCents(sales),
    tips: fromCents(tips),
    spent: fromCents(spent),
    feePct,
    fee: fromCents(fee),
    deposited: fromCents(deposited),
    deposits: deposits.map((move) => ({ id: move.id, day: new Date(move.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }), concept: move.reason, by: move.byName, amount: money2(move.amount), from: move.kind === 'DEPOSITO_TARJETA_CAJA' ? 'CAJA' : move.kind.startsWith('DEPOSITO_TARJETA_SOBRE') ? 'SOBRE' : 'FUERA', envelope: move.kind.startsWith('DEPOSITO_TARJETA_SOBRE:') ? envelopeNames.get(move.kind.split(':')[1]) || null : null })),
    partners: fromCents(partnersNet),
    partnerMoves: partnerMoves.length,
    balance: fromCents(sales - fee + deposited - spent + partnersNet),
    payments: payments.length,
    days: [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).map((row) => ({ day: row.day, sales: fromCents(row.sales), spent: fromCents(row.spent) })),
    expenses: [...payrollRows, ...expenses.map((expense) => ({ id: expense.id, day: expense.date.toISOString().slice(0, 10), concept: expense.concept, notes: expense.notes || null, category: expense.category ? expense.category.name : null, amount: money2(expense.amount), canDelete: expense.source === 'MANUAL' && !expense.paidFromCash }))].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)),
  };
}

const cardMonth = (value) => (typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : mexicoToday().slice(0, 7));

async function requireCardAdmin(req) {
  const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'El saldo de tarjeta se ve desde la cuenta de administración, sin PIN');
  return location;
}

posRouter.get(
  '/locations/:locationId/pos/card-balance',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    res.json({ ok: true, ...(await cardBalanceOf(location, cardMonth(req.query.month))) });
  }),
);

// La comisión del banco por cobro con tarjeta, IVA incluido.
posRouter.put(
  '/locations/:locationId/pos/card-fee',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    // La comisión cambia el saldo de todo el mes: la fija un dueño o administrador.
    await requireLocationAccess(req.userId, location.id, setupRoles);
    const { percent } = z.object({ percent: z.coerce.number().min(0).max(20) }).parse(req.body);
    const saved = await prisma.location.update({ where: { id: location.id }, data: { posCardFeePct: percent.toFixed(3) } });
    await audit(req, location, 'COMISION_TARJETA', `Comisión del banco por cobro con tarjeta: ${percent.toFixed(3)}%`);
    res.json({ ok: true, ...(await cardBalanceOf(saved, cardMonth(req.body.month))) });
  }),
);

// Un depósito a la cuenta para pagar algo: sube el disponible sin ser venta. Puede
// venir de fuera, o ser efectivo que se sacó de la caja del día o de un sobre.
posRouter.post(
  '/locations/:locationId/pos/card-deposits',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    const data = z
      .object({
        concept: z.string().trim().min(2).max(200),
        amount: z.coerce.number().positive().max(10000000),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        from: z.enum(['FUERA', 'CAJA', 'SOBRE']).default('FUERA'),
        envelopeId: z.string().trim().min(1).max(60).optional(),
      })
      .parse(req.body);
    const date = data.date || mexicoToday();
    if (!mexicoDayRange(date) || date > mexicoToday()) throw new HttpError(400, 'Fecha inválida');
    const cents = toCents(data.amount);
    const by = await actorName(req, null);
    let kind = 'DEPOSITO_TARJETA';
    if (data.from === 'CAJA') {
      // Efectivo de la venta del día que se va al banco: sale de la caja como retiro.
      const turn = await requireOpenTurn(location.id);
      const summary = await turnSummary(turn);
      if (cents > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para depositar $${fromCents(cents)}`);
      await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'RETIRO', amount: fromCents(cents), reason: `Depósito a la cuenta: ${data.concept}`, byName: by } });
      kind = 'DEPOSITO_TARJETA_CAJA';
    }
    if (data.from === 'SOBRE') {
      if (!data.envelopeId) throw new HttpError(400, 'Elige de qué sobre sale el depósito');
      const envelope = await envelopeOf(location, data.envelopeId);
      if (cents > envelopeSaved(envelope)) throw new HttpError(400, `El sobre ${envelope.name} tiene $${fromCents(envelopeSaved(envelope))}; no alcanza para depositar $${fromCents(cents)}`);
      await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(-cents), note: `WITHDRAW:Depósito a la cuenta: ${data.concept}` } });
      kind = `DEPOSITO_TARJETA_SOBRE:${envelope.id}`;
    }
    // Al mediodía del día elegido, para que caiga en ese día y en ese mes.
    await prisma.posCashMove.create({ data: { locationId: location.id, kind, amount: fromCents(cents), reason: data.concept, byName: by, createdAt: new Date(`${date}T12:00:00.000-06:00`) } });
    await audit(req, location, 'DEPOSITO_TARJETA', `${data.concept}, del día ${date}${data.from === 'CAJA' ? ', salió de la caja' : data.from === 'SOBRE' ? ', salió de un sobre' : ''}`, { amount: fromCents(cents) });
    res.status(201).json({ ok: true, ...(await cardBalanceOf(location, date.slice(0, 7))) });
  }),
);

// Quitar un depósito mal anotado regresa el dinero a la caja o al sobre de donde salió.
posRouter.delete(
  '/locations/:locationId/pos/card-deposits/:moveId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    const move = await prisma.posCashMove.findFirst({ where: { id: req.params.moveId, locationId: location.id, kind: { startsWith: 'DEPOSITO_TARJETA' } } });
    if (!move) throw new HttpError(404, 'Ese depósito no existe');
    const back = `Se quitó el depósito a la cuenta: ${move.reason}`;
    if (move.kind === 'DEPOSITO_TARJETA_CAJA') {
      await requireOpenTurn(location.id);
      await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'INGRESO', amount: money2(move.amount), reason: back, byName: await actorName(req, null) } });
    }
    if (move.kind.startsWith('DEPOSITO_TARJETA_SOBRE:')) {
      const envelope = await prisma.envelope.findFirst({ where: { id: move.kind.split(':')[1], businessId: location.businessId, active: true } });
      if (envelope) await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: money2(move.amount), note: back } });
    }
    await prisma.posCashMove.delete({ where: { id: move.id } });
    await audit(req, location, 'DEPOSITO_TARJETA_BORRADO', move.reason, { amount: money2(move.amount) });
    res.json({ ok: true, ...(await cardBalanceOf(location, new Date(move.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }).slice(0, 7))) });
  }),
);

// Un gasto pagado con tarjeta. No toca la caja del turno.
posRouter.post(
  '/locations/:locationId/pos/card-expenses',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    const data = z
      .object({ concept: z.string().trim().min(2).max(120), amount: z.coerce.number().positive().max(10000000), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), notes: z.string().trim().max(300).optional() })
      .parse(req.body);
    const date = data.date || mexicoToday();
    if (!mexicoDayRange(date) || date > mexicoToday()) throw new HttpError(400, 'Fecha inválida');
    const category = await prisma.expenseCategory.upsert({
      where: { businessId_name: { businessId: location.businessId, name: 'Pagos con tarjeta' } },
      update: {},
      create: { businessId: location.businessId, name: 'Pagos con tarjeta' },
    });
    await prisma.expense.create({
      data: { locationId: location.id, categoryId: category.id, date: new Date(`${date}T00:00:00.000Z`), concept: data.concept, notes: data.notes || null, amount: fromCents(toCents(data.amount)), method: 'TARJETA', paidFromCash: false, source: 'MANUAL', createdById: accountId(req) },
    });
    await audit(req, location, 'GASTO_TARJETA', `${data.concept}, del día ${date}`, { amount: fromCents(toCents(data.amount)) });
    res.status(201).json({ ok: true, ...(await cardBalanceOf(location, date.slice(0, 7))) });
  }),
);

posRouter.delete(
  '/locations/:locationId/pos/card-expenses/:expenseId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCardAdmin(req);
    const expense = await prisma.expense.findFirst({ where: { id: req.params.expenseId, locationId: location.id, method: 'TARJETA', paidFromCash: false, source: 'MANUAL' } });
    if (!expense) throw new HttpError(404, 'Ese gasto no existe o no se capturó aquí');
    await prisma.expense.delete({ where: { id: expense.id } });
    await audit(req, location, 'GASTO_TARJETA_BORRADO', expense.concept, { amount: money2(expense.amount) });
    res.json({ ok: true, ...(await cardBalanceOf(location, expense.date.toISOString().slice(0, 7))) });
  }),
);

// ---------- Pagos de nómina ----------

async function requirePayrollAdmin(req) {
  const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'La nómina se maneja desde la cuenta de administración, sin PIN');
  return location;
}

async function payrollEntryOf(location, periodId, employeeId) {
  const period = await prisma.payrollPeriod.findFirst({ where: { id: periodId, businessId: location.businessId } });
  if (!period) throw new HttpError(404, 'Ese periodo no existe');
  if (period.status !== 'CLOSED') throw new HttpError(409, 'Cierra el periodo antes de pagar: así los totales ya no cambian');
  const entry = await prisma.payrollEntry.findUnique({ where: { periodId_employeeId: { periodId, employeeId } }, include: { employee: { select: { name: true } } } });
  if (!entry) throw new HttpError(404, 'Esa persona no está en este periodo');
  return entry;
}

const paidView = (entry) => ({ employeeId: entry.employeeId, paidAt: entry.paidAt, paidFrom: entry.paidFrom, paidBy: entry.paidByName });

// Registra el pago de una persona y lo descuenta de donde salió: la caja del
// turno (retiro), un sobre, o la cuenta de tarjeta.
posRouter.post(
  '/locations/:locationId/pos/payroll/:periodId/pay',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePayrollAdmin(req);
    const { employeeId, from, envelopeId } = z
      .object({ employeeId: id, from: z.enum(['CAJA', 'SOBRE', 'TARJETA', 'OTRO']), envelopeId: z.string().trim().min(1).max(60).optional() })
      .parse(req.body);
    const entry = await payrollEntryOf(location, req.params.periodId, employeeId);
    if (entry.paidAt) throw new HttpError(409, `A ${entry.employee.name} ya se le pagó este periodo`);
    const cents = toCents(entry.total);
    if (cents <= 0) throw new HttpError(400, `${entry.employee.name} no tiene nada que cobrar en este periodo`);
    const by = await actorName(req, null);
    const concept = `Nómina de ${entry.employee.name}`;
    if (from === 'SOBRE' && !envelopeId) throw new HttpError(400, 'Elige de qué sobre sale el pago');
    // Primero se aparta el registro, para que dos toques no paguen dos veces.
    const claimed = await prisma.payrollEntry.updateMany({ where: { id: entry.id, paidAt: null }, data: { paidAt: new Date(), paidFrom: from, paidEnvelopeId: from === 'SOBRE' ? envelopeId : null, paidByName: by } });
    if (claimed.count !== 1) throw new HttpError(409, `A ${entry.employee.name} ya se le pagó este periodo`);
    try {
      if (from === 'CAJA') {
        const turn = await requireOpenTurn(location.id);
        const summary = await turnSummary(turn);
        if (cents > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para pagar $${fromCents(cents)}`);
        await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'RETIRO', amount: fromCents(cents), reason: concept, byName: by } });
      }
      if (from === 'SOBRE') {
        const envelope = await envelopeOf(location, envelopeId);
        if (cents > envelopeSaved(envelope)) throw new HttpError(400, `El sobre ${envelope.name} tiene $${fromCents(envelopeSaved(envelope))}; no alcanza para pagar $${fromCents(cents)}`);
        await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(-cents), note: `WITHDRAW:${concept}` } });
      }
    } catch (error) {
      await prisma.payrollEntry.update({ where: { id: entry.id }, data: { paidAt: null, paidFrom: null, paidEnvelopeId: null, paidByName: null } });
      throw error;
    }
    await audit(req, location, 'NOMINA_PAGADA', `${concept}, ${{ CAJA: 'de la caja', SOBRE: 'de un sobre', TARJETA: 'con tarjeta o transferencia', OTRO: 'por fuera' }[from]}`, { amount: fromCents(cents) });
    res.json({ ok: true, ...paidView(await prisma.payrollEntry.findUnique({ where: { id: entry.id } })) });
  }),
);

// Deshace un pago mal registrado y regresa el dinero a donde estaba.
posRouter.delete(
  '/locations/:locationId/pos/payroll/:periodId/pay/:employeeId',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePayrollAdmin(req);
    const entry = await payrollEntryOf(location, req.params.periodId, req.params.employeeId);
    if (!entry.paidAt) throw new HttpError(409, 'Ese pago no está registrado');
    const cents = toCents(entry.total);
    const concept = `Se deshizo el pago de nómina de ${entry.employee.name}`;
    if (entry.paidFrom === 'CAJA') {
      await requireOpenTurn(location.id);
      await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'INGRESO', amount: fromCents(cents), reason: concept, byName: await actorName(req, null) } });
    }
    if (entry.paidFrom === 'SOBRE' && entry.paidEnvelopeId) {
      const envelope = await prisma.envelope.findFirst({ where: { id: entry.paidEnvelopeId, businessId: location.businessId, active: true } });
      if (envelope) await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(cents), note: concept } });
    }
    await prisma.payrollEntry.update({ where: { id: entry.id }, data: { paidAt: null, paidFrom: null, paidEnvelopeId: null, paidByName: null } });
    await audit(req, location, 'NOMINA_PAGO_DESHECHO', concept, { amount: fromCents(cents) });
    res.json({ ok: true, employeeId: entry.employeeId, paidAt: null, paidFrom: null, paidBy: null });
  }),
);

// ---------- Sobres de ahorro ----------

const envelopeDay = () => new Date(`${mexicoToday()}T00:00:00.000Z`);
// Lo guardado en un sobre: sus abonos menos sus retiros desde la última vez que se pagó.
const envelopeSaved = (envelope) =>
  (envelope.deposits || []).filter((deposit) => !envelope.lastPaidAt || deposit.date.getTime() > envelope.lastPaidAt.getTime()).reduce((sum, deposit) => sum + toCents(deposit.amount), 0);

async function envelopeOf(location, envelopeId) {
  const envelope = await prisma.envelope.findFirst({ where: { id: envelopeId, businessId: location.businessId, active: true }, include: { deposits: true } });
  if (!envelope) throw new HttpError(404, 'Ese sobre no existe');
  return envelope;
}

// Saca de un sobre lo que se le presta a la caja.
async function lendFromEnvelope(location, envelopeId, cents) {
  const envelope = await envelopeOf(location, envelopeId);
  const saved = envelopeSaved(envelope);
  if (cents > saved) throw new HttpError(400, `El sobre ${envelope.name} tiene $${fromCents(saved)}; no alcanza para prestar $${fromCents(cents)}`);
  const out = await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(-cents), note: `WITHDRAW:Préstamo a la caja de ${location.name}` } });
  return { name: envelope.name, depositId: out.id };
}

// La administración, sin PIN: los sobres son el ahorro del negocio.
async function requireEnvelopeAdmin(req) {
  const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Los sobres se manejan desde la cuenta de administración, sin PIN');
  return location;
}

// Cuándo toca pagar lo del sobre: el día del mes que sigue, o su fecha única.
function envelopeDue(envelope, today) {
  if (envelope.frequency === 'MONTHLY' && envelope.dueDay) {
    const dayIn = (year, month) => new Date(Date.UTC(year, month, Math.min(envelope.dueDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));
    const thisMonth = dayIn(today.getUTCFullYear(), today.getUTCMonth());
    return thisMonth >= today ? thisMonth : dayIn(today.getUTCFullYear(), today.getUTCMonth() + 1);
  }
  if (envelope.frequency === 'ONE_TIME' && envelope.dueDate && envelope.dueDate >= today) return envelope.dueDate;
  return null;
}

// Cuánto hay que guardar cada día para juntar la meta a tiempo: lo que falta
// entre los días que quedan, contando hoy.
function envelopePlan(envelope) {
  const today = envelopeDay();
  const saved = envelopeSaved(envelope);
  const target = toCents(envelope.targetAmount);
  const due = target > 0 ? envelopeDue(envelope, today) : null;
  const remaining = Math.max(0, target - saved);
  if (!due) return { due: null, daysLeft: null, remaining: target > 0 ? fromCents(remaining) : null, daily: null, savedToday: null };
  const daysLeft = Math.round((due.getTime() - today.getTime()) / 86400000) + 1;
  const savedToday = (envelope.deposits || []).filter((deposit) => deposit.date.getTime() === today.getTime() && toCents(deposit.amount) > 0).reduce((sum, deposit) => sum + toCents(deposit.amount), 0);
  // Lo de hoy se calcula sin contar lo que ya se abonó hoy, para que el botón no baje a medio día.
  const beforeToday = Math.max(0, target - (saved - savedToday));
  const daily = Math.ceil(beforeToday / daysLeft);
  // Para ir al día: en un sobre mensual, la parte de la meta que ya debería estar guardada a esta fecha.
  let behind = null;
  if (envelope.frequency === 'MONTHLY' && envelope.dueDay) {
    const before = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() - 1, Math.min(envelope.dueDay, new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), 0)).getUTCDate())));
    const cycle = Math.max(1, Math.round((due.getTime() - before.getTime()) / 86400000));
    const elapsed = Math.min(cycle, Math.max(0, cycle - daysLeft + 1));
    behind = fromCents(Math.max(0, Math.min(remaining, Math.ceil((target * elapsed) / cycle) - saved)));
  }
  return { due: due.toISOString().slice(0, 10), daysLeft, remaining: fromCents(remaining), daily: fromCents(daily), savedToday: fromCents(savedToday), dueToday: fromCents(Math.max(0, Math.min(remaining, daily - savedToday))), behind };
}

async function envelopesOf(location, withMoney) {
  const envelopes = await prisma.envelope.findMany({ where: { businessId: location.businessId, active: true }, include: { deposits: true }, orderBy: { createdAt: 'asc' } });
  const list = envelopes.map((envelope) => ({
    id: envelope.id,
    name: envelope.name,
    saved: withMoney ? fromCents(envelopeSaved(envelope)) : null,
    target: withMoney ? money2(envelope.targetAmount) : null,
    monthly: envelope.frequency === 'MONTHLY',
    dueDay: envelope.dueDay,
    ...(withMoney ? envelopePlan(envelope) : {}),
  }));
  const sumOf = (key) => fromCents(list.reduce((sum, envelope) => sum + toCents(envelope[key] || 0), 0));
  return { envelopes: list, total: withMoney ? fromCents(envelopes.reduce((sum, envelope) => sum + envelopeSaved(envelope), 0)) : null, dailyTotal: withMoney ? sumOf('daily') : null, dueTodayTotal: withMoney ? sumOf('dueToday') : null };
}

// La meta y la fecha de pago de un sobre: cada mes un día fijo, o una sola fecha.
const envelopeGoal = z.object({
  target: z.coerce.number().min(0).max(100000000).default(0),
  dueDay: z.coerce.number().int().min(1).max(31).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const goalData = (goal) =>
  goal.dueDay
    ? { frequency: 'MONTHLY', dueDay: goal.dueDay, dueDate: null }
    : { frequency: 'ONE_TIME', dueDay: null, dueDate: goal.dueDate ? new Date(`${goal.dueDate}T00:00:00.000Z`) : envelopeDay() };

// Quien hace el corte ve los nombres para elegir de cuál salió el dinero; los saldos, solo la administración.
posRouter.get(
  '/locations/:locationId/pos/envelopes',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const admin = !staff && managerRoles.includes(membership.role);
    res.json({ ok: true, canManage: admin, ...(await envelopesOf(location, admin)) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/envelopes',
  posAuth,
  handler(async (req, res) => {
    const location = await requireEnvelopeAdmin(req);
    const { name, ...goal } = envelopeGoal.extend({ name: z.string().trim().min(2).max(60) }).parse(req.body);
    const target = goal.target;
    const taken = await prisma.envelope.findFirst({ where: { businessId: location.businessId, active: true, name: { equals: name, mode: 'insensitive' } } });
    if (taken) throw new HttpError(409, 'Ya hay un sobre con ese nombre');
    await prisma.envelope.create({ data: { businessId: location.businessId, name, targetAmount: fromCents(toCents(target)), ...goalData(goal) } });
    await audit(req, location, 'SOBRE_NUEVO', `Sobre ${name}`);
    res.status(201).json({ ok: true, canManage: true, ...(await envelopesOf(location, true)) });
  }),
);

// Cambiar la meta o la fecha de pago de un sobre.
posRouter.patch(
  '/locations/:locationId/pos/envelopes/:envelopeId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireEnvelopeAdmin(req);
    const goal = envelopeGoal.parse(req.body);
    const envelope = await envelopeOf(location, req.params.envelopeId);
    await prisma.envelope.update({ where: { id: envelope.id }, data: { targetAmount: fromCents(toCents(goal.target)), ...goalData(goal) } });
    await audit(req, location, 'SOBRE_META', `Sobre ${envelope.name}: meta ${fromCents(toCents(goal.target))}${goal.dueDay ? `, se paga el día ${goal.dueDay} de cada mes` : goal.dueDate ? `, se paga el ${goal.dueDate}` : ''}`);
    res.json({ ok: true, canManage: true, ...(await envelopesOf(location, true)) });
  }),
);

// Abono o retiro de un sobre, con su concepto.
posRouter.post(
  '/locations/:locationId/pos/envelopes/:envelopeId/moves',
  posAuth,
  handler(async (req, res) => {
    const location = await requireEnvelopeAdmin(req);
    const { kind, amount, note, fromCash } = z
      .object({ kind: z.enum(['ABONO', 'RETIRO']), amount: z.coerce.number().positive().max(100000000), note: z.string().trim().min(2).max(200), fromCash: z.boolean().default(false) })
      .parse(req.body);
    const envelope = await envelopeOf(location, req.params.envelopeId);
    const cents = toCents(amount);
    // El ahorro que sale de la caja del día cuenta como retiro de caja del turno.
    if (fromCash) {
      if (kind !== 'ABONO') throw new HttpError(400, 'Solo un abono puede salir de la caja');
      const turn = await requireOpenTurn(location.id);
      const summary = await turnSummary(turn);
      if (cents > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para apartar $${fromCents(cents)}`);
      await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'RETIRO', amount: fromCents(cents), reason: `Ahorro al sobre ${envelope.name}`, byName: await actorName(req, null) } });
    }
    if (kind === 'RETIRO' && cents > envelopeSaved(envelope)) throw new HttpError(400, `El sobre ${envelope.name} tiene $${fromCents(envelopeSaved(envelope))}; no se puede retirar más que eso`);
    await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(kind === 'RETIRO' ? -cents : cents), note: kind === 'RETIRO' ? `WITHDRAW:${note}` : note } });
    await audit(req, location, kind === 'RETIRO' ? 'SOBRE_RETIRO' : 'SOBRE_ABONO', `Sobre ${envelope.name}: ${note}`, { amount: fromCents(cents) });
    res.status(201).json({ ok: true, canManage: true, ...(await envelopesOf(location, true)) });
  }),
);

// Fondear varios sobres de una vez: con dinero externo (no toca el arqueo) o con la caja del día (retiro del turno).
posRouter.post(
  '/locations/:locationId/pos/envelopes-fund',
  posAuth,
  handler(async (req, res) => {
    const location = await requireEnvelopeAdmin(req);
    const { moves, note, fromCash } = z
      .object({
        moves: z.array(z.object({ envelopeId: z.string().trim().min(1).max(60), amount: z.coerce.number().positive().max(100000000) })).min(1).max(100),
        note: z.string().trim().min(2).max(200),
        fromCash: z.boolean().default(false),
      })
      .parse(req.body);
    if (new Set(moves.map((move) => move.envelopeId)).size !== moves.length) throw new HttpError(400, 'Cada sobre va una sola vez');
    const envelopes = [];
    for (const move of moves) envelopes.push(await envelopeOf(location, move.envelopeId));
    const total = moves.reduce((sum, move) => sum + toCents(move.amount), 0);
    // Con dinero de la caja de hoy: cada abono queda como retiro del turno, igual que un abono suelto.
    if (fromCash) {
      const turn = await requireOpenTurn(location.id);
      const summary = await turnSummary(turn);
      if (total > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para apartar $${fromCents(total)}`);
      const by = await actorName(req, null);
      await prisma.posCashMove.createMany({ data: moves.map((move, index) => ({ locationId: location.id, kind: 'RETIRO', amount: fromCents(toCents(move.amount)), reason: `Ahorro al sobre ${envelopes[index].name}`, byName: by })) });
    }
    await prisma.envelopeDeposit.createMany({ data: moves.map((move) => ({ envelopeId: move.envelopeId, date: envelopeDay(), amount: fromCents(toCents(move.amount)), note })) });
    await audit(req, location, 'SOBRE_ABONO', `Fondeo ${fromCash ? 'con la caja del día' : 'por fuera de la caja'} a ${envelopes.map((envelope) => envelope.name).join(', ')}: ${note}`, { amount: fromCents(total) });
    res.status(201).json({ ok: true, canManage: true, ...(await envelopesOf(location, true)) });
  }),
);

posRouter.get(
  '/locations/:locationId/pos/envelopes/:envelopeId/moves',
  posAuth,
  handler(async (req, res) => {
    const location = await requireEnvelopeAdmin(req);
    const envelope = await envelopeOf(location, req.params.envelopeId);
    const rows = await prisma.envelopeDeposit.findMany({ where: { envelopeId: envelope.id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 200 });
    res.json({
      ok: true,
      name: envelope.name,
      saved: fromCents(envelopeSaved(envelope)),
      moves: rows.map((row) => {
        const raw = (row.note || '').trim();
        const note = raw.startsWith('WITHDRAW:') ? raw.slice(9).trim() : raw.startsWith('TRANSFER_') ? raw.split(':').slice(2).join(':').trim() || 'Traspaso entre sobres' : raw;
        return { id: row.id, at: row.createdAt, day: row.date.toISOString().slice(0, 10), kind: toCents(row.amount) < 0 ? 'RETIRO' : 'ABONO', amount: fromCents(Math.abs(toCents(row.amount))), note: note || null };
      }),
    });
  }),
);

// ---------- Socios ----------
// La cuenta de cada socio con el negocio. El saldo sube cuando el negocio le entrega dinero
// (le presta, o le paga) y baja cuando el socio entrega dinero (abona, o le presta al negocio).
// Saldo a favor del negocio: el socio debe. Saldo en contra: el negocio le debe al socio.
const partnerVia = ['CAJA', 'SOBRE', 'TARJETA', 'FUERA'];

async function requirePartnerAdmin(req) {
  const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Las cuentas con socios se llevan desde la cuenta de administración, sin PIN');
  return location;
}

async function partnersOf(location) {
  const [partners, envelopes] = await Promise.all([
    prisma.posPartner.findMany({ where: { businessId: location.businessId, active: true }, include: { moves: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] } }, orderBy: { createdAt: 'asc' } }),
    prisma.envelope.findMany({ where: { businessId: location.businessId }, select: { id: true, name: true } }),
  ]);
  const envelopeNames = new Map(envelopes.map((envelope) => [envelope.id, envelope.name]));
  let owedToBusiness = 0;
  let owedToPartners = 0;
  const list = partners.map((partner) => {
    const balance = partner.moves.reduce((sum, move) => sum + (move.direction === 'SALE' ? toCents(move.amount) : -toCents(move.amount)), 0);
    if (balance > 0) owedToBusiness += balance;
    else owedToPartners += -balance;
    return {
      id: partner.id,
      name: partner.name,
      balance: fromCents(balance),
      moves: partner.moves.slice(0, 200).map((move) => ({
        id: move.id,
        day: move.date.toISOString().slice(0, 10),
        direction: move.direction,
        via: move.via,
        envelope: move.envelopeId ? envelopeNames.get(move.envelopeId) || null : null,
        amount: money2(move.amount),
        note: move.note || null,
        by: move.byName,
      })),
    };
  });
  return { partners: list, owedToBusiness: fromCents(owedToBusiness), owedToPartners: fromCents(owedToPartners) };
}

async function partnerOf(location, partnerId) {
  const partner = await prisma.posPartner.findFirst({ where: { id: partnerId, businessId: location.businessId, active: true } });
  if (!partner) throw new HttpError(404, 'Ese socio no existe');
  return partner;
}

posRouter.get(
  '/locations/:locationId/pos/partners',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePartnerAdmin(req);
    res.json({ ok: true, ...(await partnersOf(location)) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/partners',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePartnerAdmin(req);
    const { name } = z.object({ name: z.string().trim().min(2).max(80) }).parse(req.body);
    const same = await prisma.posPartner.findFirst({ where: { businessId: location.businessId, name: { equals: name, mode: 'insensitive' } } });
    if (same && same.active) throw new HttpError(409, `Ya hay un socio llamado ${same.name}`);
    if (same) await prisma.posPartner.update({ where: { id: same.id }, data: { active: true, name } });
    else await prisma.posPartner.create({ data: { businessId: location.businessId, name } });
    await audit(req, location, 'SOCIO_ALTA', `Socio ${name}`);
    res.status(201).json({ ok: true, ...(await partnersOf(location)) });
  }),
);

// Cambiar el nombre o quitar a un socio. Solo se quita con la cuenta en ceros.
posRouter.patch(
  '/locations/:locationId/pos/partners/:partnerId',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePartnerAdmin(req);
    const data = z.object({ name: z.string().trim().min(2).max(80).optional(), active: z.literal(false).optional() }).parse(req.body);
    const partner = await partnerOf(location, req.params.partnerId);
    if (data.active === false) {
      const moves = await prisma.posPartnerMove.findMany({ where: { partnerId: partner.id }, select: { direction: true, amount: true } });
      const balance = moves.reduce((sum, move) => sum + (move.direction === 'SALE' ? toCents(move.amount) : -toCents(move.amount)), 0);
      if (balance !== 0) throw new HttpError(409, `La cuenta de ${partner.name} tiene saldo de $${fromCents(Math.abs(balance))}; se quita cuando quede en ceros`);
    }
    if (data.name && data.name.toLowerCase() !== partner.name.toLowerCase()) {
      const same = await prisma.posPartner.findFirst({ where: { businessId: location.businessId, name: { equals: data.name, mode: 'insensitive' }, NOT: { id: partner.id } } });
      if (same) throw new HttpError(409, `Ya hay un socio llamado ${same.name}`);
    }
    await prisma.posPartner.update({ where: { id: partner.id }, data: { ...(data.name ? { name: data.name } : {}), ...(data.active === false ? { active: false } : {}) } });
    await audit(req, location, data.active === false ? 'SOCIO_BAJA' : 'SOCIO_CAMBIO', `Socio ${data.name || partner.name}`);
    res.json({ ok: true, ...(await partnersOf(location)) });
  }),
);

// Un movimiento con un socio. Según por dónde pasa el dinero, ajusta la caja del turno, un sobre o la tarjeta.
posRouter.post(
  '/locations/:locationId/pos/partners/:partnerId/moves',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePartnerAdmin(req);
    const data = z
      .object({
        direction: z.enum(['SALE', 'ENTRA']),
        amount: z.coerce.number().positive().max(100000000),
        via: z.enum(partnerVia).default('FUERA'),
        envelopeId: z.string().trim().min(1).max(60).optional(),
        note: z.string().trim().min(2).max(200),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .parse(req.body);
    const partner = await partnerOf(location, req.params.partnerId);
    const today = mexicoToday();
    // Lo que pasa por la caja es de hoy: entra al turno abierto.
    const date = data.via === 'CAJA' ? today : data.date || today;
    if (!mexicoDayRange(date) || date > today) throw new HttpError(400, 'Fecha inválida');
    const cents = toCents(data.amount);
    const out = data.direction === 'SALE';
    const by = await actorName(req, null);
    const concept = `${out ? 'Entrega a' : 'Recibido de'} socio ${partner.name}: ${data.note}`;
    let envelopeId = null;
    if (data.via === 'CAJA') {
      const turn = await requireOpenTurn(location.id);
      if (out) {
        const summary = await turnSummary(turn);
        if (cents > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para entregar $${fromCents(cents)}`);
      }
      await prisma.posCashMove.create({ data: { locationId: location.id, kind: out ? 'RETIRO' : 'INGRESO', amount: fromCents(cents), reason: concept, byName: by } });
    }
    if (data.via === 'SOBRE') {
      if (!data.envelopeId) throw new HttpError(400, 'Elige el sobre');
      const envelope = await envelopeOf(location, data.envelopeId);
      if (out && cents > envelopeSaved(envelope)) throw new HttpError(400, `El sobre ${envelope.name} tiene $${fromCents(envelopeSaved(envelope))}; no alcanza para entregar $${fromCents(cents)}`);
      await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(out ? -cents : cents), note: out ? `WITHDRAW:${concept}` : concept } });
      envelopeId = envelope.id;
    }
    if (data.via === 'TARJETA' && out) {
      const card = await cardBalanceOf(location, date.slice(0, 7));
      if (cents > toCents(card.balance)) throw new HttpError(400, `En tarjeta hay disponible $${card.balance}; no alcanza para entregar $${fromCents(cents)}`);
    }
    await prisma.posPartnerMove.create({
      data: { partnerId: partner.id, locationId: location.id, direction: data.direction, via: data.via, envelopeId, amount: fromCents(cents), note: data.note, byName: by, date: new Date(`${date}T00:00:00.000Z`) },
    });
    await audit(req, location, out ? 'SOCIO_ENTREGA' : 'SOCIO_RECIBIDO', `${concept}${data.via === 'CAJA' ? ', por la caja' : data.via === 'SOBRE' ? ', por un sobre' : data.via === 'TARJETA' ? ', por la tarjeta' : ', por fuera'}`, { amount: fromCents(cents) });
    res.status(201).json({ ok: true, ...(await partnersOf(location)) });
  }),
);

// Quitar un movimiento mal anotado regresa el dinero a la caja o al sobre por donde pasó.
posRouter.delete(
  '/locations/:locationId/pos/partners/:partnerId/moves/:moveId',
  posAuth,
  handler(async (req, res) => {
    const location = await requirePartnerAdmin(req);
    const partner = await partnerOf(location, req.params.partnerId);
    const move = await prisma.posPartnerMove.findFirst({ where: { id: req.params.moveId, partnerId: partner.id } });
    if (!move) throw new HttpError(404, 'Ese movimiento no existe');
    const out = move.direction === 'SALE';
    const back = `Se quitó un movimiento con el socio ${partner.name}${move.note ? `: ${move.note}` : ''}`;
    if (move.via === 'CAJA') {
      await requireOpenTurn(move.locationId);
      await prisma.posCashMove.create({ data: { locationId: move.locationId, kind: out ? 'INGRESO' : 'RETIRO', amount: money2(move.amount), reason: back, byName: await actorName(req, null) } });
    }
    if (move.via === 'SOBRE' && move.envelopeId) {
      const envelope = await prisma.envelope.findFirst({ where: { id: move.envelopeId, businessId: location.businessId, active: true } });
      if (envelope) await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(out ? toCents(move.amount) : -toCents(move.amount)), note: out ? back : `WITHDRAW:${back}` } });
    }
    await prisma.posPartnerMove.delete({ where: { id: move.id } });
    await audit(req, location, 'SOCIO_MOVIMIENTO_BORRADO', back, { amount: money2(move.amount) });
    res.json({ ok: true, ...(await partnersOf(location)) });
  }),
);

// ---------- Préstamos a la caja ----------

const presentLoan = (loan) => ({
  id: loan.id,
  lender: loan.lender,
  envelopeId: loan.envelopeId || null,
  amount: money2(loan.amount),
  paid: money2(loan.paid),
  owed: fromCents(toCents(loan.amount) - toCents(loan.paid)),
  reason: loan.reason || null,
  by: loan.byName,
  at: loan.createdAt,
  settledAt: loan.settledAt,
  payments: Array.isArray(loan.payments) ? loan.payments : [],
});

// Lo que la caja debe todavía, y los últimos préstamos ya pagados.
async function loansOf(location) {
  const [pending, settled] = await Promise.all([
    prisma.posCashLoan.findMany({ where: { locationId: location.id, settledAt: null }, orderBy: { createdAt: 'asc' } }),
    prisma.posCashLoan.findMany({ where: { locationId: location.id, settledAt: { not: null } }, orderBy: { settledAt: 'desc' }, take: 20 }),
  ]);
  const owed = pending.reduce((sum, loan) => sum + toCents(loan.amount) - toCents(loan.paid), 0);
  return { owed: fromCents(owed), pending: pending.map(presentLoan), settled: settled.map(presentLoan) };
}

posRouter.get(
  '/locations/:locationId/pos/loans',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    res.json({ ok: true, ...(await loansOf(location)) });
  }),
);

// Pagar un préstamo, completo o en partes. De la caja sale como retiro del turno;
// por fuera (transferencia, por ejemplo) solo se anota.
posRouter.post(
  '/locations/:locationId/pos/loans/:loanId/pay',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const { amount, fromCash } = z.object({ amount: z.coerce.number().positive().max(1000000), fromCash: z.boolean().default(true) }).parse(req.body);
    const loan = await prisma.posCashLoan.findFirst({ where: { id: req.params.loanId, locationId: location.id } });
    if (!loan) throw new HttpError(404, 'Ese préstamo no existe');
    const left = toCents(loan.amount) - toCents(loan.paid);
    const pay = toCents(amount);
    if (loan.settledAt || left <= 0) throw new HttpError(409, 'Ese préstamo ya está pagado');
    if (pay > left) throw new HttpError(400, `De ese préstamo se deben $${fromCents(left)}; no se puede pagar más que eso`);
    const staff = await staffFrom(req, location.businessId);
    const by = await actorName(req, staff);
    if (fromCash) {
      const turn = await requireOpenTurn(location.id);
      const summary = await turnSummary(turn);
      if (pay > toCents(summary.expectedCash)) throw new HttpError(400, `En caja debe haber $${summary.expectedCash}; no alcanza para pagar eso`);
    }
    // Solo paga si nadie más lo pagó mientras tanto.
    const claimed = await prisma.posCashLoan.updateMany({
      where: { id: loan.id, paid: loan.paid, settledAt: null },
      data: {
        paid: fromCents(toCents(loan.paid) + pay),
        settledAt: pay === left ? new Date() : null,
        payments: [...(Array.isArray(loan.payments) ? loan.payments : []), { at: new Date().toISOString(), amount: fromCents(pay), fromCash, by }],
      },
    });
    if (claimed.count !== 1) throw new HttpError(409, 'Ese préstamo cambió mientras lo pagabas. Vuelve a intentar');
    if (fromCash) await prisma.posCashMove.create({ data: { locationId: location.id, kind: 'RETIRO', amount: fromCents(pay), reason: `Pago de préstamo a ${loan.lender}`, byName: by } });
    // Lo que sale de la caja para pagar un sobre regresa a ese sobre.
    if (fromCash && loan.envelopeId) {
      const envelope = await prisma.envelope.findFirst({ where: { id: loan.envelopeId, businessId: location.businessId, active: true } });
      if (envelope) await prisma.envelopeDeposit.create({ data: { envelopeId: envelope.id, date: envelopeDay(), amount: fromCents(pay), note: `Pago del préstamo a la caja de ${location.name}` } });
    }
    await audit(req, location, 'PRESTAMO_PAGADO', `Pago a ${loan.lender} ${fromCash ? 'de la caja' : 'por fuera de la caja'}${pay === left ? ', queda saldado' : `, quedan $${fromCents(left - pay)}`}`, { amount: fromCents(pay) });
    res.json({ ok: true, ...(await loansOf(location)) });
  }),
);

// ---------- Bitácora ----------

posRouter.get(
  '/locations/:locationId/pos/log',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'La bitácora se ve desde la cuenta de administración, sin PIN');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : mexicoToday();
    const range = mexicoDayRange(date);
    if (!range) throw new HttpError(400, 'Fecha inválida');
    const rows = await prisma.posLog.findMany({ where: { locationId: location.id, at: { gte: range.start, lt: range.end } }, orderBy: { at: 'desc' }, take: 500 });
    res.json({
      ok: true,
      date,
      entries: rows.map((row) => ({ id: row.id, at: row.at, by: row.byName, action: row.action, detail: row.detail, amount: row.amount === null ? null : money2(row.amount) })),
    });
  }),
);

// ---------- Cuentas comunes ----------

posRouter.get(
  '/locations/:locationId/pos/accounts',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const accounts = await prisma.posAccount.findMany({ where: { locationId: location.id, active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, discountPct: true } });
    res.json({ ok: true, accounts });
  }),
);

// Crear y quitar cuentas comunes es de la administración, sin PIN.
async function requireAccountAdmin(req) {
  const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
  if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
  return location;
}

posRouter.post(
  '/locations/:locationId/pos/accounts',
  posAuth,
  handler(async (req, res) => {
    const location = await requireAccountAdmin(req);
    const { name, discountPct } = z.object({ name: z.string().trim().min(2).max(40), discountPct: z.coerce.number().int().min(0).max(100).optional() }).parse(req.body);
    const same = await prisma.posAccount.findFirst({ where: { locationId: location.id, active: true, name: { equals: name, mode: 'insensitive' } } });
    if (same) throw new HttpError(409, 'Ya hay una cuenta con ese nombre');
    const account = await prisma.posAccount.create({ data: { locationId: location.id, name, ...(discountPct === undefined ? {} : { discountPct }) }, select: { id: true, name: true, discountPct: true } });
    res.status(201).json({ ok: true, account });
  }),
);

// Cambiar el descuento de la semana de una cuenta común. Aplica desde ya,
// también a lo que tenga abierto.
posRouter.patch(
  '/locations/:locationId/pos/accounts/:accountId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireAccountAdmin(req);
    const { discountPct } = z.object({ discountPct: z.coerce.number().int().min(0).max(100) }).parse(req.body);
    const account = await prisma.posAccount.findFirst({ where: { id: req.params.accountId, locationId: location.id, active: true } });
    if (!account) throw new HttpError(404, 'Esa cuenta no existe');
    const [updated] = await prisma.$transaction([
      prisma.posAccount.update({ where: { id: account.id }, data: { discountPct }, select: { id: true, name: true, discountPct: true } }),
      prisma.posOrder.updateMany({ where: { accountId: account.id, status: { in: openOrderStatuses } }, data: { tabPct: discountPct } }),
    ]);
    await audit(req, location, 'DESCUENTO_DE_CUENTA', `${account.name}: de ${account.discountPct}% a ${discountPct}% si paga en la semana`);
    res.json({ ok: true, account: updated });
  }),
);

posRouter.delete(
  '/locations/:locationId/pos/accounts/:accountId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireAccountAdmin(req);
    const account = await prisma.posAccount.findFirst({ where: { id: req.params.accountId, locationId: location.id, active: true } });
    if (!account) throw new HttpError(404, 'Esa cuenta no existe');
    const open = await prisma.posOrder.count({ where: { accountId: account.id, status: { in: openOrderStatuses } } });
    if (open) throw new HttpError(409, 'Esa cuenta tiene consumo sin pagar; cóbrala antes de quitarla');
    await prisma.posAccount.update({ where: { id: account.id }, data: { active: false } });
    res.json({ ok: true });
  }),
);

// Cerrar una cuenta de la casa: queda como cobrada en $0, con todo su consumo
// registrado como descuento, para que se vea cuánto fue.
posRouter.post(
  '/pos/orders/:orderId/close-house',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireAuthorizer(req, location, membership);
    if (order.type !== 'EMPLEADO' || !order.houseAccount) throw new HttpError(409, 'Esta no es una cuenta de la casa');
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La cuenta ya está cerrada');
    const items = await prisma.posOrderItem.findMany({ where: { orderId: order.id }, include: { modifiers: true } });
    const live = items.filter((item) => item.status !== 'CANCELADO');
    if (!live.length) throw new HttpError(409, 'La cuenta no tiene consumo; elimínala');
    if (live.some((item) => item.status === 'CAPTURADO')) throw new HttpError(409, 'Hay productos sin enviar a cocina; envíalos o cancélalos antes de cerrar');
    const subtotal = orderSubtotalCents(items);
    const closedAt = new Date();
    const [, updated] = await prisma.$transaction([
      prisma.posOrderItem.updateMany({ where: { orderId: order.id, status: { not: 'CANCELADO' }, paidAt: null }, data: { paidAt: closedAt } }),
      prisma.posOrder.update({
        where: { id: order.id, status: { in: openOrderStatuses } },
        data: { status: 'PAGADA', subtotal: fromCents(subtotal), discount: fromCents(subtotal), total: fromCents(0), closedAt },
        include: orderInclude,
      }),
    ]);
    res.json({ ok: true, order: presentOrder(updated) });
  }),
);

// A quién se le puede abrir una cuenta de empleado: con PIN de mesero, solo a
// uno mismo; un gerente o la administración, a cualquiera del equipo.
posRouter.get(
  '/locations/:locationId/pos/employees',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await staffFrom(req, location.businessId);
    const everyone = staff ? staff.posManager : managerRoles.includes(membership.role);
    const employees = everyone
      ? await prisma.employee.findMany({
          where: { businessId: location.businessId, active: true, status: 'ACTIVO', OR: [{ locationId: location.id }, { locationId: null }] },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        })
      : staff
        ? [{ id: staff.id, name: staff.name }]
        : [];
    res.json({ ok: true, employees });
  }),
);

// Eliminar una cuenta abierta por error, sin consumo: desaparece sin dejar
// cancelación. Si ya tuvo algo enviado a cocina o un pago, hay que cancelarla.
posRouter.delete(
  '/pos/orders/:orderId',
  posAuth,
  handler(async (req, res) => {
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    await requireAuthorizer(req, location, membership);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La cuenta ya está cerrada');
    const [items, payments] = await Promise.all([
      prisma.posOrderItem.findMany({ where: { orderId: order.id }, select: { status: true, sentAt: true } }),
      prisma.posPayment.count({ where: { orderId: order.id } }),
    ]);
    if (payments > 0) throw new HttpError(409, 'Esta cuenta ya tiene pagos; no se puede eliminar');
    if (items.some((item) => item.status !== 'CANCELADO' || item.sentAt)) {
      throw new HttpError(409, 'Esta cuenta tiene consumo. Para cerrarla hay que cancelarla con su motivo.');
    }
    const where = order.tableId ? await prisma.posTable.findUnique({ where: { id: order.tableId }, select: { name: true } }) : null;
    await prisma.posOrder.delete({ where: { id: order.id } });
    await audit(req, location, 'CUENTA_ELIMINADA', `Cuenta ${order.folio} sin consumo${where ? `, ${where.name}` : order.customerName ? `, ${order.customerName}` : ''}`);
    res.json({ ok: true });
  }),
);

// ---------- Reservaciones ----------

const reservationFields = {
  name: z.string().trim().min(2).max(60),
  phone: z.string().trim().max(20).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  guests: z.coerce.number().int().min(1).max(60),
  notes: z.string().trim().max(300).optional(),
};
const reservationSchema = z.object({ ...reservationFields, tableId: id.nullable().optional() });
const reservationPatchSchema = z
  .object({
    name: reservationFields.name.optional(),
    phone: reservationFields.phone,
    date: reservationFields.date.optional(),
    time: reservationFields.time.optional(),
    guests: reservationFields.guests.optional(),
    notes: reservationFields.notes,
    tableId: id.nullable().optional(),
    status: z.enum(['CONFIRMADA', 'RECHAZADA', 'CANCELADA', 'LLEGO', 'NO_LLEGO']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, atLeastOne);
const liveReservation = ['PENDIENTE', 'CONFIRMADA'];
// Hora del restaurante (centro de México, sin horario de verano).
const reservationAt = (date, time) => new Date(`${date}T${time}:00.000-06:00`);
const reservationClock = (value) => {
  const local = new Date(new Date(value).getTime() - 6 * 60 * 60 * 1000);
  return { date: local.toISOString().slice(0, 10), time: local.toISOString().slice(11, 16) };
};
const presentReservation = (row) => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  at: row.at,
  ...reservationClock(row.at),
  guests: row.guests,
  notes: row.notes,
  tableId: row.tableId,
  table: row.table ? row.table.name : null,
  status: row.status,
  source: row.source,
  createdAt: row.createdAt,
  createdBy: row.createdByName,
  decidedBy: row.decidedByName,
});

async function reservationTable(tableId, locationId) {
  if (!tableId) return null;
  const table = await prisma.posTable.findFirst({ where: { id: tableId, active: true, area: { locationId, active: true } } });
  if (!table) throw new HttpError(400, 'La mesa no pertenece a esta sucursal');
  return table;
}

// Lo llama el sitio cuando alguien pide una mesa. Es público: lo protegen la
// llave de la sucursal y el límite de intentos. Entra por confirmar.
posRouter.post(
  '/pos/web/:key/reservations',
  rateLimit({ windowMs: 10 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false }),
  express.text({ type: 'text/plain', limit: '20kb' }),
  handler(async (req, res) => {
    const location = await prisma.location.findUnique({ where: { webOrderKey: req.params.key } });
    if (!location) throw new HttpError(404, 'Este restaurante no está recibiendo reservaciones en línea');
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'La reservación llegó incompleta');
      }
    }
    const data = z.object(reservationFields).parse(body);
    const phone = phoneDigits(data.phone);
    if (!phone) throw new HttpError(400, 'Escribe un teléfono de 10 dígitos para confirmarte la reservación');
    const at = reservationAt(data.date, data.time);
    if (at.getTime() < Date.now() + 30 * 60 * 1000) throw new HttpError(400, 'Elige una hora con al menos 30 minutos de anticipación');
    if (at.getTime() > Date.now() + 90 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'Solo se reserva con hasta 90 días de anticipación');
    // Doble toque: la misma persona a la misma hora no se duplica.
    const existing = await prisma.posReservation.findFirst({ where: { locationId: location.id, phone, at, status: { in: liveReservation } } });
    if (existing) {
      res.json({ ok: true, id: existing.id, repeated: true });
      return;
    }
    const row = await prisma.posReservation.create({
      data: { locationId: location.id, name: data.name, phone, at, guests: data.guests, notes: data.notes || null, source: 'WEB', status: 'PENDIENTE' },
    });
    res.status(201).json({ ok: true, id: row.id });
  }),
);

// Las del día elegido y, aparte, todas las que siguen por confirmar.
posRouter.get(
  '/locations/:locationId/pos/reservations',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : mexicoToday();
    const range = mexicoDayRange(date);
    if (!range) throw new HttpError(400, 'Fecha inválida');
    const [day, pending] = await Promise.all([
      prisma.posReservation.findMany({ where: { locationId: location.id, at: { gte: range.start, lt: range.end }, status: { not: 'RECHAZADA' } }, orderBy: { at: 'asc' }, include: { table: { select: { name: true } } } }),
      prisma.posReservation.findMany({ where: { locationId: location.id, status: 'PENDIENTE', at: { gte: new Date(Date.now() - 2 * 60 * 60 * 1000) } }, orderBy: { at: 'asc' }, include: { table: { select: { name: true } } } }),
    ]);
    res.json({ ok: true, date, day: day.map(presentReservation), pending: pending.map(presentReservation) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/reservations',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const data = reservationSchema.parse(req.body);
    const phone = data.phone ? phoneDigits(data.phone) : null;
    if (data.phone && !phone) throw new HttpError(400, 'El teléfono debe tener 10 dígitos');
    const table = await reservationTable(data.tableId, location.id);
    const by = await actorName(req, staff);
    const row = await prisma.posReservation.create({
      data: { locationId: location.id, name: data.name, phone, at: reservationAt(data.date, data.time), guests: data.guests, notes: data.notes || null, tableId: table ? table.id : null, source: 'POS', status: 'CONFIRMADA', createdByName: by, decidedAt: new Date(), decidedByName: by },
      include: { table: { select: { name: true } } },
    });
    res.status(201).json({ ok: true, reservation: presentReservation(row) });
  }),
);

posRouter.patch(
  '/pos/reservations/:reservationId',
  posAuth,
  handler(async (req, res) => {
    const current = await prisma.posReservation.findUnique({ where: { id: req.params.reservationId } });
    if (!current) throw new HttpError(404, 'Reservación no encontrada');
    const { location, membership } = await requireLocationAccess(req.userId, current.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const data = reservationPatchSchema.parse(req.body);
    const change = {};
    if (data.name !== undefined) change.name = data.name;
    if (data.guests !== undefined) change.guests = data.guests;
    if (data.notes !== undefined) change.notes = data.notes || null;
    if (data.phone !== undefined) {
      const phone = data.phone ? phoneDigits(data.phone) : null;
      if (data.phone && !phone) throw new HttpError(400, 'El teléfono debe tener 10 dígitos');
      change.phone = phone;
    }
    if (data.date !== undefined || data.time !== undefined) {
      const clock = reservationClock(current.at);
      change.at = reservationAt(data.date || clock.date, data.time || clock.time);
    }
    if (data.tableId !== undefined) {
      const table = await reservationTable(data.tableId, location.id);
      change.tableId = table ? table.id : null;
    }
    if (data.status !== undefined && data.status !== current.status) {
      change.status = data.status;
      change.decidedAt = new Date();
      change.decidedByName = await actorName(req, staff);
    }
    const row = await prisma.posReservation.update({ where: { id: current.id }, data: change, include: { table: { select: { name: true } } } });
    res.json({ ok: true, reservation: presentReservation(row) });
  }),
);

// ---------- Pedidos del menú web ----------

const webLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false });
const webText = (max) => z.string().trim().max(max).optional();
const webOrderSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9]{4,8}$/),
  // MESA: lo pide el cliente desde el código QR de su mesa.
  mode: z.enum(['RECOGER', 'DOMICILIO', 'MESA']),
  name: z.string().trim().max(60).optional(),
  tableId: id.optional(),
  address: webText(300),
  reference: webText(300),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable().optional(),
  payment: webText(40),
  cashWith: webText(20),
  notes: webText(500),
  lines: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        section: webText(60),
        quantity: z.number().int().min(1).max(99),
        unitPrice: z.number().min(0).max(100000),
        details: z.array(z.string().trim().max(300)).max(12).optional(),
      }),
    )
    .min(1)
    .max(60),
  containers: z.object({ count: z.number().int().min(0).max(500), total: z.number().min(0).max(100000) }).optional(),
  deliveryFee: z.number().min(0).max(5000).nullable().optional(),
  deliveryKm: z.number().min(0).max(200).nullable().optional(),
});

const plainText = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function webOrderTotalCents(data) {
  const products = data.lines.reduce((sum, line) => sum + toCents(line.unitPrice) * line.quantity, 0);
  return products + toCents(data.containers ? data.containers.total : 0) + toCents(data.mode === 'DOMICILIO' ? data.deliveryFee || 0 : 0);
}

const presentWebOrder = (row) => ({
  id: row.id,
  code: row.code,
  mode: row.mode,
  customerName: row.customerName,
  total: fromCents(toCents(row.total)),
  status: row.status,
  createdAt: row.createdAt,
  orderId: row.orderId,
  ...row.payload,
});

// Guarda un pedido que llega de fuera (el sitio del restaurante o la carta en línea) y avisa en caja.
async function createWebOrder(location, input) {
  const data = webOrderSchema.parse(input);
  const { code, mode, ...payload } = data;
  let name = data.name || '';
  delete payload.name;
  if (mode === 'MESA') {
    const table = data.tableId ? await prisma.posTable.findFirst({ where: { id: data.tableId, active: true, area: { locationId: location.id, active: true } } }) : null;
    if (!table) throw new HttpError(404, 'No encontramos esa mesa. Pídele ayuda a tu mesero.');
    // Solo con el restaurante abierto, y un pedido a la vez por mesa: así nadie llena de pedidos una mesa ajena.
    const liveTurn = await openTurnOf(location.id);
    if (!liveTurn || turnIsStale(liveTurn)) throw new HttpError(409, 'En este momento no estamos recibiendo pedidos desde la mesa. Llama a tu mesero.');
    const waiting = await prisma.posWebOrder.findFirst({ where: { locationId: location.id, status: 'PENDIENTE', mode: 'MESA', payload: { path: ['tableId'], equals: table.id } }, select: { id: true } });
    if (waiting) throw new HttpError(409, 'Ya hay un pedido de esta mesa esperando a tu mesero. En cuanto lo acepte puedes mandar otro.');
    payload.tableName = table.name;
    payload.guest = name || null;
    name = table.name;
    // En mesa no hay envío ni contenedores, aunque el sitio los mande.
    delete payload.containers;
    delete payload.deliveryFee;
    delete payload.deliveryKm;
    data.containers = undefined;
  } else if (!name) throw new HttpError(400, 'Falta el nombre de quien pide');
  // El mismo pedido puede llegar dos veces (doble toque): se queda el primero.
  const existing = await prisma.posWebOrder.findUnique({ where: { locationId_code: { locationId: location.id, code } } });
  if (existing) return { code, repeated: true };
  const total = webOrderTotalCents(data);
  await prisma.posWebOrder.create({
    data: { locationId: location.id, code, mode, customerName: name, total: fromCents(total), payload },
  });
  // Aviso impreso en caja, para que nadie tenga que estar viendo la pantalla.
  try {
    if (location.posBillPrinterId && mode !== 'MESA') {
      const printer = await prisma.posPrinter.findUnique({ where: { id: location.posBillPrinterId } });
      if (printer) {
        await queueJob(
          printer,
          `Pedido web ${code}`,
          webOrderTicket(printer, { code, mode, name, total: fromCents(total), lines: data.lines, payment: data.payment, address: data.address }),
        );
      }
    }
  } catch (error) {
    console.error('No se pudo imprimir el aviso del pedido web', error);
  }
  return { code, repeated: false };
}

// Lo llama el sitio del menú cuando el cliente manda su pedido. Es público:
// la llave de la sucursal y el límite de intentos lo protegen del abuso.
posRouter.post(
  '/pos/web/:key/orders',
  webLimiter,
  // El sitio lo manda como texto para que el navegador lo entregue aunque la
  // persona ya haya saltado a WhatsApp.
  express.text({ type: 'text/plain', limit: '100kb' }),
  handler(async (req, res) => {
    const location = await prisma.location.findUnique({ where: { webOrderKey: req.params.key } });
    if (!location) throw new HttpError(404, 'Este restaurante no está recibiendo pedidos en línea');
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'El pedido llegó incompleto');
      }
    }
    const result = await createWebOrder(location, body);
    res.status(result.repeated ? 200 : 201).json({ ok: true, ...result });
  }),
);

// Pedidos web de hoy: los pendientes primero.
posRouter.get(
  '/locations/:locationId/pos/web-orders',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const since = new Date(Date.now() - 18 * 60 * 60 * 1000);
    const rows = await prisma.posWebOrder.findMany({
      where: { locationId: location.id, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    res.json({ ok: true, enabled: Boolean(location.webOrderKey || location.cartaOn), orders: rows.filter((row) => row.status === 'PENDIENTE').map(presentWebOrder) });
  }),
);

async function requireWebOrder(req) {
  const row = await prisma.posWebOrder.findUnique({ where: { id: req.params.webOrderId } });
  if (!row) throw new HttpError(404, 'Pedido no encontrado');
  const { location, membership } = await requireLocationAccess(req.userId, row.locationId);
  // Lo que pide una mesa lo atiende su mesero; los pedidos para llevar y a domicilio, un gerente.
  if (row.mode !== 'MESA') await requireAuthorizer(req, location, membership);
  if (row.status !== 'PENDIENTE') throw new HttpError(409, row.status === 'ACEPTADO' ? 'Ese pedido ya fue aceptado' : 'Ese pedido ya fue rechazado');
  return { row, location };
}

// Aceptar: se vuelve una cuenta para llevar o a domicilio y sale a cocina.
posRouter.post(
  '/pos/web-orders/:webOrderId/accept',
  posAuth,
  handler(async (req, res) => {
    const { row, location } = await requireWebOrder(req);
    await requireFreshTurn(location.id);
    const data = row.payload;
    const staff = await staffFrom(req, location.businessId);
    const [products, stations] = await Promise.all([
      prisma.menuProduct.findMany({ where: { businessId: location.businessId }, include: { category: { select: { id: true, name: true } } } }),
      prisma.posStation.findMany({
        where: { locationId: location.id, active: true, kind: 'PRODUCCION' },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { categories: { select: { categoryId: true } } },
      }),
    ]);
    const stationByCategory = new Map();
    stations.forEach((station) => station.categories.forEach(({ categoryId }) => {
      if (!stationByCategory.has(categoryId)) stationByCategory.set(categoryId, station.id);
    }));
    const categoryByName = new Map(products.map((product) => [plainText(product.category.name), product.category.id]));
    const findProduct = (line) => matchWebProduct(products, line);

    const sentAt = new Date();
    const notes = [
      `Pedido web ${row.code}`,
      data.payment ? `Paga con ${data.payment}${data.cashWith ? ` (trae $${data.cashWith})` : ''}` : null,
      row.mode === 'DOMICILIO' && data.address ? `Dirección: ${data.address}` : null,
      row.mode === 'DOMICILIO' && data.reference ? `Referencias: ${data.reference}` : null,
      row.mode === 'DOMICILIO' && data.location ? `Mapa: https://maps.google.com/?q=${data.location.lat.toFixed(6)},${data.location.lng.toFixed(6)}` : null,
      data.notes ? `Notas: ${data.notes}` : null,
    ].filter(Boolean).join('\n');

    const items = data.lines.map((line) => {
      const product = findProduct(line);
      const categoryId = product ? product.category.id : categoryByName.get(plainText(line.section));
      const stationId = (categoryId && stationByCategory.get(categoryId)) || null;
      // El precio viene del teléfono del cliente: nunca se cobra menos que el del menú.
      const priceCents = Math.max(toCents(line.unitPrice), product && row.mode === 'MESA' ? toCents(product.price) : 0);
      return {
        productId: product ? product.id : null,
        stationId,
        name: line.name,
        unitPrice: fromCents(priceCents),
        quantity: line.quantity,
        // Sin estación no hay quien lo prepare en un monitor: queda como entregado.
        status: stationId ? 'ENVIADO' : 'ENTREGADO',
        sentAt,
        modifiers: { create: (line.details || []).map((detail) => ({ name: detail, priceDelta: 0 })) },
      };
    });
    const extra = (name, amount) => ({ name, unitPrice: fromCents(toCents(amount)), quantity: 1, status: 'ENTREGADO', sentAt });
    if (data.containers && data.containers.total > 0) items.push(extra(`Contenedores para llevar (${data.containers.count})`, data.containers.total));
    if (row.mode === 'DOMICILIO' && data.deliveryFee) items.push(extra('Envío a domicilio', data.deliveryFee));

    let order = null;
    if (row.mode === 'MESA') {
      // Se suma a la cuenta de la mesa; si no tiene, se le abre una a nombre de quien acepta.
      const table = await prisma.posTable.findFirst({ where: { id: data.tableId || '', active: true, area: { locationId: location.id, active: true } } });
      if (!table) throw new HttpError(409, 'La mesa ya no existe. Rechaza el pedido y captúralo manualmente.');
      const open = await prisma.posOrder.findFirst({ where: { tableId: table.id, status: { in: openOrderStatuses } } });
      if (open) await requireOwnOrder(req, open, location.businessId);
      const tableItems = items.map((item) => ({ ...item, notes: [data.guest ? `Pidió ${data.guest}` : null, data.notes || null].filter(Boolean).join('. ') || null }));
      for (let attempt = 0; attempt < 3 && !order; attempt += 1) {
        const last = await prisma.posOrder.aggregate({ where: { locationId: location.id }, _max: { folio: true } });
        try {
          order = await prisma.$transaction(async (tx) => {
            const claimed = await tx.posWebOrder.updateMany({ where: { id: row.id, status: 'PENDIENTE' }, data: { status: 'ACEPTADO', decidedAt: sentAt } });
            if (claimed.count !== 1) throw new HttpError(409, 'Ese pedido ya fue atendido');
            const target = open
              ? await tx.posOrder.update({ where: { id: open.id }, data: { status: 'ABIERTA' } })
              : await tx.posOrder.create({ data: { locationId: location.id, folio: (last._max.folio || 0) + 1, type: 'MESA', tableId: table.id, openedById: accountId(req), staffId: staff ? staff.id : null } });
            const made = [];
            for (const item of tableItems) made.push(await tx.posOrderItem.create({ data: { ...item, orderId: target.id }, select: { id: true, status: true } }));
            await tx.posWebOrder.update({ where: { id: row.id }, data: { orderId: target.id } });
            return { id: target.id, made };
          });
        } catch (error) {
          if (!error || error.code !== 'P2002' || attempt === 2) throw error;
        }
      }
      const full = await prisma.posOrder.findUnique({ where: { id: order.id }, include: orderInclude });
      try {
        await queueKitchenTickets(full, order.made.filter((item) => item.status === 'ENVIADO').map((item) => item.id), stations);
      } catch (error) {
        console.error('No se pudo encolar la comanda del pedido de mesa', error);
      }
      res.status(201).json({ ok: true, order: presentOrder(full) });
      return;
    }
    for (let attempt = 0; attempt < 3 && !order; attempt += 1) {
      const last = await prisma.posOrder.aggregate({ where: { locationId: location.id }, _max: { folio: true } });
      try {
        order = await prisma.$transaction(async (tx) => {
          const claimed = await tx.posWebOrder.updateMany({ where: { id: row.id, status: 'PENDIENTE' }, data: { status: 'ACEPTADO', decidedAt: sentAt } });
          if (claimed.count !== 1) throw new HttpError(409, 'Ese pedido ya fue atendido');
          const created = await tx.posOrder.create({
            data: {
              locationId: location.id,
              folio: (last._max.folio || 0) + 1,
              type: row.mode === 'DOMICILIO' ? 'ENTREGA' : 'PARA_LLEVAR',
              customerName: row.customerName,
              notes,
              openedById: accountId(req),
              staffId: staff ? staff.id : null,
              items: { create: items },
            },
            include: orderInclude,
          });
          await tx.posWebOrder.update({ where: { id: row.id }, data: { orderId: created.id } });
          return created;
        });
      } catch (error) {
        if (!error || error.code !== 'P2002' || attempt === 2) throw error;
      }
    }
    try {
      await queueKitchenTickets(order, order.items.filter((item) => item.status === 'ENVIADO').map((item) => item.id), stations);
    } catch (error) {
      console.error('No se pudo encolar la comanda del pedido web', error);
    }
    res.status(201).json({ ok: true, order: presentOrder(order) });
  }),
);

posRouter.post(
  '/pos/web-orders/:webOrderId/reject',
  posAuth,
  handler(async (req, res) => {
    const { row } = await requireWebOrder(req);
    await prisma.posWebOrder.update({ where: { id: row.id }, data: { status: 'RECHAZADO', decidedAt: new Date() } });
    res.json({ ok: true });
  }),
);

// La llave que va en el sitio del menú. Generar una nueva apaga la anterior.
posRouter.get(
  '/locations/:locationId/pos/web-key',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    res.json({ ok: true, key: location.webOrderKey });
  }),
);
posRouter.post(
  '/locations/:locationId/pos/web-key',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const key = `web_${crypto.randomBytes(12).toString('base64url')}`;
    await prisma.location.update({ where: { id: location.id }, data: { webOrderKey: key } });
    res.json({ ok: true, key });
  }),
);

// ---------- Recetas y costeo ----------

const unitValues = ['PZA', 'KG', 'G', 'LT', 'ML', 'CAJA', 'PAQUETE', 'BOTELLA'];
const supplySchema = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.enum(unitValues),
  cost: z.coerce.number().min(0).max(1000000),
});
const recipeSchema = z.object({
  optionId: id.nullable().optional(),
  lines: z.array(z.object({ itemId: id, quantity: z.coerce.number().positive().max(100000) })).max(60),
});
const VAT = 1.16;

// Costo de una receta en centavos, con el costo actual de cada insumo.
function recipeCents(lines) {
  return Math.round(lines.reduce((sum, line) => sum + Number(line.quantity) * Number(line.item.lastPrice || 0) * 100, 0));
}

// Recetas de un negocio agrupadas por producto: la base y las de cada variante.
async function recipesByProduct(businessId) {
  const lines = await prisma.recipeLine.findMany({
    where: { product: { businessId } },
    include: { item: { select: { id: true, name: true, unit: true, lastPrice: true } } },
  });
  const map = new Map();
  for (const line of lines) {
    const entry = map.get(line.productId) || { base: [], variants: new Map() };
    if (line.optionId) entry.variants.set(line.optionId, [...(entry.variants.get(line.optionId) || []), line]);
    else entry.base.push(line);
    map.set(line.productId, entry);
  }
  return map;
}

// Todo lo que necesita la pantalla de costeo: insumos, productos y sus recetas.
posRouter.get(
  '/businesses/:businessId/pos/costing',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    await requireBusinessAccess(req.userId, businessId, managerRoles);
    const [items, categories, recipes] = await Promise.all([
      prisma.item.findMany({ where: { businessId, active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, unit: true, lastPrice: true, category: true } }),
      prisma.menuCategory.findMany({
        where: { businessId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: {
          products: {
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { modifierGroups: { orderBy: { sortOrder: 'asc' }, include: { group: { include: { options: { where: { active: true }, orderBy: { sortOrder: 'asc' } } } } } } },
          },
        },
      }),
      recipesByProduct(businessId),
    ]);
    const present = (lines) => lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
    res.json({
      ok: true,
      items: items.map((item) => ({ id: item.id, name: item.name, unit: item.unit, cost: Number(item.lastPrice || 0), category: item.category })),
      products: categories.flatMap((category) =>
        category.products.map((product) => {
          const recipe = recipes.get(product.id) || { base: [], variants: new Map() };
          // Solo las opciones de elección única pueden ser variante (tamaño, proteína).
          const options = product.modifierGroups
            .filter(({ group }) => group.active && group.maxSelect === 1)
            .flatMap(({ group }) => group.options.map((option) => ({ id: option.id, name: option.name, group: group.name, priceDelta: Number(option.priceDelta) })));
          return {
            id: product.id,
            name: product.name,
            category: category.name,
            active: product.active && category.active,
            price: Number(product.price),
            cost: recipe.base.length ? fromCents(recipeCents(recipe.base)) : null,
            lines: present(recipe.base),
            options,
            variants: [...recipe.variants.entries()].map(([optionId, lines]) => ({ optionId, cost: fromCents(recipeCents(lines)), lines: present(lines) })),
          };
        }),
      ),
    });
  }),
);

// Guarda la receta completa de un producto (o de una de sus variantes).
posRouter.put(
  '/businesses/:businessId/pos/recipes/:productId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, productId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = recipeSchema.parse(req.body);
    const optionId = data.optionId || null;
    const product = await prisma.menuProduct.findFirst({ where: { id: productId, businessId }, include: { modifierGroups: { include: { group: { include: { options: true } } } } } });
    if (!product) throw new HttpError(404, 'Producto no encontrado');
    if (optionId && !product.modifierGroups.some(({ group }) => group.options.some((option) => option.id === optionId))) {
      throw new HttpError(400, 'Esa opción no es de este producto');
    }
    const itemIds = [...new Set(data.lines.map((line) => line.itemId))];
    if (itemIds.length !== data.lines.length) throw new HttpError(400, 'Hay un insumo repetido en la receta');
    const owned = await prisma.item.count({ where: { id: { in: itemIds }, businessId } });
    if (owned !== itemIds.length) throw new HttpError(400, 'Algún insumo no es de este negocio');
    await prisma.$transaction([
      prisma.recipeLine.deleteMany({ where: { productId, optionId } }),
      prisma.recipeLine.createMany({ data: data.lines.map((line) => ({ productId, optionId, itemId: line.itemId, quantity: line.quantity })) }),
    ]);
    res.json({ ok: true });
  }),
);

posRouter.post(
  '/businesses/:businessId/pos/supplies',
  posAuth,
  handler(async (req, res) => {
    const { businessId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = supplySchema.parse(req.body);
    const item = await prisma.item.create({ data: { businessId, name: data.name, unit: data.unit, lastPrice: data.cost } });
    res.status(201).json({ ok: true, item: { id: item.id, name: item.name, unit: item.unit, cost: Number(item.lastPrice || 0) } });
  }),
);

// Cambia nombre, unidad o costo de un insumo; el costo nuevo queda en su historial.
posRouter.patch(
  '/businesses/:businessId/pos/supplies/:itemId',
  posAuth,
  handler(async (req, res) => {
    const { businessId, itemId } = req.params;
    await requireBusinessAccess(req.userId, businessId, setupRoles);
    const data = supplySchema.partial().refine((value) => Object.keys(value).length > 0, atLeastOne).parse(req.body);
    const current = await prisma.item.findFirst({ where: { id: itemId, businessId } });
    if (!current) throw new HttpError(404, 'Insumo no encontrado');
    const { cost, ...rest } = data;
    const changed = cost !== undefined && toCents(cost) !== toCents(current.lastPrice || 0);
    const [item] = await prisma.$transaction([
      prisma.item.update({ where: { id: itemId }, data: { ...rest, ...(cost !== undefined ? { lastPrice: cost } : {}) } }),
      ...(changed ? [prisma.itemPriceHistory.create({ data: { itemId, date: new Date(`${mexicoToday()}T00:00:00.000Z`), unitPrice: cost } })] : []),
    ]);
    res.json({ ok: true, item: { id: item.id, name: item.name, unit: item.unit, cost: Number(item.lastPrice || 0) } });
  }),
);

// ---------- Gastos de caja ----------

// Lo que se paga con efectivo de la caja durante el turno (hielo, gas, una
// compra de emergencia). Se guarda como gasto normal de Quadre, marcado como
// pagado de la caja, y el corte lo resta del efectivo esperado.
// Con proveedor elegido, el concepto y la categoría pueden quedar vacíos: se toman los suyos.
const cashExpenseSchema = z.object({
  concept: z.string().trim().max(120).optional(),
  amount: z.coerce.number().positive().max(1000000),
  categoryId: id.optional(),
  supplierId: id.optional(),
  notes: z.string().trim().max(300).optional(),
});
const supplierSchema = z.object({ name: z.string().trim().min(2).max(60), categoryId: id.nullable().optional() });
// Proveedores del negocio con la categoría en la que suele caer lo que se les compra.
const suppliersOf = (businessId) =>
  prisma.counterparty.findMany({ where: { businessId, type: 'SUPPLIER', active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, defaultCategoryId: true } })
    .then((rows) => rows.map((row) => ({ id: row.id, name: row.name, categoryId: row.defaultCategoryId })));
const mexicoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });

async function cashExpensesOf(location, date) {
  const [expenses, categories] = await Promise.all([
    prisma.expense.findMany({
      where: { locationId: location.id, paidFromCash: true, date: new Date(`${date}T00:00:00.000Z`) },
      orderBy: { createdAt: 'desc' },
      include: { category: { select: { name: true } }, counterparty: { select: { name: true } } },
    }),
    prisma.expenseCategory.findMany({ where: { businessId: location.businessId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const suppliers = await suppliersOf(location.businessId);
  const staffIds = [...new Set(expenses.map((expense) => expense.posStaffId).filter(Boolean))];
  const userIds = [...new Set(expenses.map((expense) => expense.createdById).filter(Boolean))];
  const [staff, users] = await Promise.all([
    staffIds.length ? prisma.employee.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
  ]);
  const nameOf = (expense) =>
    (staff.find((person) => person.id === expense.posStaffId) || users.find((person) => person.id === expense.createdById) || {}).name || null;
  return {
    date,
    total: fromCents(expenses.reduce((sum, expense) => sum + toCents(expense.amount), 0)),
    pending: fromCents(expenses.filter((expense) => !expense.shiftId).reduce((sum, expense) => sum + toCents(expense.amount), 0)),
    categories,
    suppliers,
    expenses: expenses.map((expense) => ({
      id: expense.id,
      concept: expense.concept,
      notes: expense.notes,
      amount: fromCents(toCents(expense.amount)),
      category: expense.category.name,
      supplier: expense.counterparty ? expense.counterparty.name : null,
      by: nameOf(expense),
      at: expense.createdAt,
      closed: Boolean(expense.shiftId),
    })),
  };
}

// Solo gerentes de piso (con su PIN) o la cuenta de gerente o superior.
async function requireCashAccess(req) {
  const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
  await requireAuthorizer(req, location, membership);
  return location;
}

posRouter.get(
  '/locations/:locationId/pos/cash-expenses',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    res.json({ ok: true, ...(await cashExpensesOf(location, mexicoToday())) });
  }),
);

// Histórico de gastos de caja entre dos fechas, para la administración.
posRouter.get(
  '/locations/:locationId/pos/cash-expenses/history',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    // Con un PIN puesto no se ve, aunque la tableta tenga abierta la cuenta del dueño.
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'El histórico de gastos se ve desde la cuenta de administración, sin PIN');
    const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
    const to = isDay(req.query.to) ? req.query.to : mexicoToday();
    const from = isDay(req.query.from) ? req.query.from : `${to.slice(0, 8)}01`;
    const start = new Date(`${from}T00:00:00.000Z`);
    const end = new Date(`${to}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) throw new HttpError(400, 'Fechas inválidas');
    if (end - start > 366 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'Elige un periodo de un año o menos');

    const expenses = await prisma.expense.findMany({
      where: { locationId: location.id, paidFromCash: true, date: { gte: start, lte: end } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { category: { select: { name: true } }, counterparty: { select: { name: true } } },
    });
    const staffIds = [...new Set(expenses.map((expense) => expense.posStaffId).filter(Boolean))];
    const userIds = [...new Set(expenses.map((expense) => expense.createdById).filter(Boolean))];
    const [staff, users] = await Promise.all([
      staffIds.length ? prisma.employee.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    const nameOf = (expense) =>
      (staff.find((person) => person.id === expense.posStaffId) || users.find((person) => person.id === expense.createdById) || {}).name || null;
    const categories = new Map();
    const days = new Map();
    let total = 0;
    expenses.forEach((expense) => {
      const cents = toCents(expense.amount);
      const day = expense.date.toISOString().slice(0, 10);
      total += cents;
      categories.set(expense.category.name, (categories.get(expense.category.name) || 0) + cents);
      days.set(day, (days.get(day) || 0) + cents);
    });
    res.json({
      ok: true,
      from,
      to,
      count: expenses.length,
      total: fromCents(total),
      byCategory: [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([name, cents]) => ({ name, total: fromCents(cents) })),
      byDay: [...days.entries()].map(([day, cents]) => ({ day, total: fromCents(cents) })),
      expenses: expenses.map((expense) => ({
        id: expense.id,
        day: expense.date.toISOString().slice(0, 10),
        concept: expense.concept,
        notes: expense.notes,
        amount: fromCents(toCents(expense.amount)),
        category: expense.category.name,
        supplier: expense.counterparty ? expense.counterparty.name : null,
        by: nameOf(expense),
        at: expense.createdAt,
        closed: Boolean(expense.shiftId),
      })),
    });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/cash-expenses',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const data = cashExpenseSchema.parse(req.body);
    const supplier = data.supplierId ? await prisma.counterparty.findFirst({ where: { id: data.supplierId, businessId: location.businessId, active: true } }) : null;
    if (data.supplierId && !supplier) throw new HttpError(400, 'Ese proveedor no es de este negocio');
    const concept = data.concept || (supplier ? supplier.name : '');
    if (concept.length < 2) throw new HttpError(400, 'Escribe en qué se gastó o elige el proveedor');
    // La categoría elegida manda; si no, la del proveedor; si tampoco, una general que se crea sola.
    const categoryId = data.categoryId || (supplier ? supplier.defaultCategoryId : null);
    const category = categoryId
      ? await prisma.expenseCategory.findFirst({ where: { id: categoryId, businessId: location.businessId } })
      : await prisma.expenseCategory.upsert({
          where: { businessId_name: { businessId: location.businessId, name: 'Gastos de caja' } },
          update: {},
          create: { businessId: location.businessId, name: 'Gastos de caja' },
        });
    if (!category) throw new HttpError(400, 'Esa categoría no es de este negocio');
    const staff = await staffFrom(req, location.businessId);
    const date = mexicoToday();
    await prisma.expense.create({
      data: {
        locationId: location.id,
        categoryId: category.id,
        counterpartyId: supplier ? supplier.id : null,
        date: new Date(`${date}T00:00:00.000Z`),
        concept,
        notes: data.notes || null,
        amount: fromCents(toCents(data.amount)),
        method: 'EFECTIVO',
        paidFromCash: true,
        source: 'MANUAL',
        createdById: accountId(req),
        posStaffId: staff ? staff.id : null,
      },
    });
    res.status(201).json({ ok: true, ...(await cashExpensesOf(location, date)) });
  }),
);

// Proveedores: nombre y categoría habitual, para capturar un gasto con dos toques.
posRouter.get(
  '/locations/:locationId/pos/suppliers',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    res.json({ ok: true, suppliers: await suppliersOf(location.businessId) });
  }),
);

posRouter.post(
  '/locations/:locationId/pos/suppliers',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const { name, categoryId } = supplierSchema.parse(req.body);
    if (categoryId && !(await prisma.expenseCategory.findFirst({ where: { id: categoryId, businessId: location.businessId } }))) throw new HttpError(400, 'Esa categoría no es de este negocio');
    const same = await prisma.counterparty.findFirst({ where: { businessId: location.businessId, name: { equals: name, mode: 'insensitive' } } });
    if (same && same.active) throw new HttpError(409, `Ya existe el proveedor ${same.name}`);
    // Uno que se había quitado se reactiva, para no perder sus gastos anteriores.
    if (same) await prisma.counterparty.update({ where: { id: same.id }, data: { active: true, name, defaultCategoryId: categoryId || null } });
    else await prisma.counterparty.create({ data: { businessId: location.businessId, name, type: 'SUPPLIER', defaultCategoryId: categoryId || null } });
    res.status(201).json({ ok: true, suppliers: await suppliersOf(location.businessId) });
  }),
);

posRouter.patch(
  '/locations/:locationId/pos/suppliers/:supplierId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const data = supplierSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
    const supplier = await prisma.counterparty.findFirst({ where: { id: req.params.supplierId, businessId: location.businessId } });
    if (!supplier) throw new HttpError(404, 'Proveedor no encontrado');
    if (data.categoryId && !(await prisma.expenseCategory.findFirst({ where: { id: data.categoryId, businessId: location.businessId } }))) throw new HttpError(400, 'Esa categoría no es de este negocio');
    if (data.name && data.name.toLowerCase() !== supplier.name.toLowerCase()) {
      const taken = await prisma.counterparty.findFirst({ where: { businessId: location.businessId, name: { equals: data.name, mode: 'insensitive' }, id: { not: supplier.id } } });
      if (taken) throw new HttpError(409, `Ya existe el proveedor ${taken.name}`);
    }
    await prisma.counterparty.update({
      where: { id: supplier.id },
      data: {
        ...(data.name ? { name: data.name } : {}),
        ...(data.categoryId !== undefined ? { defaultCategoryId: data.categoryId } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
      },
    });
    res.json({ ok: true, suppliers: await suppliersOf(location.businessId) });
  }),
);

// Se puede quitar un gasto mal capturado mientras no haya entrado a un corte.
posRouter.delete(
  '/locations/:locationId/pos/cash-expenses/:expenseId',
  posAuth,
  handler(async (req, res) => {
    const location = await requireCashAccess(req);
    const expense = await prisma.expense.findFirst({ where: { id: req.params.expenseId, locationId: location.id, paidFromCash: true, source: 'MANUAL' } });
    if (!expense) throw new HttpError(404, 'Gasto no encontrado');
    if (expense.shiftId) throw new HttpError(409, 'Ese gasto ya entró a un corte de caja; anula el corte para poder quitarlo');
    await prisma.expense.delete({ where: { id: expense.id } });
    res.json({ ok: true, ...(await cashExpensesOf(location, mexicoToday())) });
  }),
);

// Cambiar la categoría o el comentario de un gasto de caja ya registrado. Solo la administración.
posRouter.patch(
  '/locations/:locationId/pos/cash-expenses/:expenseId',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    const { categoryId, notes } = z
      .object({ categoryId: id.optional(), notes: z.string().trim().max(300).optional() })
      .refine((data) => data.categoryId !== undefined || data.notes !== undefined, { message: 'Debes enviar al menos un campo' })
      .parse(req.body);
    const expense = await prisma.expense.findFirst({ where: { id: req.params.expenseId, locationId: location.id, paidFromCash: true }, include: { category: { select: { name: true } } } });
    if (!expense) throw new HttpError(404, 'Gasto no encontrado');
    const category = categoryId ? await prisma.expenseCategory.findFirst({ where: { id: categoryId, businessId: location.businessId } }) : null;
    if (categoryId && !category) throw new HttpError(400, 'Esa categoría no es de este negocio');
    const updated = await prisma.expense.update({
      where: { id: expense.id },
      data: { ...(category ? { categoryId: category.id } : {}), ...(notes !== undefined ? { notes: notes || null } : {}) },
    });
    res.json({ ok: true, category: category ? category.name : expense.category.name, notes: updated.notes });
  }),
);

// ---------- Estadísticas por producto ----------

// Qué se vende, cuánto y cuándo, en un rango de fechas. Cuenta las cuentas
// cobradas según el día en que se abrieron, igual que las ventas del día.
posRouter.get(
  '/locations/:locationId/pos/product-sales',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const valid = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
    const from = valid(req.query.from) || today;
    const to = valid(req.query.to) || from;
    const first = mexicoDayRange(from);
    const last = mexicoDayRange(to);
    if (!first || !last || last.start < first.start) throw new HttpError(400, 'Rango de fechas inválido');
    const days = Math.round((last.end - first.start) / (24 * 60 * 60 * 1000));
    if (days > 366) throw new HttpError(400, 'El rango máximo es de un año');

    const orders = await prisma.posOrder.findMany({
      where: { locationId: location.id, status: 'PAGADA', openedAt: { gte: first.start, lt: last.end } },
      select: {
        openedAt: true,
        discount: true,
        guests: true,
        items: {
          where: { status: { not: 'CANCELADO' } },
          select: {
            name: true,
            quantity: true,
            unitPrice: true,
            productId: true,
            modifiers: { select: { name: true, priceDelta: true, optionId: true } },
            product: { select: { category: { select: { name: true } } } },
          },
        },
      },
    });

    // Costo de lo vendido, con las recetas y costos de insumos de hoy.
    const recipes = await recipesByProduct(location.businessId);
    const costOf = (item) => {
      const recipe = item.productId ? recipes.get(item.productId) : null;
      if (!recipe) return null;
      const variant = item.modifiers.map((modifier) => recipe.variants.get(modifier.optionId)).find(Boolean);
      const lines = variant || recipe.base;
      return lines.length ? recipeCents(lines) * item.quantity : null;
    };
    let costed = 0;
    let costedSales = 0;
    const products = new Map();
    const categories = new Map();
    const options = new Map();
    const hours = Array.from({ length: 24 }, () => ({ orders: 0, cents: 0 }));
    const weekdays = Array.from({ length: 7 }, () => ({ orders: 0, cents: 0 }));
    let gross = 0;
    let discounts = 0;
    let pieces = 0;
    let guests = 0;

    for (const order of orders) {
      let orderCents = 0;
      for (const item of order.items) {
        const cents = lineCents(item);
        const category = item.product && item.product.category ? item.product.category.name : 'Ya no está en el menú';
        const product = products.get(item.name) || { name: item.name, category, quantity: 0, cents: 0, cost: 0, costedCents: 0 };
        product.quantity += item.quantity;
        product.cents += cents;
        const cost = costOf(item);
        if (cost !== null) {
          product.cost += cost;
          product.costedCents += cents;
          costed += cost;
          costedSales += cents;
        }
        products.set(item.name, product);
        const group = categories.get(category) || { name: category, quantity: 0, cents: 0 };
        group.quantity += item.quantity;
        group.cents += cents;
        categories.set(category, group);
        for (const modifier of item.modifiers) {
          const option = options.get(modifier.name) || { name: modifier.name, quantity: 0, cents: 0 };
          option.quantity += item.quantity;
          option.cents += toCents(modifier.priceDelta) * item.quantity;
          options.set(modifier.name, option);
        }
        orderCents += cents;
        pieces += item.quantity;
      }
      const net = Math.max(0, orderCents - toCents(order.discount));
      gross += orderCents;
      discounts += orderCents - net;
      guests += order.guests;
      // Hora y día de la semana en el restaurante (misma hora fija que los cortes).
      const local = new Date(order.openedAt.getTime() - 6 * 60 * 60 * 1000);
      hours[local.getUTCHours()].orders += 1;
      hours[local.getUTCHours()].cents += net;
      weekdays[local.getUTCDay()].orders += 1;
      weekdays[local.getUTCDay()].cents += net;
    }

    const out = (row) => ({ name: row.name, ...(row.category ? { category: row.category } : {}), quantity: row.quantity, total: fromCents(row.cents) });
    const byMoney = (a, b) => b.cents - a.cents || b.quantity - a.quantity || a.name.localeCompare(b.name, 'es');
    res.json({
      ok: true,
      from,
      to,
      days,
      summary: {
        orders: orders.length,
        guests,
        pieces,
        gross: fromCents(gross),
        discounts: fromCents(discounts),
        total: fromCents(gross - discounts),
        averageTicket: fromCents(orders.length ? Math.round((gross - discounts) / orders.length) : 0),
      },
      // Costo y utilidad solo de lo que tiene receta. El food cost va sobre el precio sin IVA.
      costing: {
        cost: fromCents(costed),
        sales: fromCents(costedSales),
        foodCost: costedSales ? Number(((costed / (costedSales / VAT)) * 100).toFixed(1)) : null,
        coverage: gross ? Number(((costedSales / gross) * 100).toFixed(1)) : 0,
      },
      products: [...products.values()].sort(byMoney).map((row) => ({
        ...out(row),
        ...(row.costedCents ? { cost: fromCents(row.cost), profit: fromCents(Math.round(row.costedCents / VAT) - row.cost), foodCost: Number(((row.cost / (row.costedCents / VAT)) * 100).toFixed(1)) } : {}),
      })),
      categories: [...categories.values()].sort(byMoney).map(out),
      options: [...options.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es')).slice(0, 40).map(out),
      hours: hours.map((slot, hourOfDay) => ({ hour: hourOfDay, orders: slot.orders, total: fromCents(slot.cents) })).filter((slot) => slot.orders > 0),
      weekdays: weekdays.map((slot, weekday) => ({ weekday, orders: slot.orders, total: fromCents(slot.cents) })),
    });
  }),
);

// ---------- Ventas del día ----------

// México ya no cambia de horario: el día de la sucursal va de 00:00 a 24:00 en UTC-6.
// Día de la semana en el restaurante (0 domingo … 6 sábado), con la misma hora fija que los cortes.
function mexicoWeekday(now = new Date()) {
  return new Date(now.getTime() - 6 * 60 * 60 * 1000).getUTCDay();
}
const weekdayNames = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
const mexicoDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const isSoldOut = (product) => Boolean(product.soldOutOn && product.soldOutOn.toISOString().slice(0, 10) === mexicoDate());
const soldToday = (product) => !product.days || product.days.length === 0 || product.days.includes(mexicoWeekday());

function mexicoDayRange(dateString) {
  const start = new Date(`${dateString}T00:00:00.000-06:00`);
  if (Number.isNaN(start.getTime())) return null;
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

// ---------- Reparto de propinas ----------
// Cada mesero se queda sus propinas y entrega un porcentaje a barra y cocina.
// El porcentaje depende del día: de domingo (0) a sábado (6).
const defaultTipShare = [15, 15, 10, 10, 10, 10, 15];
// Se guarda como lista (sobre las propinas) o como { base, days }. La base dice sobre qué
// se aplica el porcentaje: las propinas del mesero o su venta.
const tipBases = ['PROPINAS', 'VENTA'];
function tipBaseOf(location) {
  const saved = location.posTipShare;
  return saved && !Array.isArray(saved) && tipBases.includes(saved.base) ? saved.base : 'PROPINAS';
}
function tipShareOf(location) {
  const stored = location.posTipShare;
  const saved = Array.isArray(stored) ? stored : stored && Array.isArray(stored.days) ? stored.days : [];
  return defaultTipShare.map((fallback, day) => (typeof saved[day] === 'number' && Number.isFinite(saved[day]) && saved[day] >= 0 && saved[day] <= 100 ? saved[day] : fallback));
}
// Lo que toca entregar de un día: el porcentaje sobre la venta o sobre las propinas, según la base.
const tipDueOf = (location, salesCents, tipCents, pct) => tipCut(tipBaseOf(location) === 'VENTA' ? salesCents : tipCents, pct);
// Día de la semana, en hora de México, de una fecha "AAAA-MM-DD".
const weekdayOf = (date) => new Date(`${date}T12:00:00.000-06:00`).getUTCDay();
const tipCut = (tipCents, pct) => Math.round((tipCents * pct) / 100);

posRouter.get(
  '/locations/:locationId/pos/tip-share',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    res.json({ ok: true, base: tipBaseOf(location), days: tipShareOf(location), today: tipShareOf(location)[weekdayOf(mexicoToday())] });
  }),
);

posRouter.put(
  '/locations/:locationId/pos/tip-share',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se cambia desde la cuenta de administración, sin PIN');
    const input = z.object({ days: z.array(z.coerce.number().min(0).max(100)).length(7), base: z.enum(tipBases).optional() }).parse(req.body);
    const days = input.days.map((value) => Math.round(value * 100) / 100);
    const base = input.base || tipBaseOf(location);
    await prisma.location.update({ where: { id: location.id }, data: { posTipShare: { base, days } } });
    await audit(req, location, 'REPARTO_PROPINAS', `Parte para barra y cocina, sobre ${base === 'VENTA' ? 'la venta' : 'las propinas'} de cada mesero, de domingo a sábado: ${days.map((value) => `${value}%`).join(', ')}`);
    res.json({ ok: true, base, days });
  }),
);

// Anota cuánto entregó un mesero ese día. Con 0 se borra el registro.
posRouter.put(
  '/locations/:locationId/pos/tip-handover',
  posAuth,
  handler(async (req, res) => {
    const { location, membership } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await requireAuthorizer(req, location, membership);
    const data = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), waiter: z.string().trim().min(1).max(80), amount: z.coerce.number().min(0).max(100000) }).parse(req.body);
    if (!mexicoDayRange(data.date)) throw new HttpError(400, 'Fecha inválida');
    const key = { locationId_day_waiter: { locationId: location.id, day: data.date, waiter: data.waiter } };
    const by = await actorName(req, staff);
    if (toCents(data.amount) === 0) await prisma.posTipHandover.deleteMany({ where: { locationId: location.id, day: data.date, waiter: data.waiter } });
    else await prisma.posTipHandover.upsert({ where: key, create: { locationId: location.id, day: data.date, waiter: data.waiter, amount: fromCents(toCents(data.amount)), byName: by }, update: { amount: fromCents(toCents(data.amount)), byName: by } });
    await audit(req, location, 'PROPINA_ENTREGADA', `${data.waiter} entregó ${fromCents(toCents(data.amount))} a barra y cocina, del día ${data.date}`, { amount: fromCents(toCents(data.amount)) });
    res.json({ ok: true, waiter: data.waiter, delivered: fromCents(toCents(data.amount)), by });
  }),
);

// Venta de cada mesero entre dos fechas: lo que cobró, sus cuentas, su ticket y sus propinas, con el detalle por día.
// Cuenta las cuentas pagadas en el día en que se abrieron, igual que el reporte del día; no entran las cuentas de empleados ni de la casa.
posRouter.get(
  '/locations/:locationId/pos/waiter-sales',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Las ventas por mesero se ven desde la cuenta de administración, sin PIN');
    const pick = (value, fallback) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback);
    const to = pick(req.query.to, mexicoToday());
    const from = pick(req.query.from, to);
    const start = mexicoDayRange(from);
    const end = mexicoDayRange(to);
    if (!start || !end || end.start < start.start) throw new HttpError(400, 'Fechas inválidas');
    if (end.end - start.start > 93 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'Elige un periodo de hasta tres meses');
    const [orders, notes] = await Promise.all([
      prisma.posOrder.findMany({
        where: { locationId: location.id, status: 'PAGADA', type: { notIn: tabTypes }, openedAt: { gte: start.start, lt: end.end } },
        select: { openedAt: true, total: true, discount: true, staff: { select: { name: true } }, openedBy: { select: { name: true } }, payments: { select: { tip: true, method: true } } },
      }),
      prisma.posTipHandover.findMany({ where: { locationId: location.id, day: { gte: from, lte: to } } }),
    ]);
    const share = tipShareOf(location);
    const empty = () => ({ sales: 0, orders: 0, tips: 0, tipsNotCash: 0, discounts: 0, due: 0, delivered: 0 });
    const waiters = new Map();
    const dayOf = (waiter, day) => {
      if (!waiters.has(waiter)) waiters.set(waiter, { name: waiter, days: new Map() });
      const days = waiters.get(waiter).days;
      if (!days.has(day)) days.set(day, { day, ...empty() });
      return days.get(day);
    };
    orders.forEach((order) => {
      const day = new Date(new Date(order.openedAt).getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const row = dayOf(order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : 'Sin mesero', day);
      row.sales += toCents(order.total);
      row.orders += 1;
      row.discounts += toCents(order.discount);
      row.tips += order.payments.reduce((sum, payment) => sum + toCents(payment.tip), 0);
      row.tipsNotCash += order.payments.filter((payment) => payment.method !== 'EFECTIVO').reduce((sum, payment) => sum + toCents(payment.tip), 0);
    });
    notes.forEach((note) => {
      dayOf(note.waiter, note.day).delivered = toCents(note.amount);
    });
    const keys = ['sales', 'orders', 'tips', 'tipsNotCash', 'discounts', 'due', 'delivered'];
    const add = (target, row) => keys.forEach((key) => { target[key] += row[key]; });
    const shape = (row) => ({ sales: fromCents(row.sales), orders: row.orders, averageTicket: fromCents(row.orders ? Math.round(row.sales / row.orders) : 0), tips: fromCents(row.tips), tipsNotCash: fromCents(row.tipsNotCash), discounts: fromCents(row.discounts), tipDue: fromCents(row.due), tipDelivered: fromCents(row.delivered) });
    const totals = empty();
    const list = [...waiters.values()].map((waiter) => {
      const sum = empty();
      const days = [...waiter.days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
      // Lo que toca entregar se calcula día por día, con el porcentaje de ese día de la semana.
      days.forEach((row) => { row.due = tipDueOf(location, row.sales, row.tips, share[weekdayOf(row.day)]); add(sum, row); });
      add(totals, sum);
      return { name: waiter.name, cents: sum.sales, worked: days.filter((row) => row.orders > 0).length, ...shape(sum), days: days.map((row) => ({ day: row.day, ...shape(row) })) };
    });
    res.json({
      ok: true,
      from,
      to,
      tipBase: tipBaseOf(location),
      totals: shape(totals),
      waiters: list.sort((a, b) => b.cents - a.cents).map(({ cents, ...row }) => ({ ...row, share: totals.sales > 0 ? Math.round((cents / totals.sales) * 1000) / 10 : 0 })),
    });
  }),
);

// Registro de propinas entre dos fechas: lo que tocaba entregar y lo anotado, por mesero.
posRouter.get(
  '/locations/:locationId/pos/tip-log',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'El registro de propinas se ve desde la cuenta de administración, sin PIN');
    const pick = (value, fallback) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback);
    const to = pick(req.query.to, mexicoToday());
    const from = pick(req.query.from, to);
    const start = mexicoDayRange(from);
    const end = mexicoDayRange(to);
    if (!start || !end || end.start < start.start) throw new HttpError(400, 'Fechas inválidas');
    if (end.end - start.start > 93 * 24 * 60 * 60 * 1000) throw new HttpError(400, 'Elige un periodo de hasta tres meses');
    const [orders, notes] = await Promise.all([
      prisma.posOrder.findMany({
        where: { locationId: location.id, status: 'PAGADA', type: { notIn: tabTypes }, openedAt: { gte: start.start, lt: end.end } },
        select: { openedAt: true, total: true, staff: { select: { name: true } }, openedBy: { select: { name: true } }, payments: { select: { tip: true } } },
      }),
      prisma.posTipHandover.findMany({ where: { locationId: location.id, day: { gte: from, lte: to } } }),
    ]);
    const share = tipShareOf(location);
    const rows = new Map();
    const rowOf = (day, waiter) => {
      const key = `${day}|${waiter}`;
      if (!rows.has(key)) rows.set(key, { day, waiter, sales: 0, tips: 0, due: 0, delivered: 0, by: null, percent: share[weekdayOf(day)] });
      return rows.get(key);
    };
    orders.forEach((order) => {
      const day = new Date(new Date(order.openedAt).getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const row = rowOf(day, order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : 'Sin mesero');
      row.tips += order.payments.reduce((sum, payment) => sum + toCents(payment.tip), 0);
      row.sales += toCents(order.total);
    });
    notes.forEach((note) => {
      const row = rowOf(note.day, note.waiter);
      row.delivered = toCents(note.amount);
      row.by = note.byName;
    });
    const list = [...rows.values()].map((row) => ({ ...row, due: tipDueOf(location, row.sales, row.tips, row.percent) })).sort((a, b) => (a.day === b.day ? a.waiter.localeCompare(b.waiter) : a.day < b.day ? 1 : -1));
    const sum = (key) => list.reduce((total, row) => total + row[key], 0);
    const byWaiter = new Map();
    list.forEach((row) => {
      const total = byWaiter.get(row.waiter) || { waiter: row.waiter, days: 0, sales: 0, tips: 0, due: 0, delivered: 0 };
      total.days += 1;
      total.sales += row.sales;
      total.tips += row.tips;
      total.due += row.due;
      total.delivered += row.delivered;
      byWaiter.set(row.waiter, total);
    });
    const money4 = (row) => ({ ...row, sales: fromCents(row.sales), tips: fromCents(row.tips), due: fromCents(row.due), delivered: fromCents(row.delivered), difference: fromCents(row.delivered - row.due) });
    res.json({
      ok: true,
      from,
      to,
      tipBase: tipBaseOf(location),
      totals: { sales: fromCents(sum('sales')), tips: fromCents(sum('tips')), due: fromCents(sum('due')), delivered: fromCents(sum('delivered')), difference: fromCents(sum('delivered') - sum('due')) },
      byWaiter: [...byWaiter.values()].sort((a, b) => b.tips - a.tips).map(money4),
      rows: list.map(money4),
    });
  }),
);

// Reporte del día para la administración: cómo va contra la semana pasada,
// a qué hora se vende, cómo le fue a cada mesero y qué tan rápido sale cocina.
posRouter.get(
  '/locations/:locationId/pos/report',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Los reportes se ven desde la cuenta de administración, sin PIN');
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : mexicoToday();
    const range = mexicoDayRange(date);
    if (!range) throw new HttpError(400, 'Fecha inválida');
    const week = 7 * 24 * 60 * 60 * 1000;
    const [orders, before, stations] = await Promise.all([
      prisma.posOrder.findMany({
        where: { locationId: location.id, openedAt: { gte: range.start, lt: range.end } },
        include: { staff: { select: { name: true } }, openedBy: { select: { name: true } }, items: { include: { modifiers: true } }, payments: true },
      }),
      prisma.posOrder.findMany({
        where: { locationId: location.id, status: 'PAGADA', openedAt: { gte: new Date(range.start.getTime() - week), lt: new Date(range.end.getTime() - week) } },
        select: { total: true, openedAt: true },
      }),
      prisma.posStation.findMany({ where: { locationId: location.id }, select: { id: true, name: true, lateAfterMin: true } }),
    ]);
    const minutesBetween = (from, to) => (new Date(to).getTime() - new Date(from).getTime()) / 60000;
    const average = (list) => (list.length ? Math.round((list.reduce((sum, value) => sum + value, 0) / list.length) * 10) / 10 : null);
    const mexicoHour = (value) => (new Date(value).getUTCHours() + 18) % 24;

    const paid = orders.filter((order) => order.status === 'PAGADA');
    const totalCents = paid.reduce((sum, order) => sum + toCents(order.total), 0);
    const tipCents = paid.reduce((sum, order) => sum + order.payments.reduce((inner, payment) => inner + toCents(payment.tip), 0), 0);
    // Lo que se dio como descuento o cortesía; las cuentas de empleado y comunes llevan su regla aparte.
    const discountCents = paid.filter((order) => !isTab(order)).reduce((sum, order) => sum + toCents(order.discount), 0);
    const lostItems = orders.flatMap((order) => order.items.filter((item) => item.status === 'CANCELADO' && item.sentAt));
    const beforeCents = before.reduce((sum, order) => sum + toCents(order.total), 0);

    const hours = new Map();
    paid.forEach((order) => {
      const hour = mexicoHour(order.openedAt);
      const slot = hours.get(hour) || { hour, total: 0, orders: 0, before: 0 };
      slot.total += toCents(order.total);
      slot.orders += 1;
      hours.set(hour, slot);
    });
    before.forEach((order) => {
      const hour = mexicoHour(order.openedAt);
      const slot = hours.get(hour) || { hour, total: 0, orders: 0, before: 0 };
      slot.before += toCents(order.total);
      hours.set(hour, slot);
    });

    const sharePct = tipShareOf(location)[weekdayOf(date)];
    const handed = new Map((await prisma.posTipHandover.findMany({ where: { locationId: location.id, day: date } })).map((note) => [note.waiter, note]));
    const waiters = new Map();
    orders.forEach((order) => {
      if (isTab(order)) return;
      const name = order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : 'Sin mesero';
      const row = waiters.get(name) || { name, sales: 0, orders: 0, tips: 0, tipsNotCash: 0, discounts: 0, cancelled: 0, cancelledAmount: 0, waits: [] };
      if (order.status === 'PAGADA') {
        row.sales += toCents(order.total);
        row.orders += 1;
        row.tips += order.payments.reduce((sum, payment) => sum + toCents(payment.tip), 0);
        // Propina que no entró en efectivo: la tiene el restaurante y hay que dársela al mesero.
        row.tipsNotCash += order.payments.filter((payment) => payment.method !== 'EFECTIVO').reduce((sum, payment) => sum + toCents(payment.tip), 0);
        row.discounts += toCents(order.discount);
      }
      order.items.forEach((item) => {
        if (item.status === 'CANCELADO' && item.sentAt) {
          row.cancelled += 1;
          row.cancelledAmount += lineCents(item);
        }
        if (item.readyAt && item.deliveredAt) row.waits.push(minutesBetween(item.readyAt, item.deliveredAt));
      });
      waiters.set(name, row);
    });

    // Cocina y barra: del envío a "listo". Solo cuenta lo que sí marcaron listo.
    const made = orders.flatMap((order) => order.items.filter((item) => item.status !== 'CANCELADO' && item.sentAt && item.readyAt && item.stationId));
    const byStation = stations
      .map((station) => {
        const own = made.filter((item) => item.stationId === station.id);
        const times = own.map((item) => minutesBetween(item.sentAt, item.readyAt));
        return { name: station.name, items: own.length, averageMinutes: average(times), late: times.filter((minutes) => minutes >= station.lateAfterMin).length, lateAfter: station.lateAfterMin };
      })
      .filter((station) => station.items > 0);
    const products = new Map();
    made.forEach((item) => {
      const row = products.get(item.name) || { name: item.name, times: [] };
      row.times.push(minutesBetween(item.sentAt, item.readyAt));
      products.set(item.name, row);
    });
    const slowest = [...products.values()]
      .map((row) => ({ name: row.name, items: row.times.length, averageMinutes: average(row.times) }))
      .sort((a, b) => b.averageMinutes - a.averageMinutes)
      .slice(0, 8);
    const allWaits = [...waiters.values()].flatMap((row) => row.waits);

    res.json({
      ok: true,
      date,
      summary: {
        total: fromCents(totalCents),
        orders: paid.length,
        averageTicket: fromCents(paid.length ? Math.round(totalCents / paid.length) : 0),
        tips: fromCents(tipCents),
        discounts: fromCents(discountCents),
        cancelledItems: lostItems.length,
        cancelledAmount: fromCents(lostItems.reduce((sum, item) => sum + lineCents(item), 0)),
        cancelledOrders: orders.filter((order) => order.status === 'CANCELADA').length,
        open: orders.filter((order) => openOrderStatuses.includes(order.status)).length,
      },
      lastWeek: { total: fromCents(beforeCents), orders: before.length, change: beforeCents > 0 ? Math.round(((totalCents - beforeCents) / beforeCents) * 1000) / 10 : null },
      byHour: [...hours.values()].sort((a, b) => a.hour - b.hour).map((slot) => ({ hour: slot.hour, total: fromCents(slot.total), orders: slot.orders, lastWeek: fromCents(slot.before) })),
      byWaiter: [...waiters.values()]
        .sort((a, b) => b.sales - a.sales)
        .map((row) => ({ name: row.name, sales: fromCents(row.sales), orders: row.orders, averageTicket: fromCents(row.orders ? Math.round(row.sales / row.orders) : 0), tips: fromCents(row.tips), tipsNotCash: fromCents(row.tipsNotCash), tipShare: fromCents(tipDueOf(location, row.sales, row.tips, sharePct)), tipKeeps: fromCents(row.tips - tipDueOf(location, row.sales, row.tips, sharePct)), tipDelivered: fromCents(handed.has(row.name) ? toCents(handed.get(row.name).amount) : 0), tipDeliveredBy: handed.has(row.name) ? handed.get(row.name).byName : null, discounts: fromCents(row.discounts), cancelled: row.cancelled, cancelledAmount: fromCents(row.cancelledAmount), deliveryMinutes: average(row.waits), delivered: row.waits.length })),
      tipShare: { percent: sharePct, base: tipBaseOf(location), pool: fromCents([...waiters.values()].reduce((sum, row) => sum + tipDueOf(location, row.sales, row.tips, sharePct), 0)) },
      kitchen: { byStation, slowest, deliveryMinutes: average(allWaits), delivered: allWaits.length },
    });
  }),
);

// Borrador del corte: lo cobrado ese día que todavía no entra a ningún cierre,
// agrupado como lo pide el cierre de turno (canal y forma de pago).
posRouter.get(
  '/locations/:locationId/pos/closing-draft',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : today;
    const range = mexicoDayRange(date);
    if (!range) throw new HttpError(400, 'Fecha inválida');

    const inDay = { locationId: location.id, openedAt: { gte: range.start, lt: range.end } };
    const [orders, stillOpen, alreadyClosed] = await Promise.all([
      prisma.posOrder.findMany({ where: { ...inDay, status: 'PAGADA', shiftId: null }, include: { payments: true } }),
      prisma.posOrder.count({ where: { ...inDay, status: { in: openOrderStatuses } } }),
      prisma.posOrder.count({ where: { ...inDay, status: 'PAGADA', shiftId: { not: null } } }),
    ]);

    const lines = new Map();
    let tips = 0;
    orders.forEach((order) => {
      order.payments.forEach((payment) => {
        const key = `${order.channel}|${payment.method}`;
        const line = lines.get(key) || { channel: order.channel, method: payment.method, gross: 0 };
        line.gross += toCents(payment.amount);
        lines.set(key, line);
        tips += toCents(payment.tip);
      });
    });

    res.json({
      ok: true,
      date,
      ticketCount: orders.length,
      tips: fromCents(tips),
      stillOpen,
      alreadyClosed,
      lines: [...lines.values()].map((line) => ({ channel: line.channel, method: line.method, gross: Number(fromCents(line.gross)) })),
      // Gastos pagados con efectivo de la caja ese día que aún no entran a un corte.
      cashExpenses: Number(
        (await prisma.expense.aggregate({ where: { locationId: location.id, paidFromCash: true, shiftId: null, date: new Date(`${date}T00:00:00.000Z`) }, _sum: { amount: true } }))._sum.amount || 0,
      ),
    });
  }),
);

// Lo que lleva vendido hoy quien entró con su PIN: solo sus cuentas.
posRouter.get(
  '/locations/:locationId/pos/my-sales',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId);
    const staff = await staffFrom(req, location.businessId);
    if (!staff) throw new HttpError(403, 'Entra con tu PIN para ver tus ventas');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const range = mexicoDayRange(today);

    const orders = await prisma.posOrder.findMany({
      where: { locationId: location.id, staffId: staff.id, status: { not: 'CANCELADA' }, openedAt: { gte: range.start, lt: range.end } },
      orderBy: { openedAt: 'desc' },
      include: { table: { select: { name: true } }, items: { include: { modifiers: true } }, payments: true },
    });

    const totals = { sales: 0, total: 0, tips: 0, open: 0, openTotal: 0, counted: 0 };
    const rows = orders.map((order) => {
      const paid = order.status === 'PAGADA';
      const tips = order.payments.reduce((sum, payment) => sum + toCents(payment.tip), 0);
      const total = paid ? toCents(order.total) : Math.max(0, orderSubtotalCents(order.items) - toCents(order.discount));
      if (paid) {
        totals.sales += 1;
        totals.total += total;
        totals.tips += tips;
        // Para el reparto no cuentan las cuentas de empleados ni de la casa, igual que en los reportes.
        if (!tabTypes.includes(order.type)) totals.counted += total;
      } else {
        totals.open += 1;
        totals.openTotal += total;
      }
      return { id: order.id, folio: order.folio, paid, table: order.table ? order.table.name : null, total: fromCents(total), tips: fromCents(tips) };
    });

    res.json({
      ok: true,
      name: staff.name,
      sales: totals.sales,
      total: fromCents(totals.total),
      tips: fromCents(totals.tips),
      // Lo que le toca entregar hoy a barra y cocina.
      tipSharePct: tipShareOf(location)[weekdayOf(mexicoToday())],
      tipShareBase: tipBaseOf(location),
      tipShareOn: fromCents(totals.counted),
      tipShare: fromCents(tipDueOf(location, totals.counted, totals.tips, tipShareOf(location)[weekdayOf(mexicoToday())])),
      open: totals.open,
      openTotal: fromCents(totals.openTotal),
      orders: rows,
    });
  }),
);

posRouter.get(
  '/locations/:locationId/pos/sales',
  posAuth,
  handler(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : today;
    const range = mexicoDayRange(date);
    if (!range) throw new HttpError(400, 'Fecha inválida');

    // Una venta pertenece al día en que se abrió la cuenta.
    const orders = await prisma.posOrder.findMany({
      where: { locationId: location.id, openedAt: { gte: range.start, lt: range.end } },
      orderBy: { openedAt: 'desc' },
      include: {
        table: { select: { name: true } },
        openedBy: { select: { name: true } },
        staff: { select: { name: true } },
        items: {
          include: { modifiers: true, cancelledBy: { select: { name: true } }, cancelledByStaff: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        },
        payments: true,
      },
    });
    const rejectedWeb = await prisma.posWebOrder.findMany({
      where: { locationId: location.id, status: 'RECHAZADO', createdAt: { gte: range.start, lt: range.end } },
    });

    // Alertas del día: lo que conviene revisar para tener control.
    const alerts = [];
    const whoCancelled = (item) => (item.cancelledByStaff ? item.cancelledByStaff.name : item.cancelledBy ? item.cancelledBy.name : null);
    orders.forEach((order) => {
      const base = {
        orderId: order.id,
        folio: order.folio,
        place: placeName(order) || `Cuenta ${order.folio}`,
        waiter: order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : null,
      };
      const cancelled = order.items.filter((item) => item.status === 'CANCELADO');
      const cents = (items) => items.reduce((sum, item) => sum + lineCents(item), 0);
      const list = (items) => items.map((item) => `${item.quantity} ${item.name}`).join(', ');
      if (order.status === 'CANCELADA') {
        alerts.push({ ...base, kind: 'CUENTA_CANCELADA', at: order.cancelledAt || order.openedAt, by: order.cancelledByName || cancelled.map(whoCancelled).find(Boolean) || null, reason: order.cancelReason, amount: fromCents(cents(order.items)), detail: list(order.items) });
        return;
      }
      if (order.items.length > 0 && cancelled.length === order.items.length) {
        const last = cancelled.reduce((latest, item) => (item.cancelledAt > latest ? item.cancelledAt : latest), cancelled[0].cancelledAt);
        alerts.push({ ...base, kind: 'TODO_CANCELADO', at: last || order.openedAt, by: [...new Set(cancelled.map(whoCancelled).filter(Boolean))].join(', ') || null, reason: [...new Set(cancelled.map((item) => item.cancelReason).filter(Boolean))].join('; ') || null, amount: fromCents(cents(cancelled)), detail: list(cancelled) });
      } else {
        // Lo que se quita antes de mandarlo a cocina es una corrección, no una alerta.
        cancelled.filter((item) => item.sentAt).forEach((item) => {
          alerts.push({ ...base, kind: 'PRODUCTO_CANCELADO', at: item.cancelledAt || order.openedAt, by: whoCancelled(item), reason: item.cancelReason, amount: fromCents(lineCents(item)), detail: `${item.quantity} ${item.name}` });
        });
      }
      if (order.houseAccount && order.status === 'PAGADA' && toCents(order.discount) > 0) {
        alerts.push({ ...base, kind: 'CUENTA_DE_LA_CASA', at: order.closedAt || order.openedAt, by: null, reason: null, amount: fromCents(toCents(order.discount)), detail: `Consumo sin cobro: ${order.items.filter((item) => item.status !== 'CANCELADO').map((item) => `${item.quantity} ${item.name}`).join(', ')}` });
      }
      if (toCents(order.discount) > 0 && !isTab(order)) {
        alerts.push({ ...base, kind: order.discountKind === 'CORTESIA' ? 'CORTESIA' : 'DESCUENTO', at: order.closedAt || order.openedAt, by: order.discountByName || null, reason: order.discountReason || null, amount: fromCents(toCents(order.discount)), detail: `Sobre un consumo de $${fromCents(orderSubtotalCents(order.items))}` });
      }
    });
    rejectedWeb.forEach((web) => {
      alerts.push({ orderId: null, folio: null, place: `Pedido web ${web.code}`, waiter: null, kind: 'PEDIDO_WEB_RECHAZADO', at: web.decidedAt || web.createdAt, by: null, reason: null, amount: fromCents(toCents(web.total)), detail: `A nombre de ${web.customerName}` });
    });
    // Cuentas de empleado con consumo de semanas pasadas sin pagar: ya van a precio completo.
    if (range.start <= new Date() && new Date() < range.end) {
      const staffTabs = await prisma.posOrder.findMany({
        where: { locationId: location.id, type: { in: tabTypes }, status: { in: openOrderStatuses } },
        include: { items: { include: { modifiers: true } }, staff: { select: { name: true } } },
      });
      staffTabs.forEach((order) => {
        const deal = employeeDeal(order.items, new Date(), order.houseAccount, tabPctOf(order));
        if (deal.lateCents > 0) {
          alerts.push({ orderId: null, folio: order.folio, place: placeName(order), waiter: null, kind: 'EMPLEADO_VENCIDO', at: mexicoWeekStart(), by: null, reason: null, amount: fromCents(deal.lateCents), detail: 'Consumo de semanas anteriores sin pagar; ya se cobra a precio completo' });
        }
      });
    }

    // Turnos abiertos ese día, con su arqueo.
    const turns = await prisma.posTurn.findMany({ where: { locationId: location.id, openedAt: { gte: range.start, lt: range.end } }, orderBy: { openedAt: 'asc' } });
    turns.forEach((turn) => {
      if (turn.closedAt && Math.abs(toCents(turn.difference)) >= 100) {
        const short = toCents(turn.difference) < 0;
        alerts.push({ orderId: null, folio: null, place: 'Cierre de turno', waiter: null, kind: short ? 'FALTANTE_CAJA' : 'SOBRANTE_CAJA', at: turn.closedAt, by: turn.closedByName, reason: turn.notes, amount: fromCents(Math.abs(toCents(turn.difference))), detail: `Debía haber $${money2(turn.expectedCash)} y se contaron $${money2(turn.countedCash)}` });
      }
    });
    alerts.sort((a, b) => new Date(b.at) - new Date(a.at));

    const methods = new Map();
    const waiters = new Map();
    const totals = { sales: 0, total: 0, guests: 0, tips: 0, discounts: 0, open: 0, openTotal: 0, cancelled: 0 };
    const rows = orders.map((order) => {
      const tips = order.payments.reduce((sum, payment) => sum + toCents(payment.tip), 0);
      const waiter = order.staff ? order.staff.name : order.openedBy ? order.openedBy.name : null;
      const total =
        order.status === 'PAGADA' ? toCents(order.total) : Math.max(0, orderSubtotalCents(order.items) - toCents(order.discount));
      if (order.status === 'PAGADA') {
        totals.sales += 1;
        totals.total += total;
        totals.guests += order.guests;
        totals.tips += tips;
        totals.discounts += toCents(order.discount);
        const byWaiter = waiters.get(waiter || 'Sin asignar') || { name: waiter || 'Sin asignar', sales: 0, total: 0, tips: 0 };
        byWaiter.sales += 1;
        byWaiter.total += total;
        byWaiter.tips += tips;
        waiters.set(byWaiter.name, byWaiter);
        order.payments.forEach((payment) => {
          const entry = methods.get(payment.method) || { method: payment.method, amount: 0, tips: 0 };
          entry.amount += toCents(payment.amount);
          entry.tips += toCents(payment.tip);
          methods.set(payment.method, entry);
        });
      } else if (order.status === 'CANCELADA') {
        totals.cancelled += 1;
      } else {
        totals.open += 1;
        totals.openTotal += total;
      }
      return {
        id: order.id,
        folio: order.folio,
        status: order.status,
        table: order.table ? order.table.name : null,
        waiter,
        guests: order.guests,
        openedAt: order.openedAt,
        closedAt: order.closedAt,
        total: fromCents(total),
        tips: fromCents(tips),
      };
    });

    res.json({
      ok: true,
      date,
      summary: {
        sales: totals.sales,
        total: fromCents(totals.total),
        averageTicket: fromCents(totals.sales ? Math.round(totals.total / totals.sales) : 0),
        guests: totals.guests,
        averagePerGuest: fromCents(totals.guests ? Math.round(totals.total / totals.guests) : 0),
        tips: fromCents(totals.tips),
        discounts: fromCents(totals.discounts),
        open: totals.open,
        openTotal: fromCents(totals.openTotal),
        cancelled: totals.cancelled,
      },
      byMethod: [...methods.values()].map((entry) => ({ method: entry.method, amount: fromCents(entry.amount), tips: fromCents(entry.tips) })),
      byWaiter: [...waiters.values()]
        .sort((a, b) => b.total - a.total)
        .map((entry) => ({ name: entry.name, sales: entry.sales, total: fromCents(entry.total), tips: fromCents(entry.tips) })),
      orders: rows,
      alerts,
      turns: turns.map(presentTurn),
    });
  }),
);

posRouter.post(
  '/pos/orders/:orderId/cancel',
  posAuth,
  handler(async (req, res) => {
    const { reason } = cancelSchema.parse(req.body);
    const { order, location, membership } = await requireOrderAccess(req.userId, req.params.orderId);
    const authorizer = await requireAuthorizer(req, location, membership);
    if (!openOrderStatuses.includes(order.status)) throw new HttpError(409, 'La orden ya está cerrada');
    if ((await prisma.posPayment.count({ where: { orderId: order.id } })) > 0) {
      throw new HttpError(409, 'Esta cuenta ya tiene pagos; no se puede cancelar completa');
    }
    // Queda el nombre de quien la canceló, aunque la cuenta no tuviera productos.
    const account = authorizer || !accountId(req) ? null : await prisma.user.findUnique({ where: { id: accountId(req) }, select: { name: true } });
    const cancelledByName = authorizer ? authorizer.name : account ? account.name : null;
    const cancelledAt = new Date();
    // Al cancelar la orden también se cancela lo que siga pendiente, para que
    // no se quede como comanda fantasma en los monitores.
    const [, updated] = await prisma.$transaction([
      prisma.posOrderItem.updateMany({
        where: { orderId: order.id, status: { in: ['CAPTURADO', 'ENVIADO', 'LISTO'] } },
        data: { status: 'CANCELADO', cancelledAt, cancelledById: accountId(req), cancelledByStaffId: authorizer ? authorizer.id : null, cancelReason: reason },
      }),
      prisma.posOrder.update({
        where: { id: order.id },
        data: { status: 'CANCELADA', cancelledAt, cancelReason: reason, cancelledByName },
        include: orderInclude,
      }),
    ]);
    res.json({ ok: true, order: updated });
  }),
);

module.exports = { posRouter, surveyDigest, turnDigest, HttpError, handler, posAuth, requireLocationAccess, staffFrom, audit, setupRoles, managerRoles, recipesByProduct, requireBusinessAccess, mexicoDayRange, createWebOrder, webLimiter, isSoldOut, soldToday, openTurnOf, turnIsStale };
