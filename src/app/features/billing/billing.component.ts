import { apiErrorCode } from '../../core/errors/api-error-code';
import { fitsRequest, resources } from "./quota-policy";
import { fitsPrograms } from "./upgrade-reason";
import { canAddSite } from './site-upgrade';
import { Component, OnInit, input, inject, signal, computed } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { TranslateService } from '../../core/i18n/translate.service';
import { SessionService } from '../../core/session/session.service';
import copy from './billing.json';

type Code = 'free'|'standard'|'business'|'enterprise';
type Cycle = 'month'|'year';
const metrics = ['learners','sites','cohorts','trainers','programs','storage'] as const;
type Metric = typeof metrics[number];
type Plan = {code:Code; monthly:number; annual:number} & Record<Metric, number|null>;
interface OpenInvoice {processing?:boolean;number:string|null;remaining:number;url:string|null}
interface Recovery {current:Current; invoices:OpenInvoice[]; more:boolean}
interface Current {
  contractPlan?:Exclude<Code,'free'>|null;
  organizationId:string; name:string; status:string; code:Code|'expired'; enterpriseLimit:number|null; trialEnd:string|null; phase:string|null;
  periodEnd:string|null; cancelAtEnd:boolean; cycle:Cycle|null; managed:boolean;
  accountVersion:string|null; revision:string; reservedLearners:number; hasCustomer:boolean; usage:Record<Metric,number>;
}
const api=environment.apiBaseUrl.replace(/\/$/,'')+'/api';

