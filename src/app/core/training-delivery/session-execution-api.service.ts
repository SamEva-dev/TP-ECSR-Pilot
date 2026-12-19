import { Injectable, inject } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";

export type PerformanceLevel = "rework" | "in_progress" | "acquired";
export type PerformanceKind = "lecture" | "presentation" | "practice" | "driving";
export interface ExecutionSessionChoice { id: string; cohortId: string; title: string; type: string; status: string; startsAtUtc: string; endsAtUtc: string; trainerDisplayName?: string | null; startedByName?: string | null; actualStartedAtUtc?: string | null; actualEndedAtUtc?: string | null; endedByName?: string | null; lifecycleReason?: string | null; overtimeSeconds?: number | null; hasActivePerformance?: boolean | null; }
export interface ExecutionCatalogChoice { id: string; code: string; title: string; }
export interface ExecutionAssessment { id: string; competencyId: string; level: PerformanceLevel; comment?: string | null; positive?: string | null; difficulty?: string | null; nextGoal?: string | null; evaluatorName: string; evaluatedAtUtc: string; }
export interface SessionPerformance {
  id: string; enrollmentId?: string | null; performerName: string; kind: PerformanceKind; theme: string;
  topicId?: string | null; topicTitle?: string | null; competencies: ExecutionCatalogChoice[];
  startedByName: string; startedAtUtc: string; endedAtUtc?: string | null; endedByName?: string | null; endedAutomatically?: boolean; observation?: string | null; assessments: ExecutionAssessment[];
}
export interface SessionExecution {
  session: ExecutionSessionChoice; canManage: boolean; canEvaluate: boolean; canStop: boolean; canOpenAttendance?: boolean; canEndLifecycle?: boolean;
  learners: { id: string; name: string }[]; competencies: ExecutionCatalogChoice[]; topics: ExecutionCatalogChoice[];
  performances: SessionPerformance[]; serverNowUtc: string;
}
export interface LearnerPerformanceHistory { session: ExecutionSessionChoice; performance: SessionPerformance; }

@Injectable({providedIn:"root"})
export class SessionExecutionApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBaseUrl}/api/v1/training-sessions/execution`;
  list(cohortId: string): Promise<ExecutionSessionChoice[]> {
    return firstValueFrom(this.http.get<ExecutionSessionChoice[]>(`${this.base}/cohorts/${encodeURIComponent(cohortId)}`));
  }
  get(sessionId: string): Promise<SessionExecution> {
    return firstValueFrom(this.http.get<SessionExecution>(`${this.base}/${encodeURIComponent(sessionId)}`));
  }
  history(enrollmentId: string): Promise<LearnerPerformanceHistory[]> {
    return firstValueFrom(this.http.get<LearnerPerformanceHistory[]>(`${this.base}/history/${encodeURIComponent(enrollmentId)}`));
  }
  begin(sessionId: string, request: {performanceId:string; enrollmentId:string|null; kind:PerformanceKind; theme:string; topicId:string|null; competencyIds:string[]}): Promise<SessionExecution> {
    return firstValueFrom(this.http.post<SessionExecution>(`${this.base}/${encodeURIComponent(sessionId)}/performances`,request));
  }
  end(sessionId:string, performanceId:string, observation:string): Promise<SessionExecution> {
    return firstValueFrom(this.http.post<SessionExecution>(`${this.base}/${encodeURIComponent(sessionId)}/performances/${encodeURIComponent(performanceId)}/end`,{observation}));
  }
  assess(sessionId:string, performanceId:string, request:{assessmentId:string; competencyId:string; level:PerformanceLevel; comment:string; positive?:string; difficulty?:string; nextGoal?:string}): Promise<SessionExecution> {
    return firstValueFrom(this.http.post<SessionExecution>(`${this.base}/${encodeURIComponent(sessionId)}/performances/${encodeURIComponent(performanceId)}/assessments`,request));
  }
}
