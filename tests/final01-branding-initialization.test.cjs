const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {resolveBrandingConfiguration:resolve}=require('../src/app/core/branding/branding-initialization.ts');
const front=p=>fs.readFileSync(path.join(__dirname,'../src/app',p),'utf8');
const back=p=>fs.readFileSync(path.join(__dirname,'../../PedagoraPilotAPI/src',p),'utf8');
const empty=(extra={})=>({organizationId:'org-a',hasStoredState:false,draftRevisionId:null,publishedRevisionId:null,draft:null,published:null,...extra});
const admin={organizationId:'org-a',logoLabel:'Ecole A',loginTagline:'Bienvenue',primaryColor:'#123456',secondaryColor:'#abcdef'};
const nobody=async()=>{throw new Error('Administration must not be called');};
const revision=(name,organizationId='org-a')=>({id:name,organizationId,configuration:{name}});

test('first opening inherits exact administration branding once per uninitialized read',async()=>{
 let calls=0;
 const result=await resolve('org-a',empty(),async()=>{calls++;return admin});
 assert.equal(calls,1);
 assert.deepEqual(result,{name:'Ecole A',tagline:'Bienvenue',primaryColor:'#123456',secondaryColor:'#abcdef'});
});
test('draft takes priority over published revision',async()=>{
 assert.deepEqual(await resolve('org-a',empty({hasStoredState:true,draft:revision('D'),published:revision('P')}),nobody),{name:'D'});
});
test('published revision takes priority over administration',async()=>{
 assert.deepEqual(await resolve('org-a',empty({hasStoredState:true,published:revision('P')}),nobody),{name:'P'});
});
test('explicit reset is native even when administration contains custom branding',async()=>{
 assert.deepEqual(await resolve('org-a',empty({hasStoredState:true}),nobody),{});
});
test('older API with no explicit state marker cannot silently reseed reset',async()=>{
 assert.deepEqual(await resolve('org-a',empty({hasStoredState:undefined}),nobody),{});
});
test('dangling revision pointer cannot result in initial seed',async()=>{
 assert.deepEqual(await resolve('org-a',empty({draftRevisionId:'missing'}),nobody),{});
});
test('cross-tenant state and revisions are rejected before administration reads',async()=>{
 await assert.rejects(resolve('org-a',empty({organizationId:'org-b'}),nobody),/organization mismatch/);
 await assert.rejects(resolve('org-a',empty({draft:revision('D','org-b')}),nobody),/organization mismatch/);
 await assert.rejects(resolve('org-a',empty({published:revision('P','org-b')}),nobody),/organization mismatch/);
});
test('cross-tenant administration and fetch errors are rejected',async()=>{
 await assert.rejects(resolve('org-a',empty(),async()=>({...admin,organizationId:'org-b'})),/organization mismatch/);
 await assert.rejects(resolve('org-a',empty(),async()=>{throw Error('offline')}),/offline/);
});
test('component checks request generation and organization before applying initialization',()=>{
 const s=front('features/administration/branding/branding-studio.component.ts');
 assert.match(s,/const current=\(\)=>seq===this.request && id===this.organizationId\(\)/);
 assert.match(s,/const state=await firstValueFrom\(this.api.get\(id\)\);\s*if\(!current\(\)\)return;\s*const saved=await resolveBrandingConfiguration\(id,state,\(\)=>firstValueFrom\(this.administration.get\(id\)\)\);\s*if\(!current\(\)\)return;\s*this.state.set\(state\);\s*this.config.set\(withValidColors\(saved\)\)/);
});
test('backend returns explicit persisted marker and persists native reset without deleting history',()=>{
 const c=back('PedagoraPilot.Contracts/Branding/BrandingContracts.cs');
 const s=back('PedagoraPilot.Application/Branding/BrandingService.cs');
 assert.match(c,/bool HasStoredState/);
 assert.match(s,/new BrandingStateDto\([^;]+state is not null\)/);
 const reset=s.slice(s.indexOf('public async Task<BrandingStateDto> ResetToNativeThemeAsync'),s.indexOf('private async Task ValidateConfigurationAsync'));
 assert.match(reset,/RequireAccess\(id\)/);
 assert.match(reset,/GetStateAsync\(id, true, ct\)[\s\S]+if \(state is null\)[\s\S]+OrganizationExistsAsync\(id, ct\)[\s\S]+OrganizationBranding.Create\(id\)[\s\S]+repository.Add\(state\)[\s\S]+state.ResetToNativeTheme\(\)[\s\S]+uow.SaveChangesAsync\(ct\)/);
 assert.doesNotMatch(reset,/Remove|Delete/);
});
test('reset confirms persistence and cannot overwrite a newer tenant load',()=>{
 const s=front('features/administration/branding/branding-studio.component.ts');
 const r=s.slice(s.indexOf('async resetToDefault(){'),s.indexOf('async imageSelected'));
 assert.match(r,/const id=this.organizationId\(\),seq=this.request/);
 assert.match(r,/const current=\(\)=>seq===this.request && id===this.organizationId\(\)/);
 assert.match(r,/if\(!current\(\)\|\|this.busy\(\)\)return/);
 assert.match(r,/await firstValueFrom\(this.api.resetToDefault\(id\)\);\s*if\(!current\(\)\)return;\s*if\(state.organizationId!==id \|\| state.hasStoredState!==true/);
 assert.match(r,/await this.publishedBranding.load\(id\);\s*if\(current\(\)\)this.info.set/);
 assert.match(r,/finally\{if\(current\(\)\)this.busy.set\(false\);\}/);
});
