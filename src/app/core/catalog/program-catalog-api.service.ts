import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";
export interface ProgramApiDto {
  id: string;
  key: string;
  code: string;
  name: string;
  familyCode: string;
  category: string;
  icon: string;
  descriptionKey: string;
  durationHours: number;
  status: "active" | "draft" | "inactive";
  enabledModules: string[];
  siteKeys: string[];
  /** Explicit API grant for catalogue visibility without an active site offering. */
  canViewWithoutOffering?: boolean;
  referenceVersion?: string | null;
  responsibleTrainerAuthGateUserId?: string | null;
  responsibleTrainerDisplayName?: string | null;
  responsibleTrainerActive?: boolean;
}

export interface CreateProgramApiRequest {
  familyCode: string;
  code: string;
  name: string;
  descriptionKey: string;
  referenceVersion: string;
  icon: string;
  durationHours: number;
  status: string;
  enabledModules: string[];
  externalKey: string | null;
  responsibleTrainerAuthGateUserId: string | null;
  responsibleTrainerDisplayName: string | null;
}

export interface UpdateProgramApiRequest {
  familyCode: string;
  name: string;
  descriptionKey: string;
  referenceVersion: string;
  icon: string;
  durationHours: number;
  status: string;
  enabledModules: string[];
  responsibleTrainerAuthGateUserId: string | null;
  responsibleTrainerDisplayName: string | null;
}

@Injectable({ providedIn: "root" })
export class ProgramCatalogApiService {
  private readonly http = inject(HttpClient);
  list(organizationId?: string) {
    const q = organizationId
      ? `?organizationId=${encodeURIComponent(organizationId)}`
      : "";
    return firstValueFrom(
      this.http.get<ProgramApiDto[]>(
        `${environment.apiBaseUrl}/api/v1/programs${q}`,
      ),
    );
  }
  create(body: CreateProgramApiRequest) {
    return firstValueFrom(
      this.http.post<ProgramApiDto>(
        `${environment.apiBaseUrl}/api/v1/programs`,
        body,
      ),
    );
  }
  update(id: string, body: UpdateProgramApiRequest) {
    return firstValueFrom(
      this.http.put<ProgramApiDto>(
        `${environment.apiBaseUrl}/api/v1/programs/${id}`,
        body,
      ),
    );
  }
  changeStatus(id: string, status: "active" | "draft" | "inactive") {
    return firstValueFrom(this.http.put<ProgramApiDto>(
      `${environment.apiBaseUrl}/api/v1/programs/${encodeURIComponent(id)}/status`, { status },
    ));
  }
  assignResponsible(id: string, authGateUserId: string) {
    return firstValueFrom(this.http.put<ProgramApiDto>(
      `${environment.apiBaseUrl}/api/v1/programs/${encodeURIComponent(id)}/responsible`,
      { authGateUserId },
    ));
  }
  delete(id: string) {
    return firstValueFrom(
      this.http.delete<void>(`${environment.apiBaseUrl}/api/v1/programs/${encodeURIComponent(id)}`),
    );
  }
  setOffering(programId: string, siteId: string, active: boolean) {
    return firstValueFrom(
      this.http.put(
        `${environment.apiBaseUrl}/api/v1/programs/${programId}/sites/${siteId}/offering`,
        { active },
      ),
    );
  }
}
