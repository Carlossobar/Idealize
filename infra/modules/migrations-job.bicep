// Migraciones como Container Apps Job de un solo uso.
//
// No corren en el arranque del contenedor de la API: con más de una réplica,
// eso son varios migradores compitiendo por el mismo esquema. Un job manual se
// dispara una vez por despliegue, termina, y su código de salida decide si el
// despliegue sigue.
param name string
param location string
param tags object
param environmentId string
param identityId string
param registryServer string
param image string
param databaseHost string
param databaseName string
param databaseUser string
param postgresPasswordSecretUri string

resource job 'Microsoft.App/jobs@2024-03-01' = {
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
    environmentId: environmentId
    configuration: {
      triggerType: 'Manual'
      // Si una migración tarda más de diez minutos, algo va mal y es mejor
      // enterarse que dejarla corriendo.
      replicaTimeout: 600
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registryServer
          identity: identityId
        }
      ]
      secrets: [
        {
          name: 'postgres-password'
          keyVaultUrl: postgresPasswordSecretUri
          identity: identityId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'migrate'
          image: image
          command: ['pnpm']
          args: ['--filter', '@idealize/db', 'migrate', 'up']
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            {
              name: 'DATABASE_URL'
              value: 'postgres://${databaseUser}@${databaseHost}:5432/${databaseName}?sslmode=require'
            }
            {
              name: 'PGPASSWORD'
              secretRef: 'postgres-password'
            }
          ]
        }
      ]
    }
  }
}

output name string = job.name
