// Facturación electrónica. Quadre timbra con Facturama (API Multiemisor): cada restaurante
// factura con su propio RFC y sus sellos, que se guardan en Facturama y no en Quadre.
const crypto = require('crypto');

const configured = () => Boolean(process.env.FACTURAMA_USER && process.env.FACTURAMA_PASSWORD);
const baseUrl = () => (process.env.FACTURAMA_URL || 'https://apisandbox.facturama.mx').replace(/\/$/, '');
const appUrl = () => (process.env.APP_URL || 'https://app.quadre.mx').replace(/\/$/, '');

// Folios incluidos al mes en cada plan. Durante la prueba hay unos cuantos para conocerla.
const FOLIOS = { BASICO: 0, PRO: 100, TOTAL: 300 };
const TRIAL_FOLIOS = 10;
const { addonFolios } = require('./plans');
// A los folios del plan se suman los de los módulos contratados.
const foliosFor = (business) => (business.status === 'TRIAL' ? Math.max(TRIAL_FOLIOS, FOLIOS[business.plan] || 0) : FOLIOS[business.plan] || 0) + addonFolios(business);

// Regímenes y usos más comunes de quien pide factura de un consumo.
const REGIMES = {
  601: 'General de Ley Personas Morales',
  603: 'Personas Morales con Fines no Lucrativos',
  605: 'Sueldos y Salarios',
  606: 'Arrendamiento',
  612: 'Personas Físicas con Actividades Empresariales y Profesionales',
  616: 'Sin obligaciones fiscales',
  621: 'Incorporación Fiscal',
  625: 'Actividades con ingresos por Plataformas Tecnológicas',
  626: 'Régimen Simplificado de Confianza',
};
const USES = { G03: 'Gastos en general', S01: 'Sin efectos fiscales', G01: 'Adquisición de mercancías' };
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

class InvoicingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Código corto que acompaña al enlace de cada cuenta: sin él no se puede facturar ni ver nada.
const orderCode = (orderId) =>
  crypto.createHmac('sha256', `${process.env.JWT_SECRET || 'change-me'}:factura`).update(String(orderId)).digest('hex').slice(0, 10);
const invoiceUrl = (orderId) => `${appUrl()}/factura/${orderId}?c=${orderCode(orderId)}`;
const validCode = (orderId, code) => {
  const expected = Buffer.from(orderCode(orderId));
  const given = Buffer.from(String(code || ''));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
};

function fiscalOf(location) {
  const saved = location.fiscal && typeof location.fiscal === 'object' ? location.fiscal : {};
  return { rfc: saved.rfc || '', name: saved.name || '', regime: saved.regime || '', zip: saved.zip || '', serie: saved.serie || 'Q' };
}
const fiscalReady = (location) => {
  const fiscal = fiscalOf(location);
  return Boolean(fiscal.rfc && fiscal.name && fiscal.regime && fiscal.zip && location.fiscalCsdAt);
};

// Lo que responde Facturama cuando rechaza algo, en una frase.
function reason(json, fallback) {
  if (!json) return fallback;
  if (typeof json === 'string') return json.slice(0, 300);
  const details = json.ModelState ? Object.values(json.ModelState).flat().filter(Boolean) : [];
  return (details.length ? details.join(' ') : json.Message || json.message || fallback).slice(0, 400);
}

async function call(method, path, body) {
  if (!configured()) throw new InvoicingError(503, 'La facturación todavía no está conectada en este servidor');
  let response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.FACTURAMA_USER}:${process.env.FACTURAMA_PASSWORD}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    throw new InvoicingError(502, 'No hubo respuesta del servicio de timbrado. Intenta de nuevo en un momento.');
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (error) {
    json = text;
  }
  if (response.status === 401) throw new InvoicingError(503, 'El servicio de timbrado rechazó las credenciales de Quadre');
  // Cuando no explica el motivo, al menos se muestra el código de respuesta para poder diagnosticarlo.
  if (!response.ok) throw new InvoicingError(422, reason(json, `El servicio de timbrado rechazó la solicitud (respuesta ${response.status})`));
  return json;
}

// Sube los sellos del restaurante. Si ese RFC ya tenía, los reemplaza.
async function uploadCsd({ rfc, certificate, privateKey, password }) {
  const body = { Rfc: rfc, Certificate: certificate, PrivateKey: privateKey, PrivateKeyPassword: password };
  try {
    return await call('POST', '/api-lite/csds', body);
  } catch (error) {
    if (error.status !== 422) throw error;
    // Ya había sellos de ese RFC: se reemplazan. Si no se dejan reemplazar, se quitan y se cargan de nuevo.
    try {
      return await call('PUT', `/api-lite/csds/${encodeURIComponent(rfc)}`, body);
    } catch (second) {
      if (second.status !== 422) throw second;
      try {
        await call('DELETE', `/api-lite/csds/${encodeURIComponent(rfc)}`);
        return await call('POST', '/api-lite/csds', body);
      } catch (third) {
        if (third.status !== 422) throw third;
        throw new InvoicingError(422, `${error.message}. Al reemplazarlos: ${second.message}. Al quitarlos y cargarlos de nuevo: ${third.message}`);
      }
    }
  }
}
const removeCsd = (rfc) => call('DELETE', `/api-lite/csds/${encodeURIComponent(rfc)}`);

