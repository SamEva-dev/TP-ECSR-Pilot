import { Injectable, computed, inject, signal } from "@angular/core";
import { AccessPolicyService } from "../access/access-policy.service";
import { ATTENTION_MOCK_ITEMS } from "../api-data/runtime-data.store";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { ApplicationNotificationService, NOTIFICATION_FILTERS, type NotificationFilter } from "../notifications/application-notification.service";

const STORAGE_KEY = "tp-ecsr-pilot.attention-read";

@Injectable({ providedIn: "root" })
export class AttentionService {
  private readonly access = inject(AccessPolicyService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly applicationNotifications = inject(
    ApplicationNotificationService,
  );
  private readonly readIds = signal<Set<string>>(this.restore());

  readonly items = computed(() => {
    if (!this.applicationNotifications.scope()) return [];
    const roles = this.access.effectiveRoles();
    const programId = this.workspace.selection().programId;
    const cohortId = this.workspace.selection().cohortId;

    const runtime = this.applicationNotifications.items().map((item) => ({
      ...item,
      read: this.readIds().has(this.contextualId(item.id)),
    }));

    const business = ATTENTION_MOCK_ITEMS.filter((item) => {
      if (!item.audiences.some((role) => roles.includes(role))) return false;
      if (item.programIds && !item.programIds.includes(programId)) return false;
      if (item.cohortIds && !item.cohortIds.includes(cohortId)) return false;
      return this.access.can(item.permission);
    }).map((item) => ({
      ...item,
      category: "other" as const,
      read: this.readIds().has(this.contextualId(item.id)),
    }));

    return [...runtime, ...business];
  });

  readonly lastApplicationNotificationId = this.applicationNotifications.lastId;

  readonly unreadCount = computed(
    () => this.items().filter((item) => !item.read).length,
  );

  readonly unreadByCategory = computed(() => {
    const counts = Object.fromEntries(NOTIFICATION_FILTERS.map(key => [key, 0])) as Record<NotificationFilter, number>;
    for (const item of this.items()) {
      if (!item.read) { counts.all++; counts[item.category]++; }
    }
    return counts;
  });

  markRead(id: string): void {
    if (!this.items().some(item => item.id === id)) return;
    const contextualId = this.contextualId(id);
    if (this.readIds().has(contextualId)) return;
    const next = new Set<string>(this.readIds());
    next.add(contextualId);
    this.readIds.set(next);
    this.persist(next);
  }

  markAllRead(): void {
    const next = new Set<string>(this.readIds());
    this.items().forEach((item) => next.add(this.contextualId(item.id)));
    this.readIds.set(next);
    this.persist(next);
  }

  private contextualId(id: string): string {
    const scope = this.applicationNotifications.scope();
    // Runtime IDs are unique per app instance. Read state follows the identity
    // and organization rather than the selected promotion.
    return JSON.stringify([scope, id]);
  }

  private persist(ids: Set<string>): void {
    if (typeof localStorage === "undefined") return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids].slice(-1000))); } catch { /* Read state remains available in memory. */ }
  }

  private restore(): Set<string> {
    if (typeof localStorage === "undefined") return new Set<string>();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const values: unknown = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(values) ? values.filter((id): id is string => typeof id === "string").slice(-1000) : []);
    } catch {
      return new Set<string>();
    }
  }
}
