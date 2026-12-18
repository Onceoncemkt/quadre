// Cliente del punto de venta. Vive aparte de api.ts para no hacerlo crecer más.
import { getPosStaff } from './posStaff'
import { sessionClosed } from './api'

export const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:4000'

async function request<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const staff = getPosStaff()
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(staff ? { 'X-Pos-Staff': staff.token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = await response.json().catch(() => null)
  if (!response.ok) {
    sessionClosed(response.status, json?.code)
    throw new Error(json?.error || 'Error de red')
  }
  return json as T
}

// Peticiones del enlace para meseros, que no llevan sesión.
async function publicRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = await response.json().catch(() => null)
  if (!response.ok) throw new Error(json?.error || 'Error de red')
  return json as T
}

export type FiscalView = {
  fiscal: { rfc: string; name: string; regime: string; zip: string; serie: string }
  csdAt: string | null
  csdExpires: string | null
  ready: boolean
  connected: boolean
  usage: { used: number; included: number; extra: number }
  regimes: Record<string, string>
}
export type InvoiceRow = { id: string; serie: string; folio: number; uuid: string; total: string; rfc: string; name: string; createdAt: string; orderFolio: number | null; url: string | null; status: 'VIGENTE' | 'CANCELACION_PENDIENTE' | 'CANCELADA'; cancelledAt: string | null }
export type PublicInvoice = {
  place: string
  folio: number
  total: string
  paidAt: string | null
  state: 'DISPONIBLE' | 'FACTURADA' | 'CANCELADA' | 'SIN_PAGAR' | 'SIN_IMPORTE' | 'NO_DISPONIBLE' | 'FUERA_DE_PLAZO'
  invoice: { uuid: string; serie: string; folio: number; name: string } | null
  regimes: Record<string, string>
  uses: Record<string, string>
  table: string | null
  waiter: string | null
  survey: { open: boolean; done: boolean }
}
export type SurveyContact = { consent: true; name: string; phone: string; birthDay?: number; birthMonth?: number }
export type SurveyAnswers = { service: number; food: number; wait: number; recommend: number; comment: string; contact?: SurveyContact }
export type SurveyResults = {
  count: number
  average: number | null
  questions: { service: number | null; food: number | null; wait: number | null; recommend: number | null }
  waiters: Array<{ name: string; count: number; service: number | null; average: number | null }>
  answers: Array<{ id: string; at: string; place: string | null; folio: number | null; waiter: string | null; service: number; food: number; wait: number; recommend: number; comment: string | null; contact: string | null; low: boolean }>
}
export type InvoiceReceiver = { rfc: string; name: string; regime: string; zip: string; use: string; email: string }

export const fiscal = (token: string, locationId: string) => request<FiscalView>(token, 'GET', `/locations/${locationId}/pos/fiscal`)
export const saveFiscal = (token: string, locationId: string, data: { rfc: string; name: string; regime: string; zip: string }) =>
  request<FiscalView>(token, 'PUT', `/locations/${locationId}/pos/fiscal`, data)
export const uploadCsd = (token: string, locationId: string, data: { certificate: string; privateKey: string; password: string }) =>
  request<FiscalView>(token, 'POST', `/locations/${locationId}/pos/fiscal/csd`, data)
export const removeCsd = (token: string, locationId: string) => request<FiscalView>(token, 'DELETE', `/locations/${locationId}/pos/fiscal/csd`)
export const invoices = (token: string, locationId: string) => request<{ invoices: InvoiceRow[] }>(token, 'GET', `/locations/${locationId}/pos/invoices`)
export const cancelInvoice = (token: string, locationId: string, invoiceId: string, motive: '02' | '03') =>
  request<{ status: string; message: string }>(token, 'POST', `/locations/${locationId}/pos/invoices/${invoiceId}/cancel`, { motive })
const invoicePath = (orderId: string, code: string) => `/factura/${encodeURIComponent(orderId)}?c=${encodeURIComponent(code)}`
export const publicInvoice = (orderId: string, code: string) => publicRequest<PublicInvoice>('GET', invoicePath(orderId, code))
export const requestInvoice = (orderId: string, code: string, data: InvoiceReceiver) => publicRequest<PublicInvoice>('POST', invoicePath(orderId, code), data)
export const sendSurvey = (orderId: string, code: string, data: SurveyAnswers) =>
  publicRequest<PublicInvoice>('POST', `/factura/${encodeURIComponent(orderId)}/encuesta?c=${encodeURIComponent(code)}`, data)
export const surveys = (token: string, locationId: string, from: string, to: string) => request<SurveyResults>(token, 'GET', `/locations/${locationId}/pos/surveys?from=${from}&to=${to}`)
export const invoiceFileUrl = (orderId: string, code: string, format: 'pdf' | 'xml') => `${API_URL}/factura/${encodeURIComponent(orderId)}/${format}?c=${encodeURIComponent(code)}`

export type TableShape = 'CUADRADA' | 'REDONDA' | 'RECTANGULAR' | 'RECTANGULAR_VERTICAL'
export type OrderStatus = 'ABIERTA' | 'PIDIO_CUENTA' | 'PAGADA' | 'CANCELADA'
export type ItemStatus = 'CAPTURADO' | 'ENVIADO' | 'LISTO' | 'ENTREGADO' | 'CANCELADO'
export type PayMethod = 'EFECTIVO' | 'TARJETA' | 'TRANSFERENCIA' | 'APP' | 'OTRO'

export type OrderSummary = {
  id: string
  folio: number
  tableId: string | null
  type: string
  status: OrderStatus
  guests: number
  customerName: string | null
  waiter: string | null
  locked: boolean
  openedAt: string
  total: string
  pendingInKitchen: number
  unsent: number
  // Productos que ya salieron de cocina o barra y falta llevar a la mesa.
  ready?: number
  // Fuerte o postre capturados que esperan a que el mesero los mande.
  held?: number
  employeeId?: string | null
  // Pedido programado: para cuándo es, y si todavía no llega su día.
  scheduledAt?: string | null
  scheduledAhead?: boolean
  accountId?: string | null
}

export type FloorTable = {
  id: string
  areaId: string
  name: string
  seats: number
  posX: number | null
  posY: number | null
  shape: TableShape
  order: OrderSummary | null
  // Reservación confirmada de hoy que todavía no llega.
  reservation?: { name: string; at: string; time: string; guests: number } | null
}

export type ReservationStatus = 'PENDIENTE' | 'CONFIRMADA' | 'RECHAZADA' | 'CANCELADA' | 'LLEGO' | 'NO_LLEGO'
export type Reservation = {
  id: string
  name: string
  phone: string | null
  at: string
  date: string
  time: string
  guests: number
  notes: string | null
  tableId: string | null
  table: string | null
  status: ReservationStatus
  source: 'POS' | 'WEB'
  createdBy: string | null
  decidedBy: string | null
}
export type ReservationInput = { name: string; phone?: string; date: string; time: string; guests: number; notes?: string; tableId?: string | null }

export type FloorArea = { id: string; name: string; tables: FloorTable[] }

export type ModifierOption = { id: string; name: string; priceDelta: string }
export type ModifierGroup = { id: string; name: string; minSelect: number; maxSelect: number; options: ModifierOption[] }
export type MenuProduct = { id: string; name: string; price: string; soldOut?: boolean; modifierGroups: Array<{ groupId: string }> }
export type MenuCategory = { id: string; name: string; products: MenuProduct[] }

// Una mesa con productos listos para llevar.
export type ReadyTicket = {
  orderId: string
  folio: number
  place: string
  area: string | null
  waiter: string | null
  mine: boolean
  minutes: number
  items: Array<{ id: string; name: string; quantity: number; notes: string | null; details: string[]; station: string | null; readyAt: string | null }>
}

// Un turno ya cerrado: es el corte de caja de ese turno.
export type ClosedTurn = {
  id: string
  openedAt: string
  closedAt: string
  openedByName: string | null
  closedByName: string | null
  openingCash: string | null
  expectedCash: string | null
  countedCash: string | null
  difference: string | null
  notes: string | null
  summary: (TurnSummary & { methods?: Array<{ method: string; amount: string }>; orders?: number; cancelled?: number; tips?: string; discounts?: string; cashExpenses?: string }) | null
}

export type TipLog = {
  from: string
  to: string
  totals: { tips: string; due: string; delivered: string; difference: string }
  byWaiter: Array<{ waiter: string; days: number; tips: string; due: string; delivered: string; difference: string }>
  rows: Array<{ day: string; waiter: string; percent: number; tips: string; due: string; delivered: string; difference: string; by: string | null }>
}

