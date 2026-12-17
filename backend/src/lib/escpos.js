// Arma tickets en ESC/POS, el lenguaje que entienden las impresoras térmicas.
// El resultado son los bytes tal cual se mandan a la impresora.

const ESC = 0x1b;
const GS = 0x1d;

// Página de códigos 850 (latina): solo las letras que usa el español.
const CP850 = {
  á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a,
  Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, '¿': 0xa8, '¡': 0xad,
};
const PLAIN = {
  á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ñ: 'n', Ñ: 'N', ü: 'u', Ü: 'U',
  Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U', '¿': '', '¡': '',
};

function columnsFor(paper) {
  return paper === 58 ? 32 : 48;
}

// Parte un texto en renglones que quepan, sin cortar palabras si se puede.
function wrap(text, width) {
  const lines = [];
  String(text).split('\n').forEach((raw) => {
    let line = '';
    raw.split(/\s+/).filter(Boolean).forEach((word) => {
      let rest = word;
      while (rest.length > width) {
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(rest.slice(0, width));
        rest = rest.slice(width);
      }
      if (!line) line = rest;
      else if (line.length + 1 + rest.length <= width) line += ` ${rest}`;
      else {
        lines.push(line);
        line = rest;
      }
    });
    lines.push(line);
  });
  return lines;
}

class Ticket {
  constructor({ paper = 80, accents = false } = {}) {
    this.cols = columnsFor(paper);
    this.accents = accents;
    this.bytes = [ESC, 0x40]; // reinicia la impresora
    if (accents) this.bytes.push(ESC, 0x74, 2); // página de códigos 850
    this.scale = 1;
  }

  raw(...values) {
    this.bytes.push(...values);
    return this;
  }

  encode(text) {
    const out = [];
    for (const char of String(text)) {
      const code = char.charCodeAt(0);
      if (code >= 0x20 && code < 0x7f) out.push(code);
      else if (this.accents && CP850[char] !== undefined) out.push(CP850[char]);
      else if (PLAIN[char] !== undefined) for (const plain of PLAIN[char]) out.push(plain.charCodeAt(0));
      else out.push(0x3f); // "?"
    }
    return out;
  }

  align(where) {
    return this.raw(ESC, 0x61, where === 'center' ? 1 : where === 'right' ? 2 : 0);
  }

  bold(on) {
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }

  // size 1 = normal, 2 = doble de alto y ancho.
  size(scale) {
    this.scale = scale === 2 ? 2 : 1;
    return this.raw(GS, 0x21, this.scale === 2 ? 0x11 : 0x00);
  }

  get width() {
    return Math.floor(this.cols / this.scale);
  }

  line(text = '') {
    // Conserva la sangría del principio en todos los renglones en que se parta.
    const indent = /^ */.exec(String(text))[0];
    wrap(text, this.width - indent.length).forEach((part) => this.raw(...this.encode(indent + part), 0x0a));
    return this;
  }

  // Texto a la izquierda y otro pegado a la derecha, en el mismo renglón.
  row(left, right) {
    const end = String(right);
    const room = Math.max(4, this.width - end.length - 1);
    const parts = wrap(left, room);
    parts.forEach((part, index) => {
      if (index === parts.length - 1) {
        const gap = Math.max(1, this.width - part.length - end.length);
        this.raw(...this.encode(part + ' '.repeat(gap) + end), 0x0a);
      } else this.raw(...this.encode(part), 0x0a);
    });
    return this;
  }

  rule() {
    return this.raw(...this.encode('-'.repeat(this.width)), 0x0a);
  }

  feed(lines = 1) {
    return this.raw(ESC, 0x64, lines);
  }

  // Código QR (modelo 2). Las impresoras que no lo manejan lo ignoran; por eso el enlace va también escrito.
  qr(text, size = 6) {
    const data = Array.from(Buffer.from(String(text), 'latin1'));
    const length = data.length + 3;
    return this.raw(GS, 0x28, 0x6b, 4, 0, 49, 65, 50, 0)
      .raw(GS, 0x28, 0x6b, 3, 0, 49, 67, size)
      .raw(GS, 0x28, 0x6b, 3, 0, 49, 69, 48)
      .raw(GS, 0x28, 0x6b, length & 0xff, length >> 8, 49, 80, 48, ...data)
      .raw(GS, 0x28, 0x6b, 3, 0, 49, 81, 48);
  }

