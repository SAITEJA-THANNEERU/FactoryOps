import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export const DEFAULT_RAG_API_URL = 'https://rag-advanced.onrender.com';
export const RAG_JWT_ALGORITHM = 'HS256' as const;
export const RAG_JWT_ISSUER = 'factoryops-express';
export const RAG_JWT_AUDIENCE = 'factoryops-rag';
export const RAG_JWT_EXPIRES_IN_SECONDS = 60;

export const MAX_QUESTION_LENGTH = 2000;
export const MAX_SESSION_ID_LENGTH = 128;
export const MAX_HISTORY_ITEMS = 20;
export const MAX_HISTORY_TEXT_LENGTH = 2000;
export const RAG_REQUEST_TIMEOUT_MS = 35_000;

const SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

export type CanonicalRagRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'MANAGER_SUPERVISOR'
  | 'PRODUCTION_PLANNER'
  | 'TECHNICIAN';

const ROLE_ALIAS_MAP: Record<string, CanonicalRagRole> = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  FACTORY_OWNER: 'ADMIN',
  MANAGER_SUPERVISOR: 'MANAGER_SUPERVISOR',
  FACTORY_MANAGER: 'MANAGER_SUPERVISOR',
  SUPERVISOR: 'MANAGER_SUPERVISOR',
  PRODUCTION_PLANNER: 'PRODUCTION_PLANNER',
  ANALYST: 'PRODUCTION_PLANNER',
  TECHNICIAN: 'TECHNICIAN',
  OPERATOR: 'TECHNICIAN'
};

const FORBIDDEN_IDENTITY_BODY_FIELDS = new Set([
  'user_id',
  'userid',
  'role',
  'roles',
  'factory_id',
  'factoryid',
  'sub',
  'iss',
  'aud',
  'iat',
  'exp',
  'jti',
  'jwt',
  'token',
  'permissions',
  'is_admin',
  'isadmin',
  'user'
]);

export class RagIntegrationError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'RagIntegrationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type RagFactoryScope = 'GLOBAL' | 'SINGLE_FACTORY';
export type RagQueryScope = 'GENERAL' | 'PERSONAL';

export interface RagHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface ValidatedRagChatPayload {
  question: string;
  sessionId: string;
  history?: RagHistoryItem[];
}

export interface RagTrustedIdentity {
  userId: string;
  role: CanonicalRagRole;
  factoryId: string | null;
  factoryScope: RagFactoryScope;
  queryScope?: RagQueryScope;
  cleanName?: string;
  userEmail?: string;
  profileId?: string | null;
}

export interface ResolveTrustedIdentityOptions {
  requestedFactoryId?: unknown;
  validFactoryIds?: Iterable<string>;
  question?: string;
  cleanName?: string;
  userEmail?: string;
  profileId?: string | null;
}

export interface RagChatUpstreamResponse {
  answer: string;
  sessionId: string;
  raw?: Record<string, unknown>;
}

const PERSONAL_SCOPE_PATTERNS: RegExp[] = [
  /\bmy\s+(?!factory\b|plant\b)/i,
  /\bmine\b/i,
  /\bassigned\s+to\s+me\b/i,
  /\bi\s+(reported|logged|created|completed|resolved|worked\s+on|am\s+working\s+on|am\s+assigned|have\s+assigned)\b/i,
  /\bfor\s+me\b/i
];

export function classifyRagQueryScope(question: string): RagQueryScope {
  const normalized = typeof question === 'string' ? question.trim() : '';
  if (!normalized) {
    return 'GENERAL';
  }
  for (const pattern of PERSONAL_SCOPE_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'PERSONAL';
    }
  }
  return 'GENERAL';
}

export function stripRoleSuffixFromName(rawName: unknown): string | undefined {
  if (typeof rawName !== 'string') return undefined;
  const cleaned = rawName.replace(/\s*\([^)]*\)\s*$/g, '').trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function getRagApiUrl(): string {
  const configured = process.env.RAG_API_URL?.trim();
  const baseUrl = configured && configured.length > 0 ? configured : DEFAULT_RAG_API_URL;
  return baseUrl.replace(/\/+$/, '');
}

export function isRagJwtSecretConfigured(): boolean {
  const secret = process.env.RAG_INTERNAL_JWT_SECRET;
  return typeof secret === 'string' && secret.trim().length > 0;
}