// Reporte del día para la administración.
export type DayReport = {
  date: string
  summary: { total: string; orders: number; averageTicket: string; tips: string; discounts: string; cancelledItems: number; cancelledAmount: string; cancelledOrders: number; open: number }
  lastWeek: { total: string; orders: number; change: number | null }
  byHour: Array<{ hour: number; total: string; orders: number; lastWeek: string }>
  byWaiter: Array<{ name: string; sales: string; orders: number; averageTicket: string; tips: string; discounts: string; cancelled: number; cancelledAmount: string; deliveryMinutes: number | null; delivered: number; tipsNotCash: string; tipShare: string; tipKeeps: string; tipDelivered: string; tipDeliveredBy: string | null }>
  tipShare: { percent: number; pool: string }
  kitchen: {
    byStation: Array<{ name: string; items: number; averageMinutes: number | null; late: number; lateAfter: number }>
    slowest: Array<{ name: string; items: number; averageMinutes: number | null }>
    deliveryMinutes: number | null
    delivered: number
  }
}

export type OrderItem = {
  id: string
  name: string
  unitPrice: string
  quantity: number
  notes: string | null
  status: ItemStatus
  // Tiempo: 1 entrada, 2 fuerte, 3 postre.
  course?: number
  createdAt?: string
  paidAt?: string | null
  // Comensal al que se anotó; vacío = para compartir.
  seat?: number | null
  cancelReason?: string | null
  cancelledAt?: string | null
  sentAt?: string | null
  modifiers: Array<{ id: string; name: string; priceDelta: string }>
}

export type Order = {
  id: string
  folio: number
  tableId: string | null
  type?: string
  scheduledAt?: string | null
  // Cuenta de empleado: descuento de la semana que pone el sistema.
  employeeDeal?: { discount: string; thisWeek: string; fullPrice: string; promo?: string; house?: boolean; percent?: number; until: string }
  status: OrderStatus
  guests: number
  separate?: boolean
  customerName?: string | null
  notes?: string | null
  subtotal: string
  discount: string
  // Descuento puesto antes de cobrar: quién lo autorizó y por qué.
  discountByName?: string | null
  discountReason?: string | null
  // La cuenta ya se imprimió: no admite descuento ni cortesía.
  billPrinted?: boolean
  total: string
  // Cuando se cobra por partes: lo ya pagado y lo que falta.
  paid?: string
  due?: string
  openedBy: { id: string; name: string } | null
  items: OrderItem[]
  payments?: Array<{ id: string; method: PayMethod; amount: string; tip: string; reference?: string | null; createdAt: string }>
  cancelReason?: string | null
}

export type Station = {
  id: string
  name: string
  kind: 'PRODUCCION' | 'DESPACHO'
  warnAfterMin: number
  lateAfterMin: number
}

export type TicketItem = {
  id: string
  name: string
  quantity: number
  course: number
  notes: string | null
  modifiers: Array<{ id: string; name: string }>
}

export type Ticket = {
  order: {
    id: string
    folio: number
    status: OrderStatus
    type: 'MESA' | 'MOSTRADOR' | 'PARA_LLEVAR' | 'ENTREGA'
    channel: string
    customerName: string | null
    externalRef: string | null
    table: { name: string; area: { name: string } } | null
  }
  since: string | null
  items: TicketItem[]
}

export type AdminProduct = { id: string; name: string; price: string; active: boolean; categoryId: string; days: number[]; modifierGroups: Array<{ groupId: string }> }
export type GroupDraft = { name: string; minSelect: number; maxSelect: number; options: Array<{ id?: string; name: string; priceDelta: number }> }
export type AdminCategory = { id: string; name: string; active: boolean; products: AdminProduct[] }
export type AdminStation = Station & { active: boolean; printerId: string | null; categories: Array<{ categoryId: string }> }
export type PrintSettings = { paper: 80 | 58; textSize: 'NORMAL' | 'GRANDE'; title: string; header: string; footer: string; tips: number[] }
export type Printer = { id: string; name: string; systemName: string; paper: 80 | 58; accents: boolean }
export type Printing = {
  agent: { linked: boolean; seenAt: string | null; online: boolean; printers: string[] }
  printers: Printer[]
  billPrinterId: string | null
  recent: Array<{ id: string; title: string; status: 'PENDIENTE' | 'IMPRESO' | 'ERROR' | 'VENCIDO'; error: string | null; createdAt: string; printer: string }>
}
export type AdminConfig = { businessId: string; stations: AdminStation[]; categories: AdminCategory[]; modifierGroups: ModifierGroup[]; print: PrintSettings; staffDiscountPct?: number; managerAddsProducts?: boolean }

export type PosCustomer = { id: string; name: string; phone: string | null; email: string | null; address: string | null; notes: string | null; orders?: number; birthDay?: number | null; birthMonth?: number | null; contactOk?: boolean }
export type CustomerHistory = {
  stats: { orders: number; spent: string; averageTicket: string; lastAt: string | null; firstAt: string | null; cancelled: number }
  favorites: Array<{ name: string; quantity: number }>
  orders: Array<{ id: string; folio: number; at: string; type: string; status: string; total: string; detail: string }>
}
export type CashMoves = { turnOpen: boolean; total: string; added?: string; moves: Array<{ id: string; kind?: 'RETIRO' | 'INGRESO'; amount: string; reason: string; by: string; at: string }> }
// Préstamo a la caja: quién puso el dinero y cuánto falta por pagarle.
export type CashLoan = { id: string; lender: string; envelopeId: string | null; amount: string; paid: string; owed: string; reason: string | null; by: string; at: string; settledAt: string | null; payments: Array<{ at: string; amount: string; fromCash: boolean; by: string }> }
export type CashLoans = { owed: string; pending: CashLoan[]; settled: CashLoan[] }
// Sobres de ahorro. Los saldos solo los ve la administración.
export type EnvelopeItem = {
  id: string
  name: string
  saved: string | null
  behind?: string | null
  target: string | null
  // Se paga cada mes el día `dueDay`, o una sola vez en `due`.
  monthly: boolean
  dueDay: number | null
  due?: string | null
  daysLeft?: number | null
  remaining?: string | null
  // Lo que toca guardar cada día para llegar a tiempo, y lo que falta de hoy.
  daily?: string | null
  savedToday?: string | null
  dueToday?: string
}
export type EnvelopeList = { canManage: boolean; total: string | null; dailyTotal?: string | null; dueTodayTotal?: string | null; envelopes: EnvelopeItem[] }
export type EnvelopeGoal = { target: number; dueDay?: number; dueDate?: string }
export type EnvelopeMoves = { name: string; saved: string; moves: Array<{ id: string; at: string; day: string; kind: 'ABONO' | 'RETIRO'; amount: string; note: string | null }> }
// De dónde salió un préstamo: de un sobre o de una persona.
export type LoanSource = { lender?: string; envelopeId?: string }
// Saldo de tarjeta del mes: lo vendido con tarjeta menos lo pagado con tarjeta.
// Cuenta de un socio con el negocio. Saldo positivo: el socio debe; negativo: el negocio le debe.
export type PartnerVia = 'CAJA' | 'SOBRE' | 'TARJETA' | 'FUERA'
export type PartnerItem = {
  id: string
  name: string
  balance: string
  moves: Array<{ id: string; day: string; direction: 'SALE' | 'ENTRA'; via: PartnerVia; envelope: string | null; amount: string; note: string | null; by: string }>
}
export type PartnerList = { partners: PartnerItem[]; owedToBusiness: string; owedToPartners: string }
export type CardBalance = {
  month: string
  partners?: string
  partnerMoves?: number
  sales: string
  tips: string
  spent: string
  // Comisión del banco: porcentaje por cobro (IVA incluido) y lo que suma en el mes.
  feePct: number
  fee: string
  // Dinero que depositaron a la cuenta para pagar algo; no es venta.
  deposited: string
  deposits: Array<{ id: string; day: string; concept: string; by: string; amount: string; from?: 'FUERA' | 'CAJA' | 'SOBRE'; envelope?: string | null }>
  balance: string
  payments: number
  days: Array<{ day: string; sales: string; spent: string }>
  expenses: Array<{ id: string; day: string; concept: string; notes: string | null; category: string | null; amount: string; canDelete: boolean }>
}
// ---------- Nómina ----------
export type PayrollEmployee = { id: string; name: string; position: string; locationId: string | null; payType: 'DAILY' | 'HOURLY' | 'FIXED'; dailyRate: number | null; hourlyRate: number | null; hourlyRate2?: number | null; halfDayHours?: number | null; halfDayPay?: number | null; rateLabel?: string | null; rateLabel2?: string | null; active?: boolean; biometricId?: string | null; schedule?: Array<{ weekday: number; startTime: string; endTime?: string | null; dayPay?: number | null }> }
export type AttendancePunch = { id: string; clockIn: string; clockOut: string | null; hours: number; source: 'BIOMETRIC' | 'MANUAL'; adjusted: boolean; notes: string | null; hourlyRate?: number | null; lateMinutes?: number | null }
export type AttendanceBucket = { employee: PayrollEmployee; days: Record<string, AttendancePunch[]>; totals: { days: number; hours: number } }
export type PayrollPeriod = { id: string; businessId: string; startDate: string; endDate: string; status: 'DRAFT' | 'REVIEW' | 'CLOSED'; closedAt: string | null; total?: number }
export type PayrollDay = { date: string; clockInLabel: string | null; clockOutLabel: string | null; pactada: string | null; tardinessMin: number; hours: number; dayPay: number; dayDiscount: number; missingPunch: 'ENTRADA' | 'SALIDA' | null; dayFine: number; absent?: boolean; scheduledHours?: number; scheduledEnd?: string | null; halfDay?: boolean }
export type PayrollRow = {
  employeeId: string
  employee: PayrollEmployee
  daysWorked: number
  regularHours: number
  basePay: number
  overtimePay: number
  bonuses: number
  tips: number
  deductions: number
  tardinessMinutes: number
  tardinessDiscount: number
  noCheckCount: number
  noCheckFine: number
  // Sueldo fijo: días que le tocaban y no vino, y lo que se le descuenta por ellos.
  absences?: number
  absenceDiscount?: number
  total: number
  notes: string | null
  // Solo en periodos cerrados: cuándo se pagó, de dónde salió y quién lo anotó.
  paidAt?: string | null
  paidFrom?: 'CAJA' | 'SOBRE' | 'TARJETA' | 'OTRO' | null
  paidBy?: string | null
  days: PayrollDay[]
}
export type PayrollPaid = { employeeId: string; paidAt: string | null; paidFrom: PayrollRow['paidFrom']; paidBy: string | null }
export type ImportRow = { personId?: string; biometricId?: string; nombre?: string; timestamp: string }
export type ImportPreview = {
  rows: ImportRow[]
  countsByEmployee: Array<{ personId: string; empleado: string; count: number; isNewEmployee: boolean; isInactiveEmployee: boolean }>
  warnings: string[]
  nuevos: string[]
  inactivos: string[]
  offsetHours: number
}
export type ImportResult = { creados: number; saltados: number; sinEmpleado: string[]; nuevosCreados?: number; warnings?: string[] }

