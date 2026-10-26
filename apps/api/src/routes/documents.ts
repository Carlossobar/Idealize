import express, { Router } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import { addDocument, deleteDocument, listDocuments } from '@idealize/db';
import { badRequest, notFound } from '../errors.js';
import { pathParam } from '../params.js';
import { currentUser } from '../middleware/authenticate.js';
import { currentMembership, requireRole } from '../middleware/authorize.js';
import { extractText, mediaTypeFor } from '../documents/extract.js';

/** Igual que el CHECK de la base: más grande no es una descripción, es un anexo. */
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Documentos que describen el proyecto (ID-196).
 *
 * El archivo viaja como cuerpo crudo y el nombre en `X-File-Name` (codificado
 * con encodeURIComponent): un archivo por petición, sin multipart y sin otra
 * dependencia.
 */
export function documentRoutes(pool: Pool): Router {
  const router = Router();

  router.get('/:proyectoId/documentos', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ documents: await listDocuments(pool, currentMembership(req).projectId) });
  });

  router.post(
    '/:proyectoId/documentos',
    requireRole(pool, 'editor'),
    // Después de autorizar: alguien sin acceso no consigue ni que se lea el cuerpo.
    express.raw({ type: () => true, limit: MAX_BYTES }),
    async (req, res) => {
      const cabecera = req.header('x-file-name');
      if (!cabecera) throw badRequest('Falta el nombre del archivo (cabecera X-File-Name).');

      let nombre: string;
      try {
        nombre = decodeURIComponent(cabecera).trim();
      } catch {
        throw badRequest('El nombre del archivo está mal codificado.');
      }
      // Solo el nombre: una ruta que venga en él no significa nada acá.
      nombre = nombre.split(/[\\/]/).pop()!.slice(0, 200);
      if (nombre === '') throw badRequest('El archivo no tiene nombre.');

      const contenido: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const mediaType = mediaTypeFor(nombre);
      const texto = await extractText(mediaType, contenido);

      const documento = await addDocument(pool, {
        projectId: currentMembership(req).projectId,
        name: nombre,
        mediaType,
        content: contenido,
        extractedText: texto,
        uploadedBy: currentUser(req).sub,
      });
      res.status(201).json(documento);
    },
  );

  router.delete(
    '/:proyectoId/documentos/:documentoId',
    requireRole(pool, 'editor'),
    async (req, res) => {
      const documentId = pathParam(req, 'documentoId');
      // Un id que ni siquiera es uuid es tan inexistente como uno inventado.
      if (!z.uuid().safeParse(documentId).success) throw notFound();

      const borrado = await deleteDocument(pool, {
        projectId: currentMembership(req).projectId,
        documentId,
        actorId: currentUser(req).sub,
      });
      if (!borrado) throw notFound();
      res.status(204).end();
    },
  );

  return router;
}
