// Log Analytics y Application Insights.
param workspaceName string
param appInsightsName string
param location string
param tags object

resource workspace 'Microsoft.OperationalInsights/workspaces@2022-10-01' = {
  name: workspaceName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    // Treinta días alcanzan para depurar un incidente y evitan que el costo de
    // retención crezca sin que nadie lo mire.
    retentionInDays: 30
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: appInsightsName
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: workspace.id
  }
}

output workspaceId string = workspace.properties.customerId
@secure()
output workspacePrimaryKey string = workspace.listKeys().primarySharedKey
output connectionString string = appInsights.properties.ConnectionString
