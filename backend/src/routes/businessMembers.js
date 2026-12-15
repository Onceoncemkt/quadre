const { Router } = require('express');
const { z } = require('zod');
const { prisma } = require('../lib/prisma');
const { hashPassword } = require('../lib/auth');
const { authMiddleware } = require('../middleware/auth');
const { requireRole } = require('../middleware/requireRole');

const businessMembersRouter = Router();

const createMemberSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(8),
  role: z.enum(['OWNER', 'ADMIN', 'MANAGER', 'STAFF']),
  locationId: z.string().trim().min(1).nullable().optional(),
});

businessMembersRouter.post(
  '/businesses/:businessId/members',
  authMiddleware,
  requireRole((req) => req.params.businessId, ['OWNER', 'ADMIN']),
  async (req, res, next) => {
    try {
      const { businessId } = req.params;
      const parsed = createMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Payload inválido', details: parsed.error.flatten() });
        return;
      }

      const payload = parsed.data;
      // Otro dueño, con el mismo acceso completo, solo lo puede dar un dueño.
      if (payload.role === 'OWNER' && req.membership.role !== 'OWNER') {
        res.status(403).json({ ok: false, error: 'Solo un dueño puede agregar a otro dueño' });
        return;
      }
      const email = payload.email.toLowerCase();
      const locationId = payload.locationId ?? null;

      if (locationId) {
        const location = await prisma.location.findUnique({
          where: { id: locationId },
          select: { id: true, businessId: true },
        });
        if (!location || location.businessId !== businessId) {
          res.status(400).json({ ok: false, error: 'Sucursal inválida para este negocio' });
          return;
        }
      }

      const existingUser = await prisma.user.findUnique({
        where: { email },
      });

      if (existingUser) {
        const existingMembership = await prisma.membership.findUnique({
          where: {
            userId_businessId: {
              userId: existingUser.id,
              businessId,
            },
          },
        });

        if (existingMembership) {
          res.status(409).json({ ok: false, error: 'Ese usuario ya pertenece a este negocio' });
          return;
        }

        const membership = await prisma.membership.create({
          data: {
            userId: existingUser.id,
            businessId,
            role: payload.role,
            locationId,
          },
          include: {
            user: { select: { id: true, name: true, email: true } },
            location: { select: { id: true, name: true } },
          },
        });

        res.status(201).json({
          ok: true,
          // Ya tenía cuenta en Quadre: conserva su contraseña, la que se escribió aquí no se aplica.
          existing: true,
          member: {
            id: membership.id,
            name: membership.user.name,
            email: membership.user.email,
            role: membership.role,
            locationId: membership.locationId,
            locationName: membership.location?.name || null,
          },
        });
        return;
      }

      const passwordHash = await hashPassword(payload.password);
      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: payload.name,
            email,
            passwordHash,
          },
          select: { id: true, name: true, email: true },
        });

        const membership = await tx.membership.create({
          data: {
            userId: user.id,
            businessId,
            role: payload.role,
            locationId,
          },
          include: {
            location: { select: { id: true, name: true } },
          },
        });

        return { user, membership };
      });

      res.status(201).json({
        ok: true,
        member: {
          id: created.membership.id,
          name: created.user.name,
          email: created.user.email,
          role: created.membership.role,
          locationId: created.membership.locationId,
          locationName: created.membership.location?.name || null,
        },
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        res.status(409).json({ ok: false, error: 'Ese usuario ya pertenece a este negocio' });
        return;
      }
      next(error);
    }
  },
);

businessMembersRouter.get(
  '/businesses/:businessId/members',
  authMiddleware,
  requireRole((req) => req.params.businessId),
  async (req, res, next) => {
    try {
      const { businessId } = req.params;
      const memberships = await prisma.membership.findMany({
        where: { businessId },
        include: {
          user: { select: { name: true, email: true } },
          location: { select: { name: true } },
        },
      });

      res.status(200).json({
        ok: true,
        items: memberships.map((membership) => ({
          id: membership.id,
          name: membership.user.name,
          email: membership.user.email,
          role: membership.role,
          locationId: membership.locationId,
          locationName: membership.location?.name || null,
        })),
      });
    } catch (error) {
      next(error);
    }
  },
);

