const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'../src/app');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
function load(file,modules){
 const result=ts.transpileModule(read(file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
 assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const m={exports:{}};new Function('require','exports','module',result.outputText)(n=>modules[n]??{},m.exports,m);return m.exports;
}
const signal=v=>{const s=()=>v;s.set=n=>v=n;return s;};
const owner={id:'owner-guid',firstName:'Sam Test',lastName:'ECSR',email:'owner@example.test',status:'Active',isInvitation:false,isOrganizationOwner:true,roles:['site_direction']};
const sameName={...owner,id:'other-guid',email:'other@example.test',isOrganizationOwner:false};
function directory(pages){
 const {PedagoraAccessApiService}=load('core/access/pedagora-access-api.service.ts',{'@angular/core':{Injectable:()=>x=>x,inject:()=>({})},'rxjs':{firstValueFrom:async x=>x},'../../environments/environment':{environment:{apiBaseUrl:''}}});
 return PedagoraAccessApiService.prototype.membersWithRole.call({list:page=>pages[page-1]},'site_direction');
}
test('eligible directory already deduplicates identity across pages, keeps homonyms and excludes invitations and suspended accounts',async()=>{
 const rows=await directory([{items:[owner,{...owner,status:'Suspended',id:'suspended'},{...owner,isInvitation:true,id:'invite'}],totalCount:101},{items:[owner,sameName],totalCount:101}]);
 assert.deepEqual(rows.map(x=>x.id),['owner-guid','other-guid']);
});
function drawer(){
 const effects=[],saved=[];
 class FormControl{constructor(v){this.value=v;this.errors=null;}setValue(v){this.value=v;}setErrors(v){this.errors=v;}hasError(k){return !!this.errors?.[k];}}
 class FormGroup{constructor(c){this.controls=c;}reset(v){for(const [k,x] of Object.entries(v))this.controls[k].setValue(x);}get invalid(){return Object.values(this.controls).some(c=>!!c.errors);}getRawValue(){return Object.fromEntries(Object.entries(this.controls).map(([k,c])=>[k,c.value]));}markAllAsTouched(){}}
 const requests=[];let org='org-a';
 const profile=load('core/administration/organization-profile-validation.ts',{}); const validation=load('features/sites/site-drawer/site-form-validation.ts',{'../../../core/administration/organization-profile-validation':profile});
 const {SiteDrawerComponent}=load('features/sites/site-drawer/site-drawer.component.ts',{'@angular/core':{Component:()=>x=>x,ChangeDetectionStrategy:{OnPush:0},signal,inject:x=>x,effect:f=>effects.push(f),input:signal,output:()=>({emit:x=>saved.push(x)})},'./site-form-validation':validation,'@angular/forms':{FormControl,FormGroup,ReactiveFormsModule:{},Validators:{}},'../../../core/access/pedagora-access-api.service':{PedagoraAccessApiService:{membersWithRole:()=>new Promise(resolve=>requests.push(resolve))}},'../../../core/workspace/workspace-context.service':{WorkspaceContextService:{organization:()=>({apiId:org})}}});
 const d=new SiteDrawerComponent();d.open.set(true);d.site.set({manager:'Sam Test ECSR',managerAuthGateUserId:owner.id,status:'active',name:'Site',code:'S',city:'Nice',address:'Rue Test',postalCode:'06000',phone:'0400000000',email:'test@example.com'});effects[0]();return{d,saved,requests,rerun:()=>effects[0](),switchOrg:()=>org='org-b'};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('existing identity is selected before and after asynchronous eligible list, and submitted unchanged',async()=>{
 const {d,saved,requests}=drawer();assert.equal(d.form.controls.managerAuthGateUserId.value,owner.id);assert.equal(d.assignedManagerOutsideList(),true);requests[0]([owner]);await tick();assert.equal(d.assignedManagerOutsideList(),false);assert.equal(d.form.controls.managerAuthGateUserId.value,owner.id);d.submit();assert.equal(saved[0].managerAuthGateUserId,owner.id);
});
test('unavailable assigned identity is shown separately, never replaced by a homonym',async()=>{const {d,requests}=drawer();requests[0]([sameName]);await tick();assert.equal(d.assignedManagerOutsideList(),true);assert.equal(d.form.controls.managerAuthGateUserId.value,owner.id);});
test('switch clears previous candidates and ignores late result',async()=>{const f=drawer();f.switchOrg();f.d.site.set(null);f.rerun();assert.deepEqual(f.d.eligibleManagers(),[]);f.requests[0]([owner]);await tick();assert.deepEqual(f.d.eligibleManagers(),[]);f.requests[1]([sameName]);await tick();assert.deepEqual(f.d.eligibleManagers().map(x=>x.id),[sameName.id]);});
test('template has a single null placeholder and identity-based options; legacy name not a selectable duplicate',()=>{const html=read('features/sites/site-drawer/site-drawer.component.html');assert.equal((html.match(/<option \[ngValue\]="null"/g)||[]).length,1);assert.match(html,/<option \[ngValue\]="manager.id"/);assert.match(html,/@if \(assignedManagerOutsideList\(\)\)/);assert.doesNotMatch(html,/<option value="">\{\{ site\(\)!\.manager/);});

test('required manager is dynamic and blocks empty active or attention forms',async()=>{const {d,saved,requests}=drawer();requests[0]([owner]);await tick();d.form.controls.managerAuthGateUserId.setValue(null);assert.equal(d.canSubmit(),false);d.submit();assert.equal(saved.length,0);d.form.controls.status.setValue('attention');assert.equal(d.canSubmit(),false);d.form.controls.status.setValue('inactive');assert.equal(d.canSubmit(),true);});
test('field errors block save before API and disappear after correction',async()=>{const {d,saved,requests}=drawer();requests[0]([owner]);await tick();d.form.controls.email.setValue('bad');assert.equal(d.fieldError('email'),'errors.ORGANIZATION_EMAIL_INVALID');d.submit();assert.equal(saved.length,0);d.form.controls.email.setValue('test@example.com');assert.equal(d.fieldError('email'),'');assert.equal(d.canSubmit(),true);});
