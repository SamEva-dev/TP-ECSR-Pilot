// Explicit HTTPS origins: never derive API or issuer from an arbitrary host.
const deployments = {
  'https://staging.pedapilot.com': ['https://api.staging.pedapilot.com', 'https://auth.staging.locaguest.com', false],
  'https://pedagora.staging.locaguest.com': ['https://pedagora.api.staging.locaguest.com', 'https://auth.staging.locaguest.com', false],
  'https://preprod.pedapilot.com': ['https://api.preprod.pedapilot.com', 'https://auth.preprod.locaguest.com', false],
  'https://pedapilot.com': ['https://api.pedapilot.com', 'https://auth.locaguest.com', true],
} as const;

export function resolveDeployment(origin: string) {
  if (!Object.prototype.hasOwnProperty.call(deployments, origin)) {
    throw new Error('PEDAPILOT_UNSUPPORTED_ORIGIN');
  }
  const [apiBaseUrl, authGateBaseUrl, production] = deployments[origin as keyof typeof deployments];
  return { apiBaseUrl, authGateBaseUrl, production, redirectUri: `${origin}/auth/callback` };
}
