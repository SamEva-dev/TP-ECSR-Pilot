// Exercise actual service logic with deterministic SignalR/Angular doubles.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const source=fs.readFileSync(path.join(__dirname,'../src/app/core/realtime/realtime.service.ts'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},reportDiagnostics:true});
assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const jwt=()=>`x.${Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')}.x`;
function fixture(t, options={}) {
  let mode=options.mode??'oidc', token=jwt(), generation={}, context={subject:'a',selectedWorkspaceId:'org-a'}, effects=[], connections=[], timers=new Map(), id=0, failure=options.failure, credential=options.credential??'oidc-token';
  const realSet=global.setTimeout, realClear=global.clearTimeout;
  global.setTimeout=(fn,delay)=>{timers.set(++id,{fn,delay});return id;}; global.clearTimeout=n=>timers.delete(n);
  t.after(()=>{global.setTimeout=realSet;global.clearTimeout=realClear;});
  const signal=v=>{const f=()=>v;f.set=x=>{v=x};return f;};
  const tokens={isOidc:()=>mode==='oidc',accessToken:()=>token};
  const oidc={sessionGeneration:()=>generation,bootstrapResult:()=>context,ready:()=>!!context,authorizedHubEndpoint:url=>`${url}?workspaceId=${context.selectedWorkspaceId}`,accessTokenForHub:async()=>typeof credential==='function'?credential():credential};
  class Builder { withUrl(url,opts){this.url=url;this.opts=opts;return this;} configureLogging(){return this;} build(){const c={url:this.url,opts:this.opts,stopped:false,on(name,fn){this.event=fn;},onclose(fn){this.close=fn;},async start(){this.credential=await this.opts.accessTokenFactory();if(failure)throw failure;},async stop(){this.stopped=true;this.close?.();}};connections.push(c);return c;} }
  const a=Symbol(),b=Symbol();const imports={'@angular/core':{Injectable:()=>x=>x,effect:f=>{effects.push(f);f();},signal,inject:k=>k===a?tokens:oidc},'@microsoft/signalr':{HubConnectionBuilder:Builder,HttpTransportType:{WebSockets:1,LongPolling:4},LogLevel:{None:6}},'../../environments/environment':{environment:{apiBaseUrl:'https://api.example',useSharedAuthGate:true}},'../session/auth-token.store':{AuthTokenStore:a},'../oidc/oidc-application-session.service':{OidcApplicationSessionService:b}};
  const mod={exports:{}};new Function('require','exports','module',compiled.outputText)(k=>imports[k],mod.exports,mod);const svc=new mod.exports.RealtimeService();
  const flush=()=>svc.queued;
  return {svc,connections,timers,flush,change:async(c,g={})=>{context=c;generation=g;effects.forEach(f=>f());await flush();}, setFailure:f=>failure=f,setCredential:c=>credential=c,setToken:async v=>{token=v;effects.forEach(f=>f());await flush();}, tick:async()=>{const [key,x]=timers.entries().next().value;timers.delete(key);x.fn();await flush();}};
}
test('OIDC token and workspace are passed to SignalR',async t=>{const f=fixture(t);await f.svc.start();assert.equal(f.connections[0].credential,'oidc-token');assert.match(f.connections[0].url,/workspaceId=org-a$/);assert.equal(f.svc.connected(),true);});
test('legacy token is passed without workspace query',async t=>{const f=fixture(t,{mode:'legacy'});await f.svc.start();assert.ok(f.connections[0].credential);assert.ok(!f.connections[0].url.includes('?'));});
test('parallel starts reuse one connection',async t=>{const f=fixture(t);await Promise.all([f.svc.start(),f.svc.start()]);assert.equal(f.connections.length,1);});
for(const statusCode of [401,403])test(`${statusCode} stops retry even on repeated start`,async t=>{const f=fixture(t,{failure:{statusCode}});await assert.rejects(f.svc.start());await f.svc.start();assert.equal(f.connections.length,1);assert.equal(f.timers.size,0);});
test('new authenticated generation permits connection after denial',async t=>{const f=fixture(t,{failure:{statusCode:401}});await assert.rejects(f.svc.start());f.setFailure(null);await f.change({subject:'a',selectedWorkspaceId:'org-a'});assert.equal(f.svc.connected(),true);});
test('transient failure schedules at most five retries',async t=>{const f=fixture(t,{failure:Error('network')});await assert.rejects(f.svc.start());for(let i=0;i<5;i++){assert.equal(f.timers.size,1);await f.tick();}assert.equal(f.connections.length,6);assert.equal(f.timers.size,0);await f.svc.start();assert.equal(f.connections.length,6);});
test('transient failure recovers',async t=>{const f=fixture(t,{failure:Error('network')});await assert.rejects(f.svc.start());f.setFailure(null);await f.tick();assert.equal(f.svc.connected(),true);assert.equal(f.timers.size,0);});
test('logout cancels retry and drops previous events',async t=>{const f=fixture(t);await f.svc.start();const c=f.connections[0];c.event({eventId:'a'});c.close(Error('network'));assert.equal(f.timers.size,1);await f.change(null);assert.equal(f.timers.size,0);assert.equal(f.svc.lastEvent(),null);assert.equal(c.stopped,true);c.event({eventId:'old'});assert.equal(f.svc.lastEvent(),null);});
test('workspace switch disconnects old hub and rejects old events',async t=>{const f=fixture(t);await f.svc.start();const c=f.connections[0];await f.change({subject:'a',selectedWorkspaceId:'org-b'});assert.equal(c.stopped,true);assert.match(f.connections[1].url,/org-b$/);c.event({eventId:'old'});assert.equal(f.svc.lastEvent(),null);});
test('empty credential fails closed',async t=>{const f=fixture(t,{credential:''});await assert.rejects(f.svc.start(),/REALTIME_SESSION_EXPIRED/);assert.equal(f.timers.size,0);});
test('credential resolved after logout cannot be used',async t=>{let resolve;const f=fixture(t,{credential:()=>new Promise(r=>resolve=r)});const pending=f.svc.start();await Promise.resolve();await Promise.resolve();assert.ok(resolve);const change=f.change(null);resolve('old-token');await assert.rejects(pending,/REALTIME_SESSION_EXPIRED/);await change;assert.equal(f.svc.connected(),false);assert.equal(f.timers.size,0);});
test('explicit stop cancels retry',async t=>{const f=fixture(t,{failure:Error('network')});await assert.rejects(f.svc.start());await f.svc.stop();assert.equal(f.timers.size,0);assert.equal(f.svc.connected(),false);});
test('expired legacy token never opens a hub',async t=>{const f=fixture(t,{mode:'legacy'});await f.setToken('x.'+Buffer.from(JSON.stringify({exp:1})).toString('base64url')+'.x');await f.svc.start();assert.equal(f.connections.length,0);});

