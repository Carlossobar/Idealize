# ADR 0002 — Claude servido desde Microsoft Foundry

- **Estado:** vigente. El [ADR 0004](0004-agentes-en-foundry-agent-service.md) agrega los agentes publicados en Foundry Agent Service como registro; la ejecución sigue por el `FoundryTransport` de este ADR (plan C, revisado el 2026-10-23)
- **Fecha:** 2026-10-13
- **Historia:** ID-68 (spike)
- **Desbloquea:** ID-90 (Foundry en Bicep), ID-114 (FoundryTransport), ID-136 (evaluación en CI vía OIDC)

## Contexto

El 2026-09-29 el equipo decidió (opción A) mantener LangGraph como orquestador
y cambiar solo el **proveedor de modelos**: Claude servido desde Microsoft
Foundry en la suscripción del curso, en vez de la API de Anthropic con una
llave. Los motivos son tres: todo el runtime queda en Azure, la autenticación
pasa a ser identidad administrada (sin secretos de API) y el gasto se factura
contra la suscripción.

El spike tenía que responder cuatro preguntas antes de comprometer el resto del
sprint: si la suscripción puede desplegar Claude y dónde, si el prompt caching
funciona, si existe la Batch API para el golden set y cómo queda el plan de
respaldo.

## Qué se verificó (2026-10-13, solo lectura)

Todo con `az` contra la suscripción `UAI-TICS420`, sin crear recursos.

1. **La suscripción admite Claude.** Es _Pay-As-You-Go_ sin límite de gasto
   (`quotaId: PayAsYouGo_2014-09-01`). Claude en Foundry se contrata vía
   Microsoft Marketplace, que las suscripciones gratuitas o de estudiante no
   permiten; esta sí. `Microsoft.CognitiveServices` está registrado y otros
   grupos del curso ya tienen recursos `AIServices` en la misma suscripción.
2. **Región: `eastus2`, la misma del resto de la infraestructura**
   (`infra/parameters/dev.bicepparam`). Ahí están los cinco modelos que rutea
   el `LlmRouter` (`claude-opus-5`, `claude-sonnet-5`, `claude-haiku-4-5`,
   `claude-opus-4-8`, `claude-sonnet-4-6`) con SKU `GlobalStandard`. También
   están en `westus3`, `swedencentral`, `eastus` y `westus`; **no** en
   `brazilsouth`.
3. **Hay cuota.** En `eastus2` cada modelo tiene entre 509 y 1000 unidades
   `GlobalStandard` y casi todas libres. La cuota es **de la suscripción, no
   del grupo**: los demás grupos del curso consumen del mismo cupo.
4. **Batch API: no existe en Foundry.** El cliente `AnthropicFoundry`
   (`@anthropic-ai/foundry-sdk` 0.5.4) expone `messages` sin `batches`, y la
   tabla de disponibilidad por plataforma de Anthropic la marca como no
   soportada. Prompt caching, salida estructurada, esfuerzo y pensamiento
   adaptativo sí están soportados.
5. **Precio.** Claude en Foundry se factura a las tarifas de primera parte de
   la API de Claude, así que `pricing.ts` sirve sin cambios.

## Decisión

**Idealize usa Claude desde un recurso Foundry en `eastus2`, autenticado con la
identidad administrada de la API y del worker.** `AnthropicTransport` se
mantiene como respaldo y se elige con una variable de entorno.

- `LLM_PROVIDER=foundry` usa `FoundryTransport` (ID-114): `AnthropicFoundry`
  con `DefaultAzureCredential` y scope `https://ai.azure.com/.default`.
- Cada modelo se despliega con su propio nombre, y si el despliegue se llama
  distinto se configura con `IDEALIZE_FOUNDRY_DEPLOYMENT_<MODELO>`.
- **El golden set (`pnpm --filter @idealize/agents golden`) sigue en la API de Anthropic** con
  `AnthropicBatchTransport`, porque el 50 % de descuento de la Batch API es lo
  que hace viable correrlo en cada cambio de prompt. T1, T2 y T4 respetan
  `LLM_PROVIDER`.

## Consecuencias

- ID-90 aprovisiona en Bicep el recurso `AIServices`, los despliegues
  `GlobalStandard` de los cinco modelos y el rol _Cognitive Services User_ (o _Azure AI User_) para
  la identidad administrada. No hay secretos de modelo en Key Vault.
- En local se usa `az login` (lo resuelve `DefaultAzureCredential`) o, si hace
  falta, `ANTHROPIC_FOUNDRY_API_KEY`. Sin `LLM_PROVIDER`, todo sigue contra la
  API de Anthropic como hasta ahora.
- **El proyecto queda con dos proveedores:** Foundry para la aplicación y la
  API de Anthropic para el golden set. El secret `ANTHROPIC_API_KEY` de GitHub
  sigue haciendo falta y hoy **no está configurado**: es la causa de que el job
  semanal `evaluacion-de-agentes` falle desde el 7-sep.
- La cuota compartida es un riesgo de calendario: si otro grupo agota un modelo
  la semana de la entrega, nuestras corridas fallan con 429. El plan de
  respaldo es cambiar `LLM_PROVIDER` a `anthropic`, que no requiere desplegar
  código.

## Qué falta verificar

Estas dos verificaciones requieren crear un recurso con costo y quedaron fuera
del spike por decisión del equipo. Se hacen al aprovisionar ID-90, con un
despliegue de `claude-haiku-4-5` (el más barato):

1. **Llamada de prueba** con `LLM_PROVIDER=foundry` y el agente A1 (ID-83).
2. **Que el caché funcione de verdad vía Foundry** (ID-84): dos corridas
   seguidas con el mismo prefijo de más de 1024 tokens y
   `cacheReadInputTokens > 0` en el libro de costos de la segunda. Si da cero,
   el costo por corrida sube unas 10 veces sobre el prefijo y la decisión se
   revisa.

## Revisión

Se revisa si pasa cualquiera de estas:

- El caché no se activa vía Foundry (verificación 2).
- La cuota compartida provoca fallos repetidos en las corridas del equipo.
- Foundry agrega la Batch API: en ese caso el golden set también se muda y se
  elimina la dependencia de `ANTHROPIC_API_KEY`.
