import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { topicFollowup } from '../../core/models/topic-followup';
import { ProgressBarComponent } from './progress-bar.component';

@Component({
  selector: 'app-topic-followup-summary',
  imports: [TranslatePipe, ProgressBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (summary(); as s) {
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <article class="rounded-2xl bg-[#245c97] p-4 text-white shadow-sm"><i class="ph ph-file-text text-2xl" aria-hidden="true"></i><p class="mt-2 text-sm text-blue-100">{{ "topicFollowup.started" | t }}</p><p class="mt-1 text-2xl font-extrabold tabular-nums">{{ s.started }} / {{ s.total }}</p></article>
        <article class="rounded-2xl bg-violet-700 p-4 text-white shadow-sm"><i class="ph ph-presentation-chart text-2xl" aria-hidden="true"></i><p class="mt-2 text-sm text-violet-100">{{ "sheets.kpi.presented" | t }}</p><p class="mt-1 text-2xl font-extrabold tabular-nums">{{ s.presented }}</p></article>
        <article class="rounded-2xl bg-emerald-700 p-4 text-white shadow-sm"><i class="ph ph-check-circle text-2xl" aria-hidden="true"></i><p class="mt-2 text-sm text-emerald-100">{{ "sheets.kpi.validated" | t }}</p><p class="mt-1 text-2xl font-extrabold tabular-nums">{{ s.validated }}</p></article>
        <article class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900 shadow-sm"><i class="ph ph-arrow-clockwise text-2xl" aria-hidden="true"></i><p class="mt-2 text-sm">{{ "sheets.kpi.rework" | t }}</p><p class="mt-1 text-2xl font-extrabold tabular-nums">{{ s.rework }}</p></article>
      </div>
      <article class="mt-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div class="grid gap-4 sm:grid-cols-2">
          <div><div class="flex justify-between gap-2 text-sm font-semibold"><span>{{ "topicFollowup.started" | t }}</span><span>{{ s.startedRate === null ? "—" : s.startedRate + " %" }}</span></div>
          @if (s.startedRate !== null) { <app-progress-bar class="mt-2 block" [value]="s.startedRate" /> }</div>
          <div><div class="flex justify-between gap-2 text-sm font-semibold"><span>{{ "topicFollowup.validationRate" | t }}</span><span>{{ s.validatedRate === null ? "—" : s.validatedRate + " %" }}</span></div>
          @if (s.validatedRate !== null) { <app-progress-bar class="mt-2 block" [value]="s.validatedRate" /> }</div>
        </div>
        <dl class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          @for (item of states; track item.key) {
            <div [class]="'rounded-xl p-3 ' + item.style"><dt class="text-xs">{{ ("sheets.status." + item.key) | t }}</dt><dd class="mt-1 text-xl font-bold tabular-nums">{{ s.counts[item.key] }}</dd></div>
          }
        </dl>
      </article>
    } @else {
      <p role="status" class="rounded-xl border bg-slate-50 p-4 text-sm text-slate-700">{{ "learnerDashboard.unavailable" | t }}</p>
    }
  `,
})
export class TopicFollowupSummaryComponent {
  readonly rows = input.required<readonly {status: string}[]>();
  readonly summary = computed(() => topicFollowup(this.rows()));
  readonly states = [
    {key:'not_started', style:'bg-slate-100 text-slate-700'},
    {key:'in_progress', style:'bg-blue-50 text-blue-900'},
    {key:'ready', style:'bg-indigo-50 text-indigo-900'},
    {key:'presented', style:'bg-violet-50 text-violet-900'},
    {key:'validated', style:'bg-emerald-50 text-emerald-900'},
    {key:'rework', style:'bg-amber-50 text-amber-900'},
  ] as const;
}
