// Le pone al producto "Refresco" la lista de refrescos para elegir al comandar.
// No borra nada: si el grupo ya existe, solo agrega las opciones que falten.
//
// Uso, dentro de backend/:
//   node scripts/pos-refresco-sabores.js correo@ejemplo.com            solo muestra qué haría
//   node scripts/pos-refresco-sabores.js correo@ejemplo.com --cargar   lo hace
require('dotenv').config();

const groupName = 'Refresco';
// Nombre y cuánto se suma al precio del refresco.
const flavors = [
  ['Coca-Cola', 0],
  ['Boing guayaba', 0],
  ['Boing mango', 0],
  ['Fanta', 0],
  ['Delaware', 0],
  ['Sidral', 0],
  ['Sprite', 0],
  ['Topo Chico', 7],
];

const plain = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-refresco-sabores.js correo@ejemplo.com [--cargar]');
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

    const products = await prisma.menuProduct.findMany({ where: { businessId: business.id }, include: { modifierGroups: { include: { group: true } } } });
    const product = products.find((item) => ['refresco', 'refrescos'].includes(plain(item.name)));
    if (!product) throw new Error('No encontré un producto llamado "Refresco" en el menú. Créalo en Menú y vuelve a correr esto.');
    console.log(`Producto: ${product.name}, $${Number(product.price).toFixed(2)}`);

    const group = await prisma.modifierGroup.findUnique({ where: { businessId_name: { businessId: business.id, name: groupName } }, include: { options: true } });
    const have = new Set((group ? group.options : []).map((option) => plain(option.name)));
    const missing = flavors.filter(([name]) => !have.has(plain(name)));
    const linked = Boolean(group && product.modifierGroups.some((link) => link.groupId === group.id));

    console.log(group ? `El grupo "${groupName}" ya existe con ${group.options.length} opciones.` : `Se crea el grupo "${groupName}" (se elige uno, obligatorio).`);
    console.log(`Opciones por agregar (${missing.length}):`);
    missing.forEach(([name, delta]) => console.log(`  ${name}${delta ? ` (+$${delta})` : ''}`));
    console.log(linked ? 'El producto ya pide elegir refresco.' : 'Se liga al producto: al comandar un Refresco habrá que elegir cuál.');

    if (!reallyLoad) {
      console.log('\nNo se cambió nada. Para hacerlo, repite el comando agregando --cargar');
      return;
    }
    await prisma.$transaction(async (tx) => {
      const target = group || (await tx.modifierGroup.create({ data: { businessId: business.id, name: groupName, minSelect: 1, maxSelect: 1 } }));
      const start = group ? group.options.length : 0;
      for (const [index, [name, priceDelta]] of missing.entries()) {
        await tx.modifierOption.create({ data: { groupId: target.id, name, priceDelta, sortOrder: start + index } });
      }
      if (!linked) await tx.menuProductModifierGroup.create({ data: { productId: product.id, groupId: target.id, sortOrder: product.modifierGroups.length } });
    });
    console.log(`\nListo: ${missing.length} opciones agregadas${linked ? '' : ' y el grupo ligado al producto'}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`\nNo se pudo: ${error.message}`);
  process.exit(1);
});
