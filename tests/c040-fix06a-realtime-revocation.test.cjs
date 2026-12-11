const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../../PedagoraPilotAPI/src/PedagoraPilot.Api',name),'utf8');
test('registry is shared by filter and handler',()=>{assert.match(read('Program.cs'),/AddSingleton<WorkspaceRealtimeConnections>/);assert.match(read('Hubs/WorkspaceRealtimeHubFilter.cs'),/WorkspaceRealtimeConnections connections/);assert.match(read('Hubs/SignalRRealtimeNotificationHandler.cs'),/WorkspaceRealtimeConnections connections/);});
test('registration precedes initial lease validation and disconnect removes registry entry',()=>{const s=read('Hubs/WorkspaceRealtimeHubFilter.cs');assert.ok(s.indexOf('connections.Register(')<s.indexOf('await lease.InitializeAsync('));assert.match(s,/connections.Remove\(context.Context.ConnectionId\)/);assert.match(s,/WorkspaceRealtimeMonitor.WatchAsync/);});
test('targeted invalidation precedes sanitized broadcast',()=>{const s=read('Hubs/SignalRRealtimeNotificationHandler.cs');assert.ok(s.indexOf('_connections.Invalidate(notification)')<s.indexOf('.SendAsync('));assert.match(s,/WorkspaceRealtimeInvalidation.From\(notification\)/);assert.match(read('Hubs/WorkspaceRealtimeConnections.cs'),/entry.Organization != notification.OrganizationId \|\| !subjects.Contains\(entry.Subject\)/);});
