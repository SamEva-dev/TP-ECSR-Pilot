import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { acquisitionCounts } from '../../core/models/competency-acquisition';

@Component({
  selector: 'app-acquisition-counts',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (counts(); as c) {
      <dl class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div class="rounded-xl bg-emerald-50 p-3"><dt class="text-xs text-emerald-800">{{ "skills.level.acquired" | t }}</dt><dd class="mt-1 text-xl font-bold text-emerald-900 tabular-nums">{{ c.acquired }}</dd></div>
        <div class="rounded-xl bg-blue-50 p-3"><dt class="text-xs text-blue-800">{{ "skills.level.in_progress" | t }}</dt><dd class="mt-1 text-xl font-bold text-blue-900 tabular-nums">{{ c.in_progress }}</dd></div>
        <div class="rounded-xl bg-amber-50 p-3"><dt class="text-xs text-amber-900">{{ "skills.level.rework" | t }}</dt><dd class="mt-1 text-xl font-bold text-amber-900 tabular-nums">{{ c.rework }}</dd></div>
        <div class="rounded-xl bg-slate-100 p-3"><dt class="text-xs text-slate-700">{{ "skills.level.not_assessed" | t }}</dt><dd class="mt-1 text-xl font-bold text-slate-800 tabular-nums">{{ c.not_assessed }}</dd></div>
      </dl>
      @if (c.total > 0) {
        <div class="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          <span class="bg-emerald-600" [style.width.%]="c.acquired / c.total * 100"></span>
          <span class="bg-blue-600" [style.width.%]="c.in_progress / c.total * 100"></span>
          <span class="bg-amber-500" [style.width.%]="c.rework / c.total * 100"></span>
          <span class="bg-slate-300" [style.width.%]="c.not_assessed / c.total * 100"></span>
        </div>
      }
    }
  `,
})
export class AcquisitionCountsComponent {
  readonly criteria = input.required<readonly {level: string}[]>();
  readonly counts = computed(() => acquisitionCounts(this.criteria()));
}
