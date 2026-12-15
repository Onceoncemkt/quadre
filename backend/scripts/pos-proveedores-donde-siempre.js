// Carga los proveedores de Donde Siempre con su categoría habitual de gasto.
// Fuente: el reporte de gastos de FUDO que envió María el 14 de diciembre de 2026;
// son los proveedores con gastos del 14 de octubre al 7 de diciembre de 2026.
// No entran los que no son proveedores: sueldos, sobres, retiros de caja y propinas.
//
// Solo carga en un negocio que se llame Donde Siempre. Los que ya existen (mismo
// nombre, sin importar mayúsculas) no se duplican: solo se les pone la categoría si no tenían.
//
// Uso, dentro de backend/:
//   node scripts/pos-proveedores-donde-siempre.js correo@ejemplo.com            solo muestra qué haría
//   node scripts/pos-proveedores-donde-siempre.js correo@ejemplo.com --cargar   los crea
require('dotenv').config();

// [proveedor, categoría del catálogo de gastos]
const suppliers = [
  ['Pollería AR', 'Pollo, alitas y boneless'],
  ['Cremería La Unión', 'Quesos y cremería'],
  ['Productos Lácteos Lacfel', 'Quesos y cremería'],
  ['Casa Antigua Pan', 'Pan y tortillas'],
  ['Tortillería', 'Pan y tortillas'],
  ['Teleras', 'Pan y tortillas'],
  ['Carnicería Rancho Viejo', 'Carnes y embutidos'],
  ['Carnicería Mi Lupita', 'Carnes y embutidos'],
  ['Arrachera', 'Carnes y embutidos'],
  ['Erik Peñuela', 'Carnes y embutidos'],
  ['CarneMart', 'Papas y congelados'],
  ['Marco Central', 'Frutas y verduras'],
  ['Mercado', 'Frutas y verduras'],
  ['SanHo Lechugas', 'Frutas y verduras'],
  ['Tienda', 'Abarrotes y despensa'],
  ['Qualcan', 'Abarrotes y despensa'],
  ['Sams', 'Abarrotes y despensa'],
  ['Aceite Nuevo', 'Abarrotes y despensa'],
  ['Penamon Congelados', 'Abarrotes y despensa'],
  ["Chica: Hershey's, Nutella, Ferrero", 'Abarrotes y despensa'],
  ['Coca-Cola', 'Refrescos, agua y jarabes'],
  ['Mineralita - Jarritos', 'Refrescos, agua y jarabes'],
  ['Peñafiel', 'Refrescos, agua y jarabes'],
  ['Boing Pascual', 'Refrescos, agua y jarabes'],
  ['Etrusca', 'Refrescos, agua y jarabes'],
  ['Cervecería Cuauhtémoc', 'Cerveza y licores'],
  ['Agua Luvi Purificadora', 'Garrafones y hielo'],
  ['Irving Desechable', 'Desechables'],
  ['Encargo de compras', 'Envío de compras'],
  ['Gas', 'Gas'],
  ['Desengrasante', 'Limpieza e higiene'],
  ['Jabón', 'Limpieza e higiene'],
  ['Aromatizantes para baños', 'Limpieza e higiene'],
  ['Ferretería', 'Mantenimiento y reparaciones'],
  ['Arreglos y reparaciones', 'Mantenimiento y reparaciones'],
  ['Espic Extintores', 'Mantenimiento y reparaciones'],
  ['Afila cuchillos', 'Mantenimiento y reparaciones'],
  ['Fumigación', 'Fumigación'],
  ['Papelería', 'Papelería e impresiones'],
  ['Impresiones Lases', 'Papelería e impresiones'],
  ['Plaza Tecno', 'Papelería e impresiones'],
  ['SKY', 'Internet, TV y teléfono'],
  ['Farmacia', 'Botiquín y farmacia'],
  ['Señor de los inciensos', 'Otros gastos'],
];

const key = (text) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-proveedores-donde-siempre.js correo@ejemplo.com');
  const load = args.includes('--cargar');

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { business: true } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const membership = user.memberships.find((item) => /donde\s*siempre/i.test(item.business.name));
    if (!membership) throw new Error(`Ese correo no pertenece a un negocio llamado Donde Siempre. No se cargó nada.`);
    const business = membership.business;

    const [categories, existing] = await Promise.all([
      prisma.expenseCategory.findMany({ where: { businessId: business.id } }),
      prisma.counterparty.findMany({ where: { businessId: business.id } }),
    ]);
    const categoryId = (name) => (categories.find((category) => key(category.name) === key(name)) || {}).id || null;

    let created = 0;
    let updated = 0;
    const missing = new Set();
    for (const [name, categoryName] of suppliers) {
      const category = categoryId(categoryName);
      if (!category) missing.add(categoryName);
      const same = existing.find((row) => key(row.name) === key(name));
      if (same) {
        const fix = !same.active || (!same.defaultCategoryId && category);
        console.log(`  ya existe   ${name}${fix ? ' (se le pone su categoría)' : ''}`);
        if (fix && load) {
          await prisma.counterparty.update({ where: { id: same.id }, data: { active: true, ...(same.defaultCategoryId ? {} : { defaultCategoryId: category }) } });
        }
        if (fix) updated += 1;
        continue;
      }
      console.log(`  nuevo       ${name}  ->  ${category ? categoryName : 'sin categoría (no existe en el catálogo)'}`);
      if (load) await prisma.counterparty.create({ data: { businessId: business.id, name, type: 'SUPPLIER', defaultCategoryId: category } });
      created += 1;
    }
    if (missing.size) console.log(`\nCategorías que no existen en "${business.name}": ${[...missing].join(', ')}. Corre antes pos-gastos-categorias.js.`);
    console.log(`\n${load ? 'Listo' : 'Revisión'} en "${business.name}": ${created} proveedores nuevos, ${updated} actualizados, ${suppliers.length - created - updated} sin cambio.${load ? '' : ' Agrega --cargar para guardarlos.'}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
