/** Snapshot identity is a generation marker: matching text IDs alone are insufficient. */
export interface ScopedAccessSnapshot {
  readonly status: string;
  readonly workspaceId: string | null;
}
export function isCurrentWorkspaceBinding(
  captured: ScopedAccessSnapshot, current: ScopedAccessSnapshot,
  capturedToken: string | null, currentToken: string | null,
  outgoingAuthorization: string | null, outgoingWorkspace: string | null,
): boolean {
  return captured === current && captured.status === 'ready' && !!captured.workspaceId &&
    !!capturedToken && capturedToken === currentToken &&
    outgoingAuthorization === `Bearer ${capturedToken}` && outgoingWorkspace === captured.workspaceId;
}
