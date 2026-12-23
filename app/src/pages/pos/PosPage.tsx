import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { posApi } from '../../lib/posApi'
import type { MySales, OrderItem, PrintSettings } from '../../lib/posApi'
import { TicketFooter, TicketHeader, TicketStyle } from './ticket'
import { CashExpenses } from './CashExpenses'
import { TurnPanel } from './TurnPanel'
import { ReservationsPanel } from './ReservationsPanel'
import { turnSince } from '../../lib/turnAge'
import { clockLabel } from '../../lib/clock'
import { CashMoves } from './CashMoves'
import { TakeoutForm } from './TakeoutForm'
import { scheduleIso, tomorrowIso } from '../../lib/schedule'
import type { TakeoutRequest } from './TakeoutForm'
import type {
  FloorArea,
  FloorTable,
  MenuCategory,
  MenuProduct,
  ModifierGroup,
  Order,
  OrderSummary,
  TurnInfo,
  ReadyTicket,
  Reservation,
  WebOrder,
  PayMethod,
  TableShape,
} from '../../lib/posApi'
import { getPosStaff, setPosStaff } from '../../lib/posStaff'
import type { PosStaff } from '../../lib/posStaff'
import { useAuth } from '../../state/auth'
import { PinLock } from './PinLock'
import { Toast } from './Toast'
import { SignOut } from './PosNav'
import { PlanLock } from './PlanLock'
import { FirstSteps } from './FirstSteps'
import { usePosLocationId } from '../../lib/posLocation'
import { canSetupRole } from '../../lib/posLocation'
import './pos.css'

// El mapa usa una cuadrícula lógica fija; en pantalla se escala a porcentajes.
// Lienzo del mapa, en unidades. Es más grande que una pantalla de mesas para
// que haya espacio de sobra al acomodar; al ver la sala se encuadra solo.
const MAP_W = 1500
const MAP_H = 900
const managerRoles = ['OWNER', 'ADMIN', 'MANAGER']
const shapeLabels: Record<TableShape, string> = { CUADRADA: 'Cuadrada', REDONDA: 'Redonda', RECTANGULAR: 'Rectangular horizontal', RECTANGULAR_VERTICAL: 'Rectangular vertical' }
const payMethodLabels: Array<{ value: PayMethod; label: string }> = [
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'TARJETA', label: 'Tarjeta' },
  { value: 'TRANSFERENCIA', label: 'Transferencia' },
]
const itemStatusLabels = {
  CAPTURADO: 'Sin enviar',
  ENVIADO: 'En cocina',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
}

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const fmt = (value: string | number) => money.format(Number(value || 0))
// En la mesa cabe poco: sin centavos cuando el total es cerrado.
const moneyShort = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const dayMonth = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })
const scheduleText = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' })
const clockTime = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
const fmtShort = (value: string | number) => moneyShort.format(Number(value || 0))
const printDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Mexico_City' })
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const snap = (value: number) => Math.round(value / 10) * 10

// Para buscar sin importar acentos ni mayúsculas.
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

type Point = { x: number; y: number }
type PayRow = { method: PayMethod; amount: string; tip: string; received?: string }

// Posición de una mesa: la guardada o, si aún no se acomoda, una fila automática.
function tablePoint(table: FloorTable, index: number): Point {
  if (table.posX !== null && table.posY !== null) return { x: table.posX, y: table.posY }
  return { x: 100 + (index % 6) * 160, y: 100 + Math.floor(index / 6) * 150 }
}

// Tamaño de cada forma de mesa, en unidades del mapa.
function tableSize(shape: TableShape) {
  if (shape === 'RECTANGULAR') return { w: 175, h: 105 }
  if (shape === 'RECTANGULAR_VERTICAL') return { w: 105, h: 175 }
  return { w: 105, h: 105 }
}

// Nombre y lugares de la mesa elegida, en el modo de edición del mapa.
function TableNameForm({ table, busy, onSave }: { table: FloorTable; busy: boolean; onSave: (name: string, seats: number) => void }) {
  const [name, setName] = useState(table.name)
  const [seats, setSeats] = useState(String(table.seats))
  const changed = name.trim() !== table.name || Number(seats) !== table.seats
  const valid = name.trim().length > 0 && Number(seats) >= 1 && Number(seats) <= 99
  return (
    <form className="pos-inline-form" onSubmit={(event) => { event.preventDefault(); if (changed && valid) onSave(name.trim(), Number(seats)) }}>
      <label className="pos-field">
        Mesa elegida
        <input aria-label="Nombre de la mesa elegida" maxLength={20} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="pos-field">
        Lugares
        <input aria-label="Lugares de la mesa elegida" type="number" min={1} max={99} inputMode="numeric" style={{ width: 72 }} value={seats} onChange={(event) => setSeats(event.target.value)} />
      </label>
      <button type="submit" className="pos-btn pos-btn-primary" disabled={busy || !changed || !valid}>Guardar mesa</button>
    </form>
  )
}

function minutesSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
}

// session: cuando se entra por el enlace para meseros, sin cuenta de Quadre.
export type PosTerminalSession = {
  token: string
  location: { id: string; name: string }
  staff: { id: string; name: string; manager: boolean; canCharge?: boolean }
  onLock: () => void
  // Abre el monitor de cocina dentro del mismo enlace.
  onMonitor?: () => void
}

