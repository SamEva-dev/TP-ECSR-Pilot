const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'src/app/features/referentials/dea-structure');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ref-fix-002-'));
cp.execFileSync('tsc', ['--strict','--target','ES2022','--module','commonjs','--outDir',temp,path.join(dir,'dea-structure-editor.ts'),path.join(dir,'dea-structure.models.ts')]);
const e = require(path.join(temp,'dea-structure-editor.js'));
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
// Synthetic structural test data only. This is not a DEA curriculum or production seed.
const empty = () => ({blocks:[],competencies:[],modules:[],stages:[],assessmentByBlock:[],totalHours:801,instituteHours:556,internshipHours:245,pedagogicalFollowupHours:3});
function full() {
  const d = empty();
  d.competencies = Array.from({length:11}, (_,i)=>({number:i+1,code:`C${i+1}`,label:`Fixture competency ${i+1}`,kind:'Professional'}));
  d.blocks = Array.from({length:5}, (_,i)=>({code:`B${i+1}`,label:`Fixture block ${i+1}`,competencyNumbers:[[1,2,3],[4,5],[6,7],[8,9],[10,11]][i]}));
  d.modules = Array.from({length:10}, (_,i)=>({number:i+1,code:`M${i+1}`,label:`Fixture module ${i+1}`,hours:[70,70,35,105,105,7,21,35,35,70][i],competencyNumbers:i===7?[8,9]:[i>7?i+2:i+1]}));
  d.stages = [70,70,105].map((hours,i)=>({label:`Fixture placement ${i+1}`,hours}));
  d.assessmentByBlock = d.blocks.map(b=>({block:b.code,modes:['Fixture assessment']}));
  return d;
}
test('empty initialized draft is persistable but not publishable',()=>{assert.deepEqual(e.validateDeaDraft(empty()),[]);assert.equal(e.isDeaComplete(empty()),false)});
test('complete synthetic structure satisfies counts and totals',()=>{const d=full();assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.sumDeaHours(d,'modules'),553);assert.equal(e.sumDeaHours(d,'stages'),245);assert.equal(e.isDeaComplete(d),true)});
test('partially completed draft can be saved',()=>{const d=empty();d.competencies.push({number:1,code:'C1',label:'Fixture',kind:'Professional'});assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('three placements totaling under 245h remain draft only',()=>{const d=full();d.stages[0].hours=69;assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('stage hours over target rejected',()=>{const d=full();d.stages[0].hours=71;assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.invalidHours'))});
test('too many stages rejected',()=>{const d=empty();d.stages=Array.from({length:4},()=>({label:'fixture',hours:1}));assert.ok(e.validateDeaDraft(d).length)});
test('full module section must total 553h',()=>{const d=full();d.modules[9].hours=69;assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.invalidHours'))});
test('module hours missing, fractional, negative or zero rejected',()=>{for(const hours of [null,1.5,-1,0]) {const d=full();d.modules[0].hours=hours;assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.moduleHoursRequired'))}});
test('duplicate competency numbers rejected',()=>{const d=full();d.competencies[1].number=1;assert.ok(e.validateDeaDraft(d).length)});
test('duplicate codes are case insensitive',()=>{const d=full();d.modules[1].code='m1';assert.ok(e.validateDeaDraft(d).length)});
test('missing competency reference rejected',()=>{const d=full();d.blocks[0].competencyNumbers=[999];assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.invalidCompetencyReference'))});
test('one competency cannot belong to two blocks',()=>{const d=full();d.blocks[1].competencyNumbers.push(1);assert.ok(e.validateDeaDraft(d).length)});
test('all 11 competencies must be assigned when all five blocks exist',()=>{const d=full();d.blocks[0].competencyNumbers.pop();assert.ok(e.validateDeaDraft(d).length)});
test('missing assessment block and empty modes rejected',()=>{const d=full();d.assessmentByBlock[0].block='missing';d.assessmentByBlock[1].modes=[''];assert.ok(e.validateDeaDraft(d).length)});
test('duplicate assessed block rejected',()=>{const d=full();d.assessmentByBlock[1].block=d.assessmentByBlock[0].block;assert.ok(e.validateDeaDraft(d).length)});
test('blank title cannot pass UI validation',()=>{const d=full();d.modules[0].label=' ';assert.ok(e.validateDeaDraft(d).includes('deaEditor.errors.labelRequired'))});
test('fixed totals cannot be changed',()=>{const d=full();d.totalHours=800;assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.invalidHours'))});
test('patch preserves unknown properties and does not mutate original document',()=>{const d=full();d.other={future:true};d.modules[0].future='keep';const edited=e.patchDeaRow(d,'modules',0,{label:'New'});assert.equal(edited.modules[0].future,'keep');assert.deepEqual(edited.other,{future:true});assert.equal(d.modules[0].label,'Fixture module 1');assert.equal(edited.modules[0].label,'New');assert.deepEqual(edited.stages,d.stages)});
test('legacy title convention is preserved',()=>{assert.deepEqual(e.setDeaLabel({title:'Before',extra:true},'After'),{title:'After'})});
test('new rows do not insert invented educational content',()=>{assert.equal(e.newDeaRow('competencies').label,'');assert.equal(e.newDeaRow('modules').hours,null);assert.deepEqual(e.newDeaRow('blocks').competencyNumbers,[])});
test('invalid response shape rejected',()=>{assert.equal(e.isDeaDocumentShape({blocks:[]}),false);assert.equal(e.isDeaDocumentShape(empty()),true);assert.equal(e.isDeaDocumentShape(null),false)});
test('structured editor is wired to normal API, without a JSON input',()=>{const html=fs.readFileSync(path.join(dir,'dea-structure.component.html'),'utf8');const ts=fs.readFileSync(path.join(dir,'dea-structure.component.ts'),'utf8');const api=fs.readFileSync(path.join(dir,'dea-structure-api.service.ts'),'utf8');assert.doesNotMatch(html,/dea-section-editor|jsonLabel|<pre/);assert.match(html,/toggleReference/);assert.match(html,/addMode/);assert.match(ts,/saveRequested\.emit\(structuredClone\(doc\)\)/);assert.match(api,/expectedUpdatedAtUtc/);assert.match(api,/expectEmpty: 'true'/);});
test('all new static translation keys exist in FR and EN',()=>{const files=['dea-structure.component.html','dea-structure-editor.ts','dea-structure.component.ts'];const strings=files.map(x=>fs.readFileSync(path.join(dir,x),'utf8')).join('\n')+fs.readFileSync(path.join(dir,'../referential-detail/referential-detail.component.html'),'utf8')+fs.readFileSync(path.join(dir,'../referential-detail/referential-detail.component.ts'),'utf8');const keys=new Set([...strings.matchAll(/['"](deaEditor\.[\w.]+)['"]/g)].map(m=>m[1]));for(const lang of ['fr','en']){const dict=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8'));for(const key of keys){assert.ok(key.split('.').reduce((v,k)=>v?.[k],dict),`${lang}: ${key}`)}assert.ok(dict.errors.DEA_STRUCTURE_CHANGED)}});

// REF-FIX-004: module links are optional while drafting, mandatory and exact at publication.
test('legacy module links absent: draft valid, publication blocked',()=>{const d=full();for(const m of d.modules) delete m.competencyNumbers;assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('empty module link array can be saved but cannot publish',()=>{const d=full();d.modules[7].competencyNumbers=[];assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('module reference to missing competency rejected',()=>{const d=full();d.modules[0].competencyNumbers=[99];assert.ok(e.validateDeaDraft(d).includes('qa41b4.errors.invalidCompetencyReference'))});
test('duplicate module reference rejected',()=>{const d=full();d.modules[7].competencyNumbers=[8,8];assert.ok(e.validateDeaDraft(d).length);assert.equal(e.isDeaComplete(d),false)});
test('malformed module links rejected',()=>{for(const links of [null,'1',["1"],[1.5],{}]){const d=full();d.modules[0].competencyNumbers=links;assert.ok(e.validateDeaDraft(d).length)}});
test('wrong but existing reference saves draft only',()=>{const d=full();d.modules[0].competencyNumbers=[2];assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('M08 requires C08 and C09 independent of order',()=>{const d=full();d.modules[7].competencyNumbers=[9,8];assert.equal(e.isDeaComplete(d),true);d.modules[7].competencyNumbers=[8];assert.equal(e.isDeaComplete(d),false)});
test('M09 and M10 require C10 and C11 respectively',()=>{assert.deepEqual(e.expectedModuleCompetencies(9),[10]);assert.deepEqual(e.expectedModuleCompetencies(10),[11]);assert.deepEqual(e.expectedModuleCompetencies(null),[])});
test('explicit mapping preserves all fields and original document',()=>{const d=full();d.extra={a:1};d.modules[7].extra='keep';for(const m of d.modules)delete m.competencyNumbers;const before=structuredClone(d);const mapped=e.applyModuleLinks(d);assert.deepEqual(d,before);assert.equal(e.isDeaComplete(mapped),true);assert.deepEqual(mapped.modules[7].competencyNumbers,[8,9]);for(const m of mapped.modules)delete m.competencyNumbers;assert.deepEqual(mapped,d)});
test('mapping not applied with missing or duplicate numbers',()=>{for(const mutate of [d=>d.modules.pop(),d=>d.competencies.pop(),d=>d.modules[0].number=2,d=>d.competencies[0].number=2]){const d=full();mutate(d);assert.equal(e.canApplyModuleLinks(d),false);assert.equal(e.applyModuleLinks(d),d)}});
test('mapping idempotent and existing links not mutated on original',()=>{const d=full();d.modules[0].competencyNumbers=[2];const m=e.applyModuleLinks(d);assert.deepEqual(m,e.applyModuleLinks(m));assert.deepEqual(d.modules[0].competencyNumbers,[2])});
test('module checkbox editor and explicit apply action exist',()=>{const html=fs.readFileSync(path.join(dir,'dea-structure.component.html'),'utf8');const ts=fs.readFileSync(path.join(dir,'dea-structure.component.ts'),'utf8');assert.match(html,/activeSection\(\) === 'blocks' \|\| activeSection\(\) === 'modules'/);assert.match(html,/applyExpectedModuleLinks\(\)/);assert.match(ts,/this\.draft\.set\(applyModuleLinks\(doc\)\)/)});

// DEA-VALIDATION-001: equal totals do not prove the correct distribution.
test('module hours redistributed with correct total remain draft only',()=>{const d=full();d.modules[0].hours=60;d.modules[1].hours=80;assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.sumDeaHours(d,'modules'),553);assert.deepEqual(e.publicationDistributionIssues(d),['deaEditor.publicationModuleHours']);assert.equal(e.isDeaComplete(d),false)});
test('stage hours redistributed with correct total remain draft only',()=>{const d=full();d.stages[0].hours=60;d.stages[1].hours=80;assert.deepEqual(e.validateDeaDraft(d),[]);assert.equal(e.sumDeaHours(d,'stages'),245);assert.deepEqual(e.publicationDistributionIssues(d),['deaEditor.publicationStageHours']);assert.equal(e.isDeaComplete(d),false)});
test('competencies assigned once but to wrong groups remain draft only',()=>{const d=full();d.blocks[0].competencyNumbers=[1,2,4];d.blocks[1].competencyNumbers=[3,5];assert.deepEqual(e.validateDeaDraft(d),[]);assert.deepEqual(e.publicationDistributionIssues(d),['deaEditor.publicationBlockLinks']);assert.equal(e.isDeaComplete(d),false)});
test('publication distributions are independent of row and link order and local code style',()=>{const d=full();d.modules.reverse();d.stages.reverse();d.blocks.reverse();d.blocks.forEach(b=>b.competencyNumbers.reverse());assert.deepEqual(e.publicationDistributionIssues(d),[]);assert.equal(e.isDeaComplete(d),true)});
test('all three distribution defects are visible together',()=>{const d=full();d.modules[0].hours=69;d.modules[1].hours=71;d.stages[0].hours=69;d.stages[1].hours=71;d.blocks[0].competencyNumbers=[1,2,4];d.blocks[1].competencyNumbers=[3,5];assert.equal(e.publicationDistributionIssues(d).length,3);assert.equal(e.isDeaComplete(d),false)});
test('incomplete drafts are not treated as incorrect full distributions',()=>{const d=empty();assert.deepEqual(e.publicationDistributionIssues(d),[]);assert.equal(e.isDeaComplete(d),false)});
test('distribution diagnostics are surfaced separately from draft errors',()=>{const ts=fs.readFileSync(path.join(dir,'dea-structure.component.ts'),'utf8');const html=fs.readFileSync(path.join(dir,'dea-structure.component.html'),'utf8');assert.match(ts,/publicationIssues = computed\(\(\) => publicationDistributionIssues\(this.displayed\(\)\)\)/);assert.match(html,/@for \(issue of publicationIssues\(\); track issue\)/);});
