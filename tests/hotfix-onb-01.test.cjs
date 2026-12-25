const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('global feedback preserves API rejection and checks captured tenant scope',()=>{
 const i=read('src/app/core/http/api-error.interceptor.ts');
 const s=read('src/app/core/administration/onboarding-feedback.service.ts');
 assert.match(i,/feedback\.reject\(scope\)/); assert.match(i,/throwError\(\(\) => normalized\)/);
 assert.match(s,/scope !== this\.scope\(\)/); assert.match(s,/sub\.unsubscribe\(\)/);
});
test('document import guarded in template and handler; administration remains accessible',()=>{
 assert.match(read('src/app/features/documents/documents.component.html'),/\[disabled\]="onboardingFeedback.blocked\(\)"/);
 assert.match(read('src/app/features/documents/documents.component.ts'),/this.canImport\(\) && !this.onboardingFeedback.blocked\(\)/);
 assert.match(read('src/app/layout/app-shell/app-shell.component.html'),/routerLink="\/administration"/);
});
test('new feedback translations available in both languages',()=>{
 for(const lang of ['fr','en']) { const d=JSON.parse(read(`public/i18n/${lang}.json`)); for(const k of ['globalBlocked','resolve','contactAdmin','refreshStatus','lastChecked','ndaNotFound']) assert.ok(d.organizationSetup[k]); }
});
