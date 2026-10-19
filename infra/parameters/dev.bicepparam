using '../main.bicep'

param prefix = 'idealize'
param environmentName = 'dev'
param location = 'eastus2'
param postgresAdminUser = 'idealize_admin'

// La contraseña no vive acá. Se pasa en la línea de comandos desde un secreto
// del CI, o se lee de la variable de entorno con `readEnvironmentVariable`:
//
//   az deployment sub create ... --parameters postgresAdminPassword=$PGPASS
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD', '')

param apiImageTag = readEnvironmentVariable('API_IMAGE_TAG', 'latest')
param keyVaultAdminObjectId = readEnvironmentVariable('KEYVAULT_ADMIN_OBJECT_ID', '')
