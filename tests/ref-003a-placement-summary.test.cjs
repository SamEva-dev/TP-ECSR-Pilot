const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const cp=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ref-stage-'));cp.execFileSync('tsc',['--strict','--target','ES2022','--module','commonjs','--outDir',dir,path.join(__dirname,'../src/app/core/models/placement-hours-summary.ts')]);const {placementHoursSummary:s}=require(path.join(dir,'placement-hours-summary.js'));process.on('exit',()=>fs.rmSync(dir,{recursive:true,force:true}));
const v=[{category:'internship',hours:280},{category:'classroom',hours:910}];const p=(hours,mandatory=true)=>({hours,mandatory});
test('280 mandatory hours covered',()=>assert.deepEqual(s(v,[p(140),p(140)]),{allocated:280,mandatory:280,optional:0,total:280,missing:0,complete:true}));
test('35 missing mandatory hours',()=>assert.equal(s(v,[p(175),p(140)]).missing,35));
test('optional stage does not block coverage',()=>{const r=s(v,[p(140),p(140),p(7,false)]);assert.equal(r.total,287);assert.equal(r.optional,7);assert.equal(r.missing,0)});
test('unknown requirement cannot be reported complete',()=>assert.equal(s(v,[p(null)]).complete,false));
test('other categories excluded',()=>assert.equal(s([{category:'classroom',hours:1190}],[p(280)]).missing,280));
