const { prisma } = require('./prisma');

// Una sesión deja de servir cuando la contraseña se cambió después de abrirla.
// Se recuerda un minuto por cuenta para no consultar la base en cada llamada;
// al cambiar la contraseña se actualiza al instante.
const TTL_MS = 60 * 1000;
const cache = new Map();

async function passwordChangedAt(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordChangedAt: true } });
  const value = user && user.passwordChangedAt ? user.passwordChangedAt.getTime() : 0;
  cache.set(userId, { at: Date.now(), value });
  return value;
}

function rememberPasswordChange(userId, date) {
  cache.set(userId, { at: Date.now(), value: date.getTime() });
}

async function sessionRevoked(payload) {
  if (!payload || typeof payload.userId !== 'string') return false;
  const changed = await passwordChangedAt(payload.userId);
  return changed > 0 && Number(payload.iat || 0) * 1000 < changed;
}

const REVOKED = { ok: false, code: 'SESION_CERRADA', error: 'La contraseña de esta cuenta cambió. Entra otra vez.' };

module.exports = { sessionRevoked, rememberPasswordChange, REVOKED };
