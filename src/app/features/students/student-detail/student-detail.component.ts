import { validTopicRows } from "../../../core/models/topic-followup";
import { SheetsComponent } from "../../sheets/sheets.component";
import { ccpLabel, validAcquisitionProgress } from "../../../core/models/competency-acquisition";
import { AcquisitionCountsComponent } from "../../../shared/ui/acquisition-counts.component";
import { LearnerTrainingVolumeComponent } from "../../../shared/ui/learner-training-volume.component";
import { LearnerDashboardSummaryComponent } from "../../../shared/ui/learner-dashboard-summary.component";
import { LearnerPerformanceHistoryComponent } from "../../session-execution/learner-performance-history.component";
import { inApiScope } from "../../../core/workspace/context-scope";
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccessPolicyService } from '../../../core/access/access-policy.service';
import { StudentProfileApiService, type LearnerProfileApi } from '../../../core/students/student-profile-api.service';
import { apiErrorCode } from '../../../core/errors/api-error-code';
import { firstValueFrom } from 'rxjs';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { SessionService } from '../../../core/session/session.service';
import { ProgressBarComponent } from '../../../shared/ui/progress-bar.component';
import type { DrivingCriterion, DrivingHistoryItem, DrivingLevel } from '../../../core/models/driving.models';
import type { SkillCriterionLevel, SkillDefinition } from '../../../core/models/skills.models';
import type { SheetStatus, PedagogicalSheet } from '../../../core/models/sheets.models';
import type { InternshipPeriod, InternshipStatus } from '../../../core/models/internships.models';
import type {
  StudentDetailProfile,
  StudentDetailTab,
  StudentEvaluationRow,
  StudentTimelineRow,
} from '../../../core/models/student-detail.models';
import type { StudentStatus } from '../../../core/models/app.models';
import type { LearnerDetailReport, LearnerCertificationDetail } from '../../../core/reporting/reporting.models';
import { ReportingApiService } from '../../../core/reporting/reporting-api.service';
import { WorkspaceContextService } from '../../../core/workspace/workspace-context.service';
import { ApplicationNotificationService } from '../../../core/notifications/application-notification.service';
import { RealtimeService } from '../../../core/realtime/realtime.service';
import { DocumentApiService } from '../../../core/documents/document-api.service';
import { SignatureApiService, type SignatureEnvelope, type LearnerAttendanceHours } from '../../../core/signatures/signature-api.service';

interface AuditViewItem {
  id: string;
  dateTime: string;
  actionKey: string;
  oldValue: string;
  newValue: string;
  reasonKey: string;
  author: string;
}

interface ExamCandidateView {
  id: string;
  candidateNumber: string;
  ready: boolean;
  missingKeys: string[];
  completedHours: number;
  plannedHours: number;
  documentsReady: number;
  documentsTotal: number;
  ccp1: 'validated' | 'pending' | 'not_validated';
  ccp2: 'validated' | 'pending' | 'not_validated';
  steps: Array<{ id: string; labelKey: string; date: string; time: string; duration: string }>;
}

