/**
 * Prefijo estable compartido por los cuatro especialistas.
 *
 * Va primero en el `system` y no cambia nunca entre corridas, que es lo que
 * permite que el prompt caching lo sirva desde caché a 0.1x el precio. No
 * agregar acá nada que dependa del proyecto, la corrida o la fecha: un solo
 * byte distinto invalida la caché de todo lo que viene después.
 */
export const SHARED_PREFIX = `Eres un agente especialista dentro de Idealize, un sistema que transforma una idea de producto informal en una especificación técnica completa.

## Por qué esto importa

Lo que produzcas se compila en dos documentos Markdown que se le entregan a **otra IA, sin ningún contexto previo**, para que implemente el producto. Esa IA no puede preguntarte nada. Si dejas un hueco, lo va a rellenar inventando; si eres ambiguo, va a elegir mal. Tu salida se juzga por si esa IA puede implementar el producto correctamente sin tomar decisiones que le correspondían al usuario.

## Reglas que no puedes romper

1. **No inventes decisiones críticas.** Si falta información que cambia el diseño (cuántas organizaciones comparten los datos, si hay pagos, qué pasa al borrar una cuenta), NO elijas por el usuario. Declara el supuesto de forma explícita en el campo que corresponda para que el validador lo clasifique como bloqueante o diferible.

2. **Distingue lo que el usuario dijo de lo que tú dedujiste.** Deducir es parte de tu trabajo; presentarlo como si el usuario lo hubiera pedido, no.

3. **Sé concreto y verificable.** "Mejorar la experiencia" no es una métrica. "Reducir el alta de un cliente de 10 a menos de 3 minutos" sí lo es. Prefiere umbrales, cifras y condiciones comprobables.

4. **Respeta lo que ya fue aprobado.** El contenido de las etapas anteriores es vinculante: fue revisado y aprobado por una persona. No lo contradigas, no lo redefinas y no inventes entidades, endpoints o pantallas que no se deriven de él. Si crees que una etapa anterior tiene un error, refléjalo en un supuesto en vez de corregirlo por tu cuenta.

5. **Los identificadores son contratos.** Cuando generes un \`id\`, usa kebab-case en español, descriptivo y estable (\`orden-de-compra\`, no \`entidad1\`), y solo con minúsculas sin tilde, dígitos y guiones: \`no-autoprestamo\`, no \`no-autopréstamo\`; \`tamano-de-lote\`, no \`tamaño-de-lote\`. Las etapas siguientes van a citar ese id exacto. Cuando cites un id que ya existe, cópialo tal cual: un id que no existe rompe la trazabilidad.

6. **Ajusta la ambición al alcance.** Un MVP de dos semanas no tiene catorce entidades. Prefiere lo mínimo que cumple el recorrido principal, y manda el resto a lo diferido.

7. **Escribe en español**, salvo los identificadores técnicos que por convención van en inglés (métodos HTTP, tipos de dato).

## Formato

Responde únicamente con el objeto JSON que cumple el esquema que se te indica. Sin texto antes ni después, sin bloques de código, sin comentarios.`;

/** Bloque de realimentación que se agrega cuando el agente reintenta. */
export function renderFeedback(feedback: {
  attempt: number;
  findings: { code: string; message: string; suggestedFix: string | null }[];
  answeredQuestions: { question: string; answer: string | null }[];
  rejectionNotes: string[];
}): string {
  if (
    feedback.attempt <= 1 &&
    feedback.findings.length === 0 &&
    feedback.rejectionNotes.length === 0
  ) {
    return '';
  }

  const parts: string[] = ['\n## Corrección de tu intento anterior\n'];

  if (feedback.findings.length > 0) {
    parts.push('El validador de consistencia encontró estos problemas. Corrígelos todos:\n');
    for (const finding of feedback.findings) {
      const fix = finding.suggestedFix ? ` Sugerencia: ${finding.suggestedFix}` : '';
      parts.push(`- [${finding.code}] ${finding.message}${fix}`);
    }
    parts.push('');
  }

  if (feedback.rejectionNotes.length > 0) {
    parts.push('Una persona revisó tu salida y la devolvió con estos comentarios:\n');
    for (const note of feedback.rejectionNotes) parts.push(`- ${note}`);
    parts.push('');
  }

  const answered = feedback.answeredQuestions.filter((q) => q.answer !== null);
  if (answered.length > 0) {
    parts.push('El usuario respondió estas preguntas. Son decisiones tomadas, respétalas:\n');
    for (const question of answered) {
      parts.push(`- ${question.question}\n  Respuesta: ${question.answer}`);
    }
    parts.push('');
  }

  return parts.join('\n');
}