test('closed connection drops queued events and clears the previous event',async t=>{const f=fixture(t);await f.svc.start();const c=f.connections[0];c.event({eventId:'before'});assert.equal(f.svc.lastEvent().eventId,'before');c.close(Error('network'));assert.equal(f.svc.lastEvent(),null);c.event({eventId:'after'});assert.equal(f.svc.lastEvent(),null);await f.tick();f.connections[1].event({eventId:'new'});assert.equal(f.svc.lastEvent().eventId,'new');});

test('established close requests access verification and records loss; normal stop does not',async t=>{const f=fixture(t);await f.svc.start();assert.equal(f.svc.accessValidationRevision(),0);f.connections[0].close(Error('network'));assert.equal(f.svc.accessValidationRevision(),1);assert.equal(f.svc.connectionLossRevision(),1);await f.tick();assert.equal(f.svc.accessValidationRevision(),2);await f.svc.stop();assert.equal(f.svc.accessValidationRevision(),2);assert.equal(f.svc.connectionLossRevision(),1);});
test('initial handshake denial requests HTTP verification without pretending an established connection was lost',async t=>{const f=fixture(t,{failure:{statusCode:403}});await assert.rejects(f.svc.start());assert.equal(f.svc.accessValidationRevision(),1);assert.equal(f.svc.connectionLossRevision(),0);await f.svc.start();assert.equal(f.svc.accessValidationRevision(),1);});
test('old hub close after tenant switch is not an access invalidation for the new tenant',async t=>{const f=fixture(t);await f.svc.start();const old=f.connections[0];await f.change({subject:'a',selectedWorkspaceId:'org-b'});old.close(Error('network'));assert.equal(f.svc.accessValidationRevision(),0);assert.equal(f.svc.connectionLossRevision(),0);});
