const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {stripTypeScriptTypes}=require('node:module');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const {openSheetNativeDialog}=require('../src/app/shared/ui/sheet-native-dialog.ts');

test('synchronous helper rejects missing, disconnected or refused native modal',()=>{
 assert.throws(()=>openSheetNativeDialog(undefined),/NOT_CONNECTED/);
 assert.throws(()=>openSheetNativeDialog({isConnected:false}),/NOT_CONNECTED/);
 assert.throws(()=>openSheetNativeDialog({isConnected:true,open:false,showModal(){}}),/NOT_OPEN/);
 let calls=0;
 const d={isConnected:true,open:false,showModal(){calls++;this.open=true}};
 openSheetNativeDialog(d);openSheetNativeDialog(d);
 assert.equal(calls,1);
});
test('single mounted shell with explicit context and denied-access status',()=>{
 const html=read('src/app/features/sheets/sheets.component.html');
 assert.equal((html.match(/<dialog\b/g)||[]).length,1);
 assert.ok(html.indexOf('<dialog #sheetDrawer')<html.indexOf('@if (drawerVisible())'));
 assert.match(html,/drawerMessage\(\) \|\| !drawerInScope\(\)/);
 assert.match(html,/app-evaluate-sheet-drawer/);
 const c=read('src/app/features/sheets/sheets.component.ts');
 assert.match(c,/@ViewChild\("sheetDrawer", \{ static: true \}\)/);
 assert.match(c,/this.drawerMessage.set\("sheets.drawer.contextChanged"\)/);
 assert.match(c,/this.drawerMessage.set\("sheets.drawer.evaluationDenied"\)/);
 assert.match(c,/SHEETS_DRAWER_OPEN_FAILED/);
 assert.match(c,/this.openDrawer\("preparation"\)/);
 assert.match(c,/this.openDrawer\("evaluation"\)/);
});
test('new diagnostic text in both languages',()=>{
 for (const lang of ['fr','en']) {
  const d=JSON.parse(read('public/i18n/'+lang+'.json')).sheets.drawer;
  for(const key of ['contextChanged','evaluationDenied','openFailed']) assert.ok(d[key]);
 }
});
test('native Chromium smoke: mounted right-side modal opens, switches and closes for all profiles', t=>{
 const browser=process.env.QA_CHROMIUM || '/usr/bin/chromium';
 if(!fs.existsSync(browser)) return t.skip('Chromium unavailable');
 const version=spawnSync(browser,['--version'],{encoding:'utf8',timeout:5000});
 if(version.status!==0) return t.skip('Chromium launcher is installed but runtime unavailable');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sheet-dialog-'));
 try {
  const helper=stripTypeScriptTypes(read('src/app/shared/ui/sheet-native-dialog.ts')).replace('export function','function');
  const html=`<!doctype html><meta charset="utf-8"><style>dialog{position:fixed;inset:0 0 0 auto;margin:0;height:100vh;width:300px;max-height:none}</style><button id="open">Open</button><dialog id="drawer"><div id="body"></div></dialog><pre id="result">pending</pre><script>
  ${helper}
  const d=document.getElementById('drawer'), b=document.getElementById('body');
  const results=[];
  for(const profile of ['stagiaire','formateur','direction']){
   openSheetNativeDialog(d); b.textContent=profile+' preparation';
   if(!d.open||!d.matches(':modal')||d.getBoundingClientRect().width<=0)throw Error('not visible '+profile);
   openSheetNativeDialog(d);b.textContent=profile+' evaluation';
   if(!d.open||!d.matches(':modal'))throw Error('switch '+profile);
   d.close(); if(d.open) throw Error('not closed '+profile);
   results.push(profile);
  }
  document.getElementById('result').textContent='PASS '+results.join(',');
  </script>`;
  const file=path.join(temp,'drawer.html');fs.writeFileSync(file,html);
  const run=spawnSync(browser,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--user-data-dir='+path.join(temp,'profile'),'--dump-dom','file://'+file],{encoding:'utf8',timeout:20000});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/<pre id="result">PASS stagiaire,formateur,direction<\/pre>/);
 } finally {fs.rmSync(temp,{recursive:true,force:true});}
});
