// Carga los insumos y las recetas del recetario de Donde Siempre en el menú de
// Quadre. Se puede repetir: vuelve a escribir las recetas de los productos que
// vienen en el recetario y no toca las demás.
//
// Uso:
//   node scripts/pos-recetas-donde-siempre.js --revisar            (solo muestra lo que haría)
//   node scripts/pos-recetas-donde-siempre.js correo@ejemplo.com   (lo carga)
//
// Un insumo que ya existe conserva su costo actual; solo se crean los que faltan.

const data = require('./data/recetario-donde-siempre.json');

const money = (value) => `$${Number(value).toFixed(2)}`;

function review() {
  const cost = new Map(data.insumos.map((item) => [item.name, item.cost]));
  console.log(`${data.fuente}`);
  console.log(`${data.insumos.length} insumos y ${data.recetas.length} recetas.\n`);
  for (const recipe of data.recetas) {
    const total = recipe.ingredientes.reduce((sum, line) => sum + line.cantidad * cost.get(line.insumo), 0);
    const gap = Math.abs(total - recipe.costoRecetario);
    console.log(
      `${recipe.producto}${recipe.variante ? ` (${recipe.variante})` : ''}: ${money(total)}` +
        (gap > 0.15 ? `  <- el recetario decía ${money(recipe.costoRecetario)}` : ''),
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--revisar')) {
    review();
    return;
  }
  const email = args.find((arg) => !arg.startsWith('--'));
  if (!email) throw new Error('Falta el correo. Uso: node scripts/pos-recetas-donde-siempre.js correo@ejemplo.com');

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email }, include: { memberships: { include: { business: true } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const membership = user.memberships[0];
    if (!membership) throw new Error('Ese usuario no pertenece a ningún negocio.');
    const business = membership.business;

    const products = await prisma.menuProduct.findMany({
      where: { businessId: business.id },
      include: { modifierGroups: { include: { group: { include: { options: true } } } } },
    });
    const missing = [];
    const plan = data.recetas.map((recipe) => {
      const product = products.find((candidate) => candidate.name === recipe.producto);
      if (!product) {
        missing.push(`${recipe.producto} (no está en el menú)`);
        return null;
      }
      let optionId = null;
      if (recipe.variante) {
        const option = product.modifierGroups.flatMap(({ group }) => group.options).find((candidate) => candidate.name === recipe.variante);
        if (!option) {
          missing.push(`${recipe.producto}, variante ${recipe.variante} (el producto no tiene esa opción)`);
          return null;
        }
        optionId = option.id;
      }
      return { recipe, productId: product.id, optionId };
    }).filter(Boolean);

    // Todo o nada.
    const result = await prisma.$transaction(
      async (tx) => {
        const itemIds = new Map();
        let created = 0;
        for (const item of data.insumos) {
          const existing = await tx.item.findFirst({ where: { businessId: business.id, name: item.name } });
          if (existing) itemIds.set(item.name, existing.id);
          else {
            const row = await tx.item.create({
              data: { businessId: business.id, name: item.name, unit: item.unit, lastPrice: item.cost, category: item.subreceta ? 'Subrecetas' : 'Recetario' },
            });
            itemIds.set(item.name, row.id);
            created += 1;
          }
        }
        for (const { recipe, productId, optionId } of plan) {
          await tx.recipeLine.deleteMany({ where: { productId, optionId } });
          await tx.recipeLine.createMany({
            data: recipe.ingredientes.map((line) => ({ productId, optionId, itemId: itemIds.get(line.insumo), quantity: line.cantidad })),
          });
        }
        return { created };
      },
      { maxWait: 20000, timeout: 120000 },
    );

    console.log(`Listo en "${business.name}": ${plan.length} recetas cargadas y ${result.created} insumos nuevos (de ${data.insumos.length}).`);
    if (missing.length) console.log(`No se cargaron:\n  ${missing.join('\n  ')}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
