# ADR 0001 — Hospedaje de Azure Functions

- **Estado:** aceptada
- **Fecha:** 2026-09-07
- **Historia:** ID-30
- **Bloquea:** ID-28 (módulo Bicep de Functions)

## Contexto

Idealize necesita Functions para trabajo asíncrono y esporádico: el empaquetado
de los documentos finales (Sprint 8) y, más adelante, tareas disparadas por cola.
No son el camino caliente de la aplicación; la API y el worker viven en Container
Apps.

Dos restricciones del proyecto acotan la decisión antes de mirar ninguna opción:

1. **Docker es obligatorio en todo el stack**, por decisión de arquitectura ya
   tomada. Todo lo que corra tiene que ser una imagen propia.
2. **El presupuesto es de un curso universitario.** Un costo fijo mensual pesa
   mucho más que el precio por ejecución, porque las ejecuciones van a ser pocas.

El plan **Consumption** queda descartado de entrada: no admite imágenes de
contenedor propias, que es exactamente lo que la restricción 1 exige. Eso deja
dos candidatos reales.

## Opciones consideradas

### A. Plan Premium (Elastic Premium, EP1)

Functions sobre un plan Premium admite contenedores Linux propios, no tiene
arranque en frío porque mantiene instancias siempre calientes, y ofrece
integración con red virtual.

El problema es justamente lo que lo hace bueno: **mantiene al menos una instancia
encendida todo el mes**. Para una carga que se ejecuta unas pocas veces al día
—o unas pocas veces por sprint— se paga una instancia de ~1 vCPU y ~3,5 GB de
memoria las 24 horas para que esté ociosa casi siempre. Es el modelo de costo
opuesto al perfil de uso que tenemos.

### B. Functions sobre el entorno de Container Apps

Azure Functions se puede hospedar **dentro del mismo entorno de Container Apps**
que ya se aprovisiona para la API y el worker. La aplicación de Functions se
declara como un recurso de Functions asociado a ese entorno gestionado, corriendo
la imagen propia del proyecto.

- Reutiliza el entorno que el módulo Bicep ya crea: no aparece un plan nuevo con
  su propio costo fijo.
- **Escala a cero** cuando no hay trabajo, que es lo que corresponde a un uso
  esporádico.
- Comparte con el resto del stack la identidad administrada, el Key Vault, el
  registro de contenedores y Application Insights. Una sola superficie operativa
  en vez de dos.
- Es contenedores de forma nativa, así que la restricción de Docker deja de ser
  una fricción y pasa a ser lo normal.

Lo que se pierde: hay **arranque en frío** en la primera invocación tras un
periodo inactivo, y el soporte de algunos disparadores y enlaces —en particular
Durable Functions— está menos rodado que en Premium.

## Decisión

**Las Functions de Idealize corren sobre el entorno de Container Apps.**

El factor que decide no es técnico sino de perfil de carga: nuestro trabajo
asíncrono es infrecuente y tolera segundos de latencia inicial, porque nadie
espera mirando la pantalla a que se empaquete un documento. Pagar una instancia
encendida todo el mes para evitar un arranque en frío que a nadie molesta es
gastar el presupuesto del curso en el problema equivocado.

La segunda razón es de operación: un entorno menos que aprovisionar, monitorear
y depurar, con la misma identidad y los mismos secretos que el resto.

## Consecuencias

- El módulo Bicep de Functions (ID-28) **no crea un plan de hospedaje propio**:
  asocia la aplicación de Functions al entorno de Container Apps que el mismo
  despliegue ya construye, y le asigna la misma identidad administrada.
- El empaquetado de documentos debe tolerar un arranque en frío. Si alguna vez
  aparece un disparo con expectativa de respuesta inmediata, no va acá.
- **Durable Functions queda fuera por ahora.** Si el flujo asíncrono llegara a
  necesitar orquestación con estado, esta decisión se revisa: es la única
  condición que justificaría el costo fijo de Premium.
- La imagen de Functions se publica en el mismo ACR y se despliega con el mismo
  flujo de CI/CD federado que la API (ID-29).

## Qué verificar antes de aprovisionar

Estas dos cosas se comprueban contra la suscripción real, no contra este
documento, y ninguna cambia la decisión: cambian el plan si fallan.

1. **Cuota y disponibilidad en la región elegida.** Confirmar que la suscripción
   admite el hospedaje de Functions sobre Container Apps en esa región, con
   `az functionapp list-flexconsumption-locations` o el portal, antes de escribir
   el módulo definitivo.
2. **Precio vigente.** El razonamiento de arriba es estructural —instancia
   siempre encendida contra escala a cero— y no depende de una cifra concreta,
   pero la cifra debe salir de la calculadora de Azure del día en que se
   aprovisione, no de una tarifa recordada.

## Revisión

Se revisa si aparece cualquiera de estas tres:

- El trabajo asíncrono deja de ser esporádico y pasa a estar en el camino
  caliente de un usuario que espera.
- Se necesita Durable Functions.
- El entorno de Container Apps se separa por algún motivo del resto del stack,
  con lo que desaparece la ventaja de compartirlo.