const PAYMENT_FORMS = { EFECTIVO: '01', TARJETA: '04', TRANSFERENCIA: '03', APP: '31', OTRO: '01' };
// La forma de pago que más pesó en la cuenta.
function paymentForm(payments) {
  const totals = {};
  payments.forEach((payment) => {
    totals[payment.method] = (totals[payment.method] || 0) + Number(payment.amount);
  });
  const top = Object.entries(totals).sort((a, b) => b[1] - a[1])[0];
  return PAYMENT_FORMS[top ? top[0] : 'EFECTIVO'] || '01';
}

const mexicoStamp = (date = new Date()) => new Date(date.getTime() - 6 * 3600000).toISOString().slice(0, 19);
// Primer instante del mes en curso, en hora del centro de México.
const monthStart = (date = new Date()) => new Date(`${mexicoStamp(date).slice(0, 7)}-01T00:00:00-06:00`);

// El consumo va en un solo concepto, con el IVA desglosado del total cobrado (los precios ya lo incluyen).
function cfdiBody({ fiscal, folio, order, receiver, place }) {
  // El SAT exige que el impuesto sea exactamente la base por la tasa; por eso el total puede variar un centavo.
  const subtotal = Math.round(Math.round(Number(order.total) * 100) / 1.16);
  const tax = Math.round(subtotal * 0.16);
  const total = subtotal + tax;
  const pesos = (cents) => Number((cents / 100).toFixed(2));
  return {
    NameId: '1',
    CfdiType: 'I',
    Currency: 'MXN',
    Serie: fiscal.serie,
    Folio: String(folio),
    PaymentForm: paymentForm(order.payments || []),
    PaymentMethod: 'PUE',
    ExpeditionPlace: fiscal.zip,
    Date: mexicoStamp(),
    Exportation: '01',
    OrderNumber: String(order.folio),
    Observations: `${place}, cuenta ${order.folio}`,
    Issuer: { Rfc: fiscal.rfc, Name: fiscal.name, FiscalRegime: fiscal.regime },
    Receiver: { Rfc: receiver.rfc, Name: receiver.name, CfdiUse: receiver.use, FiscalRegime: receiver.regime, TaxZipCode: receiver.zip },
    Items: [
      {
        ProductCode: '90101501',
        IdentificationNumber: String(order.folio),
        Description: 'Consumo de alimentos y bebidas',
        Unit: 'Unidad de servicio',
        UnitCode: 'E48',
        UnitPrice: pesos(subtotal),
        Quantity: 1,
        Subtotal: pesos(subtotal),
        TaxObject: '02',
        Taxes: [{ Total: pesos(tax), Name: 'IVA', Base: pesos(subtotal), Rate: 0.16, IsRetention: false }],
        Total: pesos(total),
      },
    ],
  };
}

async function stamp(body) {
  const json = await call('POST', '/api-lite/3/cfdis', body);
  const uuid = json && json.Complement && json.Complement.TaxStamp ? json.Complement.TaxStamp.Uuid : null;
  if (!json || !json.Id || !uuid) throw new InvoicingError(502, 'El servicio de timbrado no devolvió el folio fiscal');
  return { externalId: String(json.Id), uuid: String(uuid) };
}

// El archivo de una factura: "pdf" o "xml".
async function file(externalId, format) {
  const json = await call('GET', `/cfdi/${format}/issuedLite/${encodeURIComponent(externalId)}`);
  if (!json || !json.Content) throw new InvoicingError(502, 'No se pudo obtener el archivo de la factura');
  return Buffer.from(json.Content, 'base64');
}

// Pide la cancelación ante el SAT. Motivo 02: emitida con errores; 03: la operación no se llevó a cabo.
async function cancel(externalId, motive) {
  const json = await call('DELETE', `/api-lite/cfdis/${encodeURIComponent(externalId)}?motive=${encodeURIComponent(motive)}`);
  return { status: String((json && json.Status) || '').toLowerCase(), message: (json && json.Message) || '' };
}

const sendEmail = (externalId, email) =>
  call('POST', `/cfdi?cfdiType=issuedLite&cfdiId=${encodeURIComponent(externalId)}&email=${encodeURIComponent(email)}`);

module.exports = {
  InvoicingError, REGIMES, USES, RFC, FOLIOS, configured, foliosFor, orderCode, invoiceUrl, validCode, fiscalOf, fiscalReady,
  uploadCsd, removeCsd, cfdiBody, stamp, file, cancel, sendEmail, monthStart, paymentForm,
};
