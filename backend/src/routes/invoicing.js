const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const invoicing = require('../lib/invoicing');
const { HttpError, handler, posAuth, requireLocationAccess, staffFrom, audit, setupRoles, managerRoles } = require('./pos');

const invoicingRouter = express.Router();

// Los errores del servicio de timbrado salen con el mismo formato que los demás.
const guard = (fn) =>
  handler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof invoicing.InvoicingError) throw new HttpError(error.status, error.message);
      throw error;
    }
  });

const upper = (value) => String(value || '').trim().toUpperCase();
const fiscalSchema = z.object({
  rfc: z.string().transform(upper).refine((value) => invoicing.RFC.test(value), 'RFC inválido'),
  name: z.string().transform(upper).refine((value) => value.length >= 2 && value.length <= 250, 'Razón social inválida'),
  regime: z.string().regex(/^\d{3}$/),
  zip: z.string().regex(/^\d{5}$/),
  serie: z.string().transform(upper).refine((value) => /^[A-Z]{1,5}$/.test(value), 'Serie inválida').optional(),
});

async function usage(business) {
  const used = await prisma.posInvoice.count({ where: { location: { businessId: business.id }, createdAt: { gte: invoicing.monthStart() } } });
  const included = invoicing.foliosFor(business);
  return { used, included, extra: Math.max(0, used - included) };
}

// Sucursales del mismo negocio que facturan con el mismo RFC: comparten los sellos.
async function siblingsOf(location) {
  const rfc = invoicing.fiscalOf(location).rfc;
  if (!rfc) return [];
  const others = await prisma.location.findMany({ where: { businessId: location.businessId, id: { not: location.id } } });
  return others.filter((other) => invoicing.fiscalOf(other).rfc === rfc);
}

// Si otra sucursal del negocio ya cargó los sellos de este RFC, esta los usa sin volver a subirlos.
async function adoptCsd(location) {
  if (location.fiscalCsdAt) return location;
  const source = (await siblingsOf(location)).find((other) => other.fiscalCsdAt);
  if (!source) return location;
  return prisma.location.update({ where: { id: location.id }, data: { fiscalCsdAt: source.fiscalCsdAt, fiscalCsdExpires: source.fiscalCsdExpires } });
}

async function fiscalView(location) {
  const business = await prisma.business.findUnique({ where: { id: location.businessId } });
  return {
    fiscal: invoicing.fiscalOf(location),
    csdAt: location.fiscalCsdAt,
    csdExpires: location.fiscalCsdExpires,
    ready: invoicing.fiscalReady(location),
    connected: invoicing.configured(),
    usage: await usage(business),
    regimes: invoicing.REGIMES,
  };
}

invoicingRouter.get(
  '/locations/:locationId/pos/fiscal',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    res.json({ ok: true, ...(await fiscalView(await adoptCsd(location))) });
  }),
);

invoicingRouter.put(
  '/locations/:locationId/pos/fiscal',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const data = fiscalSchema.parse(req.body);
    const before = invoicing.fiscalOf(location);
    // Los sellos pertenecen a un RFC: si cambia, hay que volver a cargarlos.
    const sameRfc = before.rfc === data.rfc;
    const updated = await prisma.location.update({
      where: { id: location.id },
      data: { fiscal: { ...data, serie: data.serie || before.serie }, ...(sameRfc ? {} : { fiscalCsdAt: null, fiscalCsdExpires: null }) },
    });
    await audit(req, location, 'DATOS_FISCALES', `Datos fiscales guardados para ${data.rfc}`);
    res.json({ ok: true, ...(await fiscalView(await adoptCsd(updated))) });
  }),
);

