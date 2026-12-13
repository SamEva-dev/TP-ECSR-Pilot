const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ref-core-001-'));
cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',temp,path.join(root,'src/app/core/models/referential-presentation.ts')]);
const {usesRoadBlocks,knownPlacementHours,draftModuleDifference}=require(path.join(temp,'referential-presentation.js'));
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true}));
test('recognized road references use their own terminology',()=>{
 for(const [family,code] of [['ROAD_EDUCATION','RNCP41862'],['MOTORCYCLE','RNCP41862BC03'],['HEAVY_VEHICLE','RNCP41862BC04'],['motorcycle',' rncp41862 ']]) assert.equal(usesRoadBlocks(family,code),true);
});
test('DEA, unknown certification and mismatched CCS do not receive road terminology',()=>{
 for(const [family,code] of [['EMERGENCY_MEDICAL','RNCP41862'],['OTHER','RNCP41862'],['ROAD_EDUCATION','RNCP35329'],['MOTORCYCLE','RNCP41862BC04'],['HEAVY_VEHICLE',null]]) assert.equal(usesRoadBlocks(family,code),false);
});
test('unknown and partially configured placement hours are not presented as zero',()=>{
 assert.equal(knownPlacementHours([]),null);assert.equal(knownPlacementHours([{hours:null}]),null);assert.equal(knownPlacementHours([{hours:70},{hours:null}]),null);assert.equal(knownPlacementHours([{hours:-1}]),null);
 assert.equal(knownPlacementHours([{hours:70},{hours:105}]),175);assert.equal(knownPlacementHours([{hours:0}]),0);
});
const version={status:'draft',programApiId:'p1',enabledModules:['planning','documents']};
const program={apiId:'p1',enabledModules:['planning','skills']};
test('module comparison lists actual differences without mutating either snapshot',()=>{
 const before=structuredClone([version,program]);assert.deepEqual(draftModuleDifference(version,program),{programOnly:['skills'],versionOnly:['documents']});assert.deepEqual([version,program],before);
});
test('historical versions and different program UUIDs are never compared',()=>{
 for(const status of ['active','archived']) assert.equal(draftModuleDifference({...version,status},program),null);
 assert.equal(draftModuleDifference(version,{...program,apiId:'p2'}),null);assert.equal(draftModuleDifference(version,null),null);
});
test('equal module sets ignore order and casing',()=>assert.equal(draftModuleDifference(version,{...program,enabledModules:['DOCUMENTS','planning']}),null));
test('new presentation keys are translated in both dictionaries',()=>{
 const keys=['card.roadBlocks','detail.kpis.professionalCompetencies','detail.identity.certificationCode','detail.identity.notConfigured','detail.modules.differenceTitle','detail.modules.differenceHelp','detail.modules.programOnly','detail.modules.versionOnly','detail.hours.empty','detail.stages.obligationUnknown'];
 for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(root,'public/i18n',lang+'.json'),'utf8')).referentials;for(const key of keys)assert.equal(typeof key.split('.').reduce((x,k)=>x?.[k],d),'string',lang+': '+key);}
});
