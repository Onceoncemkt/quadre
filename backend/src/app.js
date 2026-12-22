const express = require('express');
const cors = require('cors');
const { healthRouter } = require('./routes/health');
const { waitlistRouter } = require('./routes/waitlist');
const { authRouter } = require('./routes/auth');
const { meRouter } = require('./routes/me');
const { shiftClosingsRouter } = require('./routes/shiftClosings');
const { businessMembersRouter } = require('./routes/businessMembers');
const { dashboardSummaryRouter } = require('./routes/dashboardSummary');
const { requisitionsRouter } = require('./routes/requisitions');
const { expensesRouter } = require('./routes/expenses');
const { envelopesRouter } = require('./routes/envelopes');
const { payablesRouter } = require('./routes/payables');
const { moneyAccountsRouter } = require('./routes/moneyAccounts');
const { employeesRouter } = require('./routes/employees');
const { payrollRouter } = require('./routes/payroll');
const { posRouter } = require('./routes/pos');
const { billingRouter, billingWebhook } = require('./routes/billing');
const { invoicingRouter } = require('./routes/invoicing');
const { inventoryRouter } = require('./routes/inventory');
const { onboardingRouter } = require('./routes/onboarding');
const { branchesRouter } = require('./routes/branches');
const { cartaRouter } = require('./routes/carta');
const { demoRouter } = require('./routes/demo');
const { hqRouter } = require('./routes/hq');
const { planGate } = require('./lib/planGate');

const app = express();

app.set('trust proxy', 1);
// Los avisos de Stripe llegan sin interpretar: su firma se calcula sobre el cuerpo tal cual.
app.post('/billing/webhook', express.raw({ type: 'application/json' }), billingWebhook);
// Las fotos de la carta llegan como texto y pesan más que el resto de las peticiones.
app.use(/^\/businesses\/[^/]+\/pos\/carta-photos\/[^/]+$/, express.json({ limit: '400kb' }));
app.use(express.json());

function isAllowedOrigin(origin) {
  if (!origin) return true;

  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const isQuadre = /^https:\/\/([a-z0-9-]+\.)?quadre\.mx$/i.test(origin);
  const isVercel = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin);

  return isLocalhost || isQuadre || isVercel;
}

// Los pedidos del menú web llegan desde el sitio del restaurante, que vive en
// otro dominio: esta ruta pública acepta cualquier origen (la protege su llave).
app.use('/pos/web', cors({ origin: true, methods: ['POST', 'OPTIONS'], allowedHeaders: ['Content-Type'] }));

const appCors =
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('CORS origin no permitido'));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Pos-Staff'],
  });
// Todo lo demás solo se abre a los dominios de Quadre.
app.use((req, res, next) => (req.path.startsWith('/pos/web/') ? next() : appCors(req, res, next)));

// Funciones fuera del plan del negocio (solo con los candados encendidos).
app.use(planGate);

app.use(healthRouter);
app.use(waitlistRouter);
app.use('/auth', authRouter);
app.use(meRouter);
app.use(shiftClosingsRouter);
app.use(businessMembersRouter);
app.use(dashboardSummaryRouter);
app.use(requisitionsRouter);
app.use(expensesRouter);
app.use(envelopesRouter);
app.use(payablesRouter);
app.use(moneyAccountsRouter);
app.use(employeesRouter);
app.use(payrollRouter);
app.use(billingRouter);
app.use(invoicingRouter);
app.use(inventoryRouter);
app.use(onboardingRouter);
app.use(branchesRouter);
app.use(cartaRouter);
app.use(demoRouter);
app.use(hqRouter);
app.use(posRouter);

app.use((err, _req, res, _next) => {
  if (err && err.message === 'CORS origin no permitido') {
    res.status(403).json({ ok: false, error: err.message });
    return;
  }

  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({ ok: false, error: 'Error interno del servidor' });
});

module.exports = { app };