// Los archivos llegan en base64 y se pasan tal cual al servicio de timbrado. Quadre no los guarda.
invoicingRouter.post(
  '/locations/:locationId/pos/fiscal/csd',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const fiscal = invoicing.fiscalOf(location);
    if (!fiscal.rfc) throw new HttpError(409, 'Guarda primero los datos fiscales');
    const base64 = z.string().min(100).max(40000).regex(/^[A-Za-z0-9+/=\s]+$/);
    const data = z.object({ certificate: base64, privateKey: base64, password: z.string().min(1).max(200) }).parse(req.body);
    const result = await invoicing.uploadCsd({ rfc: fiscal.rfc, certificate: data.certificate.replace(/\s/g, ''), privateKey: data.privateKey.replace(/\s/g, ''), password: data.password });
    const expires = result && result.CsdExpirationDate ? new Date(result.CsdExpirationDate) : null;
    const stamp = { fiscalCsdAt: new Date(), fiscalCsdExpires: expires && !Number.isNaN(expires.getTime()) ? expires : null };
    const updated = await prisma.location.update({ where: { id: location.id }, data: stamp });
    // Las demás sucursales con el mismo RFC quedan con los sellos nuevos.
    const siblings = await siblingsOf(location);
    if (siblings.length) await prisma.location.updateMany({ where: { id: { in: siblings.map((other) => other.id) } }, data: stamp });
    await audit(req, location, 'SELLOS_FISCALES', `Sellos digitales cargados para ${fiscal.rfc}`);
    res.status(201).json({ ok: true, ...(await fiscalView(updated)) });
  }),
);

invoicingRouter.delete(
  '/locations/:locationId/pos/fiscal/csd',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    const fiscal = invoicing.fiscalOf(location);
    // Los sellos son del RFC: al retirarlos dejan de facturar todas las sucursales que lo usan.
    const siblings = await siblingsOf(location);
    if (fiscal.rfc && (location.fiscalCsdAt || siblings.some((other) => other.fiscalCsdAt))) await invoicing.removeCsd(fiscal.rfc);
    if (siblings.length) await prisma.location.updateMany({ where: { id: { in: siblings.map((other) => other.id) } }, data: { fiscalCsdAt: null, fiscalCsdExpires: null } });
    const updated = await prisma.location.update({ where: { id: location.id }, data: { fiscalCsdAt: null, fiscalCsdExpires: null } });
    await audit(req, location, 'SELLOS_FISCALES', `Sellos digitales retirados de ${fiscal.rfc}`);
    res.json({ ok: true, ...(await fiscalView(updated)) });
  }),
);

invoicingRouter.get(
  '/locations/:locationId/pos/invoices',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    const invoices = await prisma.posInvoice.findMany({
      where: { locationId: location.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { order: { select: { folio: true } } },
    });
    res.json({
      ok: true,
      invoices: invoices.map((invoice) => ({
        id: invoice.id, serie: invoice.serie, folio: invoice.folio, uuid: invoice.uuid, total: invoice.total.toFixed(2), rfc: invoice.rfc, name: invoice.name,
        createdAt: invoice.createdAt, orderFolio: invoice.order ? invoice.order.folio : invoice.orderFolio, status: invoice.status, cancelledAt: invoice.cancelledAt,
        url: invoice.orderId ? invoicing.invoiceUrl(invoice.orderId) : null,
      })),
    });
  }),
);

// Cancela una factura ante el SAT. Ya cancelada, la cuenta queda libre para facturarse de nuevo.
invoicingRouter.post(
  '/locations/:locationId/pos/invoices/:invoiceId/cancel',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, setupRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Esto se hace desde la cuenta de administración, sin PIN');
    const { motive } = z.object({ motive: z.enum(['02', '03']) }).parse(req.body);
    const invoice = await prisma.posInvoice.findFirst({ where: { id: req.params.invoiceId, locationId: location.id }, include: { order: { select: { folio: true } } } });
    if (!invoice) throw new HttpError(404, 'Factura no encontrada');
    if (invoice.status === 'CANCELADA') throw new HttpError(409, 'Esta factura ya está cancelada');
    const result = await invoicing.cancel(invoice.externalId, motive);
    const label = `${invoice.serie}${invoice.folio}`;
    if (result.status === 'canceled') {
      const updated = await prisma.posInvoice.update({
        where: { id: invoice.id },
        data: { status: 'CANCELADA', cancelledAt: new Date(), orderId: null, orderFolio: invoice.order ? invoice.order.folio : invoice.orderFolio },
      });
      await audit(req, location, 'FACTURA_CANCELADA', `Factura ${label} de ${invoice.rfc} cancelada`, { amount: invoice.total });
      return res.json({ ok: true, status: updated.status, message: 'Factura cancelada. La cuenta se puede facturar de nuevo con el QR de su ticket.' });
    }
    if (result.status === 'pending') {
      await prisma.posInvoice.update({ where: { id: invoice.id }, data: { status: 'CANCELACION_PENDIENTE' } });
      await audit(req, location, 'FACTURA_CANCELADA', `Cancelación solicitada de la factura ${label} de ${invoice.rfc}`, { amount: invoice.total });
      return res.json({ ok: true, status: 'CANCELACION_PENDIENTE', message: 'Cancelación solicitada. Falta que quien recibió la factura la acepte en el SAT; vuelve a intentar más tarde para confirmar.' });
    }
    throw new HttpError(409, result.message || 'El SAT no permitió cancelar esta factura');
  }),
);

