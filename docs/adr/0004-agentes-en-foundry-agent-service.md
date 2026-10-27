# ADR 0004 — Los agentes de Idealize viven en Foundry Agent Service

- **Estado:** aceptada con el plan C (revisada el 2026-10-23): los agentes se publican en Foundry como registro y se ejecutan por los despliegues directos
- **Fecha:** 2026-10-21
- **Historia:** ID-203
- **Complementa a:** [ADR 0002](0002-claude-en-microsoft-foundry.md), cuyo `FoundryTransport` sigue siendo el camino de ejecución
- **Afecta a:** ID-90, ID-103 a ID-108 (Foundry en Bicep), ID-112 (trazas en Foundry), ID-151 (dejar de depender de `ANTHROPIC_API_KEY`)

## Contexto

El ADR 0002 usaba Foundry **solo como proveedor de modelos**: la app llama a
un despliegue de Claude con la Messages API, y el prompt de cada agente, su
modelo y su esquema de salida viven en el código (`packages/agents`).

El 2026-10-21 el equipo decidió que en Foundry **no se configuran modelos sino
agentes**: cada agente de Idealize tiene que existir como agente en Foundry,
con su nombre, su modelo, sus instrucciones y su formato de salida, visible y
trazable desde el portal.

Estado del recurso al decidir (verificado con `az` y la API del proyecto):

- Recurso `idialize-resource` (`AIServices`, `eastus2`) en el grupo `Idealize`
  de la suscripción `UAI-TICS420`, con el proyecto `idialize`.
- Despliegues `GlobalStandard`: `claude-sonnet-5-5` (capacidad 500),
  `claude-opus-5-5` (127), `gpt-5`, `gpt-5.6-luna`, `deepseek-v4-flash` y
  `text-embedding-3-large`. **No hay ningún Haiku desplegado.**
- Un solo agente: `sincere-agent-8tdbqphtq9`, de tipo *prompt*, con
  `gpt-5.6-luna` y las herramientas `web_search` y `file_search`. Es una prueba
  creada desde el portal y no es parte de Idealize.

## Decisión vigente (2026-10-23): plan C

El spike y cuatro corridas de punta a punta (ver Resultado del spike) mostraron
que, con Claude, la vía de agentes no obliga la salida al JSON Schema y no
aplica caché de prompt. Todo el motor depende de que cada agente entregue JSON
válido contra su contrato, así que:

1. **Los agentes se publican en Foundry como registro.** Los ocho agentes de
   la app (A1–A6, V1, V2) existen en el proyecto `idialize` con su modelo, sus
   instrucciones, su esfuerzo y su JSON Schema, generados desde el código por
   `pnpm --filter @idealize/agents foundry:publish`. El script es idempotente:
   solo crea versión cuando la definición cambió. El portal muestra qué agentes
   hay y con qué prompt y modelo corre cada versión.
2. **La app ejecuta por los despliegues directos.** `LLM_PROVIDER=foundry` usa
   el `FoundryTransport` del ADR 0002 contra los mismos despliegues
   (`claude-sonnet-5-5`, `claude-opus-5-5`) del mismo recurso: Messages API,
   estructura de la salida restringida al schema y caché del prefijo estable. Lo publicado y lo
   ejecutado salen del mismo código (prefijos estables, rutas del router y
   contratos), así que no se separan mientras la publicación corra en cada
   despliegue.
3. **`FoundryAgentTransport` queda solo para pruebas** (`LLM_PROVIDER=foundry-agents`),
   para volver a medir si Microsoft agrega salida estricta a los agentes con
   Claude.
4. **Esfuerzo y topes por agente.** V1, V2, A3, A4 y A6 corren con esfuerzo
   `low`; A1, A2 y A5 con `high`. El contrato declara el esfuerzo y
   `IDEALIZE_EFFORT_<AGENTE>` / `IDEALIZE_MAX_TOKENS_<AGENTE>` lo ajustan sin
   tocar código. La vía directa usa streaming, porque sin él el SDK no acepta
   topes sobre ~21.000 tokens y A1 llegó a necesitar más al reintentar con las
   respuestas a sus bloqueantes.
5. **Errores de salida registrados.** El router anota cada salida inválida,
   cortada o rechazada en `IDEALIZE_AGENT_ERROR_LOG`, y un JSON fuera de
   contrato vuelve al especialista con los errores mientras quede un reintento.

**Lo que se pierde:** el portal de Foundry no agrupa las llamadas por agente,
porque la app llama al modelo y no al agente. Se recupera con trazas
etiquetadas con el nombre del agente (ID-112).

## Decisión original (2026-10-21)

**Cada agente LLM de Idealize es un agente de Foundry Agent Service (tipo
_prompt_) en el proyecto `idialize`, y la app lo invoca por nombre.** LangGraph
sigue siendo el orquestador.

