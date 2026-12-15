const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const ts=require('typescript');
const root=path.join(__dirname,'..');const read=p=>fs.readFileSync(path.join(root,p),'utf8');
function load(file,mods={}){const out=ts.transpileModule(read('src/app/'+file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);const m={exports:{}};new Function('require','exports','module',out.outputText)(n=>n==='@angular/core'?{Injectable:()=>x=>x,Component:()=>x=>x,ChangeDetectionStrategy:{OnPush:0}}:mods[n]??{},m.exports,m);return m.exports;}
const W=load('core/workspace/workspace-context.service.ts').WorkspaceContextService.prototype;
const P=load('core/models/referential-presentation.ts');
const R=load('features/referentials/referentials.component.ts',{'../../core/models/referential-presentation':P}).ReferentialsComponent.prototype;
const old={organizationId:'org',siteId:'site',programId:'program',cohortId:'cohort',level:'cohort'};
test('unavailable program retains authorized site, not another site or cohort',()=>{assert.deepEqual(W.retainAccessibleAncestor.call({isSelectionAccessible:s=>s.level==='site'},old),{...old,programId:'',cohortId:'',level:'site'});});
test('revoked site retains organization only',()=>{assert.deepEqual(W.retainAccessibleAncestor.call({isSelectionAccessible:s=>s.level==='organization'},old),{...old,siteId:'',programId:'',cohortId:'',level:'organization'});});
test('unauthorized organization never retained',()=>assert.equal(W.retainAccessibleAncestor.call({isSelectionAccessible:()=>false},old),null));
test('road blocks count professional competencies; other curricula retain root count',()=>{const data={familyCode:'ROAD_EDUCATION',certificationCode:'RNCP41862',competencies:[{subCompetencies:Array(7)},{subCompetencies:Array(4)}]};assert.equal(R.competencyCount(data),11);assert.equal(R.competencyCount({...data,familyCode:'OTHER'}),2);});
test('both languages expose identical context guidance keys',()=>{const fr=JSON.parse(read('public/i18n/fr.json')).contextGuidance,en=JSON.parse(read('public/i18n/en.json')).contextGuidance;assert.deepEqual(Object.keys(fr).sort(),Object.keys(en).sort());for(const k of Object.keys(fr)){assert.ok(fr[k]);assert.ok(en[k]);}});
test('drawer uses program UUID and only active referentials',()=>{const h=read('src/app/features/promotions/promotions.component.html'),s=read('src/app/features/promotions/create-promotion-drawer/create-promotion-drawer.component.ts');assert.match(h,/\[programId\]="workspace.program\(\)\?\.apiId/);assert.match(s,/item.programApiId === this.programId\(\) && item.status === "active"/);});
