const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const base=path.join(root,'src/app/features/referentials/referential-detail/referential-detail.component');
const source=fs.readFileSync(base+'.ts','utf8');
const html=fs.readFileSync(base+'.html','utf8');
const certHtml=html.slice(html.indexOf('@if (activeTab() === "certification")'),html.indexOf('<app-referential-compare-drawer'));
// Compile the actual validation methods, independent of Angular/runtime dependencies.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cert002f-'));
const methods=source.slice(source.indexOf('  certFieldError('),source.indexOf('  selectCertification('));
const duration=source.match(/  schemeDuration\(scheme: CertificationScheme \| null\): number \{[^\n]+\}/)[0];
const models=fs.readFileSync(path.join(root,'src/app/core/certification/certification.models.ts'),'utf8');
fs.writeFileSync(path.join(dir,'validation.ts'),models+`\nexport class Editor {
  newSchemeCode=''; newSchemeName=''; schemeEditorMode='create'; editingSchemeId=''; newUnitCode=''; newUnitTitle=''; newStepCode=''; newStepTitle=''; newStepDuration=60; newStepKind='Practical'; newStepUnitId=''; effectiveFrom=''; effectiveTo=''; editingUnitId=''; editingStepId=''; submitted=false; publishSubmitted=false;
  certKinds=['Practical','TechnicalInterview','ProfessionalQuestionnaire','Presentation','ProductionQuestioning','FinalInterview','Other'];
  schemes: CertificationScheme[]=[]; selected: CertificationScheme|null=null;
  certificationSchemes(){return this.schemes;} selectedCertificationScheme(){return this.selected;} certSubmitted(){return this.submitted;} certPublishSubmitted(){return this.publishSubmitted;}
${methods}\n${duration}\n}`);
cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',dir,path.join(dir,'validation.ts')]);
const {Editor}=require(path.join(dir,'validation.js')); process.on('exit',()=>fs.rmSync(dir,{recursive:true,force:true}));
function fixture(){const e=new Editor();e.selected={id:'a',referentialVersionId:'v',code:'ECSR',name:'Test',status:'Draft',units:[{id:'u',code:'U1',title:'Unit',sortOrder:1}],steps:[{id:'s',unitId:'u',code:'EP1',title:'Step',kind:'Practical',durationMinutes:60,sortOrder:1}]};e.schemes=[e.selected];return e;}
test('all required fields reject blank or whitespace',()=>{const e=fixture(); for(const [f,p] of [['schemeCode','newSchemeCode'],['schemeName','newSchemeName'],['unitCode','newUnitCode'],['unitTitle','newUnitTitle'],['stepCode','newStepCode'],['stepTitle','newStepTitle']]){e[p]='   ';assert.equal(e.certFieldError(f),'required');}});
test('scheme duplicate ignores case and surrounding spaces',()=>{const e=fixture();e.newSchemeCode=' eCsR ';assert.equal(e.certFieldError('schemeCode'),'duplicate');e.newSchemeCode='ECSR-TEST';assert.equal(e.certFieldError('schemeCode'),'');});
test('unit duplicate rejects another unit but accepts own code',()=>{const e=fixture();e.newUnitCode=' u1 ';assert.equal(e.certFieldError('unitCode'),'duplicate');e.editingUnitId='u';assert.equal(e.certFieldError('unitCode'),'');});
test('step duplicate rejects another step but accepts own code',()=>{const e=fixture();e.newStepCode=' ep1 ';assert.equal(e.certFieldError('stepCode'),'duplicate');e.editingStepId='s';assert.equal(e.certFieldError('stepCode'),'');});
test('length limits match domain',()=>{const e=fixture();e.newSchemeCode='x'.repeat(81);assert.equal(e.certFieldError('schemeCode'),'length');e.newStepTitle='x'.repeat(301);assert.equal(e.certFieldError('stepTitle'),'length');});
test('duration accepts only integers in allowed range',()=>{const e=fixture();for(const n of [null,NaN,0,-1,1.5,10081]){e.newStepDuration=n;assert.equal(e.certFieldError('stepDuration'),'durationInvalid');}for(const n of [1,60,10080]){e.newStepDuration=n;assert.equal(e.certFieldError('stepDuration'),'');}});
test('optional association remains permitted; unknown unit rejected',()=>{const e=fixture();for(const id of ['','u']){e.newStepUnitId=id;assert.equal(e.certFieldError('stepUnit'),'');}e.newStepUnitId='other';assert.equal(e.certFieldError('stepUnit'),'invalid');});
test('unknown assessment type rejected',()=>{const e=fixture();e.newStepKind='bad';assert.equal(e.certFieldError('stepKind'),'invalid');});
test('publication date range validates and allows open end',()=>{const e=fixture();assert.equal(e.certFieldError('effectiveFrom'),'required');e.effectiveFrom='2027-01-01';assert.equal(e.certFieldError('effectiveTo'),'');e.effectiveTo='2026-12-31';assert.equal(e.certFieldError('effectiveTo'),'dateRange');e.effectiveTo='2027-01-01';assert.equal(e.certFieldError('effectiveTo'),'');});
test('validation displayed after submit and clears when corrected',()=>{const e=fixture();assert.equal(e.certVisibleError('schemeCode'),'');e.submitted=true;assert.equal(e.certVisibleError('schemeCode'),'required');e.newSchemeCode='NEW';assert.equal(e.certVisibleError('schemeCode'),'');assert.equal(e.certVisibleError('effectiveFrom'),'');e.publishSubmitted=true;assert.equal(e.certVisibleError('effectiveFrom'),'required');});
test('duration follows selected scheme and updates after change',()=>{const e=fixture();assert.equal(e.schemeDuration(e.selected),60);e.selected.steps[0].durationMinutes=75;assert.equal(e.schemeDuration(e.selected),75);assert.equal(e.schemeDuration(null),0);});
test('certification tab has no legacy summary source',()=>{assert.doesNotMatch(certHtml,/current\.certification(SchemeName|Steps)/);assert.match(certHtml,/selectedCertificationScheme\(\)/);assert.match(certHtml,/schemeDuration\(scheme\)/);});
test('linked units protected before global confirmation and API removal',()=>{assert.match(source,/kind === "unit" && scheme\.steps\.some\(x => x\.unitId === id\)/);assert.match(source,/this\.confirmation\.ask\(\{ message: this\.translate\.instant\("certification\.schemeSetup\.confirmRemove"\)/);});
test('modal and publication use explicit submit handlers',()=>{assert.match(certHtml,/<dialog #certDialog/);for(const method of ['createCertificationScheme','addCertificationUnit','addCertificationStep','publishCertificationScheme'])assert.match(certHtml,new RegExp('ngSubmit\\)="'+method+'\\(\\)"'));assert.match(source,/dialog\.showModal\(\)/);});
test('all new translation keys are present in both languages',()=>{for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8')).certification.schemeSetup;for(const k of ['newScheme','editUnit','editStep','unitsTitle','stepsTitle','period','kind','unitLabel','requiredHint','confirmPublish'])assert.ok(d[k]);for(const k of ['required','length','duplicate','durationInvalid','invalid','dateRange'])assert.ok(d.validation[k]);for(const k of ['draft','published','archived'])assert.ok(d.status[k]);}});

test('editing scheme preserves own normalized code, duplication must use new code',()=>{const e=fixture();e.newSchemeCode=' eCsR ';e.schemeEditorMode='edit';e.editingSchemeId='a';assert.equal(e.certFieldError('schemeCode'),'');e.schemeEditorMode='duplicate';assert.equal(e.certFieldError('schemeCode'),'duplicate');});