1. **Qué agentes.** A1 a A6, V1, V2 y el copiloto C1, con nombres estables:
   `idealize-a1-discovery`, `idealize-a2-datamodel`, `idealize-a3-apidesigner`,
   `idealize-a4-uxdesigner`, `idealize-a5-architect`, `idealize-a6-docwriter`,
   `idealize-v1-consistency`, `idealize-v2-blocking` e `idealize-c1-copilot`.
   T1, T2 y T4 no corren en la app y quedan fuera.
2. **Qué define cada agente en Foundry.** El modelo (el ruteo por agente pasa a
   ser parte de la definición), las instrucciones (el prefijo estable que hoy
   está en `packages/agents/src/prompts`) y el formato de salida con el JSON
   Schema del contrato Zod del agente.
3. **El repositorio es la fuente de verdad.** Las definiciones se generan desde
   el código y se publican con un script (`POST /agents?api-version=v1`), que
   crea una versión nueva del agente en cada cambio. Un cambio hecho a mano en
   el portal se pisa en la siguiente publicación. Así los prompts siguen
   pasando por PR y por el golden set.
4. **Cómo se invoca.** Un `FoundryAgentTransport` detrás del mismo
   `LlmTransport` llama a `POST /openai/v1/responses` con
   `agent_reference: { type: 'agent_reference', name }` y la parte volátil (los
   datos del proyecto) como entrada. Se elige con `LLM_PROVIDER=foundry-agents`.
   El resto del motor (grafo, validadores, libro de costos) no cambia.
5. **LangGraph sigue orquestando.** Los gates humanos con `interrupt()`, los
   checkpoints en Postgres, los reintentos con hallazgos y la parte
   determinista de V1 son de Idealize y no se mudan. No se usan los
   *workflows* de Foundry: Microsoft los retira el 1 de diciembre de 2026 y no
   cubren las pausas de días entre etapas.
6. **Autenticación sin llaves.** `DefaultAzureCredential`: `az login` en local
   e identidad administrada de la API y del worker en Azure, con el rol
   _Azure AI User_ sobre el proyecto.
7. **Respaldo.** El modo demo y `AnthropicTransport` se mantienen. El
   `FoundryTransport` del ADR 0002 (modelos directos) queda como respaldo
   dentro de Azure, por si un agente deja de estar disponible.

## Consecuencias

- **Modelos.** Opus 5.5 para A5 y A6, Haiku 5.5 para V1 y Sonnet 5.5 para el
  resto. `claude-haiku-5-5` se desplegó el 2026-10-23 (versión 2,
  `GlobalStandard`, capacidad 500): V1 es el agente que más llamadas hace por
  corrida y en Sonnet costaba lo mismo que A1.
- **Infraestructura.** Los agentes son datos del plano de datos del proyecto,
  no recursos de ARM: Bicep aprovisiona el recurso, el proyecto, los
  despliegues y los roles (ID-90), y la publicación de los agentes es un paso
  del despliegue que corre el script del punto 3.
- **Trazabilidad.** Las llamadas quedan visibles en el portal de Foundry por
  agente y versión, lo que adelanta ID-112.
- **Costo.** El libro de costos lee el uso de tokens de la respuesta de la
  Responses API. Si el caché de prompt no se refleja ahí, el costo por corrida
  sube sobre el prefijo y hay que medirlo antes de la entrega.
- **Golden set.** Sigue sin Batch API en Foundry. El golden set puede correr
  contra los agentes de forma síncrona o contra la API de Anthropic, como en el
  ADR 0002.

## Resultado del spike (ID-203, 2026-10-23)

Con un agente de prueba `idealize-spike` sobre `claude-sonnet-5-5`, primero
con un prompt corto y después con el prefijo estable y el esquema reales de A1
(versión 2 del agente). La comparación es contra la misma llamada directa al
despliegue con `FoundryTransport`, con la misma idea de entrada, dos veces cada
una.

| | Vía agente (`agent_reference`) | Directo (Messages API) |
|---|---|---|
| Responde | Sí, `status: completed` | Sí, `end_turn` |
| Salida válida contra `DiscoveryOutput` | 2 de 2, `postcheck` sin problemas | 2 de 2, `postcheck` sin problemas |
| Tokens de entrada | 4.927 en ambas llamadas | 218 + 6.027 escritos en caché; luego 218 + 6.027 leídos |
| Caché | `cached_tokens: 0` en ambas llamadas | Se escribe en la 1ª y se lee en la 2ª |
| Tokens de salida | 13.759 y 15.135 | 11.329 y 10.684 |
| Latencia | 92 s y 98 s | 84 s y 72 s |
| Costo (US$ 2 / 10 por MTok, tarifa de Sonnet 5.5) | US$ 0,15 y 0,16 | US$ 0,13 y 0,11 |