// ---------- Autofactura: la página pública que abre el cliente con el QR de su ticket ----------
const publicLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false });
const stampLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

async function publicOrder(req) {
  const code = req.query.c || (req.body && req.body.code);
  if (!invoicing.validCode(req.params.orderId, code)) throw new HttpError(404, 'No encontramos esta cuenta. Revisa el enlace de tu ticket.');
  const order = await prisma.posOrder.findUnique({ where: { id: req.params.orderId }, include: { location: true, payments: true, invoice: true, survey: true, table: true, staff: { select: { name: true } } } });
  if (!order) throw new HttpError(404, 'No encontramos esta cuenta. Revisa el enlace de tu ticket.');
  return order;
}

// En qué situación está la cuenta para facturarse.
function stateOf(order) {
  if (order.invoice) return 'FACTURADA';
  if (order.status === 'CANCELADA') return 'CANCELADA';
  if (order.status !== 'PAGADA') return 'SIN_PAGAR';
  if (order.houseAccount || Number(order.total) <= 0) return 'SIN_IMPORTE';
  if (!invoicing.fiscalReady(order.location)) return 'NO_DISPONIBLE';
  if (!order.closedAt || order.closedAt < invoicing.monthStart()) return 'FUERA_DE_PLAZO';
  return 'DISPONIBLE';
}

const publicView = (order) => ({
  place: order.location.name,
  folio: order.folio,
  total: Number(order.total).toFixed(2),
  paidAt: order.closedAt,
  state: stateOf(order),
  invoice: order.invoice ? { uuid: order.invoice.uuid, serie: order.invoice.serie, folio: order.invoice.folio, name: order.invoice.name } : null,
  regimes: invoicing.REGIMES,
  uses: invoicing.USES,
  table: order.table ? order.table.name : null,
  waiter: order.staff ? order.staff.name.split(' ')[0] : null,
  // La encuesta se contesta una vez por cuenta, mientras no esté cancelada.
  survey: { open: order.status !== 'CANCELADA' && !order.survey, done: Boolean(order.survey) },
});

const score = z.coerce.number().int().min(1).max(5);
// Datos de contacto: opcionales, y solo se guardan si el cliente marcó que acepta ser contactado.
const contactSchema = z.object({
  consent: z.literal(true),
  name: z.string().trim().min(2).max(80),
  phone: z.string().transform((value) => value.replace(/\D/g, '').slice(-10)).refine((value) => value.length === 10, 'El teléfono lleva 10 dígitos'),
  birthDay: z.coerce.number().int().min(1).max(31).optional(),
  birthMonth: z.coerce.number().int().min(1).max(12).optional(),
});
const surveySchema = z.object({ service: score, food: score, wait: score, recommend: score, comment: z.string().trim().max(600).optional(), contact: contactSchema.optional() });

