// Carga clientes al directorio del punto de venta desde un archivo CSV
// (por ejemplo, el que exporta FUDO). Un cliente se reconoce por su teléfono:
// si ya existe, se completa lo que le falte y no se duplica.
//
// El archivo trae datos personales: guárdalo en backend/privado/, que Git
// ignora, y bórralo cuando termines.
//
// Uso, dentro de backend/:
//   node scripts/pos-clientes-importar.js correo@ejemplo.com privado/clientes.csv            solo cuenta
//   node scripts/pos-clientes-importar.js correo@ejemplo.com privado/clientes.csv --cargar   carga de verdad
require('dotenv').config();
const fs = require('fs');

// CSV sencillo: comas, comillas dobles y saltos de línea dentro de comillas.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^﻿/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

const plain = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
function phoneDigits(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

async function main() {
  const args = process.argv.slice(2);
  const [email, file] = args.filter((arg) => !arg.startsWith('--'));
  if (!email || !file) throw new Error('Uso: node scripts/pos-clientes-importar.js correo@ejemplo.com privado/clientes.csv [--cargar]');
  const reallyLoad = args.includes('--cargar');
  if (!fs.existsSync(file)) throw new Error(`No encuentro el archivo ${file}.`);

  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const header = rows.shift().map(plain);
  const column = (...names) => header.findIndex((name) => names.includes(name));
  const at = {
    name: column('nombre', 'name'),
    phone: column('telefono', 'phone', 'celular'),
    email: column('email', 'correo'),
    street: column('calle', 'direccion', 'address'),
    number: column('numero'),
    floor: column('piso'),
    city: column('ciudad'),
    active: column('activo'),
  };
  if (at.name < 0) throw new Error('El archivo no tiene una columna "Nombre".');
  const get = (row, index) => (index >= 0 ? clean(row[index]) : '');

  const people = [];
  const seenPhones = new Set();
  const seenNames = new Set();
  const skipped = { sinNombre: 0, inactivos: 0, repetidos: 0, telefonoInvalido: 0 };
  rows.forEach((row) => {
    const name = get(row, at.name);
    if (!name) return void (skipped.sinNombre += 1);
    if (at.active >= 0 && ['no', 'false', '0'].includes(plain(get(row, at.active)))) return void (skipped.inactivos += 1);
    const rawPhone = get(row, at.phone);
    const phone = phoneDigits(rawPhone);
    if (rawPhone && !phone) skipped.telefonoInvalido += 1;
    const key = phone || `nombre:${plain(name)}`;
    if ((phone ? seenPhones : seenNames).has(key)) return void (skipped.repetidos += 1);
    (phone ? seenPhones : seenNames).add(key);
    const address = [[get(row, at.street), get(row, at.number)].filter(Boolean).join(' '), get(row, at.floor), get(row, at.city)].filter(Boolean).join(', ');
    people.push({ name: name.slice(0, 80), phone, email: get(row, at.email).slice(0, 120) || null, address: address.slice(0, 300) || null });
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

    const existing = await prisma.posCustomer.findMany({ where: { businessId: business.id } });
    const byPhone = new Map(existing.filter((item) => item.phone).map((item) => [item.phone, item]));
    const namesWithoutPhone = new Set(existing.filter((item) => !item.phone).map((item) => plain(item.name)));

    const toCreate = [];
    const toComplete = [];
    let already = 0;
    people.forEach((person) => {
      const current = person.phone ? byPhone.get(person.phone) : null;
      if (current) {
        // Solo se llena lo que falta: lo capturado en Quadre no se pisa.
        const fill = {};
        if (!current.email && person.email) fill.email = person.email;
        if (!current.address && person.address) fill.address = person.address;
        if (Object.keys(fill).length) toComplete.push({ id: current.id, fill });
        else already += 1;
      } else if (!person.phone && namesWithoutPhone.has(plain(person.name))) already += 1;
      else toCreate.push(person);
    });

    console.log(`En el archivo: ${rows.length} renglones`);
    console.log(`  ${toCreate.length} clientes nuevos (${toCreate.filter((person) => person.phone).length} con teléfono, ${toCreate.filter((person) => person.address).length} con dirección)`);
    console.log(`  ${toComplete.length} que ya existen y se completan con correo o dirección`);
    console.log(`  ${already} que ya estaban tal cual`);
    console.log(`  se saltan: ${skipped.repetidos} repetidos en el archivo, ${skipped.inactivos} inactivos, ${skipped.sinNombre} sin nombre`);
    if (skipped.telefonoInvalido) console.log(`  ${skipped.telefonoInvalido} traen un teléfono de menos de 10 dígitos: entran sin teléfono`);
    console.log(`Hoy hay ${existing.length} clientes en el directorio.`);

    if (!reallyLoad) {
      console.log('\nNo se cargó nada. Para cargar de verdad, repite el comando agregando --cargar');
      return;
    }
    await prisma.$transaction([
      prisma.posCustomer.createMany({ data: toCreate.map((person) => ({ ...person, businessId: business.id, source: 'FUDO' })) }),
      ...toComplete.map((item) => prisma.posCustomer.update({ where: { id: item.id }, data: item.fill })),
    ]);
    const total = await prisma.posCustomer.count({ where: { businessId: business.id } });
    console.log(`\nListo: ${toCreate.length} clientes nuevos y ${toComplete.length} completados. El directorio tiene ${total} clientes.`);
    console.log('Ya puedes borrar el archivo.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`\nNo se pudo: ${error.message}`);
  process.exit(1);
});