1. **Claude responde como agente _prompt_.** Sí: `POST /openai/v1/responses`
   con `agent_reference` devuelve la respuesta del modelo e indica la versión
   del agente que contestó.
2. **Salida estructurada.** **No se aplica** (corregido tras la corrida de
   punta a punta). El formato se acepta en la definición del agente
   (`definition.text.format` con `type: json_schema` y `strict: true`), pero
   por esta vía es solo una sugerencia: el modelo puede omitir campos
   obligatorios y hasta envolver el JSON en un bloque de código. En la cuarta
   corrida A3 omitió `required` en 36 parámetros, dos intentos seguidos. Con
   un esquema mínimo y la instrucción de omitir un campo obligatorio, el
   agente lo omite y la llamada directa al despliegue lo incluye siempre: la
   Messages API restringe la decodificación al esquema y la Responses API con
   `agent_reference` no. Las salidas válidas del spike fueron porque el modelo
   cumplió, no porque se le obligara.

   Lo que la vía directa obliga es la **estructura**: campos requeridos, tipos
   y nada de campos extra. `pattern`, `enum` y las longitudes no: el helper
   `zodOutputFormat` del SDK los pasa a la descripción del schema en las dos
   vías. Por eso, en la primera corrida directa, A1 igual escribió el id
   `no-autopréstamo` (con tilde). Esas reglas las valida Zod en el router, y
   un fallo vuelve al especialista mientras quede un reintento.
3. **Uso de tokens.** Se reporta en `usage` (`input_tokens`, `output_tokens`,
   `input_tokens_details.cached_tokens` y `cache_write_tokens`), lo que basta
   para el libro de costos. **Pero el caché de prompt no se activa**: dos
   llamadas idénticas con 4.927 tokens de entrada cobran todo el prefijo, y
   tampoco cambia con `prompt_cache_key` ni con `prompt_cache_retention`.
4. **Latencia.** Del mismo orden que la llamada directa (unos 10 a 25 s más en
   esta muestra). Con dos llamadas por lado no alcanza para atribuir la
   diferencia ni la de tokens de salida al agente.

Detalles para el script de publicación:

- `POST /agents` crea el agente y responde **409** si ya existe; las versiones
  nuevas van a `POST /agents/{nombre}/versions`.
- `usage.output_tokens_details.reasoning_tokens` viene en 0 con Claude, así que
  el razonamiento no se puede separar de la salida en el libro.

### Qué significa para el costo

El prefijo de A1 es una parte chica del costo de una llamada (la salida pesa
más del 90 %), así que sin caché el costo de entrada sube unas 6 veces pero el
de la llamada completa solo entre un 5 % y un 10 %. En los agentes con
entradas largas (A5, A6 y V1 reciben las etapas aprobadas) la diferencia va a
ser mayor y hay que medirla en la corrida de punta a punta.

### Corridas de punta a punta (2026-10-23)

Con la idea "Préstamo de herramientas entre vecinos", aprobando cada gate:

Por la vía de agentes (`foundry-agents`):

| Corrida | Llegó a | Costo | Qué la detuvo |
|---|---|---|---|
| 1 | A1 | sin libro | A1: ids fuera de kebab-case; no había reintento |
| 2 | A3 (etapa 5) | US$ 1,05 | A3 cortado en 16.000 tokens de salida |
| 3 | A1 | US$ 0,17 | A1 cortado en 16.000 tokens de salida |
| 4 | A3 (etapa 5) | US$ 1,71 | A3 omitió un campo obligatorio dos veces |

Por la vía directa (`foundry`, plan C), corrigiendo lo que cada una mostró:

| Corrida | Llegó a | Costo | Qué la detuvo | Corrección |
|---|---|---|---|---|
| 1 | A1 | US$ 0,12 | Error de red del equipo local | — |
| 2 | V2 (etapa 1) | US$ 0,42 | V2 escribió un id con ñ | Ids sin tilde en V1 y V2; reintento de validadores |
| 3 | A5 (etapa 7) | US$ 1,91 | `projectScores: {}` dos veces | El SDK traducía el `z.record` a un objeto que solo admite `{}` |
| 4 | A1 (etapa 1) | US$ 0,43 | A1 cortado en 21.000 al reintentar | Streaming en la vía directa |
| **5** | **las 8 etapas** | **US$ 3,07** | — | Hallazgos heredados como aviso; V1 a Haiku 5.5 |
| **6** | **las 8 etapas** | **US$ 2,06** | — | — |

La corrida 5 duró 14,9 minutos y no registró ningún error de formato. Por
agente:

| Agente | Llamadas | USD | Nota |
|---|---|---|---|
| A6 | 2 | 1,31 | Opus; el reintento fue inútil (ver abajo) |
| A5 | 2 | 0,39 | Opus; ídem |
| V1 | 6 | 0,34 | Corría en Sonnet; con Haiku 5.5 baja a unos US$ 0,02 |
| A1 | 2 | 0,34 | Reintento por 2 bloqueantes respondidos |
| V2 | 6 | 0,33 | |
| A3 | 1 | 0,13 | |
| A4 | 2 | 0,13 | |
| A2 | 1 | 0,12 | |

- **Reintentos inútiles.** Un hallazgo de pantallas contra API ya aprobado
  (`ROL_VE_LO_QUE_NO_PUEDE_PEDIR`) hizo reintentar a A5 y a A6, que no pueden
  corregirlo: US$ 0,84, el 27 % de la corrida. Ahora un hallazgo que ya estaba
  en las secciones aprobadas baja a aviso y solo bloquea lo que el candidato
  introduce.
- **Corrida 6, con V1 en Haiku y sin reintentos inútiles:** 11,4 minutos y
  US$ 2,06, un 33 % menos que la 5. V1 hizo 8 llamadas por US$ 0,03 (antes
  6 por US$ 0,34). A5 y A6 corrieron una sola vez. Lo que más pesa ahora es
  A6 (US$ 0,78: Opus con 30.000 tokens de salida, porque redacta los dos
  documentos finales) y V2 (US$ 0,47: unos 25.000 tokens de entrada por
  llamada en Sonnet).
- **El caché ayuda poco en los validadores.** Su prefijo estable es de unos
  3.700 tokens y el resto (unos 20.000) es el resumen del proyecto, que cambia
  en cada etapa: 11 % de aciertos en la corrida.

- **El razonamiento domina la salida.** A1 cobra entre 11.000 y 16.000 tokens
  de salida para un JSON de 2.000 a 5.500. Con 16.000 de tope los
  especialistas se cortan; por eso el tope es configurable por agente
  (`IDEALIZE_MAX_TOKENS_<AGENTE>`), A1, A2 y A5 lo traen en 32.000 desde su
  contrato, y V1, V2, A3, A4 y A6 bajan a esfuerzo `low`. Sin ese tope de
  contrato, la app arrancaba con 16.000 y A1 se cortaba con una idea larga.
- **V1 y V2 son la mitad del costo.** Leen unos 23.000 tokens por llamada, dos
  veces por etapa, y sin caché.
- **Corrida 7: A6 con plantilla y V1/V2 sin trabajo repetido.** A6 ya no
  transcribe: una plantilla vuelca las secciones aprobadas y el modelo redacta
  solo el resumen, el plan, la estrategia de testing y las notas de
  arquitectura, con un resumen del proyecto como entrada. V1 y V2 no
  revalidan el discovery en las etapas 2 y 3, no corren en la etapa final y ya
  no reciben el candidato dos veces. Misma idea y configuración que la 6:
  **8,2 minutos y US$ 1,23**, un 41 % menos. A6 bajó de US$ 0,78 a 0,20 (4.700
  tokens de salida en 41 s, contra 30.600) y V2 de 8 llamadas por US$ 0,47 a 5
  por US$ 0,22. A1 y A4 reintentaron una vez por hallazgos de V1, como en
  corridas anteriores.
- **V2 solo en las etapas con decisiones del usuario** (2026-10-27): problema,
  usuarios, alcance, modelo de datos y API. En el frontend y la arquitectura
  ya no corre: se derivan de lo decidido, y V1 sigue revisando que no lo
  contradigan. Ahorra unas dos llamadas de V2 por corrida (unos US$ 0,08). El
  riesgo aceptado: en la corrida 6, V2 levantó 2 bloqueantes en el frontend,
  y ahora esas preguntas no se harían.
- Cada error de salida queda en el registro de errores de los agentes
  (`IDEALIZE_AGENT_ERROR_LOG`), que se resume con `errores`. El primer ajuste
  que salió de ahí: el prompt compartido pedía ids "en kebab-case en español"
  y el modelo les ponía tildes; ahora pide solo minúsculas sin tilde, con el
  valor fallido como ejemplo.
- Redis no ayuda con este costo; el análisis está en
  [docs/analisis-redis.md](../analisis-redis.md).

## Revisión

La verificación 2 falló con Claude. Se eligió el plan C (ver Decisión
vigente); el B queda como alternativa si el equipo prefiere ejecutar por
agentes con otro modelo:

- **Plan B:** usar en los agentes un modelo que sí lo soporte (por ejemplo
  `gpt-5.6-luna`, ya desplegado) y comparar la calidad con el golden set antes
  de decidir.
- **Plan C:** volver al ADR 0002 (modelos directos) para los agentes que no
  funcionen, manteniéndolos registrados en Foundry solo para trazabilidad.