export type LogEntry = { id: string; at: string; by: string; action: string; detail: string; amount: string | null }
export type PosAccountInfo = { id: string; name: string; discountPct?: number }
export type TurnInfo = { id: string; openedAt: string; openedByName: string; openingCash?: string }
export type TurnRecord = TurnInfo & {
  closedAt: string | null
  closedByName: string | null
  expectedCash: string | null
  countedCash: string | null
  difference: string | null
  notes: string | null
}
export type TurnSummary = {
  orders: number
  cancelled: number
  openOrders: number
  methods: Array<{ method: string; amount: string }>
  sales: string
  tips: string
  discounts: string
  // El total de descuentos, separado por tipo.
  discountDetail?: Array<{ kind: string; label: string; count: number; amount: string; consumed: string; percent: number | null }>
  cash: string
  cashExpenses: string
  cashWithdrawn?: string
  // Efectivo que se metió a la caja durante el turno (cambio, más fondo).
  cashAdded?: string
  expectedCash: string
}
export type TurnState = { turn: TurnInfo | null; summary: TurnSummary | null; last: TurnRecord | null }

export type DayAlert = {
  kind: 'CUENTA_CANCELADA' | 'TODO_CANCELADO' | 'PRODUCTO_CANCELADO' | 'DESCUENTO' | 'PEDIDO_WEB_RECHAZADO' | 'FALTANTE_CAJA' | 'SOBRANTE_CAJA' | 'EMPLEADO_VENCIDO' | 'CUENTA_DE_LA_CASA' | 'CORTESIA'
  orderId: string | null
  folio: number | null
  place: string
  waiter: string | null
  at: string
  by: string | null
  reason: string | null
  amount: string
  detail: string
}

export type SalesDay = {
  alerts?: DayAlert[]
  turns?: TurnRecord[]
  date: string
  summary: {
    sales: number
    total: string
    averageTicket: string
    guests: number
    averagePerGuest: string
    tips: string
    discounts: string
    open: number
    openTotal: string
    cancelled: number
  }
  byMethod: Array<{ method: PayMethod; amount: string; tips: string }>
  byWaiter: Array<{ name: string; sales: number; total: string; tips: string }>
  orders: Array<{
    id: string
    folio: number
    status: OrderStatus
    table: string | null
    waiter: string | null
    guests: number
    openedAt: string
    closedAt: string | null
    total: string
    tips: string
  }>
}

export type ClosingDraft = {
  date: string
  ticketCount: number
  tips: string
  stillOpen: number
  alreadyClosed: number
  lines: Array<{
    channel: 'PISO' | 'RAPPI' | 'UBER_EATS' | 'DIDI_FOOD' | 'EVENTO' | 'OTRO'
    method: PayMethod
    gross: number
  }>
  // Gastos pagados de la caja ese día que este corte va a descontar.
  cashExpenses: number
}

export type StaffMember = { id: string; name: string; position: string; hasPin: boolean; posManager: boolean; canCharge?: boolean; houseAccount?: boolean; active: boolean }

export type MySales = {
  name: string
  sales: number
  total: string
  tips: string
  // Parte de sus propinas que hoy entrega a barra y cocina.
  tipSharePct?: number
  tipShare?: string
  open: number
  openTotal: string
  orders: Array<{ id: string; folio: number; paid: boolean; table: string | null; total: string; tips: string }>
}

export type ExpenseHistory = {
  from: string
  to: string
  count: number
  total: string
  byCategory: Array<{ name: string; total: string }>
  byDay: Array<{ day: string; total: string }>
  expenses: Array<{ id: string; day: string; concept: string; notes?: string | null; amount: string; category: string; supplier?: string | null; by: string | null; at: string; closed: boolean }>
}

