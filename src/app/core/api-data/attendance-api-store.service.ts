import { SessionService } from "../session/session.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import type { AttendanceStudent } from "../models/attendance.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import {
  TrainingDeliveryApiService,
  type AttendanceEntryApi,
  type AttendanceSheetApi,
  type TrainingSessionApi,
} from "../training-delivery/training-delivery-api.service";
import { apiErrorCode } from "../errors/api-error-code";
import { PARIS_ZONE, parisInstant } from "../training-delivery/paris-time";
import { TranslateService } from "../i18n/translate.service";
import { TrainingSessionApiStoreService } from "./training-session-api-store.service";

export interface AttendanceSessionView {
  id: string;
  date: string;
  start: string;
  end: string;
  promotion: string;
  title: string;
  trainer: string;
}

const EMPTY_SESSION: AttendanceSessionView = {
  id: "",
  date: "",
  start: "",
  end: "",
  promotion: "",
  title: "",
  trainer: "",
};

@Injectable({ providedIn: "root" })
export class AttendanceApiStoreService {
  private readonly api = inject(TrainingDeliveryApiService);
  private readonly sessions = inject(TrainingSessionApiStoreService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);
  private readonly translate = inject(TranslateService);

  private readonly actor = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly directSession = signal<{key:string; row:TrainingSessionApi}|null>(null);
  private directGeneration = 0;
  private directKey(): string {
    return JSON.stringify([this.requestedSessionId(),this.actor.session()?.userId,this.actor.session()?.organizationId,
      this.actor.session()?.permissions,this.workspace.selection(),this.workspace.contextCohorts().map(c=>c.apiId)]);
  }
  private readonly requestedSessionId = signal<string | null>(null);
  private readonly sheetSignal = signal<AttendanceSheetApi | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly saveValidation = signal<{ key: string; enrollmentId: string } | null>(null);
  private generation = 0;
  private request = 0;
  private activeSessionId = "";
  private saving = false;

  readonly availableSessions = computed<TrainingSessionApi[]>(() =>
    [...new Map([...this.sessions.apiSessions(), ...(this.directSession()?.key === this.directKey() ? [this.directSession()!.row] : [])]
      .filter(row => row?.status !== "cancelled" && Boolean(row?.id)).map(row=>[row.id,row])).values()]);

  readonly selectedSession = computed<TrainingSessionApi | null>(() =>
    this.pickSession(this.availableSessions()),
  );

  readonly session = computed<AttendanceSessionView>(() => {
    // Read locale so the date is recomputed after a language switch.
    const locale = this.translate.locale();
    const row = this.selectedSession();
    if (!row) return EMPTY_SESSION;
    return {
      id: this.text(row.id),
      date: this.longLocalDate(row.startsAtUtc, locale),
      start: this.localTime(row.startsAtUtc),
      end: this.localTime(row.endsAtUtc),
      promotion: this.text(this.sessions.cohortName(row.cohortId)),
      title: this.text(row.title),
      trainer: this.text(row.trainerDisplayName),
    };
  });

  readonly expectedHours = computed(() =>
    this.minutesToHours(this.number(this.sheetSignal()?.expectedMinutes)),
  );

  readonly sessionComment = computed(()=>this.text(this.sheetSignal()?.sessionComment));
  readonly students = computed<AttendanceStudent[]>(() =>
    (this.sheetSignal()?.entries ?? []).map((entry) => this.mapEntry(entry)),
  );

