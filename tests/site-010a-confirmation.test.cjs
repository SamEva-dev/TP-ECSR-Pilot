const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
function fixture(){
 let actor={userId:'owner',organizationId:'a'}, selection={organizationId:'a',siteId:'one'}, nav, check;
 const signal=initial=>{let v=initial;const f=()=>v;f.set=x=>{v=x};f.asReadonly=()=>f;return f;};
 class NavigationStart{}
 const router={events:{subscribe:f=>{nav=f}}};
 const injector={get:k=>k==='SessionService'?{session:()=>actor}:{selection:()=>selection}};
 const core={Injectable:()=>c=>c,inject:k=>k==='Injector'?injector:router,Injector:'Injector',signal,effect:f=>{check=f}};
 const js=ts.transpileModule(read('src/app/core/confirmation/confirmation.service.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}}).outputText;
 const m={exports:{}};new Function('exports','module','require',js)(m.exports,m,n=>n==='@angular/core'?core:n==='@angular/router'?{NavigationStart,Router:'Router'}:{SessionService:'SessionService',WorkspaceContextService:'WorkspaceContextService'});
 const service=new m.exports.ConfirmationService();
 return {service,actor:v=>{actor=v},site:v=>{selection={...selection,siteId:v}},navigate:()=>nav(new NavigationStart()),check:()=>check()};
}
test('confirmation resolves only on explicit accept and clears pending',async()=>{const {service:s}=fixture();const p=s.ask({message:'delete',tone:'danger'});assert.equal(s.current().options.message,'delete');s.finish(true);assert.equal(await p,true);assert.equal(s.current(),null);});
test('cancel and navigation resolve false',async()=>{const f=fixture();let p=f.service.ask({message:'delete'});f.service.finish(false);assert.equal(await p,false);p=f.service.ask({message:'delete'});f.navigate();assert.equal(await p,false);});
test('second request never replaces existing confirmation',async()=>{const {service:s}=fixture();const p=s.ask({message:'first'});assert.equal(await s.ask({message:'second'}),false);assert.equal(s.current().options.message,'first');s.finish(true);assert.equal(await p,true);});
test('stale actor rejected even before effect runs',async()=>{const f=fixture();const p=f.service.ask({message:'delete'});f.actor({userId:'other',organizationId:'a'});f.service.finish(true);assert.equal(await p,false);});
test('site switch cancels pending confirmation',async()=>{const f=fixture();const p=f.service.ask({message:'delete'});f.site('two');f.check();assert.equal(await p,false);assert.equal(f.service.current(),null);});
test('root mounts one accessible custom dialog and native confirmation calls are absent',()=>{const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(path.join(d,x.name)):[path.join(d,x.name)]);for(const file of walk(path.join(root,'src/app')).filter(x=>x.endsWith('.ts')))assert.doesNotMatch(fs.readFileSync(file,'utf8'),/window\.confirm\s*\(/,file);assert.match(read('src/app/app.component.ts'),/<app-confirmation-dialog\s*\/>/);const h=read('src/app/shared/ui/confirmation-dialog.component.html');assert.match(h,/aria-labelledby/);assert.match(h,/aria-describedby/);assert.match(h,/autofocus/);assert.match(h,/confirmation.finish\(false\)/);assert.match(h,/confirmation.finish\(true\)/);assert.match(read('src/app/shared/ui/confirmation-dialog.component.ts'),/showModal\(\)/);});
test('all confirmation keys translated',()=>{const fr=JSON.parse(read('public/i18n/fr.json')).confirmation,en=JSON.parse(read('public/i18n/en.json')).confirmation;assert.deepEqual(Object.keys(fr),Object.keys(en));for(const key of Object.keys(fr)){assert.ok(fr[key]);assert.ok(en[key]);}});
test('informational dependency modal can never authorize removal',async()=>{const {service:s}=fixture();const p=s.ask({message:'Dependencies',acknowledgeOnly:true});s.finish(true);assert.equal(await p,false);assert.equal(s.current(),null);});
