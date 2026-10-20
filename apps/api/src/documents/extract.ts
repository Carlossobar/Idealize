import { extractText as extraerPdf, getDocumentProxy } from 'unpdf';
import mammoth from 'mammoth';
import type { DocumentMediaType } from '@idealize/schemas';

/**
 * Extracción de texto de los documentos del proyecto (ID-196).
 *
 * A1 lee texto, no archivos: se extrae una vez al subir, para que un PDF que
 * no tiene texto (un escaneo) se rechace con la persona todavía mirando, y no
 * aparezca como un hueco silencioso en la especificación.
 */
export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentError';
  }
}

/** Tope del texto guardado por documento. Más que esto no es una descripción. */
export const MAX_TEXT_CHARS = 200_000;

const POR_EXTENSION: Record<string, DocumentMediaType> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
};

/**
 * Formato por la extensión del nombre. El tipo que declara el navegador no
 * sirve de mucho: para un `.md` suele mandar vacío o `application/octet-stream`.
 */
export function mediaTypeFor(fileName: string): DocumentMediaType {
  const extension = fileName.toLowerCase().split('.').pop() ?? '';
  const tipo = POR_EXTENSION[extension];
  if (tipo === undefined) {
    throw new DocumentError(
      'Formato no soportado. Sube un PDF, un Word (.docx), un Markdown o un texto plano.',
    );
  }
  return tipo;
}

/** Los primeros bytes dicen qué es el archivo de verdad, diga lo que diga su nombre. */
function verificarFirma(tipo: DocumentMediaType, contenido: Buffer): void {
  const firma = contenido.subarray(0, 4).toString('latin1');
  if (tipo === 'application/pdf' && !firma.startsWith('%PDF')) {
    throw new DocumentError('El archivo se llama .pdf pero no es un PDF.');
  }
  if (tipo.includes('wordprocessingml') && firma !== 'PK\u0003\u0004') {
    throw new DocumentError('El archivo se llama .docx pero no es un documento de Word.');
  }
}

/** Espacios y saltos de línea razonables: el texto extraído de un PDF viene ruidoso. */
function normalizar(texto: string): string {
  return texto
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractText(tipo: DocumentMediaType, contenido: Buffer): Promise<string> {
  if (contenido.length === 0) throw new DocumentError('El archivo está vacío.');
  verificarFirma(tipo, contenido);

  let texto: string;
  try {
    if (tipo === 'application/pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(contenido));
      texto = (await extraerPdf(pdf, { mergePages: true })).text;
    } else if (tipo.includes('wordprocessingml')) {
      texto = (await mammoth.extractRawText({ buffer: contenido })).value;
    } else {
      texto = new TextDecoder('utf-8').decode(contenido);
    }
  } catch {
    throw new DocumentError('No se pudo leer el archivo. ¿Está dañado o protegido con contraseña?');
  }

  const limpio = normalizar(texto);
  if (limpio === '') {
    throw new DocumentError(
      tipo === 'application/pdf'
        ? 'El PDF no tiene texto que leer: parece un escaneo. Súbelo con texto seleccionable.'
        : 'El documento no tiene texto.',
    );
  }
  return limpio.slice(0, MAX_TEXT_CHARS);
}
