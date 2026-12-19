import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { LearnerTrainingVolumeComponent } from './learner-training-volume.component';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import type { CohortLearnerDashboard } from '../../core/reporting/reporting.models';
import { attendanceLabel, countLabel, minuteLabel } from './learner-dashboard-values';

@Component({
  selector: 'app-learner-dashboard-summary',
  imports: [TranslatePipe, LearnerTrainingVolumeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './learner-dashboard-summary.component.html',
})
export class LearnerDashboardSummaryComponent {
  readonly summary = input<CohortLearnerDashboard | null>(null);
  readonly minutes = minuteLabel;
  readonly count = countLabel;
  readonly attendance = attendanceLabel;

}
