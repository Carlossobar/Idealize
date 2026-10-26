import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { MemberWithUser, ProjectRole } from '@idealize/schemas';
import { ApiError, api } from '../api/client';
import { Avatar } from './ui';

const ROL: Record<ProjectRole, string> = { owner: 'Dueño', editor: 'Editor', viewer: 'Lector' };

/** Miembros del proyecto y, para el dueño, invitar por correo con un rol (ID-39). */
export function MembersPanel({ projectId, myRole, ownerId }: { projectId: string; myRole: ProjectRole; ownerId: string }) {
  const [miembros, setMiembros] = useState<MemberWithUser[] | null>(null);
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState<'editor' | 'viewer'>('editor');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(
    () => api.members(projectId).then((r) => setMiembros(r.members)),
    [projectId],
  );
  useEffect(() => {
    cargar().catch(() => setError('No se pudieron cargar los miembros.'));
  }, [cargar]);

  const invitar = async (evento: FormEvent) => {
    evento.preventDefault();
    setError(null);
    setAviso(null);
    try {
      await api.invite(projectId, { email, role: rol });
      setAviso(`${email} ahora es ${ROL[rol].toLowerCase()} del proyecto.`);
      setEmail('');
      await cargar();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === 'DUPLICADO'
          ? 'Esa persona ya es miembro del proyecto.'
          : cause instanceof ApiError
            ? cause.message
            : 'No se pudo invitar.',
      );
    }
  };

  const creador = miembros?.find((m) => m.userId === ownerId);

  return (
    <section className="tarjeta panel">
      <h2>Miembros</h2>
      {creador && (
        <p className="bajada">
          Creado por <strong>{creador.displayName}</strong>
        </p>
      )}
      {miembros === null && !error && <p className="cargando">Cargando…</p>}
      <ul className="miembros">
        {miembros?.map((m) => (
          <li key={m.userId}>
            <span>
              <Avatar name={m.displayName} size={30} />
              <span className="truncar">
                {m.displayName}
                <small className="correo">{m.email}</small>
              </span>
            </span>
            <span className={`etiqueta rol-${m.role}`}>{ROL[m.role]}</span>
          </li>
        ))}
      </ul>

      {myRole === 'owner' && (
        <form onSubmit={invitar} className="formulario formulario-linea">
          <input type="email" placeholder="correo@ejemplo.cl" aria-label="Correo a invitar" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <select aria-label="Rol" value={rol} onChange={(e) => setRol(e.target.value as 'editor' | 'viewer')}>
            <option value="editor">Editor</option>
            <option value="viewer">Lector</option>
          </select>
          <button type="submit" className="boton boton-negro">
            Invitar
          </button>
        </form>
      )}
      {aviso && <p className="aviso aviso-ok">{aviso}</p>}
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </section>
  );
}
