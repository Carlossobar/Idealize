import { Router } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import {
  addLink,
  deleteLink,
  findProjectById,
  findSourceBrief,
  listLinks,
  listSources,
  saveSourceBrief,
  sourceTextsFor,
} from '@idealize/db';
import type { SourceAssistants } from '@idealize/agents';
import { AddLink, type ProjectSource, type SourceBrief } from '@idealize/schemas';
import { parseBody } from '../body.js';
import { HttpError, conflict, notFound, unavailable } from '../errors.js';
import { readLink, type ReadLinkDeps } from '../links/read-link.js';
import { currentUser } from '../middleware/authenticate.js';
import { currentMembership, requireRole } from '../middleware/authorize.js';
import { pathParam } from '../params.js';

export interface SourceDeps {
  /** C2 y S1. Sin ellos, las fuentes se cargan igual pero el brief responde 503. */
  assistants?: SourceAssistants;
  /** Inyectable para probar la lectura de enlaces sin salir a la red. */
  readLinkDeps?: ReadLinkDeps;
}

/** Las fuentes cambiaron desde el brief: se agregó, se borró o se renumeró alguna. */
export function briefIsStale(brief: SourceBrief | null, sources: ProjectSource[]): boolean {
  if (brief === null) return sources.length > 0;
  const firma = (lista: ProjectSource[]) => lista.map((s) => `${s.n}:${s.id}`).join('|');
  return firma(brief.sources) !== firma(sources);
}

/**
 * Fuentes de referencia del proyecto: documentos y enlaces numerados, y el
 * brief que S1 escribe a partir de ellos.
 *
 * Los documentos se suben por `…/documentos` (ID-196); acá se agregan los
 * enlaces y se lista todo junto, con la numeración con que se citan.
 */
export function sourceRoutes(pool: Pool, deps: SourceDeps = {}): Router {
  const router = Router();

  router.get('/:proyectoId/fuentes', requireRole(pool, 'viewer'), async (req, res) => {
    const { projectId } = currentMembership(req);
    const [sources, links, brief] = await Promise.all([
      listSources(pool, projectId),
      listLinks(pool, projectId),
      findSourceBrief(pool, projectId),
    ]);
    res.json({ sources, links, brief, briefStale: briefIsStale(brief, sources) });
  });

  router.post('/:proyectoId/enlaces', requireRole(pool, 'editor'), async (req, res) => {
    const { url } = parseBody(AddLink, req.body);
    const pagina = await readLink(url, deps.readLinkDeps);
    const enlace = await addLink(pool, {
      projectId: currentMembership(req).projectId,
      url: pagina.url,
      title: pagina.title,
      description: pagina.description,
      extractedText: pagina.text,
      addedBy: currentUser(req).sub,
    });
    res.status(201).json(enlace);
  });

  router.delete('/:proyectoId/enlaces/:enlaceId', requireRole(pool, 'editor'), async (req, res) => {
    const linkId = pathParam(req, 'enlaceId');
    if (!z.uuid().safeParse(linkId).success) throw notFound();
    const borrado = await deleteLink(pool, {
      projectId: currentMembership(req).projectId,
      linkId,
      actorId: currentUser(req).sub,
    });
    if (!borrado) throw notFound();
    res.status(204).end();
  });

  /** Escribe (o reescribe) el brief con las fuentes que hay ahora. */
  router.post('/:proyectoId/fuentes/brief', requireRole(pool, 'editor'), async (req, res) => {
    if (deps.assistants === undefined) {
      throw unavailable(
        'El brief de fuentes no está configurado en este entorno.',
        'BRIEF_NO_CONFIGURADO',
      );
    }
    const { projectId } = currentMembership(req);
    const [proyecto, fuentes] = await Promise.all([
      findProjectById(pool, projectId),
      sourceTextsFor(pool, projectId),
    ]);
    if (proyecto === null) throw notFound();
    if (fuentes.length === 0) {
      throw conflict('Agrega al menos un documento o enlace antes de pedir el brief.', 'SIN_FUENTES');
    }

    let contenido;
    try {
      contenido = await deps.assistants.writeBrief({
        project: { title: proyecto.title, rawIdea: proyecto.rawIdea },
        sources: fuentes.map(({ n, kind, name, url, text }) => ({ n, kind, name, url, text })),
      });
    } catch (error) {
      console.warn('S1 no pudo escribir el brief:', error instanceof Error ? error.message : error);
      throw new HttpError(
        502,
        'No se pudo escribir el brief ahora. Las fuentes quedaron guardadas; inténtalo de nuevo en un momento.',
        'BRIEF_NO_DISPONIBLE',
      );
    }

    const brief = await saveSourceBrief(pool, {
      projectId,
      content: contenido,
      sources: fuentes.map(({ text: _texto, ...fuente }) => fuente),
      generatedBy: currentUser(req).sub,
    });
    res.status(201).json(brief);
  });

  return router;
}