// Venta por año y por mes, con lo de este punto de venta y lo traído del sistema anterior.
export type SalesHistory = {
  today: { date: string; total: string | null; orders: number }
  sameDayLastYear: { date: string; total: string | null; orders: number }
  imported: number
  years: Array<{ year: string; total: string; toDate: string; orders: number; days: number; methods: Array<{ name: string; total: string }>; origins: Array<{ name: string; total: string }> }>
  months: Array<{ month: string; total: string; orders: number; days: number }>
}
// Proveedor con la categoría de gasto en la que suele caer lo que se le compra.
export type Supplier = { id: string; name: string; categoryId: string | null }
export type CashExpenses = {
  date: string
  total: string
  pending: string
  categories: Array<{ id: string; name: string }>
  suppliers?: Supplier[]
  expenses: Array<{ id: string; concept: string; amount: string; category: string; supplier?: string | null; by: string | null; at: string; closed: boolean }>
}
export type WebOrder = {
  id: string
  code: string
  // MESA: lo pidió un cliente desde el código QR de su mesa.
  mode: 'RECOGER' | 'DOMICILIO' | 'MESA'
  tableId?: string
  tableName?: string
  guest?: string | null
  customerName: string
  total: string
  createdAt: string
  address?: string
  reference?: string
  location?: { lat: number; lng: number } | null
  payment?: string
  cashWith?: string
  notes?: string
  lines: Array<{ name: string; section?: string; quantity: number; unitPrice: number; details?: string[] }>
  containers?: { count: number; total: number }
  deliveryFee?: number | null
}
export type StatRow = { name: string; category?: string; quantity: number; total: string; cost?: string; profit?: string; foodCost?: number }
export type SupplyUnit = 'PZA' | 'KG' | 'G' | 'LT' | 'ML' | 'CAJA' | 'PAQUETE' | 'BOTELLA'
export type Supply = { id: string; name: string; unit: SupplyUnit; cost: number; category?: string | null }
export type RecipeLine = { itemId: string; quantity: number }
export type CostedProduct = {
  id: string
  name: string
  category: string
  active: boolean
  price: number
  cost: string | null
  lines: RecipeLine[]
  options: Array<{ id: string; name: string; group: string; priceDelta: number }>
  variants: Array<{ optionId: string; cost: string; lines: RecipeLine[] }>
}
export type Costing = { items: Supply[]; products: CostedProduct[] }
export type BranchRow = { businessId: string; name: string; orders: number; total: string; tips: string; average: string; share: number; methods: Array<{ method: string; amount: string }>; top: Array<{ name: string; quantity: number }> }
export type BranchReport = { from: string; to: string; branches: BranchRow[]; total: string; tips: string; orders: number; average: string }
export type MenuCopyPreview = { create: number; newCategories: number; newGroups: number; same: number; repriceCount: number; reprice: Array<{ name: string; before: string; after: string }>; sample: Array<{ name: string; price: string; category: string }> }
export type CartaOption = { id: string; name: string; price: string }
export type CartaGroup = { id: string; name: string; min: number; max: number; options: CartaOption[] }
export type CartaProduct = { id: string; name: string; price: string; soldOut: boolean; photo?: number | null; groups: CartaGroup[] }
export type CartaPhotoList = { categories: Array<{ id: string; name: string; products: Array<{ id: string; name: string; photo: number | null }> }> }
export const cartaPhotoUrl = (productId: string, version: number) => `${API_URL}/carta/photo/${encodeURIComponent(productId)}?v=${version}`
export type CartaMenu = { table?: { id: string; name: string } | null; name: string; address: string | null; open: boolean; categories: Array<{ id: string; name: string; products: CartaProduct[] }> }
export type CartaOrder = { mode: 'RECOGER' | 'DOMICILIO' | 'MESA'; tableId?: string; name?: string; phone?: string; address?: string; reference?: string; payment?: 'Efectivo' | 'Tarjeta' | 'Transferencia'; cashWith?: string; notes?: string; lines: Array<{ productId: string; quantity: number; optionIds: string[]; note?: string }> }
export const publicCarta = (slug: string, tableId = '') => publicRequest<CartaMenu>('GET', `/carta/public/${encodeURIComponent(slug)}${tableId ? `?mesa=${encodeURIComponent(tableId)}` : ''}`)
export const startDemo = () => publicRequest<{ token: string; complete: boolean; hours: number }>('POST', '/demo/start', {})
export const sendCartaOrder = (slug: string, order: CartaOrder) => publicRequest<{ code: string; total: string }>('POST', `/carta/public/${encodeURIComponent(slug)}/orders`, order)
export type FirstSteps = { steps: Array<{ id: string; done: boolean; count: number }>; printers: number; done: boolean }
export type StockRow = { itemId: string; name: string; unit: SupplyUnit; category: string | null; expected: number; used: number; minimum: number | null; low: boolean; cost: number; value: number; countedAt: string }
export type Inventory = { rows: StockRow[]; untracked: Array<{ itemId: string; name: string; unit: SupplyUnit }>; lowCount: number; value: string }
export type CountResult = { itemId: string; name: string; unit: SupplyUnit; expected: number | null; counted: number; difference: number | null; cost: number }
export type StockMove = { id: string; kind: 'ENTRADA' | 'AJUSTE' | 'CONTEO'; quantity: number; expected: number | null; unitCost: number | null; note: string | null; byName: string | null; at: string }
export type ProductStats = {
  from: string
  to: string
  days: number
  summary: { orders: number; guests: number; pieces: number; gross: string; discounts: string; total: string; averageTicket: string }
  products: StatRow[]
  categories: StatRow[]
  options: StatRow[]
  hours: Array<{ hour: number; orders: number; total: string }>
  weekdays: Array<{ weekday: number; orders: number; total: string }>
  // De lo que tiene receta: costo, su venta, food cost y qué parte de la venta cubre.
  costing: { cost: string; sales: string; foodCost: number | null; coverage: number }
}

