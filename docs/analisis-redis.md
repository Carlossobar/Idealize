# Análisis: Redis como mejora para Idealize

- **Fecha:** 2026-10-23
- **Contexto:** ID-203. Las corridas de punta a punta mostraron que el costo y
  los fallos vienen de las llamadas a Claude, y surgió la pregunta de si Redis
  ayudaría.
- **Recomendación corta:** no agregar Redis ahora. Ninguno de sus usos típicos
  ataca el costo de los modelos, y los que sí aportan algo se resuelven con lo
  que ya está aprovisionado (Postgres y Storage). Hay tres situaciones,
  descritas al final, en las que conviene reabrir la decisión.

## Qué consume hoy y qué no

En la cuarta corrida de punta a punta (ADR 0004), con US$ 1,71 gastados hasta
la etapa 5:

| Agente | Llamadas | USD | Qué lo encarece |
|---|---|---|---|
| A3 | 3 | 0,76 | Razonamiento y salida larga, y reintentos por salida inválida |
| V1 | 5 | 0,34 | ~23.000 tokens de entrada por llamada, sin caché |
| V2 | 5 | 0,34 | Igual que V1 |
| A2 | 1 | 0,15 | Razonamiento |
| A1 | 1 | 0,12 | Razonamiento |

Las tres palancas que mueven ese costo ya están aplicadas o decididas, y
ninguna necesita Redis:

1. **Caché de prompt de Claude.** El prefijo estable de cada agente se cachea
   *en el servidor del modelo* (`cache_control`), y una lectura cuesta el 10 %
   de la entrada. Es el ahorro grande para V1 y V2, y se recupera con la vía
   directa del plan C. Redis no puede reemplazarlo: el ahorro viene de que el
   modelo no vuelve a procesar esos tokens, no de guardar texto.
2. **Esfuerzo `low`** en V1, V2, A3, A4 y A6, que recorta el razonamiento.
3. **Menos reintentos**: salida restringida al schema por la vía directa,
   registro de errores y prompts corregidos con lo que el registro muestra.

## Uso por uso

### 1. Caché de respuestas del modelo (misma entrada → misma salida)

Guardar la respuesta de un agente con la clave
`hash(agente, versión del prompt, modelo, esfuerzo, contenido de entrada)` y
devolverla sin llamar al modelo si se repite.

- **En producción casi no acierta.** Cada corrida trae una idea distinta, y un
  reintento o un rechazo cambia la entrada (lleva los hallazgos o las notas
  del humano). Lo único que se repite es una etapa idéntica, y eso casi no
  pasa.
- **En desarrollo sí sirve.** Repetir la corrida de punta a punta, el modo
  demo o el golden set sin pagar de nuevo las etapas que no cambiaron. Hoy
  cada corrida de prueba cuesta entre US$ 1 y 4.
- **No necesita Redis.** Basta un `CachingTransport` que envuelva a
  `LlmTransport` con un almacén enchufable. En local alcanza con disco o la
  tabla de Postgres que ya existe. Redis solo valdría si varias réplicas
  tienen que compartir el caché con latencia de milisegundos, y una llamada a
  Claude tarda minutos.
- **Riesgo:** devolver una respuesta vieja después de cambiar un prompt. La
  clave tiene que incluir el hash del prefijo estable y del schema.

**Veredicto:** vale la pena como herramienta de desarrollo, sobre disco o
Postgres. Es la mejora más útil de esta lista y no requiere Redis.

### 2. Caché semántico (entradas parecidas → misma salida)

Devolver la respuesta de una idea "parecida". **No:** Idealize existe para
producir una especificación de *esta* idea con *sus* supuestos. Un acierto por
parecido es una especificación equivocada que nadie nota.

### 3. Cola de corridas (ID-155, ID-170)

El plan es Azure Storage Queue más un Container Apps Job que escala con la
cola (S4-6 en `docs/plan-sprints-4-7.html`). Con Redis sería BullMQ o una
lista, pero:

- obliga a tener Redis y un worker encendidos todo el tiempo, mientras que el
  Job escala a cero cuando no hay corridas;
- la cuenta de Storage ya existe en Bicep (`infra/modules/storage.bicep`);
- los reintentos y la cola de fallidos (ID-170) los da Storage Queue con el
  conteo de entregas.

**Veredicto:** mantener Storage Queue.

### 4. Checkpointer de LangGraph

Hoy es Postgres (`PostgresSaver`). Una corrida queda en pausa días entre
etapas esperando a un humano, así que el checkpoint tiene que ser durable.
Redis necesitaría persistencia configurada para no perder corridas y no
mejora nada medible: se lee y escribe una vez por etapa.

**Veredicto:** Postgres.

### 5. Estado de la corrida en tiempo real (ID-75)

La web consulta el estado cada pocos segundos. Si se pasa a SSE con varias
réplicas de la API, el worker tiene que avisar a la réplica que tiene abierta
la conexión del usuario. Redis pub/sub resuelve eso, pero Postgres también,
con `LISTEN/NOTIFY`, sin servicio nuevo.

**Veredicto:** si se adopta SSE, probar primero `LISTEN/NOTIFY`.

### 6. Límites de gasto por usuario u organización

El libro de costos controla el tope de tokens *por corrida* dentro del
proceso. Un tope diario por usuario o por organización, compartido entre
réplicas, necesita contadores comunes. `INCR` con TTL en Redis es la solución
clásica, pero a la escala del curso una fila por usuario y día en Postgres
alcanza.

**Veredicto:** Postgres mientras el volumen sea bajo.

### 7. Sesiones

La API firma tokens con `jose` (`SESSION_SECRET`) y Clerk maneja su propia
sesión. No hay estado de sesión en el servidor que guardar.

**Veredicto:** no aplica.

### 8. Registro de errores de los agentes

Hoy es un JSONL (`IDEALIZE_AGENT_ERROR_LOG`). En Azure el disco del
contenedor es efímero, así que en producción tiene que ir a una tabla de
Postgres o a Application Insights (ya existe `observability.bicep`). Se
consulta para aprender, no en el camino de la corrida, así que no necesita
Redis.

**Veredicto:** tabla en Postgres cuando se mergeen los PRs #7 y #8.

## Lo que costaría agregar Redis

- Un servicio administrado más en Bicep, con red privada, autenticación con
  Entra ID y rol para la identidad administrada. Microsoft está moviendo su
  oferta de Redis a Azure Managed Redis: revisar planes y precios vigentes
  antes de decidir.
- Un contenedor más en `docker-compose.yml` para desarrollo.
- Otro punto que puede fallar en la corrida, y que hay que monitorear.

## Cuándo reabrir la decisión

1. **Varias réplicas de la API con SSE** y `LISTEN/NOTIFY` no da abasto.
2. **Límites de gasto o de tasa con muchas peticiones por segundo**, donde
   Postgres empiece a ser el cuello.
3. **Un caché de respuestas compartido entre réplicas en producción** que
   tenga aciertos medidos, no supuestos.

## Siguiente paso propuesto

Un `CachingTransport` para desarrollo (uso 1), sobre disco, activado con una
variable de entorno y apagado en producción. Abarataría las corridas de punta
a punta y el modo demo sin tocar la infraestructura.
