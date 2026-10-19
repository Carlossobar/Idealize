// Functions sobre el entorno de Container Apps.
//
// La decisión y su porqué están en docs/adr/0001-hospedaje-de-azure-functions.md:
// no se crea un plan Premium propio, se reutiliza el entorno que ya existe. El
// trabajo asíncrono es esporádico y tolera el arranque en frío que trae la
// escala a cero.
param name string
param location string
param tags object
param environmentId string
param identityId string
param storageAccountName string
param image string
param registryServer string
param appInsightsConnectionString string

resource storage 'Microsoft.Storage/storageAccounts@2023-01-01' existing = {
  name: storageAccountName
}

resource functions 'Microsoft.Web/sites@2023-12-01' = {
  name: name
  location: location
  tags: tags
  kind: 'functionapp,linux,container,azurecontainerapps'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    managedEnvironmentId: environmentId
    siteConfig: {
      linuxFxVersion: 'DOCKER|${image}'
      acrUseManagedIdentityCreds: true
      acrUserManagedIdentityID: identityId
      appSettings: [
        {
          name: 'FUNCTIONS_EXTENSION_VERSION'
          value: '~4'
        }
        {
          name: 'FUNCTIONS_WORKER_RUNTIME'
          value: 'node'
        }
        {
          name: 'AzureWebJobsStorage__accountName'
          // Por nombre de cuenta y no por cadena de conexión: la cadena lleva
          // una llave compartida, que es justo lo que el módulo de storage apagó.
          value: storage.name
        }
        {
          name: 'AzureWebJobsStorage__credential'
          value: 'managedidentity'
        }
        {
          name: 'AzureWebJobsStorage__clientId'
          value: identityId
        }
        {
          name: 'APPLICATIONINSIGHTS_CONNECTION_STRING'
          value: appInsightsConnectionString
        }
        {
          name: 'DOCKER_REGISTRY_SERVER_URL'
          value: 'https://${registryServer}'
        }
      ]
    }
  }
}

output name string = functions.name
output defaultHostName string = functions.properties.defaultHostName
