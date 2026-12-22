import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AUTHGATE_CONFIG, AuthGateAccess, AuthGateSession, authGateHttpInterceptor, resolveAuthGateApiUrl } from '@itech-core/authgate';
import { isCurrentWorkspaceBinding } from './shared-workspace-binding';
import { environment } from '../../environments/environment';
import { catchError, from, map, switchMap, throwError } from 'rxjs';
import { OidcApplicationSessionService } from './oidc-application-session.service';

/**
 * The workspace header is a selector, not a grant. Only an API-authorized
 * context may supply it, and the backend rechecks tenant and permissions.
 */
const staleContext = () => ({code: 'OIDC_CONTEXT_UNAVAILABLE', status: 0});

export const oidcApiInterceptor: HttpInterceptorFn = (request, next) => {
  if (environment.useSharedAuthGate) {
    const config = inject(AUTHGATE_CONFIG);
    const access = inject(AuthGateAccess);
    const identity = inject(AuthGateSession);
    const target = resolveAuthGateApiUrl(request.url, document.baseURI, config);
    if (!target) return next(request);
    const path = new URL(target).pathname;
    // Invitation preparation is deliberately public. Never add a session token.
    if (path === '/api/v1/access/invitations/prepare') {
      return next(request.clone({headers: request.headers.delete('Authorization').delete('X-Workspace-Id')}));
    }
    if (request.headers.has('Authorization')) return throwError(() => ({code: 'OIDC_UNEXPECTED_AUTHORIZATION_HEADER', status: 0}));
    const state = access.state();
    if (!access.allows() || state.status !== 'ready' || !state.workspaceId) {
      // Preserve anonymous/public API requests without adding credentials.
      if (request.headers.has('X-Workspace-Id')) return throwError(() => ({code: 'OIDC_WORKSPACE_REQUIRED', status: 0}));
      return next(request);
    }
    if (request.headers.has('X-Workspace-Id') && request.headers.get('X-Workspace-Id') !== state.workspaceId)
      return throwError(() => ({code: 'OIDC_WORKSPACE_HEADER_MISMATCH', status: 0}));
    const token = identity.getAccessToken();
    return authGateHttpInterceptor(request.clone({setHeaders: {'X-Workspace-Id': state.workspaceId}}), outgoing => {
      const currentToken = identity.getAccessToken();
      if (!isCurrentWorkspaceBinding(state, access.state(), token, currentToken,
        outgoing.headers.get('Authorization'), outgoing.headers.get('X-Workspace-Id')))
        return throwError(() => ({code: 'OIDC_CONTEXT_UNAVAILABLE', status: 0}));
      // A response (or error) from the previous workspace must never populate
      // the currently mounted stores, even when the request was valid at dispatch.
      const current = () => isCurrentWorkspaceBinding(state, access.state(), token,
        identity.getAccessToken(), outgoing.headers.get('Authorization'), outgoing.headers.get('X-Workspace-Id'));
      return next(outgoing).pipe(
        map(event => { if (!current()) throw staleContext(); return event; }),
        catchError(error => throwError(() => current() ? error : staleContext())),
      );
    });
  }
  // Do not inspect credentials for unrelated URLs, or attach them to public
  // invitation preparation in the non-shared SDK either.
  let target: URL;
  try { target = new URL(request.url); } catch { return next(request); }
  if (target.origin !== new URL(environment.apiBaseUrl).origin ||
      target.username || target.password || !target.pathname.startsWith('/api/')) return next(request);
  if (target.pathname === '/api/v1/access/invitations/prepare')
    return next(request.clone({headers: request.headers.delete('Authorization').delete('X-Workspace-Id')}));
  const session = inject(OidcApplicationSessionService);
  const captured = session.bootstrapResult();
  // The legacy SDK resolves its credential asynchronously. Never combine a
  // token obtained in one context with a workspace selected in another.
  const current = () => captured === session.bootstrapResult() && session.ready();
  return from(session.accessTokenForApi(request.url)).pipe(switchMap(token => {
    if (captured !== session.bootstrapResult()) return throwError(staleContext);
    if (!token) return next(request);
    if (!current()) return throwError(staleContext);
    const selected = captured?.selectedWorkspaceId;
    if (!selected || !session.ready()) return throwError(() => new Error('OIDC_WORKSPACE_REQUIRED'));
    if (request.headers.has('X-Workspace-Id') &&
        request.headers.get('X-Workspace-Id')?.toLowerCase() !== selected.toLowerCase())
      return throwError(() => new Error('OIDC_WORKSPACE_HEADER_MISMATCH'));
    if (request.headers.has('Authorization'))
      return throwError(() => new Error('OIDC_UNEXPECTED_AUTHORIZATION_HEADER'));
    return next(request.clone({ setHeaders: {
      Authorization: `Bearer ${token}`,
      'X-Workspace-Id': selected,
    }})).pipe(
      map(event => { if (!current()) throw staleContext(); return event; }),
      catchError(error => throwError(() => current() ? error : staleContext())),
    );
  }));
};
