// Carga los sueldos del equipo desde un archivo privado, para no capturarlos uno por uno.
// No crea ni borra a nadie: solo le pone el sueldo a quien ya está en el equipo.
//
// El archivo va en backend/privado/sueldos.json (esa carpeta nunca sube al repositorio):
//   [{ "nombre": "Ana", "tipo": "HORA", "tarifa": 42, "nombreTarifa": "Barra", "segundo": { "nombre": "Mesas", "tarifa": 39 } },
//    { "nombre": "Luis", "tipo": "FIJO", "tarifa": 2975 }]
//
// Uso, dentro de backend/:
//   node scripts/pos-nomina-sueldos.js correo@ejemplo.com            solo muestra qué haría
//   node scripts/pos-nomina-sueldos.js correo@ejemplo.com --cargar   lo hace
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'privado', 'sueldos.json');
const plain = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const peso = (value) => `$${Number(value).toFixed(Number.isInteger(Number(value)) ? 2 : 4)}`;

// Coincide si el nombre es igual, o si uno empieza con el otro por palabras completas ("Heidy" con "Heidy López").
function sameName(a, b) {
  const one = plain(a);
  const two = plain(b);
  return one === two || one.startsWith(`${two} `) || two.startsWith(`${one} `);
}

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-nomina-sueldos.js correo@ejemplo.com [--cargar]');
  const reallyLoad = args.includes('--cargar');
  if (!fs.existsSync(file)) throw new Error(`No encontré ${file}. Guarda ahí el archivo sueldos.json.`);
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows) || !rows.length) throw new Error('El archivo sueldos.json está vacío.');
  rows.forEach((row) => {
    if (!row.nombre || !['HORA', 'FIJO'].includes(row.tipo) || !(Number(row.tarifa) > 0)) throw new Error(`Renglón incompleto: ${JSON.stringify(row)}`);
  });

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

    const team = await prisma.employee.findMany({ where: { businessId: business.id, status: 'ACTIVO', active: true }, orderBy: { name: 'asc' } });
    const plan = [];
    const missing = [];
    const doubtful = [];
    rows.forEach((row) => {
      const found = team.filter((person) => sameName(person.name, row.nombre));
      if (found.length === 1) plan.push({ row, person: found[0] });
      else if (found.length > 1) doubtful.push({ row, names: found.map((person) => person.name) });
      else missing.push(row);
    });

    console.log(`Se le pone sueldo a ${plan.length} de ${rows.length}:`);
    plan.forEach(({ row, person }) => {
      const now = person.payType === 'HOURLY' ? `${peso(person.hourlyRate || 0)} por hora` : person.payType === 'FIXED' ? `${peso(person.dailyRate || 0)} fijo` : `${peso(person.dailyRate || 0)} por día`;
      const next = row.tipo === 'FIJO' ? `${peso(row.tarifa)} fijo por semana` : `${peso(row.tarifa)} por hora${row.nombreTarifa ? ` (${row.nombreTarifa})` : ''}${row.segundo ? `, y ${peso(row.segundo.tarifa)} (${row.segundo.nombre})` : ''}`;
      console.log(`  ${person.name}: ${next}. Hoy tiene ${now}.`);
    });
    if (doubtful.length) {
      console.log('\nHay más de una persona con ese nombre; escribe el nombre completo en el archivo:');
      doubtful.forEach(({ row, names }) => console.log(`  ${row.nombre}: ${names.join(', ')}`));
    }
    if (missing.length) {
      console.log('\nNo están en el equipo con ese nombre (no se les pone nada):');
      missing.forEach((row) => console.log(`  ${row.nombre}`));
      const untouched = team.filter((person) => !plan.some((item) => item.person.id === person.id));
      if (untouched.length) console.log(`En el equipo hay, sin sueldo en el archivo: ${untouched.map((person) => person.name).join(', ')}`);
      console.log('Si es la misma persona con otro nombre, corrige el nombre en el archivo o dala de alta en Configuración.');
    }

    if (!reallyLoad) {
      console.log('\nNo se cambió nada. Para hacerlo, repite el comando agregando --cargar');
      return;
    }
    await prisma.$transaction(
      plan.map(({ row, person }) =>
        prisma.employee.update({
          where: { id: person.id },
          data:
            row.tipo === 'FIJO'
              ? { payType: 'FIXED', dailyRate: Number(row.tarifa), needsReview: false }
              : {
                  payType: 'HOURLY',
                  hourlyRate: Number(Number(row.tarifa).toFixed(4)),
                  rateLabel: row.nombreTarifa || null,
                  hourlyRate2: row.segundo ? Number(Number(row.segundo.tarifa).toFixed(4)) : null,
                  rateLabel2: row.segundo ? row.segundo.nombre : null,
                  needsReview: false,
                },
        }),
      ),
    );
    console.log(`\nListo: ${plan.length} sueldos guardados. Ya puedes borrar ${file}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
