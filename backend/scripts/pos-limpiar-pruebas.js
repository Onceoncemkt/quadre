// Borra la actividad de prueba del punto de venta de una sucursal, para
// empezar en limpio: cuentas (con sus productos y pagos), pedidos web y la
// cola de impresión. NO toca el menú, las opciones, las recetas, las mesas,
// las estaciones, las impresoras, el equipo ni nada del resto de Quadre.
//
// Uso, dentro de backend/:
//   node scripts/pos-limpiar-pruebas.js correo@ejemplo.com            solo cuenta, no borra nada
//   node scripts/pos-limpiar-pruebas.js correo@ejemplo.com --borrar   borra de verdad (no se puede deshacer)
require('dotenv').config();

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-limpiar-pruebas.js correo@ejemplo.com');
  const reallyDelete = args.includes('--borrar');
  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { memberships: { include: { business: { include: { locations: true } } } } },
    });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const membership = user.memberships[0];
    if (!membership) throw new Error('Ese usuario no pertenece a ningún negocio.');
    const business = membership.business;
    const location = business.locations.find((item) => item.id === membership.locationId) || business.locations[0];
    if (!location) throw new Error(`El negocio "${business.name}" no tiene sucursales.`);

    const database = (process.env.DATABASE_URL || '').replace(/^.*\/([^/?]+)(\?.*)?$/, '$1');
    console.log(`Base de datos: ${database}`);
    console.log(`Negocio: ${business.name}, sucursal: ${location.name}\n`);

    const where = { locationId: location.id };
    const [orders, paid, items, payments, webOrders, printJobs, products, recipes, soldOut] = await Promise.all([
      prisma.posOrder.count({ where }),
      prisma.posOrder.aggregate({ where: { ...where, status: 'PAGADA' }, _count: true, _sum: { total: true } }),
      prisma.posOrderItem.count({ where: { order: where } }),
      prisma.posPayment.count({ where: { order: where } }),
      prisma.posWebOrder.count({ where }),
      prisma.posPrintJob.count({ where }),
      prisma.menuProduct.count({ where: { businessId: business.id } }),
      prisma.recipeLine.count({ where: { product: { businessId: business.id } } }),
      prisma.menuProduct.count({ where: { businessId: business.id, soldOutOn: { not: null } } }),
    ]);
    const range = await prisma.posOrder.aggregate({ where, _min: { openedAt: true }, _max: { openedAt: true } });
    const day = (value) => (value ? value.toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' }) : 'sin fecha');

    console.log('Se borra:');
    console.log(`  ${orders} cuentas (${paid._count} cobradas por $${paid._sum.total || 0}), del ${day(range._min.openedAt)} al ${day(range._max.openedAt)}`);
    console.log(`  ${items} productos comandados y ${payments} pagos de esas cuentas`);
    console.log(`  ${webOrders} pedidos web`);
    console.log(`  ${printJobs} tickets en la cola de impresión`);
    console.log(`  ${soldOut} productos marcados como agotados vuelven a estar disponibles`);
    console.log('\nSe queda igual:');
    console.log(`  ${products} productos del menú con sus opciones, y ${recipes} renglones de recetas`);
    console.log('  mesas, áreas, estaciones, impresoras, equipo con sus PIN, enlaces y llaves');

    // Los cortes y gastos viven en el resto de Quadre: no se borran aquí.
    const shifts = await prisma.posOrder.findMany({ where: { ...where, shiftId: { not: null } }, distinct: ['shiftId'], select: { shift: { select: { date: true, type: true, voidedAt: true } } } });
    const live = shifts.filter((row) => row.shift && !row.shift.voidedAt);
    const expenses = await prisma.expense.count({ where: { locationId: location.id, posStaffId: { not: null } } });
    if (live.length || expenses) {
      console.log('\nOjo, esto NO se borra y conviene revisarlo a mano en Quadre:');
      live.forEach((row) => console.log(`  corte de caja del ${row.shift.date.toISOString().slice(0, 10)} (${row.shift.type}) hecho con ventas de prueba: anúlalo desde Quadre`));
      if (expenses) console.log(`  ${expenses} gastos de caja capturados con PIN desde el punto de venta`);
    }

    if (!reallyDelete) {
      console.log('\nNo se borró nada. Para borrar de verdad, repite el comando agregando --borrar');
      return;
    }
    await prisma.$transaction([
      prisma.posWebOrder.deleteMany({ where }),
      prisma.posPrintJob.deleteMany({ where }),
      prisma.posOrder.deleteMany({ where }),
      prisma.menuProduct.updateMany({ where: { businessId: business.id }, data: { soldOutOn: null } }),
    ]);
    console.log(`\nListo: se borraron ${orders} cuentas, ${webOrders} pedidos web y ${printJobs} tickets. La siguiente cuenta será el folio 1.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`\nNo se pudo: ${error.message}`);
  process.exit(1);
});
