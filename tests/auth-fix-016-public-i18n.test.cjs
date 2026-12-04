const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const base='src/app/features/auth/';
const pages=['auth','password-reset','accept-invitation','invitation-password','confirm-email','email-confirmation-pending'];
for(const lang of ['fr','en']){
 const dict=JSON.parse(read(`public/i18n/${lang}.json`));
 test(`${lang}: SSO label and public literal translation keys`,()=>{
  assert.equal(dict.auth.signInSso,lang==='fr'?'Connexion via SSO':'Sign in with SSO');
  for(const name of pages){
   const template=read(base+name+'.component.'+(name==='auth'?'html':'ts'));
   for(const [,key] of template.matchAll(/["']([\w.-]+)["']\s*\|\s*t\b/g)){
    assert.equal(typeof key.split('.').reduce((v,k)=>v?.[k],dict),'string',`${name}: ${key}`);
   }
  }
  assert.equal(typeof dict.common.language,'string');
 });
}
for(const name of pages){
 test(`${name}: shared selector is imported and rendered`,()=>{
  const source=read(base+name+'.component.ts');
  assert.match(source,/imports:\s*\[PublicLanguageSwitchComponent\b/);
  assert.match(name==='auth'?read(base+'auth.component.html'):source,/<app-public-language-switch\s*\/>/);
 });
}
test('selector uses existing locale service, accessible non-submit buttons',()=>{
 const source=read('src/app/shared/ui/public-language-switch.component.ts');
 for(const lang of ['fr','en']){
  assert.ok(source.includes(`translate.setLocale('${lang}')`));
  assert.ok(source.includes(`translate.locale() === '${lang}'`));
 }
 assert.equal((source.match(/<button type="button"/g)||[]).length,2);
 assert.equal((source.match(/\[attr.aria-pressed\]/g)||[]).length,2);
});
test('existing locale service persists selection and updates document language',()=>{
 const s=read('src/app/core/i18n/translate.service.ts');
 assert.match(s,/localStorage\.setItem\(STORAGE_KEY, locale\)/);
 assert.match(s,/document\.documentElement\.lang = locale/);
 assert.match(s,/saved === "fr" \|\| saved === "en"/);
});
