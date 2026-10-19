// Cuenta de almacenamiento para los documentos generados y los artefactos del
// empaquetado asíncrono.
param name string
param location string
param tags object

@description('Identidad que podrá leer y escribir blobs.')
param contributorPrincipalId string

resource storage 'Microsoft.Storage/storageAccounts@2023-01-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    name: 'Standard_LRS'
  }
  kind: 'StorageV2'
  properties: {
    // Las llaves compartidas son credenciales de larga vida que cualquiera que
    // las vea puede usar desde cualquier parte: se apagan y todo va por
    // identidad administrada.
    allowSharedKeyAccess: false
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource blobs 'Microsoft.Storage/storageAccounts/blobServices@2023-01-01' = {
  parent: storage
  name: 'default'
}

resource documentos 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-01-01' = {
  parent: blobs
  name: 'documentos'
  properties: {
    publicAccess: 'None'
  }
}

var blobContributorRoleId = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'

resource escritura 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, contributorPrincipalId, blobContributorRoleId)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobContributorRoleId)
    principalId: contributorPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output name string = storage.name
output blobEndpoint string = storage.properties.primaryEndpoints.blob
