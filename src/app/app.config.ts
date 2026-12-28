import { billingQuotaInterceptor } from "./core/http/billing-quota.interceptor";
import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
} from "@angular/core";
import { provideHttpClient, withFetch, withInterceptors } from "@angular/common/http";
import { provideRouter, withComponentInputBinding } from "@angular/router";
import { routes } from "./app.routes";
import { apiErrorInterceptor } from "./core/http/api-error.interceptor";
import { authInterceptor } from "./core/session/auth.interceptor";
import { idempotencyInterceptor } from "./core/http/idempotency.interceptor";

import { provideAuthGate, provideAuthGateAccess } from '@itech-core/authgate';
import { environment } from './environments/environment';

const sharedOidc = environment.authMode === 'oidc' && environment.useSharedAuthGate;
const apiOrigin = new URL(environment.apiBaseUrl).origin;

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    ...(sharedOidc ? [
      provideAuthGate({
        authority: environment.oidc.authority,
        clientId: environment.oidc.clientId,
        apiAudience: environment.oidc.apiAudience,
        scope: environment.oidc.scope,
        appOrigin: new URL(environment.oidc.redirectUri).origin,
        redirectUri: environment.oidc.redirectUri,
        apiBaseUrl: `${apiOrigin}/api`,
        postLogoutRedirectUri: new URL('/auth/logout-callback', environment.oidc.redirectUri).href,
        allowInsecureLoopback: !environment.production,
      }),
      provideAuthGateAccess({workspaceMode: 'required', authorizationVersion: 1,
        bootstrapUrl: `${apiOrigin}/api/v1/session/bootstrap`,
        contextUrl: `${apiOrigin}/api/v1/session/context`}),
    ] : []),
    provideHttpClient(
      ...(sharedOidc ? [withFetch()] : []),
      withInterceptors([
        billingQuotaInterceptor,
        idempotencyInterceptor,
        ...(sharedOidc ? [apiErrorInterceptor, authInterceptor] : [authInterceptor, apiErrorInterceptor]),
      ]),
    ),
    provideRouter(routes, withComponentInputBinding()),
  ],
};
