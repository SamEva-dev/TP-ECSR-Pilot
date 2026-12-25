import { DatePipe } from "@angular/common";
import { OnboardingFeedbackService } from "../../core/administration/onboarding-feedback.service";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { DrivingModuleAvailabilityService } from "../../core/access/driving-module-availability.service";
import { StatisticsModuleAvailabilityService } from "../../core/access/statistics-module-availability.service";
import { validBrandColor } from "../../core/branding/branding-api.service";
import { apiErrorCode } from "../../core/errors/api-error-code";
import { firstValueFrom } from "rxjs";
import { TranslateService } from "../../core/i18n/translate.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { ApplicationNotificationService } from "../../core/notifications/application-notification.service";
import { ReportingApiService } from "../../core/reporting/reporting-api.service";
import { ReferentialApiStoreService } from "../../core/api-data/referential-api-store.service";
import { LearningApiService } from "../../core/learning/learning-api.service";
import { AuditJournalComponent } from "../../shared/audit/audit-journal.component";
import {
  OrganizationAdministrationApiService,
  type OrganizationAdministrationDto,
  type OrganizationOnboardingStatus,
  type UpdateOrganizationAdministrationRequest,
} from "../../core/administration/organization-administration-api.service";
import { identityErrorKeys, missingIdentityFields, requiredForSave, type IdentityField, type ProfileField, countryCodes, profileFormatErrors, profileFieldForError, completeIdentity, registryRequired, missingRegistryFields, registryRequiredKeys, registryDisplayStatus, type RegistryField } from "../../core/administration/organization-profile-validation";
import { SerializedSaveQueue } from "../../core/administration/serialized-save-queue";
import type {
  OrganizationAdminProfile,
  OrganizationBrandingSettings,
  OrganizationModuleSetting,
  OrganizationPreference,
} from "../../core/models/organization-administration.models";

const EMPTY_PROFILE: OrganizationAdminProfile = {
  legalName: "",
  shortName: "",
  code: "",
  siret: "",
  trainingDeclarationNumber: "",
  address: "",
  postalCode: "",
  city: "",
  country: "",
  email: "",
  phone: "",
  website: "",
  managerName: "",
};
const EMPTY_BRANDING: OrganizationBrandingSettings = {
  primaryColor: "#1456A0",
  secondaryColor: "#F59E0B",
  loginTagline: "",
  logoLabel: "",
  whiteLabel: false,
  allowSiteOverrides: false,
};
const MODULE_META: Omit<OrganizationModuleSetting, "enabled">[] = [
  {
    id: "planning",
    icon: "ph-calendar-dots",
    labelKey: "organizationAdmin.modules.items.planning.title",
    descriptionKey: "organizationAdmin.modules.items.planning.description",
  },
  {
    id: "attendance",
    icon: "ph-clipboard-text",
    labelKey: "organizationAdmin.modules.items.attendance.title",
    descriptionKey: "organizationAdmin.modules.items.attendance.description",
  },
  {
    id: "sessions",
    icon: "ph-list-bullets",
    labelKey: "organizationAdmin.modules.items.sessions.title",
    descriptionKey: "organizationAdmin.modules.items.sessions.description",
  },
  {
    id: "driving",
    icon: "ph-car",
    labelKey: "organizationAdmin.modules.items.driving.title",
    descriptionKey: "organizationAdmin.modules.items.driving.description",
  },
  {
    id: "plateau",
    icon: "ph-traffic-cone",
    labelKey: "organizationAdmin.modules.items.plateau.title",
    descriptionKey: "organizationAdmin.modules.items.plateau.description",
  },
  {
    id: "sheets",
    icon: "ph-presentation-chart",
    labelKey: "organizationAdmin.modules.items.sheets.title",
    descriptionKey: "organizationAdmin.modules.items.sheets.description",
  },
  {
    id: "skills",
    icon: "ph-target",
    labelKey: "organizationAdmin.modules.items.skills.title",
    descriptionKey: "organizationAdmin.modules.items.skills.description",
  },
  {
    id: "internships",
    icon: "ph-briefcase",
    labelKey: "organizationAdmin.modules.items.internships.title",
    descriptionKey: "organizationAdmin.modules.items.internships.description",
  },
  {
    id: "documents",
    icon: "ph-folder-open",
    labelKey: "organizationAdmin.modules.items.documents.title",
    descriptionKey: "organizationAdmin.modules.items.documents.description",
  },
  {
    id: "certification",
    icon: "ph-certificate",
    labelKey: "organizationAdmin.modules.items.certification.title",
    descriptionKey: "organizationAdmin.modules.items.certification.description",
  },
  {
    id: "statistics",
    icon: "ph-chart-line-up",
    labelKey: "organizationAdmin.modules.items.statistics.title",
    descriptionKey: "organizationAdmin.modules.items.statistics.description",
  },
];
const PREF_META: Omit<OrganizationPreference, "enabled">[] = [
  {
    id: "absenceAlerts",
    icon: "ph-warning",
    labelKey: "organizationAdmin.settings.items.absenceAlerts.title",
    descriptionKey:
      "organizationAdmin.settings.items.absenceAlerts.description",
  },
  {
    id: "certificationAlerts",
    icon: "ph-certificate",
    labelKey: "organizationAdmin.settings.items.certificationAlerts.title",
    descriptionKey:
      "organizationAdmin.settings.items.certificationAlerts.description",
  },
  {
    id: "weeklyDigest",
    icon: "ph-envelope-simple",
    labelKey: "organizationAdmin.settings.items.weeklyDigest.title",
    descriptionKey: "organizationAdmin.settings.items.weeklyDigest.description",
  },
  {
    id: "autoArchive",
    icon: "ph-archive",
    labelKey: "organizationAdmin.settings.items.autoArchive.title",
    descriptionKey: "organizationAdmin.settings.items.autoArchive.description",
  },
  {
    id: "strictAudit",
    icon: "ph-shield-check",
    labelKey: "organizationAdmin.settings.items.strictAudit.title",
    descriptionKey: "organizationAdmin.settings.items.strictAudit.description",
  },
];

