// Registro de contenedores.
param name string
param location string
param tags object

@description('Identidad que podrá descargar imágenes.')
param pullPrincipalId string

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    // Básico alcanza para un proyecto de curso: lo que se paga de más en los
    // niveles superiores es geo-replicación, que acá no se usa.
    name: 'Basic'
  }
  properties: {
    // El usuario administrador es una contraseña de larga vida dentro del
    // registro. Se apaga: el acceso va por identidad administrada.
    adminUserEnabled: false
  }
}

@description('AcrPull: rol integrado que permite descargar imágenes sin poder subirlas.')
var acrPullRoleId = '7f951dda-4ed3-4680-a7ca-43fe172d538d'

resource pull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, pullPrincipalId, acrPullRoleId)
  scope: registry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRoleId)
    principalId: pullPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output loginServer string = registry.properties.loginServer
output registryId string = registry.id
