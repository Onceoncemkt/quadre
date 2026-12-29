// Prueba de punta a punta del punto de venta (fase 1).
// Crea un negocio temporal, recorre el flujo completo por HTTP contra la
// app real y al final borra todo lo que creó.
//
// Uso, dentro de backend/:  node scripts/pos-smoke.js
require('dotenv').config();

const { app } = require('../src/app');
const { prisma } = require('../src/lib/prisma');
const { signAuthToken } = require('../src/lib/auth');

const stamp = Date.now();
let passed = 0;
let failed = 0;

function check(label, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  OK     ${label}`);
  } else {
    failed += 1;
    console.log(`  FALLA  ${label}${detail ? `  ->  ${detail}` : ''}`);
  }
}

async function main() {
  const user = await prisma.user.create({
    data: { email: `prueba-pos-${stamp}@quadre.test`, passwordHash: 'x', name: 'Prueba POS' },
  });
  const business = await prisma.business.create({
    data: { name: `PRUEBA POS ${stamp}`, slug: `prueba-pos-${stamp}` },
  });
  const location = await prisma.location.create({ data: { businessId: business.id, name: 'Sucursal de prueba' } });
  await prisma.membership.create({ data: { userId: user.id, businessId: business.id, role: 'OWNER' } });
  const token = signAuthToken({ userId: user.id });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // Pase del empleado identificado con PIN; vacío = sin PIN.
  let staffToken = '';
  // bearer: para probar el enlace de meseros, donde el pase del PIN es la única credencial.
  async function call(method, path, body, bearer) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(bearer === null ? {} : { Authorization: `Bearer ${bearer || token}` }),
        ...(staffToken && !bearer ? { 'X-Pos-Staff': staffToken } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try {
      json = await res.json();
    } catch (_error) {
      json = null;
    }
    return { status: res.status, json: json || {} };
  }
  const why = (r) => `HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`;

  try {
    console.log('\nConfiguración');
    const catAlitas = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'Alitas' });
    check('crear categoría Alitas', catAlitas.status === 201, why(catAlitas));
    const catBebidas = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'Bebidas' });
    check('crear categoría Bebidas', catBebidas.status === 201, why(catBebidas));

    const group = await call('POST', `/businesses/${business.id}/menu/modifier-groups`, {
      name: 'Aderezo',
      minSelect: 0,
      maxSelect: 2,
      options: [{ name: 'Ranch' }, { name: 'Extra aderezo', priceDelta: 15 }],
    });
    check('crear grupo de modificadores', group.status === 201, why(group));
    const extra = (group.json.group?.options || []).find((o) => o.name === 'Extra aderezo');

    const alitas = await call('POST', `/businesses/${business.id}/menu/products`, {
      categoryId: catAlitas.json.category?.id,
      name: 'Alitas BBQ',
      price: 189,
      modifierGroupIds: [group.json.group?.id],
    });
    check('crear producto Alitas BBQ', alitas.status === 201, why(alitas));
    const cerveza = await call('POST', `/businesses/${business.id}/menu/products`, {
      categoryId: catBebidas.json.category?.id,
      name: 'Cerveza clara',
      price: 55,
    });
    check('crear producto Cerveza clara', cerveza.status === 201, why(cerveza));

    const groupUrl = `/businesses/${business.id}/menu/modifier-groups/${group.json.group?.id}`;
    const ranch = (group.json.group?.options || []).find((o) => o.name === 'Ranch');
    const grown = await call('PUT', groupUrl, {
      name: 'Aderezos', minSelect: 0, maxSelect: 2,
      options: [{ id: ranch?.id, name: 'Ranch' }, { id: extra?.id, name: 'Extra aderezo', priceDelta: 15 }, { name: 'Blue cheese', priceDelta: 10 }],
    });
    const shrunk = await call('PUT', groupUrl, {
      name: 'Aderezos', minSelect: 0, maxSelect: 2,
      options: [{ id: extra?.id, name: 'Extra aderezo', priceDelta: 15 }, { name: 'Chipotle' }],
    });
    const badGroup = await call('PUT', groupUrl, { name: 'Aderezos', minSelect: 3, maxSelect: 3, options: [{ name: 'Uno' }, { name: 'Dos' }] });
    check(
      'editar un grupo de opciones: agregar, quitar y conservar las que siguen',
      grown.status === 200 && grown.json.group?.options?.length === 3 && shrunk.status === 200 && shrunk.json.group?.name === 'Aderezos' &&
        shrunk.json.group?.options?.map((o) => o.name).join() === 'Extra aderezo,Chipotle' && shrunk.json.group?.options?.[0]?.id === extra?.id && badGroup.status === 400,
      why(shrunk),
    );
    const productUrl = `/businesses/${business.id}/menu/products/${cerveza.json.product?.id}`;
    const tempGroup = await call('POST', `/businesses/${business.id}/menu/modifier-groups`, { name: 'Temperatura', options: [{ name: 'Fría' }, { name: 'Al tiempo' }] });
    const linked = await call('PATCH', productUrl, { modifierGroupIds: [tempGroup.json.group?.id] });
    const withGroup = await call('GET', `/locations/${location.id}/pos/config`);
    const removedGroup = await call('DELETE', `/businesses/${business.id}/menu/modifier-groups/${tempGroup.json.group?.id}`);
    const withoutGroup = await call('GET', `/locations/${location.id}/pos/config`);
    const findBeer = (config) => config.json.categories?.flatMap((c) => c.products).find((p) => p.name === 'Cerveza clara');
    check(
      'asignar opciones a un producto y eliminar el grupo',
      linked.status === 200 && findBeer(withGroup)?.modifierGroups?.length === 1 && removedGroup.status === 200 && findBeer(withoutGroup)?.modifierGroups?.length === 0 &&
        !withoutGroup.json.modifierGroups?.some((g) => g.name === 'Temperatura'),
      why(linked),
    );

    const catTemp = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'Temporal' });
    const prodTemp = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catTemp.json.category?.id, name: 'De paso', price: 10 });
    const menuUrl = `/businesses/${business.id}/menu`;
    const reordered = await call('PUT', `${menuUrl}/order`, { categoryIds: [catTemp.json.category?.id, catBebidas.json.category?.id, catAlitas.json.category?.id] });
    const orderedMenu = await call('GET', `/locations/${location.id}/pos/config?all=true`);
    const renamedCat = await call('PATCH', `${menuUrl}/categories/${catTemp.json.category?.id}`, { name: 'Temporal 2' });
    const movedProd = await call('PATCH', `${menuUrl}/products/${prodTemp.json.product?.id}`, { categoryId: catBebidas.json.category?.id });
    const sortedProd = await call('PUT', `${menuUrl}/order`, { categoryId: catBebidas.json.category?.id, productIds: [prodTemp.json.product?.id, cerveza.json.product?.id] });
    const bebidasNow = (await call('GET', `/locations/${location.id}/pos/config?all=true`)).json.categories?.find((c) => c.name === 'Bebidas');
    const busyCat = await call('DELETE', `${menuUrl}/categories/${catBebidas.json.category?.id}`);
    const goneProd = await call('DELETE', `${menuUrl}/products/${prodTemp.json.product?.id}`);
    const goneCat = await call('DELETE', `${menuUrl}/categories/${catTemp.json.category?.id}`);
    await call('PUT', `${menuUrl}/order`, { categoryIds: [catAlitas.json.category?.id, catBebidas.json.category?.id] });
    check(
      'administrar el menú: reordenar, renombrar, mover y eliminar',
      reordered.status === 200 && orderedMenu.json.categories?.[0]?.name === 'Temporal' && renamedCat.status === 200 && movedProd.status === 200 &&
        sortedProd.status === 200 && bebidasNow?.products?.[0]?.name === 'De paso' && busyCat.status === 409 && goneProd.status === 200 && goneCat.status === 200,
      why(sortedProd),
    );

    const area = await call('POST', `/locations/${location.id}/pos/areas`, { name: 'Salón' });
    check('crear área', area.status === 201, why(area));
    const table = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Mesa 1', seats: 4 });
    check('crear mesa', table.status === 201, why(table));
    const tableId0 = table.json.table?.id;
    const upright = await call('PATCH', `/pos/tables/${tableId0}`, { shape: 'RECTANGULAR_VERTICAL' });
    check('poner una mesa rectangular en vertical', upright.status === 200 && upright.json.table?.shape === 'RECTANGULAR_VERTICAL', why(upright));
    const shaped = await call('PATCH', `/pos/tables/${tableId0}`, { shape: 'REDONDA' });
    check('cambiar la forma de la mesa', shaped.status === 200 && shaped.json.table?.shape === 'REDONDA', why(shaped));
    const layout = await call('PUT', `/pos/areas/${area.json.area?.id}/layout`, {
      tables: [{ id: tableId0, posX: 320, posY: 240 }],
    });
    check('guardar la posición en el mapa', layout.status === 200 && layout.json.saved === 1, why(layout));
    const placed = await call('GET', `/locations/${location.id}/pos/floor`);
    const placedTable = placed.json.areas?.[0]?.tables?.[0];
    check('el mapa devuelve la posición guardada', placedTable?.posX === 320 && placedTable?.posY === 240, why(placed));
    // La estación solo prepara Alitas: la cerveza debe salir como "sin estación".
    const station = await call('POST', `/locations/${location.id}/pos/stations`, {
      name: 'Cocina',
      categoryIds: [catAlitas.json.category?.id],
    });
    check('crear estación de cocina', station.status === 201, why(station));

    const extraTable = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Barra 1', seats: 2 });
    const sameName = await call('PATCH', `/pos/tables/${extraTable.json.table?.id}`, { name: table.json.table?.name });
    const renamedTable = await call('PATCH', `/pos/tables/${extraTable.json.table?.id}`, { name: 'Terraza A', seats: 6 });
    await call('PATCH', `/pos/tables/${extraTable.json.table?.id}`, { active: false });
    const reuseName = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Barra 9', seats: 2 });
    const takeOldName = await call('PATCH', `/pos/tables/${reuseName.json.table?.id}`, { name: 'Terraza A' });
    await call('PATCH', `/pos/tables/${reuseName.json.table?.id}`, { active: false });
    check(
      'renombrar una mesa y cambiarle los lugares; no se repite un nombre en uso, pero sí el de una mesa quitada',
      sameName.status === 409 && renamedTable.json.table?.name === 'Terraza A' && renamedTable.json.table?.seats === 6 && takeOldName.status === 200 && takeOldName.json.table?.name === 'Terraza A',
      why(renamedTable),
    );

    console.log('\nEquipo local e impresoras');
    const agent = async (path, body, key) => {
      const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Agent-Key': key }, body: JSON.stringify(body || {}) });
      return { status: res.status, json: await res.json().catch(() => ({})) };
    };
    const ticketText = (job) => Buffer.from(job?.data || '', 'base64').toString('latin1');
    const agentKey = (await call('POST', `/locations/${location.id}/pos/agent-key`)).json.key;
    const badPoll = await agent('/pos/agent/poll', {}, 'qd_inventada');
    const firstPoll = await agent('/pos/agent/poll', { printers: ['POS-80', 'POS-58'] }, agentKey);
    const printing = await call('GET', `/locations/${location.id}/pos/printing`);
    check(
      'el equipo local se conecta con su llave y reporta sus impresoras',
      badPoll.status === 401 && firstPoll.status === 200 && firstPoll.json.jobs?.length === 0 && printing.json.agent?.online === true && printing.json.agent?.printers?.length === 2,
      why(firstPoll),
    );
    const kitchenPrinter = await call('POST', `/locations/${location.id}/pos/printers`, { name: 'Cocina', systemName: 'POS-58', paper: 58 });
    const barPrinter = await call('POST', `/locations/${location.id}/pos/printers`, { name: 'Barra', systemName: 'POS-80', paper: 80 });
    const assign = await call('PATCH', `/pos/stations/${station.json.station?.id}`, { printerId: kitchenPrinter.json.printer?.id });
    const billTo = await call('PUT', `/locations/${location.id}/pos/bill-printer`, { printerId: barPrinter.json.printer?.id });
    check('dar de alta impresoras y asignarlas a cocina y a la cuenta', kitchenPrinter.status === 201 && barPrinter.status === 201 && assign.status === 200 && billTo.status === 200, why(assign));
    await call('POST', `/pos/printers/${kitchenPrinter.json.printer?.id}/test`);
    const testPoll = await agent('/pos/agent/poll', {}, agentKey);
    const testJob = testPoll.json.jobs?.[0];
    const testDone = await agent(`/pos/agent/jobs/${testJob?.id}`, { ok: true }, agentKey);
    const afterTest = await agent('/pos/agent/poll', {}, agentKey);
    check(
      'la prueba de impresión llega al equipo una sola vez',
      testPoll.json.jobs?.length === 1 && testJob.printer === 'POS-58' && ticketText(testJob).startsWith('\x1b@') && testDone.status === 200 && afterTest.json.jobs?.length === 0,
      why(testPoll),
    );

    const printBefore = await call('GET', `/locations/${location.id}/pos/config`);
    const printSaved = await call('PUT', `/locations/${location.id}/pos/print`, {
      paper: 58, textSize: 'GRANDE', title: 'Mi fonda', header: 'Calle 1\nTel 555', footer: 'Gracias', tips: [15, 10, 15],
    });
    const printAfter = await call('GET', `/locations/${location.id}/pos/config`);
    const printBad = await call('PUT', `/locations/${location.id}/pos/print`, { paper: 70, textSize: 'NORMAL', title: '', header: '', footer: '', tips: [] });
    check(
      'guardar cómo se imprime la cuenta',
      printBefore.json.print?.paper === 80 && printSaved.status === 200 && printAfter.json.print?.paper === 58 &&
        printAfter.json.print?.title === 'Mi fonda' && JSON.stringify(printAfter.json.print?.tips) === '[10,15]' && printBad.status === 400,
      why(printSaved),
    );
    const config = await call('GET', `/locations/${location.id}/pos/config`);
    check(
      'leer configuración completa',
      config.status === 200 && config.json.areas?.length === 1 && config.json.categories?.length === 2,
      why(config),
    );

    const repriced = await call('PATCH', `/businesses/${business.id}/menu/products/${cerveza.json.product?.id}`, { price: 58 });
    check('cambiar el precio de un producto', repriced.status === 200 && String(repriced.json.product?.price) === '58', why(repriced));
    await call('PATCH', `/businesses/${business.id}/menu/products/${cerveza.json.product?.id}`, { price: 55 });
    const retimed = await call('PATCH', `/pos/stations/${station.json.station?.id}`, { warnAfterMin: 8, lateAfterMin: 12 });
    check('cambiar los tiempos de la estación', retimed.status === 200 && retimed.json.station?.lateAfterMin === 12, why(retimed));
    const badTimes = await call('PATCH', `/pos/stations/${station.json.station?.id}`, { warnAfterMin: 20 });
    check('rechazar aviso posterior al atraso', badTimes.status === 400, why(badTimes));
    const hidden = await call('PATCH', `/businesses/${business.id}/menu/categories/${catBebidas.json.category?.id}`, { active: false });
    const visible = await call('GET', `/locations/${location.id}/pos/config`);
    const everything = await call('GET', `/locations/${location.id}/pos/config?all=true`);
    check(
      'una categoría desactivada sale del comandero pero sigue en configuración',
      hidden.status === 200 && visible.json.categories?.length === 1 && everything.json.categories?.length === 2,
      why(visible),
    );
    await call('PATCH', `/businesses/${business.id}/menu/categories/${catBebidas.json.category?.id}`, { active: true });

    console.log('\nMeseros');
    const noPin = await call('GET', `/locations/${location.id}/pos/staff`);
    check('sin PIN configurado no se pide PIN', noPin.status === 200 && noPin.json.requirePin === false, why(noPin));
    const waiter = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Mesero de prueba', pin: '1234', canCharge: true });
    const boss = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Gerente de prueba', pin: '9999', posManager: true, canCharge: true });
    check('dar de alta mesero y gerente con PIN', waiter.status === 201 && boss.status === 201 && waiter.json.staff?.hasPin === true, why(waiter));
    const cook = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Cocinero sin PIN', position: 'Cocina' });
    const cookList = await call('GET', `/locations/${location.id}/pos/employees`);
    const bossNoPin = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Gerente sin PIN', position: 'Gerente' });
    const cookToBar = await call('PATCH', `/businesses/${business.id}/pos/staff/${cook.json.staff?.id}`, { position: 'Barra' });
    const cookToAdmin = await call('PATCH', `/businesses/${business.id}/pos/staff/${cook.json.staff?.id}`, { position: 'Administración' });
    await call('DELETE', `/businesses/${business.id}/pos/staff/${cook.json.staff?.id}`);
    check(
      'dar de alta a alguien sin PIN y con su área; gerencia y administración autorizan, y sin PIN no se crean',
      cook.status === 201 && cook.json.staff?.hasPin === false && cook.json.staff?.position === 'Cocina' && (cookList.json.employees || []).some((person) => person.name === 'Cocinero sin PIN') &&
        bossNoPin.status === 400 && cookToBar.json.staff?.position === 'Barra' && cookToBar.json.staff?.posManager === false && cookToAdmin.json.staff?.posManager === true,
      why(cook),
    );
    const samePin = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Otro', pin: '1234' });
    check('no dejar repetir un PIN', samePin.status === 409, why(samePin));
    const temp = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'De paso', pin: '5555' });
    const gone = await call('DELETE', `/businesses/${business.id}/pos/staff/${temp.json.staff?.id}`);
    const afterGone = await call('GET', `/businesses/${business.id}/pos/staff`);
    const gonePin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '5555' });
    check(
      'eliminar a alguien del equipo lo quita de la lista y su PIN deja de servir',
      gone.status === 200 && !afterGone.json.staff?.some((member) => member.name === 'De paso') && gonePin.status === 401,
      why(gone),
    );
    const wrongPin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '0000' });
    check('rechazar un PIN incorrecto', wrongPin.status === 401, why(wrongPin));
    const waiterLogin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '1234' });
    const bossLogin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '9999' });
    check(
      'entrar con PIN',
      waiterLogin.status === 200 && waiterLogin.json.staff?.name === 'Mesero de prueba' && bossLogin.json.staff?.manager === true,
      why(waiterLogin),
    );
    const waiterToken = waiterLogin.json.token;
    const bossToken = bossLogin.json.token;
    staffToken = waiterToken;

    console.log('\nTurno');
    const tokenBeforeTurn = staffToken;
    const noTurn = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: table.json.table?.id });
    staffToken = waiterToken;
    const waiterOpens = await call('POST', `/locations/${location.id}/pos/turn/open`, { openingCash: 500 });
    staffToken = bossToken;
    const bossOpens = await call('POST', `/locations/${location.id}/pos/turn/open`, { openingCash: 500 });
    const twice = await call('POST', `/locations/${location.id}/pos/turn/open`, { openingCash: 100 });
    check(
      'sin turno no se abren cuentas; lo abre un gerente con el fondo de caja, no un mesero',
      noTurn.status === 409 && waiterOpens.status === 403 && bossOpens.status === 201 && bossOpens.json.turn?.openingCash === '500.00' && Boolean(bossOpens.json.turn?.openedByName) && twice.status === 409,
      why(bossOpens),
    );
    const turnClosed = await call('POST', `/locations/${location.id}/pos/turn/close`, { countedCash: 480, notes: 'Prueba' });
    const closeJobs = await agent('/pos/agent/poll', {}, agentKey);
    await Promise.all((closeJobs.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey)));
    const afterClose = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: table.json.table?.id });
    check(
      'cerrar el turno compara lo contado con lo esperado, imprime el resumen y vuelve a bloquear',
      turnClosed.status === 200 && turnClosed.json.turn?.expectedCash === '500.00' && turnClosed.json.turn?.difference === '-20.00' &&
        (closeJobs.json.jobs || []).some((job) => job.title === 'Cierre de turno') && afterClose.status === 409,
      why(turnClosed),
    );
    staffToken = '';
    const adminOpens = await call('POST', `/locations/${location.id}/pos/turn/open`, { openingCash: 500 });
    staffToken = waiterToken;
    const turnForWaiter = await call('GET', `/locations/${location.id}/pos/turn`);
    staffToken = tokenBeforeTurn;
    check(
      'la administración también abre turno; el mesero ve que está abierto pero no los montos',
      adminOpens.status === 201 && Boolean(turnForWaiter.json.turn?.openedByName) && turnForWaiter.json.summary === null && turnForWaiter.json.turn?.openingCash === undefined,
      why(adminOpens),
    );

    console.log('\nOrden');
    const tableId = table.json.table?.id;
    const order = await call('POST', `/locations/${location.id}/pos/orders`, { tableId, guests: 2 });
    check('abrir orden en la mesa (folio 1)', order.status === 201 && order.json.order?.folio === 1, why(order));
    check('la cuenta queda a nombre del mesero del PIN', order.json.order?.openedBy?.name === 'Mesero de prueba', why(order));
    const orderId = order.json.order?.id;

    const dup = await call('POST', `/locations/${location.id}/pos/orders`, { tableId });
    check('rechazar segunda orden en la misma mesa', dup.status === 409, why(dup));

    const added = await call('POST', `/pos/orders/${orderId}/items`, {
      items: [
        { productId: alitas.json.product?.id, quantity: 2, modifierOptionIds: [extra?.id], notes: 'Sin apio' },
        { productId: cerveza.json.product?.id, quantity: 1 },
      ],
    });
    // 2 x (189 + 15) + 55 = 463
    check('agregar productos y calcular total 463.00', added.status === 201 && added.json.order?.total === '463.00', why(added));

    const weekday = new Date(Date.now() - 6 * 60 * 60 * 1000).getUTCDay();
    const promo = await call('POST', `/businesses/${business.id}/menu/products`, {
      categoryId: catAlitas.json.category?.id, name: 'Promo de mañana', price: 99, days: [(weekday + 1) % 7],
    });
    const promoUrl = `/businesses/${business.id}/menu/products/${promo.json.product?.id}`;
    const names = (config) => (config.json.categories || []).flatMap((c) => c.products).map((p) => p.name);
    const menuOff = await call('GET', `/locations/${location.id}/pos/config`);
    const menuAdmin = await call('GET', `/locations/${location.id}/pos/config?all=true`);
    const addOff = await call('POST', `/pos/orders/${orderId}/items`, { items: [{ productId: promo.json.product?.id, quantity: 1 }] });
    await call('PATCH', promoUrl, { days: [weekday] });
    const menuOn = await call('GET', `/locations/${location.id}/pos/config`);
    await call('PATCH', promoUrl, { active: false });
    check(
      'una promo por día solo aparece y se puede comandar el día que toca',
      promo.status === 201 && !names(menuOff).includes('Promo de mañana') && names(menuAdmin).includes('Promo de mañana') &&
        addOff.status === 409 && names(menuOn).includes('Promo de mañana'),
      why(addOff),
    );

    const beer = added.json.order?.items?.find((item) => item.name === 'Cerveza clara');
    const noted = await call('PATCH', `/pos/order-items/${beer?.id}`, { notes: 'Bien fría' });
    check('agregar comentario a un producto sin opciones', noted.status === 200 && noted.json.item?.notes === 'Bien fría', why(noted));

    const unsentFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    check('el mapa avisa cuántos productos faltan por enviar', unsentFloor.json.areas?.[0]?.tables?.[0]?.order?.unsent === 2, why(unsentFloor));

    const early = await call('POST', `/pos/orders/${orderId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 463 }] });
    check('no dejar cobrar con productos sin enviar', early.status === 409, why(early));

    console.log('\nProducción');
    const sent = await call('POST', `/pos/orders/${orderId}/send`);
    check(
      'enviar a producción y avisar del producto sin estación',
      sent.status === 200 && sent.json.sent === 2 && (sent.json.withoutStation || []).join() === 'Cerveza clara',
      why(sent),
    );
    const comandaPoll = await agent('/pos/agent/poll', {}, agentKey);
    const comanda = comandaPoll.json.jobs?.[0];
    const comandaFail = await agent(`/pos/agent/jobs/${comanda?.id}`, { ok: false, error: 'Sin papel' }, agentKey);
    const afterFail = await call('GET', `/locations/${location.id}/pos/printing`);
    check(
      'la comanda sale en la impresora de cocina solo con lo de cocina',
      comandaPoll.json.jobs?.length === 1 && comanda.printer === 'POS-58' && ticketText(comanda).includes('Alitas BBQ') && !ticketText(comanda).includes('Cerveza') &&
        comandaFail.status === 200 && afterFail.json.recent?.[0]?.status === 'ERROR' && afterFail.json.recent?.[0]?.error === 'Sin papel',
      why(comandaPoll),
    );
    const reprint = await call('POST', `/pos/orders/${orderId}/reprint`, {});
    const reprintPoll = await agent('/pos/agent/poll', {}, agentKey);
    const reprintJob = (reprintPoll.json.jobs || []).find((job) => ticketText(job).includes('REIMPRESION'));
    for (const job of reprintPoll.json.jobs || []) await agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey);
    const reprintUnknown = await call('POST', `/pos/orders/${orderId}/reprint`, { sentAt: '2020-01-01T00:00:00.000Z' });
    const reprintOrder = (await call('GET', `/pos/orders/${orderId}`)).json.order;
    const reprintOne = await call('POST', `/pos/orders/${orderId}/reprint`, { itemId: (reprintOrder?.items || []).find((item) => item.name === 'Alitas BBQ')?.id });
    const reprintOnePoll = await agent('/pos/agent/poll', {}, agentKey);
    for (const job of reprintOnePoll.json.jobs || []) await agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey);
    const reprintNoPrinter = await call('POST', `/pos/orders/${orderId}/reprint`, { itemId: (reprintOrder?.items || []).find((item) => item.name === 'Cerveza clara')?.id });
    check(
      'reimprimir comanda: la última comanda enviada o un solo producto vuelven a salir en su impresora marcados como reimpresión, sin tocar la cuenta; una comanda que no existe o un producto sin impresora no se imprimen',
      reprint.status === 200 && reprint.json.printed === 1 && Boolean(reprintJob) && /^Comanda/.test(reprintJob?.title || '') && reprintUnknown.status === 404 &&
        reprintOne.status === 200 && reprintOne.json.items === 1 && (reprintOnePoll.json.jobs || []).some((job) => ticketText(job).includes('REIMPRESION') && ticketText(job).includes('Alitas BBQ')) && reprintNoPrinter.status === 409,
      JSON.stringify({ status: reprint.status, why: why(reprint), printed: reprint.json.printed, job: reprintJob?.title, unknown: reprintUnknown.status }),
    );

    const stationId = station.json.station?.id;
    const tickets = await call('GET', `/pos/stations/${stationId}/tickets`);
    const ticket = tickets.json.tickets?.[0];
    check(
      'el monitor de cocina muestra solo las alitas, a tiempo',
      tickets.status === 200 &&
        tickets.json.tickets?.length === 1 &&
        ticket.items.length === 1 &&
        ticket.items[0].name === 'Alitas BBQ' &&
        ticket.level === 'A_TIEMPO',
      why(tickets),
    );

    const lateNote = await call('PATCH', `/pos/order-items/${ticket?.items?.[0]?.id}`, { notes: 'Tarde' });
    check('no dejar cambiar el comentario de algo ya enviado', lateNote.status === 409, why(lateNote));
    const ready = await call('POST', `/pos/order-items/${ticket?.items?.[0]?.id}/ready`);
    check('marcar listo', ready.status === 200 && ready.json.item?.status === 'LISTO', why(ready));
    const after = await call('GET', `/pos/stations/${stationId}/tickets`);
    check('el ticket sale del monitor', after.status === 200 && after.json.tickets?.length === 0, why(after));

    console.log('\nCambio de mesero');
    {
      const waiterTokenNow = staffToken;
      const waiterList = await call('GET', `/pos/orders/${orderId}/waiters`);
      const waiterDenied = await call('PATCH', `/pos/orders/${orderId}/waiter`, { staffId: 'x' });
      staffToken = '';
      const team = await call('GET', `/pos/orders/${orderId}/waiters`);
      const other = (team.json.waiters || []).find((item) => item.id !== team.json.current);
      const changed = await call('PATCH', `/pos/orders/${orderId}/waiter`, { staffId: other?.id });
      const same = await call('PATCH', `/pos/orders/${orderId}/waiter`, { staffId: other?.id });
      const back = await call('PATCH', `/pos/orders/${orderId}/waiter`, { staffId: team.json.current });
      staffToken = waiterTokenNow;
      check(
        'cambiar mesero: un gerente o la administración pasa la cuenta abierta a otro mesero del equipo y queda a su nombre; el mesero no puede, y no se cambia al mismo',
        waiterList.status === 403 && waiterDenied.status === 403 && team.status === 200 && Boolean(other) && changed.status === 200 && changed.json.order?.staff?.id === other?.id && same.status === 400 && back.status === 200,
        JSON.stringify({ mesero: [waiterList.status, waiterDenied.status], equipo: (team.json.waiters || []).length, cambio: [changed.status, why(changed)], mismo: same.status, regreso: back.status }),
      );
    }

    console.log('\nCambio de mesa');
    const table2 = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Mesa 2', seats: 2 });
    const moved = await call('POST', `/pos/orders/${orderId}/move`, { tableId: table2.json.table?.id });
    const movedFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const byName = (name) => movedFloor.json.areas?.[0]?.tables?.find((item) => item.name === name);
    check(
      'cambiar la cuenta a otra mesa libre',
      moved.status === 200 && byName('Mesa 2')?.order?.id === orderId && byName('Mesa 1')?.order === null,
      why(moved),
    );
    await call('POST', `/pos/orders/${orderId}/move`, { tableId });

    console.log('\nAutorizaciones');
    const side = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: table2.json.table?.id });
    const sideItems = await call('POST', `/pos/orders/${side.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id }] });
    await call('POST', `/pos/orders/${side.json.order?.id}/send`);
    const sideItemId = sideItems.json.order?.items?.[0]?.id;
    const waiterCancel = await call('POST', `/pos/order-items/${sideItemId}/cancel`, { reason: 'Prueba' });
    check('un mesero no puede cancelar algo ya enviado', waiterCancel.status === 403, why(waiterCancel));
    const waiterDiscount = await call('POST', `/pos/orders/${orderId}/pay`, { discount: 10, payments: [{ method: 'EFECTIVO', amount: 453 }] });
    check('un mesero no puede dar descuento', waiterDiscount.status === 403, why(waiterDiscount));
    const other = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Otro mesero', pin: '5678', canCharge: true });
    const otherLogin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '5678' });
    staffToken = otherLogin.json.token;
    const peek = await call('GET', `/pos/orders/${orderId}`);
    const sneak = await call('POST', `/pos/orders/${orderId}/items`, { items: [{ productId: cerveza.json.product?.id }] });
    const otherFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const lockedTable = otherFloor.json.areas?.[0]?.tables?.find((item) => item.name === 'Mesa 1');
    check(
      'otro mesero ve la mesa ocupada pero no puede entrar ni agregar',
      other.status === 201 && peek.status === 403 && sneak.status === 403 && lockedTable?.order?.locked === true,
      why(peek),
    );
    staffToken = bossToken;
    const bossPeek = await call('GET', `/pos/orders/${orderId}`);
    check('quien puede autorizar entra a cualquier mesa', bossPeek.status === 200, why(bossPeek));
    const bossCancel = await call('POST', `/pos/order-items/${sideItemId}/cancel`, { reason: 'Prueba' });
    check('un gerente sí puede cancelarlo con su PIN', bossCancel.status === 200, why(bossCancel));
    const sideCancel = await call('POST', `/pos/orders/${side.json.order?.id}/cancel`, { reason: 'Prueba' });
    check('y cancelar la cuenta completa', sideCancel.status === 200, why(sideCancel));
    staffToken = waiterToken;

    console.log('\nEnlace para meseros');
    const link = await call('POST', `/locations/${location.id}/pos/terminal-link`);
    const code = link.json.code;
    const info = await call('GET', `/pos/terminal/${code}`, undefined, null);
    check('el enlace abre sin cuenta y dice de qué sucursal es', link.status === 200 && info.status === 200 && info.json.location?.id === location.id, why(info));
    const badLink = await call('GET', '/pos/terminal/no-existe', undefined, null);
    check('un enlace inventado no sirve', badLink.status === 404, why(badLink));
    const linkWrong = await call('POST', `/pos/terminal/${code}/login`, { pin: '0000' }, null);
    const linkLogin = await call('POST', `/pos/terminal/${code}/login`, { pin: '1234' }, null);
    check('entrar por el enlace solo con PIN', linkWrong.status === 401 && linkLogin.status === 200 && linkLogin.json.staff?.name === 'Mesero de prueba', why(linkLogin));
    const pass = linkLogin.json.token;
    const linkFloor = await call('GET', `/locations/${location.id}/pos/floor`, undefined, pass);
    const linkOrder = await call('GET', `/pos/orders/${orderId}`, undefined, pass);
    check('con ese pase ve la sala y su propia cuenta', linkFloor.status === 200 && linkOrder.status === 200, why(linkFloor));
    const linkSales = await call('GET', `/locations/${location.id}/pos/sales`, undefined, pass);
    const linkConfig = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'Intrusa' }, pass);
    check('pero no ve ventas ni cambia el menú', linkSales.status === 403 && linkConfig.status === 403, why(linkSales));
    const bossLink = await call('POST', `/pos/terminal/${code}/login`, { pin: '9999' }, null);
    const bossPass = bossLink.json.token;
    const bossOrder = await call('GET', `/pos/orders/${orderId}`, undefined, bossPass);
    const bossSales = await call('GET', `/locations/${location.id}/pos/sales`, undefined, bossPass);
    const bossConfig = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'Intrusa' }, bossPass);
    const bossTeam = await call('GET', `/businesses/${business.id}/pos/staff`, undefined, bossPass);
    check(
      'el gerente de piso entra a mesas de otros pero no ve ventas, menú ni equipo',
      bossLink.status === 200 && bossLink.json.staff?.manager === true && bossOrder.status === 200 && bossSales.status === 403 && bossConfig.status === 403 && bossTeam.status === 403,
      why(bossSales),
    );
    const side2 = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: table2.json.table?.id }, pass);
    check('abrir una cuenta por el enlace queda a su nombre', side2.status === 201 && side2.json.order?.openedBy?.name === 'Mesero de prueba', why(side2));
    staffToken = bossToken;
    await call('POST', `/pos/orders/${side2.json.order?.id}/cancel`, { reason: 'Prueba' });
    staffToken = waiterToken;
    const relink = await call('POST', `/locations/${location.id}/pos/terminal-link`);
    const oldLink = await call('GET', `/pos/terminal/${code}`, undefined, null);
    check('al regenerar el enlace, el anterior deja de servir', relink.status === 200 && oldLink.status === 404, why(oldLink));

    console.log('\nSala y cobro');
    const floor = await call('GET', `/locations/${location.id}/pos/floor`);
    const floorTable = floor.json.areas?.[0]?.tables?.[0];
    check('la mesa aparece ocupada con su total', floorTable?.order?.total === '463.00', why(floor));

    const billPrint = await call('POST', `/pos/orders/${orderId}/print-bill`);
    const billPoll = await agent('/pos/agent/poll', {}, agentKey);
    const billJob = (billPoll.json.jobs || []).find((job) => job.title.startsWith('Cuenta'));
    await agent(`/pos/agent/jobs/${billJob?.id}`, { ok: true }, agentKey);
    check(
      'imprimir la cuenta en la impresora de barra con su total',
      billPrint.status === 201 && billJob?.printer === 'POS-80' && ticketText(billJob).includes('Total') && ticketText(billJob).includes('$463.00'),
      why(billPrint),
    );
    const wrong = await call('POST', `/pos/orders/${orderId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 400 }] });
    check('rechazar pago que no suma el total', wrong.status === 400, why(wrong));

    const paid = await call('POST', `/pos/orders/${orderId}/pay`, {
      payments: [
        { method: 'TARJETA', amount: 400, tip: 40 },
        { method: 'EFECTIVO', amount: 63 },
      ],
    });
    check(
      'cobrar con pago mixto y propina',
      paid.status === 200 && paid.json.order?.status === 'PAGADA' && String(paid.json.order?.total) === '463' && paid.json.order?.payments?.length === 2,
      why(paid),
    );

    const mine = await call('GET', `/locations/${location.id}/pos/my-sales`, undefined, pass);
    check(
      'el mesero ve sus ventas y propinas del día',
      mine.status === 200 && mine.json.sales === 1 && Number(mine.json.total) === 463 && Number(mine.json.tips) === 40,
      why(mine),
    );

    const again = await call('POST', `/pos/orders/${orderId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 463 }] });
    check('no dejar cobrar dos veces', again.status === 409, why(again));

    const freed = await call('GET', `/locations/${location.id}/pos/floor`);
    check('la mesa queda libre', freed.json.areas?.[0]?.tables?.[0]?.order === null, why(freed));

    const sales = await call('GET', `/locations/${location.id}/pos/sales`);
    const card = sales.json.byMethod?.find((entry) => entry.method === 'TARJETA');
    const cash = sales.json.byMethod?.find((entry) => entry.method === 'EFECTIVO');
    check(
      'las ventas del día suman total, propinas y formas de pago',
      sales.status === 200 &&
        sales.json.summary?.sales === 1 &&
        sales.json.summary?.total === '463.00' &&
        sales.json.summary?.tips === '40.00' &&
        sales.json.summary?.averagePerGuest === '231.50' &&
        card?.amount === '400.00' &&
        cash?.amount === '63.00' &&
        sales.json.byWaiter?.[0]?.name === 'Mesero de prueba',
      why(sales),
    );

    // Lo que sigue son tareas de administración: se hacen con la cuenta, sin PIN.
    staffToken = '';

    console.log('\nCorte de caja');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const cashUrl = `/locations/${location.id}/pos/cash-expenses`;
    staffToken = waiterToken;
    const waiterCash = await call('POST', cashUrl, { concept: 'Hielo', amount: 60 });
    staffToken = bossToken;
    const ice = await call('POST', cashUrl, { concept: 'Hielo', amount: 60 });
    const gas = await call('POST', cashUrl, { concept: 'Gas', amount: 250 });
    const wrongCash = await call('DELETE', `${cashUrl}/${gas.json.expenses?.[0]?.id}`);
    staffToken = '';
    const cashList = await call('GET', cashUrl);
    check(
      'un gerente registra gastos pagados de la caja y un mesero no',
      waiterCash.status === 403 && ice.status === 201 && gas.status === 201 && wrongCash.status === 200 && cashList.json.expenses?.length === 1 &&
        cashList.json.total === '60.00' && cashList.json.expenses?.[0]?.by === 'Gerente de prueba' && cashList.json.expenses?.[0]?.category === 'Gastos de caja',
      why(cashList),
    );
    const tokenForHistory = staffToken;
    staffToken = '';
    const expenseHistory = await call('GET', `/locations/${location.id}/pos/cash-expenses/history`);
    staffToken = waiterToken;
    const historyForWaiter = await call('GET', `/locations/${location.id}/pos/cash-expenses/history`);
    staffToken = tokenForHistory;
    check(
      'la administración ve el histórico de gastos de caja con totales por categoría',
      expenseHistory.status === 200 && expenseHistory.json.count >= 1 && Number(expenseHistory.json.total) > 0 && expenseHistory.json.byCategory?.length >= 1 &&
        expenseHistory.json.expenses?.[0]?.concept && historyForWaiter.status === 403,
      why(expenseHistory),
    );
    staffToken = '';
    const expNewCategory = await call('POST', `/businesses/${business.id}/expense-categories`, { name: 'Garrafones y hielo', kind: 'COSTO_VENTA' });
    const expMoved = await call('PATCH', `/locations/${location.id}/pos/cash-expenses/${expenseHistory.json.expenses?.[0]?.id}`, { categoryId: expNewCategory.json.category?.id });
    const expTyped = await call('POST', `/locations/${location.id}/pos/cash-expenses`, { concept: 'Bolsa de hielo extra', amount: 1, categoryId: expNewCategory.json.category?.id });
    const expTypedId = expTyped.json.expenses?.find((expense) => expense.concept === 'Bolsa de hielo extra')?.id;
    const expNoted = await call('PATCH', `/locations/${location.id}/pos/cash-expenses/${expTypedId}`, { notes: 'Se acabó a media tarde' });
    const expAfterMove = await call('GET', `/locations/${location.id}/pos/cash-expenses/history`);
    await call('DELETE', `/locations/${location.id}/pos/cash-expenses/${expTypedId}`);
    staffToken = tokenForHistory;
    check(
      'un gasto se registra con su categoría del catálogo; después se le cambia y se le pone comentario',
      expNewCategory.status === 201 && expMoved.status === 200 && expMoved.json.category === 'Garrafones y hielo' && expTyped.status === 201 && expNoted.json.notes === 'Se acabó a media tarde' && expAfterMove.json.expenses?.some((expense) => expense.notes === 'Se acabó a media tarde') &&
        expAfterMove.json.byCategory?.length === 1 && expAfterMove.json.byCategory[0].name === 'Garrafones y hielo' && expAfterMove.json.count === 2,
      why(expMoved),
    );
    const stats = await call('GET', `/locations/${location.id}/pos/product-sales?from=${today}&to=${today}`);
    const wingsStat = stats.json.products?.find((row) => row.name === 'Alitas BBQ');
    const badRange = await call('GET', `/locations/${location.id}/pos/product-sales?from=${today}&to=2020-01-01`);
    check(
      'las estadísticas dicen cuánto se vendió de cada producto',
      stats.status === 200 && stats.json.summary?.orders === 1 && Number(stats.json.summary?.total) === 463 && wingsStat?.quantity === 2 &&
        Number(wingsStat?.total) === 408 && stats.json.categories?.length === 2 && stats.json.options?.[0]?.name === 'Extra aderezo' && badRange.status === 400,
      why(stats),
    );

    const draft = await call('GET', `/locations/${location.id}/pos/closing-draft?date=${today}`);
    const draftCash = draft.json.lines?.find((line) => line.method === 'EFECTIVO');
    const draftCard = draft.json.lines?.find((line) => line.method === 'TARJETA');
    check(
      'el borrador del corte trae lo cobrado por forma de pago',
      draft.status === 200 && draft.json.ticketCount === 1 && draftCash?.gross === 63 && draftCard?.gross === 400 && draft.json.tips === '40.00' && draft.json.cashExpenses === 60,
      why(draft),
    );
    const closing = await call('POST', `/locations/${location.id}/shift-closings`, {
      date: today,
      type: 'UNICO',
      openingCash: 0,
      cashWithdrawn: 0,
      includeCashExpenses: true,
      // 63 de ventas en efectivo menos 60 del hielo que se pagó de la caja.
      countedCash: 3,
      ticketCount: draft.json.ticketCount,
      lines: draft.json.lines,
    });
    const lockedCash = await call('DELETE', `${cashUrl}/${cashList.json.expenses?.[0]?.id}`);
    check(
      'crear el cierre con esas ventas, descontando el gasto de caja, y que cuadre',
      closing.status === 201 && closing.json.cashStatus === 'CUADRO' && Number(closing.json.closing?.cashExpenses) === 60 && lockedCash.status === 409,
      why(closing),
    );
    const emptied = await call('GET', `/locations/${location.id}/pos/closing-draft?date=${today}`);
    check(
      'lo ya cerrado no vuelve a entrar a otro corte',
      emptied.json.lines?.length === 0 && emptied.json.alreadyClosed === 1 && emptied.json.cashExpenses === 0,
      why(emptied),
    );
    const voided = await call('POST', `/shifts/${closing.json.closing?.shiftId}/void`, { reason: 'Prueba' });
    const restored = await call('GET', `/locations/${location.id}/pos/closing-draft?date=${today}`);
    check('anular el cierre libera sus ventas y sus gastos', voided.status === 200 && restored.json.ticketCount === 1 && restored.json.cashExpenses === 60, why(restored));

    console.log('\nRecetas y costeo');
    const supply = await call('POST', `/businesses/${business.id}/pos/supplies`, { name: 'Alas', unit: 'KG', cost: 60 });
    const recipeUrl = `/businesses/${business.id}/pos/recipes/${alitas.json.product?.id}`;
    const recipeSaved = await call('PUT', recipeUrl, { optionId: null, lines: [{ itemId: supply.json.item?.id, quantity: 0.5 }] });
    const repeated = await call('PUT', recipeUrl, { lines: [{ itemId: supply.json.item?.id, quantity: 1 }, { itemId: supply.json.item?.id, quantity: 2 }] });
    const costing = await call('GET', `/businesses/${business.id}/pos/costing`);
    const wingsCost = costing.json.products?.find((row) => row.name === 'Alitas BBQ');
    await call('PATCH', `/businesses/${business.id}/pos/supplies/${supply.json.item?.id}`, { cost: 80 });
    const recosted = (await call('GET', `/businesses/${business.id}/pos/costing`)).json.products?.find((row) => row.name === 'Alitas BBQ');
    check(
      'la receta da el costo del platillo y cambia al subir el insumo',
      supply.status === 201 && recipeSaved.status === 200 && repeated.status === 400 && wingsCost?.cost === '30.00' && wingsCost?.lines?.length === 1 && recosted?.cost === '40.00',
      why(costing),
    );
    // Inventario: entran 10 kg de alas; lo que se venda desde aquí baja la existencia y se revisa al final.
    const stockEmpty = await call('GET', `/locations/${location.id}/pos/inventory`, undefined, token);
    const stockIn = await call('POST', `/locations/${location.id}/pos/inventory/entries`, { itemId: supply.json.item?.id, quantity: 10, unitCost: 80 }, token);
    const profitStats = await call('GET', `/locations/${location.id}/pos/product-sales?from=${today}&to=${today}`);
    const wingsProfit = profitStats.json.products?.find((row) => row.name === 'Alitas BBQ');
    // 2 alitas a 204 = 408 con IVA (351.72 sin IVA) menos 80 de costo.
    check(
      'las estadísticas muestran costo y utilidad de lo que tiene receta',
      wingsProfit?.cost === '80.00' && wingsProfit?.profit === '271.72' && wingsProfit?.foodCost === 22.7 && Number(profitStats.json.costing?.cost) === 80,
      why(profitStats),
    );

    console.log('\nCobro por producto');
    const splitTable = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Mesa 9', seats: 4 });
    const splitOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: splitTable.json.table?.id, guests: 3 });
    const splitId = splitOrder.json.order?.id;
    const splitAdded = await call('POST', `/pos/orders/${splitId}/items`, {
      items: [
        { productId: alitas.json.product?.id, quantity: 2, modifierOptionIds: [extra?.id] },
        { productId: cerveza.json.product?.id, quantity: 1 },
      ],
    });
    const wings = splitAdded.json.order?.items?.find((item) => item.name === 'Alitas BBQ');
    const unsentPay = await call('POST', `/pos/orders/${splitId}/pay-items`, { items: [{ itemId: wings?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: 204 }] });
    await call('POST', `/pos/orders/${splitId}/send`);
    const wrongPart = await call('POST', `/pos/orders/${splitId}/pay-items`, { items: [{ itemId: wings?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: 200 }] });
    const tooMany = await call('POST', `/pos/orders/${splitId}/pay-items`, { items: [{ itemId: wings?.id, quantity: 3 }], payments: [{ method: 'EFECTIVO', amount: 612 }] });
    const part = await call('POST', `/pos/orders/${splitId}/pay-items`, { items: [{ itemId: wings?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: 204, tip: 20 }] });
    const partItems = part.json.order?.items || [];
    check(
      'una persona paga solo una de las dos alitas y la cuenta sigue abierta',
      unsentPay.status === 409 && wrongPart.status === 400 && tooMany.status === 400 && part.status === 200 && part.json.closed === false &&
        part.json.order?.status !== 'PAGADA' && part.json.order?.paid === '204.00' && part.json.order?.due === '259.00' &&
        partItems.length === 3 && partItems.filter((item) => item.paidAt).length === 1 && part.json.order?.total === '463.00',
      why(part),
    );
    const paidWing = partItems.find((item) => item.paidAt);
    const paidAgain = await call('POST', `/pos/orders/${splitId}/pay-items`, { items: [{ itemId: paidWing?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: 204 }] });
    const overRest = await call('POST', `/pos/orders/${splitId}/pay`, { payments: [{ method: 'TARJETA', amount: 463 }] });
    const rest = await call('POST', `/pos/orders/${splitId}/pay`, { payments: [{ method: 'TARJETA', amount: 259 }] });
    check(
      'el resto se cobra normal y la cuenta cierra con el total completo',
      paidAgain.status === 409 && overRest.status === 400 && rest.status === 200 && rest.json.order?.status === 'PAGADA' &&
        Number(rest.json.order?.total) === 463 && rest.json.order?.payments?.length === 2,
      why(rest),
    );
    const allOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: splitTable.json.table?.id });
    const allAdded = await call('POST', `/pos/orders/${allOrder.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 2 }] });
    await call('POST', `/pos/orders/${allOrder.json.order?.id}/send`);
    const allPaid = await call('POST', `/pos/orders/${allOrder.json.order?.id}/pay-items`, {
      items: [{ itemId: allAdded.json.order?.items?.[0]?.id, quantity: 2 }],
      payments: [{ method: 'EFECTIVO', amount: 110 }],
    });
    check('si se paga todo por producto, la cuenta se cierra sola', allPaid.status === 200 && allPaid.json.closed === true && allPaid.json.order?.status === 'PAGADA', why(allPaid));

    console.log('\nCuentas separadas');
    const sepOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: splitTable.json.table?.id, guests: 2, separate: true });
    const sepId = sepOrder.json.order?.id;
    const sepAdded = await call('POST', `/pos/orders/${sepId}/items`, {
      items: [
        { productId: cerveza.json.product?.id, quantity: 1, seat: 1 },
        { productId: cerveza.json.product?.id, quantity: 2, seat: 2 },
        { productId: alitas.json.product?.id, quantity: 1 },
      ],
    });
    const sepItems = sepAdded.json.order?.items || [];
    const ofSeat = (number) => sepItems.filter((item) => (item.seat || null) === number);
    check(
      'abrir la mesa con cuentas separadas y anotar a cada comensal lo suyo',
      sepOrder.status === 201 && sepOrder.json.order?.separate === true && ofSeat(1).length === 1 && ofSeat(2).length === 1 && ofSeat(null).length === 1,
      why(sepAdded),
    );
    await call('POST', `/pos/orders/${sepId}/send`);
    const fewer = await call('PATCH', `/pos/orders/${sepId}`, { guests: 1 });
    const third = await call('PATCH', `/pos/orders/${sepId}`, { guests: 3 });
    const toThird = await call('POST', `/pos/order-items/${ofSeat(null)[0]?.id}/seat`, { seat: 3 });
    const toNobody = await call('POST', `/pos/order-items/${ofSeat(null)[0]?.id}/seat`, { seat: 7 });
    check(
      'agregar un comensal, pasarle un producto y no quitar a quien ya pidió',
      fewer.status === 409 && third.status === 200 && third.json.order?.guests === 3 && toThird.status === 200 &&
        toThird.json.order?.items?.find((item) => item.name === 'Alitas BBQ')?.seat === 3 && toNobody.status === 400,
      why(toThird),
    );
    const seatBill = await call('POST', `/pos/orders/${sepId}/print-bill`, { seat: 2 });
    const seatPoll = await agent('/pos/agent/poll', {}, agentKey);
    const seatJob = (seatPoll.json.jobs || []).find((job) => job.title.includes('comensal 2'));
    const seatPay = await call('POST', `/pos/orders/${sepId}/pay-items`, { items: [{ itemId: ofSeat(2)[0]?.id, quantity: 2 }], payments: [{ method: 'TARJETA', amount: 110 }] });
    check(
      'imprimir y cobrar solo la cuenta de un comensal',
      seatBill.status === 201 && Boolean(seatJob) && ticketText(seatJob).includes('$110.00') && !ticketText(seatJob).includes('Alitas') &&
        seatPay.status === 200 && seatPay.json.closed === false && seatPay.json.order?.due === '244.00',
      why(seatPay),
    );
    const sepRest = await call('POST', `/pos/orders/${sepId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 244 }] });
    check('cerrar la mesa cobrando lo que falta', sepRest.status === 200 && sepRest.json.order?.status === 'PAGADA', why(sepRest));

    console.log('\nAgotados y para llevar');
    const soldUrl = `/pos/products/${cerveza.json.product?.id}/sold-out`;
    const before = staffToken;
    staffToken = waiterToken;
    const waiterSold = await call('POST', soldUrl, { soldOut: true });
    staffToken = bossToken;
    const bossSold = await call('POST', soldUrl, { soldOut: true });
    staffToken = before;
    const soldMenu = await call('GET', `/locations/${location.id}/pos/config`);
    const isOut = (config) => config.json.categories?.flatMap((c) => c.products).find((p) => p.name === 'Cerveza clara')?.soldOut;
    const takeout = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Ana' });
    const takeoutId = takeout.json.order?.id;
    const soldAdd = await call('POST', `/pos/orders/${takeoutId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    const backIn = await call('POST', soldUrl, { soldOut: false });
    const backMenu = await call('GET', `/locations/${location.id}/pos/config`);
    check(
      'un gerente marca un producto agotado: no se puede comandar hasta que lo regresa',
      waiterSold.status === 403 && bossSold.status === 200 && isOut(soldMenu) === true && soldAdd.status === 409 && backIn.status === 200 && isOut(backMenu) === false,
      why(soldAdd),
    );
    await call('POST', `/pos/orders/${takeoutId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }] });
    const takeoutFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    await call('POST', `/pos/orders/${takeoutId}/send`);
    const takeoutPoll = await agent('/pos/agent/poll', {}, agentKey);
    const takeoutPay = await call('POST', `/pos/orders/${takeoutId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 189 }] });
    check(
      'un pedido para llevar no ocupa mesa y su comanda dice de quién es',
      takeout.status === 201 && takeout.json.order?.type === 'PARA_LLEVAR' && takeoutFloor.json.ordersWithoutTable?.some((o) => o.id === takeoutId && o.customerName === 'Ana') &&
        (takeoutPoll.json.jobs || []).some((job) => job.title === 'Comanda Para llevar: Ana' && ticketText(job).includes('Para llevar: Ana')) && takeoutPay.status === 200,
      why(takeoutPoll),
    );

    console.log('\nPedidos programados');
    {
      const inThreeDays = new Date(Date.now() + 3 * 86400000).toISOString();
      const turnBefore = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
      const onTable = await call('POST', `/locations/${location.id}/pos/orders`, { tableId, guests: 2, scheduledAt: inThreeDays });
      const past = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Pedido viejo', scheduledAt: '2020-01-01T12:00:00.000Z' });
      const booked = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Pedido del viernes', scheduledAt: inThreeDays });
      const bookedId = booked.json.order?.id;
      const bookedItems = await call('POST', `/pos/orders/${bookedId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 2 }] });
      const turnAfter = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
      const floorBooked = ((await call('GET', `/locations/${location.id}/pos/floor`)).json.ordersWithoutTable || []).find((item) => item.id === bookedId);
      const sendEarly = await call('POST', `/pos/orders/${bookedId}/send`);
      const advance = await call('POST', `/pos/orders/${bookedId}/deposit`, { payments: [{ method: 'EFECTIVO', amount: 100 }] });
      const toToday = await call('PATCH', `/pos/orders/${bookedId}/schedule`, { scheduledAt: null });
      const sendNow = await call('POST', `/pos/orders/${bookedId}/send`);
      const rebook = await call('PATCH', `/pos/orders/${bookedId}/schedule`, { scheduledAt: inThreeDays });
      const bookedDue = (await call('GET', `/pos/orders/${bookedId}`)).json.order;
      await call('POST', `/pos/orders/${bookedId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(bookedDue?.due ?? 0) }] });
      check(
        'pedidos programados: un pedido para llevar se guarda con su fecha, no cuenta como cuenta abierta del turno ni sale a cocina antes de su día, recibe anticipo, y al pasarlo a hoy se envía; una mesa no se programa, una fecha pasada no se acepta y lo que ya está en cocina no se reprograma',
        onTable.status === 400 && past.status === 400 && booked.status === 201 && Boolean(booked.json.order?.scheduledAt) && bookedItems.status === 201 && turnAfter?.openOrders === turnBefore?.openOrders &&
          floorBooked?.scheduledAhead === true && sendEarly.status === 409 && advance.status === 201 && toToday.status === 200 && toToday.json.order?.scheduledAt === null && sendNow.status === 200 && rebook.status === 409,
        JSON.stringify({ mesa: onTable.status, pasada: past.status, alta: booked.status, why: why(booked), turno: [turnBefore?.openOrders, turnAfter?.openOrders], sala: floorBooked?.scheduledAhead, enviar: sendEarly.status, anticipo: [advance.status, why(advance)], hoy: toToday.status, enviado: sendNow.status, reprogramar: rebook.status }),
      );
    }

    console.log('\nCuentas de empleados');
    const tokenForTabs = staffToken;
    const tabUrl = `/locations/${location.id}/pos/orders`;
    staffToken = waiterToken;
    const ownTab = await call('POST', tabUrl, { type: 'EMPLEADO', employeeId: waiter.json.staff?.id });
    const ownTabAgain = await call('POST', tabUrl, { type: 'EMPLEADO', employeeId: waiter.json.staff?.id });
    const othersTab = await call('POST', tabUrl, { type: 'EMPLEADO', employeeId: boss.json.staff?.id });
    const ownTabId = ownTab.json.order?.id;
    await call('POST', `/pos/orders/${ownTabId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }] });
    // Una promo de hoy: se paga completa aunque sea empleado.
    const tabPromo = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catAlitas.json.category?.id, name: 'Promo de prueba para empleados', price: 100, days: [weekday] });
    await call('POST', `/pos/orders/${ownTabId}/items`, { items: [{ productId: tabPromo.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${ownTabId}/send`);
    const ownTabNow = await call('GET', `/pos/orders/${ownTabId}`);
    // Mitad de lo normal; la promo de 100 entra completa.
    const half = (Number(ownTabNow.json.order?.subtotal) - 100) / 2;
    const tabDue = half + 100;
    const tabByItems = await call('POST', `/pos/orders/${ownTabId}/pay-items`, { items: [{ itemId: ownTabNow.json.order?.items?.[0]?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: tabDue }] });
    const tabFullPrice = await call('POST', `/pos/orders/${ownTabId}/pay`, { discount: 0, payments: [{ method: 'EFECTIVO', amount: Number(ownTabNow.json.order?.subtotal) }] });
    const tabPaid = await call('POST', `/pos/orders/${ownTabId}/pay`, { discount: 0, payments: [{ method: 'EFECTIVO', amount: tabDue }] });
    check(
      'cada quien abre solo su cuenta de empleado, una sola; esta semana paga la mitad, menos las promos, sin que nadie mueva el descuento',
      ownTab.status === 201 && ownTab.json.order?.type === 'EMPLEADO' && ownTab.json.order?.customerName === 'Mesero de prueba' && ownTabAgain.json.order?.id === ownTabId && othersTab.status === 403 &&
        Number(ownTabNow.json.order?.total) === tabDue && half > 0 && ownTabNow.json.order?.employeeDeal?.promo === '100.00' && tabByItems.status === 409 && tabFullPrice.status === 400 &&
        tabPaid.status === 200 && tabPaid.json.order?.status === 'PAGADA' && Number(tabPaid.json.order?.discount) === half,
      why(tabPaid),
    );
    staffToken = bossToken;
    const lateTab = await call('POST', tabUrl, { type: 'EMPLEADO', employeeId: waiter.json.staff?.id });
    const lateTabId = lateTab.json.order?.id;
    await call('POST', `/pos/orders/${lateTabId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${lateTabId}/send`);
    // Se hace viejo el consumo, como si se hubiera pedido la semana pasada.
    await prisma.posOrderItem.updateMany({ where: { orderId: lateTabId }, data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
    const lateTabNow = await call('GET', `/pos/orders/${lateTabId}`);
    staffToken = '';
    const lateAlerts = await call('GET', `/locations/${location.id}/pos/sales`);
    const turnWithTab = await call('GET', `/locations/${location.id}/pos/turn`);
    const lateFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const otherOpen = (lateFloor.json.areas || []).flatMap((item) => item.tables).filter((table) => table.order).length + (lateFloor.json.ordersWithoutTable || []).filter((item) => item.type !== 'EMPLEADO').length;
    const latePaid = await call('POST', `/pos/orders/${lateTabId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(lateTabNow.json.order?.subtotal) }] });
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    check(
      'pasada la semana se cobra completo, sale en alertas y la cuenta de empleado no impide cerrar el turno',
      lateTab.status === 201 && Number(lateTabNow.json.order?.discount) === 0 && lateTabNow.json.order?.total === lateTabNow.json.order?.subtotal &&
        (lateAlerts.json.alerts || []).some((alert) => alert.kind === 'EMPLEADO_VENCIDO' && alert.place === 'Empleado: Mesero de prueba') &&
        turnWithTab.json.summary?.openOrders === otherOpen && latePaid.status === 200 && Number(latePaid.json.order?.discount) === 0,
      why(latePaid),
    );
    staffToken = '';
    const owner = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Señora de la casa', position: 'Administración', pin: '7777', canCharge: true });
    staffToken = bossToken;
    const bossGivesHouse = await call('PATCH', `/businesses/${business.id}/pos/staff/${owner.json.staff?.id}`, { houseAccount: true });
    staffToken = '';
    const houseTab = await call('POST', tabUrl, { type: 'EMPLEADO', employeeId: owner.json.staff?.id });
    const houseTabId = houseTab.json.order?.id;
    await call('POST', `/pos/orders/${houseTabId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }, { productId: tabPromo.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${houseTabId}/send`);
    const houseBefore = await call('GET', `/pos/orders/${houseTabId}`);
    const adminGivesHouse = await call('PATCH', `/businesses/${business.id}/pos/staff/${owner.json.staff?.id}`, { houseAccount: true });
    const houseNow = await call('GET', `/pos/orders/${houseTabId}`);
    const housePay = await call('POST', `/pos/orders/${houseTabId}/pay`, { payments: [{ method: 'EFECTIVO', amount: 1 }] });
    staffToken = waiterToken;
    const waiterClosesHouse = await call('POST', `/pos/orders/${houseTabId}/close-house`);
    staffToken = '';
    const houseClosed = await call('POST', `/pos/orders/${houseTabId}/close-house`);
    const houseAlerts = await call('GET', `/locations/${location.id}/pos/sales`);
    await call('DELETE', `/businesses/${business.id}/pos/staff/${owner.json.staff?.id}`);
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    check(
      'una cuenta de la casa va al 100% siempre, promos incluidas; solo la administración la activa y se cierra sin cobro',
      bossGivesHouse.status === 403 && Number(houseBefore.json.order?.total) > 0 && adminGivesHouse.json.staff?.houseAccount === true && Number(houseNow.json.order?.total) === 0 &&
        houseNow.json.order?.employeeDeal?.house === true && housePay.status === 409 && waiterClosesHouse.status === 403 && houseClosed.json.order?.status === 'PAGADA' &&
        Number(houseClosed.json.order?.discount) === Number(houseClosed.json.order?.subtotal) && Number(houseClosed.json.order?.subtotal) > 0 && Number(houseClosed.json.order?.total) === 0 && (houseAlerts.json.alerts || []).some((alert) => alert.kind === 'CUENTA_DE_LA_CASA'),
      JSON.stringify({ boss: bossGivesHouse.status, before: houseBefore.json.order?.total, admin: adminGivesHouse.json.staff?.houseAccount, now: houseNow.json.order?.total, deal: houseNow.json.order?.employeeDeal, pay: housePay.status, waiter: waiterClosesHouse.status, closed: [houseClosed.json.order?.status, houseClosed.json.order?.discount, houseClosed.json.order?.subtotal, houseClosed.json.order?.total], alerts: (houseAlerts.json.alerts || []).map((alert) => alert.kind) }),
    );
    staffToken = waiterToken;
    const waiterMakesAccount = await call('POST', `/locations/${location.id}/pos/accounts`, { name: 'Las Uñas' });
    staffToken = '';
    const nails = await call('POST', `/locations/${location.id}/pos/accounts`, { name: 'Las Uñas' });
    const nailsTwice = await call('POST', `/locations/${location.id}/pos/accounts`, { name: 'las uñas' });
    staffToken = waiterToken;
    const nailsList = await call('GET', `/locations/${location.id}/pos/accounts`);
    const nailsTab = await call('POST', tabUrl, { type: 'CUENTA', accountId: nails.json.account?.id });
    const nailsTabId = nailsTab.json.order?.id;
    await call('POST', `/pos/orders/${nailsTabId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1, notes: 'Clienta' }] });
    // Otra persona del equipo le suma a la misma cuenta.
    staffToken = bossToken;
    const nailsAgain = await call('POST', tabUrl, { type: 'CUENTA', accountId: nails.json.account?.id });
    const nailsSecond = await call('POST', `/pos/orders/${nailsTabId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1, notes: 'Empleada' }] });
    await call('POST', `/pos/orders/${nailsTabId}/send`);
    const nailsNow = await call('GET', `/pos/orders/${nailsTabId}`);
    staffToken = '';
    const removeBusy = await call('DELETE', `/locations/${location.id}/pos/accounts/${nails.json.account?.id}`);
    const nailsTo25 = await call('PATCH', `/locations/${location.id}/pos/accounts/${nails.json.account?.id}`, { discountPct: 25 });
    const nailsAt25 = await call('GET', `/pos/orders/${nailsTabId}`);
    const nailsPaid = await call('POST', `/pos/orders/${nailsTabId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(nailsAt25.json.order?.total) }] });
    const removeFree = await call('DELETE', `/locations/${location.id}/pos/accounts/${nails.json.account?.id}`);
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    check(
      'una cuenta común suma lo de todos con su nota y su fecha, lleva su propio descuento de la semana (10% si no se cambia) y solo la administración la crea',
      waiterMakesAccount.status === 403 && nails.status === 201 && nailsTwice.status === 409 && (nailsList.json.accounts || []).some((item) => item.name === 'Las Uñas') &&
        nailsTab.status === 201 && nailsTab.json.order?.type === 'CUENTA' && nailsTab.json.order?.customerName === 'Las Uñas' && nailsAgain.json.order?.id === nailsTabId && nailsSecond.status === 201 &&
        nailsNow.json.order?.items?.length === 2 && nailsNow.json.order?.items?.some((item) => item.notes === 'Empleada') && Boolean(nailsNow.json.order?.items?.[0]?.createdAt) &&
        nails.json.account?.discountPct === 10 && Math.round(Number(nailsNow.json.order?.total) * 100) === Math.round(Number(nailsNow.json.order?.subtotal) * 90) &&
        nailsTo25.json.account?.discountPct === 25 && Math.round(Number(nailsAt25.json.order?.total) * 100) === Math.round(Number(nailsAt25.json.order?.subtotal) * 75) && removeBusy.status === 409 && nailsPaid.json.order?.status === 'PAGADA' && removeFree.status === 200,
      JSON.stringify({ waiter: waiterMakesAccount.status, made: nails.status, twice: nailsTwice.status, tab: nailsTab.status, again: nailsAgain.json.order?.id === nailsTabId, second: nailsSecond.status, items: nailsNow.json.order?.items?.length, total: nailsNow.json.order?.total, subtotal: nailsNow.json.order?.subtotal, busy: removeBusy.status, paid: nailsPaid.status, free: removeFree.status }),
    );
    const emptyTable = await call('POST', tabUrl, { tableId: tableId0 });
    staffToken = waiterToken;
    const waiterDeletes = await call('DELETE', `/pos/orders/${emptyTable.json.order?.id}`);
    staffToken = '';
    const adminDeletes = await call('DELETE', `/pos/orders/${emptyTable.json.order?.id}`);
    const usedTable = await call('POST', tabUrl, { tableId: tableId0 });
    await call('POST', `/pos/orders/${usedTable.json.order?.id}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${usedTable.json.order?.id}/send`);
    const deleteUsed = await call('DELETE', `/pos/orders/${usedTable.json.order?.id}`);
    await call('POST', `/pos/orders/${usedTable.json.order?.id}/cancel`, { reason: 'Prueba' });
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    staffToken = tokenForTabs;
    check(
      'una cuenta abierta sin consumo se elimina; con consumo no, y un mesero no puede',
      emptyTable.status === 201 && waiterDeletes.status === 403 && adminDeletes.status === 200 && usedTable.status === 201 && deleteUsed.status === 409,
      why(adminDeletes),
    );

    console.log('\nClientes');
    const tokenForCustomers = staffToken;
    staffToken = '';
    const custDelivery = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'ENTREGA', customerName: 'Rosa Pérez', customerPhone: '+52 775 123 4567', customerAddress: 'Av. Juárez 12, Centro' });
    const custNoAddress = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'ENTREGA', customerName: 'Sin dirección', customerPhone: '7750000000' });
    const custBadPhone = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Tel corto', customerPhone: '12345' });
    const custByPhone = await call('GET', `/locations/${location.id}/pos/customers?q=1234567`);
    const custByName = await call('GET', `/locations/${location.id}/pos/customers?q=rosa`);
    check(
      'un pedido a domicilio guarda al cliente con su teléfono y dirección, y se le encuentra por teléfono o nombre',
      custDelivery.status === 201 && custDelivery.json.order?.type === 'ENTREGA' && custDelivery.json.order?.notes?.includes('Av. Juárez 12') && custNoAddress.status === 400 && custBadPhone.status === 400 &&
        custByPhone.json.customers?.length === 1 && custByPhone.json.customers[0].phone === '7751234567' && custByPhone.json.customers[0].address === 'Av. Juárez 12, Centro' && custByName.json.customers?.[0]?.name === 'Rosa Pérez',
      why(custDelivery),
    );
    await call('POST', `/pos/orders/${custDelivery.json.order?.id}/cancel`, { reason: 'Prueba' });
    const custAgain = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Rosa P. de López', customerPhone: '7751234567' });
    await call('POST', `/pos/orders/${custAgain.json.order?.id}/cancel`, { reason: 'Prueba' });
    const custFullList = await call('GET', `/locations/${location.id}/pos/customers?all=1`);
    const custOne = custFullList.json.customers?.[0];
    const custEdited = await call('PATCH', `/pos/customers/${custOne?.id}`, { notes: 'Tocar el timbre' });
    const custPaid = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Rosa P. de López', customerPhone: '7751234567' });
    await call('POST', `/pos/orders/${custPaid.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 2 }] });
    await call('POST', `/pos/orders/${custPaid.json.order?.id}/send`);
    const custToPay = (await call('GET', `/pos/orders/${custPaid.json.order?.id}`)).json.order;
    const custPay = await call('POST', `/pos/orders/${custPaid.json.order?.id}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(custToPay?.total) }] });
    const custHistory = await call('GET', `/pos/customers/${custOne?.id}/history`);
    staffToken = waiterToken;
    const custWaiterHistory = await call('GET', `/pos/customers/${custOne?.id}/history`);
    staffToken = '';
    check(
      'el historial del cliente dice cuánto ha pedido, qué pide más y lista sus pedidos, cancelados incluidos; un mesero no lo ve',
      custPay.status === 200 && custHistory.status === 200 && custHistory.json.stats?.orders === 1 && Math.round(Number(custHistory.json.stats?.spent) * 100) === Math.round(Number(custToPay?.total) * 100) &&
        custHistory.json.stats?.cancelled === 2 && custHistory.json.favorites?.[0]?.quantity === 2 && custHistory.json.orders?.length === 3 && custWaiterHistory.status === 403,
      JSON.stringify({ pay: custPay.status, history: custHistory.status, stats: custHistory.json.stats, favorites: custHistory.json.favorites, orders: custHistory.json.orders?.length, waiter: custWaiterHistory.status }),
    );
    staffToken = waiterToken;
    const custWaiterEdits = await call('PATCH', `/pos/customers/${custOne?.id}`, { name: 'Otro' });
    const custWaiterList = await call('GET', `/locations/${location.id}/pos/customers?all=1`);
    staffToken = '';
    const custRemoved = await call('DELETE', `/pos/customers/${custOne?.id}`);
    staffToken = tokenForCustomers;
    check(
      'el mismo teléfono no duplica al cliente; la administración ve la lista, lo edita y lo borra, un mesero no',
      custFullList.json.total === 1 && custOne?.name === 'Rosa P. de López' && custOne?.address === 'Av. Juárez 12, Centro' && custOne?.orders === 2 && custEdited.json.customer?.notes === 'Tocar el timbre' &&
        custWaiterEdits.status === 403 && (custWaiterList.json.customers || []).length === 0 && custRemoved.status === 200,
      why(custFullList),
    );

    console.log('\nPedidos del menú web');
    const webKey = (await call('POST', `/locations/${location.id}/pos/web-key`)).json.key;
    const webBody = {
      code: 'AB12', mode: 'DOMICILIO', name: 'Lupita', address: 'Calle 5 #10', reference: 'Portón negro', location: { lat: 20.08, lng: -98.37 },
      payment: 'Efectivo', cashWith: '500', notes: 'Sin picante',
      lines: [
        { name: 'Alitas BBQ', section: 'Alitas', quantity: 2, unitPrice: 204, details: ['Aderezos: Extra aderezo (+$15)'] },
        { name: 'Algo que no existe', section: 'Otra cosa', quantity: 1, unitPrice: 50 },
      ],
      containers: { count: 3, total: 30 }, deliveryFee: 45, deliveryKm: 1.4,
    };
    const webBad = await call('POST', '/pos/web/web_inventada/orders', webBody, null);
    const webSent = await call('POST', `/pos/web/${webKey}/orders`, webBody, null);
    // El sitio lo manda como texto plano (sendBeacon); debe entrar igual.
    const webTwice = { json: await fetch(`${base}/pos/web/${webKey}/orders`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(webBody) }).then((r) => r.json()) };
    const webList = await call('GET', `/locations/${location.id}/pos/web-orders`);
    const webRow = webList.json.orders?.[0];
    check(
      'el menú web manda un pedido sin cuenta y queda esperando a que lo acepten',
      webBad.status === 404 && webSent.status === 201 && webTwice.json.repeated === true && webList.json.orders?.length === 1 &&
        webRow?.code === 'AB12' && webRow?.total === '533.00' && webRow?.customerName === 'Lupita',
      why(webSent),
    );
    await agent('/pos/agent/poll', {}, agentKey).then((poll) => Promise.all((poll.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey))));
    const keep = staffToken;
    staffToken = waiterToken;
    const webWaiter = await call('POST', `/pos/web-orders/${webRow?.id}/accept`);
    staffToken = bossToken;
    const webAccepted = await call('POST', `/pos/web-orders/${webRow?.id}/accept`);
    const webAgain = await call('POST', `/pos/web-orders/${webRow?.id}/accept`);
    staffToken = keep;
    const webOrder = webAccepted.json.order;
    const webPoll = await agent('/pos/agent/poll', {}, agentKey);
    check(
      'al aceptarlo un gerente se vuelve una cuenta a domicilio y sale la comanda',
      webWaiter.status === 403 && webAccepted.status === 201 && webAgain.status === 409 && webOrder?.type === 'ENTREGA' && webOrder?.total === '533.00' &&
        webOrder?.items?.length === 4 && webOrder?.items?.find((item) => item.name === 'Alitas BBQ')?.status === 'ENVIADO' &&
        webOrder?.notes?.includes('Calle 5 #10') && (webPoll.json.jobs || []).some((job) => job.title === 'Comanda A domicilio: Lupita'),
      why(webAccepted),
    );
    await call('POST', `/pos/web/${webKey}/orders`, { ...webBody, code: 'CD34', mode: 'RECOGER' }, null);
    const webSecond = (await call('GET', `/locations/${location.id}/pos/web-orders`)).json.orders?.[0];
    const webRejected = await call('POST', `/pos/web-orders/${webSecond?.id}/reject`);
    const webEmpty = await call('GET', `/locations/${location.id}/pos/web-orders`);
    await call('POST', `/pos/orders/${webOrder?.id}/pay`, { payments: [{ method: 'EFECTIVO', amount: 533 }] });
    check('rechazar un pedido web lo quita de la lista', webSecond?.total === '488.00' && webRejected.status === 200 && webEmpty.json.orders?.length === 0, why(webRejected));

    console.log('\nCarta en línea');
    {
      const held = staffToken;
      staffToken = '';
      const slug = `prueba-pos-${stamp}`;
      const cartaOff = await call('GET', `/carta/public/${slug}`, null, null);
      const cartaOn = await call('PUT', `/locations/${location.id}/pos/carta`, { on: true });
      const carta = await call('GET', `/carta/public/${slug}`, null, null);
      const simple = (carta.json.categories || []).flatMap((category) => category.products).find((product) => !product.soldOut && product.groups.every((group) => group.min === 0));
      const cartaBody = { mode: 'RECOGER', name: 'Rosa', phone: '7751234567', payment: 'Efectivo', lines: [{ productId: simple?.id || 'x', quantity: 2, optionIds: [] }] };
      const cartaNoPhone = await call('POST', `/carta/public/${slug}/orders`, { ...cartaBody, phone: '' }, null);
      const cartaNoAddress = await call('POST', `/carta/public/${slug}/orders`, { ...cartaBody, mode: 'DOMICILIO' }, null);
      const cartaGhost = await call('POST', `/carta/public/${slug}/orders`, { ...cartaBody, lines: [{ productId: 'no-existe', quantity: 1, optionIds: [] }] }, null);
      const cartaSent = await call('POST', `/carta/public/${slug}/orders`, cartaBody, null);
      const cartaList = await call('GET', `/locations/${location.id}/pos/web-orders`);
      const cartaRow = cartaList.json.orders?.find((row) => row.code === cartaSent.json.code);
      await call('POST', `/pos/web-orders/${cartaRow?.id}/reject`);
      // Desde la mesa: el código QR liga el pedido a la mesa y no pide nombre ni teléfono.
      const qrTable = await prisma.posTable.findFirst({ where: { active: true, area: { locationId: location.id, active: true } } });
      const cartaAtTable = await call('GET', `/carta/public/${slug}?mesa=${qrTable?.id}`, null, null);
      const cartaNoTable = await call('POST', `/carta/public/${slug}/orders`, { mode: 'MESA', lines: cartaBody.lines }, null);
      const cartaFromTable = await call('POST', `/carta/public/${slug}/orders`, { mode: 'MESA', tableId: qrTable?.id, lines: cartaBody.lines }, null);
      const tableRow = (await call('GET', `/locations/${location.id}/pos/web-orders`)).json.orders?.find((row) => row.code === cartaFromTable.json.code);
      await call('POST', `/pos/web-orders/${tableRow?.id}/reject`);
      const cartaShut = await call('PUT', `/locations/${location.id}/pos/carta`, { on: false });
      const cartaGone = await call('GET', `/carta/public/${slug}`, null, null);
      staffToken = held;
      check(
        'carta en línea: apagada no existe; encendida muestra el menú de hoy con precios y opciones, el pedido pide nombre, teléfono y dirección si es a domicilio, cobra el precio del menú y llega a Sala a esperar que lo acepten; con el código de una mesa el pedido va a esa mesa sin pedir datos',
        cartaOff.status === 404 && cartaOn.status === 200 && cartaOn.json.on === true && cartaOn.json.url?.endsWith(`/carta/${slug}`) && carta.status === 200 && carta.json.open === true && Boolean(simple) &&
          cartaNoPhone.status === 400 && cartaNoAddress.status === 400 && cartaGhost.status === 409 && cartaSent.status === 201 && cartaSent.json.total === (Number(simple.price) * 2).toFixed(2) &&
          cartaRow?.customerName === 'Rosa' && cartaRow?.total === cartaSent.json.total && cartaRow?.mode === 'RECOGER' && String(cartaRow?.notes || '').includes('7751234567') && cartaShut.json.on === false && cartaGone.status === 404 &&
          cartaAtTable.json.table?.name === qrTable?.name && cartaNoTable.status === 400 && cartaFromTable.status === 201 && tableRow?.mode === 'MESA' && tableRow?.customerName === qrTable?.name,
        `${cartaOff.status} ${why(cartaOn)} ${carta.status} ${carta.json.open} ${cartaNoPhone.status} ${cartaNoAddress.status} ${cartaGhost.status} ${why(cartaSent)} ${JSON.stringify(cartaRow || null).slice(0, 200)} ${cartaGone.status}`,
      );
    }

    console.log('\nAlertas');
    const heldToken = staffToken;
    staffToken = '';
    const alertDay = await call('GET', `/locations/${location.id}/pos/sales`);
    staffToken = heldToken;
    const alertKinds = (alertDay.json.alerts || []).map((alert) => alert.kind);
    const cancelAlert = (alertDay.json.alerts || []).find((alert) => alert.kind === 'CUENTA_CANCELADA');
    check(
      'las alertas del día traen la cuenta cancelada, con quién y por qué, y el pedido web rechazado',
      alertKinds.includes('CUENTA_CANCELADA') && alertKinds.includes('PEDIDO_WEB_RECHAZADO') && Boolean(cancelAlert?.by) && Boolean(cancelAlert?.reason) && Boolean(cancelAlert?.place),
      JSON.stringify(alertDay.json.alerts || alertDay.json).slice(0, 400),
    );

    console.log('\nControl del dinero');
    const tokenForControl = staffToken;
    staffToken = '';
    const openFor = async () => {
      const made = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
      await call('POST', `/pos/orders/${made.json.order?.id}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }] });
      await call('POST', `/pos/orders/${made.json.order?.id}/send`);
      return (await call('GET', `/pos/orders/${made.json.order?.id}`)).json.order;
    };
    const discounted = await openFor();
    const noReason = await call('POST', `/pos/orders/${discounted?.id}/pay`, { discount: 10, payments: [{ method: 'EFECTIVO', amount: Number(discounted?.subtotal) - 10 }] });
    const withReason = await call('POST', `/pos/orders/${discounted?.id}/pay`, { discount: 10, discountReason: 'Platillo tardado', payments: [{ method: 'EFECTIVO', amount: Number(discounted?.subtotal) - 10 }] });
    const gifted = await openFor();
    const giftNoReason = await call('POST', `/pos/orders/${gifted?.id}/pay`, { courtesy: true, payments: [] });
    const gift = await call('POST', `/pos/orders/${gifted?.id}/pay`, { courtesy: true, discountReason: 'Cumpleaños de clienta frecuente', payments: [] });
    const controlAlerts = await call('GET', `/locations/${location.id}/pos/sales`);
    const giftAlert = (controlAlerts.json.alerts || []).find((alert) => alert.kind === 'CORTESIA');
    check(
      'todo descuento pide motivo y guarda quién lo autorizó; una cortesía cierra la cuenta sin cobro y sale en alertas',
      noReason.status === 400 && withReason.status === 200 && Boolean(withReason.json.order?.discountByName) && withReason.json.order?.discountReason === 'Platillo tardado' &&
        giftNoReason.status === 400 && gift.status === 200 && gift.json.order?.status === 'PAGADA' && Number(gift.json.order?.total) === 0 && gift.json.order?.discountKind === 'CORTESIA' &&
        Boolean(giftAlert?.by) && giftAlert?.reason === 'Cumpleaños de clienta frecuente' && (controlAlerts.json.alerts || []).some((alert) => alert.kind === 'DESCUENTO' && alert.reason === 'Platillo tardado'),
      JSON.stringify({ noReason: noReason.status, withReason: withReason.status, by: withReason.json.order?.discountByName, giftNoReason: giftNoReason.status, gift: gift.status, total: gift.json.order?.total, kind: gift.json.order?.discountKind, alert: giftAlert }),
    );
    staffToken = waiterToken;
    const waiterWithdraws = await call('POST', `/locations/${location.id}/pos/cash-moves`, { amount: 50, reason: 'A resguardo' });
    staffToken = bossToken;
    const tooMuch = await call('POST', `/locations/${location.id}/pos/cash-moves`, { amount: 999999, reason: 'Todo' });
    const withdrawn = await call('POST', `/locations/${location.id}/pos/cash-moves`, { amount: 50, reason: 'A resguardo en la oficina' });
    const turnAfterMove = await call('GET', `/locations/${location.id}/pos/turn`);
    const logForBoss = await call('GET', `/locations/${location.id}/pos/log`);
    staffToken = '';
    const dayLog = await call('GET', `/locations/${location.id}/pos/log`);
    const actions = (dayLog.json.entries || []).map((entry) => entry.action);
    staffToken = tokenForControl;
    check(
      'un gerente retira efectivo con motivo y baja lo que debe haber en caja; la bitácora guarda quién hizo cada cosa',
      waiterWithdraws.status === 403 && tooMuch.status === 400 && withdrawn.status === 201 && withdrawn.json.total === '50.00' && withdrawn.json.moves?.[0]?.by === 'Gerente de prueba' &&
        turnAfterMove.json.summary?.cashWithdrawn === '50.00' && logForBoss.status === 403 &&
        ['TURNO_ABIERTO', 'TURNO_CERRADO', 'DESCUENTO', 'CORTESIA', 'RETIRO', 'CAMBIO_PRECIO', 'IMPRESION_CUENTA', 'CAMBIO_MESA', 'CUENTA_ELIMINADA', 'CUENTA_DE_LA_CASA'].every((action) => actions.includes(action)) &&
        (dayLog.json.entries || []).every((entry) => Boolean(entry.by)),
      JSON.stringify({ waiter: waiterWithdraws.status, tooMuch: tooMuch.status, withdrawn: withdrawn.status, total: withdrawn.json.total, summary: turnAfterMove.json.summary?.cashWithdrawn, boss: logForBoss.status, actions: [...new Set(actions)] }),
    );

    console.log('\nEntrega y pasar productos');
    const tokenForRunner = staffToken;
    staffToken = '';
    const runOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
    const runId = runOrder.json.order?.id;
    const runItems = await call('POST', `/pos/orders/${runId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }, { productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${runId}/send`);
    const runAlitas = runItems.json.order?.items?.find((item) => item.productId === alitas.json.product?.id);
    const runCerveza = runItems.json.order?.items?.find((item) => item.productId === cerveza.json.product?.id);
    const readyBefore = await call('GET', `/locations/${location.id}/pos/ready`);
    await call('POST', `/pos/order-items/${runAlitas?.id}/ready`);
    const readyFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const readyOnMap = (readyFloor.json.areas || []).flatMap((item) => item.tables).find((item) => item.order?.id === runId)?.order?.ready;
    const readyList = await call('GET', `/locations/${location.id}/pos/ready`);
    const readyTicket = (readyList.json.tickets || []).find((ticket) => ticket.orderId === runId);
    const passed1 = await call('POST', `/pos/orders/${runId}/delivered`, {});
    const readyAfter = await call('GET', `/locations/${location.id}/pos/ready`);
    const runAfter = await call('GET', `/pos/orders/${runId}`);
    check(
      'lo que cocina marca listo aparece para el mesero con su mesa, y al marcarlo como llevado sale de la lista',
      !(readyBefore.json.tickets || []).some((ticket) => ticket.orderId === runId) && readyOnMap === 1 && readyTicket?.items?.length === 1 && Boolean(readyTicket?.place) &&
        passed1.status === 200 && passed1.json.delivered === 1 && !(readyAfter.json.tickets || []).some((ticket) => ticket.orderId === runId) &&
        runAfter.json.order?.items?.find((item) => item.id === runAlitas?.id)?.status === 'ENTREGADO',
      JSON.stringify({ before: readyBefore.status, map: readyOnMap, ticket: readyTicket?.items?.length, passed: passed1.status, delivered: passed1.json.delivered }),
    );
    const passTable = await call('POST', `/pos/areas/${area.json.area?.id}/tables`, { name: 'Mesa para pasar', seats: 2 });
    const passTableId = passTable.json.table?.id;
    const sameTable = await call('POST', `/pos/orders/${runId}/move-items`, { tableId: tableId0, itemIds: [runCerveza?.id] });
    const strangeItem = await call('POST', `/pos/orders/${runId}/move-items`, { tableId: passTableId, itemIds: ['no-existe'] });
    const passedItems = await call('POST', `/pos/orders/${runId}/move-items`, { tableId: passTableId, itemIds: [runCerveza?.id] });
    const passFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const passTarget = (passFloor.json.areas || []).flatMap((item) => item.tables).find((item) => item.id === passTableId)?.order;
    const passedAgain = await call('POST', `/pos/orders/${runId}/move-items`, { tableId: passTableId, itemIds: [runAlitas?.id] });
    const passLog = await call('GET', `/locations/${location.id}/pos/log`);
    check(
      'pasar productos a otra mesa: abre cuenta si estaba libre, se suman si ya tenía, y queda en la bitácora',
      sameTable.status === 400 && strangeItem.status === 400 && passedItems.status === 200 && passedItems.json.order?.items?.length === 1 && passedItems.json.target?.items?.length === 1 &&
        Boolean(passTarget?.id) && passTarget.id === passedItems.json.target?.id && passedAgain.status === 200 && passedAgain.json.target?.items?.length === 2 && passedAgain.json.target?.id === passTarget.id &&
        Number(passedAgain.json.order?.subtotal) === 0 && (passLog.json.entries || []).some((entry) => entry.action === 'PRODUCTOS_MOVIDOS'),
      JSON.stringify({ same: sameTable.status, strange: strangeItem.status, passed: passedItems.status, left: passedItems.json.order?.items?.length, target: passedItems.json.target?.items?.length, again: passedAgain.status, why: why(passedItems) }),
    );
    // La primera mesa quedó sin productos: se le comanda algo y se junta con la otra.
    await call('POST', `/pos/orders/${runId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${runId}/send`);
    const joinFree = await call('POST', `/pos/orders/${runId}/merge`, { tableId: table2.json.table?.id });
    const joinSame = await call('POST', `/pos/orders/${runId}/merge`, { tableId: tableId0 });
    const joined = await call('POST', `/pos/orders/${runId}/merge`, { tableId: passTableId });
    const joinFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const joinTables = (joinFloor.json.areas || []).flatMap((item) => item.tables);
    const goneOrder = await call('GET', `/pos/orders/${runId}`);
    const joinLog = await call('GET', `/locations/${location.id}/pos/log`);
    check(
      'juntar mesas: todo pasa a la otra cuenta, la mesa queda libre y queda en la bitácora; con una mesa libre no se junta',
      joinSame.status === 400 && joined.status === 200 && joined.json.order?.id === passTarget?.id && joined.json.order?.items?.filter((item) => item.status !== 'CANCELADO').length === 3 &&
        joined.json.order?.guests === 2 && joinTables.find((item) => item.id === tableId0)?.order === null && goneOrder.status === 404 &&
        (joinLog.json.entries || []).some((entry) => entry.action === 'MESAS_JUNTAS'),
      JSON.stringify({ free: joinFree.status, same: joinSame.status, joined: joined.status, items: joined.json.order?.items?.length, guests: joined.json.order?.guests, gone: goneOrder.status, why: why(joined) }),
    );
    await call('POST', `/pos/orders/${passedAgain.json.target?.id}/cancel`, { reason: 'Prueba' });
    await call('PATCH', `/pos/tables/${passTableId}`, { active: false });
    staffToken = tokenForRunner;

    console.log('\nTiempos');
    const tokenForCourses = staffToken;
    staffToken = '';
    const courseOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
    const courseId = courseOrder.json.order?.id;
    const courseItems = await call('POST', `/pos/orders/${courseId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }, { productId: alitas.json.product?.id, quantity: 1, course: 3 }] });
    const lateItem = courseItems.json.order?.items?.find((item) => item.course === 3);
    const toMain = await call('PATCH', `/pos/order-items/${lateItem?.id}`, { course: 2 });
    const noDessert = await call('POST', `/pos/orders/${courseId}/send`, { course: 3 });
    const firstOnly = await call('POST', `/pos/orders/${courseId}/send`, { course: 1 });
    const courseFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const courseOnMap = (courseFloor.json.areas || []).flatMap((item) => item.tables).find((item) => item.order?.id === courseId)?.order;
    const payHeld = await call('POST', `/pos/orders/${courseId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(firstOnly.json.order?.total) }] });
    const mainSent = await call('POST', `/pos/orders/${courseId}/send`, { course: 2 });
    const lockedCourse = await call('PATCH', `/pos/order-items/${lateItem?.id}`, { course: 3 });
    check(
      'tiempos: se manda solo la entrada, el fuerte espera sin poder cobrarse y sale cuando se pide; ya enviado no cambia de tiempo',
      toMain.status === 200 && toMain.json.item?.course === 2 && noDessert.status === 409 && firstOnly.status === 200 && firstOnly.json.sent === 1 &&
        courseOnMap?.unsent === 1 && courseOnMap?.held === 1 && payHeld.status !== 200 && mainSent.status === 200 && mainSent.json.sent === 1 && lockedCourse.status === 409,
      JSON.stringify({ toMain: toMain.status, noDessert: noDessert.status, first: firstOnly.status, sent: firstOnly.json.sent, unsent: courseOnMap?.unsent, held: courseOnMap?.held, payHeld: payHeld.status, main: mainSent.status, locked: lockedCourse.status }),
    );
    await call('POST', `/pos/orders/${courseId}/cancel`, { reason: 'Prueba' });
    staffToken = tokenForCourses;

    console.log('\nReservaciones');
    const tokenForBooking = staffToken;
    staffToken = '';
    const rsvMxNow = new Date(Date.now() - 6 * 60 * 60 * 1000);
    const rsvTodayMx = rsvMxNow.toISOString().slice(0, 10);
    const rsvTomorrowMx = new Date(rsvMxNow.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const rsvPublicPost = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, json: await response.json().catch(() => ({})) }));
    const rsvWebBooking = await rsvPublicPost(`/pos/web/${webKey}/reservations`, { name: 'Clienta de prueba', phone: '775 123 4567', date: rsvTomorrowMx, time: '20:30', guests: 4, notes: 'Cumpleaños' });
    const rsvWebAgain = await rsvPublicPost(`/pos/web/${webKey}/reservations`, { name: 'Clienta de prueba', phone: '7751234567', date: rsvTomorrowMx, time: '20:30', guests: 4 });
    const rsvWebNoPhone = await rsvPublicPost(`/pos/web/${webKey}/reservations`, { name: 'Sin teléfono', date: rsvTomorrowMx, time: '20:30', guests: 2 });
    const rsvWebPast = await rsvPublicPost(`/pos/web/${webKey}/reservations`, { name: 'Ayer', phone: '7751234567', date: '2020-01-01', time: '20:30', guests: 2 });
    const rsvWebBadKey = await rsvPublicPost('/pos/web/llave-inventada/reservations', { name: 'Nadie', phone: '7751234567', date: rsvTomorrowMx, time: '20:30', guests: 2 });
    const rsvBookingList = await call('GET', `/locations/${location.id}/pos/reservations?date=${rsvTomorrowMx}`);
    const rsvPendingBooking = (rsvBookingList.json.pending || []).find((row) => row.id === rsvWebBooking.json.id);
    staffToken = waiterToken;
    const rsvWaiterConfirms = await call('PATCH', `/pos/reservations/${rsvWebBooking.json.id}`, { status: 'CONFIRMADA' });
    const rsvWaiterSees = await call('GET', `/locations/${location.id}/pos/reservations?date=${rsvTomorrowMx}`);
    staffToken = bossToken;
    const rsvConfirmed = await call('PATCH', `/pos/reservations/${rsvWebBooking.json.id}`, { status: 'CONFIRMADA', tableId: tableId0 });
    // Una para hoy, anotada en el punto de venta, lo más tarde posible para que siga vigente.
    const rsvTodayBooking = await call('POST', `/locations/${location.id}/pos/reservations`, { name: 'Mesa de hoy', date: rsvTodayMx, time: '23:59', guests: 2, tableId: tableId0 });
    const rsvBookingFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const rsvReservedTable = (rsvBookingFloor.json.areas || []).flatMap((item) => item.tables).find((item) => item.id === tableId0);
    const rsvArrived = await call('PATCH', `/pos/reservations/${rsvTodayBooking.json.reservation?.id}`, { status: 'LLEGO' });
    const rsvFloorAfterArrival = await call('GET', `/locations/${location.id}/pos/floor`);
    staffToken = tokenForBooking;
    check(
      'reservaciones: la del sitio entra por confirmar con teléfono y sin duplicarse, la confirma un gerente con su mesa, y la de hoy marca la mesa hasta que llegan',
      rsvWebBooking.status === 201 && rsvWebAgain.status === 200 && rsvWebAgain.json.repeated === true && rsvWebNoPhone.status === 400 && rsvWebPast.status === 400 && rsvWebBadKey.status === 404 &&
        rsvPendingBooking?.status === 'PENDIENTE' && rsvPendingBooking?.source === 'WEB' && rsvPendingBooking?.time === '20:30' && rsvPendingBooking?.phone === '7751234567' &&
        rsvWaiterConfirms.status === 403 && rsvWaiterSees.status === 200 && rsvConfirmed.status === 200 && rsvConfirmed.json.reservation?.status === 'CONFIRMADA' && Boolean(rsvConfirmed.json.reservation?.decidedBy) && Boolean(rsvConfirmed.json.reservation?.table) &&
        rsvTodayBooking.status === 201 && rsvTodayBooking.json.reservation?.status === 'CONFIRMADA' && rsvReservedTable?.reservation?.name === 'Mesa de hoy' && rsvReservedTable?.reservation?.time === '23:59' &&
        rsvArrived.status === 200 && (rsvFloorAfterArrival.json.areas || []).flatMap((item) => item.tables).find((item) => item.id === tableId0)?.reservation === null,
      JSON.stringify({ web: rsvWebBooking.status, again: rsvWebAgain.status, noPhone: rsvWebNoPhone.status, past: rsvWebPast.status, badKey: rsvWebBadKey.status, pending: rsvPendingBooking?.status, waiter: rsvWaiterConfirms.status, rsvConfirmed: rsvConfirmed.status, today: rsvTodayBooking.status, reserved: rsvReservedTable?.reservation, rsvArrived: rsvArrived.status, why: why(rsvWebBooking) }),
    );

    console.log('\nPedido desde la mesa');
    const tokenForQr = staffToken;
    staffToken = '';
    const qrPost = (body) => fetch(`${base}/pos/web/${webKey}/orders`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, json: await response.json().catch(() => ({})) }));
    const qrLines = [{ name: 'Alitas BBQ', section: 'Alitas', quantity: 1, unitPrice: 1 }, { name: 'Cerveza clara', section: 'Bebidas', quantity: 2, unitPrice: 45 }];
    const qrNoTable = await qrPost({ code: 'QR0001', mode: 'MESA', tableId: 'no-existe', lines: qrLines });
    const qrSent = await qrPost({ code: 'QR0002', mode: 'MESA', tableId: tableId0, name: 'Lupita', notes: 'Sin picante', lines: qrLines });
    const qrSecond = await qrPost({ code: 'QR0003', mode: 'MESA', tableId: tableId0, lines: qrLines });
    staffToken = waiterToken;
    const qrList = await call('GET', `/locations/${location.id}/pos/web-orders`);
    const qrRow = (qrList.json.orders || []).find((row) => row.code === 'QR0002');
    const qrAccepted = await call('POST', `/pos/web-orders/${qrRow?.id}/accept`);
    const qrAlitas = qrAccepted.json.order?.items?.find((item) => item.name === 'Alitas BBQ');
    const qrMore = await qrPost({ code: 'QR0004', mode: 'MESA', tableId: tableId0, lines: [{ name: 'Cerveza clara', section: 'Bebidas', quantity: 1, unitPrice: 45 }] });
    const qrMoreRow = ((await call('GET', `/locations/${location.id}/pos/web-orders`)).json.orders || []).find((row) => row.code === 'QR0004');
    const qrAdded = await call('POST', `/pos/web-orders/${qrMoreRow?.id}/accept`);
    staffToken = '';
    check(
      'pedido desde la mesa: llega al mesero con el nombre de la mesa, uno a la vez; al aceptarlo se suma a la cuenta de esa mesa y nunca cobra menos que el menú',
      qrNoTable.status === 404 && qrSent.status === 201 && qrSecond.status === 409 && qrRow?.mode === 'MESA' && Boolean(qrRow?.tableName) && qrRow?.guest === 'Lupita' &&
        qrAccepted.status === 201 && qrAccepted.json.order?.tableId === tableId0 && qrAccepted.json.order?.type === 'MESA' && qrAccepted.json.order?.items?.length === 2 &&
        Number(qrAlitas?.unitPrice) >= 100 && String(qrAlitas?.notes || '').includes('Lupita') &&
        qrMore.status === 201 && qrAdded.status === 201 && qrAdded.json.order?.id === qrAccepted.json.order?.id && qrAdded.json.order?.items?.length === 3,
      JSON.stringify({ noTable: qrNoTable.status, sent: qrSent.status, second: qrSecond.status, row: qrRow?.mode, accepted: qrAccepted.status, price: qrAlitas?.unitPrice, menu: alitas.json.product?.price, more: qrMore.status, added: qrAdded.status, items: qrAdded.json.order?.items?.length, why: why(qrAccepted) }),
    );
    await call('POST', `/pos/orders/${qrAccepted.json.order?.id}/cancel`, { reason: 'Prueba' });
    staffToken = tokenForQr;

    console.log('\nReparto de propinas');
    const tokenForTips = staffToken;
    staffToken = '';
    const tipDefault = await call('GET', `/locations/${location.id}/pos/tip-share`);
    const tipBad = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [10, 10] });
    const tipSaved = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [20, 20, 20, 20, 20, 20, 20] });
    const tipReport = await call('GET', `/locations/${location.id}/pos/report`);
    const tipRows = tipReport.json.byWaiter || [];
    staffToken = waiterToken;
    const tipWaiterSets = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [0, 0, 0, 0, 0, 0, 0] });
    const tipMine = await call('GET', `/locations/${location.id}/pos/my-sales`);
    staffToken = tokenForTips;
    check(
      'reparto de propinas: 15% lunes, sábado y domingo y 10% el resto si no se cambia; la administración lo ajusta y el reporte y el mesero ven cuánto toca entregar',
      JSON.stringify(tipDefault.json.days) === JSON.stringify([15, 15, 10, 10, 10, 10, 15]) && tipBad.status === 400 && tipSaved.status === 200 && tipWaiterSets.status === 403 &&
        tipReport.json.tipShare?.percent === 20 && tipRows.length > 0 && tipRows.every((row) => Math.round(Number(row.tipShare) * 100) === Math.round(Number(row.tips) * 20) && Math.round((Number(row.tipShare) + Number(row.tipKeeps)) * 100) === Math.round(Number(row.tips) * 100)) &&
        Math.round(Number(tipReport.json.tipShare?.pool) * 100) === tipRows.reduce((sum, row) => sum + Math.round(Number(row.tipShare) * 100), 0) && tipRows.some((row) => Number(row.tips) > 0) &&
        tipMine.json.tipSharePct === 20 && Math.round(Number(tipMine.json.tipShare) * 100) === Math.round(Number(tipMine.json.tips) * 20),
      JSON.stringify({ days: tipDefault.json.days, bad: tipBad.status, saved: tipSaved.status, waiter: tipWaiterSets.status, share: tipReport.json.tipShare, mine: [tipMine.json.tips, tipMine.json.tipShare, tipMine.json.tipSharePct] }),
    );

    console.log('\nPropinas entregadas');
    const tokenForHand = staffToken;
    staffToken = '';
    const handDay = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const handWho = ((await call('GET', `/locations/${location.id}/pos/report`)).json.byWaiter || []).find((row) => Number(row.tips) > 0);
    staffToken = waiterToken;
    const handByWaiter = await call('PUT', `/locations/${location.id}/pos/tip-handover`, { date: handDay, waiter: handWho?.name, amount: 5 });
    staffToken = bossToken;
    const handSaved = await call('PUT', `/locations/${location.id}/pos/tip-handover`, { date: handDay, waiter: handWho?.name, amount: 7.5 });
    const handLogBoss = await call('GET', `/locations/${location.id}/pos/tip-log`);
    const waiterSalesBoss = await call('GET', `/locations/${location.id}/pos/waiter-sales`);
    staffToken = '';
    const handFixed = await call('PUT', `/locations/${location.id}/pos/tip-handover`, { date: handDay, waiter: handWho?.name, amount: 12 });
    const handReport = await call('GET', `/locations/${location.id}/pos/report`);
    const handRow = (handReport.json.byWaiter || []).find((row) => row.name === handWho?.name);
    const handLog = await call('GET', `/locations/${location.id}/pos/tip-log?from=${handDay}&to=${handDay}`);
    const handLogRow = (handLog.json.rows || []).find((row) => row.waiter === handWho?.name);
    const waiterSales = await call('GET', `/locations/${location.id}/pos/waiter-sales?from=${handDay}&to=${handDay}`);
    const waiterRow = (waiterSales.json.waiters || []).find((row) => row.name === handWho?.name);
    const centsOf = (value) => Math.round(Number(value || 0) * 100);
    const waiterReportCents = (handReport.json.byWaiter || []).reduce((sum, row) => sum + centsOf(row.sales), 0);
    const waiterSalesBad = await call('GET', `/locations/${location.id}/pos/waiter-sales?from=2026-01-01&to=2026-12-31`);
    staffToken = tokenForHand;
    check(
      'propinas entregadas: un gerente anota cuánto dejó cada mesero, se puede corregir, y el registro compara lo entregado con lo que tocaba',
      Boolean(handWho) && handByWaiter.status === 403 && handSaved.status === 200 && handLogBoss.status === 403 && handFixed.status === 200 && Number(handRow?.tipDelivered) === 12 && Boolean(handRow?.tipDeliveredBy) &&
        handLog.status === 200 && Number(handLogRow?.delivered) === 12 && Math.round(Number(handLogRow?.due) * 100) === Math.round(Number(handRow?.tipShare) * 100) &&
        Math.round(Number(handLogRow?.difference) * 100) === Math.round((12 - Number(handRow?.tipShare)) * 100) && Number(handLog.json.totals?.delivered) === 12 && (handLog.json.byWaiter || []).length > 0,
      JSON.stringify({ who: handWho?.name, waiter: handByWaiter.status, saved: handSaved.status, boss: handLogBoss.status, fixed: handFixed.status, row: [handRow?.tipDelivered, handRow?.tipShare], log: handLog.status, logRow: handLogRow, totals: handLog.json.totals }),
    );

    console.log('\nVentas por mesero');
    check(
      'ventas por mesero: entre dos fechas suma lo que vendió cada mesero, sus cuentas, su ticket promedio y sus propinas, con el detalle por día; cuadra con el reporte del día, lleva lo que tocaba entregar y lo entregado, no acepta más de tres meses y con PIN no se ve',
      waiterSalesBoss.status === 403 && waiterSales.status === 200 && Boolean(waiterRow) && centsOf(waiterSales.json.totals?.sales) === waiterReportCents && waiterReportCents > 0 &&
        (waiterSales.json.waiters || []).reduce((sum, row) => sum + centsOf(row.sales), 0) === waiterReportCents && centsOf(waiterRow.sales) === centsOf(handRow?.sales) && waiterRow.orders === handRow?.orders &&
        centsOf(waiterRow.tips) === centsOf(handRow?.tips) && centsOf(waiterRow.tipDue) === centsOf(handRow?.tipShare) && centsOf(waiterRow.tipDelivered) === 1200 && waiterRow.days?.length === 1 && waiterRow.days[0].day === handDay &&
        centsOf(waiterRow.averageTicket) === (waiterRow.orders ? Math.round(centsOf(waiterRow.sales) / waiterRow.orders) : 0) &&
        Math.abs((waiterSales.json.waiters || []).reduce((sum, row) => sum + row.share, 0) - 100) < 0.5 && waiterSalesBad.status === 400,
      JSON.stringify({ pin: waiterSalesBoss.status, st: waiterSales.status, total: waiterSales.json.totals, reporte: waiterReportCents, fila: waiterRow ? { ...waiterRow, days: waiterRow.days?.length } : null, dia: [handRow?.sales, handRow?.orders, handRow?.tips, handRow?.tipShare], largo: waiterSalesBad.status }),
    );

    console.log('\nPunto sobre la venta');
    const savedToken = staffToken;
    staffToken = '';
    const puntoBad = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [3, 3, 3, 3, 3, 3, 3], base: 'OTRA' });
    const puntoSaved = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5], base: 'VENTA' });
    const puntoRead = await call('GET', `/locations/${location.id}/pos/tip-share`);
    const puntoReport = await call('GET', `/locations/${location.id}/pos/report`);
    const puntoRows = puntoReport.json.byWaiter || [];
    const puntoSales = await call('GET', `/locations/${location.id}/pos/waiter-sales?from=${handDay}&to=${handDay}`);
    const puntoLog = await call('GET', `/locations/${location.id}/pos/tip-log?from=${handDay}&to=${handDay}`);
    const puntoOf = (amount) => Math.round(Math.round(Number(amount) * 100) * 2.5 / 100);
    staffToken = waiterToken;
    const puntoMine = await call('GET', `/locations/${location.id}/pos/my-sales`);
    staffToken = '';
    const puntoBack = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [20, 20, 20, 20, 20, 20, 20], base: 'PROPINAS' });
    const puntoKeeps = await call('PUT', `/locations/${location.id}/pos/tip-share`, { days: [20, 20, 20, 20, 20, 20, 20] });
    staffToken = savedToken;
    check(
      'punto sobre la venta: la administración elige si el porcentaje va sobre las propinas o sobre la venta de cada mesero y acepta decimales; sobre la venta, el reporte del día, la vista por mesero, el registro de propinas y el mesero calculan lo mismo, y al guardar sin decir la base se conserva la que estaba',
      puntoBad.status === 400 && puntoSaved.status === 200 && puntoRead.json.base === 'VENTA' && puntoRead.json.days?.[0] === 2.5 &&
        puntoReport.json.tipShare?.base === 'VENTA' && puntoRows.some((row) => Number(row.sales) > 0) && puntoRows.every((row) => centsOf(row.tipShare) === puntoOf(row.sales)) &&
        puntoSales.json.tipBase === 'VENTA' && (puntoSales.json.waiters || []).length > 0 && (puntoSales.json.waiters || []).every((row) => centsOf(row.tipDue) === puntoOf(row.sales)) &&
        centsOf(puntoSales.json.totals?.tipDue) === puntoRows.reduce((sum, row) => sum + centsOf(row.tipShare), 0) &&
        puntoLog.json.tipBase === 'VENTA' && centsOf(puntoLog.json.totals?.due) === centsOf(puntoSales.json.totals?.tipDue) &&
        puntoMine.json.tipShareBase === 'VENTA' && centsOf(puntoMine.json.tipShare) === puntoOf(puntoMine.json.tipShareOn) && centsOf(puntoMine.json.tipShareOn) > 0 &&
        puntoBack.status === 200 && puntoBack.json.base === 'PROPINAS' && puntoKeeps.json.base === 'PROPINAS',
      JSON.stringify({ bad: puntoBad.status, saved: puntoSaved.status, read: puntoRead.json, share: puntoReport.json.tipShare, filas: puntoRows.map((row) => [row.sales, row.tipShare]), mesero: puntoSales.json.totals, log: puntoLog.json.totals, mine: [puntoMine.json.total, puntoMine.json.tipShareOn, puntoMine.json.tipShare, puntoMine.json.tipShareBase], back: puntoBack.json, keeps: puntoKeeps.json }),
    );

    console.log('\nResumen del turno');
    const tokenForDigest = staffToken;
    staffToken = '';
    const hookEmpty = await call('GET', `/locations/${location.id}/pos/summary-webhook`);
    const hookLocal = await call('PUT', `/locations/${location.id}/pos/summary-webhook`, { url: 'http://localhost:5678/webhook/x' });
    const hookPrivate = await call('PUT', `/locations/${location.id}/pos/summary-webhook`, { url: 'https://192.168.1.10/webhook/x' });
    const hookNoTest = await call('POST', `/locations/${location.id}/pos/summary-webhook/test`);
    const hookSaved = await call('PUT', `/locations/${location.id}/pos/summary-webhook`, { url: 'https://n8n.ejemplo-que-no-existe.invalid/webhook/cierre' });
    staffToken = bossToken;
    const hookBoss = await call('PUT', `/locations/${location.id}/pos/summary-webhook`, { url: '' });
    staffToken = '';
    const hookCleared = await call('PUT', `/locations/${location.id}/pos/summary-webhook`, { url: '' });
    staffToken = tokenForDigest;
    check(
      'resumen del turno: la dirección del flujo solo la pone la administración, debe ser https pública y se puede quitar',
      hookEmpty.status === 200 && hookEmpty.json.url === '' && hookLocal.status === 400 && hookPrivate.status === 400 && hookNoTest.status === 400 &&
        hookSaved.status === 200 && hookSaved.json.url.startsWith('https://n8n.') && hookBoss.status === 403 && hookCleared.status === 200 && hookCleared.json.url === '',
      JSON.stringify({ empty: hookEmpty.status, local: hookLocal.status, private: hookPrivate.status, noTest: hookNoTest.status, saved: hookSaved.status, boss: hookBoss.status, cleared: hookCleared.status }),
    );

    console.log('\nIngreso a caja');
    const tokenForDeposit = staffToken;
    staffToken = '';
    const depositBefore = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    staffToken = waiterToken;
    const depositWaiter = await call('POST', `/locations/${location.id}/pos/cash-moves`, { kind: 'INGRESO', amount: 120, reason: 'Cambio' });
    staffToken = bossToken;
    const depositNoReason = await call('POST', `/locations/${location.id}/pos/cash-moves`, { kind: 'INGRESO', amount: 120, reason: '' });
    const deposited = await call('POST', `/locations/${location.id}/pos/cash-moves`, { kind: 'INGRESO', amount: 120, reason: 'Cambio que trajo la dueña' });
    staffToken = '';
    const depositAfter = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const depositLog = await call('GET', `/locations/${location.id}/pos/log`);
    staffToken = tokenForDeposit;
    check(
      'ingreso a caja: un gerente mete efectivo con su motivo, sube lo que debe haber en caja sin contar como venta, y queda en la bitácora',
      depositWaiter.status === 403 && depositNoReason.status === 400 && deposited.status === 201 && deposited.json.added === '120.00' && deposited.json.moves?.[0]?.kind === 'INGRESO' &&
        Math.round((Number(depositAfter?.expectedCash) - Number(depositBefore?.expectedCash)) * 100) === 12000 && depositAfter?.sales === depositBefore?.sales && depositAfter?.cashWithdrawn === depositBefore?.cashWithdrawn &&
        (depositLog.json.entries || []).some((entry) => entry.action === 'INGRESO_CAJA'),
      JSON.stringify({ waiter: depositWaiter.status, noReason: depositNoReason.status, deposited: deposited.status, added: deposited.json.added, before: depositBefore?.expectedCash, after: depositAfter?.expectedCash }),
    );

    console.log('\nDescuento antes de cobrar');
    const tokenForEarly = staffToken;
    staffToken = waiterToken;
    const earlyOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
    const earlyId = earlyOrder.json.order?.id;
    await call('POST', `/pos/orders/${earlyId}/items`, { items: [{ productId: alitas.json.product?.id, quantity: 1 }, { productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${earlyId}/send`);
    const earlyFull = (await call('GET', `/pos/orders/${earlyId}`)).json.order;
    const earlyWaiter = await call('POST', `/pos/orders/${earlyId}/discount`, { discount: 30, discountReason: 'Porque sí' });
    staffToken = bossToken;
    const earlyNoReason = await call('POST', `/pos/orders/${earlyId}/discount`, { discount: 30 });
    const earlyTooMuch = await call('POST', `/pos/orders/${earlyId}/discount`, { discount: 999999, discountReason: 'Todo' });
    const earlySet = await call('POST', `/pos/orders/${earlyId}/discount`, { discount: 30, discountReason: 'Tardó el platillo' });
    await call('POST', `/pos/orders/${earlyId}/print-bill`);
    const earlyAfterPrint = await call('POST', `/pos/orders/${earlyId}/discount`, { discount: 50, discountReason: 'Ya impresa' });
    const earlyGiftAfterPrint = await call('POST', `/pos/orders/${earlyId}/pay`, { courtesy: true, discountReason: 'Ya impresa', payments: [] });
    const earlyPrinted = (await call('GET', `/pos/orders/${earlyId}`)).json.order;
    const earlyByItem = await call('POST', `/pos/orders/${earlyId}/pay-items`, { items: [{ itemId: earlyFull?.items?.[0]?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: 1 }] });
    staffToken = waiterToken;
    const earlyWrong = await call('POST', `/pos/orders/${earlyId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(earlyFull?.total) }] });
    const earlyPaid = await call('POST', `/pos/orders/${earlyId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(earlyFull?.total) - 30 }] });
    staffToken = '';
    const earlyOther = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
    await call('POST', `/pos/orders/${earlyOther.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${earlyOther.json.order?.id}/send`);
    const earlyPut = await call('POST', `/pos/orders/${earlyOther.json.order?.id}/discount`, { discount: 5, discountReason: 'Prueba' });
    const earlyCleared = await call('POST', `/pos/orders/${earlyOther.json.order?.id}/discount`, { discount: 0 });
    await call('POST', `/pos/orders/${earlyOther.json.order?.id}/cancel`, { reason: 'Prueba' });
    staffToken = tokenForEarly;
    check(
      'descuento antes de cobrar: lo pone un gerente con su motivo, la cuenta ya sale con el total rebajado, el mesero la cobra así sin poder cambiarlo, y se puede quitar; ya impresa la cuenta no admite descuento ni cortesía',
      earlyWaiter.status === 403 && earlyNoReason.status === 400 && earlyTooMuch.status === 400 && earlySet.status === 200 &&
        Math.round(Number(earlySet.json.order?.total) * 100) === Math.round((Number(earlyFull?.total) - 30) * 100) && earlySet.json.order?.discountReason === 'Tardó el platillo' && Boolean(earlySet.json.order?.discountByName) &&
        earlyAfterPrint.status === 409 && earlyGiftAfterPrint.status === 409 && earlyPrinted?.billPrinted === true && Number(earlyPrinted?.discount) === 30 &&
        earlyByItem.status === 409 && earlyWrong.status === 400 && earlyPaid.status === 200 && Number(earlyPaid.json.order?.discount) === 30 && earlyPaid.json.order?.discountReason === 'Tardó el platillo' && earlyPaid.json.order?.status === 'PAGADA' &&
        earlyPut.status === 200 && earlyCleared.status === 200 && Number(earlyCleared.json.order?.discount) === 0 && earlyCleared.json.order?.discountByName === null,
      JSON.stringify({ waiter: earlyWaiter.status, noReason: earlyNoReason.status, tooMuch: earlyTooMuch.status, set: earlySet.status, total: [earlyFull?.total, earlySet.json.order?.total], byItem: earlyByItem.status, wrong: earlyWrong.status, paid: earlyPaid.status, why: why(earlyPaid), cleared: earlyCleared.status }),
    );

    console.log('\nTurno de un día anterior');
    const tokenForStale = staffToken;
    staffToken = '';
    const staleOrder = await call('POST', `/locations/${location.id}/pos/orders`, { tableId: tableId0 });
    await call('POST', `/pos/orders/${staleOrder.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${staleOrder.json.order?.id}/send`);
    const staleTurnRow = await prisma.posTurn.findFirst({ where: { locationId: location.id, closedAt: null } });
    await prisma.posTurn.update({ where: { id: staleTurnRow.id }, data: { openedAt: new Date(Date.now() - 30 * 60 * 60 * 1000) } });
    const staleState = await call('GET', `/locations/${location.id}/pos/turn`);
    const staleNew = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'No debe abrir' });
    const staleAdd = await call('POST', `/pos/orders/${staleOrder.json.order?.id}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${staleOrder.json.order?.id}/send`);
    const staleDue = (await call('GET', `/pos/orders/${staleOrder.json.order?.id}`)).json.order;
    const stalePay = await call('POST', `/pos/orders/${staleOrder.json.order?.id}/pay`, { payments: [{ method: 'TARJETA', amount: Number(staleDue?.total) }] });
    await prisma.posTurn.update({ where: { id: staleTurnRow.id }, data: { openedAt: staleTurnRow.openedAt } });
    const freshAgain = await call('GET', `/locations/${location.id}/pos/turn`);
    const cutList = await call('GET', `/locations/${location.id}/pos/turns`);
    staffToken = bossToken;
    const cutListBoss = await call('GET', `/locations/${location.id}/pos/turns`);
    staffToken = '';
    const cutFirst = (cutList.json.turns || [])[0];
    const cutCounted = Math.max(0, Number(cutFirst?.expectedCash || 0)) + 15;
    const cutFixed = await call('PATCH', `/locations/${location.id}/pos/turns/${cutFirst?.id}`, { countedCash: cutCounted, notes: 'Se contó mal' });
    const cutFixBad = await call('PATCH', `/locations/${location.id}/pos/turns/${cutFirst?.id}`, { countedCash: -5 });
    staffToken = bossToken;
    const cutFixBoss = await call('PATCH', `/locations/${location.id}/pos/turns/${cutFirst?.id}`, { countedCash: 1 });
    staffToken = '';
    const cutLog = await call('GET', `/locations/${location.id}/pos/log`);
    check(
      'un corte cerrado se corrige: cambia lo contado y la nota, recalcula la diferencia sin mover lo vendido, queda en la bitácora y solo lo hace la administración',
      cutFixed.status === 200 && cutFixed.json.turn?.difference === (cutCounted - Number(cutFirst?.expectedCash || 0)).toFixed(2) && cutFixed.json.turn?.notes === 'Se contó mal' && cutFixed.json.turn?.expectedCash === cutFirst?.expectedCash &&
        cutFixed.json.turn?.summary?.sales === cutFirst?.summary?.sales && cutFixBad.status === 400 && cutFixBoss.status === 403 && (cutLog.json.entries || []).some((entry) => entry.action === 'CORTE_CORREGIDO'),
      JSON.stringify({ fix: cutFixed.status, why: why(cutFixed), diff: cutFixed.json.turn?.difference, bad: cutFixBad.status, boss: cutFixBoss.status }),
    );
    staffToken = tokenForStale;
    check(
      'con el turno de un día anterior no se abren cuentas nuevas, pero sí se cobra lo abierto para poder cerrarlo; cada turno cerrado queda como un corte en el historial',
      staleState.json.turn?.stale === true && staleNew.status === 409 && staleAdd.status === 201 && stalePay.status === 200 && freshAgain.json.turn?.stale === false &&
        cutList.status === 200 && (cutList.json.turns || []).length >= 1 && cutList.json.turns[0].summary !== null && cutList.json.turns[0].difference !== null && Boolean(cutList.json.turns[0].closedAt) && cutListBoss.status === 403,
      JSON.stringify({ stale: staleState.json.turn?.stale, newOrder: staleNew.status, add: staleAdd.status, pay: stalePay.status, why: why(stalePay), fresh: freshAgain.json.turn?.stale }),
    );

    console.log('\nReportes');
    const tokenForReport = staffToken;
    staffToken = bossToken;
    const reportForBoss = await call('GET', `/locations/${location.id}/pos/report`);
    staffToken = '';
    const report = await call('GET', `/locations/${location.id}/pos/report`);
    const reportSales = await call('GET', `/locations/${location.id}/pos/sales`);
    staffToken = tokenForReport;
    const rep = report.json;
    check(
      'el reporte del día cuadra con las ventas, compara con la semana pasada, reparte por hora y por mesero y mide a cocina',
      reportForBoss.status === 403 && report.status === 200 && Number(rep.summary?.total) > 0 && Math.round(Number(rep.summary?.total) * 100) === Math.round(Number(reportSales.json.summary?.total) * 100) &&
        rep.summary?.orders === reportSales.json.summary?.sales && rep.lastWeek?.change === null &&
        Math.round((rep.byHour || []).reduce((sum, slot) => sum + Number(slot.total), 0) * 100) === Math.round(Number(rep.summary?.total) * 100) &&
        (rep.byWaiter || []).length > 0 && (rep.byWaiter || []).every((row) => typeof row.cancelled === 'number') &&
        (rep.kitchen?.byStation || []).some((station) => station.items > 0 && station.averageMinutes !== null) && rep.kitchen?.delivered >= 1,
      JSON.stringify({ boss: reportForBoss.status, status: report.status, total: rep.summary?.total, sales: reportSales.json.summary?.total, orders: rep.summary?.orders, salesCount: reportSales.json.summary?.sales, hours: (rep.byHour || []).length, waiters: (rep.byWaiter || []).length, stations: rep.kitchen?.byStation, delivered: rep.kitchen?.delivered }).slice(0, 500),
    );

    console.log('\nTurno con ventas');
    const tokenAtEnd = staffToken;
    staffToken = '';
    const turnNow = await call('GET', `/locations/${location.id}/pos/turn`);
    const sum = turnNow.json.summary || {};
    const pending = await call('GET', `/locations/${location.id}/pos/floor`);
    const stillOpen = (pending.json.areas || []).flatMap((item) => item.tables).filter((table) => table.order).length + (pending.json.ordersWithoutTable || []).length;
    const closeBusy = stillOpen ? await call('POST', `/locations/${location.id}/pos/turn/close`, { countedCash: 0 }) : null;
    staffToken = tokenAtEnd;
    check(
      'el turno suma lo cobrado y calcula el efectivo esperado: fondo más efectivo e ingresos, menos gastos y retiros de caja',
      Number(sum.sales) > 0 && Number(sum.cash) > 0 &&
        Math.round(Number(sum.expectedCash) * 100) === Math.round((500 + Number(sum.cash) + Number(sum.cashAdded) - Number(sum.cashExpenses) - Number(sum.cashWithdrawn)) * 100) && Number(sum.cashAdded) === 120 &&
        sum.openOrders === stillOpen && (!closeBusy || closeBusy.status === 409),
      JSON.stringify(sum).slice(0, 300),
    );

    console.log('\nSobres y préstamos a la caja');
    const tokenForLoans = staffToken;
    staffToken = '';
    const envNew = await call('POST', `/locations/${location.id}/pos/envelopes`, { name: 'Ahorro prueba' });
    const envTwice = await call('POST', `/locations/${location.id}/pos/envelopes`, { name: 'ahorro prueba' });
    const envId = envNew.json.envelopes?.[0]?.id;
    const envIn = await call('POST', `/locations/${location.id}/pos/envelopes/${envId}/moves`, { kind: 'ABONO', amount: 1000, note: 'Ahorro de la semana' });
    const envTooMuch = await call('POST', `/locations/${location.id}/pos/envelopes/${envId}/moves`, { kind: 'RETIRO', amount: 5000, note: 'No alcanza' });
    const envOut = await call('POST', `/locations/${location.id}/pos/envelopes/${envId}/moves`, { kind: 'RETIRO', amount: 100, note: 'Pago del gas' });
    const envMoves = await call('GET', `/locations/${location.id}/pos/envelopes/${envId}/moves`);
    staffToken = waiterToken;
    const envWaiter = await call('GET', `/locations/${location.id}/pos/envelopes`);
    staffToken = bossToken;
    const envBoss = await call('GET', `/locations/${location.id}/pos/envelopes`);
    const envBossNew = await call('POST', `/locations/${location.id}/pos/envelopes`, { name: 'No debe crearse' });
    staffToken = '';
    check(
      'sobres: la administración crea un sobre con su concepto, abona y retira con motivo sin pasarse del saldo, y ve los movimientos; quien hace el corte solo ve los nombres',
      envNew.status === 201 && envTwice.status === 409 && envIn.json.envelopes?.[0]?.saved === '1000.00' && envTooMuch.status === 400 && envOut.json.envelopes?.[0]?.saved === '900.00' && envOut.json.total === '900.00' &&
        (envMoves.json.moves || []).length === 2 && envMoves.json.moves.some((move) => move.kind === 'RETIRO' && move.note === 'Pago del gas' && move.amount === '100.00') &&
        envWaiter.status === 403 && envBoss.status === 200 && envBoss.json.canManage === false && envBoss.json.envelopes?.[0]?.saved === null && envBossNew.status === 403,
      JSON.stringify({ created: envNew.status, why: why(envNew), twice: envTwice.status, saved: envOut.json.envelopes?.[0]?.saved, moves: (envMoves.json.moves || []).length, waiter: envWaiter.status, boss: envBoss.status, bossNew: envBossNew.status }),
    );

    // Meta con fecha de pago: cuánto guardar al día y el abono que sale de la caja.
    const planToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const planDue = new Date(new Date(`${planToday}T00:00:00.000Z`).getTime() + 2 * 86400000).toISOString().slice(0, 10);
    const planTurn = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const planNew = await call('POST', `/locations/${location.id}/pos/envelopes`, { name: 'Renta prueba', target: 3000, dueDate: planDue });
    const planRow = (planNew.json.envelopes || []).find((item) => item.name === 'Renta prueba');
    const planPaid = await call('POST', `/locations/${location.id}/pos/envelopes/${planRow?.id}/moves`, { kind: 'ABONO', amount: 100, note: 'Ahorro del día', fromCash: true });
    const planAfter = (planPaid.json.envelopes || []).find((item) => item.name === 'Renta prueba');
    const planTurnAfter = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const planOutCash = await call('POST', `/locations/${location.id}/pos/envelopes/${planRow?.id}/moves`, { kind: 'RETIRO', amount: 10, note: 'No aplica', fromCash: true });
    const planGoal = await call('PATCH', `/locations/${location.id}/pos/envelopes/${planRow?.id}`, { target: 6000, dueDay: 15 });
    const planMonthly = (planGoal.json.envelopes || []).find((item) => item.name === 'Renta prueba');
    check(
      'sobres con meta: calcula cuánto guardar al día para llegar a la fecha de pago, el abono de hoy puede salir de la caja como retiro, y la meta se cambia a un día fijo de cada mes',
      planNew.status === 201 && planRow?.due === planDue && planRow?.daysLeft === 3 && planRow?.daily === '1000.00' && planRow?.dueToday === '1000.00' && planNew.json.dailyTotal === '1000.00' &&
        planPaid.status === 201 && planAfter?.saved === '100.00' && planAfter?.daily === '1000.00' && planAfter?.dueToday === '900.00' && planAfter?.remaining === '2900.00' &&
        Math.round((Number(planTurnAfter?.cashWithdrawn) - Number(planTurn?.cashWithdrawn)) * 100) === 10000 && Math.round((Number(planTurn?.expectedCash) - Number(planTurnAfter?.expectedCash)) * 100) === 10000 &&
        planOutCash.status === 400 && planGoal.status === 200 && planMonthly?.monthly === true && planMonthly?.dueDay === 15 && planMonthly?.target === '6000.00' && Number(planMonthly?.daily) > 0,
      JSON.stringify({ created: planNew.status, why: why(planNew), row: planRow, paid: planPaid.status, whyPaid: why(planPaid), after: planAfter, goal: planGoal.status }).slice(0, 600),
    );
    const fundCashBefore = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const fundCash = await call('POST', `/locations/${location.id}/pos/envelopes-fund`, { moves: [{ envelopeId: planRow?.id, amount: 50 }], note: 'Fondeo con la caja', fromCash: true });
    const fundCashAfter = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const fundCashTooMuch = await call('POST', `/locations/${location.id}/pos/envelopes-fund`, { moves: [{ envelopeId: planRow?.id, amount: 99999999 }], note: 'No alcanza', fromCash: true });
    check(
      'abonar a varios sobres con la caja del día: queda como retiro del turno, baja lo que debe haber en caja y sube el sobre, sin pasarse de lo que hay',
      fundCash.status === 201 && Math.round((Number(fundCashBefore?.expectedCash) - Number(fundCashAfter?.expectedCash)) * 100) === 5000 && fundCashTooMuch.status === 400,
      JSON.stringify({ status: fundCash.status, why: why(fundCash), caja: [fundCashBefore?.expectedCash, fundCashAfter?.expectedCash], demas: fundCashTooMuch.status }),
    );

    const loanBefore = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const loanNoSource = await call('POST', `/locations/${location.id}/pos/cash-moves`, { kind: 'RETIRO', amount: 10, reason: 'No es préstamo', lender: 'Alguien' });
    const loanIn = await call('POST', `/locations/${location.id}/pos/cash-moves`, { kind: 'INGRESO', amount: 300, reason: 'Para pagar al proveedor', envelopeId: envId });
    const loanList = await call('GET', `/locations/${location.id}/pos/loans`);
    const loanId = loanList.json.pending?.[0]?.id;
    const envAfterLoan = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.[0]?.saved;
    const loanPart = await call('POST', `/locations/${location.id}/pos/loans/${loanId}/pay`, { amount: 100, fromCash: true });
    const loanOver = await call('POST', `/locations/${location.id}/pos/loans/${loanId}/pay`, { amount: 500, fromCash: true });
    const envAfterPay = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.[0]?.saved;
    const loanMid = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const loanRest = await call('POST', `/locations/${location.id}/pos/loans/${loanId}/pay`, { amount: 200, fromCash: false });
    const loanAgain = await call('POST', `/locations/${location.id}/pos/loans/${loanId}/pay`, { amount: 1, fromCash: false });
    staffToken = waiterToken;
    const loanWaiter = await call('GET', `/locations/${location.id}/pos/loans`);
    staffToken = '';
    check(
      'préstamo a la caja: un ingreso que sale de un sobre baja el sobre y queda como deuda; se paga en partes, de la caja (regresa al sobre y cuenta como retiro) o por fuera, y no se paga de más',
      loanNoSource.status === 400 && loanIn.status === 201 && loanList.json.owed === '300.00' && loanList.json.pending?.[0]?.lender === 'Sobre Ahorro prueba' && envAfterLoan === '600.00' &&
        loanPart.status === 200 && loanPart.json.owed === '200.00' && loanOver.status === 400 && envAfterPay === '700.00' &&
        Math.round((Number(loanMid?.expectedCash) - Number(loanBefore?.expectedCash)) * 100) === 20000 && Math.round((Number(loanMid?.cashWithdrawn) - Number(loanBefore?.cashWithdrawn)) * 100) === 10000 &&
        loanRest.status === 200 && loanRest.json.owed === '0.00' && loanRest.json.pending?.length === 0 && loanRest.json.settled?.[0]?.payments?.length === 2 && loanAgain.status === 409 && loanWaiter.status === 403,
      JSON.stringify({ noSource: loanNoSource.status, in: loanIn.status, why: why(loanIn), owed: loanList.json.owed, env: [envAfterLoan, envAfterPay], part: loanPart.status, over: loanOver.status, rest: loanRest.status, again: loanAgain.status, waiter: loanWaiter.status }),
    );

    // Se paga de la caja más de lo que hay: el corte lo anota como préstamo y queda en cero.
    const shortBy = Number(loanMid?.expectedCash) + 50;
    const shortExpense = await call('POST', `/locations/${location.id}/pos/cash-expenses`, { concept: 'Pago grande al proveedor', amount: shortBy });
    const shortTurn = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const shortClose = await call('POST', `/locations/${location.id}/pos/turn/close`, { countedCash: 0, carryOpen: true, lender: 'La dueña' });
    const shortJobs = await agent('/pos/agent/poll', {}, agentKey);
    await Promise.all((shortJobs.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey)));
    const shortLoans = await call('GET', `/locations/${location.id}/pos/loans`);
    const shortReopen = await call('POST', `/locations/${location.id}/pos/turn/open`, { openingCash: 100 });
    staffToken = tokenForLoans;
    check(
      'corte en negativo: lo que se pagó de más de la caja queda como préstamo de quien lo puso, el corte se compara contra cero y la deuda sigue viva en el turno siguiente',
      shortExpense.status < 300 && shortTurn?.expectedCash === '-50.00' && shortClose.status === 200 && shortClose.json.turn?.expectedCash === '0.00' && shortClose.json.turn?.difference === '0.00' &&
        shortLoans.json.owed === '50.00' && shortLoans.json.pending?.[0]?.lender === 'La dueña' && shortReopen.status === 201,
      JSON.stringify({ expense: shortExpense.status, why: why(shortExpense), expected: shortTurn?.expectedCash, close: shortClose.status, whyClose: why(shortClose), turn: shortClose.json.turn?.expectedCash, owed: shortLoans.json.owed, reopen: shortReopen.status }),
    );

    console.log('\nSaldo de tarjeta');
    const tokenForCard = staffToken;
    staffToken = '';
    const cardStart = await call('GET', `/locations/${location.id}/pos/card-balance`);
    const cardBad = await call('POST', `/locations/${location.id}/pos/card-expenses`, { concept: '', amount: 10 });
    const cardSpend = await call('POST', `/locations/${location.id}/pos/card-expenses`, { concept: 'Pedido de Sams', amount: 25.5 });
    const cardTurn = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const cardGone = await call('DELETE', `/locations/${location.id}/pos/card-expenses/${cardSpend.json.expenses?.[0]?.id}`);
    const cardDepBefore = (await call('GET', `/locations/${location.id}/pos/card-balance`)).json;
    const cardDep = await call('POST', `/locations/${location.id}/pos/card-deposits`, { concept: 'Depósito para la renta', amount: 5000 });
    const cardDepTurn = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const cardDepMoves = await call('GET', `/locations/${location.id}/pos/cash-moves`);
    const cardDepGone = await call('DELETE', `/locations/${location.id}/pos/card-deposits/${cardDep.json.deposits?.[0]?.id}`);
    // El depósito también puede ser efectivo que salió de la caja del día o de un sobre.
    const cardEnvBefore = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    const cardFromCash = await call('POST', `/locations/${location.id}/pos/card-deposits`, { concept: 'Venta del día al banco', amount: 40, from: 'CAJA' });
    const cardCashTurn = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const cardFromEnv = await call('POST', `/locations/${location.id}/pos/card-deposits`, { concept: 'Para la renta', amount: 150, from: 'SOBRE', envelopeId: envId });
    const cardEnvAfter = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    const cardNoEnv = await call('POST', `/locations/${location.id}/pos/card-deposits`, { concept: 'Sin sobre', amount: 10, from: 'SOBRE' });
    const cardTooMuch = await call('POST', `/locations/${location.id}/pos/card-deposits`, { concept: 'No alcanza', amount: 999999, from: 'CAJA' });
    const cardSources = cardFromEnv.json.deposits || [];
    await call('DELETE', `/locations/${location.id}/pos/card-deposits/${cardSources.find((item) => item.from === 'CAJA')?.id}`);
    const cardEnvUndo = await call('DELETE', `/locations/${location.id}/pos/card-deposits/${cardSources.find((item) => item.from === 'SOBRE')?.id}`);
    const cardCashBack = (await call('GET', `/locations/${location.id}/pos/turn`)).json.summary;
    const cardEnvBack = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    check(
      'depósito a la cuenta con origen: si sale de la caja del día cuenta como retiro, si sale de un sobre baja el sobre, y al quitarlo el dinero regresa a donde estaba',
      cardFromCash.status === 201 && cardCashTurn?.expectedCash === '60.00' && cardFromEnv.status === 201 && cardFromEnv.json.deposited === '190.00' && Math.round((Number(cardEnvBefore) - Number(cardEnvAfter)) * 100) === 15000 &&
        cardSources.some((item) => item.from === 'SOBRE' && item.envelope === 'Ahorro prueba') && cardNoEnv.status === 400 && cardTooMuch.status === 400 &&
        cardEnvUndo.status === 200 && cardEnvUndo.json.deposited === '0.00' && cardCashBack?.expectedCash === '100.00' && cardEnvBack === cardEnvBefore,
      JSON.stringify({ cash: cardFromCash.status, why: why(cardFromCash), turn: cardCashTurn?.expectedCash, env: cardFromEnv.status, whyEnv: why(cardFromEnv), saved: [cardEnvBefore, cardEnvAfter, cardEnvBack], noEnv: cardNoEnv.status, tooMuch: cardTooMuch.status, undo: cardEnvUndo.status, back: cardCashBack?.expectedCash }),
    );
    check(
      'depósito a la cuenta: el dinero que depositan para pagar algo sube lo disponible en tarjeta sin ser venta, no toca la caja del turno y se puede quitar',
      cardDep.status === 201 && cardDep.json.deposited === '5000.00' && Math.round((Number(cardDep.json.balance) - Number(cardDepBefore.balance)) * 100) === 500000 && cardDep.json.sales === cardDepBefore.sales &&
        cardDepTurn?.expectedCash === '100.00' && !(cardDepMoves.json.moves || []).some((move) => move.reason === 'Depósito para la renta') && cardDepGone.status === 200 && cardDepGone.json.deposited === '0.00',
      JSON.stringify({ dep: cardDep.status, why: why(cardDep), deposited: cardDep.json.deposited, turn: cardDepTurn?.expectedCash, gone: cardDepGone.status }),
    );
    const cardFee = await call('PUT', `/locations/${location.id}/pos/card-fee`, { percent: 2.842 });
    const cardFeeBad = await call('PUT', `/locations/${location.id}/pos/card-fee`, { percent: 50 });
    const cardOld = await call('GET', `/locations/${location.id}/pos/card-balance?month=2020-01`);
    staffToken = bossToken;
    const cardBoss = await call('GET', `/locations/${location.id}/pos/card-balance`);
    staffToken = tokenForCard;
    check(
      'saldo de tarjeta: suma lo cobrado con tarjeta en el mes, le resta la comisión del banco y los gastos pagados con tarjeta sin tocar la caja, empieza de cero cada mes y solo lo ve la administración',
      cardStart.status === 200 && Number(cardStart.json.sales) > 0 && cardStart.json.spent === '0.00' && cardStart.json.balance === cardStart.json.sales && cardBad.status === 400 &&
        cardSpend.status === 201 && cardSpend.json.spent === '25.50' && Math.round((Number(cardSpend.json.sales) - Number(cardSpend.json.balance)) * 100) === 2550 && cardSpend.json.expenses?.[0]?.concept === 'Pedido de Sams' &&
        cardTurn?.expectedCash === '100.00' && cardGone.status === 200 && cardGone.json.spent === '0.00' && cardOld.json.sales === '0.00' && cardOld.json.balance === '0.00' && cardBoss.status === 403 &&
        cardFee.status === 200 && cardFee.json.feePct === 2.842 && Number(cardFee.json.fee) > 0 && Math.abs(Number(cardFee.json.fee) - (Number(cardFee.json.sales) + Number(cardFee.json.tips)) * 0.02842) < 0.05 &&
        Math.round((Number(cardFee.json.sales) - Number(cardFee.json.fee) - Number(cardFee.json.balance)) * 100) === 0 && cardFeeBad.status === 400,
      JSON.stringify({ start: cardStart.status, why: why(cardStart), sales: cardStart.json.sales, spend: cardSpend.status, spent: cardSpend.json.spent, turn: cardTurn?.expectedCash, gone: cardGone.status, old: cardOld.json.sales, boss: cardBoss.status }),
    );

    console.log('\nAbonos y cuenta parcial');
    const tokenForAbono = staffToken;
    staffToken = '';
    const depOrder = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Abona' });
    const depId = depOrder.json.order?.id;
    await call('POST', `/pos/orders/${depId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 3 }] });
    await call('POST', `/pos/orders/${depId}/send`);
    const depFull = (await call('GET', `/pos/orders/${depId}`)).json.order;
    const depTotal = Number(depFull?.total);
    const depItem = depFull?.items?.[0];
    const drainBills = async () => {
      const polled = await agent('/pos/agent/poll', {}, agentKey);
      const jobs = polled.json.jobs || [];
      await Promise.all(jobs.map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey)));
      return jobs.filter((job) => job.title.startsWith('Cuenta')).map((job) => `${job.title}\n${ticketText(job)}`).join('\n');
    };
    await drainBills();
    const partPrint = await call('POST', `/pos/orders/${depId}/print-bill`, { items: [{ itemId: depItem?.id, quantity: 1 }] });
    const partText = await drainBills();
    const partTooMany = await call('POST', `/pos/orders/${depId}/print-bill`, { items: [{ itemId: depItem?.id, quantity: 4 }] });
    const afterPart = (await call('GET', `/pos/orders/${depId}`)).json.order;
    const depAll = await call('POST', `/pos/orders/${depId}/deposit`, { payments: [{ method: 'TRANSFERENCIA', amount: depTotal }] });
    const dep = await call('POST', `/pos/orders/${depId}/deposit`, { payments: [{ method: 'TRANSFERENCIA', amount: 10 }] });
    const fullPrint = await call('POST', `/pos/orders/${depId}/print-bill`);
    const fullText = await drainBills();
    const depByItem = await call('POST', `/pos/orders/${depId}/pay-items`, { items: [{ itemId: depItem?.id, quantity: 3 }], payments: [{ method: 'TRANSFERENCIA', amount: depTotal }] });
    const depWrong = await call('POST', `/pos/orders/${depId}/pay`, { payments: [{ method: 'TRANSFERENCIA', amount: depTotal }] });
    const depRest = await call('POST', `/pos/orders/${depId}/pay`, { payments: [{ method: 'TRANSFERENCIA', amount: depTotal - 10 }] });
    staffToken = tokenForAbono;
    const abonoCents = (value) => Math.round(Number(value) * 100);
    check(
      'abonos y cuenta parcial: se imprime una cuenta solo con los productos elegidos sin tocar la mesa; un abono deja la cuenta abierta y debiendo menos, la cuenta impresa dice lo pagado y lo que resta, y al final se cobra solo el resto',
      partPrint.status === 201 && partText.includes('cuenta parcial') && partTooMany.status === 400 && afterPart?.billPrinted === false && afterPart?.status === 'ABIERTA' &&
        depAll.status === 400 && dep.status === 201 && abonoCents(dep.json.order?.due) === abonoCents(depTotal) - 1000 && abonoCents(dep.json.order?.paid) === 1000 && dep.json.order?.status === 'ABIERTA' &&
        fullPrint.status === 201 && fullText.includes('Pagado') && fullText.includes('Resta') && depByItem.status === 409 && depWrong.status === 400 &&
        depRest.status === 200 && depRest.json.order?.status === 'PAGADA' && abonoCents(depRest.json.order?.total) === abonoCents(depTotal),
      JSON.stringify({ part: partPrint.status, partText: partText.includes('cuenta parcial'), many: partTooMany.status, printed: afterPart?.billPrinted, all: depAll.status, dep: dep.status, why: why(dep).slice(0, 160), due: dep.json.order?.due, full: fullPrint.status, texts: [fullText.includes('Pagado'), fullText.includes('Resta')], byItem: depByItem.status, wrong: depWrong.status, rest: depRest.status, whyRest: why(depRest).slice(0, 160) }),
    );

    console.log('\nRepetir ronda');
    const tokenForRound = staffToken;
    staffToken = '';
    const roundOrder = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Otra ronda' });
    const roundId = roundOrder.json.order?.id;
    const roundEarly = await call('POST', `/pos/orders/${roundId}/repeat-round`);
    await call('POST', `/pos/orders/${roundId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 1 }] });
    await call('POST', `/pos/orders/${roundId}/send`);
    await call('POST', `/pos/orders/${roundId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 2, notes: 'Bien fría' }] });
    await call('POST', `/pos/orders/${roundId}/send`);
    const roundBefore = (await call('GET', `/pos/orders/${roundId}`)).json.order;
    const roundAgain = await call('POST', `/pos/orders/${roundId}/repeat-round`);
    const roundNew = (roundAgain.json.order?.items || []).filter((item) => item.status === 'CAPTURADO');
    await call('POST', `/pos/orders/${roundId}/send`);
    const roundPaid = await call('POST', `/pos/orders/${roundId}/pay`, { payments: [{ method: 'TRANSFERENCIA', amount: Number(roundAgain.json.order?.total) }] });
    staffToken = tokenForRound;
    check(
      'repetir ronda: vuelve a capturar solo lo último que se envió, con su cantidad y su nota, y lo deja pendiente de enviar; sin nada enviado no hay ronda que repetir',
      roundEarly.status === 409 && roundAgain.status === 201 && roundAgain.json.repeated === 1 && roundNew.length === 1 && roundNew[0].quantity === 2 && roundNew[0].notes === 'Bien fría' &&
        Math.round(Number(roundAgain.json.order?.total) * 100) === Math.round((Number(roundBefore?.total) / 3) * 5 * 100) && roundPaid.status === 200,
      JSON.stringify({ early: roundEarly.status, again: roundAgain.status, why: why(roundAgain).slice(0, 160), repeated: roundAgain.json.repeated, nuevos: roundNew.length, total: roundAgain.json.order?.total, antes: roundBefore?.total, paid: roundPaid.status }),
    );

    console.log('\nQuién cobra');
    const tokenForCharge = staffToken;
    staffToken = '';
    const noChargeStaff = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Mesera sin cobro', pin: '4321' });
    const noChargeLogin = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '4321' });
    staffToken = noChargeLogin.json.token;
    const noChargeOrder = await call('POST', `/locations/${location.id}/pos/orders`, { type: 'PARA_LLEVAR', customerName: 'Solo imprime' });
    const noChargeId = noChargeOrder.json.order?.id;
    await call('POST', `/pos/orders/${noChargeId}/items`, { items: [{ productId: cerveza.json.product?.id, quantity: 2 }] });
    await call('POST', `/pos/orders/${noChargeId}/send`);
    const noChargeDue = (await call('GET', `/pos/orders/${noChargeId}`)).json.order;
    const noChargePrint = await call('POST', `/pos/orders/${noChargeId}/print-bill`);
    const noChargePay = await call('POST', `/pos/orders/${noChargeId}/pay`, { payments: [{ method: 'EFECTIVO', amount: Number(noChargeDue?.total) }] });
    const noChargeItems = await call('POST', `/pos/orders/${noChargeId}/pay-items`, { items: [{ itemId: noChargeDue?.items?.[0]?.id, quantity: 1 }], payments: [{ method: 'EFECTIVO', amount: Number(noChargeDue?.total) / 2 }] });
    staffToken = bossToken;
    const noChargeSelfGrant = await call('PATCH', `/businesses/${business.id}/pos/staff/${noChargeStaff.json.staff?.id}`, { canCharge: true });
    staffToken = '';
    const noChargeTill = await call('POST', `/pos/orders/${noChargeId}/pay`, { payments: [{ method: 'TRANSFERENCIA', amount: Number(noChargeDue?.total) }] });
    const noChargeGrant = await call('PATCH', `/businesses/${business.id}/pos/staff/${noChargeStaff.json.staff?.id}`, { canCharge: true });
    const noChargeAgain = await call('POST', `/locations/${location.id}/pos/staff/login`, { pin: '4321' });
    const noChargeJobs = await agent('/pos/agent/poll', {}, agentKey);
    await Promise.all((noChargeJobs.json.jobs || []).map((job) => agent(`/pos/agent/jobs/${job.id}`, { ok: true }, agentKey)));
    staffToken = tokenForCharge;
    check(
      'quién cobra: con PIN y sin permiso se comanda y se imprime la cuenta pero no se cobra, ni completa ni por producto; la cobra la caja, y el permiso solo lo da la administración',
      noChargeStaff.json.staff?.canCharge === false && noChargeLogin.json.staff?.canCharge === false && noChargeOrder.status === 201 && noChargePrint.status === 201 && noChargePay.status === 403 && noChargeItems.status === 403 &&
        noChargeSelfGrant.status === 403 && noChargeTill.status === 200 && noChargeGrant.status === 200 && noChargeGrant.json.staff?.canCharge === true && noChargeAgain.json.staff?.canCharge === true,
      JSON.stringify({ staff: noChargeStaff.status, why: why(noChargeStaff), login: noChargeLogin.status, order: noChargeOrder.status, whyOrder: why(noChargeOrder), print: noChargePrint.status, pay: noChargePay.status, items: noChargeItems.status, self: noChargeSelfGrant.status, till: noChargeTill.status, whyTill: why(noChargeTill), grant: noChargeGrant.status }),
    );

    console.log('\nNómina');
    const tokenForPayroll = staffToken;
    staffToken = '';
    const payWho = boss.json.staff?.id;
    const payDay = new Date(Date.now() - 30 * 3600e3).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const payRate = await call('PATCH', `/businesses/${business.id}/employees/${payWho}`, { payType: 'DAILY', dailyRate: 300 });
    const payPunch = await call('POST', `/employees/${payWho}/attendance`, { clockIn: `${payDay}T10:00:00-06:00`, clockOut: `${payDay}T18:00:00-06:00` });
    const payPeriod = await call('POST', `/businesses/${business.id}/payroll-periods`, { startDate: payDay, endDate: payDay });
    const payPeriodId = payPeriod.json.period?.id;
    const payLive = await call('GET', `/payroll-periods/${payPeriodId}`);
    const payRow = (payLive.json.rows || []).find((row) => row.employeeId === payWho);
    const payEarly = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'OTRO' });
    const payClosed = await call('POST', `/payroll-periods/${payPeriodId}/close`);
    const payNoEnvelope = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'SOBRE' });
    const payNoCash = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'CAJA' });
    const payEnvBefore = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    const payFromEnv = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'SOBRE', envelopeId: envId });
    const payEnvAfter = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    const payTwice = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'OTRO' });
    const payReopen = await call('POST', `/payroll-periods/${payPeriodId}/reopen`);
    const payFrozen = await call('GET', `/payroll-periods/${payPeriodId}`);
    const payUndo = await call('DELETE', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay/${payWho}`);
    const payEnvBack = (await call('GET', `/locations/${location.id}/pos/envelopes`)).json.envelopes?.find((item) => item.id === envId)?.saved;
    const payCard = await call('POST', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay`, { employeeId: payWho, from: 'TARJETA' });
    const payCardBalance = await call('GET', `/locations/${location.id}/pos/card-balance`);
    staffToken = bossToken;
    const payBoss = await call('DELETE', `/locations/${location.id}/pos/payroll/${payPeriodId}/pay/${payWho}`);
    staffToken = tokenForPayroll;
    check(
      'nómina: con el sueldo y las horas de un día el periodo calcula lo que toca; se paga solo ya cerrado, sale del sobre, de la caja o de la tarjeta, no se paga dos veces, y un pago se puede deshacer',
      payRate.status === 200 && payPunch.status < 300 && payPeriod.status === 201 && payRow?.daysWorked === 1 && payRow?.total === 300 && payEarly.status === 409 && payClosed.status === 200 &&
        payNoEnvelope.status === 400 && payNoCash.status === 400 && payFromEnv.status === 200 && payFromEnv.json.paidFrom === 'SOBRE' && Math.round((Number(payEnvBefore) - Number(payEnvAfter)) * 100) === 30000 &&
        payTwice.status === 409 && payReopen.status === 409 && (payFrozen.json.rows || []).find((row) => row.employeeId === payWho)?.paidFrom === 'SOBRE' &&
        payUndo.status === 200 && payEnvBack === payEnvBefore && payCard.status === 200 && payCardBalance.json.spent === '300.00' && (payCardBalance.json.expenses || []).some((item) => item.concept.startsWith('Nómina de')) && payBoss.status === 403,
      JSON.stringify({ rate: payRate.status, punch: payPunch.status, period: payPeriod.status, why: why(payPeriod), row: payRow && { d: payRow.daysWorked, t: payRow.total }, early: payEarly.status, closed: payClosed.status, whyClosed: why(payClosed), noEnv: payNoEnvelope.status, noCash: payNoCash.status, env: payFromEnv.status, whyEnv: why(payFromEnv), saved: [payEnvBefore, payEnvAfter, payEnvBack], twice: payTwice.status, reopen: payReopen.status, undo: payUndo.status, card: payCard.status, spent: payCardBalance.json.spent, boss: payBoss.status }),
    );

    // Como en la hoja de nómina: por hora exacta, con la tarifa de cada día, retardo anotado a mano y pago en pesos cerrados.
    staffToken = '';
    const hrWho = waiter.json.staff?.id;
    const hrDayA = new Date(new Date(`${payDay}T12:00:00-06:00`).getTime() - 3 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const hrDayB = new Date(new Date(`${payDay}T12:00:00-06:00`).getTime() - 2 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    await call('PATCH', `/businesses/${business.id}/employees/${hrWho}`, { payType: 'HOURLY', hourlyRate: 50 });
    const hrTwo = await call('PATCH', `/businesses/${business.id}/employees/${hrWho}`, { hourlyRate2: 39, rateLabel: 'Barra', rateLabel2: 'Mesas' });
    const hrFixed = await call('PATCH', `/businesses/${business.id}/employees/${payWho}`, { payType: 'FIXED', dailyRate: 2975 });
    const hrPunchA = await call('POST', `/employees/${hrWho}/attendance`, { clockIn: `${hrDayA}T12:56:00-06:00`, clockOut: `${hrDayA}T21:38:00-06:00`, hourlyRate: 64 });
    const hrPunchB = await call('POST', `/employees/${hrWho}/attendance`, { clockIn: `${hrDayB}T12:35:00-06:00`, clockOut: `${hrDayB}T21:40:00-06:00`, lateMinutes: 3 });
    // Una checada repetida al salir no debe contar como otro turno ni como salida faltante.
    await call('POST', `/employees/${hrWho}/attendance`, { clockIn: `${hrDayA}T21:39:00-06:00` });
    const hrPeriod = await call('POST', `/businesses/${business.id}/payroll-periods`, { startDate: hrDayA, endDate: hrDayB });
    // Sueldo fijo con horario: de los dos días del periodo le tocaba trabajar los dos y no vino a ninguno.
    const hrWeekdayA = new Date(`${hrDayA}T12:00:00.000Z`).getUTCDay();
    const hrWeekdayB = new Date(`${hrDayB}T12:00:00.000Z`).getUTCDay();
    const hrSchedule = await call('PUT', `/employees/${payWho}/schedule`, { schedule: [{ weekday: hrWeekdayA, startTime: '13:00', endTime: '18:00' }, { weekday: hrWeekdayB, startTime: '13:00', endTime: '23:00' }, { weekday: (hrWeekdayB + 2) % 7, startTime: '13:00', endTime: '23:00' }] });
    const hrLive = await call('GET', `/payroll-periods/${hrPeriod.json.period?.id}`);
    const hrRow = (hrLive.json.rows || []).find((row) => row.employeeId === hrWho);
    const hrFixedRow = (hrLive.json.rows || []).find((row) => row.employeeId === payWho);
    const hrList = await call('GET', `/locations/${location.id}/attendance?from=${hrDayA}&to=${hrDayB}`);
    const hrSeen = (hrList.json.items || []).find((item) => item.employee.id === hrWho);
    staffToken = tokenForPayroll;
    check(
      'nómina por hora: paga las horas exactas con la tarifa de cada día, cobra $2 por cada minuto de retardo anotado, no multa la checada, cierra en pesos sin centavos, y al de sueldo fijo le descuenta las horas de los días que le tocaban y no vino',
      hrPunchA.status < 300 && hrPunchB.status < 300 && hrPeriod.status === 201 && hrRow?.daysWorked === 2 && hrRow?.days?.[0]?.dayPay === 556.8 && hrRow?.days?.[1]?.dayPay === 454.17 &&
        hrRow?.tardinessDiscount === 6 && hrRow?.noCheckFine === 0 && hrRow?.noCheckCount === 0 && hrRow?.days?.[0]?.missingPunch === null && hrRow?.total === 1005 && hrFixed.status === 200 && hrSchedule.status === 200 && hrSchedule.json.schedule?.[0]?.endTime !== undefined && hrFixedRow?.daysWorked === 0 && hrFixedRow?.absences === 2 &&
        hrFixedRow?.absenceDiscount === 1785 && hrFixedRow?.total === 1190 && hrFixedRow?.days?.filter((item) => item.absent).length === 2 &&
        hrSeen?.days?.[hrDayA]?.find((punch) => punch.clockOut)?.hourlyRate === 64 && hrSeen?.days?.[hrDayB]?.[0]?.lateMinutes === 3 &&
        hrTwo.status === 200 && hrTwo.json.employee?.hourlyRate2 === 39 && hrTwo.json.employee?.rateLabel2 === 'Mesas' && hrSeen?.employee?.hourlyRate2 === 39,
      JSON.stringify({ a: hrPunchA.status, b: hrPunchB.status, why: why(hrPunchB), period: hrPeriod.status, whyPeriod: why(hrPeriod), row: hrRow && { d: hrRow.daysWorked, pay: hrRow.days?.map((item) => item.dayPay), late: hrRow.tardinessDiscount, total: hrRow.total }, fixed: hrFixedRow && { t: hrFixedRow.total, d: hrFixedRow.daysWorked, a: hrFixedRow.absences, disc: hrFixedRow.absenceDiscount }, sched: hrSchedule.status }),
    );

    // Por día con medio día: hasta 5 horas cobra el medio día; con más, el día completo sin tope.
    staffToken = '';
    const dpWho = hrWho;
    const dpDay = (back) => new Date(new Date(`${payDay}T12:00:00-06:00`).getTime() - back * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const dpRate = await call('PATCH', `/businesses/${business.id}/employees/${dpWho}`, { payType: 'DAILY', dailyRate: 450, halfDayHours: 5, halfDayPay: 225 });
    await call('PUT', `/employees/${dpWho}/schedule`, { schedule: [] });
    await call('POST', `/employees/${dpWho}/attendance`, { clockIn: `${dpDay(8)}T13:00:00-06:00`, clockOut: `${dpDay(8)}T18:00:00-06:00` });
    await call('POST', `/employees/${dpWho}/attendance`, { clockIn: `${dpDay(7)}T13:00:00-06:00`, clockOut: `${dpDay(7)}T18:30:00-06:00` });
    await call('POST', `/employees/${dpWho}/attendance`, { clockIn: `${dpDay(6)}T13:00:00-06:00`, clockOut: `${dpDay(6)}T23:30:00-06:00` });
    await call('POST', `/employees/${dpWho}/attendance`, { clockIn: `${dpDay(5)}T13:00:00-06:00`, clockOut: `${dpDay(5)}T16:00:00-06:00` });
    const dpPeriod = await call('POST', `/businesses/${business.id}/payroll-periods`, { startDate: dpDay(8), endDate: dpDay(5) });
    const dpRow = ((await call('GET', `/payroll-periods/${dpPeriod.json.period?.id}`)).json.rows || []).find((row) => row.employeeId === dpWho);
    staffToken = tokenForPayroll;
    check(
      'nómina por día con medio día: hasta 5 horas cobra el medio día, con más horas el día completo sin tope, y el día que no viene no cobra',
      dpRate.status === 200 && dpRate.json.employee?.halfDayPay === 225 && dpPeriod.status === 201 && dpRow?.daysWorked === 4 && JSON.stringify(dpRow?.days?.map((item) => item.dayPay)) === '[225,450,450,225]' && dpRow?.days?.[0]?.halfDay === true && dpRow?.days?.[2]?.halfDay === false && dpRow?.total === 1350,
      JSON.stringify({ rate: dpRate.status, why: why(dpRate), period: dpPeriod.status, whyPeriod: why(dpPeriod), row: dpRow && { d: dpRow.daysWorked, pay: dpRow.days?.map((item) => item.dayPay), total: dpRow.total } }),
    );

    console.log('\nPlan y pago');
    {
      const billingStaff = staffToken;
      staffToken = '';
      const mine = await call('GET', `/businesses/${business.id}/billing`);
      const badPlan = await call('POST', `/businesses/${business.id}/billing/checkout`, { plan: 'ORO' });
      const noStripe = process.env.STRIPE_SECRET_KEY ? null : await call('POST', `/businesses/${business.id}/billing/checkout`, { plan: 'PRO' });
      const hook = await call('POST', '/billing/webhook', { type: 'checkout.session.completed' }, null);
      const newEmail = `prueba-registro-${Date.now()}@quadre.test`;
      const signup = await call('POST', '/auth/register', { name: 'Dueña nueva', businessName: `Restaurante de prueba ${Date.now()}`, email: newEmail, password: 'clave-nueva-1' }, null);
      const fresh = await call('GET', `/businesses/${signup.json.business?.id}/billing`, null, signup.json.token);
      const foreign = await call('GET', `/businesses/${business.id}/billing`, null, signup.json.token);
      // Arranque de la cuenta nueva: primeros pasos en ceros, menú importado de una vez y sin repetir.
      const newBiz = signup.json.business?.id;
      const newLoc = signup.json.business?.location?.id;
      const stepsEmpty = await call('GET', `/locations/${newLoc}/pos/first-steps`, null, signup.json.token);
      const menuRows = [{ name: 'Taco de pastor', price: 25, category: 'Tacos' }, { name: 'taco de  PASTOR', price: 30, category: 'Tacos' }, { name: 'Agua de horchata', price: '35.5', category: 'bebidas' }, { name: 'Flan', price: 45 }];
      const imported = await call('POST', `/businesses/${newBiz}/pos/menu-import`, { rows: menuRows }, signup.json.token);
      const importedAgain = await call('POST', `/businesses/${newBiz}/pos/menu-import`, { rows: menuRows }, signup.json.token);
      const importEmpty = await call('POST', `/businesses/${newBiz}/pos/menu-import`, { rows: [] }, signup.json.token);
      const importForeign = await call('POST', `/businesses/${business.id}/pos/menu-import`, { rows: menuRows }, signup.json.token);
      const importedMenu = await prisma.menuProduct.findMany({ where: { businessId: newBiz || '' }, include: { category: true }, orderBy: { name: 'asc' } });
      const stepsAfter = await call('GET', `/locations/${newLoc}/pos/first-steps`, null, signup.json.token);
      check(
        'primeros pasos: una cuenta nueva ve qué le falta; el menú se importa de una vez con nombre, precio y categoría, crea las categorías que faltan, no repite productos y solo lo hace la administración del negocio',
        stepsEmpty.status === 200 && stepsEmpty.json.done === false && stepsEmpty.json.steps?.every((step) => step.done === false) &&
          imported.status === 201 && imported.json.created === 3 && imported.json.categoriesCreated === 3 && imported.json.skippedCount === 1 &&
          importedAgain.status === 201 && importedAgain.json.created === 0 && importedAgain.json.skippedCount === 4 && importEmpty.status === 400 && importForeign.status === 403 &&
          importedMenu.map((product) => `${product.name}|${Number(product.price)}|${product.category.name}`).join(';') === 'Agua de horchata|35.5|bebidas;Flan|45|General;Taco de pastor|25|Tacos' &&
          stepsAfter.json.steps?.find((step) => step.id === 'menu')?.done === true && stepsAfter.json.steps?.find((step) => step.id === 'mesas')?.done === false && stepsAfter.json.done === false,
        JSON.stringify({ vacio: [stepsEmpty.status, stepsEmpty.json.done], alta: [imported.status, imported.json], otra: importedAgain.json, sin: importEmpty.status, ajeno: importForeign.status, menu: importedMenu.length, pasos: stepsAfter.json.steps }),
      );
      // Otra sucursal: la abre el dueño, queda como negocio aparte con su propia prueba, y no se repite el nombre.
      const branchName = `Sucursal de prueba ${Date.now()}`;
      const branch = await call('POST', `/businesses/${signup.json.business?.id}/branches`, { name: branchName }, signup.json.token);
      const branchAgain = await call('POST', `/businesses/${signup.json.business?.id}/branches`, { name: branchName }, signup.json.token);
      const branchEmpty = await call('POST', `/businesses/${signup.json.business?.id}/branches`, { name: '' }, signup.json.token);
      const branchForeign = await call('POST', `/businesses/${business.id}/branches`, { name: 'Ajena' }, signup.json.token);
      const branchBilling = await call('GET', `/businesses/${branch.json.business?.id}/billing`, null, signup.json.token);
      // Con la primera sucursal ya pagando, la adicional contrata con 20% de descuento; la primera no.
      await prisma.business.update({ where: { id: signup.json.business?.id }, data: { status: 'ACTIVE', stripeSubId: `sub_prueba_${Date.now()}` } });
      const branchDiscounted = await call('GET', `/businesses/${branch.json.business?.id}/billing`, null, signup.json.token);
      const firstBilling = await call('GET', `/businesses/${signup.json.business?.id}/billing`, null, signup.json.token);
      // Si la que pagaba completo se va, la más antigua de las que quedan pierde el descuento; si queda una a precio completo, nadie cambia.
      const { branchToCharge } = require('../src/routes/billing');
      const rebalance = [
        branchToCharge([{ id: 'b', discounted: true, createdAt: '2026-02-01' }, { id: 'c', discounted: true, createdAt: '2026-03-01' }])?.id,
        branchToCharge([{ id: 'a', discounted: false, createdAt: '2026-01-01' }, { id: 'b', discounted: true, createdAt: '2026-02-01' }]),
        branchToCharge([{ id: 'b', discounted: true, createdAt: '2026-02-01' }])?.id,
        branchToCharge([]),
      ];
      const branchOwner = await prisma.membership.count({ where: { businessId: branch.json.business?.id || '', role: 'OWNER', user: { email: newEmail } } });
      // Multisucursal: el menú de la primera se copia a la nueva, sin repetir, y el reporte suma las sucursales del dueño.
      const copyUrl = `/businesses/${branch.json.business?.id}/pos/menu-copy`;
      const copyPreview = await call('GET', `${copyUrl}?from=${newBiz}`, null, signup.json.token);
      const copied = await call('POST', copyUrl, { from: newBiz }, signup.json.token);
      const copiedAgain = await call('POST', copyUrl, { from: newBiz }, signup.json.token);
      await prisma.menuProduct.updateMany({ where: { businessId: branch.json.business?.id || '', name: 'Flan' }, data: { price: 99 } });
      const copyDiff = await call('GET', `${copyUrl}?from=${newBiz}`, null, signup.json.token);
      const copyKeep = await call('POST', copyUrl, { from: newBiz }, signup.json.token);
      const flanKept = await prisma.menuProduct.findFirst({ where: { businessId: branch.json.business?.id || '', name: 'Flan' } });
      const copyPrices = await call('POST', copyUrl, { from: newBiz, updatePrices: true }, signup.json.token);
      const flanSynced = await prisma.menuProduct.findFirst({ where: { businessId: branch.json.business?.id || '', name: 'Flan' }, include: { category: true } });
      const copyForeign = await call('POST', copyUrl, { from: business.id }, signup.json.token);
      const copySelf = await call('POST', copyUrl, { from: branch.json.business?.id }, signup.json.token);
      const groupReport = await call('GET', `/pos/branches/report?from=${today}&to=${today}`, null, signup.json.token);
      const mainReport = await call('GET', `/pos/branches/report?from=${today}&to=${today}`, null, token);
      const mainRow = mainReport.json.branches?.find((row) => row.businessId === business.id);
      check(
        'multisucursal: el menú de una sucursal se copia a otra del mismo dueño con sus categorías, sin repetir ni tocar lo que ya había; los precios distintos solo se igualan si se pide; no se copia de un negocio ajeno, y el reporte suma las ventas de todas las sucursales del dueño',
        copyPreview.status === 200 && copyPreview.json.create === 3 && copyPreview.json.newCategories === 3 && copied.status === 201 && copied.json.created === 3 && copiedAgain.json.created === 0 && copiedAgain.json.same === 3 &&
          copyDiff.json.repriceCount === 1 && copyDiff.json.reprice?.[0]?.after === '45.00' && copyKeep.json.repriced === 0 && Number(flanKept?.price) === 99 &&
          copyPrices.json.repriced === 1 && Number(flanSynced?.price) === 45 && flanSynced?.category?.name === 'General' && copyForeign.status === 403 && copySelf.status === 400 &&
          groupReport.status === 200 && groupReport.json.branches?.length === 2 && groupReport.json.total === '0.00' &&
          mainReport.status === 200 && Number(mainRow?.total) > 0 && mainRow?.orders > 0 && Number(mainReport.json.total) >= Number(mainRow?.total) &&
          Math.abs(mainRow.methods.reduce((sum, row) => sum + Number(row.amount), 0) - Number(mainRow.total)) < 0.01 && mainRow.top?.length > 0,
        JSON.stringify({ vista: copyPreview.json, copia: copied.json, otra: copiedAgain.json, dif: copyDiff.json.repriceCount, igualar: copyPrices.json, ajeno: copyForeign.status, misma: copySelf.status, grupo: [groupReport.status, groupReport.json.branches?.length, groupReport.json.total], principal: mainRow }),
      );
      // Eliminar: pide el nombre exacto, no deja borrar la que tiene plan contratado ni una ajena, y la vacía sí se va.
      const dropUrl = `/businesses/${branch.json.business?.id}/branches`;
      const dropWrong = await call('DELETE', dropUrl, { name: 'Otro nombre' }, signup.json.token);
      const dropPaid = await call('DELETE', `/businesses/${signup.json.business?.id}/branches`, { name: signup.json.business?.name }, signup.json.token);
      const dropForeign = await call('DELETE', `/businesses/${business.id}/branches`, { name: business.name }, signup.json.token);
      const dropped = await call('DELETE', dropUrl, { name: branchName.toUpperCase() }, signup.json.token);
      const droppedGone = await prisma.business.count({ where: { id: branch.json.business?.id || '' } });
      await prisma.business.update({ where: { id: signup.json.business?.id }, data: { status: 'TRIAL', stripeSubId: null } });
      const dropLast = await call('DELETE', `/businesses/${signup.json.business?.id}/branches`, { name: signup.json.business?.name }, signup.json.token);
      try {
        if (branch.json.business?.id) await prisma.business.deleteMany({ where: { id: branch.json.business.id } });
        await prisma.business.delete({ where: { id: signup.json.business?.id } });
        await prisma.user.delete({ where: { email: newEmail } });
      } catch {
        // Si no se puede limpiar, la cuenta de prueba se queda en la base local.
      }
      staffToken = billingStaff;
      check(
        'sucursales: el dueño abre otra sucursal que queda como negocio aparte, a su nombre y con sus propios 14 días de prueba y su plan; no se repite el nombre, pide nombre y nadie la abre en un negocio ajeno; cuando la primera ya paga, la adicional contrata con 20% de descuento, y si la de precio completo deja de pagar, la más antigua que queda pierde el descuento; una sucursal vacía se elimina escribiendo su nombre, pero no la que tiene plan contratado, ni una ajena, ni la última',
        branch.status === 201 && Boolean(branch.json.location?.id) && branchAgain.status === 409 && branchEmpty.status === 400 && branchForeign.status === 403 &&
          branchBilling.status === 200 && branchBilling.json.reason === 'PRUEBA' && branchBilling.json.daysLeft === 14 && branchBilling.json.subscribed === false && branchBilling.json.canManage === true && branchBilling.json.branchDiscount === 0 && branchDiscounted.json.branchDiscount === 20 && firstBilling.json.branchDiscount === 0 && JSON.stringify(rebalance) === JSON.stringify(['b', null, 'b', null]) && branchOwner === 1 &&
          dropWrong.status === 400 && dropPaid.status === 409 && dropForeign.status === 403 && dropped.status === 200 && droppedGone === 0 && dropLast.status === 409,
        JSON.stringify({ alta: branch.status, repetida: branchAgain.status, vacia: branchEmpty.status, ajena: branchForeign.status, plan: [branchBilling.status, branchBilling.json.reason, branchBilling.json.daysLeft], dueno: branchOwner, eliminar: [dropWrong.status, dropPaid.status, dropForeign.status, dropped.status, droppedGone, dropLast.status], reacomodo: rebalance, descuento: [branchBilling.json.branchDiscount, branchDiscounted.json.branchDiscount, firstBilling.json.branchDiscount] }),
      );
      check(
        'plan y pago: un registro nuevo arranca con 14 días de prueba y sin bloqueo; cada negocio ve sus tres planes con precio y solo su propia cuenta; un plan que no existe no se contrata, y el aviso de pago sin firma no se acepta',
        mine.status === 200 && (mine.json.plans || []).map((plan) => plan.name).join(',') === 'Comanda,Salón,Dueño' && mine.json.canManage === true && badPlan.status === 400 && (noStripe === null || noStripe.status === 503) &&
          [400, 503].includes(hook.status) && signup.status === 201 && fresh.status === 200 && fresh.json.reason === 'PRUEBA' && fresh.json.daysLeft === 14 && fresh.json.blocked === false && foreign.status === 403,
        JSON.stringify({ mio: mine.status, planes: (mine.json.plans || []).length, malo: badPlan.status, sinStripe: noStripe?.status, aviso: hook.status, registro: signup.status, nuevo: [fresh.status, fresh.json.reason, fresh.json.daysLeft], ajeno: foreign.status }),
      );
    }

    console.log('\nDemostración');
    {
      const { removeDemo } = require('../src/routes/demo');
      const demo = await call('POST', '/demo/start', {}, null);
      const demoMe = await call('GET', '/me', null, demo.json.token || 'x');
      const demoPlace = demoMe.json.memberships?.[0]?.business;
      const demoFloor = await call('GET', `/locations/${demoPlace?.locations?.[0]?.id}/pos/floor`, null, demo.json.token || 'x');
      const demoSales = await call('GET', `/locations/${demoPlace?.locations?.[0]?.id}/pos/sales`, null, demo.json.token || 'x');
      const demoTables = (demoFloor.json.areas || []).flatMap((area) => area.tables);
      const demoRow = await prisma.business.findUnique({ where: { id: demoPlace?.id || '' } });
      if (demoRow) await removeDemo(demoRow);
      const demoGone = await prisma.business.findUnique({ where: { id: demoPlace?.id || '' } });
      const demoUsers = await prisma.user.count({ where: { email: demoMe.json.user?.email || 'x' } });
      check(
        'demostración: sin registrarse se abre un restaurante de ejemplo propio, con su menú, sus mesas en el mapa, el turno abierto, cuentas cobradas y mesas a medio servicio; al vencer se borra con todo y su usuario',
        demo.status === 201 && demo.json.complete === true && demoMe.status === 200 && demoMe.json.user?.email?.endsWith('@demo.quadre.mx') && demoPlace?.name === 'Casa Olmo' &&
          demoTables.length === 9 && demoTables.filter((table) => table.order).length === 2 && demoTables.every((table) => table.posX !== null) && Boolean(demoFloor.json.turn) &&
          demoSales.status === 200 && demoSales.json.byMethod?.length === 3 && demoGone === null && demoUsers === 0,
        `${why(demo)} ${demo.json.complete} ${demoMe.status} ${demoTables.length} ${demoTables.filter((table) => table.order).length} ${Boolean(demoFloor.json.turn)} ${JSON.stringify(demoSales.json).slice(0, 160)}`,
      );
    }

    console.log('\nHQ');
    {
      const held = staffToken;
      staffToken = '';
      const hqDenied = await call('GET', '/hq/accounts');
      const before = process.env.SUPER_ADMIN_EMAILS;
      process.env.SUPER_ADMIN_EMAILS = `prueba-pos-${stamp}@quadre.test`;
      const hq = await call('GET', '/hq/accounts');
      process.env.SUPER_ADMIN_EMAILS = before || '';
      staffToken = held;
      const mine = hq.json.accounts?.find((account) => account.id === business.id);
      check(
        'HQ: solo la cuenta que opera Quadre ve la lista de negocios, con su dueño, su plan, en qué va su prueba y hasta dónde llegó (menú, turno, ventas); las demostraciones no cuentan como registros',
        hqDenied.status === 403 && hq.status === 200 && Boolean(mine) && mine.owner?.email === `prueba-pos-${stamp}@quadre.test` && mine.products > 0 && mine.turns > 0 && mine.orders > 0 && mine.stage === 'VENDIENDO' &&
          hq.json.totals.accounts === hq.json.accounts.length && hq.json.accounts.every((account) => !String(account.name).startsWith('demo-')) && hq.json.totals.signupsWeek >= 1 && typeof hq.json.totals.monthly === 'number',
        `${hqDenied.status} ${hq.status} ${JSON.stringify(mine || null).slice(0, 300)} ${JSON.stringify(hq.json.totals || null)}`,
      );
    }

    console.log('\nContraseña');
    const { hashPassword } = require('../src/lib/auth');
    const passUser = await prisma.user.create({ data: { email: `prueba-clave-${stamp}@quadre.test`, passwordHash: await hashPassword('clave-vieja-1'), name: 'Prueba clave' } });
    // Un pase abierto hace un minuto, como el de otro dispositivo.
    const oldPass = require('jsonwebtoken').sign({ userId: passUser.id, iat: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET || 'change-me', { expiresIn: '30d' });
    const passBefore = await call('GET', '/me', null, oldPass);
    const passWrong = await call('POST', '/auth/change-password', { currentPassword: 'no-es', newPassword: 'clave-nueva-1' }, oldPass);
    const passShort = await call('POST', '/auth/change-password', { currentPassword: 'clave-vieja-1', newPassword: 'corta' }, oldPass);
    const passChanged = await call('POST', '/auth/change-password', { currentPassword: 'clave-vieja-1', newPassword: 'clave-nueva-1' }, oldPass);
    const passOldMe = await call('GET', '/me', null, oldPass);
    const passOldPos = await call('GET', `/locations/${location.id}/pos/floor`, null, oldPass);
    const passNewMe = await call('GET', '/me', null, passChanged.json.token);
    const passOldLogin = await call('POST', '/auth/login', { email: passUser.email, password: 'clave-vieja-1' }, null);
    const passNewLogin = await call('POST', '/auth/login', { email: passUser.email, password: 'clave-nueva-1' }, null);
    const passMain = await call('GET', '/me');
    const ownerEmail = `prueba-socio-${stamp}@quadre.test`;
    const ownerAdded = await call('POST', `/businesses/${business.id}/members`, { name: 'Socio de prueba', email: ownerEmail, password: 'clave-socio-1', role: 'OWNER' });
    const ownerUser = await prisma.user.findUnique({ where: { email: ownerEmail }, include: { memberships: true } });
    if (ownerUser) {
      await prisma.membership.deleteMany({ where: { userId: ownerUser.id } });
      await prisma.user.delete({ where: { id: ownerUser.id } });
    }
    await prisma.user.delete({ where: { id: passUser.id } });
    check(
      'cambiar la contraseña: pide la actual y 8 caracteres, cierra la sesión de los demás dispositivos, este sigue adentro con su pase nuevo, y la contraseña anterior ya no entra; y un dueño puede agregar a otro dueño',
      passBefore.status === 200 && passWrong.status === 403 && passShort.status === 400 && passChanged.status === 200 && Boolean(passChanged.json.token) &&
        passOldMe.status === 401 && passOldMe.json.code === 'SESION_CERRADA' && passOldPos.status === 401 && passNewMe.status === 200 && passOldLogin.status === 401 && passNewLogin.status === 200 && passMain.status === 200 &&
        ownerAdded.status === 201 && ownerAdded.json.member?.role === 'OWNER' && ownerUser?.memberships?.[0]?.role === 'OWNER' && ownerUser?.memberships?.[0]?.locationId === null,
      JSON.stringify({ before: passBefore.status, wrong: passWrong.status, short: passShort.status, changed: passChanged.status, oldMe: passOldMe.status, oldPos: passOldPos.status, newMe: passNewMe.status, oldLogin: passOldLogin.status, newLogin: passNewLogin.status }),
    );

    console.log('\nRoles del equipo');
    const roleEmail = `prueba-rol-${stamp}@quadre.test`;
    const roleAdded = await call('POST', `/businesses/${business.id}/members`, { name: 'Gerente con acceso de más', email: roleEmail, password: 'clave-rol-12', role: 'OWNER' });
    const roleMemberId = roleAdded.json.member?.id;
    const mainMembership = await prisma.membership.findFirst({ where: { userId: user.id, businessId: business.id } });
    const roleDown = await call('PATCH', `/businesses/${business.id}/members/${roleMemberId}`, { role: 'MANAGER' });
    const roleLastOwner = await call('PATCH', `/businesses/${business.id}/members/${mainMembership.id}`, { role: 'MANAGER' });
    const roleLogin = await call('POST', '/auth/login', { email: roleEmail, password: 'clave-rol-12' }, null);
    const roleByManager = await call('PATCH', `/businesses/${business.id}/members/${mainMembership.id}`, { role: 'STAFF' }, roleLogin.json.token);
    const roleSelfRemove = await call('DELETE', `/businesses/${business.id}/members/${mainMembership.id}`);
    // Contraseña nueva para quien no puede entrar: la pone un dueño, no un gerente, y nadie se la pone a sí mismo aquí.
    const resetByManager = await call('POST', `/businesses/${business.id}/members/${mainMembership.id}/password`, { password: 'clave-nueva-99' }, roleLogin.json.token);
    const resetSelf = await call('POST', `/businesses/${business.id}/members/${mainMembership.id}/password`, { password: 'clave-nueva-99' });
    const resetShort = await call('POST', `/businesses/${business.id}/members/${roleMemberId}/password`, { password: 'corta' });
    const resetDone = await call('POST', `/businesses/${business.id}/members/${roleMemberId}/password`, { password: 'clave-nueva-99' });
    const resetOldLogin = await call('POST', '/auth/login', { email: roleEmail, password: 'clave-rol-12' }, null);
    const resetNewLogin = await call('POST', '/auth/login', { email: roleEmail, password: 'clave-nueva-99' }, null);
    const againAdded = await call('POST', `/businesses/${business.id}/members`, { name: 'Repetido', email: roleEmail, password: 'otra-clave-1', role: 'STAFF' });
    check(
      'contraseña de alguien del equipo: un dueño le pone una nueva y entra con esa, la anterior deja de servir; un gerente no puede, nadie se la cambia a sí mismo por aquí y lleva 8 caracteres',
      resetByManager.status === 403 && resetSelf.status === 400 && resetShort.status === 400 && resetDone.status === 200 && resetOldLogin.status === 401 && resetNewLogin.status === 200 && againAdded.status === 409,
      JSON.stringify({ gerente: resetByManager.status, propio: resetSelf.status, corta: resetShort.status, cambio: resetDone.status, anterior: resetOldLogin.status, nueva: resetNewLogin.status, repetido: againAdded.status }),
    );
    const roleRemoved = await call('DELETE', `/businesses/${business.id}/members/${roleMemberId}`);
    const roleAfter = await call('GET', `/businesses/${business.id}/members`, null, resetNewLogin.json.token);
    const roleUser = await prisma.user.findUnique({ where: { email: roleEmail } });
    if (roleUser) {
      await prisma.membership.deleteMany({ where: { userId: roleUser.id } });
      await prisma.user.delete({ where: { id: roleUser.id } });
    }
    check(
      'roles del equipo: un dueño le cambia el rol a alguien o le quita el acceso; el negocio no se queda sin dueño, nadie se quita a sí mismo y un gerente no cambia roles',
      roleAdded.status === 201 && roleDown.status === 200 && roleDown.json.member?.role === 'MANAGER' && roleLastOwner.status === 409 && roleByManager.status === 403 &&
        roleSelfRemove.status === 409 && roleRemoved.status === 200 && roleAfter.status === 403,
      JSON.stringify({ added: roleAdded.status, down: roleDown.status, role: roleDown.json.member?.role, last: roleLastOwner.status, byManager: roleByManager.status, self: roleSelfRemove.status, removed: roleRemoved.status, after: roleAfter.status }),
    );

    console.log('\nGerencia con cuenta');
    const tokenForMgr = staffToken;
    staffToken = '';
    const mgrEmail = `prueba-gerente-${stamp}@quadre.test`;
    await call('POST', `/businesses/${business.id}/members`, { name: 'Gerente con cuenta', email: mgrEmail, password: 'clave-gerente-1', role: 'MANAGER' });
    const mgr = (await call('POST', '/auth/login', { email: mgrEmail, password: 'clave-gerente-1' }, null)).json.token;
    const mgrSales = await call('GET', `/locations/${location.id}/pos/sales`, null, mgr);
    const mgrEnvelopes = await call('GET', `/locations/${location.id}/pos/envelopes`, null, mgr);
    const mgrCard = await call('GET', `/locations/${location.id}/pos/card-balance`, null, mgr);
    const mgrArea = await call('POST', `/locations/${location.id}/pos/areas`, { name: 'Área de la gerente' }, mgr);
    if (mgrArea.json.area?.id) await call('DELETE', `/pos/areas/${mgrArea.json.area.id}`, null, mgr);
    const mgrPrice = await call('PATCH', `/businesses/${business.id}/menu/products/${cerveza.json.product?.id}`, { price: 1 }, mgr);
    const mgrCategory = await call('POST', `/businesses/${business.id}/menu/categories`, { name: 'No debe crearse' }, mgr);
    const mgrFee = await call('PUT', `/locations/${location.id}/pos/card-fee`, { percent: 1 }, mgr);
    const mgrPrint = await call('PUT', `/locations/${location.id}/pos/print`, {}, mgr);
    const mgrWaiter = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Mesero de la gerente', pin: '6543' }, mgr);
    const mgrBoss = await call('POST', `/businesses/${business.id}/pos/staff`, { name: 'Otro gerente', pin: '6544', position: 'Gerente' }, mgr);
    const mgrGrant = await call('PATCH', `/businesses/${business.id}/pos/staff/${mgrWaiter.json.staff?.id}`, { canCharge: true }, mgr);
    const mgrTakeover = await call('PATCH', `/businesses/${business.id}/pos/staff/${boss.json.staff?.id}`, { pin: '6545' }, mgr);
    const mgrPin = await call('PATCH', `/businesses/${business.id}/pos/staff/${mgrWaiter.json.staff?.id}`, { pin: '6546' }, mgr);
    const mgrRate = await call('PATCH', `/businesses/${business.id}/employees/${mgrWaiter.json.staff?.id}`, { hourlyRate: 999 }, mgr);
    const mgrSchedule = await call('PUT', `/employees/${mgrWaiter.json.staff?.id}/schedule`, { schedule: [] }, mgr);
    const mgrDiscount = await call('PUT', `/locations/${location.id}/pos/staff-discount`, { percent: 90 }, mgr);
    const ownerDiscount = await call('PUT', `/locations/${location.id}/pos/staff-discount`, { percent: 25 });
    const discountConfig = await call('GET', `/locations/${location.id}/pos/config`);
    await call('PUT', `/locations/${location.id}/pos/staff-discount`, { percent: 50 });
    const mgrAddOff = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catBebidas.json.category?.id, name: 'Capuccino de la gerente', price: 64 }, mgr);
    const mgrSelfGrant = await call('PUT', `/businesses/${business.id}/pos/manager-products`, { enabled: true }, mgr);
    const ownerGrant = await call('PUT', `/businesses/${business.id}/pos/manager-products`, { enabled: true });
    const mgrAdd = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catBebidas.json.category?.id, name: 'Capuccino de la gerente', price: 64, days: [1] }, mgr);
    const mgrAddAgain = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catBebidas.json.category?.id, name: 'capuccino de la gerente', price: 1 }, mgr);
    const mgrPriceStill = await call('PATCH', `/businesses/${business.id}/menu/products/${mgrAdd.json.product?.id}`, { price: 1 }, mgr);
    const grantConfig = await call('GET', `/locations/${location.id}/pos/config`, null, mgr);
    const addLog = await prisma.posLog.findFirst({ where: { locationId: location.id, action: 'PRODUCTO_NUEVO' }, orderBy: { at: 'desc' } });
    await call('PUT', `/businesses/${business.id}/pos/manager-products`, { enabled: false });
    const mgrAddAfter = await call('POST', `/businesses/${business.id}/menu/products`, { categoryId: catBebidas.json.category?.id, name: 'Otro de la gerente', price: 10 }, mgr);
    check(
      'gerencia agrega productos: solo con el permiso que da la administración, con nombre, precio y categoría, sin repetir uno que ya existe ni cambiarle el precio después; queda en la bitácora y al quitar el permiso deja de poder',
      mgrAddOff.status === 403 && mgrSelfGrant.status === 403 && ownerGrant.status === 200 && mgrAdd.status === 201 && Number(mgrAdd.json.product?.price) === 64 && !(mgrAdd.json.product?.days || []).length &&
        mgrAddAgain.status === 409 && mgrPriceStill.status === 403 && grantConfig.json.managerAddsProducts === true && Boolean(addLog) && addLog.detail.includes('Capuccino de la gerente') && mgrAddAfter.status === 403,
      `${why(mgrAddOff)} ${mgrSelfGrant.status} ${why(ownerGrant)} ${why(mgrAdd)} ${why(mgrAddAgain)} ${mgrPriceStill.status} ${grantConfig.json.managerAddsProducts} ${JSON.stringify(addLog)} ${mgrAddAfter.status}`,
    );
    await call('DELETE', `/businesses/${business.id}/pos/staff/${mgrWaiter.json.staff?.id}`);
    const mgrUser = await prisma.user.findUnique({ where: { email: mgrEmail } });
    if (mgrUser) {
      await prisma.membership.deleteMany({ where: { userId: mgrUser.id } });
      await prisma.user.delete({ where: { id: mgrUser.id } });
    }
    staffToken = tokenForMgr;
    check(
      'gerencia con cuenta: ve ventas, sobres y tarjeta, arma el mapa y da de alta meseros con PIN; no cambia menú ni precios, comisión, impresión, sueldos ni horarios, ni reparte permisos de autorizar o cobrar; el descuento al personal lo fija la administración por sucursal',
      mgrSales.status === 200 && mgrEnvelopes.status === 200 && mgrCard.status === 200 && mgrArea.status === 201 && mgrWaiter.status === 201 && mgrPin.status === 200 &&
        mgrPrice.status === 403 && mgrCategory.status === 403 && mgrFee.status === 403 && mgrPrint.status === 403 && mgrBoss.status === 403 && mgrGrant.status === 403 && mgrTakeover.status === 403 &&
        mgrRate.status === 403 && mgrSchedule.status === 403 && mgrDiscount.status === 403 && ownerDiscount.status === 200 && discountConfig.json.staffDiscountPct === 25,
      JSON.stringify({ sales: mgrSales.status, env: mgrEnvelopes.status, card: mgrCard.status, area: mgrArea.status, waiter: mgrWaiter.status, pin: mgrPin.status, price: mgrPrice.status, cat: mgrCategory.status, fee: mgrFee.status, print: mgrPrint.status, boss: mgrBoss.status, grant: mgrGrant.status, takeover: mgrTakeover.status, rate: mgrRate.status, schedule: mgrSchedule.status, discount: mgrDiscount.status, owner: ownerDiscount.status, pct: discountConfig.json.staffDiscountPct }),
    );

    console.log('\nProveedores');
    const tokenForSup = staffToken;
    staffToken = '';
    const supToday = await call('GET', `/locations/${location.id}/pos/cash-expenses`);
    const supCategory = (supToday.json.categories || [])[0];
    const supAdded = await call('POST', `/locations/${location.id}/pos/suppliers`, { name: 'Pollería de prueba', categoryId: supCategory?.id });
    const supAgain = await call('POST', `/locations/${location.id}/pos/suppliers`, { name: 'pollería de prueba' });
    const supRow = (supAdded.json.suppliers || []).find((row) => row.name === 'Pollería de prueba');
    const supExpense = await call('POST', `/locations/${location.id}/pos/cash-expenses`, { amount: 5, supplierId: supRow?.id });
    const supSaved = (supExpense.json.expenses || []).find((row) => row.supplier === 'Pollería de prueba');
    const supNothing = await call('POST', `/locations/${location.id}/pos/cash-expenses`, { amount: 5 });
    const supOff = await call('PATCH', `/locations/${location.id}/pos/suppliers/${supRow?.id}`, { active: false });
    if (supSaved) await call('DELETE', `/locations/${location.id}/pos/cash-expenses/${supSaved.id}`);
    if (supRow?.id) await prisma.expense.updateMany({ where: { counterpartyId: supRow.id }, data: { counterpartyId: null } });
    await prisma.counterparty.deleteMany({ where: { businessId: business.id, name: 'Pollería de prueba' } });
    staffToken = tokenForSup;
    check(
      'proveedores: se dan de alta con su categoría sin repetir nombre; un gasto con proveedor toma su nombre y su categoría, sin proveedor ni concepto no se registra, y uno que se quita deja de ofrecerse',
      supAdded.status === 201 && supRow?.categoryId === supCategory?.id && supAgain.status === 409 && supExpense.status === 201 && supSaved?.concept === 'Pollería de prueba' && supSaved?.category === supCategory?.name &&
        supNothing.status === 400 && supOff.status === 200 && !(supOff.json.suppliers || []).some((row) => row.id === supRow?.id),
      JSON.stringify({ added: supAdded.status, why: why(supAdded).slice(0, 120), again: supAgain.status, expense: supExpense.status, saved: supSaved, nothing: supNothing.status, off: supOff.status }),
    );

    console.log('\nHistórico de ventas');
    const tokenForHist = staffToken;
    staffToken = '';
    const histYear = String(new Date().getFullYear() - 1);
    const histToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    await prisma.posSalesHistory.createMany({
      data: [
        { locationId: location.id, date: new Date(`${histYear}-01-15T00:00:00.000Z`), total: '1000.00', orders: 4, byMethod: { Efectivo: 700, Tarjeta: 300 }, byOrigin: { Salón: 1000 } },
        { locationId: location.id, date: new Date(`${histYear}-01-16T00:00:00.000Z`), total: '500.00', orders: 2, byMethod: { Efectivo: 500 }, byOrigin: { Delivery: 500 } },
        // Un día que también tiene ventas aquí: vale lo traído del sistema anterior.
        { locationId: location.id, date: new Date(`${histToday}T00:00:00.000Z`), total: '77.00', orders: 1, byMethod: { Efectivo: 77 }, byOrigin: { Salón: 77 } },
      ],
    });
    const hist = await call('GET', `/locations/${location.id}/pos/sales-history`);
    const histLast = (hist.json.years || []).find((row) => row.year === histYear);
    const histNow = (hist.json.years || []).find((row) => row.year === histToday.slice(0, 4));
    await prisma.posSalesHistory.deleteMany({ where: { locationId: location.id } });
    const histClean = await call('GET', `/locations/${location.id}/pos/sales-history`);
    const histOwn = (histClean.json.years || []).find((row) => row.year === histToday.slice(0, 4));
    staffToken = waiterToken;
    const histWaiter = await call('GET', `/locations/${location.id}/pos/sales-history`);
    staffToken = tokenForHist;
    check(
      'histórico de ventas: suma por año y por mes lo traído del sistema anterior con sus formas de pago, un día que está en los dos lados vale el traído, sin histórico se cuenta lo cobrado aquí, y con PIN no se ve',
      hist.status === 200 && Number(histLast?.total) >= 1500 && Number((histLast?.methods || []).find((row) => row.name === 'Efectivo')?.total) >= 1200 &&
        (hist.json.months || []).some((row) => row.month === `${histYear}-01` && row.total === '1500.00' && row.orders === 6 && row.days === 2) && Number(histNow?.total) >= 77 && hist.json.imported === 3 &&
        hist.json.today?.total === '77.00' && Number(histClean.json.today?.total) > 77 && Number(histOwn?.total) > 77 && histWaiter.status === 403,
      JSON.stringify({ status: hist.status, last: histLast, now: histNow?.total, own: histOwn?.total, imported: hist.json.imported, waiter: histWaiter.status }),
    );

    console.log('\nSocios');
    {
    const tokenForPartners = staffToken;
    staffToken = '';
    const stamp = Date.now();
    const envNew = await call('POST', `/locations/${location.id}/pos/envelopes`, { name: `Sobre socios ${stamp}` });
    const envId = (envNew.json.envelopes || []).find((item) => item.name === `Sobre socios ${stamp}`)?.id;
    const savedOf = (response) => (response.json.envelopes || []).find((item) => item.id === envId)?.saved;
    const fundOne = await call('POST', `/locations/${location.id}/pos/envelopes-fund`, { moves: [{ envelopeId: envId, amount: 500 }], note: 'Fondeo de prueba' });
    const fundTwice = await call('POST', `/locations/${location.id}/pos/envelopes-fund`, { moves: [{ envelopeId: envId, amount: 1 }, { envelopeId: envId, amount: 1 }], note: 'Repetido' });
    const turnBeforeFund = await call('GET', `/locations/${location.id}/pos/cash-moves`);
    check(
      'fondeo de sobres por fuera: abona a los sobres elegidos sin registrar retiro de caja, y no acepta el mismo sobre dos veces',
      fundOne.status === 201 && savedOf(fundOne) === '500.00' && fundTwice.status === 400 && !JSON.stringify(turnBeforeFund.json).includes('Fondeo de prueba'),
      JSON.stringify({ fund: fundOne.status, saved: savedOf(fundOne), twice: fundTwice.status }),
    );
    const partnerName = `Socio ${stamp}`;
    const partnerNew = await call('POST', `/locations/${location.id}/pos/partners`, { name: partnerName });
    const partnerId = (partnerNew.json.partners || []).find((item) => item.name === partnerName)?.id;
    const partnerIn = (response) => (response.json.partners || []).find((item) => item.id === partnerId);
    const partnerTwice = await call('POST', `/locations/${location.id}/pos/partners`, { name: partnerName.toUpperCase() });
    const lend = await call('POST', `/locations/${location.id}/pos/partners/${partnerId}/moves`, { direction: 'SALE', amount: 300, via: 'SOBRE', envelopeId: envId, note: 'Préstamo de prueba' });
    const envAfterLend = await call('GET', `/locations/${location.id}/pos/envelopes`);
    const lendTooMuch = await call('POST', `/locations/${location.id}/pos/partners/${partnerId}/moves`, { direction: 'SALE', amount: 1000, via: 'SOBRE', envelopeId: envId, note: 'No alcanza' });
    const payBack = await call('POST', `/locations/${location.id}/pos/partners/${partnerId}/moves`, { direction: 'ENTRA', amount: 100, via: 'FUERA', note: 'Abono de prueba' });
    const cardBefore = await call('GET', `/locations/${location.id}/pos/card-balance`);
    const lendToBusiness = await call('POST', `/locations/${location.id}/pos/partners/${partnerId}/moves`, { direction: 'ENTRA', amount: 250, via: 'TARJETA', note: 'Préstamo al negocio' });
    const cardAfter = await call('GET', `/locations/${location.id}/pos/card-balance`);
    const removeWithBalance = await call('PATCH', `/locations/${location.id}/pos/partners/${partnerId}`, { active: false });
    const lendMove = (partnerIn(lendToBusiness)?.moves || []).find((move) => move.via === 'SOBRE');
    const undo = await call('DELETE', `/locations/${location.id}/pos/partners/${partnerId}/moves/${lendMove?.id}`);
    const envAfterUndo = await call('GET', `/locations/${location.id}/pos/envelopes`);
    staffToken = waiterToken;
    const partnersWaiter = await call('GET', `/locations/${location.id}/pos/partners`);
    staffToken = tokenForPartners;
    check(
      'socios: el saldo sube con lo que se le entrega y baja con lo que entrega, en los dos sentidos; por un sobre baja el sobre sin pasarse, por tarjeta mueve el disponible, quitar un movimiento regresa el dinero, no se quita a un socio con saldo ni se repite el nombre, y con PIN no se ve',
      partnerNew.status === 201 && partnerTwice.status === 409 && lend.status === 201 && partnerIn(lend)?.balance === '300.00' && savedOf(envAfterLend) === '200.00' && lendTooMuch.status === 400 &&
        partnerIn(payBack)?.balance === '200.00' && partnerIn(lendToBusiness)?.balance === '-50.00' && lendToBusiness.json.owedToPartners !== '0.00' &&
        Math.round((Number(cardAfter.json.balance) - Number(cardBefore.json.balance)) * 100) === 25000 && removeWithBalance.status === 409 &&
        undo.status === 200 && partnerIn(undo)?.balance === '-350.00' && savedOf(envAfterUndo) === '500.00' && partnersWaiter.status === 403,
      JSON.stringify({ alta: partnerNew.status, repetido: partnerTwice.status, presta: partnerIn(lend)?.balance, sobre: savedOf(envAfterLend), demas: lendTooMuch.status, abono: partnerIn(payBack)?.balance, alNegocio: partnerIn(lendToBusiness)?.balance, tarjeta: [cardBefore.json.balance, cardAfter.json.balance], quitar: removeWithBalance.status, deshacer: [undo.status, partnerIn(undo)?.balance, savedOf(envAfterUndo)], pin: partnersWaiter.status }),
    );
    }

    console.log('\nProductos frecuentes');
    const frequentConfig = await call('GET', `/locations/${location.id}/pos/config`);
    const frequentAll = await call('GET', `/locations/${location.id}/pos/config?all=true`);
    check(
      'productos frecuentes: el comandero recibe lo más vendido del mes, sin repetir y solo productos de esta sucursal',
      frequentConfig.status === 200 && Array.isArray(frequentConfig.json.frequent) && frequentConfig.json.frequent.includes(cerveza.json.product?.id) &&
        new Set(frequentConfig.json.frequent).size === frequentConfig.json.frequent.length && frequentConfig.json.frequent.length <= 12 && Array.isArray(frequentAll.json.frequent) && frequentAll.json.frequent.length === 0,
      JSON.stringify({ status: frequentConfig.status, frequent: frequentConfig.json.frequent, all: frequentAll.json.frequent }),
    );

    console.log('\nÁreas');
    const areaId = area.json.area?.id;
    const renamed = await call('PATCH', `/pos/areas/${areaId}`, { name: 'Salón principal' });
    check('renombrar un área', renamed.status === 200 && renamed.json.area?.name === 'Salón principal', why(renamed));
    const second = await call('POST', `/locations/${location.id}/pos/areas`, { name: 'Azotea de prueba' });
    const sorted = await call('PUT', `/locations/${location.id}/pos/areas/order`, { areaIds: [second.json.area?.id, areaId] });
    const sortedFloor = await call('GET', `/locations/${location.id}/pos/floor`);
    const strange = await call('PUT', `/locations/${location.id}/pos/areas/order`, { areaIds: ['no-existe'] });
    await call('DELETE', `/pos/areas/${second.json.area?.id}`);
    check(
      'cambiar el orden de las salas',
      sorted.status === 200 && sortedFloor.json.areas?.[0]?.id === second.json.area?.id && sortedFloor.json.areas?.[1]?.id === areaId && strange.status === 400,
      why(sorted),
    );
    const reopened = await call('POST', `/locations/${location.id}/pos/orders`, { tableId });
    const blocked = await call('DELETE', `/pos/areas/${areaId}`);
    check('no dejar eliminar un área con cuentas abiertas', blocked.status === 409, why(blocked));
    await call('POST', `/pos/orders/${reopened.json.order?.id}/cancel`, { reason: 'Prueba' });
    const removed = await call('DELETE', `/pos/areas/${areaId}`);
    const afterRemoval = await call('GET', `/locations/${location.id}/pos/floor`);
    check('eliminar un área la quita del mapa', removed.status === 200 && afterRemoval.json.areas?.length === 0, why(afterRemoval));
    const again2 = await call('POST', `/locations/${location.id}/pos/areas`, { name: 'Salón principal' });
    check('poder crear otra área con el mismo nombre', again2.status === 201, why(again2));

    console.log('\nFacturación');
    {
      const invoicing = require('../src/lib/invoicing');
      const { billTicket } = require('../src/lib/escpos');
      // Servicio de timbrado simulado: guarda lo que recibe y contesta como el real.
      const received = [];
      const stub = await new Promise((resolve) => {
        const s = require('http').createServer((req, res) => {
          let raw = '';
          req.on('data', (chunk) => (raw += chunk));
          req.on('end', () => {
            received.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null, auth: req.headers.authorization });
            res.setHeader('Content-Type', 'application/json');
            if (req.method === 'DELETE' && req.url.startsWith('/api-lite/cfdis/')) return res.end(JSON.stringify({ Status: req.url.includes('motive=03') ? 'pending' : 'canceled', Message: '' }));
            if (req.url.startsWith('/api-lite/csds/')) return res.end(JSON.stringify({ Rfc: 'EKU9003173C9' }));
            if (req.url === '/api-lite/csds') return res.end(JSON.stringify({ Rfc: 'EKU9003173C9', CsdExpirationDate: '2030-01-01T00:00:00' }));
            if (req.url === '/api-lite/3/cfdis') return res.end(JSON.stringify({ Id: 'fact-1', Complement: { TaxStamp: { Uuid: '11111111-2222-3333-4444-555555555555' } } }));
            if (req.url.startsWith('/cfdi/pdf/issuedLite/')) return res.end(JSON.stringify({ Content: Buffer.from('%PDF-prueba').toString('base64') }));
            res.statusCode = 400;
            res.end(JSON.stringify({ Message: 'No esperado' }));
          });
        });
        s.listen(0, () => resolve(s));
      });
      const keep = { user: process.env.FACTURAMA_USER, password: process.env.FACTURAMA_PASSWORD, url: process.env.FACTURAMA_URL };
      process.env.FACTURAMA_USER = 'prueba';
      process.env.FACTURAMA_PASSWORD = 'secreta';
      process.env.FACTURAMA_URL = `http://127.0.0.1:${stub.address().port}`;
      try {
        staffToken = '';
        const badRfc = await call('PUT', `/locations/${location.id}/pos/fiscal`, { rfc: 'XX', name: 'Prueba', regime: '601', zip: '43600' });
        const savedFiscal = await call('PUT', `/locations/${location.id}/pos/fiscal`, { rfc: 'eku9003173c9', name: 'Escuela Kemper Urgate', regime: '601', zip: '43600' });
        check(
          'guardar los datos fiscales, en mayúsculas y validando el RFC',
          badRfc.status === 400 && savedFiscal.status === 200 && savedFiscal.json.fiscal?.rfc === 'EKU9003173C9' && savedFiscal.json.ready === false,
          why(savedFiscal),
        );
        const blob = Buffer.alloc(900, 7).toString('base64');
        const csd = await call('POST', `/locations/${location.id}/pos/fiscal/csd`, { certificate: blob, privateKey: blob, password: '12345678a' });
        const storedLocation = await prisma.location.findUnique({ where: { id: location.id } });
        const sentCsd = received.find((entry) => entry.url === '/api-lite/csds');
        check(
          'cargar los sellos: van al servicio de timbrado y Quadre no los guarda',
          csd.status === 201 && csd.json.ready === true && sentCsd?.body?.PrivateKeyPassword === '12345678a' && !JSON.stringify(storedLocation).includes('12345678a') && !JSON.stringify(storedLocation).includes(blob),
          why(csd),
        );
        const paidOrder = await prisma.posOrder.create({
          data: {
            locationId: location.id, folio: 990001, status: 'PAGADA', total: '404.00', subtotal: '404.00', closedAt: new Date(),
            payments: { create: [{ method: 'TARJETA', amount: '300.00' }, { method: 'EFECTIVO', amount: '104.00' }] },
          },
        });
        const openOrder = await prisma.posOrder.create({ data: { locationId: location.id, folio: 990002, status: 'ABIERTA' } });
        const oldOrder = await prisma.posOrder.create({ data: { locationId: location.id, folio: 990003, status: 'PAGADA', total: '100.00', closedAt: new Date(Date.now() - 40 * 86400000) } });
        const link = (order) => `/factura/${order.id}?c=${invoicing.orderCode(order.id)}`;
        const wrongCode = await call('GET', `/factura/${paidOrder.id}?c=0000000000`, null, null);
        const seen = await call('GET', link(paidOrder), null, null);
        const unpaid = await call('GET', link(openOrder), null, null);
        const late = await call('GET', link(oldOrder), null, null);
        check(
          'la página de autofactura solo abre con el código del ticket y dice en qué estado está la cuenta',
          wrongCode.status === 404 && seen.status === 200 && seen.json.state === 'DISPONIBLE' && seen.json.total === '404.00' && unpaid.json.state === 'SIN_PAGAR' && late.json.state === 'FUERA_DE_PLAZO',
          `${why(wrongCode)} ${why(seen)} ${why(unpaid)} ${why(late)}`,
        );
        const receiver = { rfc: 'ure180429tm6', name: 'Universidad Robotica Española', regime: '601', zip: '86991', use: 'G03', email: '' };
        const unpaidStamp = await call('POST', link(openOrder), receiver, null);
        const stamped = await call('POST', link(paidOrder), receiver, null);
        const again = await call('POST', link(paidOrder), receiver, null);
        const sent = received.find((entry) => entry.url === '/api-lite/3/cfdis')?.body;
        const item = sent?.Items?.[0];
        check(
          'timbrar la factura de una cuenta pagada, una sola vez y con el IVA desglosado del total',
          unpaidStamp.status === 409 && stamped.status === 201 && stamped.json.state === 'FACTURADA' && stamped.json.invoice?.uuid === '11111111-2222-3333-4444-555555555555' && again.status === 409 &&
            sent?.Issuer?.Rfc === 'EKU9003173C9' && sent?.Receiver?.Rfc === 'URE180429TM6' && sent?.PaymentForm === '04' && sent?.Folio === '1' &&
            item?.Total === 404 && item?.Subtotal === 348.28 && item?.Taxes?.[0]?.Total === 55.72 && received.filter((entry) => entry.url === '/api-lite/3/cfdis').length === 1,
          `${why(unpaidStamp)} ${why(stamped)} ${why(again)} ${JSON.stringify(item)}`,
        );
        const pdf = await fetch(`${base}/factura/${paidOrder.id}/pdf?c=${invoicing.orderCode(paidOrder.id)}`);
        const pdfText = await pdf.text();
        const list = await call('GET', `/locations/${location.id}/pos/invoices`);
        const fiscalAfter = await call('GET', `/locations/${location.id}/pos/fiscal`);
        check(
          'descargar el PDF y ver la factura y el folio usado en la configuración',
          pdf.status === 200 && pdfText === '%PDF-prueba' && list.json.invoices?.length === 1 && list.json.invoices[0].orderFolio === 990001 && fiscalAfter.json.usage?.used === 1 && fiscalAfter.json.usage?.included === 10,
          `${pdf.status} ${why(list)} ${why(fiscalAfter)}`,
        );
        // Otra sucursal del mismo negocio con el mismo RFC usa los sellos sin volver a subirlos.
        const second = await prisma.location.create({ data: { businessId: business.id, name: `Segunda ${stamp}` } });
        const sharedFiscal = await call('PUT', `/locations/${second.id}/pos/fiscal`, { rfc: 'EKU9003173C9', name: 'Escuela Kemper Urgate', regime: '601', zip: '43600' });
        const otherFiscal = await call('PUT', `/locations/${second.id}/pos/fiscal`, { rfc: 'URE180429TM6', name: 'Universidad Robotica', regime: '601', zip: '43600' });
        await call('PUT', `/locations/${second.id}/pos/fiscal`, { rfc: 'EKU9003173C9', name: 'Escuela Kemper Urgate', regime: '601', zip: '43600' });
        const removedShared = await call('DELETE', `/locations/${second.id}/pos/fiscal/csd`);
        const firstAfter = await call('GET', `/locations/${location.id}/pos/fiscal`);
        await call('POST', `/locations/${location.id}/pos/fiscal/csd`, { certificate: blob, privateKey: blob, password: '12345678a' });
        const secondAfter = await call('GET', `/locations/${second.id}/pos/fiscal`);
        await prisma.location.delete({ where: { id: second.id } });
        check(
          'dos sucursales con el mismo RFC comparten los sellos: la segunda queda activa sin subirlos, con otro RFC no, y al retirarlos o reponerlos cambia en las dos',
          sharedFiscal.json.ready === true && otherFiscal.json.ready === false && removedShared.status === 200 && firstAfter.json.ready === false && secondAfter.json.ready === true,
          `${why(sharedFiscal)} ${otherFiscal.json.ready} ${removedShared.status} ${firstAfter.json.ready} ${secondAfter.json.ready}`,
        );
        const issued = (await call('GET', `/locations/${location.id}/pos/invoices`)).json.invoices?.[0];
        const cancelNoMotive = await call('POST', `/locations/${location.id}/pos/invoices/${issued?.id}/cancel`, {});
        const cancelPending = await call('POST', `/locations/${location.id}/pos/invoices/${issued?.id}/cancel`, { motive: '03' });
        const stillInvoiced = await call('GET', link(paidOrder), null, null);
        const cancelled = await call('POST', `/locations/${location.id}/pos/invoices/${issued?.id}/cancel`, { motive: '02' });
        const cancelTwice = await call('POST', `/locations/${location.id}/pos/invoices/${issued?.id}/cancel`, { motive: '02' });
        const freed = await call('GET', link(paidOrder), null, null);
        const afterCancel = (await call('GET', `/locations/${location.id}/pos/invoices`)).json.invoices?.[0];
        check(
          'cancelar una factura: pide motivo, si falta la aceptación queda en espera y la cuenta sigue facturada; ya cancelada no se cancela dos veces, conserva el folio de su cuenta y la cuenta vuelve a poder facturarse',
          cancelNoMotive.status === 400 && cancelPending.json.status === 'CANCELACION_PENDIENTE' && stillInvoiced.json.state === 'FACTURADA' && cancelled.status === 200 && cancelled.json.status === 'CANCELADA' &&
            cancelTwice.status === 409 && freed.json.state === 'DISPONIBLE' && afterCancel?.status === 'CANCELADA' && afterCancel?.orderFolio === 990001,
          `${cancelNoMotive.status} ${why(cancelPending)} ${stillInvoiced.json.state} ${why(cancelled)} ${cancelTwice.status} ${freed.json.state} ${JSON.stringify(afterCancel)}`,
        );
        const surveyLink = `/factura/${paidOrder.id}/encuesta?c=${invoicing.orderCode(paidOrder.id)}`;
        const surveyWrong = await call('POST', `/factura/${paidOrder.id}/encuesta?c=0000000000`, { service: 5, food: 5, wait: 5, recommend: 5 }, null);
        const surveyBad = await call('POST', surveyLink, { service: 6, food: 5, wait: 5, recommend: 5 }, null);
        const surveyBefore = await call('GET', link(paidOrder), null, null);
        const surveyNoConsent = await call('POST', surveyLink, { service: 2, food: 5, wait: 4, recommend: 5, contact: { name: 'Cliente Prueba', phone: '7751234567' } }, null);
        const surveySent = await call('POST', surveyLink, { service: 2, food: 5, wait: 4, recommend: 5, comment: 'Tardaron en atender', contact: { consent: true, name: 'Cliente Prueba', phone: '775 123 4567', birthDay: 11, birthMonth: 8 } }, null);
        const savedContact = await prisma.posCustomer.findFirst({ where: { businessId: business.id, phone: '7751234567' } });
        const surveyAgain = await call('POST', surveyLink, { service: 5, food: 5, wait: 5, recommend: 5 }, null);
        const today = new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10);
        const results = await call('GET', `/locations/${location.id}/pos/surveys?from=${today}&to=${today}`);
        const lowLog = await prisma.posLog.findFirst({ where: { locationId: location.id, action: 'ENCUESTA_BAJA' } });
        check(
          'encuestas: el cliente califica su cuenta una sola vez con el código del ticket, del 1 al 5; la gerencia ve el promedio, las respuestas con su cuenta y las calificaciones bajas, que además quedan en la bitácora; si deja nombre, celular y cumpleaños y acepta ser contactado entra al directorio de clientes, y sin esa aceptación no se guarda',
          surveyWrong.status === 404 && surveyBad.status === 400 && surveyBefore.json.survey?.open === true && surveySent.status === 201 && surveySent.json.survey?.done === true && surveyAgain.status === 409 &&
            results.json.count === 1 && results.json.average === 4 && results.json.questions?.service === 2 && results.json.answers?.[0]?.low === true && results.json.answers?.[0]?.folio === 990001 &&
            results.json.answers?.[0]?.comment === 'Tardaron en atender' && Boolean(lowLog) &&
            surveyNoConsent.status === 400 && savedContact?.source === 'ENCUESTA' && savedContact?.birthDay === 11 && savedContact?.birthMonth === 8 && Boolean(savedContact?.contactOkAt) && results.json.answers?.[0]?.contact === 'Cliente Prueba',
          `${surveyWrong.status} ${surveyBad.status} ${JSON.stringify(surveyBefore.json.survey)} ${why(surveySent)} ${surveyAgain.status} ${why(results)} ${Boolean(lowLog)}`,
        );
        const { surveyDigest, turnDigest } = require('../src/routes/pos');
        const digestExtra = await surveyDigest(location, { openedAt: new Date(Date.now() - 3600000), closedAt: new Date() });
        const digestText = turnDigest(location, { openedAt: new Date(Date.now() - 3600000), closedAt: new Date(), openedByName: 'A', closedByName: 'B', expectedCash: '0', countedCash: '0', difference: '0', notes: null }, { orders: 1, cancelled: 0, methods: [], sales: '404.00', tips: '0', discounts: '0', cashExpenses: '0', cashWithdrawn: '0' }, digestExtra).text;
        const birthdays = await call('GET', `/locations/${location.id}/pos/customers-birthdays?month=8`);
        const otherMonth = await call('GET', `/locations/${location.id}/pos/customers-birthdays?month=9`);
        const exported = await call('GET', `/locations/${location.id}/pos/customers-export`);
        check(
          'resumen y base de clientes: el resumen del turno lleva las encuestas con las calificaciones bajas y su comentario; la lista de cumpleaños trae a quien aceptó promociones en su mes, y la administración descarga la base completa',
          digestExtra.surveys?.count === 1 && digestExtra.surveys?.low === 1 && digestText.includes('Encuestas del turno: 1, calificación 4.0 de 5') && digestText.includes('CALIFICACIONES BAJAS: 1') && digestText.includes('Tardaron en atender') &&
            birthdays.json.customers?.length === 1 && birthdays.json.customers[0].birthDay === 11 && otherMonth.json.customers?.length === 0 &&
            exported.status === 200 && exported.json.customers?.some((customer) => customer.phone === '7751234567' && customer.contactOk === true && customer.source === 'ENCUESTA'),
          `${JSON.stringify(digestExtra.surveys)} ${digestText.split('\n').slice(-4).join(' / ')} ${why(birthdays)} ${otherMonth.json.customers?.length} ${exported.status}`,
        );
        const ticketText = (extra) => Buffer.from(billTicket({ paper: 80 }, { place: 'Prueba', settings: { tips: [] }, table: 'Mesa 1', folio: 1, guests: 1, items: [], discount: 0, total: 10, ...extra }), 'base64').toString('latin1');
        const withBoth = ticketText({ invoiceUrl: invoicing.invoiceUrl(paidOrder.id), canInvoice: true });
        const surveyOnly = ticketText({ invoiceUrl: invoicing.invoiceUrl(paidOrder.id) });
        const partialTicket = ticketText({});
        check(
          'la cuenta impresa lleva el código para calificar la visita, menciona la factura solo si la sucursal factura, y una cuenta parcial no lo lleva',
          withBoth.includes(`/factura/${paidOrder.id}?c=`) && withBoth.includes('Califica tu visita y factura tu consumo') && surveyOnly.includes('Califica tu visita') && !surveyOnly.includes('factura tu consumo') && !partialTicket.includes('Califica tu visita'),
        );
      } finally {
        stub.close();
        ['USER', 'PASSWORD', 'URL'].forEach((key) => {
          const value = keep[key.toLowerCase()];
          if (value === undefined) delete process.env[`FACTURAMA_${key}`];
          else process.env[`FACTURAMA_${key}`] = value;
        });
      }
    }

    console.log('\nInventario');
    {
      const itemId = supply.json.item?.id;
      const invUrl = `/locations/${location.id}/pos/inventory`;
      const stock = await prisma.inventoryStock.findFirst({ where: { locationId: location.id, itemId } });
      // Lo que las recetas dicen que se usó: medio kilo por cada alitas enviada después de la entrada.
      const soldWings = await prisma.posOrderItem.aggregate({ _sum: { quantity: true }, where: { productId: alitas.json.product?.id, sentAt: { gte: stock?.baseAt || new Date() }, status: { not: 'CANCELADO' }, order: { locationId: location.id, status: { not: 'CANCELADA' } } } });
      const used = (soldWings._sum.quantity || 0) * 0.5;
      const before = await call('GET', invUrl, undefined, token);
      const row = before.json.rows?.find((candidate) => candidate.itemId === itemId);
      const noNote = await call('POST', `${invUrl}/adjustments`, { itemId, quantity: -1, note: '' }, token);
      const waste = await call('POST', `${invUrl}/adjustments`, { itemId, quantity: -1, note: 'Se echó a perder' }, token);
      const afterWaste = (await call('GET', invUrl, undefined, token)).json.rows?.find((candidate) => candidate.itemId === itemId);
      const twice = await call('POST', `${invUrl}/counts`, { lines: [{ itemId, counted: 7 }, { itemId, counted: 8 }] }, token);
      const counted = await call('POST', `${invUrl}/counts`, { lines: [{ itemId, counted: 7 }] }, token);
      const minimum = await call('PUT', `${invUrl}/minimum`, { itemId, minimum: 8 }, token);
      const low = await call('GET', invUrl, undefined, token);
      const lowRow = low.json.rows?.find((candidate) => candidate.itemId === itemId);
      const moves = await call('GET', `${invUrl}/moves?itemId=${itemId}`, undefined, token);
      const { lowLines } = require('../src/routes/inventory');
      const digest = await lowLines(location);
      check(
        'inventario: una entrada por compra sube la existencia, lo vendido la baja según la receta, la merma pide motivo, el conteo guarda la diferencia y deja lo contado, y con el mínimo sale el aviso en pantalla y en el resumen del turno',
        stockEmpty.status === 200 && stockEmpty.json.rows?.length === 0 && stockEmpty.json.untracked?.some((candidate) => candidate.itemId === itemId) && stockIn.status === 201 &&
          used > 0 && row?.expected === 10 - used && row?.low === false && noNote.status === 400 && waste.status === 201 && afterWaste?.expected === 9 - used &&
          twice.status === 400 && counted.status === 201 && counted.json.results?.[0]?.expected === 9 - used && counted.json.results?.[0]?.difference === 7 - (9 - used) &&
          minimum.status === 200 && lowRow?.expected === 7 && lowRow?.low === true && low.json.lowCount === 1 && low.json.value === '560.00' &&
          moves.json.moves?.map((move) => move.kind).join(',') === 'CONTEO,AJUSTE,ENTRADA' && digest.some((line) => line.includes('Alas: 7 kg (mínimo 8)')),
        `${stockEmpty.status} ${stockIn.status} usado ${used} ${JSON.stringify(row)} ${noNote.status} ${waste.status} ${twice.status} ${why(counted)} ${JSON.stringify(lowRow)} ${low.json.value} ${JSON.stringify(digest)}`,
      );
    }

    console.log('\nCandados por plan');
    {
      const keepGates = process.env.QUADRE_CANDADOS;
      try {
        staffToken = '';
        delete process.env.QUADRE_CANDADOS;
        await prisma.business.update({ where: { id: business.id }, data: { status: 'ACTIVE', plan: 'BASICO', trialEndsAt: null } });
        const offPartners = await call('GET', `/locations/${location.id}/pos/partners`);
        const offBilling = await call('GET', `/businesses/${business.id}/billing`);
        process.env.QUADRE_CANDADOS = '1';
        // Módulos: Comanda con el módulo de monitor y el de facturación abre esas funciones y suma folios.
        const plansLib = require('../src/lib/plans');
        const invoicingLib = require('../src/lib/invoicing');
        const plain = await prisma.business.findUnique({ where: { id: business.id } });
        const withAddons = { ...plain, addons: ['MONITOR', 'FACTURACION'] };
        const addonNoSub = await call('POST', `/businesses/${business.id}/billing/addons`, { addon: 'MONITOR' });
        const addonUnknown = await call('POST', `/businesses/${business.id}/billing/addons`, { addon: 'OTRO' });
        const basicPartners = await call('GET', `/locations/${location.id}/pos/partners`);
        const basicBooking = await call('POST', `/locations/${location.id}/pos/reservations`, {});
        const basicFloor = await call('GET', `/locations/${location.id}/pos/floor`);
        const basicBilling = await call('GET', `/businesses/${business.id}/billing`);
        const basicStock = await call('GET', `/locations/${location.id}/pos/inventory`);
        const basicRecipes = await call('GET', `/businesses/${business.id}/pos/costing`);
        await prisma.business.update({ where: { id: business.id }, data: { plan: 'PRO' } });
        const proBilling = await call('GET', `/businesses/${business.id}/billing`);
        const proPartners = await call('GET', `/locations/${location.id}/pos/partners`);
        const proBooking = await call('POST', `/locations/${location.id}/pos/reservations`, {});
        await prisma.business.update({ where: { id: business.id }, data: { status: 'TRIAL', plan: 'BASICO', trialEndsAt: new Date(Date.now() + 5 * 86400000) } });
        const trialPartners = await call('GET', `/locations/${location.id}/pos/partners`);
        check(
          'candados por plan: apagados no frenan nada; encendidos, Comanda no entra a socios ni reservaciones pero sigue operando la sala con su enlace de meseros, lleva inventario con sus insumos y recetas, el costo y el margen de cada platillo van desde Salón, Salón sí reserva y no ve socios, durante la prueba se usa todo, y el precio anual son 10 meses; los módulos de Comanda abren monitor y facturación con 50 folios, los folios extra suman 100, y un módulo no se agrega sin plan contratado',
          offPartners.status === 200 && Object.keys(offBilling.json.locked || {}).length === 0 &&
            basicPartners.status === 402 && basicPartners.json.code === 'PLAN' && basicPartners.json.plan === 'Dueño' && basicBooking.status === 402 && basicBooking.json.plan === 'Salón' && basicFloor.status === 200 &&
            basicBilling.json.locked?.sobres === 'Dueño' && basicBilling.json.locked?.monitor === 'Salón' && basicBilling.json.locked?.costeo === 'Salón' && !basicBilling.json.locked?.inventario && basicStock.status === 200 && basicRecipes.status === 200 && !proBilling.json.locked?.costeo && !basicBilling.json.locked?.enlaceMeseros &&
            basicBilling.json.plans?.length === 3 && basicBilling.json.plans.every((plan) => plan.yearly === plan.price * 10) &&
            proPartners.status === 402 && proBooking.status !== 402 && trialPartners.status === 200 &&
            !plansLib.allows(plain, 'monitor') && plansLib.allows(withAddons, 'monitor') && plansLib.allows(withAddons, 'facturacion') && !plansLib.allows(withAddons, 'socios') &&
            invoicingLib.foliosFor(plain) === 0 && invoicingLib.foliosFor(withAddons) === 50 && invoicingLib.foliosFor({ ...plain, plan: 'PRO', addons: ['FOLIOS'] }) === 200 &&
            basicBilling.json.addons?.map((addon) => addon.id).join(',') === 'FACTURACION,MONITOR,CARTA' && basicBilling.json.addons.every((addon) => addon.price === 99 && addon.active === false) &&
            plansLib.addonOfLookup(plansLib.addonKey('FOLIOS', 'ANUAL')) === 'FOLIOS' && plansLib.tierOfLookup(plansLib.addonKey('MONITOR')) === null && [409, 503].includes(addonNoSub.status) && addonUnknown.status === 400,
          `${why(offPartners)} ${why(basicPartners)} ${why(basicBooking)} ${basicFloor.status} ${JSON.stringify(basicBilling.json.locked)} ${proPartners.status} ${proBooking.status} ${trialPartners.status}`,
        );
      } finally {
        if (keepGates === undefined) delete process.env.QUADRE_CANDADOS;
        else process.env.QUADRE_CANDADOS = keepGates;
      }
    }
  } finally {
    server.close();
    // Limpieza en orden, para no chocar con las relaciones.
    await prisma.payrollPeriod.deleteMany({ where: { businessId: business.id } });
    await prisma.posOrder.deleteMany({ where: { locationId: location.id } });
    await prisma.menuProduct.deleteMany({ where: { businessId: business.id } });
    await prisma.modifierGroup.deleteMany({ where: { businessId: business.id } });
    await prisma.menuCategory.deleteMany({ where: { businessId: business.id } });
    await prisma.business.delete({ where: { id: business.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }

  console.log(`\nResultado: ${passed} bien, ${failed} con falla\n`);
  process.exitCode = failed ? 1 : 0;
}

main().catch(async (error) => {
  console.error('\nLa prueba se detuvo por un error:\n', error);
  await prisma.$disconnect();
  process.exitCode = 1;
});
