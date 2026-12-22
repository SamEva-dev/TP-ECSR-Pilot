import { resolveDeployment } from "./deployment-domains";

const deployment = resolveDeployment(window.location.origin);
// Pilot activation gate: keep false until AuthGate client permissions, the new
// SDK package and online validation have passed the AUTH-SESSION-L2 checks.
const ENABLE_WEB_OIDC_REFRESH = true;

export const environment = {
  production: deployment.production,
  apiBaseUrl: deployment.apiBaseUrl,
  authGateBaseUrl: deployment.authGateBaseUrl,
  authGateClientId: "pedagora-pilot-web",
  authMode: "oidc" as "legacy" | "oidc",
  useSharedAuthGate: true,
  oidc: {
    authority: `${deployment.authGateBaseUrl}/`,
    clientId: "pedagora-pilot-web",
    redirectUri: deployment.redirectUri,
    scope: ENABLE_WEB_OIDC_REFRESH ? "openid profile email offline_access" : "openid profile email",
    responseType: "code",
    usePkce: true,
    apiAudience: "api://pedagora-pilot",
  },
  demoLoginEnabled: false,
  allowLegacyMockFallback: false,
} as const;
