import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { OnboardingFeedbackService } from "../../core/administration/onboarding-feedback.service";
import { firstValueFrom } from "rxjs";
import { DocumentApiService } from "../../core/documents/document-api.service";
import type { DocumentTypeDto } from "../../core/documents/document.models";
import { StudentProfileApiService } from "../../core/students/student-profile-api.service";
import { TranslateService } from "../../core/i18n/translate.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { WorkplaceApiStoreService } from "../../core/api-data/workplace-api-store.service";
import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  untracked,
  inject,
  signal,
} from "@angular/core";
import {
  DocumentApiStoreService,
  type DocumentLibraryCategory,
  type DocumentLibraryItem,
  type DocumentLibraryVisibility,
} from "../../core/api-data/document-api-store.service";
import { DomSanitizer, type SafeResourceUrl } from "@angular/platform-browser";
import { previewableTypes } from "../../core/documents/document-preview";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { SessionService } from "../../core/session/session.service";

type PreviewState = { key: string } & (
  { state: "loading" | "unsupported" | "error" } |
  { state: "pdf"; pdf: SafeResourceUrl } |
  { state: "image"; image: string });

@Component({
  selector: "app-documents",
  imports: [TranslatePipe],
  templateUrl: "./documents.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentsComponent {
  readonly onboardingFeedback = inject(OnboardingFeedbackService);
  readonly sessionService = inject(SessionService);
  readonly store = inject(DocumentApiStoreService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly workplace = inject(WorkplaceApiStoreService);
  private readonly policy = inject(AccessPolicyService);
  readonly missingAgreements = computed(() => this.canView() && this.policy.can("internships.view")
    ? this.workplace.periods().filter(p => p.agreementReceived === false && !["cancelled","archived","deleted"].includes(p.status))
    : []);
  private readonly sanitizer = inject(DomSanitizer);
  readonly search = signal("");
  readonly typeFilter = signal("");
  readonly ownerFilter = signal("");
  readonly libraryTypes = computed(() => [...new Set(this.visibleDocuments().map(d => d.source.documentType || ""))]);
  readonly libraryOwners = computed(() => [...new Map(this.visibleDocuments().map(d => [this.ownerKey(d), d])).values()]);
  ownerKey(d: DocumentLibraryItem): string { return JSON.stringify([d.source.ownerType, d.source.ownerId ?? null]); }
  ownerLabel(d: DocumentLibraryItem): string {
    const kind = d.source.ownerType.toLowerCase();
    if (kind === "organization") {
      const id = d.source.ownerId;
      const organization = id ? this.workspace.organizations().find(o => o.apiId === id || o.id === id) : undefined;
      return organization?.name || organization?.shortName || this.translate.instant("doc14.ownerKinds.organization");
    }
    return d.ownerName || this.translate.instant("doc14.ownerKinds." + kind);
  }
  documentTypeLabel(code: string | null | undefined): string {
    if (!code) return this.translate.instant("doc14.legacy");
    const type = this.importTypes().find(t => t.code === code);
    return type ? this.typeLabel(type) : code;
  }
  documentLabel(d: DocumentLibraryItem): string { return d.source.customDocumentType || this.documentTypeLabel(d.source.documentType); }
  setTypeFilter(e: Event): void { this.typeFilter.set((e.target as HTMLSelectElement).value); }
  setOwnerFilter(e: Event): void { this.ownerFilter.set((e.target as HTMLSelectElement).value); }
  canReplace(d: DocumentLibraryItem): boolean { return this.canManageDocument() && !["enrollment", "tutor"].includes(d.source.ownerType.toLowerCase()); }

  readonly category = signal<"all" | DocumentLibraryCategory>("all");
  private readonly selectedDocumentId = signal("");
  private readonly selectedDocumentContext = signal("");
  readonly selectedDocument = computed(() => {
    const scope = this.store.documentContext();
    if (!scope || scope !== this.selectedDocumentContext() || !this.canView()) return null;
    return this.visibleDocuments().find(doc => doc.id === this.selectedDocumentId()) ?? null;
  });

  readonly role = this.sessionService.role;
  readonly contextualDocuments = computed<DocumentLibraryItem[]>(() =>
    this.store.documents(),
  );

  private hasPermission(code: string): boolean {
    const permissions = this.sessionService.session()?.permissions ?? [];
    return permissions.some(value => value === code || value === `pedagora.${code}`);
  }
  readonly canView = computed(() => this.hasPermission("documents.view"));
  private readonly previewKey = computed(() => {
    const doc = this.selectedDocument();
    const version = doc?.source.versions[0];
    return this.canView() && doc && version?.id ? JSON.stringify([this.store.documentContext(), doc.id, version.id, version.sha256, version.sizeBytes, version.blobAvailable, version.securityStatus, version.contentType]) : "";
  });
  private readonly previewState = signal<PreviewState | null>(null);
  readonly preview = computed(() => {
    const value = this.previewState();
    return value?.key === this.previewKey() ? value : null;
  });

  constructor() {
    void this.documentApi.types().then(types => this.importTypes.set(types)).catch(() => {});
    effect((onCleanup) => {
      const key = this.previewKey();
      const doc = untracked(() => this.selectedDocument());
      this.previewState.set(null);
      if (!key || !doc) return;
      const version = doc.source.versions[0];
      if (!previewableTypes.has(version.contentType.toLowerCase())) {
        this.previewState.set({ key, state: "unsupported" });
        return;
      }
      let cancelled = false;
      let url = "";
      onCleanup(() => { cancelled = true; if (url) URL.revokeObjectURL(url); });
      this.previewState.set({ key, state: "loading" });
      void this.store.preview(doc).then(blob => {
        if (cancelled || key !== this.previewKey()) return;
        if (!blob) { this.previewState.set({ key, state: "error" }); return; }
        url = URL.createObjectURL(blob);
        if (blob.type === "application/pdf") {
          this.previewState.set({ key, state: "pdf", pdf: this.sanitizer.bypassSecurityTrustResourceUrl(url) });
        } else {
          this.previewState.set({ key, state: "image", image: url });
        }
      }).catch(() => {
        if (!cancelled && key === this.previewKey()) this.previewState.set({ key, state: "error" });
      });
    });
  }

  private readonly documentApi = inject(DocumentApiService);
  private readonly learnerApi = inject(StudentProfileApiService);
  private readonly translate = inject(TranslateService);
  readonly canImport = computed(() => this.hasPermission("documents.manage") || (this.role() === "stagiaire" && this.canView()));
  readonly canManageDocument = computed(() => this.hasPermission("documents.manage"));
  readonly importOpen = signal(false);
  readonly importTypes = signal<DocumentTypeDto[]>([]);
  readonly importType = signal("");
  readonly customType = signal("");
  readonly importPeriod = signal("");
  readonly importFile = signal<File | null>(null);
  readonly importError = signal(false);
  readonly importLoading = signal(false);
  private importContext = "";
  readonly availableTypes = computed(() => this.importTypes().filter(t => t.code !== "STAGE_AGREEMENT" || this.role() === "stagiaire"));
  typeLabel(t: DocumentTypeDto): string { return this.translate.locale() === "fr" ? t.labelFr : t.labelEn; }
  selectType(event: Event): void { this.importType.set((event.target as HTMLSelectElement).value); this.customType.set(""); this.importPeriod.set(""); }
  selectFile(event: Event): void { this.importFile.set((event.target as HTMLInputElement).files?.[0] ?? null); }
  setCustom(event: Event): void { this.customType.set((event.target as HTMLInputElement).value); }
  setPeriod(event: Event): void { this.importPeriod.set((event.target as HTMLSelectElement).value); }
  readonly importValid = computed(() => !!this.importFile() && this.availableTypes().some(t => t.code === this.importType()) && (this.importType() !== "OTHER" || (!!this.customType().trim() && this.customType().trim().length <= 150)) && (this.importType() !== "STAGE_AGREEMENT" || this.missingAgreements().some(p => p.id === this.importPeriod())));
  closeImport(): void { this.importOpen.set(false); this.importFile.set(null); }
  async submitImport(): Promise<void> {
    const file = this.importFile();
    if (!file || !this.importValid() || this.importLoading() || this.store.mutating() || !this.canImport() || this.onboardingFeedback.blocked() || this.importContext !== this.store.documentContext()) return;
    this.importLoading.set(true); this.importError.set(false);
    try {
      const enrollment = this.role() === "stagiaire" ? (await firstValueFrom(this.learnerApi.self())).enrollmentId : undefined;
      if (this.importContext !== this.store.documentContext() || !this.importOpen()) return;
      if (await this.store.importFile(this.importType(), this.customType(), file, enrollment, this.importPeriod())) this.closeImport();
      else this.importError.set(true);
    } catch { this.importError.set(true); } finally { this.importLoading.set(false); }
  }
  readonly canDeleteDocument = computed(() => this.hasPermission("documents.delete"));

  readonly visibleDocuments = computed(() => {
    const role = this.role();
    if (role === "stagiaire") return this.contextualDocuments();
    if (role === "formateur") {
      return this.contextualDocuments().filter(
        (document) =>
          document.category !== "administrative" || document.visibleToStudent,
      );
    }
    return this.contextualDocuments();
  });

  readonly filteredDocuments = computed(() => {
    const query = this.search().trim().toLowerCase();
    const category = this.category();
    return this.visibleDocuments().filter((doc) => {
      const matchesCategory = category === "all" || doc.category === category;
      const matchesSearch =
        !query ||
        `${doc.title ?? ""} ${doc.author ?? ""} ${doc.fileName ?? ""} ${this.documentLabel(doc)} ${this.ownerLabel(doc)}`
          .toLowerCase()
          .includes(query);
      return matchesCategory && matchesSearch && (!this.typeFilter() || (doc.source.documentType || "__legacy") === this.typeFilter()) && (!this.ownerFilter() || this.ownerKey(doc) === this.ownerFilter());
    });
  });

  readonly categories = computed(() => {
    const docs = this.visibleDocuments();
    const count = (category: DocumentLibraryCategory) =>
      docs.filter((document) => document.category === category).length;
    return [
      {
        key: "all" as const,
        labelKey: "documents.categories.all",
        count: docs.length,
      },
      {
        key: "administrative" as const,
        labelKey: "documents.categories.administrative",
        count: count("administrative"),
      },
      {
        key: "pedagogical" as const,
        labelKey: "documents.categories.pedagogical",
        count: count("pedagogical"),
      },
      {
        key: "evaluation" as const,
        labelKey: "documents.categories.evaluation",
        count: count("evaluation"),
      },
      {
        key: "course" as const,
        labelKey: "documents.categories.course",
        count: count("course"),
      },
      {
        key: "internship" as const,
        labelKey: "documents.categories.internship",
        count: count("internship"),
      },
      {
        key: "student" as const,
        labelKey: "documents.categories.student",
        count: count("student"),
      },
      {
        key: "certification" as const,
        labelKey: "documents.categories.certification",
        count: count("certification"),
      },
      {
        key: "other" as const,
        labelKey: "documents.categories.other",
        count: count("other"),
      },
    ].filter((item) => item.key === "all" || item.count > 0);
  });

  titleKey(): string {
    return this.role() === "stagiaire"
      ? "documents.studentTitle"
      : this.role() === "formateur"
        ? "documents.trainerTitle"
        : "documents.title";
  }

  subtitleKey(): string {
    return this.role() === "stagiaire"
      ? "documents.studentSubtitle"
      : this.role() === "formateur"
        ? "documents.trainerSubtitle"
        : "documents.subtitle";
  }

  setSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement | null)?.value ?? "");
  }

  setCategory(category: "all" | DocumentLibraryCategory): void {
    this.category.set(category);
  }

  categoryLabelKey(category: DocumentLibraryCategory): string {
    return `documents.categories.${category}`;
  }

  visibilityLabelKey(visibility: DocumentLibraryVisibility): string {
    return `documents.visibility.${visibility}`;
  }

  openPreview(doc: DocumentLibraryItem): void {
    const scope = this.store.documentContext();
    if (!scope || !this.canView() || !this.visibleDocuments().some(item => item.id === doc.id)) return;
    this.selectedDocumentContext.set(scope);
    this.selectedDocumentId.set(doc.id);
  }

  closePreview(): void {
    this.selectedDocumentId.set("");
    this.selectedDocumentContext.set("");
  }

  async importDocument(): Promise<void> {
    if (!this.canImport() || this.onboardingFeedback.blocked() || this.importLoading()) return;
    this.importContext = this.store.documentContext();
    this.importType.set(""); this.customType.set(""); this.importPeriod.set(""); this.importFile.set(null); this.importTypes.set([]);
    this.importOpen.set(true); this.importLoading.set(true); this.importError.set(false);
    try { this.importTypes.set(await this.documentApi.types()); } catch { this.importError.set(true); } finally { this.importLoading.set(false); }
  }

  async downloadDocument(doc: DocumentLibraryItem, versionId?: string): Promise<void> {
    if (this.canView() && this.visibleDocuments().some(item => item.id === doc.id)) await this.store.download(doc, versionId);
  }

  async replaceDocument(doc: DocumentLibraryItem): Promise<void> {
    if (!this.canReplace(doc)) return;
    await this.store.replace(doc);
  }

  async deleteDocument(doc: DocumentLibraryItem): Promise<void> {
    if (!this.canDeleteDocument()) return;
    if (await this.store.delete(doc) && this.selectedDocumentId() === doc.id) this.closePreview();
  }

  @HostListener("document:keydown.escape")
  onEscape(): void {
    if (this.selectedDocument()) this.closePreview();
  }
}
