import { Injectable, inject } from "@angular/core";
import { HttpClient, HttpParams } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";
import type { DocumentDto, DocumentTypeDto } from "./document.models";

@Injectable({ providedIn: "root" })
export class DocumentApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBaseUrl}/api/v1/documents`;

  types(): Promise<DocumentTypeDto[]> {
    return firstValueFrom(this.http.get<DocumentTypeDto[]>(`${this.base}/types`));
  }

  list(cohortId?: string): Promise<DocumentDto[]> {
    let params = new HttpParams();
    if (cohortId) params = params.set("cohortId", cohortId);
    return firstValueFrom(this.http.get<DocumentDto[]>(this.base, { params }));
  }

  async content(id: string, versionId: string): Promise<Blob> {
    if (!id || !versionId) throw new Error("DOCUMENT_VERSION_MISSING");
    const body = await firstValueFrom(this.http.get(`${this.base}/${encodeURIComponent(id)}/content`, {
      params: new HttpParams().set("versionId", versionId), responseType: "blob",
    }));
    if (!body || !body.size) throw new Error("DOCUMENT_CONTENT_EMPTY");
    return body;
  }

  async download(document: DocumentDto, isCurrent: () => boolean = () => true, versionId = document.versions[0]?.id): Promise<void> {
    const version = document.versions.find(v => v.id === versionId);
    if (!version?.id) throw new Error("DOCUMENT_VERSION_MISSING");
    const body = await this.content(document.id, version.id);
    if (!isCurrent()) return;
    const url = URL.createObjectURL(body);
    try {
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = version?.fileName ?? "";
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async downloadById(id: string, fileName = ""): Promise<void> {
    const response = await firstValueFrom(
      this.http.get(`${this.base}/${encodeURIComponent(id)}/content`, {
        observe: "response",
        responseType: "blob",
      }),
    );
    const body = response.body;
    if (!body) throw new Error("DOCUMENT_CONTENT_EMPTY");
    const url = URL.createObjectURL(body);
    try {
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = fileName ?? "";
      anchor.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  uploadStageAgreement(periodId: string, file: File): Promise<DocumentDto> {
    const form = new FormData();
    form.append("file", file);
    return firstValueFrom(this.http.post<DocumentDto>(`${this.base}/stage-agreements/${encodeURIComponent(periodId)}`, form));
  }

  upload(form: FormData): Promise<DocumentDto> {
    return firstValueFrom(this.http.post<DocumentDto>(this.base, form));
  }

  replace(id: string, form: FormData): Promise<DocumentDto> {
    return firstValueFrom(
      this.http.post<DocumentDto>(
        `${this.base}/${encodeURIComponent(id)}/versions`,
        form,
      ),
    );
  }

  delete(id: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(`${this.base}/${encodeURIComponent(id)}`),
    );
  }
}
