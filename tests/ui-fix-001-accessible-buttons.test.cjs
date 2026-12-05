const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const files=["src/app/shared/workspace/context-switcher.component.html", "src/app/core/administration/competencies-configuration/competencies-configuration.component.html", "src/app/features/access/access.component.html", "src/app/features/auth/auth.component.html", "src/app/features/distance-learning/distance-learning.component.html", "src/app/features/remote-work/remote-work.component.html", "src/app/features/signatures/signature-center.component.html", "src/app/features/sites/site-drawer/site-drawer.component.html", "src/app/features/administration/branding/branding-studio.component.html", "src/app/features/administration/competencies-configuration/competencies-configuration.component.html", "src/app/features/administration/sheets-configuration/sheets-configuration.component.html", "src/app/features/referentials/referential-version-drawer/referential-version-drawer.component.html", "src/app/features/referentials/referential-compare-drawer/referential-compare-drawer.component.html", "src/app/features/programs/program-drawer/program-drawer.component.html"];
const dicts=['fr','en'].map(l=>JSON.parse(fs.readFileSync(path.join(root,'public/i18n',l+'.json'),'utf8')));
for(const file of files) test(file,()=>{
 const s=fs.readFileSync(path.join(root,file),'utf8');
 const buttons=s.match(/<button\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/button>/g)||[];
 for(const b of buttons){
  const h=b.match(/^<button\b(?:[^>"']|"[^"]*"|'[^']*')*>/)[0];
  const body=b.slice(h.length,-9).replace(/<[^>]+>/g,'').trim();
  if(!body || /^[\s×✕+−…⋮‹›←→↑↓↔↕]+$/.test(body)) assert.match(h,/aria-label|aria-labelledby/,b);
  const attr=h.match(/\[attr\.aria-label\]="([^"]+)"/);
  if(attr) for(const [,key] of attr[1].matchAll(/'([\w.]+)'/g)) for(const d of dicts) assert.equal(typeof key.split('.').reduce((v,k)=>v?.[k],d),'string',key);
 }
 assert.match(fs.readFileSync(path.join(root,file.replace(/\.html$/,'.ts')),'utf8'),/imports\s*:\s*\[[^\]]*TranslatePipe/);
});
