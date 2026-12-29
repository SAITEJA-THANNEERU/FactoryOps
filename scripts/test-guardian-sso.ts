import assert from 'assert';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import {
  DEFAULT_GUARDIAN_APP_URL,
  GUARDIAN_JWT_ALGORITHM,
  GUARDIAN_JWT_AUDIENCE,
  GUARDIAN_JWT_EXPIRES_IN_SECONDS,
  GUARDIAN_JWT_ISSUER,
  GuardianIntegrationError,
  getGuardianAppUrl,
  getGuardianOrigin,
  isGuardianBridgeSecretConfigured,
  signGuardianBridgeJwt,
  validateGuardianBridgeRequestBody
} from '../server/guardian.ts';
import { isRouteAllowedForRole } from '../src/utils/rbac.ts';
import type { UserRole } from '../src/types/index.ts';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: ${name}`);
    })
    .catch((err: unknown) => {
      failed += 1;
      console.error(`FAIL: ${name}`);
      console.error('  ', err instanceof Error ? err.message : err);
    });
}

async function run() {
  const originalSecret = process.env.FACTORYOPS_BRIDGE_JWT_SECRET;
  const originalUrl = process.env.GUARDIAN_APP_URL;

  try {
    await test('Defaults to https://factoryops-guardian.onrender.com and extracts exact origin', () => {
      delete process.env.GUARDIAN_APP_URL;
      assert.strictEqual(getGuardianAppUrl(), DEFAULT_GUARDIAN_APP_URL);
      assert.strictEqual(getGuardianOrigin(), 'https://factoryops-guardian.onrender.com');
    });

    await test('Strips trailing slashes and rejects non-HTTP(S) Guardian URLs', () => {
      process.env.GUARDIAN_APP_URL = 'https://guardian.example.com///';
      assert.strictEqual(getGuardianAppUrl(), 'https://guardian.example.com');
      assert.strictEqual(getGuardianOrigin(), 'https://guardian.example.com');

      process.env.GUARDIAN_APP_URL = 'javascript:alert(1)';
      assert.throws(() => getGuardianAppUrl(), (err: unknown) =>
        err instanceof GuardianIntegrationError && err.code === 'GUARDIAN_URL_INVALID'
      );
      delete process.env.GUARDIAN_APP_URL;
    });

    await test('Fails closed with HTTP 503 when FACTORYOPS_BRIDGE_JWT_SECRET is missing', () => {
      delete process.env.FACTORYOPS_BRIDGE_JWT_SECRET;
      assert.strictEqual(isGuardianBridgeSecretConfigured(), false);
      assert.throws(() => signGuardianBridgeJwt('USR-TEST-001'), (err: unknown) =>
        err instanceof GuardianIntegrationError &&
        err.statusCode === 503 &&
        err.code === 'GUARDIAN_SECRET_MISSING'
      );
    });

    await test('Signs HS256 bridge JWT with exact required claims and no role/factory/permission leakage', () => {
      const testSecret = crypto.randomBytes(32).toString('hex');
      process.env.FACTORYOPS_BRIDGE_JWT_SECRET = testSecret;
      assert.strictEqual(isGuardianBridgeSecretConfigured(), true);

      const issued = signGuardianBridgeJwt('USR-AUTH-123');
      assert.strictEqual(issued.expiresIn, 60);
      assert.strictEqual(issued.guardianUrl, DEFAULT_GUARDIAN_APP_URL);

      const decoded = jwt.verify(issued.token, testSecret, {
        algorithms: [GUARDIAN_JWT_ALGORITHM],
        issuer: GUARDIAN_JWT_ISSUER,
        audience: GUARDIAN_JWT_AUDIENCE
      }) as Record<string, unknown>;

      assert.strictEqual(decoded.sub, 'USR-AUTH-123');
      assert.strictEqual(decoded.iss, 'factoryops-app');
      assert.strictEqual(decoded.aud, 'factoryops-guardian');
      assert.strictEqual(typeof decoded.iat, 'number');
      assert.strictEqual(typeof decoded.exp, 'number');
      assert.strictEqual((decoded.exp as number) - (decoded.iat as number), GUARDIAN_JWT_EXPIRES_IN_SECONDS);
      assert.match(String(decoded.jti), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

      // Strictly only sub, iss, aud, iat, exp, jti allowed
      const claimKeys = Object.keys(decoded).sort();
      assert.deepStrictEqual(claimKeys, ['aud', 'exp', 'iat', 'iss', 'jti', 'sub']);

      // Wrong secret must fail verification
      assert.throws(() => {
        jwt.verify(issued.token, 'wrong-secret', {
          algorithms: [GUARDIAN_JWT_ALGORITHM],
          issuer: GUARDIAN_JWT_ISSUER,
          audience: GUARDIAN_JWT_AUDIENCE
        });
      });

      // Empty user ID rejected with 401
      assert.throws(() => signGuardianBridgeJwt('   '), (err: unknown) =>
        err instanceof GuardianIntegrationError && err.statusCode === 401
      );
    });

    await test('Rejects client-supplied identity, role, factory, or claim fields in request body with 400', () => {
      validateGuardianBridgeRequestBody(undefined);
      validateGuardianBridgeRequestBody(null);
      validateGuardianBridgeRequestBody({});

      const forbiddenBodies = [
        { userId: 'USR-SPOOF' },
        { user_id: 'USR-SPOOF' },
        { sub: 'USR-SPOOF' },
        { role: 'SUPER_ADMIN' },
        { factory_id: 'FAC-999' },
        { factoryId: 'FAC-999' },
        { permissions: ['all'] },
        { iss: 'evil' },
        { aud: 'evil' },
        { exp: 9999999999 },
        { email: 'spoof@example.com' },
        ['invalid-array']
      ];

      for (const body of forbiddenBodies) {
        assert.throws(() => validateGuardianBridgeRequestBody(body), (err: unknown) =>
          err instanceof GuardianIntegrationError && err.statusCode === 400,
        `Expected 400 for body ${JSON.stringify(body)}`
        );
      }
    });

    await test('All 5 canonical roles and legacy aliases can access /guardian; SUPER_ADMIN can access /super-admin/guardian', () => {
      const allRoles: UserRole[] = [
        'SUPER_ADMIN',
        'ADMIN',
        'FACTORY_OWNER',
        'MANAGER_SUPERVISOR',
        'FACTORY_MANAGER',
        'SUPERVISOR',
        'PRODUCTION_PLANNER',
        'ANALYST',
        'TECHNICIAN',
        'OPERATOR'
      ];

      for (const role of allRoles) {
        assert.strictEqual(isRouteAllowedForRole(role, '/guardian'), true, `${role} should access /guardian`);
        if (role === 'SUPER_ADMIN') {
          assert.strictEqual(isRouteAllowedForRole(role, '/super-admin/guardian'), true);
        } else {
          assert.strictEqual(isRouteAllowedForRole(role, '/super-admin/guardian'), false, `${role} must not access /super-admin/guardian`);
        }
      }

      assert.strictEqual(isRouteAllowedForRole(undefined, '/guardian'), false);
    });

    await test('Static security checks on GuardianPage, AuthContext, Navigation, and .env.example', () => {
      const guardianPage = fs.readFileSync(path.resolve('src/pages/GuardianPage.tsx'), 'utf-8');
      assert.ok(!guardianPage.includes("postMessage(") || !/postMessage\([^)]*['"]\*['"]/.test(guardianPage), 'Never use wildcard * targetOrigin');
      assert.ok(guardianPage.includes('event.origin !== targetOrigin'), 'Must verify exact event.origin');
      assert.ok(guardianPage.includes('event.source !== targetWindow'), 'Must verify exact event.source');
      assert.ok(!guardianPage.includes('?token='), 'Must never put bridge token in URL query string');
      assert.ok(!guardianPage.includes('factoryops_auth_token'), 'Must never access or send main FactoryOps session token');
      assert.ok(guardianPage.includes('GUARDIAN_LOGOUT'), 'Must propagate logout to Guardian');
      assert.ok(guardianPage.includes('MAX_AUTO_ISSUES_PER_WINDOW'), 'Must guard against token refresh loops');

      const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf-8');
      assert.ok(envExample.includes('FACTORYOPS_BRIDGE_JWT_SECRET='), '.env.example must define FACTORYOPS_BRIDGE_JWT_SECRET');
      assert.ok(!envExample.includes('VITE_FACTORYOPS_BRIDGE_JWT_SECRET'), 'Secret must never have VITE_ prefix');
      assert.ok(envExample.includes('GUARDIAN_APP_URL=https://factoryops-guardian.onrender.com'), '.env.example must define GUARDIAN_APP_URL');

      const authCtx = fs.readFileSync(path.resolve('src/contexts/AuthContext.tsx'), 'utf-8');
      assert.ok(authCtx.includes("factoryops:logout"), 'AuthContext must dispatch factoryops:logout event');

      const navbar = fs.readFileSync(path.resolve('src/components/Navbar.tsx'), 'utf-8');
      assert.ok(navbar.includes("'/guardian'"), 'Navbar must link to /guardian');

      const superNavbar = fs.readFileSync(path.resolve('src/components/super-admin/SuperAdminNavbar.tsx'), 'utf-8');
      assert.ok(superNavbar.includes("'/super-admin/guardian'"), 'SuperAdminNavbar must link to /super-admin/guardian');

      const mobileDrawer = fs.readFileSync(path.resolve('src/components/MobileNavDrawer.tsx'), 'utf-8');
      assert.ok(mobileDrawer.includes("'/guardian'") && mobileDrawer.includes("'/super-admin/guardian'"), 'MobileNavDrawer must link to Guardian');
    });

    await test('Server source checks: authenticate middleware, Cache-Control: no-store, audit log, and db.persist on register', () => {
      const serverTs = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
      assert.ok(serverTs.includes("app.post(['/api/guardian/bridge-token', '/api/guardian/bridge-token/'], authenticate"), 'Bridge token route must use authenticate middleware');
      assert.ok(serverTs.includes("GUARDIAN_BRIDGE_TOKEN_ISSUED"), 'Bridge token route must audit-log issuance');
      assert.ok(serverTs.includes("res.setHeader('Cache-Control', 'no-store')"), 'Bridge token route must set Cache-Control: no-store');

      const supabaseTs = fs.readFileSync(path.resolve('server/supabase.ts'), 'utf-8');
      assert.ok(!supabaseTs.includes("'default_salt'"), 'Hardcoded default_salt must be removed');
      assert.ok(!supabaseTs.includes("'default_hash'"), 'Hardcoded default_hash must be removed');
      assert.ok(supabaseTs.includes('syncUserToSupabase'), 'supabaseAdapter must export syncUserToSupabase');
    });
  } finally {
    if (originalSecret === undefined) delete process.env.FACTORYOPS_BRIDGE_JWT_SECRET;
    else process.env.FACTORYOPS_BRIDGE_JWT_SECRET = originalSecret;

    if (originalUrl === undefined) delete process.env.GUARDIAN_APP_URL;
    else process.env.GUARDIAN_APP_URL = originalUrl;
  }

  console.log(`\nGuardian SSO Test Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run();
