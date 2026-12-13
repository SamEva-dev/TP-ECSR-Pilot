import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { environment } from "../../../environments/environment";
import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { TranslateService } from "../../../core/i18n/translate.service";

interface DirectorySite { id: string; code: string; name: string; }
interface DirectoryMember { id: string; firstName: string; lastName: string; email: string; roles: string[]; siteIds: string[]; }
interface DirectoryResponse { sites: DirectorySite[]; members: DirectoryMember[]; }

@Component({
  selector: "app-site-directory", imports: [TranslatePipe],
  templateUrl: "./site-directory.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteDirectoryComponent {
  private readonly http = inject(HttpClient);
  private readonly access = inject(AccessPolicyService);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly translate = inject(TranslateService);
  readonly data = signal<DirectoryResponse>({ sites: [], members: [] });
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly query = signal("");
  private readonly revision = signal(0);
  readonly filtered = computed(() => {
    const query = this.query().trim().toLocaleLowerCase(this.translate.locale());
    return this.data().members.filter(row => !query ||
      `${row.firstName} ${row.lastName} ${row.email} ${this.siteNames(row)}`
        .toLocaleLowerCase(this.translate.locale()).includes(query));
  });

  constructor() {
    effect(onCleanup => {
      this.revision();
      const session = this.session.session();
      const ready = this.workspace.remoteWorkspaceLoaded();
      const allowed = new Set<string>(this.workspace.sites().map(site => String(site.apiId).toLowerCase()));
      this.data.set({ sites: [], members: [] });
      this.error.set(false);
      this.loading.set(true);
      if (!ready || !session?.organizationId || !session.userId || !this.access.can("access.siteDirectory.view")) {
        this.loading.set(false);
        this.error.set(this.workspace.remoteWorkspaceError());
        return;
      }
      let active = true;
      const stillCurrent = () => {
        const current = this.session.session();
        const ids = this.workspace.sites().map(site => String(site.apiId).toLowerCase());
        return active && current !== null && current.userId === session.userId && current.organizationId === session.organizationId &&
          this.workspace.remoteWorkspaceLoaded() && this.access.can("access.siteDirectory.view") &&
          ids.length === allowed.size && ids.every(id => allowed.has(id));
      };
      const subscription = this.http.get<DirectoryResponse>(`${environment.apiBaseUrl}/api/v1/access/site-directory`).subscribe({
        next: result => {
          if (!stillCurrent()) return;
          // Server is the authority. Reject inconsistent responses rather than
          // render a stale directory from a different tenant or scope.
          const valid = Array.isArray(result?.sites) && Array.isArray(result?.members) &&
            result.sites.every(site => site && typeof site.id === "string" && typeof site.name === "string" && typeof site.code === "string" && allowed.has(site.id.toLowerCase())) &&
            result.members.every(member => member && typeof member.id === "string" && typeof member.firstName === "string" && typeof member.lastName === "string" && typeof member.email === "string" && Array.isArray(member.siteIds) && member.siteIds.length > 0 &&
              member.siteIds.every(id => typeof id === "string" && result.sites.some(site => site.id === id)) &&
              Array.isArray(member.roles) && member.roles.every(role => typeof role === "string"));
          if (valid) this.data.set(result);
          else this.error.set(true);
          this.loading.set(false);
        },
        error: () => { if (stillCurrent()) { this.error.set(true); this.loading.set(false); } },
      });
      onCleanup(() => { active = false; subscription.unsubscribe(); });
    });
  }

  refresh(): void { this.revision.update(value => value + 1); }
  siteNames(member: DirectoryMember): string {
    return this.data().sites.filter(site => member.siteIds.includes(site.id)).map(site => site.name).join(" · ");
  }
  roleLabel(role: string): string {
    const key = ({ organizationadministrator: "organization_admin", organizationdirection: "organization_direction",
      sitedirection: "site_direction", pedagogicalmanager: "pedagogical_manager", secretariat: "secretariat",
      trainer: "trainer", student: "student", jury: "jury", readonly: "read_only" } as Record<string, string>)[
        role.toLowerCase().replace(/^pedagorapilot\./, "")];
    return key ? this.translate.instant(`access.roles.${key}`) : this.translate.instant("siteDirectory.unknownRole");
  }
}
