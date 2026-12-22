export interface WebsiteEnvIssue {
  code:
    | 'MISSING_API_URL'
    | 'EMPTY_API_URL'
    | 'INVALID_API_URL'
    | 'INVALID_API_PROTOCOL'
    | 'INVALID_WS_URL'
    | 'INVALID_WS_PROTOCOL'
    | 'WS_HOST_MISMATCH';
  severity: 'error' | 'warning';
  message: string;
}

export interface WebsiteEnvValidation {
  valid: boolean;
  apiUrl: string | null;
  wsUrl: string | null;
  issues: WebsiteEnvIssue[];
}

export interface WebsiteEnvDiagnosticEntry {
  name: string;
  configured: boolean;
  required: boolean;
  note: string;
}

const DEFAULT_DEV_API_URL = 'http://localhost:4000';

export function validateWebsiteEnvConfig(
  rawEnv: {
    NEXT_PUBLIC_API_URL?: string;
    NEXT_PUBLIC_WS_URL?: string;
    NODE_ENV?: string;
  } = {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_WS_URL: process.env.NEXT_PUBLIC_WS_URL,
    NODE_ENV: process.env.NODE_ENV,
  },
): WebsiteEnvValidation {
  const issues: WebsiteEnvIssue[] = [];
  const isProd = rawEnv.NODE_ENV === 'production';

  const rawApi = rawEnv.NEXT_PUBLIC_API_URL;
  let normalizedApiUrl: string | null = null;

  if (rawApi === undefined) {
    if (isProd) {
      issues.push({
        code: 'MISSING_API_URL',
        severity: 'error',
        message: 'NEXT_PUBLIC_API_URL must be configured in production builds.',
      });
    } else {
      normalizedApiUrl = DEFAULT_DEV_API_URL;
    }
  } else {
    const trimmed = rawApi.trim();
    if (!trimmed) {
      issues.push({
        code: 'EMPTY_API_URL',
        severity: 'error',
        message: 'NEXT_PUBLIC_API_URL cannot be empty when defined.',
      });
    } else {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          issues.push({
            code: 'INVALID_API_PROTOCOL',
            severity: 'error',
            message: `Unsupported protocol "${parsed.protocol}" in NEXT_PUBLIC_API_URL. Must use http:// or https://.`,
          });
        } else {
          normalizedApiUrl = trimmed.replace(/\/+$/, '');
        }
      } catch {
        issues.push({
          code: 'INVALID_API_URL',
          severity: 'error',
          message: `NEXT_PUBLIC_API_URL ("${trimmed}") is not a valid HTTP(S) URL.`,
        });
      }
    }
  }

  let normalizedWsUrl: string | null = null;
  const rawWs = rawEnv.NEXT_PUBLIC_WS_URL?.trim();
  if (rawWs) {
    try {
      const wsParsed = new URL(rawWs);
      if (wsParsed.protocol !== 'ws:' && wsParsed.protocol !== 'wss:') {
        issues.push({
          code: 'INVALID_WS_PROTOCOL',
          severity: 'warning',
          message: `NEXT_PUBLIC_WS_URL should use ws:// or wss:// (received "${wsParsed.protocol}").`,
        });
      } else {
        normalizedWsUrl = rawWs.replace(/\/+$/, '');
        if (normalizedApiUrl) {
          const apiHost = new URL(normalizedApiUrl).hostname;
          if (wsParsed.hostname !== apiHost) {
            issues.push({
              code: 'WS_HOST_MISMATCH',
              severity: 'warning',
              message: `NEXT_PUBLIC_WS_URL host (${wsParsed.hostname}) differs from NEXT_PUBLIC_API_URL host (${apiHost}).`,
            });
          }
        }
      }
    } catch {
      issues.push({
        code: 'INVALID_WS_URL',
        severity: 'warning',
        message: `NEXT_PUBLIC_WS_URL ("${rawWs}") is not a valid URL.`,
      });
    }
  }

  return {
    valid: !issues.some((item) => item.severity === 'error'),
    apiUrl: normalizedApiUrl,
    wsUrl: normalizedWsUrl,
    issues,
  };
}

export function getAdminApiBaseUrl(): string {
  const result = validateWebsiteEnvConfig();
  if (!result.valid || !result.apiUrl) {
    const firstError = result.issues.find((item) => item.severity === 'error');
    throw new Error(firstError?.message ?? 'Invalid NEXT_PUBLIC_API_URL configuration.');
  }
  return result.apiUrl;
}

export function getWebsiteEnvDiagnosticSummary(): WebsiteEnvDiagnosticEntry[] {
  return [
    {
      name: 'NEXT_PUBLIC_API_URL',
      configured: Boolean(process.env.NEXT_PUBLIC_API_URL?.trim()),
      required: process.env.NODE_ENV === 'production',
      note: 'Backend HTTPS origin for credentialed /api/v1/admin/* requests',
    },
    {
      name: 'NEXT_PUBLIC_WS_URL',
      configured: Boolean(process.env.NEXT_PUBLIC_WS_URL?.trim()),
      required: false,
      note: 'Optional / reserved WebSocket endpoint (admin dashboard uses cookie-backed REST polling)',
    },
  ];
}