@Component({
  selector: 'app-student-detail',
  imports: [RouterLink, TranslatePipe, DatePipe, ProgressBarComponent, FormsModule, LearnerPerformanceHistoryComponent, LearnerDashboardSummaryComponent, LearnerTrainingVolumeComponent, AcquisitionCountsComponent, SheetsComponent],
  templateUrl: './student-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentDetailComponent {
  private readonly route = inject(ActivatedRoute);
  readonly sessionService = inject(SessionService);
  private readonly reporting = inject(ReportingApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);
  private readonly documentsApi = inject(DocumentApiService);
  private readonly signatureApi = inject(SignatureApiService);
  private readonly access = inject(AccessPolicyService);
  private readonly profilesApi = inject(StudentProfileApiService);
  readonly contact = signal<LearnerProfileApi | null>(null);
  readonly contactEditor = signal(false);
  readonly contactBusy = signal(false);
  readonly contactError = signal("");
  readonly contactSaved = signal(false);
  editPhone = "";
  editBirthDate = "";
  private contactContext = "";
  private contactKey(): string {
    return JSON.stringify([this.workspace.organization()?.apiId, this.sessionService.session()?.userId, this.workspace.selection(), this.detail()?.enrollmentId]);
  }
  canEditContact(): boolean {
    const id = this.detail()?.enrollmentId;
    return !this.isSelfView() && !!id && id !== "00000000-0000-0000-0000-000000000000" && this.access.can("students.update");
  }
  async openContact(): Promise<void> {
    if (!this.canEditContact() || this.contactBusy()) return;
    const id = this.detail()?.enrollmentId ?? "";
    this.contactContext = this.contactKey();
    this.contactEditor.set(true);
    this.contactBusy.set(true);
    this.contact.set(null);
    this.contactSaved.set(false);
    this.contactError.set("");
    try {
      const result = await firstValueFrom(this.profilesApi.enrollment(id));
      if (this.contactContext !== this.contactKey() || result.enrollmentId !== id) {
        this.contactError.set("studentDetail.contact.contextChanged");
        return;
      }
      this.contact.set(result);
      this.editPhone = result.phone ?? "";
      this.editBirthDate = result.birthDate ?? "";
    } catch { this.contactError.set("studentDetail.contact.loadFailed"); }
    finally { this.contactBusy.set(false); }
  }
  closeContact(): void {
    if (!this.contactBusy()) { this.contactEditor.set(false); this.contact.set(null); }
  }
  async saveContact(): Promise<void> {
    const source = this.contact();
    if (!source || !this.canEditContact() || this.contactBusy()) return;
    if (this.contactContext !== this.contactKey()) {
      this.contactError.set("studentDetail.contact.contextChanged"); return;
    }
    if (this.editPhone.trim().length > 40) { this.contactError.set("studentDetail.contact.invalid"); return; }
    this.contactBusy.set(true);
    this.contactError.set("");
    try {
      const saved = await firstValueFrom(this.profilesApi.updateContact(source.enrollmentId,
        this.editPhone.trim() || null, this.editBirthDate || null));
      if (saved.enrollmentId !== source.enrollmentId || saved.learnerProfileId !== source.learnerProfileId) {
        this.contactError.set("studentDetail.contact.saveFailed"); return;
      }
      this.contactEditor.set(false);
      this.contact.set(null);
      if (this.contactContext === this.contactKey()) {
        this.contactSaved.set(true);
        await this.load(false, "");
      }
    } catch (error: unknown) {
      const code = apiErrorCode(error);
      this.contactError.set(code ? `backendErrors.${code}` : "studentDetail.contact.saveFailed");
    } finally { this.contactBusy.set(false); }
  }
  readonly observationSignatures = signal<SignatureEnvelope[]>([]);
  readonly confirmedAttendance = signal<LearnerAttendanceHours | null>(null);
  hoursFromMinutes(minutes: number): number {
    return Math.round(minutes / 60 * 100) / 100;
  }

  readonly checkedObservations = signal<ReadonlySet<string>>(new Set<string>());
  readonly sendingObservations = signal(false);
  readonly lastSignatureBatch = signal<{sent: number; failed: number} | null>(null);
  private signatureLoadGeneration = 0;


  private readonly detail = signal<LearnerDetailReport | null>(null);
  readonly detailLoadState = signal<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  private detailLoadGeneration = 0;
  private loadedDetailContext = '';
  readonly detailAvailable = computed(() => this.detailLoadState() === 'ready' && this.detail() !== null && inApiScope(this.detail()?.cohortId, this.workspace.contextCohorts()) && this.loadedDetailContext === this.detailContextKey());
  readonly dashboardSummary = computed(() => this.detailAvailable() ? this.detail()?.summary ?? null : null);
  private detailContextKey(): string {
    const user = this.sessionService.session();
    return JSON.stringify([user?.userId, user?.organizationId, user?.role, this.workspace.organization()?.apiId, this.workspace.selection()]);
  }
  private clearDetail(): void {
    this.detail.set(null);
    this.topicHistoryId.set("");
    this.topicFilter.set("all");
    this.topicSearch.set("");
    this.confirmedAttendance.set(null);
    ++this.signatureLoadGeneration;
    this.observationSignatures.set([]);
    this.checkedObservations.set(new Set());
  }
  readonly selectedTab = signal<StudentDetailTab>('overview');
  readonly tabs: { id: StudentDetailTab; labelKey: string }[] = [
    { id: 'overview', labelKey: 'studentDetail.tabs.overview' },
    { id: 'hours', labelKey: 'studentDetail.tabs.hours' },
    { id: 'driving', labelKey: 'studentDetail.tabs.driving' },
    { id: 'skills', labelKey: 'studentDetail.tabs.skills' },
    { id: 'sheets', labelKey: 'studentDetail.tabs.sheets' },
    { id: 'attendance', labelKey: 'studentDetail.tabs.attendance' },
    { id: 'internships', labelKey: 'studentDetail.tabs.internships' },
    { id: 'evaluations', labelKey: 'studentDetail.tabs.evaluations' },
    { id: 'performances', labelKey: 'execution.history' },
    { id: 'documents', labelKey: 'studentDetail.tabs.documents' },
    { id: 'certification', labelKey: 'studentDetail.tabs.certification' },
    { id: 'history', labelKey: 'studentDetail.tabs.history' },
  ];

  private readonly requestedId = this.route.snapshot.paramMap.get('id') ?? '';
  readonly isSelfView = computed(() => this.sessionService.role() === 'stagiaire');
  readonly completedHours = computed(() => this.student?.completedHours ?? 0);
  readonly remainingHours = computed(() => Math.max((this.student?.plannedHours ?? 0) - this.completedHours(), 0));
  hoursCompletionPercent(completed: number, planned: number): number { return planned > 0 ? Math.min(100, Math.round(completed / planned * 100)) : 0; }

  canViewPerformanceHistory(): boolean { return this.access.can("sessions.view") && (this.access.can("sessions.manage") || this.access.hasAnyRole("student")); }
  get student(): StudentDetailProfile { return this.mapStudent(this.detail()); }
  readonly ccpLabel = ccpLabel;
  readonly acquisitionBlocks = computed(() => this.detailAvailable() ? this.mapSkills(this.detail()) : []);
  readonly ccpBlocks = computed(() => this.acquisitionBlocks().filter(block => ccpLabel(block.code) !== null));
  get skillDefinitions(): SkillDefinition[] { return this.mapSkills(this.detail()); }
  get drivingCriteria(): DrivingCriterion[] { return this.mapDrivingCriteria(this.detail()); }
  readonly topicHistoryId = signal("");
  readonly topicFilter = signal("all");
  readonly topicSearch = signal("");
  readonly topicsAvailable = computed(() => {
    const topics = this.detail()?.topics;
    return this.detailAvailable() && Array.isArray(topics) && validTopicRows(topics.map(topic => ({topicId: topic.id, status: topic.status})));
  });
  readonly topicRows = computed(() => this.topicsAvailable() ? this.mapSheets(this.detail()) : []);
  readonly filteredTopics = computed(() => {
    const query = this.topicSearch().trim().toLowerCase();
    return this.topicRows().filter(row => (this.topicFilter() === "all" || row.status === this.topicFilter()) &&
      (!query || row.titleKey.toLowerCase().includes(query) || String(row.number) === query));
  });
  readonly selectedHistoryTopic = computed(() => this.topicRows().find(row => row.topicId === this.topicHistoryId()));
  readonly sheetsEnrollment = computed(() => {
    if (!this.detailAvailable() || !this.access.can("sheets.view")) return null;
    const detail = this.detail();
    if (!detail?.enrollmentId || detail.enrollmentId === "00000000-0000-0000-0000-000000000000" || !detail.cohortId) return null;
    return {enrollmentId: detail.enrollmentId, cohortId: detail.cohortId};
  });
  refreshAfterSheetProgress(): void {
    void this.load(this.isSelfView(), this.workspace.cohort()?.apiId ?? "");
  }
  get sheets(): PedagogicalSheet[] { return this.mapSheets(this.detail()); }
  get drivingHistory(): DrivingHistoryItem[] { return this.mapDriving(this.detail()); }
  readonly uploadingAgreement = signal(false);
  readonly agreementError = signal(false);
  canUploadAgreement(): boolean {
    const permission = new Set((this.sessionService.session()?.permissions ?? []).map(p => p.toLowerCase().replace(/^pedagora\./, "")));
    return this.isSelfView()
      ? this.access.hasAnyRole("student") && permission.has("internships.view") && permission.has("documents.view")
      : permission.has("internships.manage") && permission.has("documents.manage");
  }
  async uploadAgreement(periodId: string, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = "";
    if (!file || !this.detailAvailable() || this.uploadingAgreement() || !this.canUploadAgreement() || !this.missingStageAgreements.some(p => p.id === periodId)) return;
    const scope = this.detailContextKey();
    this.uploadingAgreement.set(true); this.agreementError.set(false);
    try {
      await this.documentsApi.uploadStageAgreement(periodId, file);
      if (scope === this.detailContextKey()) await this.load(this.isSelfView(), this.isSelfView() ? this.workspace.cohort()?.apiId ?? "" : "");
    } catch { if (scope === this.detailContextKey()) this.agreementError.set(true); }
    finally { this.uploadingAgreement.set(false); }
  }
  readonly stageState = computed(() => this.detail()?.summary?.stageState ?? null);
  get missingStageAgreements() { return (this.detail()?.workplace ?? []).filter(p => p.agreementReceived === false && !["cancelled", "archived", "deleted"].includes(p.status)); }
  get internships(): InternshipPeriod[] { return this.mapInternships(this.detail()); }
  get auditHistory(): AuditViewItem[] { return this.mapAudit(this.detail()); }
  get certification(): ExamCandidateView | null { return this.mapCertification(this.detail()?.certification ?? null); }
  get examSession(): { name: string; startDate: string; endDate: string } {
    const certification = this.detail()?.certification;
    return certification
      ? { name: this.text(certification.sessionTitle), startDate: this.date(certification.startsAtUtc), endDate: this.date(certification.endsAtUtc) }
      : { name: '', startDate: '', endDate: '' };
  }

  constructor() {
    effect(() => {
      const key = this.contactKey();
      untracked(() => {
        if (this.contactContext && this.contactContext !== key) {
          this.contactEditor.set(false);
          this.contact.set(null);
          this.contactSaved.set(false);
        }
      });
    });
    void this.realtime.start().catch(() => undefined);
    effect(() => {
      const ready = this.workspace.remoteWorkspaceLoaded();
      const user = this.sessionService.session();
      const self = this.isSelfView();
      const cohortId = this.workspace.cohort()?.apiId ?? '';
      this.detailContextKey(); // Track workspace changes, including non-student views.
      if (!ready || !user) {
        ++this.detailLoadGeneration;
        this.loadedDetailContext = '';
        this.clearDetail();
        this.detailLoadState.set('loading');
        return;
      }
      untracked(() => void this.load(self, cohortId));
    });
    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !/^pedagora\.(training\.(attendance|enrollment|session)|learning\.|workplace\.|document\.|certification\.|signature\.(requested|completed|declined))/.test(event.typeKey)) return;
      untracked(() => void this.load(this.isSelfView(), this.workspace.cohort()?.apiId ?? ''));
    });
  }

  private async load(self: boolean, cohortId: string): Promise<void> {
    const generation = ++this.detailLoadGeneration;
    const context = this.detailContextKey();
    const current = () => generation === this.detailLoadGeneration && context === this.detailContextKey();
    if (this.loadedDetailContext !== context) this.clearDetail();
    this.loadedDetailContext = context;
    ++this.signatureLoadGeneration;
    if (!this.detail()) this.detailLoadState.set('loading');
    try {
      const result = self
        ? await firstValueFrom(this.reporting.myLearnerDetail(cohortId || undefined))
        : this.requestedId
          ? await firstValueFrom(this.reporting.learnerDetail(this.requestedId, cohortId || undefined))
          : null;
      if (!current()) return;
      if (result && !inApiScope(result.cohortId, this.workspace.contextCohorts())) {
        this.clearDetail(); this.detailLoadState.set('unavailable'); return;
      }
      this.detail.set(result ?? null);
      this.confirmedAttendance.set(null);
      this.detailLoadState.set(result ? 'ready' : 'unavailable');
      if (!result) { this.clearDetail(); return; }
      if (self && result) {
        try {
          const hours = await firstValueFrom(this.signatureApi.myLearnerHours(result.cohortId || cohortId || undefined));
          if (!current()) return;
          this.confirmedAttendance.set(hours);
        } catch {
          if (!current()) return;
          this.notifications.error('signatures.hours.loadError', '/mon-dossier');
        }
      }
      if (!current()) return;
      const enrollmentId = result.enrollmentId ?? '';
      await this.loadObservationSignatures(enrollmentId);
    } catch (error: unknown) {
      if (!current()) return;
      this.clearDetail();
      const status = (typeof error === 'object' && error !== null && 'status' in error) ? error.status : undefined;
      this.detailLoadState.set(status === 403 || status === 404 ? 'unavailable' : 'error');
      if (this.detailLoadState() === 'error') this.notifications.error('studentDetail.api.loadFailed', self ? '/accueil' : `/stagiaires/${this.requestedId}`);
    }
  }

  private async loadObservationSignatures(enrollmentId: string): Promise<void> {
    const generation = ++this.signatureLoadGeneration;
    const context = this.detailContextKey();
    this.observationSignatures.set([]);
    this.checkedObservations.set(new Set());
    if (!enrollmentId || /^0{8}-0{4}-0{4}-0{4}-0{12}$/i.test(enrollmentId)) return;
    try {
      const rows = await firstValueFrom(this.signatureApi.observationHistory(enrollmentId));
      if (generation === this.signatureLoadGeneration && context === this.detailContextKey() && this.student.enrollmentId === enrollmentId)
        this.observationSignatures.set(Array.isArray(rows) ? rows : []);
    } catch {
      if (generation === this.signatureLoadGeneration && context === this.detailContextKey())
        this.notifications.error('signatures.errors.load', `/stagiaires/${this.requestedId}`);
    }
  }

  observationSignature(evaluationId: string): SignatureEnvelope | undefined {
    return this.observationSignatures().find((entry) => entry.sourceId === evaluationId);
  }

  toggleObservation(evaluationId: string, checked: boolean): void {
    if (this.isSelfView() || this.sendingObservations()) return;
    this.checkedObservations.update((old) => {
      const next = new Set(old);
      if (checked) next.add(evaluationId); else next.delete(evaluationId);
      return next;
    });
  }

  async sendObservation(evaluationId: string): Promise<void> {
    if (this.isSelfView() || this.sendingObservations() || !evaluationId || !this.student.enrollmentId) return;
    this.checkedObservations.set(new Set([evaluationId]));
    await this.sendSelectedObservations();
  }

  async sendSelectedObservations(): Promise<void> {
    const enrollmentId = this.student.enrollmentId;
    const selected = [...this.checkedObservations()].filter((id) => this.drivingHistory.some((item) => item.id === id));
    if (this.sendingObservations() || this.isSelfView() || !enrollmentId || selected.length === 0) return;
    this.sendingObservations.set(true);
    this.lastSignatureBatch.set(null);
    const completed: string[] = [];
    let failed = 0;
    try {
      // Independent envelopes: one failure must not block another trainee/observation.
      for (const sourceId of selected) {
        try {
          const draft = await firstValueFrom(this.signatureApi.createDraft({
            sourceType: 'pedagogical-observation', sourceId, enrollmentId,
          }));
          if (!draft?.id) throw new Error('Missing persisted signature ID');
          await firstValueFrom(this.signatureApi.requestObservation(draft.id));
          completed.push(sourceId);
        } catch { failed++ }
      }
      this.checkedObservations.update((existing) => {
        const updated = new Set(existing);
        for (const id of completed) updated.delete(id);
        return updated;
      });
      this.lastSignatureBatch.set({sent: completed.length, failed});
      if (failed) this.notifications.error('signatures.errors.request', `/stagiaires/${this.requestedId}`);
      await this.loadObservationSignatures(enrollmentId);
    } finally { this.sendingObservations.set(false); }
  }

  selectTab(tab: StudentDetailTab): void { this.selectedTab.set(tab); }

  initials(): string {
    const student = this.student;
    if (!student) return '';
    return `${this.text(student.firstName).charAt(0)}${this.text(student.lastName).charAt(0)}`.toUpperCase();
  }

  studentStatusClasses(): string {
    const status = this.student.status;
    return status === 'good' ? 'bg-[#d8f8df] text-[#18a547]' : status === 'warning' ? 'bg-[#fff0c9] text-[#8b5e00]' : 'bg-[#ffe1df] text-[#f22b2b]';
  }
  studentStatusKey(): string { return this.detail() ? `students.status.${this.student.status}` : ''; }
  // The reporting summary is the source of truth for block progress, including explicit zero.
  skillProgress(code: string): number | null {
    const row = this.dashboardSummary()?.competencies;
    const match = Object.keys(row ?? {}).find(key => key.toUpperCase() === code.toUpperCase());
    return validAcquisitionProgress(match ? row?.[match] : undefined);
  }
  skillLevelClasses(level: SkillCriterionLevel): string {
    return level === 'acquired' ? 'bg-emerald-100 text-emerald-900' : level === 'in_progress' ? 'bg-blue-100 text-blue-900' : level === 'rework' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700';
  }
  drivingLevelClasses(level: DrivingLevel): string {
    return level === 'acquired' ? 'bg-[#d8f8df] text-[#18a547]' : level === 'progress' ? 'bg-[#fff0c9] text-[#8b5e00]' : 'bg-[#ffe1df] text-[#f22b2b]';
  }
  drivingLevelKey(level: DrivingLevel): string { return `drivingSession.levels.${level}`; }
  criterionLabelKey(criterionId: string): string { return this.drivingCriteria.find((criterion) => criterion.id === criterionId)?.labelKey ?? this.text(criterionId); }
  sheetStatusClasses(status: SheetStatus): string {
    switch (status) { case 'validated': return 'bg-[#d8f8df] text-[#18a547]'; case 'rework': return 'bg-[#ffe1df] text-[#f22b2b]'; case 'presented': return 'bg-[#e5f2ff] text-[#2a64a2]'; case 'ready': return 'bg-[#2a64a2] text-white'; case 'in_progress': return 'bg-[#fff0c9] text-[#8b5e00]'; default: return 'bg-[#eef2f6] text-[#64748b]'; }
  }
  attendanceClasses(status: 'present' | 'late' | 'absent' | 'excused'): string {
    return status === 'present' ? 'bg-[#d8f8df] text-[#18a547]' : status === 'late' ? 'bg-[#fff0c9] text-[#8b5e00]' : status === 'absent' ? 'bg-[#ffe1df] text-[#f22b2b]' : 'bg-[#e5f2ff] text-[#2a64a2]';
  }
  internshipClasses(status: InternshipStatus): string {
    return status === 'completed' ? 'bg-[#d8f8df] text-[#18a547]' : status === 'incomplete' ? 'bg-[#ffe1df] text-[#f22b2b]' : status === 'inProgress' ? 'bg-[#e5f2ff] text-[#2a64a2]' : 'bg-[#eef2f6] text-[#64748b]';
  }
  evaluationClasses(tone: 'success' | 'warning' | 'danger' | 'info'): string {
    return tone === 'success' ? 'bg-[#d8f8df] text-[#18a547]' : tone === 'warning' ? 'bg-[#fff0c9] text-[#8b5e00]' : tone === 'danger' ? 'bg-[#ffe1df] text-[#f22b2b]' : 'bg-[#e5f2ff] text-[#2a64a2]';
  }
  timelineDot(tone: 'success' | 'danger' | 'warning' | 'info'): string { return tone === 'success' ? 'bg-[#22a84b]' : tone === 'danger' ? 'bg-[#ed2e38]' : tone === 'warning' ? 'bg-[#f8a11a]' : 'bg-[#2a64a2]'; }
  internshipProgress(completed: number, planned: number): number { return planned > 0 ? Math.min(100, Math.round((completed / planned) * 100)) : 0; }
  formatDate(value?: string): string { return this.date(value); }

  async downloadDocument(id: string): Promise<void> {
    const document = this.detail()?.documents?.find((item) => item.id === id);
    if (!document) return;
    try { await this.documentsApi.downloadById(id, this.text(document.fileName)); }
    catch { this.notifications.error('studentDetail.api.documentDownloadFailed', `/stagiaires/${this.requestedId}`); }
  }

  private mapStudent(detail: LearnerDetailReport | null): StudentDetailProfile {
    if (!detail) return {
      id: '', enrollmentId: '', firstName: '', lastName: '', promotionId: '', promotionName: '', progress: 0, completedHours: 0, catchupHours: 0, preparedSheets: 0, presentedSheets: 0, validatedSheets: 0, status: 'good', enrollmentStatus: 'active', email: '', startDate: '', expectedEndDate: '', plannedHours: 0, absences: 0, delays: 0, reworkSheets: 0, totalSheets: 0, skills: { C1: 0, C2: 0, C3: 0, C4: 0 }, hours: [
        { key: 'classroom', planned: 0, completed: 0, catchup: 0 }, { key: 'driving', planned: 0, completed: 0, catchup: 0 }, { key: 'internship', planned: 0, completed: 0, catchup: 0 }, { key: 'presentation', planned: 0, completed: 0, catchup: 0 }, { key: 'assessment', planned: 0, completed: 0, catchup: 0 }, { key: 'awareness', planned: 0, completed: 0, catchup: 0 }, { key: 'catchup', planned: 0, completed: 0, catchup: 0 }, { key: 'absence', planned: 0, completed: 0, catchup: 0 }, { key: 'other', planned: 0, completed: 0, catchup: 0 }
      ], attendance: [], evaluations: [], documents: [], timeline: []
    };
    const s = detail.summary;
    const hasEnrollment = this.text(detail.enrollmentId) !== '' && this.text(detail.enrollmentId) !== '00000000-0000-0000-0000-000000000000';
    const competencies = s?.competencies ?? {};
    // The detailed skill criteria are the same source rendered by the Skills tab.
    // Prefer their assessed levels over a stale reporting aggregate for the
    // student's header and overview progress (task-47).
    const skillDefinitions = this.mapSkills(detail);
    const assessedSkills = skillDefinitions.filter((skill) =>
      skill.criteria.some((criterion) => criterion.level !== 'not_assessed'));
    const skillScore = (code: string): number => {
      const skill = skillDefinitions.find((item) => item.code.toUpperCase() === code);
      if (!skill?.criteria.length || !skill.criteria.some((criterion) => criterion.level !== 'not_assessed'))
        return this.number(competencies[code]);
      return skill.criteria.reduce((sum, criterion) =>
        sum + (criterion.level === 'acquired' ? 100 : criterion.level === 'in_progress' ? 60 : criterion.level === 'rework' ? 25 : 0), 0) / skill.criteria.length;
    };
    // The backend reporting aggregate is authoritative after the projection fix.
    // Its rounding policy is shared by Rapports; avoid recomputing an independently
    // rounded average in the Dossier (QA20 task-53).
    const persistedProgress = Number(s?.averageCompetencyProgress);
    const overallProgress = Number.isFinite(persistedProgress) && s?.averageCompetencyProgress != null
      ? persistedProgress
      : assessedSkills.length
        ? Math.round(skillDefinitions.reduce((sum, skill) => sum + skillScore(skill.code.toUpperCase()), 0) / skillDefinitions.length * 100) / 100
        : 0;
    const catchup = this.hours(s?.catchupMinutes);
    const status: StudentStatus = catchup >= 10 ? 'late' : catchup > 0 || (s?.reworkTopics ?? 0) > 0 ? 'warning' : 'good';
    const evaluations = this.mapEvaluations(detail);
    const timeline = this.mapTimeline(detail);
    return {
      id: this.text(detail.learnerProfileId), enrollmentId: this.text(detail.enrollmentId), firstName: this.text(detail.firstName), lastName: this.text(detail.lastName),
      promotionId: this.text(detail.cohortKey), promotionName: this.text(detail.cohortName), progress: overallProgress,
      completedHours: this.hours(s?.completedMinutes), catchupHours: catchup, preparedSheets: this.number(s?.preparedTopics), presentedSheets: this.number(s?.presentedTopics),
      validatedSheets: this.number(s?.validatedTopics), status, enrollmentStatus: hasEnrollment ? this.enrollmentStatus(detail.enrollmentStatus) : 'pending', email: this.text(detail.email),
      startDate: hasEnrollment ? this.date(detail.cohortStartDate) : '', expectedEndDate: hasEnrollment ? this.date(detail.cohortEndDate) : '', plannedHours: this.hours(s?.plannedMinutes), absences: this.number(s?.absentCount),
      delays: this.number(s?.lateCount), reworkSheets: this.number(s?.reworkTopics), totalSheets: detail.topics ? detail.topics.length : this.number(s?.totalTopics),
      skills: { C1: skillScore('C1'), C2: skillScore('C2'), C3: skillScore('C3'), C4: skillScore('C4') },
      hours: [
        { key: 'classroom', planned: 0, completed: this.hours(s?.classroomMinutes), catchup: 0 },
        { key: 'driving', planned: 0, completed: this.hours(s?.drivingMinutes), catchup: 0 },
        { key: 'internship', planned: 0, completed: this.hours(s?.internshipMinutes), catchup: 0 },
        { key: 'presentation', planned: 0, completed: 0, catchup: 0 }, { key: 'assessment', planned: 0, completed: 0, catchup: 0 },
        { key: 'awareness', planned: 0, completed: 0, catchup: 0 }, { key: 'catchup', planned: catchup, completed: 0, catchup },
        { key: 'absence', planned: 0, completed: 0, catchup: 0 }, { key: 'other', planned: 0, completed: 0, catchup: 0 },
      ],
      attendance: (detail.attendance ?? []).map((row) => ({ date: this.date(row.startsAtUtc), sessionKey: this.text(row.sessionTitle), status: this.attendanceStatus(row.status), missedHours: `${this.hours(row.missedMinutes)} h` })),
      evaluations,
      documents: (detail.documents ?? []).map((doc) => ({ id: this.text(doc.id), titleKey: this.text(doc.title), categoryKey: `documents.categories.${this.text(doc.category)}`, date: this.date(doc.createdAtUtc), size: this.fileSize(doc.sizeBytes) })),
      timeline,
    };
  }

  private mapSkills(detail: LearnerDetailReport | null): SkillDefinition[] {
    return (detail?.skills ?? []).map((skill) => {
      // A block evaluation is not an extra competency when child competencies exist.
      const criteria = (skill.criteria ?? []);
      const visible = criteria.some(c => c.id !== skill.id) ? criteria.filter(c => c.id !== skill.id) : criteria;
      return { definitionId: this.text(skill.id), code: this.text(skill.code), titleKey: this.text(skill.title),
        criteria: visible.map(c => ({ definitionId: this.text(c.id), labelKey: this.text(c.title), level: this.skillLevel(c.level) })) };
    });
  }
  private mapDrivingCriteria(detail: LearnerDetailReport | null): DrivingCriterion[] {
    const map = new Map<string, string>();
    for (const item of detail?.driving ?? []) for (const criterion of item.criteria ?? []) if (!map.has(this.text(criterion.code))) map.set(this.text(criterion.code), this.text(criterion.label));
    return [...map.entries()].map(([id, labelKey]) => ({ id, labelKey }));
  }
  private mapSheets(detail: LearnerDetailReport | null): PedagogicalSheet[] {
    return (detail?.topics ?? []).map((topic) => ({ topicId: this.text(topic.id), number: this.number(topic.number), titleKey: this.text(topic.title), status: this.sheetStatus(topic.status), preparationDate: this.text(topic.preparationDate), preparationContent: '', presentationDate: this.text(topic.presentationDate), durationMinutes: this.number(topic.presentationDurationMinutes), evaluator: this.text(topic.evaluatorDisplayName), commentKey: '', positivePoints: '', improvements: '', generalComment: '', nextObjective: '', evaluationLevels: {} }));
  }
  private mapDriving(detail: LearnerDetailReport | null): DrivingHistoryItem[] {
    const studentName = `${this.text(detail?.firstName)} ${this.text(detail?.lastName)}`.trim();
    return (detail?.driving ?? []).map((row) => ({ id: this.text(row.id), studentId: this.text(detail?.learnerProfileId), studentName, date: this.date(row.evaluatedAtUtc), competence: this.text(row.competencyCode), trainer: this.text(row.trainerDisplayName), subjectKey: this.text(row.subject), positiveKey: this.text(row.positive), difficultyKey: this.text(row.difficulty), nextGoalKey: this.text(row.nextGoal), evaluations: (row.criteria ?? []).map((c) => ({ criterionId: this.text(c.code), level: this.drivingLevel(c.level) })) }));
  }
  private mapInternships(detail: LearnerDetailReport | null): InternshipPeriod[] {
    const studentName = `${this.text(detail?.firstName)} ${this.text(detail?.lastName)}`.trim();
    return (detail?.workplace ?? []).map((row) => ({ id: this.text(row.id), studentId: this.text(detail?.learnerProfileId), studentName, company: this.text(row.company), city: this.text(row.city), tutor: this.text(row.tutorName), tutorEmail: '', tutorPhone: '', startDate: this.date(row.startDate), endDate: this.date(row.endDate), plannedHours: this.number(row.plannedHours), completedHours: this.number(row.completedHours), status: this.internshipStatus(row.status), trainerVisible: true, activities: (row.activities ?? []).map((a) => ({ labelKey: this.text(a.title), status: a.status === 'done' ? 'done' : a.status === 'notApplicable' ? 'notApplicable' : 'pending' })), tutorObservationKey: this.text(row.tutorObservation), documents: [], evaluations: (row.evaluations ?? []).map(e => ({ id: `${this.text(e.kind)}-${this.text(e.evaluatedAtUtc)}`, kind: this.text(e.kind), evaluatorDisplayName: this.text(e.evaluatorDisplayName), evaluatedAtUtc: this.text(e.evaluatedAtUtc), summary: this.text(e.summary), strengths: this.text(e.strengths), improvementAreas: this.text(e.improvementAreas), validated: typeof e.validated === "boolean" ? e.validated : null })) }));
  }
  private mapEvaluations(detail: LearnerDetailReport): StudentEvaluationRow[] {
    const rows: StudentEvaluationRow[] = [];
    for (const drive of detail.driving ?? []) rows.push({ date: this.date(drive.evaluatedAtUtc), titleKey: this.text(drive.subject), resultKey: drive.competencyCode ? `${drive.competencyCode}` : '', tone: 'info', evaluator: this.text(drive.trainerDisplayName) });
    for (const stage of detail.workplace ?? []) for (const evaluation of stage.evaluations ?? []) rows.push({ date: this.date(evaluation.evaluatedAtUtc), titleKey: this.text(evaluation.summary), resultKey: evaluation.validated === true ? 'studentDetail.evaluations.results.validated' : evaluation.validated === false ? 'studentDetail.evaluations.results.rework' : '', tone: evaluation.validated === true ? 'success' : evaluation.validated === false ? 'warning' : 'info', evaluator: this.text(evaluation.evaluatorDisplayName) });
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }
  private mapTimeline(detail: LearnerDetailReport): StudentTimelineRow[] {
    return (detail.history ?? []).map((item) => ({ dateKey: this.dateTime(item.occurredAtUtc), titleKey: this.text(item.action), detailKey: this.text(item.userDisplayName), tone: 'info' }));
  }
  private mapAudit(detail: LearnerDetailReport | null): AuditViewItem[] {
    return (detail?.history ?? []).map((item) => ({ id: this.text(item.id), dateTime: this.dateTime(item.occurredAtUtc), actionKey: this.text(item.action), oldValue: '', newValue: '', reasonKey: '', author: this.text(item.userDisplayName) }));
  }
  private mapCertification(value: LearnerCertificationDetail | null): ExamCandidateView | null {
    if (!value) return null;
    const detail = this.detail();
    const summary = detail?.summary;
    const unitStatus = (unit: string): 'validated' | 'pending' | 'not_validated' => {
      const steps = (value.steps ?? []).filter((s) => this.text(s.unitCode).toUpperCase() === unit);
      if (!steps.length) return 'pending';
      if (steps.every((s) => this.text(s.outcome).toLowerCase() === 'passed')) return 'validated';
      if (steps.some((s) => ['failed', 'absent'].includes(this.text(s.outcome).toLowerCase()))) return 'not_validated';
      return 'pending';
    };
    return { id: this.text(value.candidateId), candidateNumber: '', ready: value.eligible === true, missingKeys: Array.isArray(value.eligibilityBlockers) ? value.eligibilityBlockers.map((x) => this.text(x)) : [], completedHours: this.hours(summary?.completedMinutes), plannedHours: this.hours(summary?.plannedMinutes), documentsReady: 0, documentsTotal: 0, ccp1: unitStatus('CCP1'), ccp2: unitStatus('CCP2'), steps: (value.steps ?? []).map((step) => ({ id: this.text(step.id), labelKey: this.text(step.title), date: this.date(value.startsAtUtc), time: '', duration: `${this.number(step.durationMinutes)} min` })) };
  }

  private text(value: unknown): string { return typeof value === 'string' ? value : ''; }
  private number(value: unknown): number { const n = typeof value === 'number' ? value : Number(value); return Number.isFinite(n) ? n : 0; }
  private hours(minutes: unknown): number { return Math.round((this.number(minutes) / 60) * 10) / 10; }
  private date(value: unknown): string { const text = this.text(value); if (!text) return ''; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text); return m ? `${m[3]}/${m[2]}/${m[1]}` : text; }
  private dateTime(value: unknown): string { const text = this.text(value); if (!text) return ''; const d = new Date(text); return Number.isNaN(d.getTime()) ? text : d.toLocaleString('fr-FR'); }
  private fileSize(value: unknown): string { const bytes = this.number(value); if (!bytes) return '0 Ko'; if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024 * 10) / 10} Mo`; return `${Math.round(bytes / 1024)} Ko`; }
  private skillLevel(value: unknown): SkillCriterionLevel { const v = this.text(value); return v === 'acquired' ? 'acquired' : v === 'in_progress' ? 'in_progress' : v === 'rework' ? 'rework' : 'not_assessed'; }
  private drivingLevel(value: unknown): DrivingLevel { const v = this.text(value); return v === 'acquired' ? 'acquired' : v === 'in_progress' ? 'progress' : 'work'; }
  private sheetStatus(value: unknown): SheetStatus { const v = this.text(value); return ['not_started','in_progress','ready','presented','validated','rework'].includes(v) ? v as SheetStatus : 'not_started'; }
  private attendanceStatus(value: unknown): 'present' | 'late' | 'absent' | 'excused' { const v = this.text(value).toLowerCase(); return v === 'late' ? 'late' : v === 'absent' ? 'absent' : v === 'excused' ? 'excused' : 'present'; }
  private internshipStatus(value: unknown): InternshipStatus { const v = this.text(value); return v === 'completed' ? 'completed' : v === 'incomplete' ? 'incomplete' : v === 'inProgress' ? 'inProgress' : v === 'cancelled' ? 'cancelled' : 'planned'; }
  private enrollmentStatus(value: unknown): StudentDetailProfile['enrollmentStatus'] { const v = this.text(value).toLowerCase(); return ['pending','active','suspended','completed','withdrawn','cancelled'].includes(v) ? v as StudentDetailProfile['enrollmentStatus'] : 'active'; }
}
