// Key Vault: el único lugar donde viven los secretos.
param name string
param location string
param tags object

@description('Identidad que podrá leer secretos (la de los servicios).')
param readerPrincipalId string

@description('Persona o grupo que administra el vault. Vacío para no asignar nadie.')
param adminObjectId string = ''

@secure()
param postgresAdminPassword string

@description('Secreto de firma de los webhooks de Clerk (whsec_…). Vacío si Clerk no está configurado.')
@secure()
param clerkWebhookSecret string = ''

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: name
  location: location
  tags: tags
  properties: {
    sku: {
      family: 'A'
      name: 'standard'
    }
    tenantId: subscription().tenantId
    // Permisos por RBAC y no por políticas de acceso: las políticas son una
    // lista aparte que se desincroniza de los roles del resto de la suscripción.
    enableRbacAuthorization: true
    // Un secreto borrado por error se puede recuperar durante una semana.
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: 'Enabled'
  }
}

var secretsUserRoleId = '4633458b-17de-408a-b874-0445c86b69e6'
var secretsOfficerRoleId = 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'

resource lectura 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(vault.id, readerPrincipalId, secretsUserRoleId)
  scope: vault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsUserRoleId)
    principalId: readerPrincipalId
    principalType: 'ServicePrincipal'
  }
}

resource administracion 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (adminObjectId != '') {
  name: guid(vault.id, adminObjectId, secretsOfficerRoleId)
  scope: vault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', secretsOfficerRoleId)
    principalId: adminObjectId
  }
}

resource postgresPassword 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'postgres-admin-password'
  properties: {
    value: postgresAdminPassword
  }
}

// El secreto de sesión se genera aquí y nadie lo ve: no hace falta que ninguna
// persona lo conozca, solo que la API pueda leerlo.
resource sessionSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'session-secret'
  properties: {
    value: '${uniqueString(vault.id, 'session')}${uniqueString(subscription().subscriptionId, name)}'
  }
}

// Este no se puede generar: lo emite Clerk al crear el endpoint del webhook.
resource clerkWebhook 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = if (clerkWebhookSecret != '') {
  parent: vault
  name: 'clerk-webhook-secret'
  properties: {
    value: clerkWebhookSecret
  }
}

output name string = vault.name
output vaultUri string = vault.properties.vaultUri
output postgresPasswordSecretUri string = postgresPassword.properties.secretUri
output sessionSecretUri string = sessionSecret.properties.secretUri
output clerkWebhookSecretUri string = clerkWebhook.?properties.secretUri ?? ''