export function resolveAndValidateRagRole(rawRole: unknown): CanonicalRagRole {
  if (typeof rawRole !== 'string' || !rawRole.trim()) {
    throw new RagIntegrationError(
      403,
      'INVALID_USER_ROLE',
      'Access denied: User role is missing or not authorized for AI assistant access.'
    );
  }

  const normalized = ROLE_ALIAS_MAP[rawRole.trim().toUpperCase()];
  if (!normalized) {
    throw new RagIntegrationError(
      403,
      'INVALID_USER_ROLE',
      'Access denied: User role is not supported for AI assistant access.'
    );
  }

  return normalized;
}

export function resolveAndValidateRagFactoryContext(
  role: CanonicalRagRole,
  rawAssignedFactoryId: unknown,
  rawRequestedFactoryId?: unknown,
  validFactoryIds?: Iterable<string>
): { factoryId: string | null; factoryScope: RagFactoryScope } {
  const assignedFactoryId =
    typeof rawAssignedFactoryId === 'string' && rawAssignedFactoryId.trim().length > 0
      ? rawAssignedFactoryId.trim()
      : null;

  const requestedFactoryId =
    typeof rawRequestedFactoryId === 'string' && rawRequestedFactoryId.trim().length > 0
      ? rawRequestedFactoryId.trim()
      : null;

  const knownFactories = validFactoryIds ? new Set(Array.from(validFactoryIds, id => id.trim())) : null;

  if (role === 'SUPER_ADMIN') {
    if (!requestedFactoryId || requestedFactoryId.toUpperCase() === 'ALL' || requestedFactoryId.toUpperCase() === 'GLOBAL') {
      // Global Super Admin context: never invent or default to an arbitrary factory
      return {
        factoryId: null,
        factoryScope: 'GLOBAL'
      };
    }

    if (knownFactories && !knownFactories.has(requestedFactoryId)) {
      throw new RagIntegrationError(
        400,
        'INVALID_FACTORY_SELECTION',
        `Invalid factory selection: Factory '${requestedFactoryId}' does not exist.`
      );
    }

    return {
      factoryId: requestedFactoryId,
      factoryScope: 'SINGLE_FACTORY'
    };
  }

  if (!assignedFactoryId) {
    throw new RagIntegrationError(
      403,
      'MISSING_FACTORY_ASSIGNMENT',
      'Access denied: A valid factory assignment is required to use the AI assistant.'
    );
  }

  // Non-Super-Admin roles cannot override their assigned factory or request another factory
  if (requestedFactoryId && requestedFactoryId !== assignedFactoryId) {
    throw new RagIntegrationError(
      403,
      'UNAUTHORIZED_FACTORY_ACCESS',
      `Forbidden: Role '${role}' is not authorized to access factory '${requestedFactoryId}'.`
    );
  }

  if (knownFactories && !knownFactories.has(assignedFactoryId)) {
    throw new RagIntegrationError(
      403,
      'INVALID_FACTORY_ASSIGNMENT',
      `Access denied: Assigned factory '${assignedFactoryId}' is not recognized.`
    );
  }

  return {
    factoryId: assignedFactoryId,
    factoryScope: 'SINGLE_FACTORY'
  };
}

export function resolveAndValidateRagFactoryId(
  role: CanonicalRagRole,
  rawFactoryId: unknown,
  rawRequestedFactoryId?: unknown,
  validFactoryIds?: Iterable<string>
): string | null {
  return resolveAndValidateRagFactoryContext(
    role,
    rawFactoryId,
    rawRequestedFactoryId,
    validFactoryIds
  ).factoryId;
}

export function resolveTrustedIdentity(
  user: {
    id?: unknown;
    name?: unknown;
    email?: unknown;
    role?: unknown;
    factory_id?: unknown;
  } | undefined,
  options: ResolveTrustedIdentityOptions = {}
): RagTrustedIdentity {
  if (!user || typeof user.id !== 'string' || !user.id.trim()) {
    throw new RagIntegrationError(
      401,
      'UNAUTHENTICATED',
      'Unauthorized: Valid authenticated user session is required.'
    );
  }

  const role = resolveAndValidateRagRole(user.role);
  const { factoryId, factoryScope } = resolveAndValidateRagFactoryContext(
    role,
    user.factory_id,
    options.requestedFactoryId,
    options.validFactoryIds
  );

  const queryScope =
    typeof options.question === 'string'
      ? classifyRagQueryScope(options.question)
      : undefined;

  const cleanName = options.cleanName ?? stripRoleSuffixFromName(user.name);
  const userEmail =
    options.userEmail ??
    (typeof user.email === 'string' && user.email.trim().length > 0 ? user.email.trim() : undefined);

  return {
    userId: user.id.trim(),
    role,
    factoryId,
    factoryScope,
    ...(queryScope ? { queryScope } : {}),
    ...(cleanName ? { cleanName } : {}),
    ...(userEmail ? { userEmail } : {}),
    ...(options.profileId !== undefined ? { profileId: options.profileId } : {})
  };
}