invoicingRouter.post(
  '/factura/:orderId/encuesta',
  stampLimiter,
  guard(async (req, res) => {
    const order = await publicOrder(req);
    if (order.status === 'CANCELADA') throw new HttpError(409, 'Esta cuenta se canceló.');
    if (order.survey) throw new HttpError(409, 'Esta cuenta ya tiene su encuesta. Gracias por contestarla.');
    const data = surveySchema.parse(req.body);
    const contact = data.contact;
    if (contact) {
      // Entra al directorio de clientes del negocio; con el mismo teléfono se actualiza el que ya existía.
      const birthday = contact.birthDay && contact.birthMonth ? { birthDay: contact.birthDay, birthMonth: contact.birthMonth } : {};
      await prisma.posCustomer.upsert({
        where: { businessId_phone: { businessId: order.location.businessId, phone: contact.phone } },
        update: { ...birthday, contactOkAt: new Date() },
        create: { businessId: order.location.businessId, name: contact.name, phone: contact.phone, source: 'ENCUESTA', ...birthday, contactOkAt: new Date() },
      });
    }
    const survey = await prisma.posSurvey.create({
      data: {
        locationId: order.locationId, orderId: order.id, staffId: order.staffId, staffName: order.staff ? order.staff.name : null,
        place: order.table ? order.table.name : order.type === 'ENTREGA' ? 'A domicilio' : order.type === 'PARA_LLEVAR' ? 'Para llevar' : null,
        orderFolio: order.folio, service: data.service, food: data.food, wait: data.wait, recommend: data.recommend, comment: data.comment || null,
        contactName: contact ? contact.name : null,
      },
    });
    // Una calificación de 1 o 2 queda en la bitácora del día para que la gerencia la vea.
    if (Math.min(data.service, data.food, data.wait, data.recommend) <= 2) {
      await prisma.posLog
        .create({ data: { locationId: order.locationId, byName: 'Cliente', action: 'ENCUESTA_BAJA', detail: `Calificación baja en la cuenta ${order.folio}${order.staff ? `, atendida por ${order.staff.name}` : ''}${data.comment ? `: ${data.comment.slice(0, 200)}` : ''}`, orderId: order.id } })
        .catch(() => undefined);
    }
    res.status(201).json({ ok: true, ...publicView({ ...order, survey }) });
  }),
);

// Resultados de las encuestas de un periodo. Los ve la gerencia y la administración, con su cuenta.
invoicingRouter.get(
  '/locations/:locationId/pos/surveys',
  posAuth,
  guard(async (req, res) => {
    const { location } = await requireLocationAccess(req.userId, req.params.locationId, managerRoles);
    if (await staffFrom(req, location.businessId)) throw new HttpError(403, 'Las encuestas se ven con la cuenta de gerencia o administración');
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const { from, to } = z.object({ from: day, to: day }).parse(req.query);
    const surveys = await prisma.posSurvey.findMany({
      where: { locationId: location.id, createdAt: { gte: new Date(`${from}T00:00:00-06:00`), lt: new Date(new Date(`${to}T00:00:00-06:00`).getTime() + 86400000) } },
      orderBy: { createdAt: 'desc' },
    });
    const avg = (rows, key) => (rows.length ? Number((rows.reduce((sum, row) => sum + row[key], 0) / rows.length).toFixed(2)) : null);
    const overall = (row) => (row.service + row.food + row.wait + row.recommend) / 4;
    const mean = (rows) => (rows.length ? Number((rows.reduce((sum, row) => sum + overall(row), 0) / rows.length).toFixed(2)) : null);
    const groups = new Map();
    surveys.forEach((row) => {
      const key = row.staffId || row.staffName || '';
      if (!groups.has(key)) groups.set(key, { name: row.staffName || 'Sin mesero asignado', rows: [] });
      groups.get(key).rows.push(row);
    });
    res.json({
      ok: true,
      count: surveys.length,
      average: mean(surveys),
      questions: { service: avg(surveys, 'service'), food: avg(surveys, 'food'), wait: avg(surveys, 'wait'), recommend: avg(surveys, 'recommend') },
      waiters: [...groups.values()].map((group) => ({ name: group.name, count: group.rows.length, service: avg(group.rows, 'service'), average: mean(group.rows) })).sort((a, b) => b.count - a.count),
      answers: surveys.slice(0, 200).map((row) => ({
        id: row.id, at: row.createdAt, place: row.place, folio: row.orderFolio, waiter: row.staffName, service: row.service, food: row.food, wait: row.wait, recommend: row.recommend,
        comment: row.comment, contact: row.contactName, low: Math.min(row.service, row.food, row.wait, row.recommend) <= 2,
      })),
    });
  }),
);

