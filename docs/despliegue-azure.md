# Despliegue en Azure

La infraestructura es `infra/main.bicep` (ID-28) y el despliegue lo hace
`.github/workflows/deploy-azure.yml` (ID-29). Un merge a `main` llega a
producción sin intervención manual; lo que sigue es lo que hay que preparar
**una sola vez** para que eso sea cierto.

## Lo que no está verificado, y por qué

Las plantillas no se han desplegado contra una suscripción real: no hay
credenciales de Azure en el entorno donde se escribieron. Lo que sí las revisa
en cada PR que las toca es el job `validar-infra`, que compila cada módulo con
`az bicep build` y pasa el linter — eso atrapa sintaxis, tipos y referencias
rotas entre módulos, pero no que una cuota o una versión de API no exista en tu
suscripción.

**El primer despliegue hay que mirarlo.** Después de ese, el flujo es automático.

## Preparación (una vez)

### 1. Aplicación para GitHub y credenciales federadas

Sin secretos de larga vida: GitHub pide un token en cada ejecución y Azure lo
acepta porque confía en un emisor concreto, para un repositorio y una rama
concretos.

```bash
az ad app create --display-name "idealize-github-deploy"
APP_ID=$(az ad app list --display-name "idealize-github-deploy" --query "[0].appId" -o tsv)
az ad sp create --id "$APP_ID"

# Confianza para los push a main
az ad app federated-credential create --id "$APP_ID" --parameters '{
  "name": "idealize-main",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:Dragnito/Idealize:ref:refs/heads/main",
  "audiences": ["api://AzureADTokenExchange"]
}'

# Y para el entorno `dev`, que es el que el workflow declara
az ad app federated-credential create --id "$APP_ID" --parameters '{
  "name": "idealize-env-dev",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:Dragnito/Idealize:environment:dev",
  "audiences": ["api://AzureADTokenExchange"]
}'
```

El `subject` es la parte importante: ata el permiso a ese repositorio y a esa
rama. Un fork o una rama cualquiera no obtiene nada.

### 2. Permisos sobre la suscripción

```bash
SUB=$(az account show --query id -o tsv)
az role assignment create --assignee "$APP_ID" --role Contributor --scope "/subscriptions/$SUB"
# Necesario porque la plantilla asigna roles (AcrPull, Key Vault, Storage)
az role assignment create --assignee "$APP_ID" --role "User Access Administrator" --scope "/subscriptions/$SUB"
```

`User Access Administrator` es amplio; si la política del tenant no lo permite,
la alternativa es sacar las asignaciones de rol del Bicep y hacerlas a mano una
vez, dejando la plantilla solo con los recursos.

### 3. Secretos del repositorio

| Secreto | De dónde sale |
|---|---|
| `AZURE_CLIENT_ID` | El `appId` de arriba |
| `AZURE_TENANT_ID` | `az account show --query tenantId -o tsv` |
| `AZURE_SUBSCRIPTION_ID` | `az account show --query id -o tsv` |
| `POSTGRES_ADMIN_PASSWORD` | Genérala y guárdala; el Bicep la escribe en Key Vault |
| `KEYVAULT_ADMIN_OBJECT_ID` | Tu objectId, para poder leer secretos desde el portal |

Ninguno es una credencial de Azure de larga vida: los tres primeros son
identificadores públicos, y lo que autentica es el token federado.

### 4. Entorno y activación

El job declara `environment: dev`: créalo en **Settings → Environments** (ahí
se pueden exigir aprobaciones antes de desplegar).

**Al final**, con todo lo anterior listo, crea la variable de repositorio
`AZURE_DEPLOY_ENABLED` con valor `true`:

```bash
gh variable set AZURE_DEPLOY_ENABLED --body true
```

Sin ella, un merge a `main` solo valida las plantillas y no intenta desplegar.
Es a propósito: un despliegue sin los secretos falla a medias, deja recursos
creados en la suscripción y `main` en rojo para todo el equipo.

## Qué hace cada despliegue

1. **Valida** las plantillas (también en los PR que tocan `infra/`).
2. **Aprovisiona** con `az deployment sub create`. Es idempotente: la primera vez
   crea todo, las siguientes solo aplican diferencias.
3. **Construye y publica** la imagen etiquetada con el sha del commit. Nunca
   `latest`: así una revisión dice exactamente qué código corre, y volver atrás
   es apuntar a otra etiqueta en vez de reconstruir.
4. **Migra** con un Container Apps Job de un solo uso, y espera su resultado. Si
   falla, se detiene con la versión anterior sirviendo: media migración con
   código nuevo encima es peor que no desplegar.
5. **Despliega** la revisión nueva.
6. **Comprueba** `/health` hasta treinta veces. El despliegue no termina cuando
   Azure dice que terminó, sino cuando la aplicación responde; sin esto, una
   revisión que arranca y muere en bucle se reporta como éxito.
7. **Vuelve atrás** si el smoke test falla, devolviendo el tráfico a la última
   revisión sana.

## Costo

Lo que tiene costo fijo es el PostgreSQL Flexible Server B1ms —el escalón más
barato con memoria suficiente— y el registro de contenedores en nivel básico. El
entorno de Container Apps cobra por uso, la API se mantiene en una réplica
mínima porque es el camino caliente, y las Functions escalan a cero (ADR 0001).

Alta disponibilidad y respaldos geo-redundantes están apagados a propósito:
duplican el costo del servidor y un proyecto semestral no los justifica. Los
respaldos diarios con retención de siete días sí están.
