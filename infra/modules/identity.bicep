// Identidad administrada asignada por el usuario.
//
// Asignada por el usuario y no por el sistema porque la comparten varios
// servicios y sobrevive a que cualquiera de ellos se recree: los permisos se
// conceden una vez y no en cada despliegue.
param name string
param location string
param tags object

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: name
  location: location
  tags: tags
}

output identityId string = identity.id
output principalId string = identity.properties.principalId
output clientId string = identity.properties.clientId
