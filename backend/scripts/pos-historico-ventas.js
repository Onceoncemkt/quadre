// Carga el histórico de ventas por día de un negocio, traído de su sistema anterior.
// Son solo totales por día (venta, cuentas, hora, forma de pago, origen y mesero):
// sirven para comparar contra años pasados en Ventas > Reportes > Histórico.
//
// El archivo no va en el repositorio. Se lee de backend/privado/, que git ignora:
//   backend/privado/historico-ventas-donde-siempre.json
//
// Uso, dentro de backend/:
//   node scripts/pos-historico-ventas.js correo@ejemplo.com            solo muestra el resumen por año
//   node scripts/pos-historico-ventas.js correo@ejemplo.com --cargar   lo guarda (reemplaza los días que ya estaban)
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const key = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-historico-ventas.js correo@ejemplo.com');
  const load = args.includes('--cargar');
  const file = path.join(__dirname, '..', 'privado', 'historico-ventas-donde-siempre.json');
  if (!fs.existsSync(file)) throw new Error(`No encuentro ${file}. Pon ahí el archivo del histórico.`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.days) || !data.days.length) throw new Error('El archivo no trae días.');

  const years = {};
  data.days.forEach((day) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !(Number(day.total) >= 0)) throw new Error(`Día inválido en el archivo: ${JSON.stringify(day).slice(0, 80)}`);
    const year = (years[day.date.slice(0, 4)] = years[day.date.slice(0, 4)] || { days: 0, total: 0, orders: 0 });
    year.days += 1;
    year.total += Number(day.total);
    year.orders += Number(day.orders || 0);
  });
  console.log(`Histórico de ${data.business}, del ${data.from} al ${data.to}:`);
  Object.entries(years).sort().forEach(([year, row]) => console.log(`  ${year}: ${row.days} días, venta $${Math.round(row.total).toLocaleString('es-MX')}, ${row.orders.toLocaleString('es-MX')} cuentas`));

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { business: { include: { locations: true } } } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    // El histórico es de un negocio en particular: solo entra en el que se llama igual.
    const membership = user.memberships.find((item) => key(item.business.name).includes(key(data.business)));
    if (!membership) throw new Error(`Ese correo no pertenece a un negocio llamado ${data.business}. No se cargó nada.`);
    const business = membership.business;
    const location = business.locations.find((item) => item.id === membership.locationId) || business.locations[0];
    if (!location) throw new Error(`"${business.name}" no tiene sucursales.`);

    const already = await prisma.posSalesHistory.count({ where: { locationId: location.id } });
    if (!load) {
      console.log(`\nRevisión en "${business.name}", sucursal ${location.name}: ${data.days.length} días por cargar; hoy tiene ${already} guardados. Agrega --cargar para guardarlos.`);
      return;
    }
    const dates = data.days.map((day) => new Date(`${day.date}T00:00:00.000Z`));
    await prisma.$transaction(
      [
        prisma.posSalesHistory.deleteMany({ where: { locationId: location.id, date: { in: dates } } }),
        prisma.posSalesHistory.createMany({
          data: data.days.map((day, index) => ({
            locationId: location.id,
            date: dates[index],
            total: Number(day.total).toFixed(2),
            orders: Number(day.orders || 0),
            byHour: day.hours || {},
            byMethod: day.methods || {},
            byOrigin: day.origins || {},
            byChannel: day.channels || {},
            byWaiter: day.waiters || {},
            source: data.source || 'FUDO',
          })),
        }),
      ],
    );
    console.log(`\nListo en "${business.name}", sucursal ${location.name}: ${data.days.length} días guardados.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
