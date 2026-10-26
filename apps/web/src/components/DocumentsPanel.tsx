import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import type { ProjectDocument } from '@idealize/schemas';
import { ApiError, api } from '../api/client';

/** Lo que el selector de archivos ofrece. La API valida igual: esto solo orienta. */
export const ACCEPTED = '.pdf,.docx,.md,.markdown,.txt';
export const MAX_BYTES = 10 * 1024 * 1024;

const tamano = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * Sube archivos de a uno, en orden, y devuelve qué falló y por qué. Un archivo
 * rechazado no detiene a los demás: de cinco documentos, un escaneo sin texto
 * no tiene por qué dejar afuera a los otros cuatro.
 */
export async function uploadAll(projectId: string, archivos: File[]): Promise<string[]> {
  const errores: string[] = [];
  for (const archivo of archivos) {
    if (archivo.size > MAX_BYTES) {
      errores.push(`${archivo.name}: pasa el máximo de 10 MB.`);
      continue;
    }
    try {
      await api.uploadDocument(projectId, archivo);
    } catch (cause) {
      errores.push(`${archivo.name}: ${cause instanceof ApiError ? cause.message : 'no se pudo subir.'}`);
    }
  }
  return errores;
}

/** Documentos que describen el proyecto (ID-196). */
export function DocumentsPanel({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const [documentos, setDocumentos] = useState<ProjectDocument[] | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [subiendo, setSubiendo] = useState(false);

  const cargar = useCallback(
    () => api.documents(projectId).then((r) => setDocumentos(r.documents)),
    [projectId],
  );
  useEffect(() => {
    cargar().catch(() => setErrores(['No se pudieron cargar los documentos.']));
  }, [cargar]);

  const subir = async (evento: ChangeEvent<HTMLInputElement>) => {
    const archivos = [...(evento.target.files ?? [])];
    evento.target.value = '';
    if (archivos.length === 0) return;
    setSubiendo(true);
    setErrores(await uploadAll(projectId, archivos));
    await cargar();
    setSubiendo(false);
  };

  const borrar = async (documento: ProjectDocument) => {
    try {
      await api.deleteDocument(projectId, documento.id);
      await cargar();
    } catch (cause) {
      setErrores([cause instanceof ApiError ? cause.message : 'No se pudo eliminar.']);
    }
  };

  return (
    <section className="tarjeta panel">
      <h2>Documentos</h2>
      <p className="bajada">
        Brief, actas o requisitos que describen el proyecto. A1 los lee al empezar cada corrida.
      </p>
      {documentos?.length === 0 && <p className="ayuda">Todavía no hay documentos.</p>}
      <ul className="documentos">
        {documentos?.map((d) => (
          <li key={d.id}>
            <span>
              {d.name}
              <small className="ayuda">
                {tamano(d.sizeBytes)} · {d.textLength.toLocaleString('es-CL')} caracteres de texto
              </small>
            </span>
            {canEdit && (
              <button type="button" className="boton-texto" onClick={() => void borrar(d)} aria-label={`Eliminar ${d.name}`}>
                Eliminar
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <label className="boton boton-secundario ancho subir">
          {subiendo ? 'Subiendo…' : 'Agregar documentos'}
          <input type="file" accept={ACCEPTED} multiple onChange={(e) => void subir(e)} disabled={subiendo} hidden />
        </label>
      )}
      <small className="ayuda">PDF, Word (.docx), Markdown o texto. Hasta 10 MB cada uno.</small>
      {errores.length > 0 && (
        <ul role="alert" className="aviso aviso-error">
          {errores.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