  // Avanza el papel y corta (las que no tienen cuchilla lo ignoran).
  cut() {
    return this.feed(4).raw(GS, 0x56, 0x42, 0x00);
  }

  toBase64() {
    return Buffer.from(this.bytes).toString('base64');
  }
}

const money = (value) =>
  `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const hour = (date) =>
  new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Mexico_City' }).format(date);
const dayAndHour = (date) =>
  new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short', hour12: false, timeZone: 'America/Mexico_City' }).format(date);

// Comanda para cocina o barra: letra grande, sin precios.
function kitchenTicket(printer, { station, table, folio, waiter, items, at = new Date(), reprint = false }) {
  const ticket = new Ticket(printer);
  // Una copia: que cocina no la prepare dos veces.
  if (reprint) ticket.align('center').bold(true).size(2).line('REIMPRESION').size(1).line('Copia: no preparar de nuevo').bold(false).rule();
  ticket.align('center').bold(true).size(2).line(station).size(1).bold(false);
  ticket.align('left').rule();
  ticket.bold(true).size(2).line(table || 'Sin mesa').size(1).bold(false);
  ticket.row(`Cuenta ${folio}`, hour(at));
  if (waiter) ticket.line(`Atiende: ${waiter}`);
  ticket.rule();
  items.forEach((item) => {
    ticket.bold(true).size(2).line(`${item.quantity} ${item.name}`).size(1).bold(false);
    if (item.course) ticket.bold(true).line(`  Tiempo: ${item.course}`).bold(false);
    if (item.seat) ticket.line(`  Comensal ${item.seat}`);
    item.modifiers.forEach((modifier) => ticket.line(`  + ${modifier}`));
    if (item.notes) ticket.bold(true).line(`  ** ${item.notes}`).bold(false);
    ticket.feed(1);
  });
  return ticket.cut().toBase64();
}

// Cuenta para el cliente, con la configuración de impresión de la sucursal.
function billTicket(printer, { place, settings, table, folio, guests, waiter, items, discount, total, paid = 0, at = new Date(), invoiceUrl = null, canInvoice = false }) {
  const ticket = new Ticket(printer);
  const big = settings.textSize === 'GRANDE';
  ticket.align('center').bold(true).size(2).line(settings.title || place).size(1).bold(false);
  String(settings.header || '').split('\n').map((line) => line.trim()).filter(Boolean).forEach((line) => ticket.line(line));
  ticket.line('Cuenta').align('left').rule();
  ticket.row(table || 'Sin mesa', `Folio ${folio}`);
  ticket.row(`${guests} ${guests === 1 ? 'persona' : 'personas'}`, dayAndHour(at));
  if (waiter) ticket.line(`Atiende: ${waiter}`);
  ticket.rule();
  if (big) ticket.raw(GS, 0x21, 0x01); // doble de alto
  items.forEach((item) => {
    ticket.row(`${item.quantity} ${item.name}`, money(item.amount));
    if (item.modifiers.length) ticket.line(`  ${item.modifiers.join(', ')}`);
  });
  if (big) ticket.raw(GS, 0x21, 0x00);
  ticket.rule();
  if (Number(discount) > 0) ticket.row('Descuento', `-${money(discount)}`);
  // Con pagos parciales: el total, lo ya pagado y, en grande, lo que falta.
  const due = Math.max(0, Math.round((Number(total) - Number(paid)) * 100) / 100);
  if (Number(paid) > 0) {
    ticket.row('Total', money(total));
    ticket.row('Pagado', `-${money(paid)}`);
    ticket.bold(true).size(2).row('Resta', money(due)).size(1).bold(false);
  } else {
    ticket.bold(true).size(2).row('Total', money(total)).size(1).bold(false);
  }
  ticket.rule();
  if (settings.tips && settings.tips.length) {
    ticket.line('Propina sugerida');
    settings.tips.forEach((percent) => ticket.row(`${percent}%`, money(Math.round(due * percent) / 100)));
    ticket.rule();
  }
  ticket.align('center');
  String(settings.footer || '').split('\n').map((line) => line.trim()).filter(Boolean).forEach((line) => ticket.line(line));
  if (invoiceUrl) {
    ticket.rule().bold(true).line(canInvoice ? 'Califica tu visita y factura tu consumo' : 'Califica tu visita').bold(false);
    ticket.line(canInvoice ? 'Escanea el codigo con tu celular. La factura esta disponible al pagar, durante este mes.' : 'Escanea el codigo con tu celular.');
    ticket.qr(invoiceUrl).line(invoiceUrl.replace(/^https?:\/\//, ''));
  }
  return ticket.cut().toBase64();
}

function testTicket(printer, { place, name }) {
  const ticket = new Ticket(printer);
  ticket.align('center').bold(true).size(2).line('Quadre').size(1).bold(false);
  ticket.line(place).line(`Impresora: ${name}`).align('left').rule();
  ticket.line('Si lees esto, la impresora ya recibe tickets de Quadre.');
  ticket.row('Papel', `${printer.paper} mm`);
  ticket.row('Renglon de prueba', '$1,234.50');
  ticket.line('Acentos: áéíóú ñ Ñ ¿? ¡!');
  ticket.rule().align('center').line(dayAndHour(new Date()));
  return ticket.cut().toBase64();
}

// Aviso de que llegó un pedido del menú web y hay que aceptarlo en la pantalla.
function webOrderTicket(printer, { code, mode, name, total, lines, payment, address, at = new Date() }) {
  const ticket = new Ticket(printer);
  ticket.align('center').bold(true).size(2).line('PEDIDO WEB').size(1).line(`Clave ${code}`).bold(false);
  ticket.line(dayAndHour(at)).align('left').rule();
  ticket.bold(true).line(mode === 'DOMICILIO' ? 'A DOMICILIO' : 'PARA RECOGER').bold(false);
  ticket.line(`Cliente: ${name}`);
  if (mode === 'DOMICILIO' && address) ticket.line(`Dirección: ${address}`);
  ticket.rule();
  lines.forEach((line) => {
    ticket.row(`${line.quantity} ${line.name}`, money(line.unitPrice * line.quantity));
    (line.details || []).forEach((detail) => ticket.line(`  ${detail}`));
  });
  ticket.rule().bold(true).row('Total estimado', money(total)).bold(false);
  if (payment) ticket.line(`Paga con ${payment}`);
  ticket.rule().align('center').bold(true).line('ACEPTALO EN QUADRE').bold(false);
  ticket.line('Sala, Pedidos web');
  return ticket.cut().toBase64();
}

// Resumen que se imprime al cerrar el turno.
function turnTicket(printer, { place, turn, summary, methodLabels }) {
  const ticket = new Ticket(printer);
  ticket.align('center').bold(true).size(2).line('CIERRE DE TURNO').size(1).line(place).bold(false).align('left').rule();
  ticket.line(`Abrió: ${turn.openedByName}`).line(dayAndHour(new Date(turn.openedAt)));
  ticket.line(`Cerró: ${turn.closedByName}`).line(dayAndHour(new Date(turn.closedAt))).rule();
  ticket.row('Cuentas cobradas', String(summary.orders));
  summary.methods.forEach((line) => ticket.row(methodLabels[line.method] || line.method, money(line.amount)));
  ticket.bold(true).row('Total cobrado', money(summary.sales)).bold(false);
  ticket.row('Propinas', money(summary.tips));
  const discountRows = summary.discountDetail || [];
  if (discountRows.length) discountRows.forEach((entry) => ticket.row(`${entry.label || 'Descuentos'} (${entry.count})`, money(entry.amount)));
  else if (Number(summary.discounts) > 0) ticket.row('Descuentos', money(summary.discounts));
  ticket.rule();
  ticket.row('Fondo de caja', money(turn.openingCash));
  ticket.row('Efectivo cobrado', money(summary.cash));
  ticket.row('Gastos de caja', `-${money(summary.cashExpenses)}`);
  if (Number(summary.cashWithdrawn) > 0) ticket.row('Retiros de caja', `-${money(summary.cashWithdrawn)}`);
  if (Number(summary.cashAdded) > 0) ticket.row('Ingresos a caja', money(summary.cashAdded));
  ticket.bold(true).row('Efectivo esperado', money(turn.expectedCash));
  ticket.row('Efectivo contado', money(turn.countedCash));
  const difference = Number(turn.difference);
  ticket.row(difference === 0 ? 'Cuadra' : difference > 0 ? 'Sobrante' : 'Faltante', money(Math.abs(difference))).bold(false);
  if (turn.notes) ticket.rule().line(`Notas: ${turn.notes}`);
  return ticket.cut().toBase64();
}

module.exports = { Ticket, wrap, kitchenTicket, billTicket, testTicket, webOrderTicket, turnTicket };
