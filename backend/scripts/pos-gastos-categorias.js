// Deja listo el catálogo de categorías de gasto de un negocio, para que al
// registrar un gasto siempre se elija una. Las que ya existen (mismo nombre,
// sin importar mayúsculas o acentos) no se tocan ni se duplican.
//
// Uso, dentro de backend/:
//   node scripts/pos-gastos-categorias.js correo@ejemplo.com            solo muestra qué haría
//   node scripts/pos-gastos-categorias.js correo@ejemplo.com --cargar   las crea
require('dotenv').config();

// Nombre y tipo: COSTO_VENTA es lo que se vuelve producto (insumos);
// OPERATIVO es lo que cuesta operar; FINANCIERO son movimientos de dinero.
const catalog = [
  ["Pollo, alitas y boneless", 'COSTO_VENTA'],
  ["Carnes y embutidos", 'COSTO_VENTA'],
  ["Quesos y cremería", 'COSTO_VENTA'],
  ["Pan y tortillas", 'COSTO_VENTA'],
  ["Frutas y verduras", 'COSTO_VENTA'],
  ["Papas y congelados", 'COSTO_VENTA'],
  ["Abarrotes y despensa", 'COSTO_VENTA'],
  ["Refrescos, agua y jarabes", 'COSTO_VENTA'],
  ["Cerveza y licores", 'COSTO_VENTA'],
  ["Garrafones y hielo", 'COSTO_VENTA'],
  ["Desechables", 'COSTO_VENTA'],
  ["Envío de compras", 'COSTO_VENTA'],
  ["Gas", 'OPERATIVO'],
  ["Limpieza e higiene", 'OPERATIVO'],
  ["Mantenimiento y reparaciones", 'OPERATIVO'],
  ["Fumigación", 'OPERATIVO'],
  ["Papelería e impresiones", 'OPERATIVO'],
  ["Sueldos", 'OPERATIVO'],
  ["Prestaciones y finiquitos", 'OPERATIVO'],
  ["Propinas pagadas con tarjeta", 'OPERATIVO'],
  ["Renta", 'OPERATIVO'],
  ["Luz", 'OPERATIVO'],
  ["Internet, TV y teléfono", 'OPERATIVO'],
  ["Honorarios y administración", 'OPERATIVO'],
  ["Transporte y mensajería", 'OPERATIVO'],
  ["Botiquín y farmacia", 'OPERATIVO'],
  ["Retiro de caja", 'FINANCIERO'],
  ["Otros gastos", 'OPERATIVO'],
];

const plain = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-gastos-categorias.js correo@ejemplo.com [--cargar]');
  const reallyLoad = args.includes('--cargar');
  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { business: true } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const membership = user.memberships[0];
    if (!membership) throw new Error('Ese usuario no pertenece a ningún negocio.');
    const business = membership.business;
    const database = (process.env.DATABASE_URL || '').replace(/^.*\/([^/?]+)(\?.*)?$/, '$1');
    console.log(`Base de datos: ${database}`);
    console.log(`Negocio: ${business.name}\n`);

    const existing = await prisma.expenseCategory.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' }, include: { _count: { select: { expenses: true } } } });
    const have = new Set(existing.map((category) => plain(category.name)));
    const missing = catalog.filter(([name]) => !have.has(plain(name)));

    console.log(`Categorías que ya tienes (${existing.length}), se quedan igual:`);
    existing.forEach((category) => console.log(`  ${category.name} (${category._count.expenses} gastos)`));
    console.log(`\nCategorías nuevas por crear (${missing.length}):`);
    missing.forEach(([name, kind]) => console.log(`  ${name} [${kind === 'COSTO_VENTA' ? 'insumo' : kind === 'FINANCIERO' ? 'movimiento de dinero' : 'operación'}]`));

    if (!reallyLoad) {
      console.log('\nNo se creó nada. Para crearlas, repite el comando agregando --cargar');
      return;
    }
    if (missing.length) await prisma.expenseCategory.createMany({ data: missing.map(([name, kind]) => ({ businessId: business.id, name, kind })) });
    console.log(`\nListo: ${missing.length} categorías creadas. El catálogo tiene ${existing.length + missing.length}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`\nNo se pudo: ${error.message}`);
  process.exit(1);
});
