import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import type { TopicDocumentaryClassification } from "../../core/models/documentary-classification.models";

@Component({
  selector: "app-documentary-topic-badge",
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (metadata(); as d) {
      <span class="inline-flex min-w-12 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-bold tabular-nums"
        [style.background-color]="d.group.color" [style.color]="d.group.textColor"
        [attr.title]="(d.group.labelKey | t) + ' · ' + d.group.minCoverage + '–' + d.group.maxCoverage + ' %' + ' · ' + ('documentary.priorityOption' | t: { priority: d.group.revisionPriority })">
        <span class="text-[19px] font-extrabold leading-none">{{ displayNumber() }}</span>
        <span class="rounded bg-white px-1 py-0.5 text-[10px] font-semibold text-[#182016]" [attr.aria-label]="d.group.labelKey | t">P{{ d.group.revisionPriority }}</span>
        <span class="sr-only">{{ d.group.labelKey | t }}</span>
      </span>
    } @else {
      <span class="inline-flex min-w-12 items-center justify-center rounded-lg border px-2 py-1.5 font-semibold tabular-nums"
        [attr.title]="'documentary.unclassified' | t">
        {{ displayNumber() }} <span class="sr-only">{{ 'documentary.unclassified' | t }}</span>
      </span>
    }
  `,
})
export class DocumentaryTopicBadgeComponent {
  readonly number = input<number | null | undefined>(null);
  readonly metadata = input<TopicDocumentaryClassification | null | undefined>(null);
  readonly displayNumber = computed(() => (this.number() ?? 0) > 0 ? String(this.number()) : "—");
}
