import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export const DEFAULT_GUARDIAN_APP_URL = 'https://factoryops-guardian.onrender.com';
export const GUARDIAN_JWT_ALGORITHM = 'HS256' as const;
export const GUARDIAN_JWT_ISSUER = 'factoryops-app';
export const GUARDIAN_JWT_AUDIENCE = 'factoryops-guardian';
export const GUARDIAN_JWT_EXPIRES_IN_SECONDS = 60;

const FORBIDDEN_IDENTITY_BODY_FIELDS = new Set([
  'userid',
  'user_id',
  'sub',
  'role',
  'roles',
  'factory_id',
  'factoryid',
  'permissions',
  'iss',
  'aud',
  'iat',
  'exp',
  'jti',
  'jwt',
  'token',
  'email',
  'user',
  'is_admin',
  'isadmin'
]);

export class GuardianIntegrationError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'GuardianIntegrationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getGuardianAppUrl(): string {
  const raw = process.env.GUARDIAN_APP_URL?.trim();
  const candidate = raw || DEFAULT_GUARDIAN_APP_URL;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new GuardianIntegrationError(
      500,
      'GUARDIAN_URL_INVALID',
      'Configured GUARDIAN_APP_URL is not a valid URL.'
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GuardianIntegrationError(
      500,
      'GUARDIAN_URL_INVALID',
      'Configured GUARDIAN_APP_URL must use http or https.'
    );
  }

  return candidate.replace(/\/+$/, '');
}

export function getGuardianOrigin(url?: string): string {
  const target = url ?? getGuardianAppUrl();
  const parsed = new URL(target);
  return parsed.origin;
}

export function isGuardianBridgeSecretConfigured(): boolean {
  const secret = process.env.FACTORYOPS_BRIDGE_JWT_SECRET;
  return typeof secret === 'string' && secret.trim().length > 0;
}

function getGuardianBridgeSecret(): string {
  const secret = process.env.FACTORYOPS_BRIDGE_JWT_SECRET?.trim();
  if (!secret) {
    throw new GuardianIntegrationError(
      503,
      'GUARDIAN_SECRET_MISSING',
      'FactoryOps Guardian SSO is not configured. Missing FACTORYOPS_BRIDGE_JWT_SECRET on the server.'
    );
  }
  return secret;
}

/**
 * Ensures callers cannot attempt to supply identity, role, factory, or claim overrides
 * in the bridge-token request body.
 */
export function validateGuardianBridgeRequestBody(body: unknown): void {
  if (body === undefined || body === null) {
    return;
  }

  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new GuardianIntegrationError(
      400,
      'INVALID_REQUEST_BODY',
      'Request body must be an empty JSON object.'
    );
  }

  const keys = Object.keys(body as Record<string, unknown>);
  for (const key of keys) {
    if (FORBIDDEN_IDENTITY_BODY_FIELDS.has(key.toLowerCase())) {
      throw new GuardianIntegrationError(
        400,
        'IDENTITY_FIELDS_NOT_ALLOWED',
        `Request body must not include '${key}'. Identity is derived strictly from the authenticated session.`
      );
    }
  }
}

export interface IssuedGuardianBridgeToken {
  token: string;
  expiresIn: number;
  guardianUrl: string;
}

/**
 * Issues a short-lived HS256 bridge JWT identifying strictly the authenticated FactoryOps user ID.
 * Required claims: sub, iss, aud, iat, exp (60s), jti.
 * Role, factory_id, and permissions are intentionally omitted so Guardian resolves them authoritatively.
 */
export function signGuardianBridgeJwt(userId: string): IssuedGuardianBridgeToken {
  const trimmedUserId = typeof userId === 'string' ? userId.trim() : '';
  if (!trimmedUserId) {
    throw new GuardianIntegrationError(
      401,
      'INVALID_SESSION_USER',
      'Authenticated session is missing a valid user ID.'
    );
  }

  const secret = getGuardianBridgeSecret();
  const guardianUrl = getGuardianAppUrl();
  const jti = crypto.randomUUID();

  const token = jwt.sign({}, secret, {
    algorithm: GUARDIAN_JWT_ALGORITHM,
    subject: trimmedUserId,
    issuer: GUARDIAN_JWT_ISSUER,
    audience: GUARDIAN_JWT_AUDIENCE,
    expiresIn: GUARDIAN_JWT_EXPIRES_IN_SECONDS,
    jwtid: jti
  });

  return {
    token,
    expiresIn: GUARDIAN_JWT_EXPIRES_IN_SECONDS,
    guardianUrl
  };
}