@Component({
  selector: "app-administration",
  imports: [DatePipe, RouterLink, TranslatePipe, AuditJournalComponent],
  templateUrl: "./administration.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdministrationComponent {
  readonly workspace = inject(WorkspaceContextService);
  private readonly api = inject(OrganizationAdministrationApiService);
  private readonly statisticsAvailability = inject(StatisticsModuleAvailabilityService);
  private readonly drivingAvailability = inject(DrivingModuleAvailabilityService);
  private readonly reporting = inject(ReportingApiService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly referentials = inject(ReferentialApiStoreService);
  private readonly learning = inject(LearningApiService);

  readonly profile = signal<OrganizationAdminProfile>({ ...EMPTY_PROFILE });
  readonly branding = signal<OrganizationBrandingSettings>({
    ...EMPTY_BRANDING,
  });
  readonly modules = signal<OrganizationModuleSetting[]>(
    MODULE_META.map((x) => ({ ...x, enabled: false })),
  );
  readonly preferences = signal<OrganizationPreference[]>(
    PREF_META.map((x) => ({ ...x, enabled: false })),
  );
  readonly onboardingStatus = signal<OrganizationOnboardingStatus | null>(null);
  private readonly persistedIdentity = signal<OrganizationAdministrationDto | null>(null);
  readonly profileRequired = computed(() => this.onboardingStatus()?.requireCompleteProfile ?? true);
  readonly missingIdentity = computed(() => missingIdentityFields(this.profile(), this.persistedIdentity(), this.profileRequired()));
  identityRequired(field: IdentityField): boolean {
    return field === "legalName" || this.profileRequired();
  }
  identityRequiredForSave(field: IdentityField): boolean {
    return requiredForSave(field, this.persistedIdentity(), this.profileRequired());
  }
  private readonly translate = inject(TranslateService);
  readonly countrySearch = signal("");
  readonly countryOptions = computed(() => {
    const names = new Intl.DisplayNames([this.translate.locale()], { type: "region" });
    const query = this.countrySearch().trim().toLocaleLowerCase();
    const selected = this.profile().country;
    return countryCodes.map(code => ({ code, name: names.of(code) ?? code }))
      .filter(x => x.code === selected || !query || `${x.name} ${x.code}`.toLocaleLowerCase().includes(query))
      .sort((a,b) => a.name.localeCompare(b.name));
  });
  readonly formatErrors = computed(() => profileFormatErrors(this.profile()));
  readonly hasFormatErrors = computed(() => Object.keys(this.formatErrors()).length > 0);
  readonly missingRegistries = computed(() => missingRegistryFields(this.profile(), this.onboardingStatus()));
  registryIsRequired(field: RegistryField): boolean { return registryRequired(field, this.onboardingStatus()); }
  readonly identitySaveBlocked = computed(() => !this.onboardingStatus() || this.checkingRegistries() || this.missingIdentity().length > 0 || this.hasFormatErrors() || (completeIdentity(this.persistedIdentity()) && this.missingRegistries().length > 0));
  readonly registryVerificationBlocked = computed(() => !this.onboardingStatus() || this.checkingRegistries() || this.missingIdentity().length > 0 || this.hasFormatErrors() || this.missingRegistries().length > 0);
  registryStatusLabel(field: RegistryField): string {
    const status = this.onboardingStatus();
    const profile = this.profile();
    const persisted = this.persistedIdentity();
    const commonChanged = profile.country !== persisted?.country || profile.legalName !== persisted?.legalName;
    const dependencyChanged = commonChanged || (field === "trainingDeclarationNumber" && profile.siret !== persisted?.siret);
    const required = field === "siret" ? !!status?.requireSiretVerification : !!status?.requireTrainingDeclarationVerification;
    return "organizationSetup.registryStatus." + registryDisplayStatus(required, profile[field], persisted?.[field], (field === "siret" ? status?.siretStatus : status?.ndaStatus) ?? "NotChecked", !!this.formatErrors()[field], this.checkingRegistries(), dependencyChanged);
  }
  readonly serverFieldErrors = signal<Partial<Record<ProfileField, string>>>({});
  readonly saveError = signal("");
  identityError(field: ProfileField): boolean { return !!this.fieldErrorCode(field); }
  private fieldErrorCode(field: ProfileField): string | undefined {
    if (this.missingRegistries().includes(field as RegistryField)) return registryRequiredKeys[field as RegistryField];
    return this.missingIdentity().includes(field as IdentityField) ? identityErrorKeys[field as IdentityField] : this.formatErrors()[field] ?? this.serverFieldErrors()[field];
  }
  identityErrorKey(field: ProfileField): string { return `backendErrors.${this.fieldErrorCode(field) ?? identityErrorKeys[field as IdentityField]}`; }
  readonly checkingRegistries = signal(false);
  readonly onboardingStatusError = signal(false);
  private readonly onboardingFeedback = inject(OnboardingFeedbackService);
  private onboardingSequence = 0;
  private async refreshOnboarding(id: string): Promise<void> {
    const seq = ++this.onboardingSequence;
    this.onboardingStatus.set(null);
    this.onboardingStatusError.set(false);
    try {
      const status = await firstValueFrom(this.api.onboardingStatus(id));
      if (seq === this.onboardingSequence && this.workspace.organization()?.apiId === id && status.organizationId === id)
        { this.onboardingStatus.set(status); this.onboardingFeedback.refresh(); }
    } catch {
      if (seq === this.onboardingSequence && this.workspace.organization()?.apiId === id) this.onboardingStatusError.set(true);
    }
  }
  async verifyOrganizationRegistries(): Promise<void> {
    const id = this.workspace.organization()?.apiId;
    if (!id || this.registryVerificationBlocked()) return;
    const verificationRevision = this.editRevision;
    const requirements = this.onboardingStatus();
    this.checkingRegistries.set(true);
    try {
      // Persist current identifiers before verifying, then use the server revision.
      if (!await this.persist("organizationAdmin.api.saveError")) return;
      await this.saveQueue.enqueue(async () => {
        const dto = this.lastDto;
        if (!dto || dto.organizationId !== id || this.workspace.organization()?.apiId !== id || this.editRevision !== verificationRevision || missingRegistryFields(dto, requirements).length) return false;
        await firstValueFrom(this.api.verifyRegistries(id, dto.version));
        if (this.workspace.organization()?.apiId === id) {
          const updated = await firstValueFrom(this.api.get(id));
          if (this.workspace.organization()?.apiId === id && updated.organizationId === id) {
            this.lastDto = updated;
            this.persistedIdentity.set(updated);
          }
          await this.refreshOnboarding(id);
        }
        return true;
      });
    } catch (error: unknown) {
      if (this.workspace.organization()?.apiId === id) {
        const code = apiErrorCode(error);
        const field = profileFieldForError(code);
        if (this.editRevision === verificationRevision) {
          if (field) this.serverFieldErrors.set({ [field]: code });
          this.saveError.set(field ? "organizationAdmin.api.profileInvalid" : "organizationSetup.registryError");
        }
        this.notifications.error(field ? `backendErrors.${code}` : "organizationSetup.registryError", "/administration");
      }
    } finally { this.checkingRegistries.set(false); }
  }
  readonly saved = signal(false);
  readonly brandingSaved = signal(false);
  readonly activeSettingsTab = signal<"general" | "notifications" | "security">(
    "general",
  );
  readonly remoteWorkPolicy = signal({
    enabled: false,
    approvalRequired: false,
    maxDaysPerWeek: 0,
    halfDayAllowed: false,
    endOfDayReport: false,
  });
  readonly remoteWorkSaved = signal(false);
  readonly generalSettings = signal({
    language: "",
    timezone: "",
    dateFormat: "",
    academicYear: "",
  });
  readonly academicYearOptions = (() => {
    const now = new Date();
    const startYear =
      now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    return [
      `${startYear}–${startYear + 1}`,
      `${startYear + 1}–${startYear + 2}`,
    ] as const;
  })();
  readonly metrics = signal({
    users: 0,
    trainers: 0,
    students: 0,
    activeCohorts: 0,
  });
  private lastDto: OrganizationAdministrationDto | null = null;
  private loadSequence = 0;
  private editRevision = 0;
  private readonly saveQueue = new SerializedSaveQueue();
  private conflictOrganizationId = "";

  readonly sites = computed(() => {
    const level = this.workspace.activeLevel();
    if (level === "organization") return this.workspace.sites() ?? [];
    const site = this.workspace.site();
    return site ? [site] : [];
  });
  readonly programs = computed(() => {
    const level = this.workspace.activeLevel();
    if (level === "program" || level === "cohort") return this.workspace.program() ? [this.workspace.program()] : [];
    const byId = new Map<string, any>();
    for (const site of this.sites())
      for (const program of this.workspace.sitePrograms(site.id)) byId.set(program.id, program);
    return [...byId.values()];
  });
  readonly cohorts = computed(() => {
    const level = this.workspace.activeLevel();
    if (level === "cohort") return this.workspace.cohort() ? [this.workspace.cohort()] : [];
    const byId = new Map<string, any>();
    for (const site of this.sites()) {
      for (const cohort of this.workspace.siteCohorts(site.id)) {
        if (level === "program" && cohort.programId !== this.workspace.program()?.id) continue;
        byId.set(cohort.id, cohort);
      }
    }
    return [...byId.values()];
  });

  readonly pedagogicalReferential = computed(() => {
    const level = this.workspace.activeLevel();
    if (level === "organization" || level === "site") return null;
    const cohortVersionId = level === "cohort" ? this.workspace.cohort()?.referentialVersionId ?? "" : "";
    if (cohortVersionId) {
      return this.referentials.items().find((item) => item.apiId === cohortVersionId || item.id === cohortVersionId) ?? null;
    }
    const program = this.workspace.program();
    if (!program) return null;
    return this.referentials.items()
      .filter((item) => item.programId === program.id || item.programId === program.apiId)
      .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || (b.effectiveFrom ?? "").localeCompare(a.effectiveFrom ?? ""))[0] ?? null;
  });
  readonly pedagogicalSheetCount = computed(() => this.pedagogicalReferential()?.sheetCount ?? 0);
  readonly hasPedagogicalContext = computed(() => this.workspace.activeLevel() === "program" || this.workspace.activeLevel() === "cohort");
  readonly pedagogicalContextLabel = computed(() => {
    if (!this.hasPedagogicalContext()) return "";
    const program = this.workspace.program()?.name ?? "";
    const version = this.pedagogicalReferential()?.version ?? "";
    return [program, version].filter(Boolean).join(" · ");
  });
  readonly activeCohorts = computed(() => this.metrics().activeCohorts ?? 0);
  readonly competencyCount = signal(0);

  readonly managementCards = [
    {
      path: "/etablissements",
      icon: "ph-map-pin-area",
      titleKey: "organizationAdmin.cards.sites.title",
      descriptionKey: "organizationAdmin.cards.sites.description",
      tone: "blue",
    },
    {
      path: "/formations",
      icon: "ph-books",
      titleKey: "organizationAdmin.cards.programs.title",
      descriptionKey: "organizationAdmin.cards.programs.description",
      tone: "orange",
    },
    {
      path: "/referentiels",
      icon: "ph-stack",
      titleKey: "organizationAdmin.cards.referentials.title",
      descriptionKey: "organizationAdmin.cards.referentials.description",
      tone: "green",
    },
    {
      path: "/acces",
      icon: "ph-shield-check",
      titleKey: "organizationAdmin.cards.access.title",
      descriptionKey: "organizationAdmin.cards.access.description",
      tone: "purple",
    },
    {
      path: "/teletravail",
      icon: "ph-house-line",
      titleKey: "organizationAdmin.cards.remoteWork.title",
      descriptionKey: "organizationAdmin.cards.remoteWork.description",
      tone: "blue",
    },
  ] as const;

  constructor() {
    effect(() => {
      const id = this.workspace.organization()?.apiId ?? "";
      if (!id) {
        ++this.loadSequence;
        this.reset();
        return;
      }
      untracked(() => void this.load(id));
    });

    effect(() => {
      const referentialVersionId = this.pedagogicalReferential()?.apiId ?? "";
      if (!referentialVersionId || !this.hasPedagogicalContext()) {
        this.competencyCount.set(0);
        return;
      }
      untracked(() => void this.loadCompetencyCount(referentialVersionId));
    });
  }


  private async loadCompetencyCount(referentialVersionId: string): Promise<void> {
    try {
      const rows = await firstValueFrom(
        this.learning.getCompetencyCatalog(referentialVersionId),
      );
      this.competencyCount.set(
        (Array.isArray(rows) ? rows : []).filter((item) => item?.active !== false).length,
      );
    } catch {
      this.competencyCount.set(0);
    }
  }

  updateProfile(field: keyof OrganizationAdminProfile, value: string): void {
    this.editRevision++;
    this.serverFieldErrors.update(errors => { const next = {...errors}; delete next[field as ProfileField]; return next; });
    this.saveError.set("");
    this.profile.update((x) => ({ ...x, [field]: value ?? "" }));
  }
  updateBranding(
    field: "primaryColor" | "secondaryColor" | "loginTagline" | "logoLabel",
    value: string,
  ): void {
    this.editRevision++;
    this.branding.update((x) => ({
      ...x,
      [field]: field === "primaryColor" || field === "secondaryColor"
        ? validBrandColor(value, x[field])
        : value ?? "",
    }));
  }
  toggleBranding(field: "whiteLabel" | "allowSiteOverrides"): void {
    this.editRevision++;
    this.branding.update((x) => ({ ...x, [field]: !x[field] }));
  }
  async toggleModule(id: string): Promise<void> {
    this.editRevision++;
    this.modules.update((xs) =>
      xs.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)),
    );
    await this.persist("organizationAdmin.api.saveError");
  }
  async togglePreference(id: string): Promise<void> {
    this.editRevision++;
    this.preferences.update((xs) =>
      xs.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)),
    );
    await this.persist("organizationAdmin.api.saveError");
  }
  async saveOrganization(): Promise<void> {
    if (this.identitySaveBlocked()) return;
    if (await this.persist("organizationAdmin.api.saveError"))
      this.flash(this.saved);
  }
  async saveBranding(): Promise<void> {
    if (await this.persist("organizationAdmin.api.saveError"))
      this.flash(this.brandingSaved);
  }
  toggleRemoteWorkPolicy(
    field: "enabled" | "approvalRequired" | "halfDayAllowed" | "endOfDayReport",
  ): void {
    this.editRevision++;
    this.remoteWorkPolicy.update((x) => ({ ...x, [field]: !x[field] }));
  }
  updateRemoteWorkMaxDays(event: Event): void {
    const value = Number((event.target as HTMLSelectElement)?.value ?? 0);
    this.editRevision++;
    this.remoteWorkPolicy.update((x) => ({
      ...x,
      maxDaysPerWeek: Number.isFinite(value) ? value : 0,
    }));
  }
  async saveRemoteWorkPolicy(): Promise<void> {
    if (await this.persist("organizationAdmin.api.remoteWorkSaveError"))
      this.flash(this.remoteWorkSaved);
  }
  async updateGeneralSetting(
    field: "language" | "timezone" | "dateFormat" | "academicYear",
    event: Event,
  ): Promise<void> {
    const value = (event.target as HTMLSelectElement)?.value ?? "";
    this.editRevision++;
    this.generalSettings.update((x) => ({ ...x, [field]: value }));
    await this.persist("organizationAdmin.api.saveError");
  }


  cardIconClass(tone: string): string {
    if (tone === "orange") return "bg-[#fff0d6] text-[#d47b00]";
    if (tone === "green") return "bg-[#e2f7e8] text-[#159447]";
    if (tone === "purple") return "bg-[#efe9ff] text-[#6f4ec7]";
    return "bg-[#e6f2ff] text-[#2a64a2]";
  }

  private async load(organizationId: string): Promise<void> {
    const seq = ++this.loadSequence;
    this.persistedIdentity.set(null);
    this.serverFieldErrors.set({});
    this.saveError.set("");
    this.countrySearch.set("");
    this.onboardingSequence++;
    this.onboardingStatus.set(null);
    this.onboardingStatusError.set(false);
    try {
      const [dto, dashboard] = await Promise.all([
        firstValueFrom(this.api.get(organizationId)),
        firstValueFrom(
          this.reporting.organizationDashboard(organizationId),
        ).catch(() => {
          this.notifications.error(
            "organizationAdmin.api.reportingError",
            "/administration",
          );
          return null;
        }),
      ]);
      if (seq !== this.loadSequence || this.workspace.organization()?.apiId !== organizationId) return;
      if (!dto || dto.organizationId !== organizationId || !Number.isSafeInteger(dto.version)) {
        throw new Error("Invalid organization administration response");
      }
      this.conflictOrganizationId = "";
      this.apply(dto);
      void this.refreshOnboarding(organizationId);
      this.metrics.set({
        users: 0,
        trainers: 0,
        students: dashboard?.learners ?? 0,
        activeCohorts: dashboard?.activeCohorts ?? 0,
      });
    } catch {
      if (seq !== this.loadSequence || this.workspace.organization()?.apiId !== organizationId) return;
      this.reset();
      this.notifications.error(
        "organizationAdmin.api.loadError",
        "/administration",
      );
    }
  }

  private apply(dto: OrganizationAdministrationDto): void {
    this.lastDto = dto;
    this.persistedIdentity.set(dto);
    this.profile.set({
      legalName: dto?.legalName ?? "",
      shortName: dto?.shortName ?? "",
      code: dto?.code ?? "",
      siret: dto?.siret ?? "",
      trainingDeclarationNumber: dto?.trainingDeclarationNumber ?? "",
      address: dto?.address ?? "",
      postalCode: dto?.postalCode ?? "",
      city: dto?.city ?? "",
      country: dto?.country ?? "",
      email: dto?.email ?? "",
      phone: dto?.phone ?? "",
      website: dto?.website ?? "",
      managerName: dto?.managerName ?? "",
    });
    this.branding.set({
      primaryColor: validBrandColor(dto?.primaryColor, EMPTY_BRANDING.primaryColor),
      secondaryColor: validBrandColor(dto?.secondaryColor, EMPTY_BRANDING.secondaryColor),
      loginTagline: dto?.loginTagline ?? "",
      logoLabel: dto?.logoLabel ?? "",
      whiteLabel: !!dto?.whiteLabel,
      allowSiteOverrides: !!dto?.allowSiteOverrides,
    });
    const enabled = new Set(dto?.enabledModules ?? []);
    this.modules.set(
      MODULE_META.map((x) => ({ ...x, enabled: enabled.has(x.id) })),
    );
    this.preferences.set(
      PREF_META.map((x) => ({ ...x, enabled: !!(dto as any)?.[x.id] })),
    );
    this.generalSettings.set({
      language: dto?.language ?? "",
      timezone: dto?.timezone ?? "",
      dateFormat: dto?.dateFormat ?? "",
      academicYear: dto?.academicYear ?? "",
    });
    this.remoteWorkPolicy.set({
      enabled: !!dto?.remoteWorkEnabled,
      approvalRequired: !!dto?.remoteWorkApprovalRequired,
      maxDaysPerWeek: Number(dto?.remoteWorkMaxDaysPerWeek ?? 0),
      halfDayAllowed: !!dto?.remoteWorkHalfDayAllowed,
      endOfDayReport: !!dto?.remoteWorkEndOfDayReport,
    });
  }

  private request(): Omit<UpdateOrganizationAdministrationRequest, "expectedVersion"> {
    const p = this.profile(),
      b = this.branding(),
      g = this.generalSettings(),
      r = this.remoteWorkPolicy();
    const pref = Object.fromEntries(
      this.preferences().map((x) => [x.id, x.enabled]),
    ) as any;
    return {
      legalName: p.legalName ?? "",
      shortName: p.shortName ?? "",
      siret: p.siret ?? "",
      trainingDeclarationNumber: p.trainingDeclarationNumber ?? "",
      address: p.address ?? "",
      postalCode: p.postalCode ?? "",
      city: p.city ?? "",
      country: p.country ?? "",
      email: p.email ?? "",
      phone: p.phone ?? "",
      website: p.website ?? "",
      managerName: p.managerName ?? "",
      primaryColor: b.primaryColor ?? "",
      secondaryColor: b.secondaryColor ?? "",
      loginTagline: b.loginTagline ?? "",
      logoLabel: b.logoLabel ?? "",
      whiteLabel: !!b.whiteLabel,
      allowSiteOverrides: !!b.allowSiteOverrides,
      enabledModules: this.modules()
        .filter((x) => x.enabled)
        .map((x) => x.id),
      absenceAlerts: !!pref.absenceAlerts,
      certificationAlerts: !!pref.certificationAlerts,
      weeklyDigest: !!pref.weeklyDigest,
      autoArchive: !!pref.autoArchive,
      strictAudit: !!pref.strictAudit,
      language: g.language ?? "",
      timezone: g.timezone ?? "",
      dateFormat: g.dateFormat ?? "",
      academicYear: g.academicYear ?? "",
      remoteWorkEnabled: !!r.enabled,
      remoteWorkApprovalRequired: !!r.approvalRequired,
      remoteWorkMaxDaysPerWeek: Number(r.maxDaysPerWeek ?? 0),
      remoteWorkHalfDayAllowed: !!r.halfDayAllowed,
      remoteWorkEndOfDayReport: !!r.endOfDayReport,
    };
  }

  private persist(errorKey: string): Promise<boolean> {
    const organizationId = this.workspace.organization()?.apiId ?? "";
    // Capture the complete draft at click time; the queue serializes writes, not user edits.
    const draft = this.request();
    const revisionAtEnqueue = this.editRevision;
    if (!organizationId || !this.lastDto || this.lastDto.organizationId !== organizationId) {
      this.notifications.error("organizationAdmin.api.contextError", "/administration");
      return Promise.resolve(false);
    }

    return this.saveQueue.enqueue(async () => {
      if (this.workspace.organization()?.apiId !== organizationId) return false;
      if (this.conflictOrganizationId === organizationId) {
        this.notifications.error("organizationAdmin.api.conflictError", "/administration");
        return false;
      }
      const storedVersion = this.lastDto?.version;
      if (this.lastDto?.organizationId !== organizationId ||
          !Number.isSafeInteger(storedVersion) || (storedVersion ?? -1) < 0) {
        this.notifications.error("organizationAdmin.api.contextError", "/administration");
        return false;
      }

      const missing = missingIdentityFields(draft, this.lastDto, this.profileRequired());
      if (missing.length) {
        this.notifications.error(this.identityErrorKey(missing[0]), "/administration");
        return false;
      }
      const formats = profileFormatErrors(draft);
      if (Object.keys(formats).length) {
        if (revisionAtEnqueue === this.editRevision) this.saveError.set("organizationAdmin.api.profileInvalid");
        return false;
      }
      if (revisionAtEnqueue === this.editRevision) { this.saveError.set(""); this.serverFieldErrors.set({}); }
      try {
        const dto = await firstValueFrom(
          this.api.update(organizationId, { ...draft, expectedVersion: storedVersion! }),
        );
        if (this.workspace.organization()?.apiId !== organizationId) return false;
        if (!dto || dto.organizationId !== organizationId ||
            !Number.isSafeInteger(dto.version) || dto.version <= storedVersion!) {
          this.notifications.error("organizationAdmin.api.invalidResponse", "/administration");
          return false;
        }
        // Update the revision even when the user is editing another field during the HTTP call.
        this.lastDto = dto;
        this.persistedIdentity.set(dto);
        if (revisionAtEnqueue === this.editRevision) this.apply(dto);
        await this.refreshOnboarding(organizationId);
        // A read-side refresh failure must not turn a committed PUT into a failed save.
        try {
          await this.statisticsAvailability.refresh(organizationId);
          await this.drivingAvailability.refresh(organizationId);
          await this.workspace.reload();
        } catch {
          if (this.workspace.organization()?.apiId === organizationId)
            this.notifications.error("organizationAdmin.api.refreshError", "/administration");
        }
        return true;
      } catch (error: unknown) {
        if (this.workspace.organization()?.apiId !== organizationId) return false;
        const status = (error as { status?: number } | null)?.status ?? 0;
        const code = apiErrorCode(error);
        const identityField = profileFieldForError(code);
        if (revisionAtEnqueue === this.editRevision) {
          if (identityField) this.serverFieldErrors.set({ [identityField]: code });
          this.saveError.set(identityField ? "organizationAdmin.api.profileInvalid" : status === 409 ? "organizationAdmin.api.conflictError" : status === 403 ? "organizationAdmin.api.forbiddenError" : errorKey);
        }
        if (identityField) {
          this.notifications.error(this.identityErrorKey(identityField), "/administration");
        } else if (status === 400 && apiErrorCode(error) === "ORGANIZATION_POSTAL_CODE_INVALID") {
          this.notifications.error("organizationAdmin.api.postalCodeInvalid", "/administration");
        } else if (status === 400 && apiErrorCode(error) === "ORGANIZATION_WEBSITE_INVALID") {
          this.notifications.error("organizationAdmin.api.websiteInvalid", "/administration");
        } else if (status === 409) {
          this.conflictOrganizationId = organizationId;
          this.notifications.error("organizationAdmin.api.conflictError", "/administration");
        } else if (status === 403) {
          this.notifications.error("organizationAdmin.api.forbiddenError", "/administration");
        } else {
          this.notifications.error(errorKey, "/administration");
        }
        // Preserve unsaved fields instead of overwriting them with a stale server snapshot.
        return false;
      }
    });
  }
  private flash(target: { set(v: boolean): void }): void {
    target.set(true);
    window.setTimeout(() => target.set(false), 1800);
  }
  private reset(): void {
    this.lastDto = null;
    this.persistedIdentity.set(null);
    this.serverFieldErrors.set({});
    this.saveError.set("");
    this.countrySearch.set("");
    this.onboardingSequence++;
    this.onboardingStatus.set(null);
    this.onboardingStatusError.set(false);
    this.conflictOrganizationId = "";
    this.profile.set({ ...EMPTY_PROFILE });
    this.branding.set({ ...EMPTY_BRANDING });
    this.modules.set(MODULE_META.map((x) => ({ ...x, enabled: false })));
    this.preferences.set(PREF_META.map((x) => ({ ...x, enabled: false })));
    this.generalSettings.set({
      language: "",
      timezone: "",
      dateFormat: "",
      academicYear: "",
    });
    this.remoteWorkPolicy.set({
      enabled: false,
      approvalRequired: false,
      maxDaysPerWeek: 0,
      halfDayAllowed: false,
      endOfDayReport: false,
    });
    this.metrics.set({ users: 0, trainers: 0, students: 0, activeCohorts: 0 });
  }
}
