import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import type { CohortLearnerDashboard } from '../../core/reporting/reporting.models';
import { minuteLabel, countLabel } from './learner-dashboard-values';
import { activityPerformanceSeconds, detailedVolume, remainingMinutes, secondsLabel } from './learner-training-volume-values';

@Component({
  selector: 'app-learner-training-volume',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './learner-training-volume.component.html',
})
export class LearnerTrainingVolumeComponent {
  readonly summary = input<CohortLearnerDashboard | null>(null);
  readonly showTotals = input(false);
  readonly detail = computed(() => detailedVolume(this.summary()));
  readonly remaining = computed(() => remainingMinutes(this.summary()));
  readonly minutes = minuteLabel;
  readonly seconds = secondsLabel;
  readonly activityPerformanceSeconds = activityPerformanceSeconds;
  readonly count = countLabel;
}
