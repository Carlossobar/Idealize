// PostgreSQL Flexible Server.
param name string
param location string
param tags object
param administratorLogin string

@secure()
param administratorPassword string

@description('Nombre de la base que usa la aplicación.')
param databaseName string = 'idealize'

resource server 'Microsoft.DBforPostgreSQL/flexibleServers@2022-12-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    // B1ms: el escalón más barato con memoria suficiente. Es lo que el
    // presupuesto del curso admite, y alcanza para el volumen de un proyecto
    // semestral.
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '15'
    administratorLogin: administratorLogin
    administratorLoginPassword: administratorPassword
    storage: {
      storageSizeGB: 32
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      // Alta disponibilidad duplica el costo del servidor. Para un proyecto de
      // curso no se justifica; el respaldo diario sí.
      mode: 'Disabled'
    }
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2022-12-01' = {
  parent: server
  name: databaseName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

// Sin red virtual, el servidor solo acepta conexiones de servicios de Azure.
// No es "abierto a internet": es el escalón mínimo que permite que Container
// Apps se conecte sin montar una VNET, y se estrecha cuando haga falta.
resource reglaAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2022-12-01' = {
  parent: server
  name: 'permitir-servicios-de-azure'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

output fullyQualifiedDomainName string = server.properties.fullyQualifiedDomainName
output databaseName string = database.name
output serverId string = server.id