  constructor() {
    effect(()=>{
      const key=this.directKey(), id=this.requestedSessionId(), actor=this.actor.session();
      const scopedIds=this.workspace.contextCohorts().map(c=>c.apiId);
      const ready=this.workspace.remoteWorkspaceLoaded();
      const exists=this.sessions.apiSessions().some(row=>row.id===id);
      const generation=++this.directGeneration;
      if(untracked(()=>this.directSession()?.key)!==key || exists)this.directSession.set(null);
      if(!id || !actor?.userId || !ready || exists || actor.role==="stagiaire")return;
      // A shared session need not be in the trainer's personal planning feed.
      void this.api.get(id).then(row=>{
        if(generation===this.directGeneration && key===this.directKey() && row.id===id &&
           row.organizationId===actor.organizationId && scopedIds.includes(row.cohortId) && row.status!=="cancelled")
          this.directSession.set({key,row});
      }).catch(()=>undefined);
    });
    effect(() => {
      const sessionId = this.selectedSession()?.id ?? "";
      const generation = ++this.generation;
      ++this.request;
      if (sessionId !== this.activeSessionId) {
        this.activeSessionId = sessionId;
        this.sheetSignal.set(null);
        this.saveValidation.set(null);
        this.loadError.set(false);
      }
      if (sessionId) void this.load(sessionId, generation);
      else this.loading.set(false);
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !/^pedagora\.training\.attendance\./.test(event.typeKey))
        return;
      untracked(() => {
        const sessionId = this.selectedSession()?.id ?? "";
        if (sessionId) void this.load(sessionId, this.generation, false);
      });
    });
  }

  setRequestedSessionId(id: string | null): void {
    this.requestedSessionId.set(id?.trim() || null);
  }

  async reload(): Promise<boolean> {
    const sessionId = this.selectedSession()?.id ?? "";
    if (!sessionId) {
      ++this.request;
      this.sheetSignal.set(null);
      this.loading.set(false);
      return true;
    }
    return this.load(sessionId, this.generation);
  }

  async save(students: AttendanceStudent[], auditReason = "", sessionComment?: string): Promise<boolean> {
    if (this.saving || this.loading() || this.loadError()) return false;
    const row = this.selectedSession();
    if (!row?.id) {
      this.notifications.error("attendance.real.saveFailed", "/presences");
      return false;
    }

    const localDate = this.localIsoDate(row.startsAtUtc);
    if (!localDate) {
      this.notifications.error("attendance.real.saveFailed", "/presences");
      return false;
    }

    this.saving = true;
    const generation = this.generation;
    this.saveValidation.set(null);
    let failingEnrollmentId = "";
    try {
      // Reject inconsistent local drafts before issuing any HTTP request.
      // The domain remains authoritative and validates session bounds/eligibility.
      const expectedMinutes = Math.round(this.number(this.sheetSignal()?.expectedMinutes));
      if (expectedMinutes <= 0 || !Array.isArray(students))
        throw new Error("ATTENDANCE_SESSION_INVALID");
      const eligible = new Set((this.sheetSignal()?.entries ?? []).map(entry => this.text(entry.enrollmentId)));
      const selected = students.filter(student => student.status !== "pending");
      if (selected.some(student => !student.id || !eligible.has(student.id)) ||
          new Set(selected.map(student => student.id)).size !== selected.length)
        throw new Error("ATTENDANCE_ENROLLMENT_INVALID");
      const entries = students
        .filter((student) => student.status !== "pending")
        .map((student) => {
          failingEnrollmentId = student.id;
          const arrivalAtUtc = student.arrival
            ? parisInstant(localDate, student.arrival)
            : null;
          const departureAtUtc = student.departure
            ? parisInstant(this.localIsoDate(row.endsAtUtc) || localDate, student.departure)
            : null;
          if (
            (student.arrival && !arrivalAtUtc) ||
            (student.departure && !departureAtUtc)
          ) {
            throw new Error("ATTENDANCE_TIME_INVALID");
          }
          if (Boolean(arrivalAtUtc) !== Boolean(departureAtUtc)) {
            throw new Error("ATTENDANCE_TIME_PAIR_REQUIRED");
          }
          if (student.status === "late" && !arrivalAtUtc)
            throw new Error("ATTENDANCE_LATE_TIMES_REQUIRED");
          const absent = student.status === "absent" || student.status === "excused";
          if (student.comment.length > 1000 ||
              (absent && (arrivalAtUtc || departureAtUtc)) ||
              (student.status === "late" && (!arrivalAtUtc || !departureAtUtc)))
            throw new Error("ATTENDANCE_ENTRY_INVALID");
          if (arrivalAtUtc && departureAtUtc &&
              (Date.parse(arrivalAtUtc) < Date.parse(row.startsAtUtc) || Date.parse(departureAtUtc) > Date.parse(row.endsAtUtc)))
            throw new Error("ATTENDANCE_OUTSIDE_SESSION");
          if (student.status === "late" && arrivalAtUtc && Date.parse(arrivalAtUtc) <= Date.parse(row.startsAtUtc))
            throw new Error("ATTENDANCE_LATE_ARRIVAL_INVALID");
          const minutesFromClock = arrivalAtUtc && departureAtUtc
            ? Math.round((new Date(departureAtUtc).getTime() - new Date(arrivalAtUtc).getTime()) / 60000)
            : null;
          const resolvedMinutes = absent ? 0 : minutesFromClock ?? Math.round(this.number(student.duration) * 60);
          if (!Number.isFinite(resolvedMinutes) || resolvedMinutes < 0 ||
              resolvedMinutes > expectedMinutes || (!absent && resolvedMinutes === 0))
            throw new Error("ATTENDANCE_DURATION_INVALID");
          if (minutesFromClock !== null && (minutesFromClock <= 0 || minutesFromClock > expectedMinutes))
            throw new Error("ATTENDANCE_TIME_RANGE_INVALID");
          return {
            enrollmentId: this.text(student.id),
            status: student.status as "present" | "late" | "absent" | "excused",
            arrivalAtUtc: absent ? null : arrivalAtUtc,
            departureAtUtc: absent ? null : departureAtUtc,
            presentMinutes: resolvedMinutes,
            addToCatchup: student.status !== "excused" &&
              Boolean(student.addToCatchup) && resolvedMinutes < expectedMinutes,
            comment: this.nullableText(student.comment),
          };
        });

      if (!entries.length && sessionComment === undefined) {
        this.notifications.error("attendance.real.saveFailed", "/presences");
        return false;
      }
      failingEnrollmentId = "";
      const saved = await this.api.saveAttendance(row.id, { entries, auditReason: auditReason.trim() || undefined, sessionComment, updateSessionComment: sessionComment !== undefined });
      // A late response from another session must never overwrite the active one.
      if (generation !== this.generation || row.id !== (this.selectedSession()?.id ?? ""))
        return false;
      if (saved?.sessionId !== row.id) throw new Error("ATTENDANCE_SESSION_INVALID");
      ++this.request;
      this.sheetSignal.set(this.normalizeSheet(saved));
      this.loadError.set(false);
      // Always re-read canonical server state so dependent metrics and realtime views
      // never depend on client-side approximations or partial response fields.
      return await this.load(row.id, generation, false);
    } catch (error) {
      if (generation === this.generation && row.id === this.selectedSession()?.id) {
        const code = apiErrorCode(error) || (error instanceof Error ? error.message : "");
        const known = ["ATTENDANCE_TIME_INVALID", "ATTENDANCE_TIME_PAIR_REQUIRED", "ATTENDANCE_LATE_TIMES_REQUIRED", "ATTENDANCE_ENTRY_INVALID", "ATTENDANCE_DURATION_INVALID", "ATTENDANCE_TIME_RANGE_INVALID", "ATTENDANCE_OUTSIDE_SESSION", "ATTENDANCE_LATE_ARRIVAL_INVALID", "ATTENDANCE_ENROLLMENT_INVALID", "ATTENDANCE_SESSION_INVALID", "ATTENDANCE_PRESENT_MINUTES_INVALID", "ATTENDANCE_DURATION_MISMATCH", "ATTENDANCE_ABSENCE_TIME_INVALID", "ATTENDANCE_COMMENT_TOO_LONG", "AUDIT_REASON_REQUIRED", "AUDIT_REASON_TOO_LONG"];
        const key = known.includes(code) ? `productionQa.attendance.${code}` : "attendance.real.saveFailed";
        this.saveValidation.set({ key, enrollmentId: failingEnrollmentId });
        this.notifications.error(key, "/presences");
      }
      return false;
    } finally {
      this.saving = false;
    }
  }

  private async load(
    sessionId: string,
    generation: number,
    notify = true,
  ): Promise<boolean> {
    const request = ++this.request;
    this.loading.set(true);
    try {
      const sheet = await this.api.getAttendance(sessionId);
      if (
        generation !== this.generation || request !== this.request ||
        sessionId !== (this.selectedSession()?.id ?? "")
      )
        return false;
      if (sheet?.sessionId !== sessionId) throw new Error("ATTENDANCE_SESSION_INVALID");
      this.sheetSignal.set(this.normalizeSheet(sheet));
      this.loadError.set(false);
      return true;
    } catch {
      if (
        generation === this.generation && request === this.request &&
        sessionId === (this.selectedSession()?.id ?? "")
      ) {
        this.sheetSignal.set(null);
        this.loadError.set(true);
        if (notify)
          this.notifications.error("attendance.real.failed", "/presences");
      }
      return false;
    } finally {
      if (generation === this.generation && request === this.request) this.loading.set(false);
    }
  }

  private pickSession(rows: TrainingSessionApi[]): TrainingSessionApi | null {
    const requested = this.requestedSessionId();
    if (requested) {
      // A missing or unauthorized session must never fall back to another session.
      return (Array.isArray(rows) ? rows : []).find(
        row => row.id === requested && row.status !== "cancelled",
      ) ?? null;
    }
    // No implicit selection: a missing sessionId must NEVER route an edit to
    // whichever past session happens to sort first.
    return null;

  }

  private normalizeSheet(
    sheet: AttendanceSheetApi | null | undefined,
  ): AttendanceSheetApi {
    return {
      sessionComment: this.nullableText(sheet?.sessionComment),
      id: this.text(sheet?.id),
      sessionId: this.text(sheet?.sessionId),
      cohortId: this.text(sheet?.cohortId),
      expectedMinutes: this.number(sheet?.expectedMinutes),
      presentCount: this.number(sheet?.presentCount),
      lateCount: this.number(sheet?.lateCount),
      absentCount: this.number(sheet?.absentCount),
      excusedCount: this.number(sheet?.excusedCount),
      totalMissedMinutes: this.number(sheet?.totalMissedMinutes),
      entries: Array.isArray(sheet?.entries)
        ? sheet!.entries.map((entry) => ({
            enrollmentId: this.text(entry?.enrollmentId),
            learnerProfileId: this.text(entry?.learnerProfileId),
            personId: this.text(entry?.personId),
            firstName: this.text(entry?.firstName),
            lastName: this.text(entry?.lastName),
            displayName: this.text(entry?.displayName),
            status: this.attendanceStatus(entry?.status),
            arrivalAtUtc: this.nullableText(entry?.arrivalAtUtc),
            departureAtUtc: this.nullableText(entry?.departureAtUtc),
            expectedMinutes: this.number(entry?.expectedMinutes),
            presentMinutes: this.number(entry?.presentMinutes),
            missedMinutes: this.number(entry?.missedMinutes),
            catchupMinutes: this.number(entry?.catchupMinutes),
            addToCatchup: Boolean(entry?.addToCatchup),
            comment: this.nullableText(entry?.comment),
          }))
        : [],
    };
  }

  private mapEntry(entry: AttendanceEntryApi): AttendanceStudent {
    return {
      id: this.text(entry.enrollmentId),
      firstName: this.text(entry.firstName),
      lastName: this.text(entry.lastName),
      catchupHours: this.minutesToHours(entry.catchupMinutes),
      absences: 0,
      status: this.attendanceStatus(entry.status),
      arrival: this.localTime(entry.arrivalAtUtc),
      departure: this.localTime(entry.departureAtUtc),
      duration: this.minutesToHours(entry.presentMinutes),
      comment: this.text(entry.comment),
      missedHours: this.minutesToHours(entry.missedMinutes),
      addToCatchup: Boolean(entry.addToCatchup),
    };
  }

  private attendanceStatus(value: unknown): AttendanceStudent["status"] {
    return value === "present" ||
      value === "late" ||
      value === "absent" ||
      value === "excused"
      ? value
      : "pending";
  }

  private longLocalDate(value: unknown, locale: "fr" | "en"): string {
    const date = this.date(value);
    if (!date) return "";
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", {
      timeZone: PARIS_ZONE,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  }

  private localIsoDate(value: unknown): string {
    const date = this.date(value);
    if (!date) return "";
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: PARIS_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .formatToParts(date)
        .map((part) => [part.type, part.value]),
    );
    return `${parts["year"] ?? ""}-${parts["month"] ?? ""}-${parts["day"] ?? ""}`;
  }

  private localTime(value: unknown): string {
    const date = this.date(value);
    if (!date) return "";
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: PARIS_ZONE,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }

  private date(value: unknown): Date | null {
    if (typeof value !== "string" || !value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private time(value: unknown): number {
    return this.date(value)?.getTime() ?? Number.POSITIVE_INFINITY;
  }

  private minutesToHours(value: unknown): number {
    return Math.round((this.number(value) / 60) * 100) / 100;
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private nullableText(value: unknown): string | null {
    const text = this.text(value).trim();
    return text || null;
  }
}
