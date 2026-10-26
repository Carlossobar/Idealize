import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <section className="estado-vacio">
      <h1>Esta página no existe</h1>
      <Link to="/">Volver a mis proyectos</Link>
    </section>
  );
}
