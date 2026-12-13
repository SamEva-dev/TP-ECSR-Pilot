const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const dir=path.join(root,'src/app/features/referentials/referential-detail');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ref11-'));
cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',temp,path.join(dir,'referential-detail-navigation.ts')]);
const {detailTabsFor,publicationBlockerTab}=require(path.join(temp,'referential-detail-navigation.js'));
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
const html=fs.readFileSync(path.join(dir,'referential-detail.component.html'),'utf8');
const ts=fs.readFileSync(path.join(dir,'referential-detail.component.ts'),'utf8');
test('generic tabs are ordered and unique',()=>assert.deepEqual(detailTabsFor(false),['overview','identity','modules','skills','hours','stages','library','certification']));
test('DEA uses its own structure instead of generic curriculum editors',()=>assert.deepEqual(detailTabsFor(true),['overview','identity','modules','dea','certification']));
test('all generic backend blockers route to relevant editors',()=>{
 const expected={MODULES_REQUIRED:'modules',BLOCKS_INCOMPLETE:'skills',IDENTITY_REQUIRED:'identity',HOURS_INCOMPLETE:'hours',STAGES_REQUIRED:'stages',STAGE_HOURS_INCOMPLETE:'stages',RESOURCES_REQUIRED:'library',SCHEME_REQUIRED:'certification'};
 for(const [code,tab] of Object.entries(expected))assert.equal(publicationBlockerTab('REFERENTIAL_PUBLICATION_'+code,false),tab);
});
test('DEA and unknown blocker codes never open unsupported tabs',()=>{
 assert.equal(publicationBlockerTab('DEA_REFERENTIAL_STRUCTURE_INCOMPLETE',true),'dea');assert.equal(publicationBlockerTab('DEA_REFERENTIAL_STRUCTURE_INCOMPLETE',false),null);assert.equal(publicationBlockerTab('REFERENTIAL_PUBLICATION_HOURS_INCOMPLETE',true),null);for(const code of ['unknown','constructor','__proto__'])assert.equal(publicationBlockerTab(code,false),null);
});
test('every tab and readiness label translated',()=>{
 for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8'));for(const tab of [...new Set([...detailTabsFor(false),...detailTabsFor(true),'roadSkills'])])assert.ok(d.referentials.tabs[tab]);for(const key of ['loading','blockers','responsible'])assert.ok(d.referentialReadiness[key]);}
});
test('DEA editor remains mounted on tab switch and identity save triggers readiness refresh',()=>{assert.match(html,/\[hidden\]="activeTab\(\) !== 'dea'"/);assert.match(html,/<app-regulatory-identity[^>]*\(changed\)="store.reload\(\)"/);});
test('publication fails closed during stale or pending load, certification mutation requires draft',()=>{assert.match(html,/publishing\(\) \|\| store.loading\(\) \|\| store.loadError\(\)/);assert.match(ts,/this.store.loading\(\) \|\| this.store.loadError\(\)/);assert.match(ts,/this.referential\(\)\?\.status !== "draft" \|\| !this.canManageCertification\(\)/);});
