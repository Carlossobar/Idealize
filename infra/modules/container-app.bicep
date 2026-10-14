// La API como Container App.
param name string
param location string
param tags object
param environmentId string

@description('Identidad administrada con la que descarga la imagen y lee secretos.')
param identityId string
param registryServer string
param image string
param keyVaultUri string
param appInsightsConnectionString string
param databaseHost string
param databaseName string
param databaseUser string

@description('URI del secreto de Key Vault con la contraseña de la base.')
param postgresPasswordSecretUri string

@description('URI del secreto de Key Vault con el secreto de sesión.')
param sessionSecretUri string

@description('Frontend API de la instancia de Clerk. Vacío deja Clerk deshabilitado.')
param clerkFrontendApiUrl string = ''

@description('Orígenes de la app web autorizados para Clerk, separados por comas.')
param clerkAuthorizedParties string = ''

@description('URI del secreto de Key Vault con la firma de los webhooks de Clerk. Vacío los deshabilita.')
param clerkWebhookSecretUri string = ''

// Clerk es opcional, como el SSO de Entra ID: sin estos valores la API arranca
// igual y solo sus rutas responden 503.
var clerkSecrets = clerkWebhookSecretUri == '' ? [] : [
  {
    name: 'clerk-webhook-secret'
    keyVaultUrl: clerkWebhookSecretUri
    identity: identityId
  }
]

var clerkEnv = concat(
  clerkFrontendApiUrl == '' ? [] : [
    {
      name: 'CLERK_FRONTEND_API_URL'
      value: clerkFrontendApiUrl
    }
    {
      name: 'CLERK_AUTHORIZED_PARTIES'
      value: clerkAuthorizedParties
    }
  ],
  clerkWebhookSecretUri == '' ? [] : [
    {
      name: 'CLERK_WEBHOOK_SECRET'
      secretRef: 'clerk-webhook-secret'
    }
  ]
)

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: name
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    managedEnvironmentId: environmentId
    configuration: {
      ingress: {
        external: true
        targetPort: 3000
        transport: 'auto'
      }
      registries: [
        {
          server: registryServer
          identity: identityId
        }
      ]
      // Los secretos se referencian desde Key Vault: su valor no aparece ni en
      // la plantilla, ni en el historial del despliegue, ni en el portal.
      secrets: concat([
        {
          name: 'postgres-password'
          keyVaultUrl: postgresPasswordSecretUri
          identity: identityId
        }
        {
          name: 'session-secret'
          keyVaultUrl: sessionSecretUri
          identity: identityId
        }
      ], clerkSecrets)
    }
    template: {
      containers: [
        {
          name: 'api'
          image: image
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: concat([
            {
              name: 'PORT'
              value: '3000'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'AZURE_CLIENT_ID'
              value: identityId
            }
            {
              name: 'KEY_VAULT_URI'
              value: keyVaultUri
            }
            {
              name: 'APPLICATIONINSIGHTS_CONNECTION_STRING'
              value: appInsightsConnectionString
            }
            {
              name: 'PGSSLMODE'
              value: 'require'
            }
            {
              name: 'SESSION_SECRET'
              secretRef: 'session-secret'
            }
            {
              name: 'DATABASE_URL'
              // La contraseña entra por referencia al secreto, no interpolada
              // en la plantilla.
              value: 'postgres://${databaseUser}@${databaseHost}:5432/${databaseName}?sslmode=require'
            }
            {
              name: 'PGPASSWORD'
              secretRef: 'postgres-password'
            }
          ], clerkEnv)
          probes: [
            {
              type: 'Readiness'
              httpGet: {
                path: '/health'
                port: 3000
              }
              initialDelaySeconds: 5
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        // Una réplica mínima y no cero: la API es el camino caliente y un
        // arranque en frío se le nota al usuario que espera.
        minReplicas: 1
        maxReplicas: 3
        rules: [
          {
            name: 'http'
            http: {
              metadata: {
                concurrentRequests: '50'
              }
            }
          }
        ]
      }
    }
  }
}

output name string = app.name
output fqdn string = app.properties.configuration.ingress.fqdn
