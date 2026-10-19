// Fundación de Idealize en Azure (ID-28).
//
// Un solo comando levanta el entorno completo desde cero:
//
//   az deployment sub create --location eastus2 \
//     --template-file infra/main.bicep --parameters infra/parameters/dev.bicepparam
//
// El despliegue apunta a la suscripción y no a un grupo de recursos porque el
// grupo también es parte de lo que se crea: recrear el entorno no debe depender
// de que alguien haya preparado nada a mano.
targetScope = 'subscription'

@description('Prefijo de los nombres. Corto: varios recursos de Azure tienen límites de longitud.')
@minLength(3)
@maxLength(11)
param prefix string = 'idealize'

@description('Entorno lógico. Entra en los nombres y en las etiquetas.')
@allowed(['dev', 'prod'])
param environmentName string = 'dev'

param location string = 'eastus2'

@description('Usuario administrador de PostgreSQL.')
param postgresAdminUser string = 'idealize_admin'

@description('Contraseña administradora. Se guarda en Key Vault y no se devuelve como salida.')
@secure()
param postgresAdminPassword string

@description('Etiqueta de la imagen de la API en el registro, normalmente el sha del commit.')
param apiImageTag string = 'latest'

@description('Objeto de Entra ID que administrará el Key Vault (tu usuario o un grupo).')
param keyVaultAdminObjectId string = ''

@description('Frontend API de la instancia de Clerk (ID-195). Vacío deja Clerk deshabilitado.')
param clerkFrontendApiUrl string = ''

@description('Orígenes de la app web autorizados para Clerk, separados por comas.')
param clerkAuthorizedParties string = ''

@description('Secreto de firma de los webhooks de Clerk. Se guarda en Key Vault.')
@secure()
param clerkWebhookSecret string = ''

var sufijo = uniqueString(subscription().subscriptionId, prefix, environmentName)
var nombreBase = '${prefix}-${environmentName}'

var etiquetas = {
  proyecto: 'idealize'
  entorno: environmentName
  // Sin esto, en tres meses nadie recuerda de dónde salió un recurso.
  origen: 'infra/main.bicep'
}

resource rg 'Microsoft.Resources/resourceGroups@2021-04-01' = {
  name: 'rg-${nombreBase}'
  location: location
  tags: etiquetas
}

// Identidad compartida por los servicios. Es lo que permite que nadie guarde
// credenciales: la API se autentica ante el registro, el Key Vault y el
// almacenamiento siendo quien es, no sabiendo una contraseña.
module identity 'modules/identity.bicep' = {
  scope: rg
  name: 'identity'
  params: {
    name: 'id-${nombreBase}'
    location: location
    tags: etiquetas
  }
}

module observability 'modules/observability.bicep' = {
  scope: rg
  name: 'observability'
  params: {
    workspaceName: 'log-${nombreBase}'
    appInsightsName: 'appi-${nombreBase}'
    location: location
    tags: etiquetas
  }
}

module registry 'modules/registry.bicep' = {
  scope: rg
  name: 'registry'
  params: {
    name: 'cr${prefix}${sufijo}'
    location: location
    tags: etiquetas
    pullPrincipalId: identity.outputs.principalId
  }
}

module keyVault 'modules/keyvault.bicep' = {
  scope: rg
  name: 'keyvault'
  params: {
    name: 'kv-${prefix}-${sufijo}'
    location: location
    tags: etiquetas
    readerPrincipalId: identity.outputs.principalId
    adminObjectId: keyVaultAdminObjectId
    postgresAdminPassword: postgresAdminPassword
    clerkWebhookSecret: clerkWebhookSecret
  }
}

module storage 'modules/storage.bicep' = {
  scope: rg
  name: 'storage'
  params: {
    name: 'st${prefix}${sufijo}'
    location: location
    tags: etiquetas
    contributorPrincipalId: identity.outputs.principalId
  }
}

module postgres 'modules/postgres.bicep' = {
  scope: rg
  name: 'postgres'
  params: {
    name: 'psql-${nombreBase}-${sufijo}'
    location: location
    tags: etiquetas
    administratorLogin: postgresAdminUser
    administratorPassword: postgresAdminPassword
  }
}

module environmentModule 'modules/container-apps-env.bicep' = {
  scope: rg
  name: 'container-apps-env'
  params: {
    name: 'cae-${nombreBase}'
    location: location
    tags: etiquetas
    workspaceId: observability.outputs.workspaceId
    workspaceKey: observability.outputs.workspacePrimaryKey
  }
}

module api 'modules/container-app.bicep' = {
  scope: rg
  name: 'api'
  params: {
    name: 'ca-${nombreBase}-api'
    location: location
    tags: etiquetas
    environmentId: environmentModule.outputs.environmentId
    identityId: identity.outputs.identityId
    registryServer: registry.outputs.loginServer
    image: '${registry.outputs.loginServer}/idealize-api:${apiImageTag}'
    keyVaultUri: keyVault.outputs.vaultUri
    appInsightsConnectionString: observability.outputs.connectionString
    databaseHost: postgres.outputs.fullyQualifiedDomainName
    databaseName: postgres.outputs.databaseName
    databaseUser: postgresAdminUser
    postgresPasswordSecretUri: keyVault.outputs.postgresPasswordSecretUri
    sessionSecretUri: keyVault.outputs.sessionSecretUri
    clerkFrontendApiUrl: clerkFrontendApiUrl
    clerkAuthorizedParties: clerkAuthorizedParties
    clerkWebhookSecretUri: keyVault.outputs.clerkWebhookSecretUri
  }
}

// Las migraciones corren como un job aparte, disparado por el despliegue entre
// la subida de la imagen y la nueva revisión de la API.
module migrations 'modules/migrations-job.bicep' = {
  scope: rg
  name: 'migrations-job'
  params: {
    name: 'caj-${nombreBase}-migrate'
    location: location
    tags: etiquetas
    environmentId: environmentModule.outputs.environmentId
    identityId: identity.outputs.identityId
    registryServer: registry.outputs.loginServer
    image: '${registry.outputs.loginServer}/idealize-api:${apiImageTag}'
    databaseHost: postgres.outputs.fullyQualifiedDomainName
    databaseName: postgres.outputs.databaseName
    databaseUser: postgresAdminUser
    postgresPasswordSecretUri: keyVault.outputs.postgresPasswordSecretUri
  }
}

// Según el ADR 0001, las Functions comparten el entorno de Container Apps en
// vez de tener un plan Premium propio: el trabajo asíncrono es esporádico y
// tolera un arranque en frío.
module functions 'modules/functions.bicep' = {
  scope: rg
  name: 'functions'
  params: {
    name: 'func-${nombreBase}'
    location: location
    tags: etiquetas
    environmentId: environmentModule.outputs.environmentId
    identityId: identity.outputs.identityId
    storageAccountName: storage.outputs.name
    image: '${registry.outputs.loginServer}/idealize-functions:${apiImageTag}'
    registryServer: registry.outputs.loginServer
    appInsightsConnectionString: observability.outputs.connectionString
  }
}

output resourceGroupName string = rg.name
output registryLoginServer string = registry.outputs.loginServer
output apiFqdn string = api.outputs.fqdn
output containerAppName string = api.outputs.name
output environmentId string = environmentModule.outputs.environmentId
output keyVaultName string = keyVault.outputs.name
output migrationsJobName string = migrations.outputs.name
output postgresHost string = postgres.outputs.fullyQualifiedDomainName
