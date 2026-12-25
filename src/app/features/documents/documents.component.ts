import { OnboardingFeedbackService } from "../../core/administration/onboarding-feedback.service";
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
  private readonly workplace = inject(WorkplaceApiStoreService);
  private readonly policy = inject(AccessPolicyService);
  readonly missingAgreements = computed(() => this.canView() && this.policy.can("internships.view")
    ? this.workplace.periods().filter(p => p.agreementReceived === false && !["cancelled","archived","deleted"].includes(p.status))
    : []);
  private readonly sanitizer = inject(DomSanitizer);
  readonly search = signal("");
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

  readonly canImport = computed(() => this.hasPermission("documents.manage"));
  readonly canManageDocument = this.canImport;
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
        `${doc.title ?? ""} ${doc.author ?? ""} ${doc.fileName ?? ""}`
          .toLowerCase()
          .includes(query);
      return matchesCategory && matchesSearch;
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
    if (this.canImport() && !this.onboardingFeedback.blocked()) await this.store.importFile();
  }

  async downloadDocument(doc: DocumentLibraryItem, versionId?: string): Promise<void> {
    if (this.canView() && this.visibleDocuments().some(item => item.id === doc.id)) await this.store.download(doc, versionId);
  }

  async replaceDocument(doc: DocumentLibraryItem): Promise<void> {
    if (!this.canManageDocument()) return;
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