invoicingRouter.get(
  '/factura/:orderId',
  publicLimiter,
  guard(async (req, res) => {
    res.json({ ok: true, ...publicView(await publicOrder(req)) });
  }),
);

const receiverSchema = z.object({
  rfc: z.string().transform(upper).refine((value) => invoicing.RFC.test(value), 'RFC inválido'),
  name: z.string().transform(upper).refine((value) => value.length >= 2 && value.length <= 250, 'Nombre inválido'),
  regime: z.string().refine((value) => Boolean(invoicing.REGIMES[value]), 'Régimen inválido'),
  zip: z.string().regex(/^\d{5}$/),
  use: z.string().refine((value) => Boolean(invoicing.USES[value]), 'Uso inválido'),
  email: z.string().email().max(200).optional().or(z.literal('')),
});

const MESSAGES = {
  FACTURADA: 'Esta cuenta ya tiene factura.',
  CANCELADA: 'Esta cuenta se canceló.',
  SIN_PAGAR: 'La factura estará disponible en cuanto se pague la cuenta.',
  SIN_IMPORTE: 'Esta cuenta no tiene importe que facturar.',
  NO_DISPONIBLE: 'Este establecimiento todavía no factura en línea. Pide tu factura en caja.',
  FUERA_DE_PLAZO: 'El plazo para facturar esta cuenta terminó al cierre del mes. Pide tu factura en caja.',
};

invoicingRouter.post(
  '/factura/:orderId',
  stampLimiter,
  guard(async (req, res) => {
    const order = await publicOrder(req);
    const state = stateOf(order);
    if (state !== 'DISPONIBLE') throw new HttpError(409, MESSAGES[state]);
    const receiver = receiverSchema.parse(req.body);
    const business = await prisma.business.findUnique({ where: { id: order.location.businessId } });
    if (invoicing.foliosFor(business) === 0) throw new HttpError(409, MESSAGES.NO_DISPONIBLE);
    const fiscal = invoicing.fiscalOf(order.location);
    const last = await prisma.posInvoice.findFirst({ where: { locationId: order.locationId, serie: fiscal.serie }, orderBy: { folio: 'desc' } });
    const folio = (last ? last.folio : 0) + 1;
    const stamped = await invoicing.stamp(invoicing.cfdiBody({ fiscal, folio, order, receiver, place: order.location.name }));
    let invoice;
    try {
      invoice = await prisma.posInvoice.create({
        data: {
          locationId: order.locationId, orderId: order.id, externalId: stamped.externalId, uuid: stamped.uuid, serie: fiscal.serie, folio,
          total: order.total, rfc: receiver.rfc, name: receiver.name, email: receiver.email || null, orderFolio: order.folio,
        },
      });
    } catch (error) {
      // Ya quedó timbrada: que no se pierda el folio fiscal aunque falle el registro.
      console.error('Factura timbrada sin registrar', { orderId: order.id, ...stamped }, error);
      throw new HttpError(500, `La factura se timbró con folio fiscal ${stamped.uuid}, pero no se pudo registrar. Comparte este folio en caja.`);
    }
    if (receiver.email) invoicing.sendEmail(stamped.externalId, receiver.email).catch((error) => console.error('No se pudo enviar la factura por correo', error.message));
    await prisma.posLog
      .create({ data: { locationId: order.locationId, byName: 'Cliente', action: 'FACTURA', detail: `Factura ${fiscal.serie}${folio} de la cuenta ${order.folio} para ${receiver.rfc}`, amount: order.total, orderId: order.id } })
      .catch(() => undefined);
    res.status(201).json({ ok: true, ...publicView({ ...order, invoice }) });
  }),
);

invoicingRouter.get(
  '/factura/:orderId/:format',
  publicLimiter,
  guard(async (req, res) => {
    const format = req.params.format;
    if (format !== 'pdf' && format !== 'xml') throw new HttpError(404, 'Archivo no disponible');
    const order = await publicOrder(req);
    if (!order.invoice) throw new HttpError(404, 'Esta cuenta todavía no tiene factura');
    const content = await invoicing.file(order.invoice.externalId, format);
    res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="Factura-${order.invoice.serie}${order.invoice.folio}.${format}"`);
    res.send(content);
  }),
);

module.exports = { invoicingRouter };