export const posApi = {
  terminalInfo: (code: string) =>
    publicRequest<{ location: { id: string; name: string }; business: string }>('GET', `/pos/terminal/${encodeURIComponent(code)}`),
  terminalLogin: (code: string, pin: string) =>
    publicRequest<{ token: string; staff: { id: string; name: string; manager: boolean; canCharge?: boolean }; location: { id: string; name: string } }>(
      'POST',
      `/pos/terminal/${encodeURIComponent(code)}/login`,
      { pin },
    ),
  terminalLink: (token: string, locationId: string) => request<{ code: string | null }>(token, 'GET', `/locations/${locationId}/pos/terminal-link`),
  newTerminalLink: (token: string, locationId: string) => request<{ code: string }>(token, 'POST', `/locations/${locationId}/pos/terminal-link`),
  staffInfo: (token: string, locationId: string) => request<{ requirePin: boolean }>(token, 'GET', `/locations/${locationId}/pos/staff`),
  staffLogin: (token: string, locationId: string, pin: string) =>
    request<{ token: string; staff: { id: string; name: string; manager: boolean; canCharge?: boolean } }>(token, 'POST', `/locations/${locationId}/pos/staff/login`, { pin }),
  staffList: (token: string, businessId: string) => request<{ staff: StaffMember[] }>(token, 'GET', `/businesses/${businessId}/pos/staff`),
  staffCreate: (token: string, businessId: string, payload: { name: string; pin?: string; position: string }) =>
    request<{ staff: StaffMember }>(token, 'POST', `/businesses/${businessId}/pos/staff`, payload),
  staffPatch: (token: string, businessId: string, employeeId: string, payload: { pin?: string | null; posManager?: boolean; position?: string; houseAccount?: boolean; canCharge?: boolean }) =>
    request<{ staff: StaffMember }>(token, 'PATCH', `/businesses/${businessId}/pos/staff/${employeeId}`, payload),
  staffRemove: (token: string, businessId: string, employeeId: string) =>
    request<{ ok: true }>(token, 'DELETE', `/businesses/${businessId}/pos/staff/${employeeId}`),
  closingDraft: (token: string, locationId: string, date: string) =>
    request<ClosingDraft>(token, 'GET', `/locations/${locationId}/pos/closing-draft?date=${encodeURIComponent(date)}`),
  createClosing: (
    token: string,
    locationId: string,
    payload: {
      date: string
      type: 'MATUTINO' | 'VESPERTINO' | 'NOCTURNO' | 'UNICO'
      openingCash: number
      cashWithdrawn: number
      countedCash: number
      ticketCount: number
      notes?: string
      includeCashExpenses?: boolean
      lines: ClosingDraft['lines']
    },
  ) => request<{ cashStatus: 'CUADRO' | 'FALTANTE'; closing: { difference: string } }>(token, 'POST', `/locations/${locationId}/shift-closings`, payload),
  costing: (token: string, businessId: string) => request<Costing>(token, 'GET', `/businesses/${businessId}/pos/costing`),
  importMenu: (token: string, businessId: string, rows: Array<{ name: string; price: number; category: string }>) =>
    request<{ created: number; categoriesCreated: number; skipped: string[]; skippedCount: number }>(token, 'POST', `/businesses/${businessId}/pos/menu-import`, { rows }),
  branchReport: (token: string, from: string, to: string) => request<BranchReport>(token, 'GET', `/pos/branches/report?from=${from}&to=${to}`),
  menuCopyPreview: (token: string, targetId: string, fromId: string) => request<MenuCopyPreview>(token, 'GET', `/businesses/${targetId}/pos/menu-copy?from=${fromId}`),
  menuCopy: (token: string, targetId: string, fromId: string, updatePrices: boolean) =>
    request<{ created: number; newCategories: number; newGroups: number; repriced: number; same: number }>(token, 'POST', `/businesses/${targetId}/pos/menu-copy`, { from: fromId, updatePrices }),
  cartaPhotos: (token: string, businessId: string) => request<CartaPhotoList>(token, 'GET', `/businesses/${businessId}/pos/carta-photos`),
  saveCartaPhoto: (token: string, businessId: string, productId: string, image: string) => request<{ photo: number }>(token, 'PUT', `/businesses/${businessId}/pos/carta-photos/${productId}`, { image }),
  removeCartaPhoto: (token: string, businessId: string, productId: string) => request<{ photo: null }>(token, 'DELETE', `/businesses/${businessId}/pos/carta-photos/${productId}`),
  carta: (token: string, locationId: string) => request<{ on: boolean; url: string }>(token, 'GET', `/locations/${locationId}/pos/carta`),
  saveCarta: (token: string, locationId: string, on: boolean) => request<{ on: boolean; url: string }>(token, 'PUT', `/locations/${locationId}/pos/carta`, { on }),
  firstSteps: (token: string, locationId: string) => request<FirstSteps>(token, 'GET', `/locations/${locationId}/pos/first-steps`),
  inventory: (token: string, locationId: string) => request<Inventory>(token, 'GET', `/locations/${locationId}/pos/inventory`),
  stockEntry: (token: string, locationId: string, payload: { itemId: string; quantity: number; unitCost?: number; note?: string }) =>
    request<{ ok: true }>(token, 'POST', `/locations/${locationId}/pos/inventory/entries`, payload),
  stockAdjust: (token: string, locationId: string, payload: { itemId: string; quantity: number; note: string }) =>
    request<{ ok: true }>(token, 'POST', `/locations/${locationId}/pos/inventory/adjustments`, payload),
  stockCount: (token: string, locationId: string, payload: { lines: Array<{ itemId: string; counted: number }>; note?: string }) =>
    request<{ results: CountResult[]; differenceValue: string }>(token, 'POST', `/locations/${locationId}/pos/inventory/counts`, payload),
  stockMinimum: (token: string, locationId: string, payload: { itemId: string; minimum: number | null }) =>
    request<{ ok: true }>(token, 'PUT', `/locations/${locationId}/pos/inventory/minimum`, payload),
  stockMoves: (token: string, locationId: string, itemId: string) => request<{ moves: StockMove[] }>(token, 'GET', `/locations/${locationId}/pos/inventory/moves?itemId=${itemId}`),
  saveRecipe: (token: string, businessId: string, productId: string, payload: { optionId: string | null; lines: RecipeLine[] }) =>
    request<{ ok: true }>(token, 'PUT', `/businesses/${businessId}/pos/recipes/${productId}`, payload),
  createSupply: (token: string, businessId: string, payload: { name: string; unit: SupplyUnit; cost: number }) =>
    request<{ item: Supply }>(token, 'POST', `/businesses/${businessId}/pos/supplies`, payload),
  patchSupply: (token: string, businessId: string, itemId: string, payload: Partial<{ name: string; unit: SupplyUnit; cost: number }>) =>
    request<{ item: Supply }>(token, 'PATCH', `/businesses/${businessId}/pos/supplies/${itemId}`, payload),
  salesHistory: (token: string, locationId: string) => request<SalesHistory>(token, 'GET', `/locations/${locationId}/pos/sales-history`),
  expenseHistory: (token: string, locationId: string, from: string, to: string) =>
    request<ExpenseHistory>(token, 'GET', `/locations/${locationId}/pos/cash-expenses/history?from=${from}&to=${to}`),
  cashExpenses: (token: string, locationId: string) => request<CashExpenses>(token, 'GET', `/locations/${locationId}/pos/cash-expenses`),
  addSupplier: (token: string, locationId: string, payload: { name: string; categoryId?: string | null }) =>
    request<{ suppliers: Supplier[] }>(token, 'POST', `/locations/${locationId}/pos/suppliers`, payload),
  patchSupplier: (token: string, locationId: string, supplierId: string, payload: { name?: string; categoryId?: string | null; active?: boolean }) =>
    request<{ suppliers: Supplier[] }>(token, 'PATCH', `/locations/${locationId}/pos/suppliers/${supplierId}`, payload),
  addCashExpense: (token: string, locationId: string, payload: { concept?: string; amount: number; categoryId?: string; supplierId?: string; notes?: string }) =>
    request<CashExpenses>(token, 'POST', `/locations/${locationId}/pos/cash-expenses`, payload),
  moveCashExpense: (token: string, locationId: string, expenseId: string, categoryId: string) =>
    request<{ category: string }>(token, 'PATCH', `/locations/${locationId}/pos/cash-expenses/${expenseId}`, { categoryId }),
  noteCashExpense: (token: string, locationId: string, expenseId: string, notes: string) =>
    request<{ notes: string | null }>(token, 'PATCH', `/locations/${locationId}/pos/cash-expenses/${expenseId}`, { notes }),
  removeCashExpense: (token: string, locationId: string, expenseId: string) =>
    request<CashExpenses>(token, 'DELETE', `/locations/${locationId}/pos/cash-expenses/${expenseId}`),
  productStats: (token: string, locationId: string, from: string, to: string) =>
    request<ProductStats>(token, 'GET', `/locations/${locationId}/pos/product-sales?from=${from}&to=${to}`),
  mySales: (token: string, locationId: string) => request<MySales>(token, 'GET', `/locations/${locationId}/pos/my-sales`),
  sales: (token: string, locationId: string, date: string) =>
    request<SalesDay>(token, 'GET', `/locations/${locationId}/pos/sales?date=${encodeURIComponent(date)}`),
  adminConfig: (token: string, locationId: string) =>
    request<AdminConfig>(token, 'GET', `/locations/${locationId}/pos/config?all=true`),
  createCategory: (token: string, businessId: string, name: string) =>
    request<{ category: { id: string } }>(token, 'POST', `/businesses/${businessId}/menu/categories`, { name }),
  patchCategory: (token: string, businessId: string, categoryId: string, payload: { name?: string; active?: boolean }) =>
    request<{ category: { id: string } }>(token, 'PATCH', `/businesses/${businessId}/menu/categories/${categoryId}`, payload),
  createProduct: (token: string, businessId: string, payload: { categoryId: string; name: string; price: number }) =>
    request<{ product: { id: string } }>(token, 'POST', `/businesses/${businessId}/menu/products`, payload),
  menuOrder: (token: string, businessId: string, payload: { categoryIds: string[] } | { categoryId: string; productIds: string[] }) =>
    request<{ ok: true }>(token, 'PUT', `/businesses/${businessId}/menu/order`, payload),
  removeProduct: (token: string, businessId: string, productId: string) =>
    request<{ ok: true }>(token, 'DELETE', `/businesses/${businessId}/menu/products/${productId}`),
  removeCategory: (token: string, businessId: string, categoryId: string) =>
    request<{ ok: true }>(token, 'DELETE', `/businesses/${businessId}/menu/categories/${categoryId}`),
  createGroup: (token: string, businessId: string, payload: GroupDraft) =>
    request<{ group: ModifierGroup }>(token, 'POST', `/businesses/${businessId}/menu/modifier-groups`, payload),
  saveGroup: (token: string, businessId: string, groupId: string, payload: GroupDraft) =>
    request<{ group: ModifierGroup }>(token, 'PUT', `/businesses/${businessId}/menu/modifier-groups/${groupId}`, payload),
  removeGroup: (token: string, businessId: string, groupId: string) =>
    request<{ ok: true }>(token, 'DELETE', `/businesses/${businessId}/menu/modifier-groups/${groupId}`),
  payItems: (
    token: string,
    orderId: string,
    items: Array<{ itemId: string; quantity: number }>,
    payments: Array<{ method: string; amount: number; tip?: number }>,
  ) => request<{ order: Order; closed: boolean }>(token, 'POST', `/pos/orders/${orderId}/pay-items`, { items, payments }),
  patchProduct: (
    token: string,
    businessId: string,
    productId: string,
    payload: { name?: string; price?: number; active?: boolean; categoryId?: string; modifierGroupIds?: string[]; days?: number[] },
  ) => request<{ product: { id: string } }>(token, 'PATCH', `/businesses/${businessId}/menu/products/${productId}`, payload),
  createStation: (token: string, locationId: string, payload: { name: string; kind: 'PRODUCCION' | 'DESPACHO' }) =>
    request<{ station: { id: string } }>(token, 'POST', `/locations/${locationId}/pos/stations`, payload),
  patchStation: (
    token: string,
    stationId: string,
    payload: { name?: string; warnAfterMin?: number; lateAfterMin?: number; active?: boolean; categoryIds?: string[]; printerId?: string | null },
  ) => request<{ station: { id: string } }>(token, 'PATCH', `/pos/stations/${stationId}`, payload),
  stations: (token: string, locationId: string) =>
    request<{ stations: Station[] }>(token, 'GET', `/locations/${locationId}/pos/config`),
  tickets: (token: string, stationId: string) =>
    request<{ station: Station; serverTime: string; tickets: Ticket[] }>(token, 'GET', `/pos/stations/${stationId}/tickets`),
  itemReady: (token: string, itemId: string) =>
    request<{ item: { id: string } }>(token, 'POST', `/pos/order-items/${itemId}/ready`),
  itemDelivered: (token: string, itemId: string) =>
    request<{ item: { id: string } }>(token, 'POST', `/pos/order-items/${itemId}/delivered`),
  floor: (token: string, locationId: string) =>
    request<{ areas: FloorArea[]; ordersWithoutTable: OrderSummary[]; turn?: TurnInfo | null }>(token, 'GET', `/locations/${locationId}/pos/floor`),
  turn: (token: string, locationId: string) => request<TurnState>(token, 'GET', `/locations/${locationId}/pos/turn`),
  openTurn: (token: string, locationId: string, openingCash: number) =>
    request<{ turn: TurnRecord }>(token, 'POST', `/locations/${locationId}/pos/turn/open`, { openingCash }),
  closeTurn: (token: string, locationId: string, countedCash: number, notes: string, carryOpen = false, loan: LoanSource = {}) =>
    request<{ turn: TurnRecord }>(token, 'POST', `/locations/${locationId}/pos/turn/close`, { countedCash, ...(notes ? { notes } : {}), ...(carryOpen ? { carryOpen: true } : {}), ...loan }),
  config: (token: string, locationId: string) =>
    request<{ categories: MenuCategory[]; modifierGroups: ModifierGroup[]; print: PrintSettings; billPrinter: boolean; frequent?: string[]; staffDiscountPct?: number; managerAddsProducts?: boolean }>(token, 'GET', `/locations/${locationId}/pos/config`),
  printing: (token: string, locationId: string) => request<Printing>(token, 'GET', `/locations/${locationId}/pos/printing`),
  newAgentKey: (token: string, locationId: string) => request<{ key: string }>(token, 'POST', `/locations/${locationId}/pos/agent-key`),
  createPrinter: (token: string, locationId: string, payload: { name: string; systemName: string; paper: 80 | 58 }) =>
    request<{ printer: Printer }>(token, 'POST', `/locations/${locationId}/pos/printers`, payload),
  patchPrinter: (token: string, printerId: string, payload: Partial<Omit<Printer, 'id'>>) =>
    request<{ printer: Printer }>(token, 'PATCH', `/pos/printers/${printerId}`, payload),
  removePrinter: (token: string, printerId: string) => request<{ ok: true }>(token, 'DELETE', `/pos/printers/${printerId}`),
  testPrinter: (token: string, printerId: string) => request<{ ok: true }>(token, 'POST', `/pos/printers/${printerId}/test`),
  setBillPrinter: (token: string, locationId: string, printerId: string | null) =>
    request<{ billPrinterId: string | null }>(token, 'PUT', `/locations/${locationId}/pos/bill-printer`, { printerId }),
  webOrders: (token: string, locationId: string) => request<{ enabled: boolean; orders: WebOrder[] }>(token, 'GET', `/locations/${locationId}/pos/web-orders`),
  acceptWebOrder: (token: string, webOrderId: string) => request<{ order: Order }>(token, 'POST', `/pos/web-orders/${webOrderId}/accept`),
  rejectWebOrder: (token: string, webOrderId: string) => request<{ ok: true }>(token, 'POST', `/pos/web-orders/${webOrderId}/reject`),
  webKey: (token: string, locationId: string) => request<{ key: string | null }>(token, 'GET', `/locations/${locationId}/pos/web-key`),
  newWebKey: (token: string, locationId: string) => request<{ key: string }>(token, 'POST', `/locations/${locationId}/pos/web-key`),
  setSoldOut: (token: string, productId: string, soldOut: boolean) =>
    request<{ soldOut: boolean }>(token, 'POST', `/pos/products/${productId}/sold-out`, { soldOut }),
  // Sin más datos imprime la cuenta completa; con comensal o con productos elegidos, una cuenta parcial.
  printBill: (token: string, orderId: string, seat?: number, items?: Array<{ itemId: string; quantity: number }>) =>
    request<{ printer: string }>(token, 'POST', `/pos/orders/${orderId}/print-bill`, items ? { items } : seat ? { seat } : {}),
  // Abono: un pago a cuenta que deja la mesa abierta.
  deposit: (token: string, orderId: string, payments: Array<{ method: string; amount: number; tip?: number }>) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/deposit`, { payments }),
  patchOrder: (token: string, orderId: string, payload: { guests?: number; separate?: boolean }) =>
    request<{ order: Order }>(token, 'PATCH', `/pos/orders/${orderId}`, payload),
  seatItem: (token: string, itemId: string, seat: number | null) =>
    request<{ order: Order }>(token, 'POST', `/pos/order-items/${itemId}/seat`, { seat }),
  savePrint: (token: string, locationId: string, payload: PrintSettings) =>
    request<{ print: PrintSettings }>(token, 'PUT', `/locations/${locationId}/pos/print`, payload),
  createArea: (token: string, locationId: string, name: string) =>
    request<{ area: { id: string } }>(token, 'POST', `/locations/${locationId}/pos/areas`, { name }),
  orderAreas: (token: string, locationId: string, areaIds: string[]) =>
    request<{ ok: true }>(token, 'PUT', `/locations/${locationId}/pos/areas/order`, { areaIds }),
  renameArea: (token: string, areaId: string, name: string) =>
    request<{ area: { id: string } }>(token, 'PATCH', `/pos/areas/${areaId}`, { name }),
  deleteArea: (token: string, areaId: string) => request<{ deleted: boolean }>(token, 'DELETE', `/pos/areas/${areaId}`),
  createTable: (
    token: string,
    areaId: string,
    payload: { name: string; seats: number; shape: TableShape; posX: number; posY: number },
  ) => request<{ table: FloorTable }>(token, 'POST', `/pos/areas/${areaId}/tables`, payload),
  patchTable: (token: string, tableId: string, payload: { shape?: TableShape; seats?: number; name?: string; active?: boolean }) =>
    request<{ table: FloorTable }>(token, 'PATCH', `/pos/tables/${tableId}`, payload),
  saveLayout: (token: string, areaId: string, tables: Array<{ id: string; posX: number; posY: number }>) =>
    request<{ saved: number }>(token, 'PUT', `/pos/areas/${areaId}/layout`, { tables }),
  customerBirthdays: (token: string, locationId: string, month: number) => request<{ customers: PosCustomer[] }>(token, 'GET', `/locations/${locationId}/pos/customers-birthdays?month=${month}`),
  customersExport: (token: string, locationId: string) => request<{ customers: Array<PosCustomer & { source: string | null }> }>(token, 'GET', `/locations/${locationId}/pos/customers-export`),
  customers: (token: string, locationId: string, q: string, all = false) =>
    request<{ customers: PosCustomer[]; total: number }>(token, 'GET', `/locations/${locationId}/pos/customers?q=${encodeURIComponent(q)}${all ? '&all=1' : ''}`),
  updateCustomer: (token: string, customerId: string, payload: { name?: string; phone?: string; address?: string; notes?: string }) =>
    request<{ customer: PosCustomer }>(token, 'PATCH', `/pos/customers/${customerId}`, payload),
  customerHistory: (token: string, customerId: string) => request<CustomerHistory>(token, 'GET', `/pos/customers/${customerId}/history`),
  deleteCustomer: (token: string, customerId: string) => request<{ ok: true }>(token, 'DELETE', `/pos/customers/${customerId}`),
  openOrder: (
    token: string,
    locationId: string,
    payload:
      | { tableId: string; guests: number; separate?: boolean }
      | { type: 'PARA_LLEVAR' | 'ENTREGA'; customerName: string; customerPhone?: string; customerAddress?: string; scheduledAt?: string }
      | { type: 'EMPLEADO'; employeeId: string }
      | { type: 'CUENTA'; accountId: string },
  ) =>
    request<{ order: Order }>(token, 'POST', `/locations/${locationId}/pos/orders`, payload),
  accounts: (token: string, locationId: string) => request<{ accounts: PosAccountInfo[] }>(token, 'GET', `/locations/${locationId}/pos/accounts`),
  createAccount: (token: string, locationId: string, name: string, discountPct: number) =>
    request<{ account: PosAccountInfo }>(token, 'POST', `/locations/${locationId}/pos/accounts`, { name, discountPct }),
  removeAccount: (token: string, locationId: string, accountId: string) => request<{ ok: true }>(token, 'DELETE', `/locations/${locationId}/pos/accounts/${accountId}`),
  employees: (token: string, locationId: string) => request<{ employees: Array<{ id: string; name: string }> }>(token, 'GET', `/locations/${locationId}/pos/employees`),
  closeHouse: (token: string, orderId: string) => request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/close-house`),
  deleteOrder: (token: string, orderId: string) => request<{ ok: true }>(token, 'DELETE', `/pos/orders/${orderId}`),
  order: (token: string, orderId: string) => request<{ order: Order }>(token, 'GET', `/pos/orders/${orderId}`),
  addItems: (
    token: string,
    orderId: string,
    items: Array<{ productId: string; quantity: number; notes?: string; seat?: number; course?: number; modifierOptionIds?: string[] }>,
  ) => request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/items`, { items }),
  // Descuento al personal si paga su cuenta en la semana.
  setManagerProducts: (token: string, businessId: string, enabled: boolean) => request<{ managerAddsProducts: boolean }>(token, 'PUT', `/businesses/${businessId}/pos/manager-products`, { enabled }),
  setStaffDiscount: (token: string, locationId: string, percent: number) => request<{ staffDiscountPct: number }>(token, 'PUT', `/locations/${locationId}/pos/staff-discount`, { percent }),
  // Vuelve a capturar lo último que se envió de la cuenta; queda pendiente de enviar.
  orderWaiters: (token: string, orderId: string) => request<{ current: string | null; waiters: Array<{ id: string; name: string }> }>(token, 'GET', `/pos/orders/${orderId}/waiters`),
  changeWaiter: (token: string, orderId: string, staffId: string) => request<{ order: Order }>(token, 'PATCH', `/pos/orders/${orderId}/waiter`, { staffId }),
  scheduleOrder: (token: string, orderId: string, scheduledAt: string | null) => request<{ order: Order }>(token, 'PATCH', `/pos/orders/${orderId}/schedule`, { scheduledAt }),
  reprintTicket: (token: string, orderId: string, what: { sentAt?: string; itemId?: string } = {}) => request<{ printed: number; items: number }>(token, 'POST', `/pos/orders/${orderId}/reprint`, what),
  repeatRound: (token: string, orderId: string) => request<{ order: Order; repeated: number }>(token, 'POST', `/pos/orders/${orderId}/repeat-round`),
  send: (token: string, orderId: string, course?: number) =>
    request<{ order: Order; sent: number; withoutStation: string[] }>(token, 'POST', `/pos/orders/${orderId}/send`, course ? { course } : {}),
  courseItem: (token: string, itemId: string, course: number) =>
    request<{ item: OrderItem }>(token, 'PATCH', `/pos/order-items/${itemId}`, { course }),
  requestBill: (token: string, orderId: string) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/request-bill`),
  noteItem: (token: string, itemId: string, notes: string) =>
    request<{ item: OrderItem }>(token, 'PATCH', `/pos/order-items/${itemId}`, { notes }),
  cancelOrder: (token: string, orderId: string, reason: string) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/cancel`, { reason }),
  cancelItem: (token: string, itemId: string, reason: string) =>
    request<{ item: OrderItem }>(token, 'POST', `/pos/order-items/${itemId}/cancel`, { reason }),
  moveOrder: (token: string, orderId: string, tableId: string) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/move`, { tableId }),
  reservations: (token: string, locationId: string, date?: string) =>
    request<{ date: string; day: Reservation[]; pending: Reservation[] }>(token, 'GET', `/locations/${locationId}/pos/reservations${date ? `?date=${date}` : ''}`),
  createReservation: (token: string, locationId: string, data: ReservationInput) =>
    request<{ reservation: Reservation }>(token, 'POST', `/locations/${locationId}/pos/reservations`, data),
  updateReservation: (token: string, reservationId: string, data: Partial<ReservationInput> & { status?: ReservationStatus }) =>
    request<{ reservation: Reservation }>(token, 'PATCH', `/pos/reservations/${reservationId}`, data),
  mergeOrder: (token: string, orderId: string, tableId: string) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/merge`, { tableId }),
  moveItems: (token: string, orderId: string, tableId: string, itemIds: string[]) =>
    request<{ order: Order; target: Order }>(token, 'POST', `/pos/orders/${orderId}/move-items`, { tableId, itemIds }),
  ready: (token: string, locationId: string) => request<{ tickets: ReadyTicket[]; total: number }>(token, 'GET', `/locations/${locationId}/pos/ready`),
  markDelivered: (token: string, orderId: string, itemIds?: string[]) =>
    request<{ delivered: number }>(token, 'POST', `/pos/orders/${orderId}/delivered`, itemIds ? { itemIds } : {}),
  setDiscount: (token: string, orderId: string, discount: number, reason: string) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/discount`, { discount, ...(reason ? { discountReason: reason } : {}) }),
  pay: (
    token: string,
    orderId: string,
    payments: Array<{ method: PayMethod; amount: number; tip?: number }>,
    discount = 0,
    extra: { reason?: string; courtesy?: boolean } = {},
  ) =>
    request<{ order: Order }>(token, 'POST', `/pos/orders/${orderId}/pay`, {
      payments,
      ...(discount > 0 ? { discount } : {}),
      ...(extra.reason ? { discountReason: extra.reason } : {}),
      ...(extra.courtesy ? { courtesy: true } : {}),
    }),
  cashMoves: (token: string, locationId: string) => request<CashMoves>(token, 'GET', `/locations/${locationId}/pos/cash-moves`),
  addCashMove: (token: string, locationId: string, amount: number, reason: string, kind: 'RETIRO' | 'INGRESO' = 'RETIRO', loan: LoanSource = {}) =>
    request<CashMoves>(token, 'POST', `/locations/${locationId}/pos/cash-moves`, { amount, reason, kind, ...loan }),
  attendance: (token: string, locationId: string, from: string, to: string) =>
    request<{ items: AttendanceBucket[] }>(token, 'GET', `/locations/${locationId}/attendance?from=${from}&to=${to}`),
  // `extra` lleva la tarifa por hora de ese día (si fue distinta) y los minutos de retardo que se cobran.
  addAttendance: (token: string, employeeId: string, clockIn: string, clockOut?: string, extra: { hourlyRate?: number | null; lateMinutes?: number | null } = {}) =>
    request<{ attendance: { id: string } }>(token, 'POST', `/employees/${employeeId}/attendance`, { clockIn, ...(clockOut ? { clockOut } : {}), notes: 'Capturado a mano', ...extra }),
  patchAttendance: (token: string, attendanceId: string, clockIn: string, clockOut: string | null, extra: { hourlyRate?: number | null; lateMinutes?: number | null } = {}) =>
    request<{ attendance: { id: string } }>(token, 'PATCH', `/attendance/${attendanceId}`, { clockIn, clockOut, ...extra }),
  removeAttendance: (token: string, attendanceId: string) => request<{ deleted: boolean }>(token, 'DELETE', `/attendance/${attendanceId}`),
  previewImport: async (token: string, locationId: string, file: File, offsetHours: number): Promise<ImportPreview> => {
    const form = new FormData()
    form.append('file', file)
    form.append('offsetHours', String(offsetHours))
    const response = await fetch(`${API_URL}/locations/${locationId}/attendance/import/preview`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
    const json = await response.json().catch(() => null)
    if (!response.ok) throw new Error(json?.error || 'No se pudo leer el archivo')
    return json as ImportPreview
  },
  importAttendance: (token: string, locationId: string, rows: ImportRow[], offsetHours: number) =>
    request<ImportResult>(token, 'POST', `/locations/${locationId}/attendance/import`, { rows, offsetHours }),
  payrollEmployees: (token: string, businessId: string) => request<{ items: PayrollEmployee[] }>(token, 'GET', `/businesses/${businessId}/employees`),
  setPayRate: (token: string, businessId: string, employeeId: string, payload: { payType?: 'DAILY' | 'HOURLY' | 'FIXED'; dailyRate?: number; hourlyRate?: number; hourlyRate2?: number | null; halfDayHours?: number | null; halfDayPay?: number | null; rateLabel?: string | null; rateLabel2?: string | null }) =>
    request<{ employee: PayrollEmployee }>(token, 'PATCH', `/businesses/${businessId}/employees/${employeeId}`, payload),
  // Hora de entrada pactada por día de la semana (0 = domingo). Los días sin hora no cuentan retardo.
  setSchedule: (token: string, employeeId: string, schedule: Array<{ weekday: number; startTime: string; endTime?: string | null; dayPay?: number | null }>) =>
    request<{ schedule: Array<{ weekday: number; startTime: string; endTime?: string | null; dayPay?: number | null }> }>(token, 'PUT', `/employees/${employeeId}/schedule`, { schedule }),
  payrollPeriods: (token: string, businessId: string) => request<{ items: PayrollPeriod[] }>(token, 'GET', `/businesses/${businessId}/payroll-periods`),
  addPayrollPeriod: (token: string, businessId: string, startDate: string, endDate: string) =>
    request<{ period: PayrollPeriod }>(token, 'POST', `/businesses/${businessId}/payroll-periods`, { startDate, endDate }),
  payrollPeriod: (token: string, periodId: string) => request<{ period: PayrollPeriod; rows: PayrollRow[] }>(token, 'GET', `/payroll-periods/${periodId}`),
  setPayrollExtras: (token: string, periodId: string, employeeId: string, payload: { bonuses?: number; deductions?: number; overtimePay?: number }) =>
    request<{ entry: { id: string } }>(token, 'PUT', `/payroll-periods/${periodId}/entries/${employeeId}`, payload),
  closePayroll: (token: string, periodId: string) => request<{ period: PayrollPeriod }>(token, 'POST', `/payroll-periods/${periodId}/close`),
  reopenPayroll: (token: string, periodId: string) => request<{ period: PayrollPeriod }>(token, 'POST', `/payroll-periods/${periodId}/reopen`),
  payPayroll: (token: string, locationId: string, periodId: string, employeeId: string, from: 'CAJA' | 'SOBRE' | 'TARJETA' | 'OTRO', envelopeId?: string) =>
    request<PayrollPaid>(token, 'POST', `/locations/${locationId}/pos/payroll/${periodId}/pay`, { employeeId, from, ...(envelopeId ? { envelopeId } : {}) }),
  unpayPayroll: (token: string, locationId: string, periodId: string, employeeId: string) =>
    request<PayrollPaid>(token, 'DELETE', `/locations/${locationId}/pos/payroll/${periodId}/pay/${employeeId}`),
  cardBalance: (token: string, locationId: string, month: string) => request<CardBalance>(token, 'GET', `/locations/${locationId}/pos/card-balance?month=${month}`),
  setCardFee: (token: string, locationId: string, percent: number, month: string) => request<CardBalance>(token, 'PUT', `/locations/${locationId}/pos/card-fee`, { percent, month }),
  addCardDeposit: (token: string, locationId: string, payload: { concept: string; amount: number; date: string; from?: 'FUERA' | 'CAJA' | 'SOBRE'; envelopeId?: string }) => request<CardBalance>(token, 'POST', `/locations/${locationId}/pos/card-deposits`, payload),
  removeCardDeposit: (token: string, locationId: string, moveId: string) => request<CardBalance>(token, 'DELETE', `/locations/${locationId}/pos/card-deposits/${moveId}`),
  addCardExpense: (token: string, locationId: string, payload: { concept: string; amount: number; date: string; notes?: string }) =>
    request<CardBalance>(token, 'POST', `/locations/${locationId}/pos/card-expenses`, payload),
  removeCardExpense: (token: string, locationId: string, expenseId: string) => request<CardBalance>(token, 'DELETE', `/locations/${locationId}/pos/card-expenses/${expenseId}`),
  loans: (token: string, locationId: string) => request<CashLoans>(token, 'GET', `/locations/${locationId}/pos/loans`),
  payLoan: (token: string, locationId: string, loanId: string, amount: number, fromCash: boolean) =>
    request<CashLoans>(token, 'POST', `/locations/${locationId}/pos/loans/${loanId}/pay`, { amount, fromCash }),
  envelopes: (token: string, locationId: string) => request<EnvelopeList>(token, 'GET', `/locations/${locationId}/pos/envelopes`),
  addEnvelope: (token: string, locationId: string, name: string, goal: EnvelopeGoal) => request<EnvelopeList>(token, 'POST', `/locations/${locationId}/pos/envelopes`, { name, ...goal }),
  setEnvelopeGoal: (token: string, locationId: string, envelopeId: string, goal: EnvelopeGoal) => request<EnvelopeList>(token, 'PATCH', `/locations/${locationId}/pos/envelopes/${envelopeId}`, goal),
  moveEnvelope: (token: string, locationId: string, envelopeId: string, kind: 'ABONO' | 'RETIRO', amount: number, note: string, fromCash = false) =>
    request<EnvelopeList>(token, 'POST', `/locations/${locationId}/pos/envelopes/${envelopeId}/moves`, { kind, amount, note, ...(fromCash ? { fromCash: true } : {}) }),
  fundEnvelopes: (token: string, locationId: string, moves: Array<{ envelopeId: string; amount: number }>, note: string, fromCash = false) =>
    request<EnvelopeList>(token, 'POST', `/locations/${locationId}/pos/envelopes-fund`, { moves, note, ...(fromCash ? { fromCash: true } : {}) }),
  partners: (token: string, locationId: string) => request<PartnerList>(token, 'GET', `/locations/${locationId}/pos/partners`),
  addPartner: (token: string, locationId: string, name: string) => request<PartnerList>(token, 'POST', `/locations/${locationId}/pos/partners`, { name }),
  updatePartner: (token: string, locationId: string, partnerId: string, payload: { name?: string; active?: false }) => request<PartnerList>(token, 'PATCH', `/locations/${locationId}/pos/partners/${partnerId}`, payload),
  addPartnerMove: (token: string, locationId: string, partnerId: string, payload: { direction: 'SALE' | 'ENTRA'; amount: number; via: PartnerVia; note: string; envelopeId?: string; date?: string }) =>
    request<PartnerList>(token, 'POST', `/locations/${locationId}/pos/partners/${partnerId}/moves`, payload),
  removePartnerMove: (token: string, locationId: string, partnerId: string, moveId: string) => request<PartnerList>(token, 'DELETE', `/locations/${locationId}/pos/partners/${partnerId}/moves/${moveId}`),
  envelopeMoves: (token: string, locationId: string, envelopeId: string) => request<EnvelopeMoves>(token, 'GET', `/locations/${locationId}/pos/envelopes/${envelopeId}/moves`),
  summaryWebhook: (token: string, locationId: string) => request<{ url: string }>(token, 'GET', `/locations/${locationId}/pos/summary-webhook`),
  saveSummaryWebhook: (token: string, locationId: string, url: string) => request<{ url: string }>(token, 'PUT', `/locations/${locationId}/pos/summary-webhook`, { url }),
  testSummaryWebhook: (token: string, locationId: string) => request<{ text: string }>(token, 'POST', `/locations/${locationId}/pos/summary-webhook/test`),
  turns: (token: string, locationId: string) => request<{ turns: ClosedTurn[] }>(token, 'GET', `/locations/${locationId}/pos/turns`),
  fixTurn: (token: string, locationId: string, turnId: string, countedCash: number, notes: string) =>
    request<{ turn: ClosedTurn }>(token, 'PATCH', `/locations/${locationId}/pos/turns/${turnId}`, { countedCash, notes }),
  tipShare: (token: string, locationId: string) => request<{ days: number[]; today: number }>(token, 'GET', `/locations/${locationId}/pos/tip-share`),
  saveTipShare: (token: string, locationId: string, days: number[]) => request<{ days: number[] }>(token, 'PUT', `/locations/${locationId}/pos/tip-share`, { days }),
  tipHandover: (token: string, locationId: string, date: string, waiter: string, amount: number) =>
    request<{ waiter: string; delivered: string; by: string }>(token, 'PUT', `/locations/${locationId}/pos/tip-handover`, { date, waiter, amount }),
  tipLog: (token: string, locationId: string, from: string, to: string) => request<TipLog>(token, 'GET', `/locations/${locationId}/pos/tip-log?from=${from}&to=${to}`),
  report: (token: string, locationId: string, date: string) => request<DayReport>(token, 'GET', `/locations/${locationId}/pos/report?date=${date}`),
  log: (token: string, locationId: string, date: string) => request<{ entries: LogEntry[] }>(token, 'GET', `/locations/${locationId}/pos/log?date=${date}`),
  updateAccount: (token: string, locationId: string, accountId: string, discountPct: number) =>
    request<{ account: PosAccountInfo }>(token, 'PATCH', `/locations/${locationId}/pos/accounts/${accountId}`, { discountPct }),
}
