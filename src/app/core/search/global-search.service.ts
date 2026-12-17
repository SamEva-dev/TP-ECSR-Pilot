import { Injectable, inject, signal } from "@angular/core";
import { AccessPolicyService } from "../access/access-policy.service";
import type { AppPermission } from "../access/access.models";
import { TranslateService } from "../i18n/translate.service";
import { DEFAULT_SHEET_CATALOG } from "../api-data/runtime-data.store";
import { StudentApiStoreService } from "../api-data/student-api-store.service";
import { PedagoraAccessApiService, type ProductAccount } from "../access/pedagora-access-api.service";
import { firstValueFrom } from "rxjs";
import { APP_NAV_ITEMS } from "../navigation/app-navigation.config";
import { SessionService } from "../session/session.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";

export interface GlobalSearchResult {
  id: string;
  label: string;
  metaKey: string;
  icon: string;
  path: string;
  permission: AppPermission;
  searchText?: string;
}

@Injectable({ providedIn: "root" })
export class GlobalSearchService {
  private readonly access = inject(AccessPolicyService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly sessionService = inject(SessionService);
  private readonly i18n = inject(TranslateService);

  private readonly studentsStore = inject(StudentApiStoreService);
  private readonly accountsApi = inject(PedagoraAccessApiService);
  private readonly foundAccounts = signal<{ key: string; rows: ProductAccount[] }>({key: "", rows: []});
  private sequence = 0;
  private searchKey(query: string): string {
    return JSON.stringify([this.sessionService.session()?.userId, this.sessionService.session()?.organizationId, this.workspace.selection(), this.normalize(query)]);
  }
  async loadAccounts(query: string): Promise<void> {
    const key = this.searchKey(query);
    const sequence = ++this.sequence;
    this.foundAccounts.set({key, rows: []});
    if (query.trim().length < 2 || !this.access.can("access.manage") || !this.workspace.remoteWorkspaceLoaded()) return;
    try {
      const page = await firstValueFrom(this.accountsApi.list(1, query.trim(), 100));
      if (sequence !== this.sequence || key !== this.searchKey(query) || !this.access.can("access.manage")) return;
      this.foundAccounts.set({key, rows: (page.items ?? []).filter(a => !a.isInvitation)});
    } catch { /* No cross-context fallback. */ }
  }

  search(query: string, limit = 8): GlobalSearchResult[] {
    const normalizedQuery = this.normalize(query);
    const program = this.workspace.program();
    const modules = program?.enabledModules ?? [];
    const level = this.workspace.activeLevel();
    const selection = this.workspace.selection();
    const cohortIds = new Set(this.workspace.contextCohorts().flatMap(c => [c.id, c.apiId]).filter(Boolean));
    const accounts = this.foundAccounts();
    const users: GlobalSearchResult[] = this.access.can("access.manage") && accounts.key === this.searchKey(query)
      ? accounts.rows.filter(a => level === "organization" || (a.assignments ?? []).some(m =>
          m.active && (m.scope === "cohort" ? cohortIds.has(m.cohortId ?? "") :
          level === "site" && m.scope === "site" ? m.siteId === selection.siteId || m.siteId === this.workspace.site()?.apiId :
          level === "program" && m.scope === "program" ? m.programId === selection.programId || m.programId === program?.apiId : false)))
        .map(a => ({id: `user:${a.id}`, label: `${a.firstName} ${a.lastName}`, searchText: a.email,
          metaKey: "globalSearch.types.user", icon: "ph-user", path: `/acces?search=${encodeURIComponent(a.email)}`, permission: "access.manage"}))
      : [];

    const navigation: GlobalSearchResult[] = APP_NAV_ITEMS.filter(
      (item) =>
        this.access.can(item.permission) &&
        (!item.requiredRoles?.length ||
          this.access.hasAnyRole(...item.requiredRoles)),
    ).map((item) => ({
      id: `nav:${item.path}`,
      label: this.i18n.instant(item.labelKey),
      metaKey: "globalSearch.types.navigation",
      icon: item.icon,
      path: item.path,
      permission: item.permission,
    }));

    const ownEmail = this.sessionService.session()?.email?.toLowerCase();
    const students: GlobalSearchResult[] = this.access.can("studentDetail.view")
      ? this.studentsStore.students().filter(
          (student) =>
            (level === "organization" || cohortIds.has(student.promotionId)) &&
            !!student.enrollmentId &&
            (this.sessionService.role() !== "stagiaire" ||
              student.email?.toLowerCase() === ownEmail),
        ).map((student) => ({
          id: `student:${student.id}`,
          label: `${student.firstName} ${student.lastName}`,
          searchText: student.email,
          metaKey: "globalSearch.types.student",
          icon: "ph-user",
          path:
            this.sessionService.role() === "stagiaire"
              ? "/stagiaires/me"
              : `/stagiaires/${student.id}`,
          permission: "studentDetail.view" as const,
        }))
      : [];

    const cohorts: GlobalSearchResult[] = this.access.can("promotions.view")
      ? this.workspace.cohorts().map((item) => ({
          id: `cohort:${item.id}`,
          label: item.name,
          metaKey: "globalSearch.types.cohort",
          icon: "ph-graduation-cap",
          path: "/promotions",
          permission: "promotions.view" as const,
        }))
      : [];

    const sites: GlobalSearchResult[] = this.access.can("sites.view")
      ? this.workspace.sites().map((item) => ({
          id: `site:${item.id}`,
          label: item.name,
          metaKey: "globalSearch.types.site",
          icon: "ph-map-pin-area",
          path: `/etablissements/${item.id}`,
          permission: "sites.view" as const,
        }))
      : [];

    const programs: GlobalSearchResult[] = this.access.can("programs.view")
      ? this.workspace.programs().map((item) => ({
          id: `program:${item.id}`,
          label: item.name,
          metaKey: "globalSearch.types.program",
          icon: item.icon || "ph-books",
          path: `/formations/${item.id}`,
          permission: "programs.view" as const,
        }))
      : [];

    const sheets: GlobalSearchResult[] =
      modules.includes("sheets") && this.access.can("sheets.view")
        ? DEFAULT_SHEET_CATALOG.filter((sheet) => sheet.active).map(
            (sheet) => ({
              id: `sheet:${sheet.id}`,
              label: `${sheet.number}. ${sheet.titleKey ? this.i18n.instant(sheet.titleKey) : (sheet.customTitle ?? "")}`,
              metaKey: "globalSearch.types.sheet",
              icon: "ph-presentation-chart",
              path: "/fiches",
              permission: "sheets.view" as const,
            }),
          )
        : [];

    if (!normalizedQuery) return navigation.slice(0, limit);

    const commands: GlobalSearchResult[] = [
      {id: "command:create-student", label: this.i18n.instant("pedagogy.createStudent"), searchText: "ajouter inscrire nouveau stagiaire create add student", metaKey: "pedagogy.action", icon: "ph-user-plus", path: "/stagiaires?action=create", permission: "students.create"},
      {id: "command:invite-user", label: this.i18n.instant("pedagogy.inviteUser"), searchText: "invitation inviter utilisateur invite user", metaKey: "pedagogy.action", icon: "ph-user-plus", path: "/acces#invite-user", permission: "access.manage"},
    ].filter(item => this.access.can(item.permission as AppPermission)) as GlobalSearchResult[];
    const results = [
      ...commands,
      ...students,
      ...users,
      ...cohorts,
      ...sites,
      ...programs,
      ...sheets,
      ...navigation,
    ];
    const unique = results.filter(
      (item, index, array) =>
        array.findIndex((candidate) => candidate.id === item.id) === index,
    );

    return unique
      .filter((item) =>
        this.normalize(
          `${item.label} ${item.searchText ?? ""} ${this.i18n.instant(item.metaKey)}`,
        ).includes(normalizedQuery),
      )
      .slice(0, limit);
  }

  private normalize(value: string): string {
    return value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }
}