export function validateRagChatRequestBody(body: unknown): ValidatedRagChatPayload {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RagIntegrationError(
      400,
      'MALFORMED_REQUEST',
      'Request body must be a valid JSON object.'
    );
  }

  const record = body as Record<string, unknown>;

  for (const key of Object.keys(record)) {
    if (FORBIDDEN_IDENTITY_BODY_FIELDS.has(key.toLowerCase())) {
      throw new RagIntegrationError(
        400,
        'IDENTITY_FIELDS_NOT_ALLOWED',
        'Identity and authorization claims cannot be supplied in the request body.'
      );
    }
  }

  if (typeof record.question !== 'string') {
    throw new RagIntegrationError(
      400,
      'INVALID_QUESTION',
      'A non-empty string "question" field is required.'
    );
  }

  const question = record.question.trim();
  if (question.length === 0) {
    throw new RagIntegrationError(
      400,
      'EMPTY_QUESTION',
      'Question cannot be empty.'
    );
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    throw new RagIntegrationError(
      400,
      'QUESTION_TOO_LONG',
      `Question exceeds the maximum allowed length of ${MAX_QUESTION_LENGTH} characters.`
    );
  }

  if (typeof record.session_id !== 'string') {
    throw new RagIntegrationError(
      400,
      'INVALID_SESSION_ID',
      'A valid string "session_id" field is required.'
    );
  }

  const sessionId = record.session_id.trim();
  if (
    sessionId.length === 0 ||
    sessionId.length > MAX_SESSION_ID_LENGTH ||
    !SESSION_ID_PATTERN.test(sessionId)
  ) {
    throw new RagIntegrationError(
      400,
      'INVALID_SESSION_ID',
      `session_id must be 1-${MAX_SESSION_ID_LENGTH} characters and contain only letters, numbers, '.', '_', ':', or '-'.`
    );
  }

  let validatedHistory: RagHistoryItem[] | undefined;
  if (record.history !== undefined) {
    if (!Array.isArray(record.history)) {
      throw new RagIntegrationError(
        400,
        'INVALID_HISTORY',
        'Chat history must be an array when provided.'
      );
    }

    validatedHistory = [];
    for (const item of record.history.slice(-MAX_HISTORY_ITEMS)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new RagIntegrationError(
          400,
          'INVALID_HISTORY_ITEM',
          'Each chat history entry must be an object with role and text.'
        );
      }
      const entry = item as Record<string, unknown>;
      const rawRole = entry.role;
      const rawText = typeof entry.text === 'string' ? entry.text : entry.content;

      if (
        (rawRole !== 'user' && rawRole !== 'assistant') ||
        typeof rawText !== 'string' ||
        !rawText.trim()
      ) {
        throw new RagIntegrationError(
          400,
          'INVALID_HISTORY_ITEM',
          'Each chat history entry must contain a valid role ("user" or "assistant") and non-empty text.'
        );
      }

      validatedHistory.push({
        role: rawRole,
        text: rawText.trim().slice(0, MAX_HISTORY_TEXT_LENGTH)
      });
    }
  }

  return {
    question,
    sessionId,
    ...(validatedHistory && validatedHistory.length > 0 ? { history: validatedHistory } : {})
  };
}

export function signRagInternalJwt(identity: RagTrustedIdentity): string {
  const secret = process.env.RAG_INTERNAL_JWT_SECRET?.trim();
  if (!secret) {
    throw new RagIntegrationError(
      503,
      'RAG_JWT_SECRET_MISSING',
      'AI assistant authentication is not configured on the server.'
    );
  }

  const claims: Record<string, unknown> = {
    role: identity.role,
    factory_id: identity.factoryId,
    factory_scope: identity.factoryScope,
    query_scope: identity.queryScope ?? 'GENERAL'
  };

  if (identity.cleanName) {
    claims.user_name = identity.cleanName;
  }
  if (identity.userEmail) {
    claims.user_email = identity.userEmail;
  }
  if (identity.profileId) {
    claims.profile_id = identity.profileId;
  }

  return jwt.sign(
    claims,
    secret,
    {
      algorithm: RAG_JWT_ALGORITHM,
      subject: identity.userId,
      issuer: RAG_JWT_ISSUER,
      audience: RAG_JWT_AUDIENCE,
      expiresIn: RAG_JWT_EXPIRES_IN_SECONDS,
      jwtid: crypto.randomUUID()
    }
  );
}