@Component({
 selector:'app-billing',host:{'(window:focus)':'returnFromInvoice()'},imports:[RouterLink],templateUrl:'./billing.component.html',styleUrl:'./billing.component.scss'
})
export class BillingComponent implements OnInit {
 private readonly route=inject(ActivatedRoute);
 private readonly http=inject(HttpClient);
 readonly session=inject(SessionService);
 readonly lang=inject(TranslateService);
 readonly t=computed(()=>copy[this.lang.locale()]);
 readonly embedded=input(false);
 readonly privatePage=this.route.snapshot.data['billing']===true;
 readonly cycle=signal<Cycle>(this.route.snapshot.queryParamMap.get('cycle')==='year'?'year':'month');
 readonly requested=this.route.snapshot.queryParamMap.get('plan');
 readonly available=signal(false);
 readonly plans=signal<Plan[]>([]);
 readonly current=signal<Current|null>(null);
 readonly sepa=signal(false);
 readonly processing=computed(()=>this.current()?.phase==='debit_pending');
 readonly recovery=signal<Recovery|null>(null);
 readonly recoveryNote=signal<'failed'|'restored'|'changed'|null>(null);
 private invoiceOpened=false;
 readonly needsPayment=computed(()=>{
   const c=this.current();
   return this.privatePage && !!c?.managed && (c.phase==='past_due'||c.phase==='unpaid'||c.phase==='debit_failed'||c.phase==='mandate_failed');
 });
 remaining(cents:number){
   return new Intl.NumberFormat(this.lang.locale()==='fr'?'fr-FR':'en-IE',{style:'currency',currency:'EUR'}).format(cents/100);
 }
 invoiceClick(event:MouseEvent){
   if(this.busy()||!this.needsPayment()){event.preventDefault();return;}
   this.invoiceOpened=true;
 }
 returnFromInvoice(){
   if(this.invoiceOpened&&!this.busy()&&this.needsPayment())void this.checkPayment();
 }
 async checkPayment(){
   const c=this.current();
   if(!c||!this.needsPayment()||!this.available()||this.busy())return;
   this.invoiceOpened=false;
   this.busy.set(true);this.recovery.set(null);this.message.set(null);this.recoveryNote.set(null);
   this.renewalNotice.set(null);this.lowerNotice.set(null);
   try{
     const r=await firstValueFrom(this.http.post<Recovery>(api+'/v1/billing/recovery',{organizationId:c.organizationId}));
     if(r.current.organizationId!==c.organizationId||this.current()!==c)throw Error();
     this.current.set(r.current);
     if(r.current.cycle)this.cycle.set(r.current.cycle);
     if(this.needsPayment()){
       for(const row of r.invoices){
         if(!Number.isSafeInteger(row.remaining)||row.remaining<=0)throw Error();
         if(row.processing)row.url=null;
         if(row.url){
           const u=new URL(row.url);
           if(u.origin!=='https://invoice.stripe.com'||u.username||u.password)row.url=null;
         }
       }
       this.recovery.set(r);
     }else this.recoveryNote.set(r.current.phase==='active'&&r.current.status==='Active'&&
        r.current.managed&&r.current.code!=='expired'?'restored':'changed');
   }catch{this.recoveryNote.set('failed');}
   finally{this.busy.set(false);}
 }
 readonly selected=computed(()=>{
    const c=this.current();
    const p=this.plans().find(item=>item.code===c?.code);
    return p?.code==='enterprise' && c?.enterpriseLimit ? {...p,learners:c.enterpriseLimit} : p;
 });
 readonly upgradeReason=computed(()=>{
   if(!this.privatePage) return null;
   const reason=this.route.snapshot.queryParamMap.get("quota");
   const c=this.current(), active=this.selected();
   if(!c || !active) return null;
   if(reason==="certification" && c.code==="free") return "certification";
   if(reason==="programs" && !fitsPrograms(active.programs,c.usage.programs)) return "programs";
   return null;
 });
 readonly resource=computed(()=>this.privatePage && this.current()
   ? resources.find(x=>x===this.route.snapshot.queryParamMap.get("quota")) : undefined);
 readonly requestedBytes=Math.max(1,Number(this.route.snapshot.queryParamMap.get("bytes"))||1);
 readonly extraFeature=this.privatePage && this.route.snapshot.queryParamMap.get("quota")==="feature";
 readonly preferred=computed<Code|undefined>(()=>{
   if(this.current()?.managed) return this.suggested()?.code;
   if(!this.resource()) return this.plans().find(p=>p.code===this.requested)?.code ?? "business";
   const options=this.plans().filter(p=>p.code!=="free" && p.code!==this.current()?.code && this.fitsUpgrade(p));
   return (options.find(p=>p.code==="business") ?? options[0])?.code;
 });
 readonly siteUpgrade=computed(()=>{
   const c=this.current(), active=this.selected();
   return this.privatePage && this.route.snapshot.queryParamMap.get('quota')==='sites' &&
     !!c && !!active && active.sites!==null && c.usage.sites>=active.sites;
 });
 fitsUpgrade(plan:Plan){
   const c=this.current();
   const resource=this.resource();
   if(resource && c){
     return plan.code!==c.code && !this.over(plan) && fitsRequest(resource,plan[resource],c.usage[resource],
       this.selected()?.[resource]??null,resource==="storage"?this.requestedBytes:1);
   }
   if(this.upgradeReason()==="programs" && c) return fitsPrograms(plan.programs,c.usage.programs) && !this.over(plan);
   return !this.siteUpgrade() || !c || canAddSite(plan,c.usage);
 }
 readonly bestSitePlan=computed(()=>this.siteUpgrade()
   ? this.plans().find(p=>p.code!=='free' && this.fitsUpgrade(p)) : undefined);
 canUpgrade(plan:Plan){
   const c=this.current();
   if(!c?.managed || !c.hasCustomer || c.phase!=='active' || c.cancelAtEnd) return false;
   const higher=(c.code==='standard' && (plan.code==='business'||plan.code==='enterprise')) ||
     (c.code==='business' && plan.code==='enterprise');
   return higher && !this.over(plan) && this.fitsUpgrade(plan);
 }
 readonly renewalSnapshot=signal<Current|null>(null);
 readonly renewalNotice=signal<'scheduled'|'resumed'|'uncertain'|null>(null);
 canChangeRenewal(c:Current){
   return this.privatePage && this.available() && c.managed && c.hasCustomer && !!c.accountVersion &&
     c.phase==='active' && c.status==='Active' && !!c.cycle && c.code!=='expired' && c.code!=='free' &&
     typeof c.cancelAtEnd==='boolean' && !!c.periodEnd && Date.parse(c.periodEnd)>Date.now();
 }
 deadline(c:Current){
   return c.periodEnd?new Intl.DateTimeFormat(this.lang.locale()==='fr'?'fr-FR':'en-GB',
     {dateStyle:'long',timeStyle:'long',timeZone:'Europe/Paris'}).format(new Date(c.periodEnd)):'—';
 }
 openRenewal(dialog:HTMLDialogElement){
   const c=this.current();
   if(!c||this.busy()||!this.canChangeRenewal(c)||dialog.open)return;
   this.renewalSnapshot.set(c);
   dialog.showModal();
 }
 async confirmRenewal(dialog:HTMLDialogElement){
   const c=this.renewalSnapshot();
   if(!c||!dialog.open||this.busy())return;
   this.message.set(null);this.lowerNotice.set(null);this.renewalNotice.set(null);
   this.busy.set(true);
   try{
     if(c!==this.current()||!this.canChangeRenewal(c))throw Error();
     const result=await firstValueFrom(this.http.post<Current>(api+'/v1/billing/renewal',{
       organizationId:c.organizationId,plan:c.code,cycle:c.cycle,periodEnd:c.periodEnd,
       accountVersion:c.accountVersion,cancelAtEnd:!c.cancelAtEnd,confirmed:true
     }));
     if(result.organizationId!==c.organizationId || result.code!==c.code || result.phase!=='active' ||
        result.cycle!==c.cycle || result.periodEnd!==c.periodEnd || result.cancelAtEnd !== (!c.cancelAtEnd))throw Error();
     this.current.set(result);
     this.renewalNotice.set(result.cancelAtEnd?'scheduled':'resumed');
   }catch{
     this.renewalNotice.set('uncertain');
     try{
       const fresh=await firstValueFrom(this.http.post<Current>(api+'/v1/billing/sync',{}));
       if(fresh.organizationId===c.organizationId)this.current.set(fresh);
     }catch{ /* No blind retry of a Stripe change. */ }
   }finally{
     dialog.close();this.renewalSnapshot.set(null);this.busy.set(false);
   }
 }
 readonly lowerSelection=signal<Code|null>(null);
 readonly lowerNotice=signal<'lowerDone'|'lowerLimit'|'lowerCheck'|null>(null);
 readonly lowerOptions=computed(()=>{
   const c=this.current(), active=this.selected();
   if(!this.privatePage || !this.available() || !c?.revision || !c.managed || !c.hasCustomer ||
      !active || !c.cycle || c.phase!=='active' || c.status!=='Active' || c.cancelAtEnd ||
      !Number.isSafeInteger(c.reservedLearners) || c.reservedLearners<0) return [];
   const annual=c.cycle==='year';
   const amount=(p:Plan)=>annual?p.annual:p.monthly;
   return this.plans().filter(p=> (c.code==='business' && p.code==='standard') ||
      (c.code==='enterprise' && (p.code==='business'||p.code==='standard')))
     .filter(p=>amount(p)>0 && amount(p)<amount(active))
     .map(plan=>{
       const checks=metrics.map(key=>{
          const used=c.usage[key]+(key==='learners'?c.reservedLearners:0);
          const cap=plan[key];
          return {key,used,cap,blocked:!Number.isSafeInteger(used)||used<0||(cap!==null&&used>cap)};
       });
       return {plan,amount:amount(plan),saved:amount(active)-amount(plan),checks,
         blockers:checks.filter(x=>x.blocked)};
     }).sort((a,b)=>a.amount-b.amount);
 });
 readonly cheapest=computed(()=>this.lowerOptions().find(x=>!x.blockers.length));
 readonly lowerTarget=computed(()=>this.lowerOptions().find(x=>x.plan.code===this.lowerSelection()));
 openLower(plan:Plan,dialog:HTMLDialogElement){
   if(this.busy()||!this.lowerOptions().some(x=>x.plan.code===plan.code&&!x.blockers.length))return;
   this.lowerNotice.set(null);
   this.renewalNotice.set(null);this.lowerSelection.set(plan.code);
   dialog.showModal();
 }
 async confirmLower(dialog:HTMLDialogElement){
   const target=this.lowerTarget(), c=this.current();
   if(this.busy()||!dialog.open||!target||target.blockers.length||!c)return;
   this.busy.set(true);this.message.set(null);this.lowerNotice.set(null);
   try{
     const updated=await firstValueFrom(this.http.post<Current>(api+'/v1/billing/downgrade',{
       organizationId:c.organizationId,from:c.code,plan:target.plan.code,cycle:c.cycle,
       amount:target.amount,revision:c.revision,confirmed:true
     }));
     if(updated.organizationId!==c.organizationId || updated.code!==target.plan.code ||
        updated.phase!=='active'||updated.cycle!==c.cycle)throw Error();
     this.current.set(updated);this.cycle.set(updated.cycle??'month');
     this.lowerNotice.set('lowerDone');
   }catch(error){
     this.lowerNotice.set(apiErrorCode(error)==='DOWNGRADE_QUOTA'?'lowerLimit':'lowerCheck');
     try{
       const fresh=await firstValueFrom(this.http.get<Current>(api+'/v1/billing/current'));
       if(fresh.organizationId===c.organizationId)this.current.set(fresh);
     }catch{ /* The owner can retry with Refresh. */ }
   }finally{
     this.busy.set(false);dialog.close();this.lowerSelection.set(null);
   }
 }
 readonly annualOffer=computed(()=>{
   const c=this.current(), p=this.selected();
   if(!this.privatePage || !this.available() || !c?.managed || !c.hasCustomer ||
      c.cycle!=='month' || c.phase!=='active' || c.status!=='Active' || c.cancelAtEnd ||
      !p || p.code==='free' || p.monthly<=0 || p.annual<=0) return null;
   return {plan:p,saved:Math.max(0,12*p.monthly-p.annual)};
 });
 money(amount:number){
   return new Intl.NumberFormat(this.lang.locale()==='fr'?'fr-FR':'en-IE',
     {style:'currency',currency:'EUR',maximumFractionDigits:0,minimumFractionDigits:0}).format(amount);
 }
 readonly suggested=computed(()=>{
   const eligible=this.plans().filter(p=>this.canUpgrade(p));
   return eligible.find(p=>p.code===this.requested) ?? eligible[0];
 });
 readonly loading=signal(true);
 readonly busy=signal(false);
 readonly message=signal<keyof typeof copy.fr.messages|null>(null);
 readonly metrics=metrics;
 readonly returned=this.route.snapshot.queryParamMap.get('stripe');
 async ngOnInit(){
   try{
     const result=await firstValueFrom(this.http.get<{enabled:boolean;sepa?:boolean;plans:Plan[]}>(api+'/public/billing/plans'));
     this.plans.set(result.plans);
     this.available.set(result.enabled);
     this.sepa.set(result.enabled&&result.sepa===true);
     if(this.privatePage){
       this.current.set(await firstValueFrom(this.http.get<Current>(api+'/v1/billing/current')));
       if(result.enabled && this.needsPayment())await this.checkPayment();
       else if(result.enabled && (this.processing()||this.returned==='success'||this.returned==='portal'||this.returned==='annual')) await this.run('sync');
       if(!this.route.snapshot.queryParamMap.has('cycle')) this.cycle.set(this.current()?.cycle??'month');
       if(this.returned==='cancel') this.message.set('cancel');
     }
   }catch(error){this.failure(error);}
   finally{this.loading.set(false);}
 }
 private failure(e:unknown){
   const err=e as {status?:number;code?:string};
   this.message.set(err.status===403?'owner':err.code==='USE_PORTAL'?'existing':
     err.code==='CHECKOUT_PENDING'?'pending':err.code==='MIGRATION_REQUIRED'?'migration':'error');
 }
 async run(action:'annual'|'upgrade'|'portal'|'checkout'|'sync',plan?:Plan){
   if(this.busy()||!this.privatePage||!this.current()||!this.available())return;
   if(action==='sync' && this.needsPayment())return this.checkPayment();
   this.recoveryNote.set(null);
   if(action==='checkout' && (this.current()?.managed || !plan || !this.fitsUpgrade(plan))) return;
   if(action==='annual' && (!plan || this.annualOffer()?.plan.code!==plan.code)) return;
   if(action==='upgrade' && (!plan || !this.canUpgrade(plan))) return;
   this.busy.set(true);this.message.set(null);
   try{
     this.renewalNotice.set(null);
     const url=api+'/v1/billing/'+action;
     if(action==='sync'){
       this.lowerNotice.set(null);
       const result=await firstValueFrom(this.http.post<Current>(url,{}));
       this.current.set(result);
       if(result.cycle) this.cycle.set(result.cycle);
       if(this.processing()||this.needsPayment())this.message.set(null);
       else if(this.returned==='annual'){
         this.message.set(result.managed && result.phase==='active' && result.cycle==='year'?'annualDone':'annualCheck');
       }else this.message.set(this.returned==='success'&&result.phase!=='active'?'pending':'updated');
     }else{
       const result=await firstValueFrom(this.http.post<{url:string}>(url,{organizationId:this.current()?.organizationId,plan:plan?.code,cycle:action==='annual'?'year':this.cycle()}));
       const target=new URL(result.url);
       if(target.origin!==(action==='checkout'?'https://checkout.stripe.com':'https://billing.stripe.com'))throw Error();
       window.location.assign(target.href);
     }
   }catch(error){
     if((action==='annual'||action==='upgrade') && (error as {status?:number})?.status!==403){
       this.message.set(apiErrorCode(error)==='BILLING_REFRESH_REQUIRED'?'review':action==='annual'?'annualFailed':'upgradeFailed');
     }else this.failure(error);
   }
   finally{this.busy.set(false);}
   if(action==='sync' && this.needsPayment())await this.checkPayment();
 }
 value(key:Metric,n:number|null){
   if(n===null)return this.t().unlimited;
   if(key!=='storage')return String(n);
   return new Intl.NumberFormat(this.lang.locale(),{maximumFractionDigits:2}).format(n/1e9)+' '+this.t().gb;
 }
 date(value:string|null){return value?new Date(value).toLocaleDateString(this.lang.locale()):'—';}
 exceeds(plan:Plan,key:Metric){return (this.current()?.usage[key]??0)>(plan[key]??Infinity);}
 over(plan:Plan){return metrics.some(k=>this.exceeds(plan,k));}
 status(c:Current){
   if(c.phase==='debit_pending')return this.t().debit.processing;
   const key=c.phase==='incomplete'?'incomplete':c.status;
   return this.t().statuses[key as keyof typeof copy.fr.statuses]??this.t().statuses.Suspended;
 }
}
