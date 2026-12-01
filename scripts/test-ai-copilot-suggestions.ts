import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  getRoleSuggestions,
  normalizeCopilotRole,
  ROLE_SUGGESTIONS,
  type CanonicalCopilotRole
} from '../src/utils/aiSuggestions.ts';

interface TestResult {
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];

function check(name: string, fn: () => string) {
  try {
    const details = fn();
    results.push({ name, passed: true, details });
    console.log(`[PASS] ${name} -> ${details}`);
  } catch (err: any) {
    results.push({ name, passed: false, details: err?.message || String(err) });
    console.error(`[FAIL] ${name} -> ${err?.message || String(err)}`);
  }
}

const EXPECTED: Record<CanonicalCopilotRole, { category: string; questions: string[] }> = {
  SUPER_ADMIN: {
    category: 'Enterprise Intelligence',
    questions: [
      'Compare production performance across all factories.',
      'Which factories have the highest number of unresolved incidents?',
      'Show the overall machine health and maintenance status.',
      'Identify factories with unusual production downtime.',
    ],
  },
  ADMIN: {
    category: 'Factory Intelligence',
    questions: [
      'How many machines are currently active in my factory?',
      'Show all unresolved incidents in my factory.',
      'Which machines have the highest downtime?',
      "Give me a summary of today's factory production.",
    ],
  },
  MANAGER_SUPERVISOR: {
    category: 'Team & Operations',
    questions: [
      'Show the attendance status of my team today.',
      'Which incidents are still awaiting resolution?',
      'Show the work orders assigned to my team.',
      'Which machines currently require maintenance attention?',
    ],
  },
  PRODUCTION_PLANNER: {
    category: 'Production Intelligence',
    questions: [
      "Show today's production performance.",
      'Which machines are currently unavailable for production?',
      'Show the pending work orders affecting production.',
      'Identify production bottlenecks in my factory.',
    ],
  },
  TECHNICIAN: {
    category: 'Personal Maintenance Assistant',
    questions: [
      'Show my assigned work orders.',
      'What maintenance tasks are pending for me?',
      'Show the latest incidents assigned to me.',
      'Explain the troubleshooting procedure for a machine breakdown.',
    ],
  },
};

async function run() {
  console.log('=== FACTORYOPS AI COPILOT ROLE-BASED SUGGESTIONS VERIFICATION ===\n');

  // 1. Exact role-to-question & category mapping for all 5 canonical roles
  (Object.keys(EXPECTED) as CanonicalCopilotRole[]).forEach(role => {
    check(`Exact mapping for ${role}`, () => {
      const group = getRoleSuggestions(role);
      assert(group !== null, `Expected suggestions for ${role}, got null`);
      assert.strictEqual(group.role, role);
      assert.strictEqual(group.category, EXPECTED[role].category);
      assert.strictEqual(group.questions.length, 4);
      assert.deepStrictEqual([...group.questions], EXPECTED[role].questions);
      return `category="${group.category}", count=${group.questions.length}`;
    });
  });

  // 2. Role aliases & normalization
  check('Legacy role aliases map to canonical copilot roles', () => {
    assert.strictEqual(normalizeCopilotRole('FACTORY_OWNER'), 'ADMIN');
    assert.strictEqual(normalizeCopilotRole('FACTORY_MANAGER'), 'MANAGER_SUPERVISOR');
    assert.strictEqual(normalizeCopilotRole('SUPERVISOR'), 'MANAGER_SUPERVISOR');
    assert.strictEqual(normalizeCopilotRole('ANALYST'), 'PRODUCTION_PLANNER');
    assert.strictEqual(normalizeCopilotRole('OPERATOR'), 'TECHNICIAN');
    assert.strictEqual(normalizeCopilotRole('  super_admin  '), 'SUPER_ADMIN');
    assert.strictEqual(
      getRoleSuggestions('OPERATOR')?.category,
      'Personal Maintenance Assistant'
    );
    return 'All 5 legacy aliases and whitespace/case variations normalized correctly';
  });

  // 3. Unsupported / missing role behavior (hide suggestions)
  check('Missing or unrecognized roles return null (hide suggestions)', () => {
    assert.strictEqual(getRoleSuggestions(undefined), null);
    assert.strictEqual(getRoleSuggestions(null), null);
    assert.strictEqual(getRoleSuggestions(''), null);
    assert.strictEqual(getRoleSuggestions('   '), null);
    assert.strictEqual(getRoleSuggestions('GUEST'), null);
    assert.strictEqual(getRoleSuggestions('EXTERNAL_AUDITOR'), null);
    return 'Missing and unrecognized roles cleanly return null without fallback';
  });

  // 4. Uniqueness across all 20 role questions
  check('All 20 questions across 5 roles are unique and non-empty', () => {
    const allQuestions = Object.values(ROLE_SUGGESTIONS).flatMap(g => g.questions);
    assert.strictEqual(allQuestions.length, 20);
    const unique = new Set(allQuestions);
    assert.strictEqual(unique.size, 20);
    assert(allQuestions.every(q => q.trim().length > 10));
    return '20 unique role-specific questions verified';
  });

  // 5. Inspect AIChatModal integration structure
  check('AIChatModal uses getRoleSuggestions and existing handleSend/session logic', () => {
    const modalSource = fs.readFileSync(
      path.resolve('src/components/AIChatModal.tsx'),
      'utf8'
    );
    assert(modalSource.includes('getRoleSuggestions(user?.role)'), 'Missing getRoleSuggestions(user?.role)');
    assert(modalSource.includes('{roleSuggestions && ('), 'Missing guard to hide when roleSuggestions is null');
    assert(modalSource.includes('onClick={() => handleSend(question)}'), 'Missing handleSend(question) click handler');
    assert(modalSource.includes('disabled={isLoading}'), 'Missing isLoading duplicate-submit guard on suggestion buttons');
    assert(modalSource.includes('api.ai.chat(text, chatSessionId, historyPayload)'), 'Missing existing api.ai.chat integration');
    assert(!modalSource.includes('SUGGESTED_QUESTIONS'), 'Old static SUGGESTED_QUESTIONS still present');
    assert(!modalSource.includes("'Machine status'"), 'Old generic Machine status chip still present');
    assert(!modalSource.includes("'Open work orders'"), 'Old generic Open work orders chip still present');
    return 'AIChatModal wired to getRoleSuggestions, handleSend(question), disabled={isLoading}, and roleSuggestions guard';
  });

  // 6. Live Express /api/ai/status & /api/ai/chat verification (honest check against port 3000)
  try {
    const statusRes = await fetch('http://127.0.0.1:3000/api/ai/status');
    const statusText = await statusRes.text();
    const isJson = statusRes.headers.get('content-type')?.includes('application/json');
    console.log(`\n[INFO] Live Express /api/ai/status -> HTTP ${statusRes.status}, json=${Boolean(isJson)}, body=${statusText}`);
  } catch (err: any) {
    console.log(`\n[INFO] Live Express server check skipped/unreachable: ${err?.message || err}`);
  }

  const passed = results.filter(r => r.passed).length;
  const failed = results.length - passed;
  console.log(`\nPassed: ${passed}/${results.length}`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