export function PosPage({ session }: { session?: PosTerminalSession }) {
  const auth = useAuth()
  const token = session ? session.token : auth.token
  const memberships = auth.memberships
  const navigate = useNavigate()

  const sessionLocationId = session?.location.id
  const sessionLocationName = session?.location.name
  const sessionManager = session?.staff.manager
  const locations = useMemo(
    () =>
      sessionLocationId
        ? [{ id: sessionLocationId, name: sessionLocationName || '', role: sessionManager ? 'MANAGER' : 'STAFF' }]
        : memberships.flatMap((membership) =>
        membership.business.locations
          .filter((location) => !membership.locationId || membership.locationId === location.id)
          .map((location) => ({ id: location.id, name: location.name, role: membership.role })),
      ),
    [memberships, sessionLocationId, sessionLocationName, sessionManager],
  )
  const [locationId, setLocationId] = usePosLocationId()
  const location = locations.find((item) => item.id === locationId) || locations[0]
  // Quién usa la tablet. Si hay alguien con PIN, sus permisos mandan sobre los de la cuenta.
  const [staff, setStaff] = useState<PosStaff | null>(() =>
    session ? { token: '', id: session.staff.id, name: session.staff.name, manager: session.staff.manager, canCharge: session.staff.canCharge } : getPosStaff(),
  )
  const [requirePin, setRequirePin] = useState(false)
  // Administrar (ventas, corte, configuración, mapa) es solo de la cuenta; quien entra con PIN no.
  const canAuthorize = staff ? staff.manager : Boolean(location && managerRoles.includes(location.role))
  // Cobra la caja (la cuenta sin PIN) y quien tenga el permiso. Los demás solo imprimen la cuenta.
  const canCharge = staff ? Boolean(staff.canCharge) : true
  const canManage = !staff && Boolean(location && managerRoles.includes(location.role))

  const [areas, setAreas] = useState<FloorArea[]>([])
  const [categories, setCategories] = useState<MenuCategory[]>([])
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>([])
  const [areaId, setAreaId] = useState('')
  const [selectedTableId, setSelectedTableId] = useState('')
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // En el celular: ver las mesas en su plano o en lista. Se recuerda en el dispositivo.
  const [mapView, setMapView] = useState<'plan' | 'grid'>(() => {
    try {
      return localStorage.getItem('quadre_pos_mesas') === 'grid' ? 'grid' : 'plan'
    } catch {
      return 'plan'
    }
  })
  function chooseMapView(view: 'plan' | 'grid') {
    setMapView(view)
    try {
      localStorage.setItem('quadre_pos_mesas', view)
    } catch {
      // Sin almacenamiento, la elección dura mientras la pantalla esté abierta.
    }
  }
  // Menú de caja: gasto, retiro e ingreso en un solo botón.
  const [cajaMenu, setCajaMenu] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  // Edición del mapa
  const [editMode, setEditMode] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Point>>({})
  const [newArea, setNewArea] = useState('')
  const [areaName, setAreaName] = useState('')
  const [confirmDeleteArea, setConfirmDeleteArea] = useState(false)
  const [newTable, setNewTable] = useState<{ name: string; seats: number; shape: TableShape }>({
    name: '',
    seats: 4,
    shape: 'CUADRADA',
  })
  const mapRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<string | null>(null)

  // Comandero
  const [guests, setGuests] = useState(2)
  // Cuentas separadas: se pregunta al abrir la mesa; seat es el comensal al que se anota lo siguiente.
  const [separateNew, setSeparateNew] = useState(false)
  const [seat, setSeat] = useState<number | null>(1)
  const [categoryId, setCategoryId] = useState('')
  // Los productos más vendidos del mes, para la pestaña Frecuentes.
  const [frequent, setFrequent] = useState<string[]>([])
  // La gerencia ve Menú solo si la administración le permitió agregar productos.
  const [managerMenu, setManagerMenu] = useState(false)
  // Descuento al personal de esta sucursal si paga en la semana.
  const [staffPct, setStaffPct] = useState(50)
  const [picking, setPicking] = useState<MenuProduct | null>(null)
  const [pickOptions, setPickOptions] = useState<string[]>([])
  const [pickNotes, setPickNotes] = useState('')
  const [pickQty, setPickQty] = useState(1)
  const [cancelId, setCancelId] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [noteId, setNoteId] = useState('')
  // Destino pendiente cuando intentan salir de la cuenta con productos sin enviar.
  const [leaveTo, setLeaveTo] = useState<string | null>(null)
  const [noteText, setNoteText] = useState('')
  const [payRows, setPayRows] = useState<PayRow[] | null>(null)
  const [discountPercent, setDiscountPercent] = useState(false)
  const [picked, setPicked] = useState<Record<string, number> | null>(null)
  const [pickMethod, setPickMethod] = useState<PayMethod>('EFECTIVO')
  // Marcar productos solo para imprimirlos como cuenta parcial, sin cobrar.
  const [printPick, setPrintPick] = useState(false)
  // Abono: un pago a cuenta que deja la mesa abierta.
  const [deposit, setDeposit] = useState<{ amount: string; method: PayMethod; tip: string } | null>(null)
  const [pickTip, setPickTip] = useState('')
  const [search, setSearch] = useState('')
  const [discount, setDiscount] = useState('')
  const [splitInto, setSplitInto] = useState(2)
  const [moving, setMoving] = useState(false)
  // Cambio de mesero: la lista del equipo y a quién pasa la cuenta.
  const [waiterPick, setWaiterPick] = useState<{ current: string | null; waiters: Array<{ id: string; name: string }>; to: string } | null>(null)
  const [moveTo, setMoveTo] = useState('')
  // Pedidos para llevar: cuentas abiertas sin mesa.
  const [takeout, setTakeout] = useState<OrderSummary[]>([])
  // Pedidos del menú web que esperan a que alguien los acepte.
  const [webOrders, setWebOrders] = useState<WebOrder[]>([])
  const [ready, setReady] = useState<ReadyTicket[]>([])
  const [bookings, setBookings] = useState<Reservation[]>([])
  const [passing, setPassing] = useState(false)
  // Tiempo con el que entra lo que se agregue: 1 entrada, 2 fuerte, 3 postre.
  const [course, setCourse] = useState(1)
  const [joining, setJoining] = useState(false)
  // Descuento puesto antes de cobrar, para que la cuenta impresa ya lo traiga.
  const [early, setEarly] = useState<{ value: string; percent: boolean; reason: string } | null>(null)
  const [joinTo, setJoinTo] = useState('')
  const [passIds, setPassIds] = useState<string[]>([])
  const [passTo, setPassTo] = useState('')
  const [webOpenId, setWebOpenId] = useState('')
  // Pestaña de pedidos para llevar y a domicilio, junto a las salas.
  const [sideView, setSideView] = useState('')
  // Cuentas comunes (un negocio vecino, por ejemplo): cada una es una pestaña.
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; discountPct?: number }>>([])
  // Motivo del descuento, y si la cuenta se regala completa.
  const [discountReason, setDiscountReason] = useState('')
  const [courtesy, setCourtesy] = useState(false)
  const [movesOpen, setMovesOpen] = useState(false)
  const [movesKind, setMovesKind] = useState<'RETIRO' | 'INGRESO'>('RETIRO')
  // En una cuenta común: de quién es lo que se está comandando.
  const [forWhom, setForWhom] = useState('')
  // Motivo al cancelar toda la cuenta; null = no se está cancelando.
  const [cancelAll, setCancelAll] = useState<string | null>(null)
  // Equipo al que se le puede abrir cuenta de empleado.
  const [employees, setEmployees] = useState<Array<{ id: string; name: string }>>([])
  const [employeePick, setEmployeePick] = useState('')
  // Modo para marcar productos agotados (solo quien puede autorizar).
  const [soldOutMode, setSoldOutMode] = useState(false)

  const area = areas.find((item) => item.id === areaId) || areas[0]
  const tables = useMemo(() => area?.tables || [], [area])
  // En el celular las mesas se ven como cuadrícula, así que van ordenadas por nombre (A1, A2, A10…).
  // El índice original se conserva porque de él sale la posición de las mesas aún sin acomodar.
  const tablesByName = useMemo(
    () => tables.map((table, index) => ({ table, index })).sort((a, b) => a.table.name.localeCompare(b.table.name, 'es', { numeric: true, sensitivity: 'base' })),
    [tables],
  )
  // Un pedido para llevar se maneja como una mesa que no está en el mapa.
  const takeoutTables = useMemo<FloorTable[]>(
    () =>
      takeout
        .filter((item) => item.type === 'PARA_LLEVAR' || item.type === 'ENTREGA' || item.type === 'EMPLEADO' || item.type === 'CUENTA')
        .map((item) => ({
          id: `llevar:${item.id}`,
          areaId: '',
          name: item.type === 'CUENTA' ? item.customerName || `Cuenta ${item.folio}` : `${item.type === 'EMPLEADO' ? 'Empleado' : item.type === 'ENTREGA' ? 'A domicilio' : 'Para llevar'}: ${item.customerName || `cuenta ${item.folio}`}`,
          seats: 0,
          posX: null,
          posY: null,
          shape: 'CUADRADA',
          order: item,
        })),
    [takeout],
  )
  const takeoutAll = takeoutTables.filter((table) => table.order?.type !== 'EMPLEADO' && table.order?.type !== 'CUENTA')
  // Los pedidos programados para otro día van aparte: todavía no son de hoy.
  const takeoutList = takeoutAll.filter((table) => !table.order?.scheduledAhead)
  const scheduledList = takeoutAll.filter((table) => table.order?.scheduledAhead).sort((a, b) => ((a.order?.scheduledAt || '') < (b.order?.scheduledAt || '') ? -1 : 1))
  const accountTab = (accountId: string) => takeoutTables.find((table) => table.order?.type === 'CUENTA' && table.order.accountId === accountId)
  const staffTabs = takeoutTables.filter((table) => table.order?.type === 'EMPLEADO')
  const selectedTable = tables.find((table) => table.id === selectedTableId) || takeoutTables.find((table) => table.id === selectedTableId) || null
  const isTakeout = selectedTableId.startsWith('llevar:')
  // Frecuentes va primero cuando ya hay historial suficiente; el resto del menú queda igual.
  const frequentProducts = frequent
    .map((productId) => categories.flatMap((category) => category.products).find((product) => product.id === productId))
    .filter((product): product is MenuCategory['products'][number] => Boolean(product))
  const menuCategories: MenuCategory[] = frequentProducts.length >= 4 ? [{ ...categories[0], id: 'frecuentes', name: 'Frecuentes', products: frequentProducts }, ...categories] : categories
  const activeCategory = menuCategories.find((category) => category.id === categoryId) || menuCategories[0]
  const selectedOrderId = selectedTable?.order?.id || ''

  const onSessionLock = session?.onLock
  const fail = useCallback((caught: unknown) => {
    const message = caught instanceof Error ? caught.message : 'Algo salió mal'
    // El pase del PIN venció o lo quitaron: hay que volver a identificarse.
    if (message.includes('PIN')) {
      if (onSessionLock) {
        onSessionLock()
        return
      }
      setPosStaff(null)
      setStaff(null)
    }
    setError(message)
  }, [onSessionLock])
  const [mine, setMine] = useState<MySales | null>(null)
  const [billPrinter, setBillPrinter] = useState(false)
  const [cashOpen, setCashOpen] = useState(false)
  // Turno: sin uno abierto no se abren mesas ni se cobra. undefined = aún no se sabe.
  const [turn, setTurn] = useState<TurnInfo | null | undefined>(undefined)
  const [turnOpen, setTurnOpen] = useState(false)
  const [print, setPrint] = useState<PrintSettings>({ paper: 80, textSize: 'NORMAL', title: '', header: '', footer: '', tips: [10, 15, 20] })
  function openMine() {
    if (!token || !location) return
    posApi.mySales(token, location.id).then(setMine).catch(fail)
  }

  const loadFloor = useCallback(async () => {
    if (!token || !location) return
    const data = await posApi.floor(token, location.id)
    setAreas(data.areas)
    setTakeout(data.ordersWithoutTable || [])
    setTurn(data.turn ?? null)
    posApi.webOrders(token, location.id).then((web) => setWebOrders(web.orders)).catch(() => undefined)
    posApi.ready(token, location.id).then((data) => setReady(data.tickets)).catch(() => undefined)
    setLoaded(true)
  }, [token, location])

  useEffect(() => {
    if (!token || !location) return
    let cancelled = false
    posApi
      .employees(token, location.id)
      .then((data) => {
        if (!cancelled) setEmployees(data.employees)
      })
      .catch(() => undefined)
    posApi
      .accounts(token, location.id)
      .then((data) => {
        if (!cancelled) setAccounts(data.accounts)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, location, staff?.id])

  function lock() {
    if (session) {
      session.onLock()
      return
    }
    setPosStaff(null)
    setStaff(null)
    setSelectedTableId('')
    setEditMode(false)
  }

  // ¿Esta sucursal pide PIN? Sí, en cuanto alguien del equipo tiene uno.
  // Una cuenta de gerente o superior entra directo, sin PIN. Con el enlace
  // para meseros el PIN ya se pidió antes de llegar aquí.
  const accountIsAdmin = Boolean(!session && location && managerRoles.includes(location.role))
  const viaLink = Boolean(session)
  useEffect(() => {
    if (!token || !location || viaLink) return
    if (accountIsAdmin) {
      setRequirePin(false)
      setPosStaff(null)
      setStaff(null)
      return
    }
    let cancelled = false
    posApi
      .staffInfo(token, location.id)
      .then((data) => {
        if (cancelled) return
        setRequirePin(data.requirePin)
        if (!data.requirePin) {
          setPosStaff(null)
          setStaff(null)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [token, location, accountIsAdmin, viaLink])

  // En la tablet compartida, si nadie toca la pantalla en diez minutos se bloquea
  // para el siguiente mesero. En el celular de cada quien la sesión se queda abierta.
  useEffect(() => {
    if (!requirePin || viaLink || !staff) return
    let timer = window.setTimeout(lock, 600000)
    const reset = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(lock, 600000)
    }
    window.addEventListener('pointerdown', reset)
    window.addEventListener('keydown', reset)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', reset)
      window.removeEventListener('keydown', reset)
    }
    // lock se redefine en cada render; el temporizador solo depende de quién está dentro.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requirePin, staff, viaLink])

  // Carga inicial y al cambiar de sucursal.
  useEffect(() => {
    if (!token || !location) return
    let cancelled = false
    setLoaded(false)
    Promise.all([posApi.floor(token, location.id), posApi.config(token, location.id)])
      .then(([floor, config]) => {
        if (cancelled) return
        setAreas(floor.areas)
        setTakeout(floor.ordersWithoutTable || [])
        setTurn(floor.turn ?? null)
        setCategories(config.categories)
        setFrequent(config.frequent || [])
        setManagerMenu(Boolean(config.managerAddsProducts))
        setStaffPct(config.staffDiscountPct ?? 50)
        setModifierGroups(config.modifierGroups)
        setPrint(config.print)
        setBillPrinter(config.billPrinter)
        setLoaded(true)
      })
      .catch((caught) => {
        if (!cancelled) fail(caught)
      })
    return () => {
      cancelled = true
    }
  }, [token, location, fail])

  // Aviso de pedido web: suena al entrar uno nuevo y repite mientras siga sin aceptar.
  const knownWeb = useRef<Set<string> | null>(null)
  const audio = useRef<AudioContext | null>(null)
  const chime = useCallback(() => {
    try {
      const ctx = audio.current
      if (!ctx || ctx.state !== 'running') return
      ;[0, 0.22, 0.44].forEach((delay, index) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.frequency.value = index === 2 ? 1175 : 880
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay)
        gain.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + delay + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.2)
        osc.connect(gain).connect(ctx.destination)
        osc.start(ctx.currentTime + delay)
        osc.stop(ctx.currentTime + delay + 0.22)
      })
    } catch {
      // Sin sonido el aviso en pantalla sigue ahí.
    }
  }, [])
  // El navegador solo deja sonar después de un toque en la pantalla.
  useEffect(() => {
    function unlock() {
      try {
        if (!audio.current) {
          const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          if (Ctor) audio.current = new Ctor()
        }
        audio.current?.resume().catch(() => undefined)
        // Una sola vez: permiso para avisar aunque la pantalla esté en otra pestaña.
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => undefined)
      } catch {
        // Tableta sin audio.
      }
    }
    window.addEventListener('pointerdown', unlock)
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])
  useEffect(() => {
    const seen = knownWeb.current
    const fresh = webOrders.filter((web) => !seen || !seen.has(web.id))
    knownWeb.current = new Set(webOrders.map((web) => web.id))
    if (!fresh.length) return
    chime()
    try {
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
        const first = fresh[0]
        new Notification('Pedido web nuevo', { body: `${first.customerName}, ${first.mode === 'DOMICILIO' ? 'a domicilio' : 'para recoger'}, ${fmt(Number(first.total))}`, tag: `web-${first.id}` })
      }
    } catch {
      // Hay tabletas que no permiten avisos del sistema.
    }
  }, [webOrders, chime])
  // Lo que cocina o barra ya terminó: al mesero le avisa lo suyo, a gerencia y administración todo.
  const readyForMe = useMemo(() => (staff && !staff.manager ? ready.filter((ticket) => ticket.mine) : ready), [ready, staff])
  const knownReady = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = readyForMe.flatMap((ticket) => ticket.items.map((item) => item.id))
    const seen = knownReady.current
    const fresh = ids.some((itemId) => !seen || !seen.has(itemId))
    knownReady.current = new Set(ids)
    if (fresh) chime()
  }, [readyForMe, chime])
  // Reservaciones que llegaron del sitio y esperan confirmación.
  useEffect(() => {
    if (!token || !location) return
    let cancelled = false
    const refresh = () => posApi.reservations(token, location.id).then((data) => { if (!cancelled) setBookings(data.pending) }).catch(() => undefined)
    refresh()
    const timer = window.setInterval(refresh, 30000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [token, location])
  const knownBookings = useRef<Set<string> | null>(null)
  useEffect(() => {
    const seen = knownBookings.current
    const fresh = bookings.some((row) => !seen || !seen.has(row.id))
    knownBookings.current = new Set(bookings.map((row) => row.id))
    if (fresh) chime()
  }, [bookings, chime])
  const webPending = webOrders.length
  useEffect(() => {
    if (!webPending) return
    const timer = window.setInterval(chime, 20000)
    return () => window.clearInterval(timer)
  }, [webPending, chime])

  // La sala se refresca sola para ver lo que hacen otros meseros y la cocina.
  useEffect(() => {
    if (editMode) return
    const timer = window.setInterval(() => {
      loadFloor().catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [editMode, loadFloor])

  // Trae la orden de la mesa seleccionada.
  useEffect(() => {
    if (!token || !selectedOrderId) {
      setOrder(null)
      return
    }
    let cancelled = false
    posApi
      .order(token, selectedOrderId)
      .then((data) => {
        if (!cancelled) setOrder(data.order)
      })
      .catch((caught) => {
        if (!cancelled) fail(caught)
      })
    return () => {
      cancelled = true
    }
  }, [token, selectedOrderId, fail])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (caught) {
      fail(caught)
    } finally {
      setBusy(false)
    }
  }

  function selectTable(tableId: string) {
    setSelectedTableId(tableId)
    setSoldOutMode(false)
    reloadMenu().catch(() => undefined)
    setSeat(1)
    setSeparateNew(false)
    setPicking(null)
    setPayRows(null)
    setCancelId('')
    setNoteId('')
    setMoving(false)
    setPassing(false)
    setJoining(false)
    setEarly(null)
    setPrintPick(false)
    setDeposit(null)
    setCourse(1)
    setSearch('')
    setError('')
    setNotice('')
  }

  // ---------- Edición del mapa ----------

  function pointFor(table: FloorTable, index: number) {
    return drafts[table.id] || tablePoint(table, index)
  }

  // Fuera del modo de acomodo, el mapa se encuadra solo: las mesas se centran
  // y se agrandan o reducen para llenar el espacio sin salirse del borde.
  const fit = (() => {
    if (editMode || !tables.length) return { scale: 1, cx: MAP_W / 2, cy: MAP_H / 2 }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    tables.forEach((table, index) => {
      const point = pointFor(table, index)
      const size = tableSize(table.shape)
      minX = Math.min(minX, point.x - size.w / 2)
      maxX = Math.max(maxX, point.x + size.w / 2)
      minY = Math.min(minY, point.y - size.h / 2)
      maxY = Math.max(maxY, point.y + size.h / 2)
    })
    const scale = clamp(Math.min((MAP_W - 50) / (maxX - minX), (MAP_H - 50) / (maxY - minY)), 0.5, 2)
    return { scale, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
  })()

  function onTablePointerDown(event: ReactPointerEvent<HTMLButtonElement>, tableId: string) {
    if (!editMode) return
    dragRef.current = tableId
    event.currentTarget.setPointerCapture(event.pointerId)
    setSelectedTableId(tableId)
  }

  function onTablePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const tableId = dragRef.current
    const map = mapRef.current
    if (!editMode || !tableId || !map) return
    const rect = map.getBoundingClientRect()
    // La mesa completa se queda dentro del mapa, según su forma.
    const dragged = tables.find((table) => table.id === tableId)
    const size = tableSize(dragged ? dragged.shape : 'CUADRADA')
    // Las posiciones se guardan en enteros: el tope del borde (media mesa más 5) puede dar medios puntos.
    const x = Math.round(clamp(snap(((event.clientX - rect.left) / rect.width) * MAP_W), size.w / 2 + 5, MAP_W - size.w / 2 - 5))
    const y = Math.round(clamp(snap(((event.clientY - rect.top) / rect.height) * MAP_H), size.h / 2 + 5, MAP_H - size.h / 2 - 5))
    setDrafts((previous) => ({ ...previous, [tableId]: { x, y } }))
  }

  function onTablePointerUp() {
    dragRef.current = null
  }

  function saveLayout() {
    if (!token || !area) return
    run(async () => {
      if (tables.length) {
        const payload = tables.map((table, index) => {
          const point = pointFor(table, index)
          return { id: table.id, posX: Math.round(point.x), posY: Math.round(point.y) }
        })
        await posApi.saveLayout(token, area.id, payload)
      }
      await loadFloor()
      setDrafts({})
      setEditMode(false)
      setNotice('Mapa guardado')
    })
  }

  function addArea() {
    if (!token || !location || !newArea.trim()) return
    run(async () => {
      const created = await posApi.createArea(token, location.id, newArea.trim())
      setNewArea('')
      await loadFloor()
      setAreaId(created.area.id)
    })
  }

  // Mueve la sala un lugar antes o después en las pestañas.
  function moveArea(step: -1 | 1) {
    if (!token || !location || !area) return
    const ids = areas.map((item) => item.id)
    const from = ids.indexOf(area.id)
    const to = from + step
    if (from < 0 || to < 0 || to >= ids.length) return
    ids.splice(to, 0, ids.splice(from, 1)[0])
    run(async () => {
      await posApi.orderAreas(token, location.id, ids)
      await loadFloor()
      setNotice('Orden de las salas guardado')
    })
  }

  function renameArea() {
    if (!token || !area || !areaName.trim()) return
    run(async () => {
      await posApi.renameArea(token, area.id, areaName.trim())
      setAreaName('')
      await loadFloor()
      setNotice('Sala renombrada')
    })
  }

  function deleteArea() {
    if (!token || !area) return
    run(async () => {
      await posApi.deleteArea(token, area.id)
      setConfirmDeleteArea(false)
      setAreaId('')
      setSelectedTableId('')
      setDrafts({})
      await loadFloor()
      setNotice('Sala eliminada')
    })
  }

  function addTable() {
    if (!token || !location) return
    const name = newTable.name.trim() || `Mesa ${tables.length + 1}`
    run(async () => {
      // Sin ninguna área todavía, la primera mesa crea el área "Salón" para ponerla ahí.
      let targetId = area?.id
      if (!targetId) {
        const created = await posApi.createArea(token, location.id, newArea.trim() || 'Salón')
        targetId = created.area.id
        setNewArea('')
        setAreaId(targetId)
      }
      const spot = tablePoint({ posX: null, posY: null } as FloorTable, tables.length)
      await posApi.createTable(token, targetId, {
        name,
        seats: newTable.seats,
        shape: newTable.shape,
        posX: clamp(spot.x, 60, MAP_W - 60),
        posY: clamp(spot.y, 50, MAP_H - 50),
      })
      setNewTable((previous) => ({ ...previous, name: '' }))
      await loadFloor()
    })
  }

  function renameTable(name: string, seats: number) {
    if (!token || !selectedTable) return
    run(async () => {
      await posApi.patchTable(token, selectedTable.id, { name, seats })
      await loadFloor()
      setNotice(`Mesa guardada como ${name}, ${seats} lugares`)
    })
  }

  function changeShape(shape: TableShape) {
    if (!token || !selectedTable) return
    run(async () => {
      await posApi.patchTable(token, selectedTable.id, { shape })
      await loadFloor()
    })
  }

  function removeTable() {
    if (!token || !selectedTable) return
    run(async () => {
      await posApi.patchTable(token, selectedTable.id, { active: false })
      setSelectedTableId('')
      await loadFloor()
    })
  }

  // ---------- Comandero ----------

  function openOrder() {
    if (!token || !location || !selectedTable) return
    run(async () => {
      const data = await posApi.openOrder(token, location.id, { tableId: selectedTable.id, guests, separate: separateNew })
      setOrder(data.order)
      setSeat(1)
      await loadFloor()
    })
  }

  function openTakeout(request: TakeoutRequest) {
    if (!token || !location) return
    run(async () => {
      const data = await posApi.openOrder(token, location.id, request)
      await loadFloor()
      setOrder(data.order)
      setSelectedTableId(`llevar:${data.order.id}`)
    })
  }

  function openStaffTab(employeeId: string) {
    if (!token || !location || !employeeId) return
    run(async () => {
      const data = await posApi.openOrder(token, location.id, { type: 'EMPLEADO', employeeId })
      setEmployeePick('')
      await loadFloor()
      setOrder(data.order)
      setSelectedTableId(`llevar:${data.order.id}`)
    })
  }

  // Cancela la cuenta completa, con su motivo; queda en el historial y en Alertas.
  function cancelWholeOrder(reason: string) {
    if (!token || !order) return
    run(async () => {
      await posApi.cancelOrder(token, order.id, reason)
      setCancelAll(null)
      setOrder(null)
      setSelectedTableId('')
      await loadFloor()
      setNotice('Cuenta cancelada')
    })
  }

  // Cierra una cuenta de la casa: queda registrada con su consumo y $0 por cobrar.
  function closeHouseOrder() {
    if (!token || !order) return
    run(async () => {
      await posApi.closeHouse(token, order.id)
      setOrder(null)
      setSelectedTableId('')
      await loadFloor()
      setNotice('Cuenta de la casa cerrada sin cobro')
    })
  }

  function openAccountTab(accountId: string) {
    if (!token || !location) return
    run(async () => {
      const data = await posApi.openOrder(token, location.id, { type: 'CUENTA', accountId })
      setForWhom('')
      await loadFloor()
      setOrder(data.order)
      setSelectedTableId(`llevar:${data.order.id}`)
    })
  }

  // Borra una cuenta abierta por error, sin consumo.
  function deleteEmptyOrder() {
    if (!token || !order) return
    run(async () => {
      await posApi.deleteOrder(token, order.id)
      setOrder(null)
      setSelectedTableId('')
      await loadFloor()
      setNotice('Cuenta eliminada')
    })
  }

  function acceptWeb(webOrder: WebOrder) {
    if (!token) return
    run(async () => {
      const data = await posApi.acceptWebOrder(token, webOrder.id)
      await loadFloor()
      setOrder(data.order)
      if (webOrder.mode === 'MESA' && data.order.tableId) {
        const target = areas.find((item) => item.tables.some((table) => table.id === data.order.tableId))
        if (target) setAreaId(target.id)
        setSideView('')
        setSelectedTableId(data.order.tableId)
        setNotice(`Pedido de ${webOrder.customerName} aceptado y enviado a cocina`)
        return
      }
      setSelectedTableId(`llevar:${data.order.id}`)
      setNotice(`Pedido web ${webOrder.code} aceptado y enviado a cocina`)
    })
  }

  function rejectWeb(webOrder: WebOrder) {
    if (!token) return
    run(async () => {
      await posApi.rejectWebOrder(token, webOrder.id)
      await loadFloor()
      setNotice(`Pedido web ${webOrder.code} rechazado. Avísale al cliente por WhatsApp.`)
    })
  }

  // Vuelve a leer el menú: lo agotado cambia durante el turno.
  const reloadMenu = useCallback(async () => {
    if (!token || !location) return
    const config = await posApi.config(token, location.id)
    setCategories(config.categories)
    setFrequent(config.frequent || [])
        setManagerMenu(Boolean(config.managerAddsProducts))
    setStaffPct(config.staffDiscountPct ?? 50)
    setModifierGroups(config.modifierGroups)
  }, [token, location])

  function toggleSoldOut(product: MenuProduct) {
    if (!token) return
    run(async () => {
      await posApi.setSoldOut(token, product.id, !product.soldOut)
      await reloadMenu()
    })
  }

  function startPick(product: MenuProduct) {
    if (soldOutMode) {
      toggleSoldOut(product)
      return
    }
    if (product.soldOut) {
      setError(`${product.name} está agotado hoy`)
      return
    }
    if (!order) return
    if (!product.modifierGroups.length) {
      addProduct(product, 1, [], '')
      return
    }
    setPicking(product)
    setPickOptions([])
    setPickNotes('')
    setPickQty(1)
  }

  function addProduct(product: MenuProduct, quantity: number, optionIds: string[], notes: string) {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.addItems(token, order.id, [
        (() => {
          // En una cuenta común cada producto lleva anotado de quién es.
          const note = [order.type === 'CUENTA' ? forWhom.trim() : '', notes.trim()].filter(Boolean).join('. ')
          return { productId: product.id, quantity, modifierOptionIds: optionIds, ...(note ? { notes: note } : {}), ...(order.separate && seat ? { seat } : {}), ...(course > 1 && !isTakeout ? { course } : {}) }
        })(),
      ])
      setOrder(data.order)
      setPicking(null)
      await loadFloor()
    })
  }

  function toggleOption(group: ModifierGroup, optionId: string) {
    setPickOptions((previous) => {
      if (previous.includes(optionId)) return previous.filter((value) => value !== optionId)
      const groupIds = group.options.map((option) => option.id)
      const chosenInGroup = previous.filter((value) => groupIds.includes(value))
      // Si el grupo ya está lleno, la nueva opción reemplaza a la más antigua.
      const kept = chosenInGroup.length >= group.maxSelect ? previous.filter((value) => value !== chosenInGroup[0]) : previous
      return [...kept, optionId]
    })
  }

  function sendToKitchen(onlyCourse?: number) {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.send(token, order.id, onlyCourse)
      setOrder(data.order)
      await loadFloor()
      const left = data.order.items.filter((item) => item.status === 'CAPTURADO').length
      setNotice(
        data.withoutStation.length
          ? `Enviado. Sin estación asignada, no saldrán en ningún monitor: ${data.withoutStation.join(', ')}`
          : left
          ? `Enviado a cocina. ${left === 1 ? 'Queda 1 producto' : `Quedan ${left} productos`} en espera para mandar después.`
          : 'Enviado a cocina',
      )
    })
  }

  function changeCourse(item: { id: string; course?: number }) {
    if (!token || !order) return
    const next = ((item.course || 1) % 3) + 1
    run(async () => {
      await posApi.courseItem(token, item.id, next)
      const data = await posApi.order(token, order.id)
      setOrder(data.order)
      await loadFloor()
    })
  }

  function confirmCancelItem() {
    if (!token || !order || !cancelId || !cancelReason.trim()) return
    run(async () => {
      await posApi.cancelItem(token, cancelId, cancelReason.trim())
      const data = await posApi.order(token, order.id)
      setOrder(data.order)
      setCancelId('')
      setCancelReason('')
      await loadFloor()
    })
  }

  // Salir de la cuenta: 'map' regresa al mapa; cualquier otro valor es una ruta.
  function go(destination: string) {
    setLeaveTo(null)
    if (destination === 'map') selectTable('')
    else if (destination === '/pos/monitor' && session?.onMonitor) session.onMonitor()
    else navigate(destination)
  }

  function tryLeave(destination: string) {
    const unsent = order ? order.items.filter((item) => item.status === 'CAPTURADO').length : 0
    if (unsent > 0) setLeaveTo(destination)
    else go(destination)
  }

  function sendAndLeave() {
    if (!token || !order || !leaveTo) return
    const destination = leaveTo
    run(async () => {
      const data = await posApi.send(token, order.id)
      await loadFloor()
      go(destination)
      setNotice(
        data.withoutStation.length
          ? `Enviado. Sin estación asignada, no saldrán en ningún monitor: ${data.withoutStation.join(', ')}`
          : 'Enviado a cocina',
      )
    })
  }

  function saveNote() {
    if (!token || !order || !noteId) return
    run(async () => {
      await posApi.noteItem(token, noteId, noteText.trim())
      const data = await posApi.order(token, order.id)
      setOrder(data.order)
      setNoteId('')
      setNoteText('')
    })
  }

  // Imprime la cuenta para llevarla a la mesa y deja la mesa como "pidió la cuenta".
  function printBill() {
    if (!token || !order) return
    run(async () => {
      if (order.status === 'ABIERTA') {
        const data = await posApi.requestBill(token, order.id)
        setOrder(data.order)
        await loadFloor()
      }
      // Con impresora configurada, la cuenta sale en el restaurante sin importar
      // desde qué dispositivo se pida. Sin ella, se abre la impresión del navegador.
      if (billPrinter) {
        const sent = await posApi.printBill(token, order.id)
        setOrder((current) => (current && current.id === order.id ? { ...current, billPrinted: true } : current))
        setNotice(`Cuenta enviada a la impresora ${sent.printer}`)
        return
      }
      // Da tiempo a que la pantalla pinte el ticket antes de abrir la impresión.
      window.setTimeout(() => window.print(), 150)
    })
  }

  function startPay() {
    if (!order) return
    setDiscount('')
    setDiscountReason('')
    setCourtesy(false)
    setSplitInto(2)
    setPicked(null)
    setPrintPick(false)
    setDeposit(null)
    setPayRows([{ method: 'EFECTIVO', amount: Number(order.due ?? order.total).toFixed(2), tip: '' }])
  }

  function updatePayRow(index: number, patch: Partial<PayRow>) {
    setPayRows((previous) => (previous ? previous.map((row, i) => (i === index ? { ...row, ...patch } : row)) : previous))
  }

  // Si ya se cobraron productos por separado, aquí va solo lo que falta.
  const subtotalCents = Math.round(Number((order?.due ?? order?.total) || 0) * 100)
  // El descuento se escribe en pesos o en porcentaje; al servidor siempre va en pesos.
  const discountFor = (value: string, percent: boolean) =>
    clamp(percent ? Math.round((subtotalCents * clamp(Number(value || 0), 0, 100)) / 100) : Math.round(Number(value || 0) * 100), 0, subtotalCents)
  // Cortesía: se regala todo lo que falta por cobrar.
  const discountCents = courtesy ? subtotalCents : discountFor(discount, discountPercent)
  const totalCents = subtotalCents - discountCents
  const paidCents = (payRows || []).reduce((sum, row) => sum + Math.round(Number(row.amount || 0) * 100), 0)
  const remainingCents = totalCents - paidCents
  // La propina va aparte del total de la cuenta, pero se le muestra sumada a quien cobra.
  const tipCents = (payRows || []).reduce((sum, row) => sum + Math.round(Number(row.tip || 0) * 100), 0)

  // Al cambiar el descuento, un pago único se ajusta solo al nuevo total.
  function changeDiscount(value: string, percent = discountPercent) {
    setDiscount(value)
    setDiscountPercent(percent)
    const cents = discountFor(value, percent)
    setPayRows((previous) =>
      previous && previous.length === 1 ? [{ ...previous[0], amount: ((subtotalCents - cents) / 100).toFixed(2) }] : previous,
    )
  }

  function addPayRow() {
    setPayRows((previous) =>
      previous ? [...previous, { method: 'TARJETA', amount: (Math.max(0, remainingCents) / 100).toFixed(2), tip: '' }] : previous,
    )
  }

  // Reparte el total en partes iguales; los centavos que sobran van al primer pago.
  function splitEqually() {
    const parts = clamp(splitInto, 2, 20)
    const base = Math.floor(totalCents / parts)
    const extra = totalCents - base * parts
    setPayRows(
      Array.from({ length: parts }, (_, index) => ({ method: 'EFECTIVO', amount: ((base + (index === 0 ? extra : 0)) / 100).toFixed(2), tip: '' })),
    )
  }

  function confirmPay() {
    if (!token || !order || !payRows) return
    run(async () => {
      await posApi.pay(
        token,
        order.id,
        payRows
          .filter((row) => !courtesy && Number(row.amount) > 0)
          .map((row) => ({ method: row.method, amount: Number(row.amount), ...(Number(row.tip) > 0 ? { tip: Number(row.tip) } : {}) })),
        courtesy ? 0 : discountCents / 100,
        { reason: discountReason.trim(), courtesy },
      )
      setPayRows(null)
      setOrder(null)
      setSelectedTableId('')
      await loadFloor()
      setNotice('Cuenta cobrada')
    })
  }

  // Cobro por producto: cuántas piezas de cada renglón paga esta persona.
  const unpaidItems = (order ? order.items : []).filter((item) => item.status !== 'CANCELADO' && !item.paidAt)
  const unitCents = (item: OrderItem) => Math.round((Number(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDelta), 0)) * 100)
  const pickedCents = unpaidItems.reduce((sum, item) => sum + unitCents(item) * ((picked && picked[item.id]) || 0), 0)

  const liveItems = order ? order.items.filter((item) => item.status !== 'CANCELADO') : []
  // Lo cancelado no se borra: quien autoriza lo sigue viendo tachado, para tener control.
  const cancelledItems = order ? order.items.filter((item) => item.status === 'CANCELADO') : []
  // Con cuentas separadas la lista va agrupada por comensal; lo de compartir, al final.
  const billItems = order?.separate ? [...liveItems].sort((a, b) => (a.seat || 999) - (b.seat || 999)) : liveItems
  const seatItems = (number: number | null) => liveItems.filter((item) => (item.seat || null) === number)
  const seatTotal = (number: number | null) => seatItems(number).reduce((sum, item) => sum + unitCents(item) * item.quantity, 0)
  const seatDue = (number: number | null) => seatItems(number).filter((item) => !item.paidAt).reduce((sum, item) => sum + unitCents(item) * item.quantity, 0)

  function changeOrder(patch: { guests?: number; separate?: boolean }) {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.patchOrder(token, order.id, patch)
      setOrder(data.order)
      if (patch.guests) setSeat(patch.guests)
      if (patch.separate) setSeat(1)
    })
  }

  function moveSeat(itemId: string, target: number | null) {
    if (!token) return
    run(async () => {
      const data = await posApi.seatItem(token, itemId, target)
      setOrder(data.order)
    })
  }

  // Abre el cobro con lo de ese comensal ya marcado.
  function startSeatPay(number: number | null) {
    setDiscount('')
    setDiscountReason('')
    setCourtesy(false)
    setPayRows([{ method: 'EFECTIVO', amount: Number(order?.due ?? order?.total ?? 0).toFixed(2), tip: '' }])
    setPicked(Object.fromEntries(seatItems(number).filter((item) => !item.paidAt).map((item) => [item.id, item.quantity])))
  }

  function printSeat(number: number) {
    if (!token || !order) return
    run(async () => {
      const sent = await posApi.printBill(token, order.id, number)
      setNotice(`Cuenta del comensal ${number} enviada a la impresora ${sent.printer}`)
    })
  }

  function printPicked() {
    if (!token || !order || !picked || pickedCents <= 0) return
    const items = unpaidItems.filter((item) => picked[item.id] > 0).map((item) => ({ itemId: item.id, quantity: picked[item.id] }))
    run(async () => {
      const sent = await posApi.printBill(token, order.id, undefined, items)
      setNotice(`Cuenta parcial por ${fmt(pickedCents / 100)} enviada a la impresora ${sent.printer}`)
      setPicked({})
    })
  }

  // Última ronda: lo que se envió junto la última vez. Se repite con un toque y queda por enviar.
  const lastRound = useMemo(() => {
    const sent = (order?.items || []).filter((item) => item.sentAt && item.status !== 'CANCELADO')
    if (!sent.length) return []
    const last = sent.reduce((max, item) => (item.sentAt! > max ? item.sentAt! : max), '')
    return sent.filter((item) => item.sentAt === last)
  }, [order])

  // Comandas ya enviadas de esta cuenta, la más reciente primero, para poder reimprimir una.
  const sentRounds = useMemo(() => {
    const rounds = new Map<string, Array<{ quantity: number; name: string }>>()
    ;(order?.items || []).forEach((item) => {
      if (!item.sentAt || item.status === 'CANCELADO') return
      rounds.set(item.sentAt, [...(rounds.get(item.sentAt) || []), { quantity: item.quantity, name: item.name }])
    })
    return [...rounds.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([sentAt, items]) => ({ sentAt, items }))
  }, [order])
  const [reprintOpen, setReprintOpen] = useState(false)

  function reprintRound(sentAt: string) {
    if (!token || !order) return
    run(async () => {
      await posApi.reprintTicket(token, order.id, { sentAt })
      setReprintOpen(false)
      setNotice('Comanda reimpresa. Sale marcada como reimpresión para que no se prepare dos veces.')
    })
  }

  // Pedido programado: si su día todavía no llega, no se envía a cocina.
  const orderAhead = Boolean(order?.scheduledAt && new Date(order.scheduledAt).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) > new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }))
  const [scheduleEdit, setScheduleEdit] = useState<{ date: string; time: string } | null>(null)

  function saveSchedule(scheduledAt: string | null) {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.scheduleOrder(token, order.id, scheduledAt)
      setOrder(data.order)
      setScheduleEdit(null)
      setNotice(scheduledAt ? `Pedido programado para el ${scheduleText.format(new Date(scheduledAt))}` : 'El pedido ya es de hoy: se puede enviar a cocina')
      await loadFloor()
    })
  }

  function openWaiterPick() {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.orderWaiters(token, order.id)
      setWaiterPick({ ...data, to: '' })
    })
  }

  function saveWaiter() {
    if (!token || !order || !waiterPick?.to) return
    const name = waiterPick.waiters.find((item) => item.id === waiterPick.to)?.name || ''
    run(async () => {
      const data = await posApi.changeWaiter(token, order.id, waiterPick.to)
      setOrder(data.order)
      setWaiterPick(null)
      setNotice(`La cuenta ahora es de ${name}`)
      await loadFloor()
    })
  }

  function reprintItem(item: { id: string; quantity: number; name: string }) {
    if (!token || !order) return
    run(async () => {
      await posApi.reprintTicket(token, order.id, { itemId: item.id })
      setNotice(`Reimpreso: ${item.quantity} ${item.name}. Sale marcado como reimpresión.`)
    })
  }

  function repeatRound() {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.repeatRound(token, order.id)
      setOrder(data.order)
      setNotice(`Ronda repetida: ${lastRound.map((item) => `${item.quantity} ${item.name}`).join(', ')}. Revisa y envía.`)
      await loadFloor()
    })
  }

  const depositCents = Math.round(Number(deposit?.amount || 0) * 100)
  const dueCents = Math.round(Number(order?.due ?? order?.total ?? 0) * 100)

  function saveDeposit() {
    if (!token || !order || !deposit || depositCents <= 0 || depositCents >= dueCents) return
    run(async () => {
      const data = await posApi.deposit(token, order.id, [
        { method: deposit.method, amount: depositCents / 100, ...(Number(deposit.tip) > 0 ? { tip: Number(deposit.tip) } : {}) },
      ])
      setOrder(data.order)
      setDeposit(null)
      setNotice(`Abono de ${fmt(depositCents / 100)} registrado. Resta ${fmt(Number(data.order.due ?? 0))}`)
      await loadFloor()
    })
  }

  function confirmPickedPay() {
    if (!token || !order || !picked || pickedCents <= 0) return
    const items = unpaidItems.filter((item) => picked[item.id] > 0).map((item) => ({ itemId: item.id, quantity: picked[item.id] }))
    run(async () => {
      const data = await posApi.payItems(token, order.id, items, [
        { method: pickMethod, amount: pickedCents / 100, ...(Number(pickTip) > 0 ? { tip: Number(pickTip) } : {}) },
      ])
      setPicked(data.closed ? null : {})
      setPickTip('')
      if (data.closed) {
        setPayRows(null)
        setOrder(null)
        setSelectedTableId('')
        await loadFloor()
        setNotice('Cuenta cobrada')
        return
      }
      setOrder(data.order)
      await loadFloor()
      setNotice(`Cobrado ${fmt(pickedCents / 100)}. Faltan ${fmt(Number(data.order.due ?? 0))}.`)
    })
  }

  function moveOrder() {
    if (!token || !order || !moveTo) return
    run(async () => {
      const data = await posApi.moveOrder(token, order.id, moveTo)
      await loadFloor()
      const target = areas.find((item) => item.tables.some((table) => table.id === moveTo))
      if (target) setAreaId(target.id)
      setSelectedTableId(moveTo)
      setOrder(data.order)
      setMoving(false)
      setMoveTo('')
      setNotice('Cuenta cambiada de mesa')
    })
  }

  function saveEarlyDiscount(amount: number, reason: string) {
    if (!token || !order) return
    run(async () => {
      const data = await posApi.setDiscount(token, order.id, amount, reason)
      setOrder(data.order)
      setEarly(null)
      await loadFloor()
      setNotice(amount > 0 ? `Descuento de ${fmt(amount)} puesto. La cuenta ya sale con ese total.` : 'Descuento quitado')
    })
  }

  function joinTables() {
    if (!token || !order || !joinTo) return
    run(async () => {
      const data = await posApi.mergeOrder(token, order.id, joinTo)
      await loadFloor()
      const target = areas.find((item) => item.tables.some((table) => table.id === joinTo))
      if (target) setAreaId(target.id)
      setSelectedTableId(joinTo)
      setOrder(data.order)
      setJoining(false)
      setJoinTo('')
      setNotice('Mesas juntas: todo quedó en una sola cuenta')
    })
  }

  function passItems() {
    if (!token || !order || !passTo || !passIds.length) return
    run(async () => {
      const data = await posApi.moveItems(token, order.id, passTo, passIds)
      await loadFloor()
      setOrder(data.order)
      setPassing(false)
      setPassIds([])
      setPassTo('')
      const target = areas.flatMap((item) => item.tables).find((table) => table.id === passTo)
      setNotice(`${passIds.length === 1 ? 'Producto pasado' : `${passIds.length} productos pasados`} a ${target ? target.name : 'la otra mesa'}`)
    })
  }

  // ---------- Render ----------

  if (!locations.length) {
    return (
      <div className="pos-shell">
        <p className="pos-empty">Tu usuario aún no tiene una sucursal asignada.</p>
      </div>
    )
  }

  if (requirePin && !staff && token) {
    return (
      <PinLock
        place={location.name}
        check={async (pin) => {
          const data = await posApi.staffLogin(token, location.id, pin)
          const next: PosStaff = { token: data.token, id: data.staff.id, name: data.staff.name, manager: data.staff.manager, canCharge: data.staff.canCharge }
          setPosStaff(next)
          setStaff(next)
        }}
      />
    )
  }

  const pendingToSend = order ? order.items.filter((item) => item.status === 'CAPTURADO').length : 0
  // Qué sigue en la cuenta: enviar lo pendiente, imprimirla o cobrarla. El botón de ese paso es el que resalta.
  const stage: 'send' | 'print' | 'pay' = pendingToSend > 0 ? 'send' : order?.billPrinted && canCharge ? 'pay' : 'print'
  // Descuento que la cuenta ya trae puesto (no el de empleados, que lo pone el sistema).
  const storedDiscount = order && !order.employeeDeal && order.discountByName ? Number(order.discount || 0) : 0
  const orderSubtotalCents = Math.round(Number(order?.subtotal || 0) * 100)
  const earlyCents = early ? (early.percent ? Math.round((orderSubtotalCents * Math.min(100, Math.max(0, Number(early.value) || 0))) / 100) : Math.round(Math.max(0, Number(early.value) || 0) * 100)) : 0
  // Tiempos distintos entre lo que falta enviar, del primero al último.
  const pendingCourses = order ? [...new Set(order.items.filter((item) => item.status === 'CAPTURADO').map((item) => item.course || 1))].sort((a, b) => a - b) : []
  const visibleItems = order ? order.items.filter((item) => item.status !== 'CANCELADO') : []
  const pickGroups = picking
    ? picking.modifierGroups
        .map(({ groupId }) => modifierGroups.find((group) => group.id === groupId))
        .filter((group): group is ModifierGroup => Boolean(group))
    : []
  const pickValid = pickGroups.every((group) => {
    const count = group.options.filter((option) => pickOptions.includes(option.id)).length
    return count >= group.minSelect && count <= group.maxSelect
  })
  const showTakeout = sideView === 'takeout' && !editMode
  const showStaff = sideView === 'staff' && !editMode
  const shownAccount = editMode ? undefined : accounts.find((item) => sideView === `account:${item.id}`)
  const showBookings = sideView === 'bookings' && !editMode
  const sideOpen = showTakeout || showStaff || showBookings || Boolean(shownAccount)
  const ordering = Boolean(!editMode && selectedTable && order)
  const inKitchen = order ? order.items.filter((item) => item.status === 'ENVIADO').length : 0
  // Destinos para pasar productos: cualquier mesa menos esta y las de otro mesero.
  const passTables = areas.flatMap((item) => item.tables.filter((table) => table.id !== selectedTableId && !table.order?.locked).map((table) => ({ id: table.id, label: `${item.name}: ${table.name}${table.order ? ' (con cuenta abierta)' : ''}` })))
  // Mesas con cuenta abierta con las que esta se puede juntar.
  const busyTables = areas.flatMap((item) => item.tables.filter((table) => table.id !== selectedTableId && table.order && !table.order.locked).map((table) => ({ id: table.id, label: `${item.name}: ${table.name} (${fmtShort(table.order ? table.order.total : 0)})` })))
  const freeTables = areas.flatMap((item) => item.tables.filter((table) => !table.order).map((table) => ({ id: table.id, label: `${item.name}: ${table.name}` })))
  const query = plain(search.trim())
  const found = query
    ? categories.flatMap((category) =>
        category.products.filter((product) => plain(product.name).includes(query)).map((product) => ({ product, category: category.name })),
      )
    : []
  const shown = query ? found : (activeCategory?.products || []).map((product) => ({ product, category: '' }))

  return (
    <div className="pos-shell">
      <header className="pos-top">
        <div className="pos-brand">
          {session ? <span className="pos-back">Quadre</span> : <Link to="/pos" className="pos-back">Quadre</Link>}
          <span className="pos-place">{location.name}</span>
        </div>
        <nav className="pos-nav" aria-label="Secciones del punto de venta">
          <span className="pos-nav-item is-current" aria-current="page">Sala</span>
          <Link to="/pos/monitor" className="pos-nav-item" onClick={(event) => { event.preventDefault(); tryLeave('/pos/monitor') }}>Monitor</Link>
          {canManage &&
            [
              ['/pos/ventas', 'Ventas'],
              ['/pos/gastos', 'Gastos'],
              ['/pos/nomina', 'Nómina'],
              ...(canSetupRole(location?.role) || (managerMenu && !staff) ? [['/pos/menu', 'Menú']] : []),
              ['/pos/clientes', 'Clientes'],
              ['/pos/config', 'Configuración'],
              ...(auth.memberships.filter((item) => item.role === 'OWNER').length > 1 && !staff ? [['/pos/sucursales', 'Sucursales']] : []),
              ...(auth.user?.isSuperAdmin && !staff ? [['/hq', 'HQ']] : []),
            ].map(([to, label]) => (
              <Link key={to} to={to} className="pos-nav-item" onClick={(event) => { event.preventDefault(); tryLeave(to) }}>{label}</Link>
            ))}
          {!session && !staff && <SignOut />}
        </nav>
        <div className="pos-top-actions">
          {canAuthorize && (
            <>
              <div className="pos-pop">
                <button type="button" className="pos-btn" aria-expanded={cajaMenu} onClick={() => setCajaMenu(!cajaMenu)}>Caja</button>
                {cajaMenu && (
                  <div className="pos-pop-list">
                  <button type="button" className="pos-pop-item" aria-expanded={cashOpen} onClick={() => { setCajaMenu(false); setCashOpen(!cashOpen); setMovesOpen(false) }}>Gasto de caja</button>
                  <button type="button" className="pos-pop-item" aria-expanded={movesOpen && movesKind === 'RETIRO'} onClick={() => { setCajaMenu(false); setMovesOpen(!(movesOpen && movesKind === 'RETIRO')); setMovesKind('RETIRO'); setCashOpen(false) }}>Retiro de caja</button>
                  <button type="button" className="pos-pop-item" aria-expanded={movesOpen && movesKind === 'INGRESO'} onClick={() => { setCajaMenu(false); setMovesOpen(!(movesOpen && movesKind === 'INGRESO')); setMovesKind('INGRESO'); setCashOpen(false) }}>Ingreso a caja</button>
                  </div>
                )}
              </div>
            </>
          )}
          {staff && (
            <>
              <span className="pos-place">{staff.name}</span>
              <button type="button" className="pos-btn" aria-expanded={Boolean(mine)} onClick={() => (mine ? setMine(null) : openMine())}>
                Mis ventas
              </button>
              <button type="button" className="pos-btn" onClick={() => { if (pendingToSend > 0) setLeaveTo('map'); else lock() }}>
                Bloquear
              </button>
            </>
          )}
          {locations.length > 1 && (
            <label className="pos-field">
              <span className="pos-sr">Sucursal</span>
              <select
                value={location.id}
                onChange={(event) => {
                  setLocationId(event.target.value)
                  setSelectedTableId('')
                  setAreaId('')
                  setEditMode(false)
                  setDrafts({})
                }}
              >
                {locations.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
          {canManage && !editMode && !ordering && (
            <button type="button" className="pos-btn" onClick={() => { setEditMode(true); selectTable('') }}>
              Editar mapa
            </button>
          )}
          {editMode && (
            <>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => { setEditMode(false); setDrafts({}) }}>
                Descartar
              </button>
              <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={saveLayout}>
                Guardar mapa
              </button>
            </>
          )}
        </div>
      </header>

      {token && location && canSetupRole(location.role) && !staff && !session && <FirstSteps key={location.id} token={token} locationId={location.id} />}
      {error && <p className="pos-alert pos-alert-error" role="alert">{error}</p>}
      <Toast text={notice} onDone={() => setNotice('')} />

      {leaveTo && pendingToSend > 0 && (
        <div className="pos-guard" role="alertdialog" aria-label="Productos sin enviar">
          <p>
            <strong>{pendingToSend === 1 ? 'Falta enviar 1 producto' : `Faltan enviar ${pendingToSend} productos`}</strong> de {selectedTable?.name}. Si
            sales así, cocina no los va a recibir.
          </p>
          <div className="pos-actions">
            <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={sendAndLeave}>Enviar a cocina y salir</button>
            <button type="button" className="pos-btn" disabled={busy} onClick={() => setLeaveTo(null)}>Seguir comandando</button>
            <button type="button" className="pos-link" disabled={busy} onClick={() => go(leaveTo)}>Salir sin enviar</button>
          </div>
        </div>
      )}

      {turnOpen && canAuthorize && token && location && (
        <TurnPanel
          token={token}
          locationId={location.id}
          onClose={() => setTurnOpen(false)}
          onChanged={(message) => {
            setTurnOpen(false)
            setError('')
            setNotice(message)
            loadFloor().catch(() => undefined)
          }}
        />
      )}

      {!turnOpen && !ordering && !editMode && turn !== undefined && (
        <div className={`pos-turn${turn ? '' : ' is-closed'}`} role="status">
          {turn ? (
            <span>
              Turno abierto por {turn.openedByName} desde {turnSince(turn.openedAt).text}
              {turnSince(turn.openedAt).stale && <strong>. Viene de otro día: mientras no se cierre no se pueden abrir cuentas nuevas. Cobra lo pendiente, ciérralo y abre el de hoy.</strong>}
            </span>
          ) : (
            <span><strong>No hay turno abierto.</strong> {canAuthorize ? 'Ábrelo para poder abrir mesas y cobrar.' : 'Pídele a un gerente que lo abra para poder abrir mesas y cobrar.'}</span>
          )}
          {canAuthorize && (
            <button type="button" className={`pos-btn${turn ? '' : ' pos-btn-primary'}`} onClick={() => setTurnOpen(true)}>{turn ? 'Corte de caja' : 'Abrir turno'}</button>
          )}
        </div>
      )}

      {movesOpen && canAuthorize && token && location && <CashMoves key={movesKind} token={token} locationId={location.id} kind={movesKind} onClose={() => setMovesOpen(false)} />}

      {cashOpen && canAuthorize && token && location && <CashExpenses token={token} locationId={location.id} onClose={() => setCashOpen(false)} />}

      {mine && (
        <section className="pos-mine" aria-label="Mis ventas de hoy">
          <div className="pos-mine-head">
            <h2>Mis ventas de hoy</h2>
            <button type="button" className="pos-btn" onClick={() => setMine(null)}>Cerrar</button>
          </div>
          <dl className="pos-mine-nums">
            <div>
              <dt>Vendido</dt>
              <dd>{money.format(Number(mine.total))}</dd>
              <small>{mine.sales === 1 ? '1 cuenta cobrada' : `${mine.sales} cuentas cobradas`}</small>
            </div>
            <div>
              <dt>Propinas</dt>
              <dd>{money.format(Number(mine.tips))}</dd>
              <small>
                de las cuentas ya cobradas
                {mine.tipSharePct ? `. Hoy entregas ${mine.tipSharePct}% de ${mine.tipShareBase === 'VENTA' ? 'tu venta' : 'tus propinas'} a barra y cocina: ${money.format(Number(mine.tipShare || 0))}` : ''}
              </small>
            </div>
            <div>
              <dt>Por cobrar</dt>
              <dd>{money.format(Number(mine.openTotal))}</dd>
              <small>{mine.open === 1 ? '1 mesa abierta' : `${mine.open} mesas abiertas`}</small>
            </div>
          </dl>
          {mine.orders.length === 0 && <p className="pos-hint">Todavía no abres ninguna cuenta hoy.</p>}
          {mine.orders.length > 0 && (
            <ul className="pos-mine-list">
              {mine.orders.map((order) => (
                <li key={order.id}>
                  <span>{order.table || 'Sin mesa'}, cuenta {order.folio}</span>
                  <span>{order.paid ? (Number(order.tips) > 0 ? `propina ${money.format(Number(order.tips))}` : 'sin propina') : 'abierta'}</span>
                  <strong>{money.format(Number(order.total))}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!editMode && webOrders.length > 0 && (ordering || sideOpen) && (
        <div className="pos-web-alert" role="alert">
          <strong>
            {webOrders.length === 1 ? (webOrders[0].mode === 'MESA' ? `${webOrders[0].customerName} pidió desde su celular` : `Pedido web nuevo de ${webOrders[0].customerName}`) : `${webOrders.length} pedidos por aceptar`}
          </strong>
          <button type="button" className="pos-btn" onClick={() => (ordering ? tryLeave('map') : (setSideView(''), selectTable('')))}>Ver en el mapa</button>
        </div>
      )}

      {!editMode && bookings.length > 0 && !showBookings && (
        <div className="pos-web-alert" role="status">
          <strong>{bookings.length === 1 ? `Reservación por confirmar: ${bookings[0].name}, ${bookings[0].guests} personas` : `${bookings.length} reservaciones por confirmar`}</strong>
          <button type="button" className="pos-btn" onClick={() => (ordering ? tryLeave('map') : selectTable(''), setSideView('bookings'))}>Ver reservaciones</button>
        </div>
      )}

      {!editMode && readyForMe.length > 0 && (
        <div className="pos-web-alert is-ready" role="status">
          <strong>Listo para llevar: {readyForMe.map((ticket) => `${ticket.place} (${ticket.items.length})`).join(', ')}</strong>
          <button type="button" className="pos-btn" onClick={() => { try { sessionStorage.setItem('quadre_monitor_entregas', '1') } catch { /* sin almacenamiento, abre en la primera estación */ } tryLeave('/pos/monitor') }}>Ver entregas</button>
        </div>
      )}

      <div className="pos-body">
        {!ordering && (
          <section className="pos-main" aria-label="Mapa de mesas">
            {!editMode && webOrders.length > 0 && (
              <div className="pos-web">
                <h3>Pedidos por aceptar ({webOrders.length})</h3>
                {webOrders.map((web) => (
                  <div key={web.id} className="pos-web-card">
                    <div className="pos-web-head">
                      <strong>{web.customerName}</strong>
                      <span className="pos-chip is-enviado">{web.mode === 'MESA' ? 'Pidió desde su mesa' : web.mode === 'DOMICILIO' ? 'A domicilio' : 'Para recoger'}</span>
                      <span className="pos-hint">Clave {web.code}, {clockTime.format(new Date(web.createdAt))}</span>
                      <strong className="q-mono">{fmt(web.total)}</strong>
                    </div>
                    {webOpenId === web.id && (
                      <div className="pos-web-detail">
                        <ul>
                          {web.lines.map((line, index) => (
                            <li key={index}>
                              <span><span className="q-mono">{line.quantity}</span> {line.name}{(line.details || []).map((detail, i) => <small key={i}>{detail}</small>)}</span>
                              <span className="q-mono">{fmt(line.unitPrice * line.quantity)}</span>
                            </li>
                          ))}
                          {web.containers && web.containers.total > 0 && <li><span>Contenedores ({web.containers.count})</span><span className="q-mono">{fmt(web.containers.total)}</span></li>}
                          {web.mode === 'DOMICILIO' && <li><span>Envío</span><span className="q-mono">{web.deliveryFee ? fmt(web.deliveryFee) : 'por confirmar'}</span></li>}
                        </ul>
                        {web.payment && <p>Paga con {web.payment}{web.cashWith ? ` (trae $${web.cashWith})` : ''}</p>}
                        {web.mode === 'DOMICILIO' && web.address && <p>Dirección: {web.address}{web.reference ? `. Referencias: ${web.reference}` : ''}</p>}
                        {web.mode === 'DOMICILIO' && web.location && (
                          <p><a href={`https://maps.google.com/?q=${web.location.lat.toFixed(6)},${web.location.lng.toFixed(6)}`} target="_blank" rel="noreferrer">Ver ubicación en el mapa</a></p>
                        )}
                        {web.guest && <p>Lo pidió {web.guest}</p>}
                        {web.notes && <p>Notas: {web.notes}</p>}
                      </div>
                    )}
                    <div className="pos-inline-form">
                      <button type="button" className="pos-btn" onClick={() => setWebOpenId(webOpenId === web.id ? '' : web.id)}>{webOpenId === web.id ? 'Ocultar' : 'Ver pedido'}</button>
                      {canAuthorize || web.mode === 'MESA' ? (
                        <>
                          <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => acceptWeb(web)}>Aceptar y enviar a cocina</button>
                          <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => rejectWeb(web)}>Rechazar</button>
                        </>
                      ) : (
                        <span className="pos-hint">Lo acepta un gerente.</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="pos-tabs">
              {areas.map((item) => {
                const open = item.tables.filter((table) => table.order).length
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`pos-tab${item.id === area?.id && !sideOpen ? ' is-active' : ''}`}
                    onClick={() => { setSideView(''); setAreaId(item.id); selectTable(''); setAreaName(''); setConfirmDeleteArea(false) }}
                  >
                    {item.name}
                    {open > 0 && <span className="pos-count" aria-label={`${open} mesas ocupadas`}>{open}</span>}
                  </button>
                )
              })}
              {!editMode && (
                <>
                  <button type="button" className={`pos-tab pos-tab-takeout${showBookings ? ' is-active' : ''}`} onClick={() => { setSideView('bookings'); selectTable('') }}>
                    Reservaciones
                    {bookings.length > 0 && <span className="pos-count" aria-label={`${bookings.length} por confirmar`}>{bookings.length}</span>}
                  </button>
                  <button type="button" className={`pos-tab pos-tab-takeout${showTakeout ? ' is-active' : ''}`} onClick={() => { setSideView('takeout'); selectTable('') }}>
                    Para llevar y domicilio
                    {takeoutList.length > 0 && <span className="pos-count" aria-label={`${takeoutList.length} pedidos abiertos`}>{takeoutList.length}</span>}
                  </button>
                  {accounts.map((item) => {
                    const open = accountTab(item.id)
                    return (
                      <button key={item.id} type="button" className={`pos-tab pos-tab-side${shownAccount?.id === item.id ? ' is-active' : ''}`} onClick={() => { setSideView(`account:${item.id}`); selectTable('') }}>
                        {item.name}
                        {open && <span className="pos-count" aria-label="Tiene consumo por pagar">{fmtShort(open.order?.total || 0)}</span>}
                      </button>
                    )
                  })}
                  <button type="button" className={`pos-tab pos-tab-side${showStaff ? ' is-active' : ''}`} onClick={() => { setSideView('staff'); selectTable('') }}>
                    Empleados
                    {staffTabs.length > 0 && <span className="pos-count" aria-label={`${staffTabs.length} cuentas de empleados abiertas`}>{staffTabs.length}</span>}
                  </button>
                </>
              )}
              {editMode && (
                <span className="pos-inline-form">
                  <input
                    aria-label="Nombre del área nueva"
                    placeholder="Área nueva, ej. Terraza"
                    value={newArea}
                    onChange={(event) => setNewArea(event.target.value)}
                  />
                  <button type="button" className="pos-btn" disabled={busy || !newArea.trim()} onClick={addArea}>
                    Agregar área
                  </button>
                </span>
              )}
            </div>

            {showBookings && token && location && (
              <PlanLock feature="reservaciones" name="Reservaciones y pedidos programados">
              <ReservationsPanel
                token={token}
                locationId={location.id}
                place={location.name}
                canManage={canAuthorize}
                tables={areas.flatMap((item) => item.tables.map((table) => ({ id: table.id, label: `${item.name}: ${table.name} (${table.seats} lugares)` })))}
                scheduled={scheduledList.map((table) => ({ id: table.id, name: table.order?.customerName || `Cuenta ${table.order?.folio}`, total: table.order?.total || '0', at: table.order?.scheduledAt || '', locked: Boolean(table.order?.locked) })).filter((row) => row.at)}
                busyOrder={busy}
                onNewOrder={(request) => { setSideView('takeout'); openTakeout(request) }}
                onOpenOrder={(id) => { setSideView('takeout'); selectTable(id) }}
                onChanged={() => {
                  loadFloor().catch(() => undefined)
                  posApi.reservations(token, location.id).then((data) => setBookings(data.pending)).catch(() => undefined)
                }}
              />
              </PlanLock>
            )}

            {showTakeout && (
              <div className="pos-takeout">
                {takeoutList.length > 0 && (
                  <div className="pos-takeout-list">
                    {takeoutList.map((table) => (
                      <button
                        key={table.id}
                        type="button"
                        className={`pos-takeout-card${table.id === selectedTableId ? ' is-selected' : ''}${table.order?.unsent ? ' is-unsent' : ''}`}
                        disabled={Boolean(table.order?.locked)}
                        onClick={() => selectTable(table.id)}
                      >
                        <strong>{table.order?.customerName || `Cuenta ${table.order?.folio}`}</strong>
                        <span className="q-mono">{fmtShort(table.order?.total || 0)}</span>
                        <span>{table.order?.locked ? table.order.waiter : table.order?.unsent ? 'Falta enviar' : table.order?.pendingInKitchen ? 'En cocina' : 'Listo para cobrar'}</span>
                      </button>
                    ))}
                  </div>
                )}
                {scheduledList.length > 0 && (
                  <>
                    <h3 className="pos-takeout-title">Programados para otro día</h3>
                    <div className="pos-takeout-list">
                      {scheduledList.map((table) => (
                        <button
                          key={table.id}
                          type="button"
                          className={`pos-takeout-card is-scheduled${table.id === selectedTableId ? ' is-selected' : ''}`}
                          disabled={Boolean(table.order?.locked)}
                          onClick={() => selectTable(table.id)}
                        >
                          <strong>{table.order?.customerName || `Cuenta ${table.order?.folio}`}</strong>
                          <span className="q-mono">{fmtShort(table.order?.total || 0)}</span>
                          <span>{table.order?.scheduledAt ? scheduleText.format(new Date(table.order.scheduledAt)) : ''}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {token && location && <TakeoutForm token={token} locationId={location.id} busy={busy} onOpen={openTakeout} />}
              </div>
            )}
            {shownAccount && (
              <div className="pos-takeout">
                <p className="pos-hint">Cuenta común de {shownAccount.name}: todo lo que pidan se va sumando aquí, con su fecha y para quién fue. Pagada dentro de la semana (lunes a domingo) lleva {shownAccount.discountPct ?? 10}% de descuento; lo que se pase de la semana y las promociones se cobran completos.</p>
                {accountTab(shownAccount.id) ? (
                  <div className="pos-takeout-list">
                    <button type="button" className="pos-takeout-card" onClick={() => selectTable(accountTab(shownAccount.id)?.id || '')}>
                      <strong>{shownAccount.name}</strong>
                      <span className="q-mono">{fmtShort(accountTab(shownAccount.id)?.order?.total || 0)}</span>
                      <span>{accountTab(shownAccount.id)?.order?.unsent ? 'Falta enviar' : 'Por pagar'}</span>
                    </button>
                  </div>
                ) : (
                  <p className="pos-hint">No tiene consumo abierto.</p>
                )}
                <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={() => openAccountTab(shownAccount.id)}>
                  {accountTab(shownAccount.id) ? 'Agregar a la cuenta' : `Abrir la cuenta de ${shownAccount.name}`}
                </button>
              </div>
            )}
            {showStaff && (
              <div className="pos-takeout">
                <p className="pos-hint">Consumo del personal. Pagado dentro de la semana (lunes a domingo) lleva {staffPct}% de descuento; lo que se pase de la semana y las promociones se cobran completos. El descuento lo pone el sistema y no se puede cambiar.</p>
                {staffTabs.length > 0 && (
                  <div className="pos-takeout-list">
                    {staffTabs.map((table) => (
                      <button
                        key={table.id}
                        type="button"
                        className={`pos-takeout-card${table.id === selectedTableId ? ' is-selected' : ''}${table.order?.unsent ? ' is-unsent' : ''}`}
                        disabled={Boolean(table.order?.locked)}
                        onClick={() => selectTable(table.id)}
                      >
                        <strong>{table.order?.customerName || `Cuenta ${table.order?.folio}`}</strong>
                        <span className="q-mono">{fmtShort(table.order?.total || 0)}</span>
                        <span>{table.order?.locked ? 'Solo la ve su dueño o un gerente' : table.order?.unsent ? 'Falta enviar' : 'Por pagar'}</span>
                      </button>
                    ))}
                  </div>
                )}
                {!staffTabs.length && <p className="pos-hint">No hay cuentas de empleados abiertas.</p>}
                <div className="pos-inline-form">
                  {employees.length > 1 && (
                    <select aria-label="De quién es la cuenta" value={employeePick} onChange={(event) => setEmployeePick(event.target.value)}>
                      <option value="">Elige a la persona</option>
                      {employees.map((person) => (
                        <option key={person.id} value={person.id}>{person.name}</option>
                      ))}
                    </select>
                  )}
                  {employees.length > 0 ? (
                    <button type="button" className="pos-btn pos-btn-primary" disabled={busy || (employees.length > 1 && !employeePick)} onClick={() => openStaffTab(employees.length === 1 ? employees[0].id : employeePick)}>
                      {employees.length === 1 ? `Abrir la cuenta de ${employees[0].name}` : 'Abrir o seguir su cuenta'}
                    </button>
                  ) : (
                    <span className="pos-hint">Para abrir una cuenta de empleado, entra con tu PIN o pídeselo a un gerente.</span>
                  )}
                </div>
              </div>
            )}

            {loaded && !areas.length && !sideOpen && !editMode && (
              <p className="pos-empty">
                {canManage
                  ? 'Aún no hay áreas. Entra a "Editar mapa" para crear la primera, por ejemplo Salón.'
                  : 'Aún no hay mesas configuradas. Pídele a un gerente que arme el mapa.'}
              </p>
            )}
            {loaded && !areas.length && !sideOpen && editMode && (
              <div className="pos-sheet">
                <h3>Crea la primera área</h3>
                <p className="pos-hint">Las mesas van dentro de un área, por ejemplo Salón o Terraza. Escribe el nombre y se crea con su primera mesa; después agregas las demás.</p>
                <div className="pos-inline-form">
                  <input aria-label="Nombre de la primera área" placeholder="Salón" value={newArea} onChange={(event) => setNewArea(event.target.value)} />
                  <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={addTable}>
                    Crear área y primera mesa
                  </button>
                </div>
              </div>
            )}

            {area && !sideOpen && (
              <div className="pos-map-scroll">
              {!editMode && tables.length > 0 && (
                <div className="pos-map-views" role="group" aria-label="Cómo ver las mesas">
                  <button type="button" className={`pos-tab${mapView === 'plan' ? ' is-active' : ''}`} aria-pressed={mapView === 'plan'} onClick={() => chooseMapView('plan')}>Plano</button>
                  <button type="button" className={`pos-tab${mapView === 'grid' ? ' is-active' : ''}`} aria-pressed={mapView === 'grid'} onClick={() => chooseMapView('grid')}>Lista</button>
                </div>
              )}
              <div className={`pos-map${editMode ? ' is-editing' : ''}${mapView === 'grid' ? ' is-grid' : ''}`} ref={mapRef}>
                {!tables.length && <p className="pos-map-hint">Esta área no tiene mesas todavía.</p>}
                {tablesByName.map(({ table, index }) => {
                  const point = pointFor(table, index)
                  const lockedBy = table.order?.locked ? table.order.waiter || 'otra persona' : ''
                  const state = table.order
                    ? lockedBy
                      ? 'locked'
                      : table.order.unsent > 0 && table.order.unsent === (table.order.held || 0)
                      ? 'held'
                      : table.order.unsent > 0
                      ? 'unsent'
                      : (table.order.ready || 0) > 0
                      ? 'ready'
                      : table.order.status === 'PIDIO_CUENTA'
                      ? 'bill'
                      : table.order.pendingInKitchen > 0
                        ? 'kitchen'
                        : 'busy'
                    : table.reservation
                    ? 'reserved'
                    : 'free'
                  return (
                    <button
                      key={table.id}
                      type="button"
                      className={`pos-table is-${state} is-${table.shape.toLowerCase().replace('_', '-')}${table.id === selectedTableId ? ' is-selected' : ''}`}
                      style={{
                        left: `${((MAP_W / 2 + (point.x - fit.cx) * fit.scale) / MAP_W) * 100}%`,
                        top: `${((MAP_H / 2 + (point.y - fit.cy) * fit.scale) / MAP_H) * 100}%`,
                        '--w': `${((tableSize(table.shape).w * fit.scale) / MAP_W) * 100}%`,
                      } as CSSProperties}
                      onClick={() => {
                        if (editMode) return
                        if (lockedBy) {
                          setError('')
                          setNotice(`${table.name} la atiende ${lockedBy}.`)
                          return
                        }
                        selectTable(table.id)
                      }}
                      onPointerDown={(event) => onTablePointerDown(event, table.id)}
                      onPointerMove={onTablePointerMove}
                      onPointerUp={onTablePointerUp}
                      onPointerCancel={onTablePointerUp}
                    >
                      <TableIcon state={state} />
                      <span className="pos-table-name">{table.name.replace(/^Mesa\s+/i, '')}</span>
                      {lockedBy ? (
                        <span className="pos-table-meta">{lockedBy.split(' ')[0]}</span>
                      ) : table.order ? (
                        <>
                          <span className="pos-table-meta q-mono">{fmtShort(table.order.total)}</span>
                          <span className="pos-table-meta">
                            {table.order.unsent > 0 && table.order.unsent === (table.order.held || 0) ? `${table.order.held} en espera` : table.order.unsent > 0 ? `${table.order.unsent} sin enviar` : (table.order.ready || 0) > 0 ? `${table.order.ready} por llevar` : `${minutesSince(table.order.openedAt)} min`}
                          </span>
                        </>
                      ) : table.reservation ? (
                        <>
                          <span className="pos-table-meta">{clockLabel(table.reservation.time)}</span>
                          <span className="pos-table-meta">{table.reservation.name.split(' ')[0]}, {table.reservation.guests}</span>
                        </>
                      ) : (
                        <span className="pos-table-meta">{table.seats} lugares</span>
                      )}
                    </button>
                  )
                })}
              </div>
              </div>
            )}

            {area && !editMode && !sideOpen && (
              <ul className="pos-legend">
                <li><span className="pos-dot is-unsent"><TableIcon state="unsent" /></span> Falta enviar a cocina</li>
                <li><span className="pos-dot is-ready"><TableIcon state="ready" /></span> Listo para llevar</li>
                <li><span className="pos-dot is-held"><TableIcon state="held" /></span> Tiempo en espera</li>
                <li><span className="pos-dot is-free" /> Libre</li>
                <li><span className="pos-dot is-reserved"><TableIcon state="reserved" /></span> Reservada hoy</li>
                <li><span className="pos-dot is-busy"><TableIcon state="busy" /></span> Ocupada</li>
                <li><span className="pos-dot is-kitchen"><TableIcon state="kitchen" /></span> Esperando cocina</li>
                <li><span className="pos-dot is-bill"><TableIcon state="bill" /></span> Pidió la cuenta</li>
                {staff && !staff.manager && <li><span className="pos-dot is-locked"><TableIcon state="locked" /></span> De otro mesero</li>}
              </ul>
            )}

            {area && editMode && (
              <div className="pos-edit-bar">
                <div className="pos-inline-form">
                  <strong>Sala {area.name}</strong>
                  <input
                    aria-label="Nuevo nombre de la sala"
                    placeholder="Nuevo nombre"
                    value={areaName}
                    onChange={(event) => setAreaName(event.target.value)}
                  />
                  <button type="button" className="pos-btn" disabled={busy || !areaName.trim() || areaName.trim() === area.name} onClick={renameArea}>
                    Renombrar
                  </button>
                  {areas.length > 1 && (
                    <>
                      <button type="button" className="pos-btn" disabled={busy || areas[0]?.id === area.id} onClick={() => moveArea(-1)}>Mover antes</button>
                      <button type="button" className="pos-btn" disabled={busy || areas[areas.length - 1]?.id === area.id} onClick={() => moveArea(1)}>Mover después</button>
                    </>
                  )}
                  {!confirmDeleteArea && (
                    <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={() => setConfirmDeleteArea(true)}>
                      Eliminar sala
                    </button>
                  )}
                  {confirmDeleteArea && (
                    <>
                      <span className="pos-hint is-warn">
                        Se quitará {area.name} con sus {tables.length} {tables.length === 1 ? 'mesa' : 'mesas'}.
                      </span>
                      <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={deleteArea}>
                        Sí, eliminar
                      </button>
                      <button type="button" className="pos-btn" disabled={busy} onClick={() => setConfirmDeleteArea(false)}>
                        No
                      </button>
                    </>
                  )}
                </div>
                <div className="pos-inline-form">
                  <input
                    aria-label="Nombre de la mesa"
                    placeholder={`Mesa ${tables.length + 1}`}
                    value={newTable.name}
                    onChange={(event) => setNewTable((previous) => ({ ...previous, name: event.target.value }))}
                  />
                  <label className="pos-field">
                    Lugares
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={newTable.seats}
                      onChange={(event) => setNewTable((previous) => ({ ...previous, seats: clamp(Number(event.target.value) || 1, 1, 99) }))}
                    />
                  </label>
                  <label className="pos-field">
                    Forma
                    <select
                      value={newTable.shape}
                      onChange={(event) => setNewTable((previous) => ({ ...previous, shape: event.target.value as TableShape }))}
                    >
                      {(Object.keys(shapeLabels) as TableShape[]).map((shape) => (
                        <option key={shape} value={shape}>{shapeLabels[shape]}</option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="pos-btn" disabled={busy} onClick={addTable}>
                    Agregar mesa
                  </button>
                </div>
                {selectedTable && (
                  <div className="pos-inline-form">
                    <TableNameForm key={selectedTable.id} table={selectedTable} busy={busy} onSave={renameTable} />
                    {(Object.keys(shapeLabels) as TableShape[]).map((shape) => (
                      <button
                        key={shape}
                        type="button"
                        className={`pos-btn${selectedTable.shape === shape ? ' is-active' : ''}`}
                        disabled={busy}
                        onClick={() => changeShape(shape)}
                      >
                        {shapeLabels[shape]}
                      </button>
                    ))}
                    <button type="button" className="pos-btn pos-btn-danger" disabled={busy} onClick={removeTable}>
                      Quitar mesa
                    </button>
                  </div>
                )}
                <p className="pos-hint">Arrastra las mesas para acomodarlas como están en el restaurante y guarda el mapa.</p>
              </div>
            )}
          </section>
        )}

        {ordering && order && !picking && (
          <section className="pos-main" aria-label="Menú">
            <div className="pos-menu-head">
              <button type="button" className="pos-btn" onClick={() => tryLeave('map')}>Volver al mapa</button>
              {canAuthorize && (
                <button type="button" className={`pos-btn${soldOutMode ? ' is-active' : ''}`} aria-pressed={soldOutMode} onClick={() => setSoldOutMode(!soldOutMode)}>
                  {soldOutMode ? 'Listo' : 'Agotados'}
                </button>
              )}
              {order?.type === 'CUENTA' && (
                <span className="pos-inline-form">
                  {['Clienta', 'Empleada'].map((who) => (
                    <button key={who} type="button" className={`pos-tab${forWhom.startsWith(who) ? ' is-active' : ''}`} aria-pressed={forWhom.startsWith(who)} onClick={() => setForWhom(forWhom.startsWith(who) ? '' : who)}>{who}</button>
                  ))}
                  <input aria-label="Para quién es" placeholder="Para quién es (nombre o comentario)" maxLength={60} value={forWhom} onChange={(event) => setForWhom(event.target.value)} />
                </span>
              )}
              <input
                className="pos-search"
                type="search"
                aria-label="Buscar producto"
                placeholder="Buscar producto"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {soldOutMode && <p className="pos-alert" role="status">Toca un producto para marcarlo agotado por hoy, o para regresarlo. Mañana vuelven solos.</p>}
            {!categories.length && <p className="pos-empty">Aún no hay menú cargado. Agrégalo en la sección Menú.</p>}
            <div className="pos-menu-body">
              {!query && (
                <nav className="pos-cats" aria-label="Categorías">
                  {menuCategories.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      className={`pos-cat${category.id === activeCategory?.id ? ' is-active' : ''}`}
                      onClick={() => setCategoryId(category.id)}
                    >
                      {category.name}
                    </button>
                  ))}
                </nav>
              )}
              <div className="pos-products">
                {query && !shown.length && <p className="pos-empty">Ningún producto coincide con "{search.trim()}".</p>}
                {shown.map(({ product, category }) => (
                  <button
                    key={product.id}
                    type="button"
                    className={`pos-product${product.soldOut ? ' is-soldout' : ''}`}
                    disabled={busy}
                    aria-pressed={soldOutMode ? Boolean(product.soldOut) : undefined}
                    onClick={() => startPick(product)}
                  >
                    <span className="pos-product-name">{product.name}</span>
                    {category && <span className="pos-product-cat">{category}</span>}
                    <span className="pos-product-price q-mono">{product.soldOut ? 'Agotado' : fmtShort(product.price)}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {ordering && order && picking && (
          <section className="pos-main pos-pick" aria-label={`Opciones de ${picking.name}`}>
            <h2>{picking.name}</h2>
            {pickGroups.map((group) => (
              <fieldset key={group.id} className="pos-group">
                <legend>
                  {group.name.replace(/\s*\(.*\)$/, '')}
                  <span className="pos-hint">
                    {group.minSelect > 0
                      ? group.minSelect === group.maxSelect
                        ? `, elige ${group.minSelect}`
                        : `, de ${group.minSelect} a ${group.maxSelect}`
                      : `, hasta ${group.maxSelect}`}
                  </span>
                </legend>
                {group.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={pickOptions.includes(option.id)}
                    className={`pos-tab${pickOptions.includes(option.id) ? ' is-active' : ''}`}
                    onClick={() => toggleOption(group, option.id)}
                  >
                    {option.name}
                    {Number(option.priceDelta) > 0 ? ` +${fmtShort(option.priceDelta)}` : ''}
                  </button>
                ))}
              </fieldset>
            ))}
            <input
              aria-label="Nota para cocina"
              placeholder="Nota para cocina (opcional)"
              value={pickNotes}
              onChange={(event) => setPickNotes(event.target.value)}
            />
            <div className="pos-stepper">
              <span>Cantidad</span>
              <button type="button" className="pos-btn" aria-label="Uno menos" onClick={() => setPickQty((value) => Math.max(1, value - 1))}>−</button>
              <strong>{pickQty}</strong>
              <button type="button" className="pos-btn" aria-label="Uno más" onClick={() => setPickQty((value) => Math.min(99, value + 1))}>+</button>
            </div>
            <div className="pos-actions">
              <button type="button" className="pos-btn" onClick={() => setPicking(null)}>Regresar</button>
              <button
                type="button"
                className="pos-btn pos-btn-primary"
                disabled={busy || !pickValid}
                onClick={() => addProduct(picking, pickQty, pickOptions, pickNotes)}
              >
                Agregar a la cuenta
              </button>
            </div>
          </section>
        )}

        {!editMode && (
          <aside className="pos-paper" id="pos-cuenta" aria-label="Cuenta">
            {!selectedTable && (
              <div className="pos-paper-empty">
                <h2>Elige una mesa</h2>
                <p className="pos-hint">Toca una mesa del mapa para abrir su cuenta o ver lo que lleva.</p>
              </div>
            )}

            {selectedTable && !selectedTable.order && (
              <div className="pos-open">
                <h2>{selectedTable.name}</h2>
                <p className="pos-hint">Libre, {selectedTable.seats} lugares</p>
                <div className="pos-stepper">
                  <span>Personas</span>
                  <button type="button" className="pos-btn" aria-label="Una persona menos" onClick={() => setGuests((value) => Math.max(1, value - 1))}>−</button>
                  <strong>{guests}</strong>
                  <button type="button" className="pos-btn" aria-label="Una persona más" onClick={() => setGuests((value) => Math.min(99, value + 1))}>+</button>
                </div>
                <div className="pos-choice" role="group" aria-label="Cómo van a pagar">
                  <button type="button" className={`pos-btn${separateNew ? '' : ' is-active'}`} aria-pressed={!separateNew} onClick={() => setSeparateNew(false)}>
                    Todo junto
                  </button>
                  <button type="button" className={`pos-btn${separateNew ? ' is-active' : ''}`} aria-pressed={separateNew} onClick={() => setSeparateNew(true)}>
                    Cuentas separadas
                  </button>
                </div>
                <button type="button" className="pos-btn pos-btn-primary pos-btn-block" disabled={busy} onClick={openOrder}>
                  Abrir cuenta
                </button>
              </div>
            )}

            {selectedTable && selectedTable.order && !order && <p className="pos-hint">Cargando…</p>}

            {selectedTable && order && (
              <>
                <div className="pos-paper-head">
                  <h2>{selectedTable.name}</h2>
                  <dl className="pos-paper-meta">
                    <div><dt>Folio</dt><dd className="q-mono">{order.folio}</dd></div>
                    {!isTakeout && <div><dt>Personas</dt><dd className="q-mono">{order.guests}</dd></div>}
                    {isTakeout && order.notes && <div><dt>Contacto</dt><dd>{order.notes}</dd></div>}
                    {order.openedBy && <div><dt>Atiende</dt><dd>{order.openedBy.name}</dd></div>}
                  </dl>
                  {isTakeout && (order.type === 'PARA_LLEVAR' || order.type === 'ENTREGA') && (
                    <div className="pos-schedule">
                      {order.scheduledAt ? (
                        <p>
                          <strong>{orderAhead ? 'Programado para el' : 'Pedido programado para hoy,'} {scheduleText.format(new Date(order.scheduledAt))}</strong>
                          {orderAhead && <small>Captura los productos y déjalo guardado. No sale a cocina ni cuenta en el turno hasta ese día.</small>}
                        </p>
                      ) : null}
                      {!scheduleEdit && (
                        <span className="pos-item-links">
                          {orderAhead && canCharge && dueCents > 0 && visibleItems.length > 0 && <button type="button" className="pos-link" onClick={() => setDeposit({ amount: '', method: 'EFECTIVO', tip: '' })}>Registrar anticipo</button>}
                          {orderAhead && <button type="button" className="pos-link" disabled={busy} onClick={() => saveSchedule(null)}>Pasar a hoy</button>}
                          {!liveItems.some((item) => item.sentAt) && (
                            <button
                              type="button"
                              className="pos-link"
                              onClick={() => {
                                const base = order.scheduledAt ? new Date(order.scheduledAt) : null
                                setScheduleEdit({
                                  date: base ? base.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }) : tomorrowIso(),
                                  time: base ? base.toLocaleTimeString('en-GB', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' }) : '14:00',
                                })
                              }}
                            >
                              {order.scheduledAt ? 'Cambiar fecha' : 'Programar para otro día'}
                            </button>
                          )}
                        </span>
                      )}
                      {scheduleEdit && (
                        <div className="pos-inline-form">
                          <input type="date" aria-label="Día del pedido" min={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })} value={scheduleEdit.date} onChange={(event) => setScheduleEdit({ ...scheduleEdit, date: event.target.value })} />
                          <input type="time" aria-label="Hora del pedido" value={scheduleEdit.time} onChange={(event) => setScheduleEdit({ ...scheduleEdit, time: event.target.value })} />
                          <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !scheduleEdit.date || !scheduleEdit.time} onClick={() => saveSchedule(scheduleIso(scheduleEdit.date, scheduleEdit.time))}>Guardar fecha</button>
                          <button type="button" className="pos-btn" onClick={() => setScheduleEdit(null)}>Cancelar</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {order.separate ? (
                  <div className="pos-seats">
                    <span className="pos-hint">Lo que agregues es de</span>
                    <div className="pos-seat-chips">
                      {Array.from({ length: order.guests }, (_, index) => index + 1).map((number) => (
                        <button key={number} type="button" className={`pos-btn${seat === number ? ' is-active' : ''}`} aria-pressed={seat === number} onClick={() => setSeat(number)}>
                          {number}
                        </button>
                      ))}
                      <button type="button" className={`pos-btn${seat === null ? ' is-active' : ''}`} aria-pressed={seat === null} onClick={() => setSeat(null)}>
                        Compartir
                      </button>
                      <button type="button" className="pos-btn" aria-label="Agregar un comensal" disabled={busy} onClick={() => changeOrder({ guests: order.guests + 1 })}>+</button>
                    </div>
                    <button type="button" className="pos-link" disabled={busy} onClick={() => changeOrder({ separate: false })}>Juntar en una sola cuenta</button>
                  </div>
                ) : !isTakeout ? (
                  <button type="button" className="pos-link pos-seats-toggle" disabled={busy} onClick={() => changeOrder({ separate: true })}>Separar cuentas por comensal</button>
                ) : null}

                {!isTakeout && (
                  <div className="pos-course" role="group" aria-label="Tiempo de lo que agregues">
                    <span className="pos-hint">Lo que agregues va como</span>
                    {[1, 2, 3].map((value) => (
                      <button key={value} type="button" className={`pos-tab${course === value ? ' is-active' : ''}`} aria-pressed={course === value} onClick={() => setCourse(value)}>
                        {courseNames[value]}
                      </button>
                    ))}
                  </div>
                )}

                <ul className="pos-items">
                  {!visibleItems.length && <li className="pos-hint">Sin productos todavía. Agrégalos desde el menú.</li>}
                  {billItems.map((item, index) => (
                    <li key={item.id} className="pos-item">
                      {order.separate && (index === 0 || (billItems[index - 1].seat || null) !== (item.seat || null)) && (
                        <div className="pos-seat-head">
                          <strong>{item.seat ? `Comensal ${item.seat}` : 'Para compartir'}</strong>
                          <span className="q-mono">{fmt(seatTotal(item.seat || null) / 100)}</span>
                          {seatDue(item.seat || null) > 0 ? (
                            <span className="pos-item-links">
                              {billPrinter && item.seat && (
                                <button type="button" className="pos-link" disabled={busy || pendingToSend > 0} onClick={() => printSeat(item.seat as number)}>Imprimir</button>
                              )}
                              {canCharge && <button type="button" className="pos-link" disabled={busy || pendingToSend > 0} onClick={() => startSeatPay(item.seat || null)}>Cobrar</button>}
                            </span>
                          ) : (
                            <span className="pos-chip is-pagado">Pagado</span>
                          )}
                        </div>
                      )}
                      <div className="pos-item-line">
                        <span>
                          <span className="q-mono">{item.quantity}</span> {item.name}
                          {order.employeeDeal && item.createdAt && <small className="pos-item-date"> {dayMonth.format(new Date(item.createdAt))}</small>}
                          {(item.course || 1) > 1 && item.status !== 'CAPTURADO' && <small className="pos-item-course"> {courseNames[item.course || 1]}</small>}
                        </span>
                        <span className="q-mono">
                          {fmt((Number(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDelta), 0)) * item.quantity)}
                        </span>
                      </div>
                      {(item.modifiers.length > 0 || item.notes) && (
                        <div className="pos-item-mods">
                          {[...item.modifiers.map((modifier) => modifier.name), item.notes].filter(Boolean).join(', ')}
                        </div>
                      )}
                      <div className="pos-item-line">
                        <span>
                          <span className={`pos-chip is-${item.status.toLowerCase()}`}>{itemStatusLabels[item.status]}</span>
                          {item.paidAt && <span className="pos-chip is-pagado">Pagado</span>}
                          {order.separate && !item.paidAt && (
                            <select
                              className="pos-seat-move"
                              aria-label={`Comensal de ${item.name}`}
                              disabled={busy}
                              value={item.seat || ''}
                              onChange={(event) => moveSeat(item.id, event.target.value ? Number(event.target.value) : null)}
                            >
                              {Array.from({ length: order.guests }, (_, index) => index + 1).map((number) => (
                                <option key={number} value={number}>Comensal {number}</option>
                              ))}
                              <option value="">Compartir</option>
                            </select>
                          )}
                        </span>
                        <span className="pos-item-links">
                          {item.sentAt && item.status !== 'CAPTURADO' && noteId !== item.id && cancelId !== item.id && (
                            <button type="button" className="pos-link" disabled={busy} onClick={() => reprintItem(item)}>
                              Reimprimir
                            </button>
                          )}
                          {item.status === 'CAPTURADO' && !isTakeout && noteId !== item.id && cancelId !== item.id && (
                            <button type="button" className="pos-link" disabled={busy} aria-label={`Tiempo: ${courseNames[item.course || 1]}. Toca para cambiarlo`} onClick={() => changeCourse(item)}>
                              {courseNames[item.course || 1]}
                            </button>
                          )}
                          {item.status === 'CAPTURADO' && noteId !== item.id && cancelId !== item.id && (
                            <button type="button" className="pos-link" onClick={() => { setNoteId(item.id); setNoteText(item.notes || ''); setCancelId('') }}>
                              {item.notes ? 'Editar comentario' : 'Comentario'}
                            </button>
                          )}
                          {cancelId !== item.id && noteId !== item.id && !item.paidAt && (
                            <button type="button" className="pos-link" onClick={() => { setCancelId(item.id); setCancelReason(''); setNoteId('') }}>
                              Cancelar
                            </button>
                          )}
                        </span>
                      </div>
                      {noteId === item.id && (
                        <div className="pos-inline-form">
                          <input
                            aria-label={`Comentario para ${item.name}`}
                            placeholder="Comentario para cocina o barra"
                            maxLength={200}
                            value={noteText}
                            onChange={(event) => setNoteText(event.target.value)}
                            onKeyDown={(event) => { if (event.key === 'Enter') saveNote() }}
                          />
                          <button type="button" className="pos-btn pos-btn-primary" disabled={busy} onClick={saveNote}>
                            Guardar
                          </button>
                          <button type="button" className="pos-btn" onClick={() => setNoteId('')}>No</button>
                        </div>
                      )}
                      {cancelId === item.id && (
                        <div className="pos-inline-form">
                          <input
                            aria-label="Motivo de la cancelación"
                            placeholder="Motivo"
                            value={cancelReason}
                            onChange={(event) => setCancelReason(event.target.value)}
                          />
                          <button type="button" className="pos-btn pos-btn-danger" disabled={busy || !cancelReason.trim()} onClick={confirmCancelItem}>
                            Confirmar
                          </button>
                          <button type="button" className="pos-btn" onClick={() => setCancelId('')}>No</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {canAuthorize && cancelledItems.length > 0 && (
                  <div className="pos-cancelled">
                    <h4>Cancelados ({cancelledItems.length})</h4>
                    <ul>
                      {cancelledItems.map((item) => (
                        <li key={item.id}>
                          <span>
                            <s><span className="q-mono">{item.quantity}</span> {item.name}</s>
                            <small>{item.sentAt ? 'Ya estaba en cocina' : 'Antes de enviar'}{item.cancelReason ? `. Motivo: ${item.cancelReason}` : ''}</small>
                          </span>
                          <s className="q-mono">{fmt((Number(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDelta), 0)) * item.quantity)}</s>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(payRows || printPick) && picked && (
                  <div className="pos-sheet">
                    <h3>{printPick ? 'Imprimir cuenta parcial' : 'Cobrar por producto'}</h3>
                    <p className="pos-hint">{printPick ? 'Marca los productos de esta persona. Se imprime una cuenta solo con ellos; la mesa no cambia.' : 'Marca lo que paga esta persona. La cuenta sigue abierta hasta que todo quede pagado.'}</p>
                    <ul className="pos-paypick">
                      {unpaidItems.map((item) => {
                        const count = picked[item.id] || 0
                        return (
                          <li key={item.id} className={count > 0 ? 'is-on' : ''}>
                            <span className="pos-paypick-name">
                              {item.name}
                              {order.separate && <small>{item.seat ? `Comensal ${item.seat}` : 'Para compartir'}</small>}
                              {item.modifiers.length > 0 && <small>{item.modifiers.map((modifier) => modifier.name).join(', ')}</small>}
                            </span>
                            <span className="q-mono">{fmt(unitCents(item) / 100)}</span>
                            {item.quantity === 1 ? (
                              <button
                                type="button"
                                className={`pos-btn${count ? ' is-active' : ''}`}
                                aria-pressed={count > 0}
                                onClick={() => setPicked({ ...picked, [item.id]: count ? 0 : 1 })}
                              >
                                {count ? 'Marcado' : 'Marcar'}
                              </button>
                            ) : (
                              <span className="pos-paypick-qty">
                                <button type="button" className="pos-btn" aria-label={`Una pieza menos de ${item.name}`} disabled={count === 0} onClick={() => setPicked({ ...picked, [item.id]: count - 1 })}>−</button>
                                <strong className="q-mono">{count} de {item.quantity}</strong>
                                <button type="button" className="pos-btn" aria-label={`Una pieza más de ${item.name}`} disabled={count >= item.quantity} onClick={() => setPicked({ ...picked, [item.id]: count + 1 })}>+</button>
                              </span>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                    {!printPick && (
                    <div className="pos-pay-row">
                      <select aria-label="Forma de pago" value={pickMethod} onChange={(event) => setPickMethod(event.target.value as PayMethod)}>
                        {payMethodLabels.map((method) => (
                          <option key={method.value} value={method.value}>{method.label}</option>
                        ))}
                      </select>
                      <label className="pos-field">
                        Propina
                        <input type="number" min={0} step="0.01" inputMode="decimal" value={pickTip} onChange={(event) => setPickTip(event.target.value)} />
                      </label>
                    </div>
                    )}
                    <div className="pos-total">
                      <span>{printPick ? 'Total de esta cuenta' : Number(pickTip) > 0 ? 'Esta persona paga, con propina' : 'Esta persona paga'}</span>
                      <strong className="q-mono">{fmt((pickedCents + (printPick ? 0 : Math.round(Number(pickTip || 0) * 100))) / 100)}</strong>
                    </div>
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => { setPicked(null); setPrintPick(false) }}>Regresar</button>
                      <button type="button" className="pos-btn" onClick={() => setPicked(Object.fromEntries(unpaidItems.map((item) => [item.id, item.quantity])))}>Marcar todo</button>
                      {billPrinter && (
                        <button type="button" className={`pos-btn${printPick ? ' pos-btn-primary' : ''}`} disabled={busy || pickedCents <= 0} onClick={printPicked}>
                          Imprimir lo marcado
                        </button>
                      )}
                      {!printPick && (
                        <button type="button" className="pos-btn pos-btn-primary" disabled={busy || pickedCents <= 0} onClick={confirmPickedPay}>
                          Cobrar {fmt((pickedCents + Math.round(Number(pickTip || 0) * 100)) / 100)}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {payRows && !picked && (
                  <div className="pos-sheet pos-pay">
                    <h3>Cobrar {fmt(totalCents / 100)}</h3>
                    {Number(order.paid || 0) > 0 && <p className="pos-hint">Ya se cobraron {fmt(Number(order.paid))} de esta cuenta.</p>}
                    {inKitchen > 0 && (
                      <p className="pos-hint is-warn">
                        {inKitchen === 1 ? 'Hay 1 producto que cocina aún no entrega.' : `Hay ${inKitchen} productos que cocina aún no entrega.`}
                      </p>
                    )}
                    {order.employeeDeal && <p className="pos-hint">El descuento de la semana ya está aplicado y no se puede cambiar.</p>}
                    {storedDiscount > 0 && (
                      <p className="pos-hint">Ya trae un descuento de {fmt(storedDiscount)}{order.discountReason ? `: ${order.discountReason}` : ''}. Para cambiarlo, regresa y quítalo.</p>
                    )}
                    {payRows.length === 1 && (
                      <>
                        <section className="pos-pay-part">
                          <h4>Forma de pago</h4>
                          <div className="pos-pay-methods" role="group" aria-label="Forma de pago">
                            {payMethodLabels.map((method) => (
                              <button key={method.value} type="button" className={`pos-pay-method${payRows[0].method === method.value ? ' is-active' : ''}`} aria-pressed={payRows[0].method === method.value} disabled={courtesy} onClick={() => updatePayRow(0, { method: method.value, received: '' })}>
                                {method.label}
                              </button>
                            ))}
                          </div>
                        </section>
                        {!courtesy && (
                          <details className="pos-pay-part pos-pay-fold">
                            <summary><span>Propina</span><strong className="q-mono">{Number(payRows[0].tip || 0) > 0 ? fmt(Number(payRows[0].tip)) : 'Sin propina'}</strong></summary>
                            <div className="pos-inline-form">
                              <button type="button" className={`pos-btn${Number(payRows[0].tip || 0) === 0 ? ' is-active' : ''}`} onClick={() => updatePayRow(0, { tip: '' })}>Sin propina</button>
                              {print.tips.map((percent) => {
                                const value = (Math.round((totalCents * percent) / 100) / 100).toFixed(2)
                                return (
                                  <button key={percent} type="button" className={`pos-btn${payRows[0].tip === value ? ' is-active' : ''}`} onClick={() => updatePayRow(0, { tip: value })}>
                                    {percent}%, {fmt(Number(value))}
                                  </button>
                                )
                              })}
                              <label className="pos-field">
                                Otra cantidad $
                                <input aria-label="Propina" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={payRows[0].tip} onChange={(event) => updatePayRow(0, { tip: event.target.value })} />
                              </label>
                            </div>
                          </details>
                        )}
                        {payRows[0].method === 'EFECTIVO' && !courtesy && (() => {
                          const dueCents = Math.round((Number(payRows[0].amount || 0) + Number(payRows[0].tip || 0)) * 100)
                          const change = Math.round(Number(payRows[0].received || 0) * 100) - dueCents
                          return (
                            <section className="pos-pay-part">
                              <h4>Con cuánto paga</h4>
                              <div className="pos-change">
                                <label className="pos-field">
                                  Recibí $
                                  <input aria-label="Con cuánto paga" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={payRows[0].received || ''} onChange={(event) => updatePayRow(0, { received: event.target.value })} />
                                </label>
                                <button type="button" className="pos-btn" onClick={() => updatePayRow(0, { received: (dueCents / 100).toFixed(2) })}>Exacto</button>
                                {[50, 100, 200, 500, 1000].filter((bill) => bill * 100 >= dueCents).slice(0, 4).map((bill) => (
                                  <button key={bill} type="button" className="pos-btn" onClick={() => updatePayRow(0, { received: String(bill) })}>${bill}</button>
                                ))}
                                {Number(payRows[0].received) > 0 && (
                                  <strong className={`pos-change-due${change < 0 ? ' is-short' : ''}`} role="status">
                                    {change >= 0 ? `Cambio: ${fmt(change / 100)}` : `Le faltan ${fmt(-change / 100)}`}
                                  </strong>
                                )}
                              </div>
                            </section>
                          )
                        })()}
                      </>
                    )}
                    {payRows.length > 1 && (
                      <section className="pos-pay-part">
                        <h4>Pagos</h4>
                    {payRows.map((row, index) => (
                      <div key={index} className="pos-pay-row">
                        <select aria-label="Forma de pago" value={row.method} onChange={(event) => updatePayRow(index, { method: event.target.value as PayMethod })}>
                          {payMethodLabels.map((method) => (
                            <option key={method.value} value={method.value}>{method.label}</option>
                          ))}
                        </select>
                        <label className="pos-field">
                          Monto
                          <input type="number" min={0} step="0.01" inputMode="decimal" value={row.amount} onChange={(event) => updatePayRow(index, { amount: event.target.value })} />
                        </label>
                        <label className="pos-field">
                          Propina
                          <input type="number" min={0} step="0.01" inputMode="decimal" value={row.tip} onChange={(event) => updatePayRow(index, { tip: event.target.value })} />
                        </label>
                        {row.method === 'EFECTIVO' && !courtesy && (
                          <div className="pos-change">
                            <label className="pos-field">
                              Recibí
                              <input aria-label="Con cuánto paga" type="number" min={0} step="0.01" inputMode="decimal" placeholder="Con cuánto paga" value={row.received || ''} onChange={(event) => updatePayRow(index, { received: event.target.value })} />
                            </label>
                            {[100, 200, 500, 1000].filter((bill) => bill * 100 >= Math.round((Number(row.amount || 0) + Number(row.tip || 0)) * 100)).slice(0, 3).map((bill) => (
                              <button key={bill} type="button" className="pos-btn" onClick={() => updatePayRow(index, { received: String(bill) })}>${bill}</button>
                            ))}
                            {Number(row.received) > 0 && (() => {
                              const change = Math.round(Number(row.received) * 100) - Math.round((Number(row.amount || 0) + Number(row.tip || 0)) * 100)
                              return (
                                <strong className={`pos-change-due${change < 0 ? ' is-short' : ''}`} role="status">
                                  {change >= 0 ? `Cambio: ${fmt(change / 100)}` : `Le faltan ${fmt(-change / 100)}`}
                                </strong>
                              )
                            })()}
                          </div>
                        )}
                      </div>
                    ))}
                      </section>
                    )}
                    {canAuthorize && !order.employeeDeal && storedDiscount === 0 && !order.billPrinted && (
                      <details className="pos-pay-part pos-pay-fold" open={discountCents > 0 || courtesy || undefined}>
                        <summary><span>Descuento o cortesía</span><strong className="q-mono">{courtesy ? 'Cortesía' : discountCents > 0 ? `-${fmt(discountCents / 100)}` : 'Ninguno'}</strong></summary>
                    {(
                      <div className="pos-inline-form">
                        <label className="pos-field">
                          Descuento
                          <input
                            type="number"
                            min={0}
                            max={discountPercent ? 100 : undefined}
                            step={discountPercent ? '1' : '0.01'}
                            inputMode="decimal"
                            placeholder={discountPercent ? '0' : '0.00'}
                            value={discount}
                            onChange={(event) => changeDiscount(event.target.value)}
                          />
                        </label>
                        <button type="button" className={`pos-btn${discountPercent ? '' : ' is-active'}`} aria-pressed={!discountPercent} onClick={() => changeDiscount('', false)}>$</button>
                        <button type="button" className={`pos-btn${discountPercent ? ' is-active' : ''}`} aria-pressed={discountPercent} onClick={() => changeDiscount('', true)}>%</button>
                        {discountCents > 0 && !courtesy && <span className="pos-hint">Se descuentan {fmt(discountCents / 100)}</span>}
                        <button
                          type="button"
                          className={`pos-btn${courtesy ? ' is-active' : ''}`}
                          aria-pressed={courtesy}
                          onClick={() => {
                            const next = !courtesy
                            setCourtesy(next)
                            setDiscount('')
                            setPayRows((previous) => (previous ? [{ ...previous[0], amount: next ? '0.00' : (subtotalCents / 100).toFixed(2), tip: '' }] : previous))
                          }}
                        >
                          Cortesía
                        </button>
                      </div>
                    )}
                    {canAuthorize && !order.employeeDeal && discountCents > 0 && (
                      <label className="pos-form-stack">
                        <span className="pos-hint">{courtesy ? `Cortesía: la cuenta de ${fmt(subtotalCents / 100)} se cierra sin cobro. Escribe el motivo; queda a tu nombre.` : 'Motivo del descuento; queda a tu nombre.'}</span>
                        <input aria-label={courtesy ? 'Motivo de la cortesía' : 'Motivo del descuento'} placeholder={courtesy ? 'Motivo de la cortesía' : 'Motivo del descuento'} maxLength={200} value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} />
                      </label>
                    )}
                      </details>
                    )}
                    <details className="pos-pay-part pos-pay-fold" open={payRows.length > 1 || undefined}>
                      <summary><span>Dividir la cuenta</span><strong>{payRows.length > 1 ? `${payRows.length} pagos` : 'Un solo pago'}</strong></summary>
                    <div className="pos-inline-form">
                      <span className="pos-hint">Dividir entre</span>
                      <button type="button" className="pos-btn" aria-label="Una parte menos" onClick={() => setSplitInto((value) => Math.max(2, value - 1))}>−</button>
                      <strong className="q-mono">{splitInto}</strong>
                      <button type="button" className="pos-btn" aria-label="Una parte más" onClick={() => setSplitInto((value) => Math.min(20, value + 1))}>+</button>
                      <button type="button" className="pos-btn" onClick={splitEqually}>Partes iguales</button>
                      {!order.employeeDeal && <button type="button" className="pos-btn" onClick={() => setPicked({})}>Por producto</button>}
                    </div>
                    </details>
                    {tipCents > 0 && (
                      <div className="pos-total">
                        <span>Con propina de {fmt(tipCents / 100)}</span>
                        <strong className="q-mono">{fmt((totalCents + tipCents) / 100)}</strong>
                      </div>
                    )}
                    <p className={`pos-hint${remainingCents !== 0 ? ' is-warn' : ''}`}>
                      {remainingCents === 0
                        ? 'Los pagos cubren el total.'
                        : remainingCents > 0
                          ? `Faltan ${fmt(remainingCents / 100)}`
                          : `Sobran ${fmt(-remainingCents / 100)}`}
                    </p>
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setPayRows(null)}>Regresar</button>
                      <button type="button" className="pos-btn" disabled={remainingCents <= 0} onClick={addPayRow}>Otro pago</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || remainingCents !== 0 || (discountCents > 0 && !order.employeeDeal && discountReason.trim().length < 2)} onClick={confirmPay}>
                        {courtesy ? 'Cerrar como cortesía' : `Cobrar ${fmt((totalCents + tipCents) / 100)}`}
                      </button>
                    </div>
                  </div>
                )}

                {!payRows && moving && (
                  <div className="pos-sheet">
                    <h3>Cambiar de mesa</h3>
                    {!freeTables.length && <p className="pos-hint">No hay mesas libres en este momento.</p>}
                    {freeTables.length > 0 && (
                      <select aria-label="Mesa de destino" value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
                        <option value="">Elige la mesa de destino</option>
                        {freeTables.map((table) => (
                          <option key={table.id} value={table.id}>{table.label}</option>
                        ))}
                      </select>
                    )}
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setMoving(false)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !moveTo} onClick={moveOrder}>Cambiar</button>
                    </div>
                  </div>
                )}

                {!payRows && waiterPick && (
                  <div className="pos-sheet">
                    <h3>Cambiar mesero</h3>
                    <p className="pos-hint">La cuenta, su venta y su propina pasan a contar para quien elijas. Queda anotado en la bitácora.</p>
                    <select aria-label="Mesero que se queda con la cuenta" value={waiterPick.to} onChange={(event) => setWaiterPick({ ...waiterPick, to: event.target.value })}>
                      <option value="">Elige al mesero</option>
                      {waiterPick.waiters.filter((item) => item.id !== waiterPick.current).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setWaiterPick(null)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !waiterPick.to} onClick={saveWaiter}>Cambiar</button>
                    </div>
                  </div>
                )}

                {!payRows && passing && (
                  <div className="pos-sheet">
                    <h3>Pasar productos a otra mesa</h3>
                    <p className="pos-hint">Marca lo que se va. Si la otra mesa ya tiene cuenta, se suma a esa; si está libre, se le abre una.</p>
                    <ul className="pos-pass-list">
                      {liveItems.filter((item) => !item.paidAt).map((item) => (
                        <li key={item.id}>
                          <label>
                            <input
                              type="checkbox"
                              checked={passIds.includes(item.id)}
                              onChange={(event) => setPassIds(event.target.checked ? [...passIds, item.id] : passIds.filter((itemId) => itemId !== item.id))}
                            />
                            <span>{item.quantity} {item.name}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    <select aria-label="Mesa de destino" value={passTo} onChange={(event) => setPassTo(event.target.value)}>
                      <option value="">Elige la mesa de destino</option>
                      {passTables.map((table) => (
                        <option key={table.id} value={table.id}>{table.label}</option>
                      ))}
                    </select>
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setPassing(false)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !passTo || !passIds.length} onClick={passItems}>
                        Pasar{passIds.length ? ` (${passIds.length})` : ''}
                      </button>
                    </div>
                  </div>
                )}

                {!payRows && joining && (
                  <div className="pos-sheet">
                    <h3>Juntar con otra mesa</h3>
                    <p className="pos-hint">Todo lo de esta cuenta se pasa a la cuenta de la otra mesa y esta mesa queda libre. No se puede deshacer; si te equivocas, usa "Pasar productos a otra mesa".</p>
                    {!busyTables.length && <p className="pos-hint">No hay otra mesa con cuenta abierta.</p>}
                    {busyTables.length > 0 && (
                      <select aria-label="Mesa con la que se junta" value={joinTo} onChange={(event) => setJoinTo(event.target.value)}>
                        <option value="">Elige la mesa</option>
                        {busyTables.map((table) => (
                          <option key={table.id} value={table.id}>{table.label}</option>
                        ))}
                      </select>
                    )}
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setJoining(false)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || !joinTo} onClick={joinTables}>Juntar</button>
                    </div>
                  </div>
                )}

                {!payRows && early && (
                  <div className="pos-sheet">
                    <h3>Poner descuento</h3>
                    <p className="pos-hint">Se guarda en la cuenta: al imprimirla ya sale con el total rebajado y al cobrar se respeta. Queda a tu nombre.</p>
                    <div className="pos-inline-form">
                      <label className="pos-field">
                        Descuento
                        <input type="number" min={0} max={early.percent ? 100 : undefined} step={early.percent ? '1' : '0.01'} inputMode="decimal" placeholder={early.percent ? '0' : '0.00'} value={early.value} onChange={(event) => setEarly({ ...early, value: event.target.value })} />
                      </label>
                      <button type="button" className={`pos-btn${early.percent ? '' : ' is-active'}`} aria-pressed={!early.percent} onClick={() => setEarly({ ...early, percent: false, value: '' })}>$</button>
                      <button type="button" className={`pos-btn${early.percent ? ' is-active' : ''}`} aria-pressed={early.percent} onClick={() => setEarly({ ...early, percent: true, value: '' })}>%</button>
                      {earlyCents > 0 && <span className="pos-hint">Se descuentan {fmt(earlyCents / 100)}; quedaría en {fmt((orderSubtotalCents - earlyCents) / 100)}</span>}
                    </div>
                    <input aria-label="Motivo del descuento" placeholder="Motivo del descuento" maxLength={200} value={early.reason} onChange={(event) => setEarly({ ...early, reason: event.target.value })} />
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setEarly(null)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || earlyCents <= 0 || earlyCents > orderSubtotalCents || early.reason.trim().length < 2} onClick={() => saveEarlyDiscount(earlyCents / 100, early.reason.trim())}>
                        Guardar descuento
                      </button>
                    </div>
                  </div>
                )}

                {deposit && !payRows && (
                  <div className="pos-sheet">
                    <h3>Registrar abono</h3>
                    <p className="pos-hint">Un pago a cuenta. La mesa sigue abierta y la cuenta se imprime con lo que resta. Faltan {fmt(dueCents / 100)}.</p>
                    <div className="pos-pay-row">
                      <label className="pos-field">
                        Monto
                        <input type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={deposit.amount} onChange={(event) => setDeposit({ ...deposit, amount: event.target.value })} />
                      </label>
                      <select aria-label="Forma de pago" value={deposit.method} onChange={(event) => setDeposit({ ...deposit, method: event.target.value as PayMethod })}>
                        {payMethodLabels.map((method) => (
                          <option key={method.value} value={method.value}>{method.label}</option>
                        ))}
                      </select>
                      <label className="pos-field">
                        Propina
                        <input type="number" min={0} step="0.01" inputMode="decimal" value={deposit.tip} onChange={(event) => setDeposit({ ...deposit, tip: event.target.value })} />
                      </label>
                    </div>
                    {depositCents >= dueCents && depositCents > 0 && <p className="pos-hint">El abono debe ser menor a lo que falta. Para liquidar, usa Cobrar.</p>}
                    {depositCents > 0 && depositCents < dueCents && <p className="pos-hint">Después del abono restan {fmt((dueCents - depositCents) / 100)}.</p>}
                    <div className="pos-actions">
                      <button type="button" className="pos-btn" onClick={() => setDeposit(null)}>Regresar</button>
                      <button type="button" className="pos-btn pos-btn-primary" disabled={busy || depositCents <= 0 || depositCents >= dueCents} onClick={saveDeposit}>
                        Registrar abono
                      </button>
                    </div>
                  </div>
                )}

                {!payRows && !printPick && !deposit && !moving && !passing && !joining && !early && (
                  <div className="pos-foot">
                    {storedDiscount > 0 && (
                      <div className="pos-discount-line">
                        <span>Subtotal {fmt(order.subtotal)}. Descuento de {fmt(storedDiscount)}{order.discountReason ? `: ${order.discountReason}` : ''}{order.discountByName ? `, autorizó ${order.discountByName}` : ''}</span>
                        {canAuthorize && Number(order.paid || 0) === 0 && !order.billPrinted && (
                          <button type="button" className="pos-link" disabled={busy} onClick={() => saveEarlyDiscount(0, '')}>Quitar descuento</button>
                        )}
                      </div>
                    )}
                    <div className="pos-total">
                      <span>{Number(order.paid || 0) > 0 ? 'Falta por cobrar' : 'Total'}</span>
                      <strong className="q-mono">{fmt(Number(order.due ?? order.total))}</strong>
                    </div>
                    {Number(order.paid || 0) > 0 && <p className="pos-hint">Total {fmt(order.total)}, ya cobrado {fmt(Number(order.paid))}.</p>}
                    {lastRound.length > 0 && pendingToSend === 0 && (
                      <button type="button" className="pos-btn pos-btn-block pos-btn-round" disabled={busy} onClick={repeatRound}>
                        Repetir última ronda ({lastRound.reduce((sum, item) => sum + item.quantity, 0)})
                      </button>
                    )}
                    <div className={`pos-steps is-${stage}`}>
                      {pendingToSend > 0 && orderAhead && <p className="pos-hint">Guardado. Se envía a cocina el día del pedido.</p>}
                      {pendingToSend > 0 && !orderAhead && (
                        <button type="button" className={`pos-btn pos-btn-block${stage === 'send' ? ' pos-btn-send' : ''}`} disabled={busy} onClick={() => sendToKitchen(pendingCourses.length > 1 ? pendingCourses[0] : undefined)}>
                          {pendingCourses.length > 1
                            ? `Enviar ${coursePlural[pendingCourses[0]]} (${order.items.filter((item) => item.status === 'CAPTURADO' && (item.course || 1) === pendingCourses[0]).length})`
                            : `Enviar a cocina (${pendingToSend})`}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`pos-btn pos-btn-block pos-btn-print${stage === 'print' ? ' pos-btn-primary' : ''}`}
                        disabled={busy || !visibleItems.length || pendingToSend > 0}
                        onClick={printBill}
                      >
                        {order.billPrinted ? 'Reimprimir cuenta' : 'Imprimir cuenta'}
                      </button>
                      {canCharge && (
                        <button
                          type="button"
                          className={`pos-btn pos-btn-block${stage === 'pay' ? ' pos-btn-primary' : ''}`}
                          disabled={busy || !visibleItems.length || pendingToSend > 0 || Boolean(order.employeeDeal?.house)}
                          onClick={startPay}
                        >
                          Cobrar
                        </button>
                      )}
                    </div>
                    {!canCharge && <p className="pos-hint">Tu usuario no tiene permiso de cobro. Imprime la cuenta; el cobro se realiza en caja.</p>}
                    {pendingCourses.length > 1 && (
                      <button type="button" className="pos-link" disabled={busy} onClick={() => sendToKitchen()}>
                        Enviar todo junto ({pendingToSend})
                      </button>
                    )}
                    {canAuthorize && !order.employeeDeal && order.billPrinted && Number(order.paid || 0) === 0 && (
                      <p className="pos-hint">La cuenta ya se imprimió: ya no admite descuento ni cortesía.</p>
                    )}
                    <details className="pos-more">
                      <summary>Más opciones</summary>
                      <div className="pos-more-body">
                        {canAuthorize && !order.employeeDeal && !order.billPrinted && storedDiscount === 0 && Number(order.paid || 0) === 0 && visibleItems.length > 0 && (
                          <button type="button" className="pos-btn pos-btn-block" disabled={busy} onClick={() => setEarly({ value: '', percent: false, reason: '' })}>
                            Poner descuento
                          </button>
                        )}
                        {!isTakeout && Number(order.paid || 0) === 0 && busyTables.length > 0 && (
                          <button type="button" className="pos-link" onClick={() => { setJoining(true); setJoinTo('') }}>
                            Juntar con otra mesa
                          </button>
                        )}
                        {billPrinter && unpaidItems.length > 0 && pendingToSend === 0 && (
                          <button type="button" className="pos-link" onClick={() => { setPicked({}); setPrintPick(true) }}>
                            Imprimir cuenta parcial
                          </button>
                        )}
                        {canCharge && !order.employeeDeal && dueCents > 0 && visibleItems.length > 0 && (pendingToSend === 0 || orderAhead) && (
                          <button type="button" className="pos-link" onClick={() => setDeposit({ amount: '', method: 'EFECTIVO', tip: '' })}>
                            {orderAhead ? 'Registrar anticipo' : 'Registrar abono'}
                          </button>
                        )}
                        {sentRounds.length > 0 && (
                          <button type="button" className="pos-link" aria-expanded={reprintOpen} onClick={() => setReprintOpen(!reprintOpen)}>
                            Reimprimir comanda
                          </button>
                        )}
                        {reprintOpen && (
                          <ul className="pos-reprint">
                            {sentRounds.map((round) => (
                              <li key={round.sentAt}>
                                <span>
                                  <strong>Enviada a las {clockTime.format(new Date(round.sentAt))}</strong>
                                  <small>{round.items.map((item) => `${item.quantity} ${item.name}`).join(', ')}</small>
                                </span>
                                <button type="button" className="pos-btn" disabled={busy} onClick={() => reprintRound(round.sentAt)}>Reimprimir</button>
                              </li>
                            ))}
                          </ul>
                        )}
                        {!isTakeout && liveItems.some((item) => !item.paidAt) && (
                          <button type="button" className="pos-link" onClick={() => { setPassing(true); setPassIds([]); setPassTo('') }}>
                            Pasar productos a otra mesa
                          </button>
                        )}
                        {!isTakeout && (
                          <button type="button" className="pos-link" onClick={() => { setMoving(true); setMoveTo('') }}>
                            Cambiar de mesa
                          </button>
                        )}
                        {canAuthorize && order.type !== 'EMPLEADO' && order.type !== 'CUENTA' && (
                          <button type="button" className="pos-link" disabled={busy} onClick={openWaiterPick}>
                            Cambiar mesero
                          </button>
                        )}
                        {canAuthorize && !liveItems.length && Number(order.paid || 0) === 0 && (
                          cancelledItems.some((item) => item.sentAt) ? (
                            <>
                              <button type="button" className="pos-btn pos-btn-danger pos-btn-block" disabled={busy} onClick={() => cancelWholeOrder('Se canceló todo lo que tenía la cuenta')}>
                                Cerrar esta cuenta
                              </button>
                              <p className="pos-hint">Algo de esta cuenta ya había salido a cocina, así que no se borra: se cierra como cancelada y queda en el historial y en Alertas.</p>
                            </>
                          ) : (
                            <button type="button" className="pos-btn pos-btn-danger pos-btn-block" disabled={busy} onClick={deleteEmptyOrder}>
                              Eliminar esta cuenta sin consumo
                            </button>
                          )
                        )}
                        {canAuthorize && liveItems.length > 0 && Number(order.paid || 0) === 0 && (
                          cancelAll === null ? (
                            <button type="button" className="pos-link" onClick={() => setCancelAll('')}>Cancelar toda la cuenta</button>
                          ) : (
                            <form className="pos-form-stack" onSubmit={(event) => { event.preventDefault(); if (cancelAll.trim()) cancelWholeOrder(cancelAll.trim()) }}>
                              <input aria-label="Motivo para cancelar la cuenta" placeholder="Motivo para cancelar toda la cuenta" maxLength={120} autoFocus value={cancelAll} onChange={(event) => setCancelAll(event.target.value)} />
                              <div className="pos-inline-form">
                                <button type="submit" className="pos-btn pos-btn-danger" disabled={busy || !cancelAll.trim()}>Sí, cancelar la cuenta</button>
                                <button type="button" className="pos-btn" onClick={() => setCancelAll(null)}>No cancelar</button>
                              </div>
                            </form>
                          )
                        )}
                      </div>
                    </details>
                    {order.employeeDeal?.house && canAuthorize && liveItems.length > 0 && (
                      <button type="button" className="pos-btn pos-btn-primary pos-btn-block" disabled={busy || pendingToSend > 0} onClick={closeHouseOrder}>
                        Cerrar sin cobro
                      </button>
                    )}
                    {order.employeeDeal && (
                      <p className="pos-hint">
                        {order.employeeDeal.house ? `Cuenta de la casa: todo va al 100% de descuento. Lleva ${fmt(order.employeeDeal.discount)} de consumo, que se cierra sin cobro.` : order.type === 'CUENTA' ? 'Cuenta común.' : 'Cuenta de empleado.'} {Number(order.employeeDeal.thisWeek) > 0 ? `Lo de esta semana lleva ${order.employeeDeal.percent ?? 50}% de descuento: se descuentan ${fmt(order.employeeDeal.discount)} si se paga a más tardar el domingo.` : ''}
                        {Number(order.employeeDeal.fullPrice) > 0 ? ` ${fmt(order.employeeDeal.fullPrice)} son de semanas anteriores y ya se cobran completos.` : ''}
                        {Number(order.employeeDeal.promo || 0) > 0 ? ` ${fmt(order.employeeDeal.promo || 0)} son de promociones, que se pagan completas.` : ''}
                      </p>
                    )}
                    {pendingToSend > 0 && <p className="pos-hint">Envía a cocina lo pendiente antes de cobrar o imprimir.</p>}
                  </div>
                )}
              </>
            )}
          </aside>
        )}
      </div>

      {order && selectedTable && (
        <section className="pos-print" aria-hidden="true">
          <TicketStyle print={print} />
          <TicketHeader print={print} place={location.name} />
          <p className="pos-print-center">Cuenta</p>
          <div className="pos-print-rule" />
          <div className="pos-print-row"><span>{selectedTable.name}</span><span>Folio {order.folio}</span></div>
          <div className="pos-print-row">
            <span>{order.guests} {order.guests === 1 ? 'persona' : 'personas'}</span>
            <span>{printDate.format(new Date())}</span>
          </div>
          {order.openedBy && <p>Atiende: {order.openedBy.name}</p>}
          <div className="pos-print-rule" />
          {visibleItems.map((item) => (
            <div key={item.id} className="pos-print-item">
              <div className="pos-print-row">
                <span>{item.quantity} {item.name}</span>
                <span>{fmt((Number(item.unitPrice) + item.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDelta), 0)) * item.quantity)}</span>
              </div>
              {item.modifiers.length > 0 && <p className="pos-print-sub">{item.modifiers.map((modifier) => modifier.name).join(', ')}</p>}
            </div>
          ))}
          <div className="pos-print-rule" />
          <div className="pos-print-row pos-print-total"><span>Total</span><span>{fmt(order.total)}</span></div>
          <div className="pos-print-rule" />
          <TicketFooter print={print} total={Number(order.total)} />
        </section>
      )}
      {ordering && order && !payRows && (
        <button type="button" className="pos-jump" onClick={() => document.getElementById('pos-cuenta')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <span>Ver cuenta{pendingToSend ? `, ${pendingToSend} sin enviar` : ''}</span>
          <strong className="q-mono">{fmt(Number(order.due ?? order.total))}</strong>
        </button>
      )}
    </div>
  )
}

const courseNames: Record<number, string> = { 1: 'Entrada', 2: 'Fuerte', 3: 'Postre' }
const coursePlural: Record<number, string> = { 1: 'entradas', 2: 'fuertes', 3: 'postres' }

// Un dibujo por estado, para leer el mapa sin depender solo del color.
const tableIcons: Record<string, { label: string; paths: string[] }> = {
  // Campana: hay productos sin mandar a cocina.
  unsent: { label: 'Falta enviar a cocina', paths: ['M6 16V11a6 6 0 0 1 12 0v5l2 2H4z', 'M10 21h4', 'M12 2v3'] },
  // Cubiertos: están comiendo, todo entregado.
  busy: { label: 'Ocupada', paths: ['M7 3v7a2 2 0 0 0 4 0V3', 'M9 3v18', 'M17 21V3c-2 1-3 4-3 8h3'] },
  // Reloj: cocina todavía debe algo.
  kitchen: { label: 'Esperando cocina', paths: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'] },
  // Impresora: ya se imprimió la cuenta.
  bill: { label: 'Pidió la cuenta', paths: ['M7 8V3h10v5', 'M7 17H4V8h16v9h-3', 'M7 14h10v7H7z'] },
  // Calendario: tiene reservación confirmada para hoy.
  reserved: { label: 'Reservada hoy', paths: ['M5 6h14v14H5z', 'M5 10h14', 'M9 3v4', 'M15 3v4'] },
  // Pausa: hay fuerte o postre esperando a que el mesero lo mande.
  held: { label: 'Tiempo en espera', paths: ['M9 5v14', 'M15 5v14'] },
  // Campanilla de servicio: ya salió de cocina o barra y falta llevarlo.
  ready: { label: 'Listo para llevar', paths: ['M4 18h16', 'M5 18a7 7 0 0 1 14 0', 'M12 8v3', 'M10 8h4'] },
  // Candado: la atiende otro mesero.
  locked: { label: 'De otro mesero', paths: ['M6 11h12v10H6z', 'M8 11V7a4 4 0 0 1 8 0v4'] },
}

function TableIcon({ state }: { state: string }) {
  const icon = tableIcons[state]
  if (!icon) return null
  return (
    <svg className="pos-table-icon" width="20" height="20" viewBox="0 0 24 24" role="img" aria-label={icon.label} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {icon.paths.map((d) => <path key={d} d={d} />)}
    </svg>
  )
}
