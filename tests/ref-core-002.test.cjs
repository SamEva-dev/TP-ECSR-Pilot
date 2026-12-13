const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ref-core-002-'));
cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',temp,path.join(root,'src/app/core/models/program-templates.ts')]);
const {PROGRAM_TEMPLATES,templateDefaults}=require(path.join(temp,'program-templates.js'));
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
test('five distinct presets',()=>assert.equal(new Set(PROGRAM_TEMPLATES.map(x=>x.id)).size,5));
test('road presets use exact existing backend family and certification pairs',()=>{
 for(const [id,category,ref] of [['ecsr','teacher','RNCP41862'],['moto','motorcycle','RNCP41862BC03'],['heavy','heavy-vehicle','RNCP41862BC04']]) {const d=templateDefaults(id);assert.equal(d.category,category);assert.equal(d.referenceVersion,ref+' – V1');}
});
test('modules differ according to family',()=>{assert.equal(templateDefaults('ecsr').enabledModules.length,12);assert.ok(!templateDefaults('ecsr').enabledModules.includes('plateau'));for(const id of ['moto','heavy'])assert.ok(templateDefaults(id).enabledModules.includes('plateau'));for(const m of ['driving','plateau','sheets'])assert.ok(!templateDefaults('dea').enabledModules.includes(m));});
test('custom selects a dedicated family with no seeded certification',()=>{const d=templateDefaults('custom');assert.equal(d.category,'custom');assert.equal(d.referenceVersion,'V1');assert.ok(!d.enabledModules.includes('certification'));assert.ok(!d.enabledModules.includes('sheets'));assert.equal(templateDefaults('unknown'),null);});
test('defaults are independent copies and contain no imposed hours',()=>{const d=templateDefaults('ecsr');d.enabledModules.length=0;assert.equal(templateDefaults('ecsr').enabledModules.length,12);assert.ok(!('durationHours' in d));});
test('templates only apply on creation, explicit choice and preserve other fields',()=>{const s=fs.readFileSync(path.join(root,'src/app/features/programs/program-drawer/program-drawer.component.ts'),'utf8');const fn=s.slice(s.indexOf('  applyTemplate('),s.indexOf('  hasModule('));assert.match(fn,/if \(!this.open\(\) \|\| this.program\(\)\) return/);assert.doesNotMatch(fn,/form.reset|durationHours|responsibleTrainer|description|\.saved/);});
test('all visible keys translated',()=>{for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8')).programs.templates;for(const k of ['title','help','customHint',...PROGRAM_TEMPLATES.map(x=>x.id)])assert.ok(d[k]);}});
