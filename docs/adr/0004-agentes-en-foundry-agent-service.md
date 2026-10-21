# ADR 0004 — Los agentes de Idealize viven en Foundry Agent Service

- **Estado:** aceptada, con verificaciones pendientes (ver abajo)
- **Fecha:** 2026-10-21
- **Historia:** ID-203
- **Reemplaza en parte a:** [ADR 0002](0002-claude-en-microsoft-foundry.md) (Foundry solo como proveedor de modelos)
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

## Decisión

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

- **Modelos.** Los agentes usan los despliegues que existen: Opus 5.5 para A5 y
  A6, Sonnet 5.5 para el resto. `ModelId` y `pricing.ts` tienen que incluir
  `claude-sonnet-5-5` y `claude-opus-5-5`. V1 se pensó para Haiku: o se
  despliega `claude-haiku-5-5` o V1 usa Sonnet 5.5, a decidir con el costo
  medido.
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

## Qué falta verificar (spike de ID-203)

Con un agente de prueba `idealize-spike` sobre `claude-sonnet-5-5`:

1. **Que un agente _prompt_ con Claude responda vía Responses API.** Microsoft
   anunció que Agent Service puede usar Claude, pero no encontramos un ejemplo
   de un agente _prompt_ con Claude invocado por `agent_reference`.
2. **Que respete el JSON Schema de salida.** Los contratos de los agentes
   dependen de una salida estructurada válida; hay que confirmar si el formato
   va en la definición del agente o en cada llamada.
3. **Que reporte tokens de entrada, salida y caché**, para el libro de costos.
4. **Latencia y límites** de una llamada de A1 contra la misma llamada directa
   al modelo.

## Revisión

Si las verificaciones 1 o 2 fallan con Claude:

- **Plan B:** usar en los agentes un modelo que sí lo soporte (por ejemplo
  `gpt-5.6-luna`, ya desplegado) y comparar la calidad con el golden set antes
  de decidir.
- **Plan C:** volver al ADR 0002 (modelos directos) para los agentes que no
  funcionen, manteniéndolos registrados en Foundry solo para trazabilidad.