// Ponerle una contraseña nueva a alguien del equipo que no puede entrar. Solo un dueño, y solo si
// esa persona no tiene acceso a negocios de otros dueños: su cuenta es la misma en todos.
businessMembersRouter.post(
  '/businesses/:businessId/members/:memberId/password',
  authMiddleware,
  requireRole((req) => req.params.businessId, ['OWNER']),
  async (req, res, next) => {
    try {
      const parsed = z.object({ password: z.string().min(8).max(200) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'La contraseña lleva al menos 8 caracteres' });
        return;
      }
      const { businessId, memberId } = req.params;
      const membership = await prisma.membership.findFirst({ where: { id: memberId, businessId }, include: { user: { select: { id: true, name: true } } } });
      if (!membership) {
        res.status(404).json({ ok: false, error: 'Esa persona no pertenece a este negocio' });
        return;
      }
      if (membership.userId === req.userId) {
        res.status(400).json({ ok: false, error: 'Tu propia contraseña se cambia en "Tu contraseña"' });
        return;
      }
      const [theirs, mine] = await Promise.all([
        prisma.membership.findMany({ where: { userId: membership.userId }, select: { businessId: true } }),
        prisma.membership.findMany({ where: { userId: req.userId, role: 'OWNER' }, select: { businessId: true } }),
      ]);
      const owned = new Set(mine.map((row) => row.businessId));
      if (theirs.some((row) => !owned.has(row.businessId))) {
        res.status(409).json({ ok: false, error: 'Esa persona también tiene acceso a otro negocio que no es tuyo. Su contraseña la cambia desde su propia cuenta.' });
        return;
      }
      await prisma.user.update({ where: { id: membership.userId }, data: { passwordHash: await hashPassword(parsed.data.password), passwordChangedAt: new Date() } });
      res.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  },
);

const updateMemberSchema = z.object({ role: z.enum(['OWNER', 'ADMIN', 'MANAGER', 'STAFF']) });

// Un negocio siempre conserva al menos un dueño: no se puede bajar de rol ni quitar al último.
async function lastOwner(businessId, membership) {
  if (membership.role !== 'OWNER') return false;
  const owners = await prisma.membership.count({ where: { businessId, role: 'OWNER' } });
  return owners <= 1;
}

// Cambiar el rol de alguien del equipo. Solo un dueño.
businessMembersRouter.patch(
  '/businesses/:businessId/members/:memberId',
  authMiddleware,
  requireRole((req) => req.params.businessId, ['OWNER']),
  async (req, res, next) => {
    try {
      const parsed = updateMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'Rol inválido' });
        return;
      }
      const { businessId, memberId } = req.params;
      const membership = await prisma.membership.findFirst({ where: { id: memberId, businessId }, include: { user: { select: { name: true, email: true } }, location: { select: { name: true } } } });
      if (!membership) {
        res.status(404).json({ ok: false, error: 'Esa persona no pertenece a este negocio' });
        return;
      }
      if (parsed.data.role !== 'OWNER' && (await lastOwner(businessId, membership))) {
        res.status(409).json({ ok: false, error: 'Es el único dueño del negocio. Agrega primero a otro dueño.' });
        return;
      }
      const updated = await prisma.membership.update({ where: { id: membership.id }, data: { role: parsed.data.role } });
      res.status(200).json({
        ok: true,
        member: { id: updated.id, name: membership.user.name, email: membership.user.email, role: updated.role, locationId: updated.locationId, locationName: membership.location?.name || null },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Quitar a alguien del negocio. Su cuenta sigue existiendo; solo pierde el acceso a este negocio.
businessMembersRouter.delete(
  '/businesses/:businessId/members/:memberId',
  authMiddleware,
  requireRole((req) => req.params.businessId, ['OWNER']),
  async (req, res, next) => {
    try {
      const { businessId, memberId } = req.params;
      const membership = await prisma.membership.findFirst({ where: { id: memberId, businessId } });
      if (!membership) {
        res.status(404).json({ ok: false, error: 'Esa persona no pertenece a este negocio' });
        return;
      }
      if (membership.userId === req.userId) {
        res.status(409).json({ ok: false, error: 'No puedes quitarte a ti mismo. Pídeselo a otro dueño.' });
        return;
      }
      if (await lastOwner(businessId, membership)) {
        res.status(409).json({ ok: false, error: 'Es el único dueño del negocio. Agrega primero a otro dueño.' });
        return;
      }
      await prisma.membership.delete({ where: { id: membership.id } });
      res.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  },
);

module.exports = { businessMembersRouter };
