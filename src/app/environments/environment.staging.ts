// Pilot activation gate: keep false until AuthGate client permissions, the new
// SDK package and online validation have passed the AUTH-SESSION-L2 checks.
const ENABLE_WEB_OIDC_REFRESH = true;

export const environment = {
  production: false,
  apiBaseUrl: "https://pedagora.api.staging.locaguest.com",
  authGateBaseUrl: "https://auth.staging.locaguest.com",
  authGateClientId: "pedagora-pilot-web",
  authMode: "oidc" as "legacy" | "oidc",
  useSharedAuthGate: true,
  oidc: {
    authority: "https://auth.staging.locaguest.com/",
    clientId: "pedagora-pilot-web",
    redirectUri: "https://pedagora.staging.locaguest.com/auth/callback",
    scope: ENABLE_WEB_OIDC_REFRESH ? "openid profile email offline_access" : "openid profile email",
    responseType: "code",
    usePkce: true,
    apiAudience: "api://pedagora-pilot",
  },
  demoLoginEnabled: false,
  allowLegacyMockFallback: false,
} as const;
