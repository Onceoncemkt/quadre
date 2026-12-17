// Deja un negocio activo sin cobro: tus propios restaurantes o cuentas de regalo.
//
// Uso:
//   node scripts/quadre-cortesia.js correo@ejemplo.com "Negocio"                      (solo muestra)
//   node scripts/quadre-cortesia.js correo@ejemplo.com "Negocio" --guardar            (sin fecha de fin)
//   node scripts/quadre-cortesia.js correo@ejemplo.com "Negocio" --hasta=2027-06-30 --plan=PRO --guardar
// Planes: BASICO (Comanda), PRO (Salón), TOTAL (Dueño). Si no se indica, TOTAL.
require('dotenv').config({ quiet: true });

const key = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

async function main() {
  const args = process.argv.slice(2);
  const [email, wanted] = args.filter((arg) => !arg.startsWith('--'));
  if (!email || !wanted) throw new Error('Uso: node scripts/quadre-cortesia.js correo@ejemplo.com "Negocio" [--hasta=AAAA-MM-DD] [--plan=TOTAL] [--guardar]');
  const plan = ((args.find((arg) => arg.startsWith('--plan=')) || '').slice(7) || 'TOTAL').toUpperCase();
  if (!['BASICO', 'PRO', 'TOTAL'].includes(plan)) throw new Error('Plan inválido. Usa BASICO, PRO o TOTAL.');
  const until = (args.find((arg) => arg.startsWith('--hasta=')) || '').slice(8);
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new Error('La fecha va como AAAA-MM-DD.');
  const save = args.includes('--guardar');

  const { prisma } = require('../src/lib/prisma');
  try {
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { memberships: { include: { business: true } } } });
    if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);
    const matches = user.memberships.map((item) => item.business).filter((business) => key(business.name).includes(key(wanted)));
    if (matches.length !== 1) throw new Error(`Con "${wanted}" encontré ${matches.length} negocios de ese correo (${user.memberships.map((item) => item.business.name).join(', ')}).`);
    const business = matches[0];
    if (business.stripeSubId) throw new Error(`"${business.name}" ya tiene una suscripción de pago; no se cambia desde aquí.`);
    const end = until ? new Date(`${until}T23:59:59-06:00`) : null;
    console.log(`"${business.name}": hoy ${business.status}, plan ${business.plan}.`);
    console.log(`Quedaría: ACTIVE, plan ${plan}, ${end ? `de cortesía hasta el ${until}` : 'de cortesía sin fecha de fin'}.`);
    if (save) {
      await prisma.business.update({ where: { id: business.id }, data: { status: 'ACTIVE', plan, currentPeriodEnd: end } });
      console.log('Guardado.');
    } else {
      console.log('Agrega --guardar para aplicarlo.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
