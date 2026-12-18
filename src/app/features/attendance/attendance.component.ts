import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  untracked,
  inject,
  signal,
} from "@angular/core";
import { apiErrorCode } from "../../core/errors/api-error-code";
import { firstValueFrom } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SignatureApiService, type SignatureEnvelope, type AttendanceHoursSummary } from '../../core/signatures/signature-api.service';
import { ApplicationNotificationService } from '../../core/notifications/application-notification.service';
import { AttendanceApiStoreService } from "../../core/api-data/attendance-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { RealtimeService } from "../../core/realtime/realtime.service";
import { SessionService } from "../../core/session/session.service";
import {
  type AttendanceStatus,
  type AttendanceStudent,
} from "../../core/models/attendance.models";

export function attendanceSessionFinished(session: { status?: string; endsAtUtc?: string } | null, now: number): boolean {
  const end = Date.parse(session?.endsAtUtc ?? '');
  return Number.isFinite(end) && Number.isFinite(now) && end <= now &&
    (session?.status === 'inprogress' || session?.status === 'completed');
}

const EMPTY_STUDENT: AttendanceStudent = {
  id: "",
  firstName: "",
  lastName: "",
  catchupHours: 0,
  absences: 0,
  status: "pending",
  arrival: "",
  departure: "",
  duration: 0,
  comment: "",
  missedHours: 0,
  addToCatchup: false,
};

