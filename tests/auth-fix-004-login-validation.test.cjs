const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('src/app/features/auth/auth.component.html');
const ts=read('src/app/features/auth/auth.component.ts');
const form=html.slice(html.indexOf('[formGroup]="loginForm"'),html.indexOf('</form>',html.indexOf('[formGroup]="loginForm"')));
const submit=ts.slice(ts.indexOf('async submitLogin()'),ts.indexOf('private async handleAuthenticatedLogin'));
test('email validation is visible after submit and distinguishes empty from invalid',()=>{
 assert.match(form,/submitted\(\) && loginForm\.controls\.email\.invalid/);
 assert.match(form,/hasError\('required'\) \? 'auth.errors.loginEmailRequired' : 'auth.errors.emailRequired'/);
 assert.match(form,/id="login-email-error"[^>]*role="alert"/);
});
test('password validation uses the correct prompt for each step',()=>{
 assert.match(form,/submitted\(\) && loginForm\.controls\.password\.invalid/);
 for(const k of ['invalidMfaCode','loginNewPasswordRequired','loginPasswordRequired']) assert.ok(form.includes('auth.errors.'+k));
 assert.match(form,/id="login-password-error"[^>]*role="alert"/);
});
test('validation prevents requests with invalid inputs',()=>{
 assert.match(submit,/if \(emailControl.invalid\) \{\s*emailControl.markAsTouched\(\);\s*return;/);
 assert.match(submit,/if \(passwordControl.invalid\) \{\s*passwordControl.markAsTouched\(\);\s*return;/);
 assert.ok(submit.indexOf('if (emailControl.invalid)')<submit.indexOf('this.authGate.prelogin'));
 assert.ok(submit.indexOf('if (step === "email")')<submit.indexOf('if (passwordControl.invalid)'));
});
test('changing email or choosing SSO clears previous validation state',()=>{
 assert.match(ts,/changeLoginEmail\(\): void \{\s*this.submitted.set\(false\)/);
 assert.match(ts,/async signInSso\(\): Promise<void> \{\s*if \(this.loading\(\) \|\| !this.ssoEnabled\) return;\s*this.submitted.set\(false\)/);
 assert.match(html,/<button type="button" \(click\)="signInSso\(\)"/);
});
for(const lang of ['fr','en']) test('translations '+lang,()=>{
 const errors=JSON.parse(read('public/i18n/'+lang+'.json')).auth.errors;
 for(const k of ['loginEmailRequired','emailRequired','loginPasswordRequired','loginNewPasswordRequired','invalidMfaCode','applicationAlreadyRegistered']) assert.ok(errors[k],k);
});
test('invalid fields expose accessible descriptions',()=>{
 for(const field of ['email','password']) assert.ok(form.includes("'login-"+field+"-error'"));
 assert.equal((form.match(/\[attr.aria-invalid\]/g)||[]).length,2);
});
