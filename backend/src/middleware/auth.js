const { verifyAuthToken } = require('../lib/auth');
const { sessionRevoked, REVOKED } = require('../lib/sessions');

function authMiddleware(req, res, next) {
  const authorization = req.headers.authorization || '';
  const [scheme, token] = authorization.split(' ');

  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ ok: false, error: 'Token Bearer requerido' });
    return;
  }

  let payload;
  try {
    payload = verifyAuthToken(token);
  } catch (_error) {
    res.status(401).json({ ok: false, error: 'Token inválido o expirado' });
    return;
  }
  sessionRevoked(payload)
    .then((revoked) => {
      if (revoked) {
        res.status(401).json(REVOKED);
        return;
      }
      req.userId = payload.userId;
      next();
    })
    .catch(next);
}

module.exports = { authMiddleware };