@Component({
  selector: "app-attendance",
  imports: [TranslatePipe, RouterLink],
  templateUrl: "./attendance.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttendanceComponent {
  readonly sessionService = inject(SessionService);
  readonly attendance = inject(AttendanceApiStoreService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly signaturesApi = inject(SignatureApiService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);
  readonly sessionHours = signal<AttendanceHoursSummary | null>(null);
  readonly hoursError = signal(false);
  private hoursRequest = 0;
  private historyRequest = 0;
  private myRequest = 0;
  readonly signatureHistory = signal<SignatureEnvelope[]>([]);
  readonly mySignatures = signal<SignatureEnvelope[]>([]);
  readonly selectedForSignature = signal<ReadonlySet<string>>(new Set<string>());
  readonly sendingSignatures = signal(false);
  readonly signatureBatchResult = signal<{ sent: number; failed: number } | null>(null);
  private signatureLoadGeneration = 0;
  private readonly signatureClock = signal(Date.now());
  readonly students = signal<AttendanceStudent[]>([]);
  readonly saved = signal(false);
  readonly auditReason = signal("");
  readonly saving = signal(false);
  readonly draftConflict = signal(false);
  private draftSessionId = "";
  private confirmedDraft = "[]";
  private confirmedComment = "";
  readonly sessionComment = signal("");

  get session() {
    return this.attendance.session();
  }

  get availableSessions() {
    return this.attendance.availableSessions();
  }

  selectSession(event: Event): void {
    const sessionId = (event.target as HTMLSelectElement).value;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: sessionId ? { sessionId } : { sessionId: null },
      queryParamsHandling: 'merge',
    });
  }

  constructor() {
    // Route is authoritative when opening attendance from a specific session.
    // Angular may reuse this component while only query parameters change.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params =>
      this.attendance.setRequestedSessionId(params.get("sessionId")));
    effect(() => {
      const sessionId = this.attendance.session().id;
      this.sessionService.session();
      this.auditReason.set("");
      this.sessionHours.set(null);
      this.hoursError.set(false);
      ++this.hoursRequest;
      // Invalidate the previous session's data synchronously to avoid cross-session leakage.
      this.signatureHistory.set([]);
      this.selectedForSignature.set(new Set<string>());
      this.signatureBatchResult.set(null);
      const generation = ++this.signatureLoadGeneration;
      if (sessionId && (this.canViewSignatures() || this.isStudent())) {
        untracked(() => void this.loadSessionHours(sessionId, generation));
      }
      if (sessionId && this.canViewSignatures()) {
        untracked(() => void this.loadSignatureHistory(sessionId, generation));
      }
      if (this.isStudent()) {
        this.mySignatures.set([]);
        untracked(() => void this.loadMySignatures(generation));
      } else {
        this.mySignatures.set([]);
      }
    });
    void this.realtime.start().catch(() => undefined);
    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !/^pedagora\.(training\.(attendance|session)\.|signature\.(requested|completed|declined)\.)/.test(event.typeKey)) return;
      untracked(() => {
        const id = this.session.id;
        if (id && (this.canViewSignatures() || this.isStudent())) void this.loadSessionHours(id);
        if (id && this.canViewSignatures()) void this.loadSignatureHistory(id);
        if (this.isStudent()) void this.loadMySignatures();
      });
    });
    effect(() => {
      if (this.realtime.connected()) untracked(() => this.refreshSignatures());
    });
    effect(() => {
      const sessionId = this.attendance.session().id;
      const rows = this.attendance.students();
      const loadError = this.attendance.loadError();
      const encoded = JSON.stringify(rows);
      const comment = this.attendance.sessionComment();
      untracked(() => {
        const sameSession = Boolean(sessionId) && sessionId === this.draftSessionId;
        const dirty = JSON.stringify(this.students()) !== this.confirmedDraft || this.sessionComment() !== this.confirmedComment;
        if (sameSession && dirty && !this.saving() && !loadError && this.canEdit()) {
          if (encoded !== this.confirmedDraft || comment !== this.confirmedComment) this.draftConflict.set(true);
          return;
        }
        this.draftSessionId = sessionId;
        this.confirmedDraft = encoded;
        this.confirmedComment = comment; this.sessionComment.set(comment);
        this.students.set(rows.map(student => ({ ...student })));
        this.draftConflict.set(false);
        this.saved.set(false);
      });
    });
    effect((onCleanup) => {
      const row = this.attendance.selectedSession();
      const end = Date.parse(row?.endsAtUtc ?? '');
      this.signatureClock.set(Date.now());
      if (!Number.isFinite(end) || end <= Date.now()) return;
      let timer: ReturnType<typeof setTimeout>;
      const refresh = () => {
        const now = Date.now();
        this.signatureClock.set(now);
        // Bound the timer to detect system clock changes without polling every second for months.
        if (now < end) timer = setTimeout(refresh, Math.min(end - now, 60_000));
      };
      timer = setTimeout(refresh, Math.min(Math.max(0, end - Date.now()), 60_000));
      onCleanup(() => clearTimeout(timer));
    });
  }

  readonly isStudent = computed(
    () => this.sessionService.role() === "stagiaire",
  );
  readonly isSecretariat = computed(
    () => this.sessionService.role() === "secretariat",
  );
  readonly canEdit = computed(() => !this.isStudent() &&
    (this.sessionService.session()?.permissions ?? []).some(value =>
      /^(pedagora\.)?attendance\.manage$/i.test(value)));
  readonly visibleStudents = computed(() => {
    const students = this.students();
    if (!this.isStudent()) return students;
    // Backend self-view contract yields at most one attendee. Never substitute another record.
    return students.length === 1 ? [students[0]] : [];
  });

  readonly metrics = computed(() => {
    const students = this.students();
    return {
      present: students.filter((student) => student.status === "present")
        .length,
      late: students.filter((student) => student.status === "late").length,
      absent: students.filter((student) => student.status === "absent").length,
      excused: students.filter((student) => student.status === "excused")
        .length,
      missedHours: this.roundHours(
        students.reduce(
          (sum, student) => sum + this.number(student.missedHours),
          0,
        ),
      ),
    };
  });

  readonly canViewSignatures = computed(() => {
    const permissions = this.sessionService.session()?.permissions ?? [];
    return !this.isStudent() && permissions.some((value) =>
      /^(pedagora\.)?signatures\.view$/i.test(value));
  });

  readonly canRequestSignature = computed(() => {
    const permissions = this.sessionService.session()?.permissions ?? [];
    return this.canEdit() && permissions.some((value) =>
      /^(pedagora\.)?signatures\.request$/i.test(value));
  });

  readonly unsavedChanges = computed(() =>
    JSON.stringify(this.students()) !== JSON.stringify(this.attendance.students()) || this.sessionComment() !== this.attendance.sessionComment());

  readonly canSave = computed(() =>
    this.canEdit() && !!this.session.id && !this.saving() && !this.draftConflict() &&
    !this.sendingSignatures() && !this.attendance.loading() &&
    !this.attendance.loadError() && (this.students().some(s => s.status !== "pending") || this.sessionComment() !== this.attendance.sessionComment()));

  readonly sessionFinishedForSignature = computed(() =>
    attendanceSessionFinished(this.attendance.selectedSession(), this.signatureClock()));

  readonly readyForSignature = computed(() =>
    this.sessionFinishedForSignature() && this.canRequestSignature() && !this.saving() && !this.sendingSignatures() &&
    !this.attendance.loading() && !this.attendance.loadError() &&
    !this.unsavedChanges() && !this.draftConflict() && Boolean(this.session.id));

  readonly signableStudents = computed(() =>
    this.students().filter((student) => Boolean(student.id) &&
      (student.status === 'present' || student.status === 'late') &&
      this.attendance.students().some((row) => row.id === student.id && row.status === student.status) &&
      !this.isRequested(student.id)));

  readonly studentMetrics = computed(() => {
    const student = this.visibleStudents()[0] ?? EMPTY_STUDENT;
    return {
      completed: this.number(student.duration),
      missed: this.number(student.missedHours),
      catchup: this.number(student.catchupHours),
      absences: this.number(student.absences),
    };
  });

  refreshSignatures(): void {
    const id = this.session.id;
    if (id && (this.canViewSignatures() || this.isStudent())) void this.loadSessionHours(id);
    if (id && this.canViewSignatures()) void this.loadSignatureHistory(id);
    if (this.isStudent()) void this.loadMySignatures();
  }

  private signatureContextKey(): string {
    const user = this.sessionService.session();
    return JSON.stringify([user?.userId, user?.organizationId, user?.role, user?.permissions]);
  }

  async loadSessionHours(sessionId: string, generation = this.signatureLoadGeneration): Promise<void> {
    const request = ++this.hoursRequest;
    const self = this.isStudent();
    const context = this.signatureContextKey();
    const current = () => request === this.hoursRequest && generation === this.signatureLoadGeneration &&
      context === this.signatureContextKey() && sessionId === this.session.id && self === this.isStudent() && (self || this.canViewSignatures());
    this.sessionHours.set(null);
    this.hoursError.set(false);
    try {
      const totals = await firstValueFrom(self ? this.signaturesApi.myAttendanceHours(sessionId) : this.signaturesApi.attendanceHours(sessionId));
      if (current() && totals.sessionId === sessionId) this.sessionHours.set(totals);
    } catch {
      if (current()) this.hoursError.set(true);
    }
  }

  hoursFromMinutes(minutes: number): number { return Math.round(minutes / 60 * 100) / 100; }

  isRequested(enrollmentId: string): boolean {
    const totals = this.sessionHours();
    const envelope = this.signatureHistory().find((row) => row.enrollmentId === enrollmentId && (!totals || row.sourceVersion === totals.sheetVersion));
    return envelope?.status === 'pending' || envelope?.status === 'viewed' || envelope?.status === 'signed';
  }

  statusForSignature(enrollmentId: string): string {
    return this.signatureHistory().find((row) => row.enrollmentId === enrollmentId)?.status ?? '';
  }

  async loadSignatureHistory(sessionId: string, generation = this.signatureLoadGeneration): Promise<void> {
    const request = ++this.historyRequest;
    const context = this.signatureContextKey();
    if (!this.canViewSignatures()) {
      if (generation === this.signatureLoadGeneration) this.signatureHistory.set([]);
      return;
    }
    try {
      const rows = await firstValueFrom(this.signaturesApi.attendanceBySession(sessionId));
      if (context === this.signatureContextKey() && request === this.historyRequest && generation === this.signatureLoadGeneration && sessionId === this.session.id && this.canViewSignatures())
        this.signatureHistory.set(Array.isArray(rows) ? rows : []);
    } catch {
      if (context === this.signatureContextKey() && request === this.historyRequest && generation === this.signatureLoadGeneration) {
        this.signatureHistory.set([]);
        this.notifications.error('signatures.errors.load', '/presences');
      }
    }
  }

  async loadMySignatures(generation = this.signatureLoadGeneration): Promise<void> {
    const request = ++this.myRequest;
    const context = this.signatureContextKey();
    try {
      const rows = await firstValueFrom(this.signaturesApi.myAttendance());
      if (context === this.signatureContextKey() && request === this.myRequest && generation === this.signatureLoadGeneration && this.isStudent())
        this.mySignatures.set(Array.isArray(rows) ? rows : []);
    } catch {
      if (context === this.signatureContextKey() && request === this.myRequest && generation === this.signatureLoadGeneration && this.isStudent()) {
        this.mySignatures.set([]);
        this.notifications.error('signatures.errors.load', '/presences');
      }
    }
  }

  toggleSignatureSelection(enrollmentId: string, checked: boolean): void {
    if (!this.readyForSignature() || !this.signableStudents().some((s) => s.id === enrollmentId)) return;
    this.selectedForSignature.update((current) => {
      const next = new Set(current);
      if (checked) next.add(enrollmentId); else next.delete(enrollmentId);
      return next;
    });
  }

  sendSelectedSignatures(): void {
    void this.sendSignature([...this.selectedForSignature()]);
  }

  async sendSignature(enrollmentIds: string[]): Promise<void> {
    if (!this.readyForSignature() || !attendanceSessionFinished(this.attendance.selectedSession(), Date.now())) return;
    const ids = [...new Set(enrollmentIds)].filter((id) =>
      this.signableStudents().some((s) => s.id === id));
    if (!ids.length) return;
    const sessionId = this.session.id;
    const generation = this.signatureLoadGeneration;
    this.sendingSignatures.set(true);
    this.signatureBatchResult.set(null);
    let sent = 0, failed = 0;
    let notFinished = false;
    try {
      for (const enrollmentId of ids) {
        try {
          if (this.session.id !== sessionId || generation !== this.signatureLoadGeneration || !this.canRequestSignature()) break;
          if (!attendanceSessionFinished(this.attendance.selectedSession(), Date.now())) { notFinished = true; break; }
          const draft = await firstValueFrom(this.signaturesApi.createDraft({
            sourceType: 'attendance', sourceId: sessionId, enrollmentId,
          }));
          if (!draft?.id) throw new Error('SIGNATURE_DRAFT_ID_MISSING');
          if (this.session.id !== sessionId || generation !== this.signatureLoadGeneration || !this.canRequestSignature()) break;
          if (!attendanceSessionFinished(this.attendance.selectedSession(), Date.now())) { notFinished = true; break; }
          await firstValueFrom(this.signaturesApi.requestAttendance(draft.id));
          sent++;
        } catch (error) {
          failed++;
          if (apiErrorCode(error) === 'SIGNATURE_ATTENDANCE_SESSION_NOT_FINISHED') { notFinished = true; break; }
        }
      }
      if (generation === this.signatureLoadGeneration && sessionId === this.session.id) {
        this.signatureBatchResult.set({ sent, failed });
        this.selectedForSignature.set(new Set<string>());
        await Promise.all([this.loadSignatureHistory(sessionId, generation), this.loadSessionHours(sessionId, generation)]);
        if (notFinished) this.notifications.error('signatures.attendance.waitUntilFinished', '/presences');
        else if (failed) this.notifications.error('signatures.errors.request', '/presences');
      }
    } finally { this.sendingSignatures.set(false); }
  }

  initials(student: AttendanceStudent) {
    return `${this.text(student.firstName).charAt(0)}${this.text(student.lastName).charAt(0)}`.toUpperCase();
  }

  fullName(student: AttendanceStudent) {
    return `${this.text(student.firstName)} ${this.text(student.lastName)}`.trim();
  }

  setStatus(studentId: string, status: AttendanceStatus) {
    if (!this.canEdit() || this.saving() || this.sendingSignatures() || !studentId) return;
    const expectedHours = this.attendance.expectedHours();
    this.students.update((students) =>
      students.map((student) => {
        if (student.id !== studentId) return student;
        const duration =
          status === "absent" || status === "excused"
            ? 0
            : status === "late"
              ? student.arrival && student.departure
                ? this.durationBetween(student.arrival, student.departure, expectedHours) ?? 0
                : 0
              : expectedHours;
        const missedHours = Math.max(0, expectedHours - duration);
        return {
          ...student,
          status,
          arrival: status === "absent" || status === "excused" || (status === "present" && student.status !== "present") ? "" : student.arrival,
          departure: status === "absent" || status === "excused" || (status === "present" && student.status !== "present") ? "" : student.departure,
          duration: this.roundHours(duration),
          missedHours: this.roundHours(missedHours),
          addToCatchup:
            status !== "excused" &&
            (status === "absent" || status === "late") &&
            missedHours > 0,
        };
      }),
    );
    this.saved.set(false);
  }

  updateField(
    studentId: string,
    field: "arrival" | "departure" | "comment",
    event: Event,
  ) {
    if (!this.canEdit() || this.saving() || this.sendingSignatures() || !studentId) return;
    const value =
      (event.target as HTMLInputElement | HTMLTextAreaElement).value ?? "";
    this.students.update((students) =>
      students.map((student) => {
        if (student.id !== studentId) return student;
        if (field !== "comment" && (student.status === "absent" || student.status === "excused")) return student;
        const updated = { ...student, [field]: value };
        if (
          field === "comment" ||
          updated.status === "absent" ||
          updated.status === "excused"
        )
          return updated;
        const duration = this.durationBetween(
          updated.arrival,
          updated.departure,
          this.attendance.expectedHours(),
        );
        if (duration === null) {
          // An incomplete or reversed clock interval cannot retain stale duration.
          return { ...updated, duration: 0,
            missedHours: this.attendance.expectedHours(), addToCatchup: false };
        }
        const missedHours = Math.max(
          0,
          this.attendance.expectedHours() - duration,
        );
        return {
          ...updated,
          duration: this.roundHours(duration),
          missedHours: this.roundHours(missedHours),
          addToCatchup: updated.status === "late" && missedHours > 0,
        };
      }),
    );
    this.saved.set(false);
  }

  discardConflictingDraft(): void {
    if (!this.draftConflict() || this.saving() || this.attendance.loading() || this.attendance.loadError()) return;
    const rows = this.attendance.students();
    this.confirmedDraft = JSON.stringify(rows);
    this.confirmedComment = this.attendance.sessionComment(); this.sessionComment.set(this.confirmedComment);
    this.students.set(rows.map(student => ({ ...student })));
    this.draftConflict.set(false);
    this.saved.set(false);
  }

  async save() {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.saved.set(false);
    try {
      const success = await this.attendance.save(this.students(), this.auditReason(), this.sessionComment() !== this.attendance.sessionComment() ? this.sessionComment() : undefined);
      this.saved.set(success);
      if (success) {
        this.auditReason.set("");
        this.selectedForSignature.set(new Set<string>());
        if (this.session.id) await Promise.all([this.loadSignatureHistory(this.session.id), this.loadSessionHours(this.session.id)]);
      }
    } finally {
      this.saving.set(false);
    }
  }

  statusClasses(status: AttendanceStatus, active: boolean) {
    if (!active)
      return "border-[#dfe5ec] bg-white text-[#334155] hover:bg-[#f6f8fb]";
    if (status === "present") return "border-[#20a956] bg-[#20a956] text-white";
    if (status === "late") return "border-[#f5a11a] bg-[#f5a11a] text-white";
    if (status === "absent") return "border-[#ed2632] bg-[#ed2632] text-white";
    if (status === "excused") return "border-[#2b66a4] bg-[#2b66a4] text-white";
    return "border-[#dfe5ec] bg-white text-[#334155]";
  }

  statusLabelKey(status: AttendanceStatus) {
    return `attendance.status.${status || "pending"}`;
  }

  private durationBetween(
    arrival: string,
    departure: string,
    maximumHours: number,
  ): number | null {
    const start = this.clockMinutes(arrival);
    const end = this.clockMinutes(departure);
    if (start === null || end === null || end <= start) return null;
    return Math.min((end - start) / 60, Math.max(0, maximumHours));
  }

  private clockMinutes(value: string): number | null {
    if (!/^\d{2}:\d{2}$/.test(value)) return null;
    const [hour, minute] = value.split(":").map(Number);
    if (
      !Number.isFinite(hour) ||
      !Number.isFinite(minute) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59
    )
      return null;
    return hour * 60 + minute;
  }

  private roundHours(value: number): number {
    return Math.round(this.number(value) * 100) / 100;
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }
}
