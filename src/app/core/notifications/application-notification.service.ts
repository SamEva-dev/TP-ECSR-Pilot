import { Injectable, computed, inject, signal } from "@angular/core";
import { SessionService } from "../session/session.service";

export type ApplicationNotificationLevel = "info" | "warning" | "danger";
export type NotificationCategory = "error" | "emailSent" | "emailReceived" | "invitation" | "other";
export type NotificationFilter = "all" | NotificationCategory;
export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = [
  "all", "error", "emailSent", "emailReceived", "invitation", "other",
];

export interface ApplicationNotificationItem {
  id: string;
  titleKey: string;
  detailKey: string;
  level: ApplicationNotificationLevel;
  icon: string;
  path: string;
  category: NotificationCategory;
  createdAt: number;
}

type ScopedNotification = ApplicationNotificationItem & { scope: string };
const CATEGORY_STYLE: Record<NotificationCategory, { level: ApplicationNotificationLevel; icon: string }> = {
  error: { level: "danger", icon: "ph-warning-circle" },
  emailSent: { level: "info", icon: "ph-paper-plane-tilt" },
  emailReceived: { level: "info", icon: "ph-envelope-simple" },
  invitation: { level: "info", icon: "ph-user-plus" },
  other: { level: "info", icon: "ph-bell" },
};

@Injectable({ providedIn: "root" })
export class ApplicationNotificationService {
  private readonly session = inject(SessionService);
  private readonly itemsSignal = signal<ScopedNotification[]>([]);
  private readonly instanceId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  private sequence = 0;

  // Scope is derived from the authenticated identity, not from an unverified UI selection.
  readonly scope = computed(() => {
    const actor = this.session.session();
    return actor?.userId && actor.organizationId
      ? JSON.stringify([actor.userId, actor.organizationId]) : "";
  });
  readonly items = computed<ApplicationNotificationItem[]>(() => {
    const scope = this.scope();
    return scope ? this.itemsSignal().filter(item => item.scope === scope) : [];
  });
  readonly lastId = computed(() => this.items()[0]?.id ?? "");

  error(detailKey: string, path: string): void {
    this.record("error", detailKey, path, this.scope());
  }

  // Call with the scope captured BEFORE the asynchronous operation. Only emit
  // emailSent/emailReceived on a verified delivery/reception event, not an HTTP
  // invitation receipt or a queued outbox message.
  record(category: NotificationCategory, detailKey: string, path: string, expectedScope: string): void {
    if (!expectedScope || expectedScope !== this.scope()) return;
    const item: ScopedNotification = {
      id: `${this.instanceId}-${++this.sequence}`,
      scope: expectedScope,
      titleKey: `attention.categories.${category}`,
      detailKey,
      path,
      category,
      createdAt: Date.now(),
      ...CATEGORY_STYLE[category],
    };
    // Bound the in-memory journal. No data or credentials are persisted here.
    this.itemsSignal.update(items => [item, ...items].slice(0, 100));
  }
}
