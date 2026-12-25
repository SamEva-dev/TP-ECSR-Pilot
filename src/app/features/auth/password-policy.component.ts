import { Component, ChangeDetectionStrategy, inject, input, effect, signal, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { merge, Subject, map, startWith, tap, switchMap, timer, timeout, catchError, of } from 'rxjs';
import { AuthGateService } from '../../core/session/auth-gate.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { AuthGatePasswordEvaluation, readPasswordEvaluation, passwordCriterionTranslation } from './server-password-evaluation';
@Component({selector:'app-password-policy', standalone:true, imports:[TranslatePipe], changeDetection:ChangeDetectionStrategy.OnPush, template:`<section class="rounded-xl border border-slate-200 bg-white/80 p-4" aria-live="polite" [attr.aria-busy]="passwordCheckState() === 'pending'">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="flex items-center gap-2 text-sm font-semibold text-[#102847]"><i class="ph ph-shield-check text-lg" aria-hidden="true"></i>{{ 'auth.passwordValidation.title' | t }}</h2>
                @if (passwordEvaluation(); as evaluation) {
                  <span class="text-xs font-semibold" [class.text-emerald-700]="evaluation.isValid" [class.text-slate-600]="!evaluation.isValid">{{ (evaluation.isValid ? 'auth.passwordValidation.accepted' : 'auth.passwordValidation.incomplete') | t }}</span>
                }
              </div>
              @if (passwordCheckState() === 'pending') {
                <p class="mt-3 flex items-center gap-2 text-sm text-slate-600"><i class="ph ph-circle-notch animate-spin" aria-hidden="true"></i>{{ 'auth.passwordValidation.checking' | t }}</p>
              } @else if (passwordEvaluation(); as evaluation) {
                <p class="mt-2 text-xs text-slate-600">{{ 'auth.passwordValidation.length' | t : { length: evaluation.length, min: evaluation.minLength, max: evaluation.maxLength } }}</p>
                <div class="mt-3 flex items-center justify-between text-xs text-slate-600"><span>{{ 'auth.passwordValidation.compliance' | t }}</span><span>{{ evaluation.criteriaMetPercentage }}%</span></div>
                <div class="mt-1 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" [attr.aria-label]="'auth.passwordValidation.compliance' | t" [attr.aria-valuenow]="evaluation.criteriaMetPercentage" aria-valuemin="0" aria-valuemax="100">
                  <div class="h-full rounded-full transition-[width] duration-200" [class.bg-emerald-600]="evaluation.isValid" [class.bg-amber-500]="!evaluation.isValid" [style.width.%]="evaluation.criteriaMetPercentage"></div>
                </div>
                <ul class="mt-3 grid gap-2 sm:grid-cols-2">
                  @for (criterion of evaluation.criteria; track $index) {
                    @if (criterion.required) {
                      <li class="flex items-start gap-2 text-xs" [class.text-emerald-700]="criterion.isValid" [class.text-slate-700]="!criterion.isValid">
                        <i class="ph mt-0.5" [class.ph-check-circle]="criterion.isValid" [class.ph-circle]="!criterion.isValid" aria-hidden="true"></i>
                        <span><span class="sr-only">{{ (criterion.isValid ? 'auth.passwordValidation.met' : 'auth.passwordValidation.notMet') | t }} </span>{{ passwordCriterionTranslation(criterion.code) | t : { min: evaluation.minLength, max: evaluation.maxLength } }}</span>
                      </li>
                    }
                  }
                </ul>
              } @else {
                <p class="mt-3 text-sm text-red-700" role="alert">{{ (passwordCheckState() === 'limited' ? 'auth.passwordValidation.limited' : 'auth.passwordValidation.unavailable') | t }}</p>
                <button type="button" (click)="retryPasswordValidation()" class="mt-2 rounded text-sm font-semibold text-[#245d9b] underline focus-visible:outline-2 focus-visible:outline-blue-600">{{ 'auth.passwordValidation.retry' | t }}</button>
              }
              <p class="mt-3 text-xs text-slate-500">{{ 'auth.passwordValidation.serverNote' | t }}</p>
            </section>`})
export class PasswordPolicyComponent {
  readonly control = input.required<FormControl<string>>();
  readonly purpose = input.required<'registration'|'reset'|'change'>();
  readonly accepted = output<boolean>();
  readonly passwordEvaluation = signal<AuthGatePasswordEvaluation|null>(null);
  readonly passwordCheckState = signal<'pending'|'ready'|'limited'|'unavailable'>('pending');
  readonly passwordCriterionTranslation = passwordCriterionTranslation;
  private readonly auth = inject(AuthGateService);
  private readonly retry = new Subject<void>();
  retryPasswordValidation(): void { this.retry.next(); }
  constructor() {
    effect(onCleanup => {
      const control = this.control(); const purpose = this.purpose();
      const subscription = merge(control.valueChanges, this.retry.pipe(map(() => control.value))).pipe(
        startWith(control.value),
        tap(() => { this.accepted.emit(false); this.passwordEvaluation.set(null); this.passwordCheckState.set('pending'); }),
        switchMap(password => timer(password ? 500 : 0).pipe(
          switchMap(() => this.auth.validatePassword(password, purpose).pipe(timeout(10000))),
          map(readPasswordEvaluation), map(result => ({result, state:'ready' as const})),
          catchError((error: {status?:number}) => of({result:null, state:error?.status === 429 ? 'limited' as const : 'unavailable' as const}))
        ))
      ).subscribe(({result,state}) => { this.passwordEvaluation.set(result); this.passwordCheckState.set(state); this.accepted.emit(result?.isValid === true); });
      onCleanup(() => subscription.unsubscribe());
    });
  }
}