function extractAnswerText(parsed: Record<string, unknown>): string | null {
  const directKeys = ['answer', 'reply', 'response', 'output', 'message', 'text', 'result'];
  for (const key of directKeys) {
    const val = parsed[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }

  const nested = parsed.data;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const nestedRecord = nested as Record<string, unknown>;
    for (const key of directKeys) {
      const val = nestedRecord[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val;
      }
    }
  }

  return null;
}

export async function callRailwayRagBackend(params: {
  jwtToken: string;
  question: string;
  sessionId: string;
  history?: RagHistoryItem[];
  timeoutMs?: number;
  _retryAttempt?: number;
}): Promise<RagChatUpstreamResponse> {
  const ragApiUrl = getRagApiUrl();
  if (!/^https?:\/\/.+/.test(ragApiUrl)) {
    throw new RagIntegrationError(
      503,
      'RAG_URL_INVALID',
      'AI assistant backend URL is not properly configured.'
    );
  }

  const endpoint = `${ragApiUrl}/chat`;
  const timeoutMs = params.timeoutMs ?? RAG_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  // Send strictly the documented ChatRequest fields expected by Render /chat
  const requestBody = {
    session_id: params.sessionId,
    question: params.question
  };

  let upstreamRes: globalThis.Response;
  try {
    upstreamRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.jwtToken}`
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      console.error(`[RAG] Request timed out after ${timeoutMs}ms`);
      throw new RagIntegrationError(
        504,
        'RAG_TIMEOUT',
        'The AI assistant request timed out. If the Render service is waking from a cold start, please wait a moment and try again.'
      );
    }
    console.error(`[RAG] Service unreachable: ${err?.message || 'network error'}`);
    throw new RagIntegrationError(
      503,
      'RAG_UNAVAILABLE',
      'The AI assistant service is currently unavailable. Please try again later.'
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!upstreamRes.ok) {
    let upstreamDetail = '';
    try {
      const errBody = (await upstreamRes.json()) as Record<string, unknown>;
      if (typeof errBody?.detail === 'string') {
        upstreamDetail = errBody.detail;
      } else if (typeof errBody?.message === 'string') {
        upstreamDetail = errBody.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    console.error(
      `[RAG] Upstream error HTTP ${upstreamRes.status}${upstreamDetail ? `: ${upstreamDetail}` : ''}`
    );

    if (upstreamRes.status === 401) {
      throw new RagIntegrationError(
        502,
        'RAG_AUTH_FAILED',
        'AI assistant authentication failed. Verify RAG_INTERNAL_JWT_SECRET matches the Render RAG service.'
      );
    }

    if (upstreamRes.status === 403) {
      throw new RagIntegrationError(
        403,
        'RAG_FORBIDDEN',
        'Access denied by the AI assistant for your current role or factory scope.'
      );
    }

    if (upstreamRes.status === 400 || upstreamRes.status === 422) {
      throw new RagIntegrationError(
        502,
        'RAG_REQUEST_REJECTED',
        'The AI assistant rejected the request format.'
      );
    }

    if (upstreamRes.status === 429) {
      throw new RagIntegrationError(
        429,
        'RAG_RATE_LIMITED',
        'The AI assistant is temporarily busy due to rate limits. Please wait a moment and try again.'
      );
    }

    if (upstreamRes.status === 502 || upstreamRes.status === 503 || upstreamRes.status === 504) {
      throw new RagIntegrationError(
        503,
        'RAG_UNAVAILABLE',
        'The AI assistant service is temporarily unavailable. Please try again shortly.'
      );
    }

    throw new RagIntegrationError(
      502,
      'RAG_UPSTREAM_ERROR',
      'The AI assistant service returned an error. Please try again.'
    );
  }

  let data: unknown;
  try {
    data = await upstreamRes.json();
  } catch {
    throw new RagIntegrationError(
      502,
      'RAG_INVALID_RESPONSE',
      'Received a non-JSON response from the AI assistant.'
    );
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new RagIntegrationError(
      502,
      'RAG_INVALID_RESPONSE',
      'Received a malformed response from the AI assistant.'
    );
  }

  const parsed = data as Record<string, unknown>;
  const candidateAnswer = extractAnswerText(parsed);

  if (!candidateAnswer) {
    const attempt = params._retryAttempt ?? 0;
    const keyShape = Object.keys(parsed)
      .map(k => `${k}:${typeof parsed[k]}`)
      .join(', ');
    console.warn(`[RAG] Empty answer returned on attempt ${attempt + 1} (keys: ${keyShape || 'none'})`);

    if (attempt < 1) {
      return callRailwayRagBackend({
        ...params,
        _retryAttempt: attempt + 1
      });
    }

    throw new RagIntegrationError(
      502,
      'RAG_INVALID_RESPONSE',
      'The AI assistant returned an empty response for this question. Please rephrase your question or try again.'
    );
  }

  return {
    answer: candidateAnswer,
    sessionId: typeof parsed.session_id === 'string' && parsed.session_id.trim()
      ? parsed.session_id.trim()
      : params.sessionId,
    raw: parsed
  };
}

export async function clearRailwayRagSession(params: {
  jwtToken: string;
  sessionId: string;
  timeoutMs?: number;
}): Promise<{ cleared: boolean }> {
  const ragApiUrl = getRagApiUrl();
  if (!/^https?:\/\/.+/.test(ragApiUrl)) {
    throw new RagIntegrationError(
      503,
      'RAG_URL_INVALID',
      'AI assistant backend URL is not properly configured.'
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), params.timeoutMs ?? 8000);

  try {
    const res = await fetch(`${ragApiUrl}/clear-history/${encodeURIComponent(params.sessionId)}`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${params.jwtToken}`
      },
      signal: controller.signal
    });
    if (res.status === 401 || res.status === 403) {
      throw new RagIntegrationError(
        502,
        'RAG_AUTH_FAILED',
        'AI assistant authentication failed while clearing session history.'
      );
    }
    return { cleared: res.ok };
  } catch (err: any) {
    if (err instanceof RagIntegrationError) throw err;
    return { cleared: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function checkRailwayRagHealth(timeoutMs = 10_000): Promise<{
  reachable: boolean;
  healthy: boolean;
  statusCode?: number;
  timedOut?: boolean;
}> {
  const ragApiUrl = getRagApiUrl();
  if (!/^https?:\/\/.+/.test(ragApiUrl)) {
    return { reachable: false, healthy: false };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${ragApiUrl}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) {
      return { reachable: true, healthy: false, statusCode: res.status };
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const isHealthy = body?.status === 'healthy' || body?.status === 'ok';
    return { reachable: true, healthy: Boolean(isHealthy), statusCode: res.status };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { reachable: false, healthy: false, timedOut: true };
    }
    return { reachable: false, healthy: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function verifyRailwayRagJwtAuth(timeoutMs = 10_000): Promise<{
  authenticated: boolean;
  statusCode?: number;
  detail?: string;
  timedOut?: boolean;
}> {
  if (!isRagJwtSecretConfigured()) {
    return { authenticated: false };
  }

  const ragApiUrl = getRagApiUrl();
  if (!/^https?:\/\/.+/.test(ragApiUrl)) {
    return { authenticated: false };
  }

  // Note: PyJWT's options={"require": ["factory_id", ...]} in Python treats
  // `"factory_id": null` as a missing claim (`MissingRequiredClaimError`) and
  // returns HTTP 401. Use a valid non-null factory context for the auth probe.
  const probeJwt = signRagInternalJwt({
    userId: '__factoryops_probe__',
    role: 'SUPER_ADMIN',
    factoryId: 'FAC-001',
    factoryScope: 'SINGLE_FACTORY',
    queryScope: 'GENERAL'
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${ragApiUrl}/clear-history/__factoryops_auth_probe__`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${probeJwt}`
      },
      signal: controller.signal
    });
    let detail: string | undefined;
    if (!res.ok) {
      try {
        const body = (await res.json()) as Record<string, unknown>;
        if (typeof body?.detail === 'string') {
          detail = body.detail;
        } else if (typeof body?.message === 'string') {
          detail = body.message;
        }
      } catch {
        // Ignore non-JSON error body
      }
    }
    return { authenticated: res.ok, statusCode: res.status, ...(detail ? { detail } : {}) };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { authenticated: false, timedOut: true };
    }
    return { authenticated: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface RagAuthDiagnosticSummary {
  secretExists: boolean;
  secretLength: number;
  hasLeadingOrTrailingWhitespace: boolean;
  hasSurroundingQuotes: boolean;
  sha256Fingerprint: string | null;
  jwtSigningUsesConfiguredSecret: boolean;
  jwtCompatibility: {
    algorithm: string;
    issuer: string;
    audience: string;
    expiresInSeconds: number;
    hasIat: boolean;
    hasExp: boolean;
    claimKeys: string[];
  } | null;
  ragApiUrl: string;
  ragApiUrlSource: 'env' | 'default';
  ragHealth: {
    reachable: boolean;
    healthy: boolean;
    statusCode?: number;
    timedOut?: boolean;
  };
  ragAuthProbe: {
    authenticated: boolean;
    statusCode?: number;
    detail?: string;
    timedOut?: boolean;
  };
}

export async function getRagAuthDiagnostics(): Promise<RagAuthDiagnosticSummary> {
  const rawSecret = process.env.RAG_INTERNAL_JWT_SECRET;
  const trimmedSecret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
  const secretExists = trimmedSecret.length > 0;
  const secretLength = trimmedSecret.length;
  const hasLeadingOrTrailingWhitespace = typeof rawSecret === 'string' && rawSecret !== trimmedSecret;
  const hasSurroundingQuotes =
    secretLength >= 2 &&
    ((trimmedSecret.startsWith('"') && trimmedSecret.endsWith('"')) ||
      (trimmedSecret.startsWith("'") && trimmedSecret.endsWith("'")));

  const sha256Fingerprint =
    secretLength > 0
      ? crypto.createHash('sha256').update(trimmedSecret, 'utf8').digest('hex').slice(0, 12)
      : null;

  let jwtSigningUsesConfiguredSecret = false;
  let jwtCompatibility: RagAuthDiagnosticSummary['jwtCompatibility'] = null;

  if (secretExists) {
    try {
      const sampleToken = signRagInternalJwt({
        userId: 'USR-DIAG-CHECK',
        role: 'ADMIN',
        factoryId: 'FAC-001',
        factoryScope: 'SINGLE_FACTORY',
        queryScope: 'GENERAL'
      });
      const verified = jwt.verify(sampleToken, trimmedSecret, {
        algorithms: [RAG_JWT_ALGORITHM],
        issuer: RAG_JWT_ISSUER,
        audience: RAG_JWT_AUDIENCE
      }) as jwt.JwtPayload;

      jwtSigningUsesConfiguredSecret =
        verified?.sub === 'USR-DIAG-CHECK' &&
        verified?.iss === RAG_JWT_ISSUER &&
        verified?.aud === RAG_JWT_AUDIENCE &&
        verified?.role === 'ADMIN' &&
        verified?.factory_id === 'FAC-001' &&
        verified?.factory_scope === 'SINGLE_FACTORY' &&
        verified?.query_scope === 'GENERAL';

      jwtCompatibility = {
        algorithm: RAG_JWT_ALGORITHM,
        issuer: String(verified.iss || ''),
        audience: String(verified.aud || ''),
        expiresInSeconds:
          typeof verified.exp === 'number' && typeof verified.iat === 'number'
            ? verified.exp - verified.iat
            : 0,
        hasIat: typeof verified.iat === 'number',
        hasExp: typeof verified.exp === 'number',
        claimKeys: Object.keys(verified).sort()
      };
    } catch {
      jwtSigningUsesConfiguredSecret = false;
    }
  }

  const envUrlConfigured = typeof process.env.RAG_API_URL === 'string' && process.env.RAG_API_URL.trim().length > 0;
  const ragHealth = await checkRailwayRagHealth();
  const ragAuthProbe =
    secretExists && ragHealth.healthy
      ? await verifyRailwayRagJwtAuth()
      : { authenticated: false };

  return {
    secretExists,
    secretLength,
    hasLeadingOrTrailingWhitespace,
    hasSurroundingQuotes,
    sha256Fingerprint,
    jwtSigningUsesConfiguredSecret,
    jwtCompatibility,
    ragApiUrl: getRagApiUrl(),
    ragApiUrlSource: envUrlConfigured ? 'env' : 'default',
    ragHealth,
    ragAuthProbe
  };
}
