import { Router } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import {
  addMember,
  auditForProject,
  changeRole,
  createProject,
  findProjectById,
  findUserById,
  findUserForLogin,
  listArtifacts,
  listMembersWithUsers,
  listProjectsFor,
  removeMember,
  updateProject,
} from '@idealize/db';
import type { SourceAssistants } from '@idealize/agents';
import { ProjectRole, StageId, cleanTitle, titleFromIdea } from '@idealize/schemas';
import { badRequest, notFound } from '../errors.js';
import { parseBody as parse } from '../body.js';
import { pathParam } from '../params.js';
import { currentUser } from '../middleware/authenticate.js';
import { currentMembership, requireRole } from '../middleware/authorize.js';

const CrearProyecto = z.object({
  /** Sin título, la API lo propone a partir de la idea (C2). */
  title: z.string().trim().min(1).max(200).optional(),
  rawIdea: z.string().trim().min(1),
});

/** Lo que se espera a C2 antes de usar la primera frase: crear un proyecto no puede colgarse. */
export const TITLE_TIMEOUT_MS = 8_000;

/**
 * Título corto que resume la idea. Si C2 no está, tarda o falla, sale de la
 * primera frase de la idea: el proyecto se crea igual y el título se edita.
 */
async function tituloPara(rawIdea: string, titulador?: SourceAssistants): Promise<string> {
  if (titulador !== undefined) {
    try {
      const titulo = await Promise.race([
        titulador.suggestTitle(rawIdea),
        new Promise<never>((_, rechazar) =>
          setTimeout(() => rechazar(new Error('C2 tardó demasiado')), TITLE_TIMEOUT_MS).unref?.(),
        ),
      ]);
      const limpio = cleanTitle(titulo);
      if (limpio) return limpio.slice(0, 200);
    } catch (error) {
      console.warn('C2 no propuso título:', error instanceof Error ? error.message : error);
    }
  }
  return titleFromIdea(rawIdea).slice(0, 200) || 'Proyecto sin título';
}

const ActualizarProyecto = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    currentStage: StageId.optional(),
    /** Versión que el cliente leyó. Sin ella no hay forma de detectar conflictos. */
    version: z.number().int().min(1),
  })
  .refine(
    (valor) => valor.title !== undefined || valor.currentStage !== undefined,
    'No hay nada que cambiar.',
  );

/** Se invita por id o por correo: la interfaz conoce correos, no ids. */
const InvitarMiembro = z
  .object({
    userId: z.uuid().optional(),
    email: z.email().optional(),
    role: ProjectRole.exclude(['owner']),
  })
  .refine((v) => (v.userId === undefined) !== (v.email === undefined), {
    message: 'Indica userId o email, uno de los dos.',
  });

const CambiarRol = z.object({ role: ProjectRole.exclude(['owner']) });

export function projectRoutes(pool: Pool, titulador?: SourceAssistants): Router {
  const router = Router();

  /** Solo los proyectos donde el usuario participa. Nunca "todos". */
  router.get('/', async (req, res) => {
    res.json({ projects: await listProjectsFor(pool, currentUser(req).sub) });
  });

  router.post('/', async (req, res) => {
    const datos = parse(CrearProyecto, req.body);
    const title = datos.title ?? (await tituloPara(datos.rawIdea, titulador));
    const proyecto = await createProject(pool, {
      title,
      rawIdea: datos.rawIdea,
      ownerId: currentUser(req).sub,
    });
    res.status(201).json(proyecto);
  });

  router.get('/:proyectoId', requireRole(pool, 'viewer'), async (req, res) => {
    const proyecto = await findProjectById(pool, currentMembership(req).projectId);
    // La membresía existía, así que el proyecto también; si no, es una carrera
    // con un borrado y la respuesta correcta sigue siendo la misma.
    if (proyecto === null) throw notFound();
    res.json({ ...proyecto, role: currentMembership(req).role });
  });

  router.patch('/:proyectoId', requireRole(pool, 'editor'), async (req, res) => {
    const datos = parse(ActualizarProyecto, req.body);
    const { projectId } = currentMembership(req);

    res.json(
      await updateProject(pool, {
        id: projectId,
        expectedVersion: datos.version,
        actorId: currentUser(req).sub,
        ...(datos.title !== undefined ? { title: datos.title } : {}),
        ...(datos.currentStage !== undefined ? { currentStage: datos.currentStage } : {}),
      }),
    );
  });

  router.get('/:proyectoId/miembros', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ members: await listMembersWithUsers(pool, currentMembership(req).projectId) });
  });

  /** Invitar es potestad del dueño: el acceso siempre es por invitación explícita. */
  router.post('/:proyectoId/miembros', requireRole(pool, 'owner'), async (req, res) => {
    const datos = parse(InvitarMiembro, req.body);
    const { projectId } = currentMembership(req);

    // Solo el dueño llega acá, y a quien invita le tiene que poder decir si esa
    // persona todavía no tiene cuenta: es la información que necesita para
    // pedirle que se registre.
    const invitado =
      datos.userId !== undefined
        ? await findUserById(pool, datos.userId)
        : ((await findUserForLogin(pool, datos.email!))?.user ?? null);
    if (invitado === null) {
      throw badRequest('No hay una cuenta con ese correo. Pídele que se registre primero.');
    }

    const membresia = await addMember(pool, {
      projectId,
      userId: invitado.id,
      role: datos.role,
      invitedBy: currentUser(req).sub,
    });
    res.status(201).json(membresia);
  });

  router.patch(
    '/:proyectoId/miembros/:usuarioId',
    requireRole(pool, 'owner'),
    async (req, res) => {
      const { role } = parse(CambiarRol, req.body);
      const membresia = await changeRole(pool, {
        projectId: currentMembership(req).projectId,
        userId: pathParam(req, 'usuarioId'),
        role,
        actorId: currentUser(req).sub,
      });
      if (membresia === null) throw notFound('Ese miembro no existe, o es el dueño.');
      res.json(membresia);
    },
  );

  router.delete(
    '/:proyectoId/miembros/:usuarioId',
    requireRole(pool, 'owner'),
    async (req, res) => {
      const quitado = await removeMember(pool, {
        projectId: currentMembership(req).projectId,
        userId: pathParam(req, 'usuarioId'),
        actorId: currentUser(req).sub,
      });
      if (!quitado) throw notFound('Ese miembro no existe, o es el dueño.');
      res.status(204).end();
    },
  );

  /** Secciones aprobadas del proyecto (ID-95): lo que sobrevive a las corridas. */
  router.get('/:proyectoId/artefactos', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ artifacts: await listArtifacts(pool, currentMembership(req).projectId) });
  });

  router.get('/:proyectoId/bitacora', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ entries: await auditForProject(pool, currentMembership(req).projectId) });
  });

  return router;
}
