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

async function run() {
  console.log('=== FACTORYOPS AI COPILOT ROLE-BASED SUGGESTIONS VERIFICATION ===\n');

  const canonicalRoles: CanonicalCopilotRole[] = [
    'SUPER_ADMIN',
    'ADMIN',
    'MANAGER_SUPERVISOR',
    'PRODUCTION_PLANNER',
    'TECHNICIAN'
  ];

  // 1. All 5 canonical roles return 4 non-empty, schema-grounded questions
  canonicalRoles.forEach(role => {
    check(`Schema-grounded suggestions for ${role}`, () => {
      const group = getRoleSuggestions(role);
      assert(group !== null, `Expected suggestions for ${role}, got null`);
      assert.strictEqual(group.role, role);
      assert.strictEqual(group.questions.length, 4);
      for (const q of group.questions) {
        assert(!/\bmy team\b/i.test(q), `Must not reference nonexistent team assignment: ${q}`);
        assert(!/\bproduction orders\b/i.test(q), `Must not reference nonexistent production_orders table: ${q}`);
        assert(!/\bmy machines\b/i.test(q), `Default suggestions must not assume assigned machines: ${q}`);
      }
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
    return 'All 5 legacy aliases and whitespace/case variations normalized correctly';
  });

  // 3. Unsupported / missing role behavior
  check('Missing or unrecognized roles return null', () => {
    assert.strictEqual(getRoleSuggestions(undefined), null);
    assert.strictEqual(getRoleSuggestions(null), null);
    assert.strictEqual(getRoleSuggestions(''), null);
    assert.strictEqual(getRoleSuggestions('GUEST'), null);
    return 'Missing and unrecognized roles cleanly return null';
  });

  // 4. All 20 default questions are distinct
  check('All 20 default questions across 5 roles are unique', () => {
    const all = Object.values(ROLE_SUGGESTIONS).flatMap(g => g.questions);
    assert.strictEqual(all.length, 20);
    assert.strictEqual(new Set(all).size, 20);
    return '20 unique default questions verified';
  });

  // 5. Personalized technician WITH open work orders & overdue WO & assignment
  check('Technician with open/overdue WOs and assignments gets personalized prompts', () => {
    const group = getRoleSuggestions('TECHNICIAN', {
      user: {
        id: 'USR-T1',
        name: 'Vikram Singh (Automation & Robotics Tech)',
        email: 'vikram@factoryops.com',
        role: 'TECHNICIAN',
        factory_id: 'FAC-001'
      },
      workOrders: [
        {
          id: 'WO-1',
          machine_id: 'M013',
          title: 'Bearing Check',
          priority: 'High',
          status: 'Open',
          assigned_to: 'Vikram Singh',
          due_date: '2020-01-01',
          estimated_hours: 2
        } as any
      ],
      technicianAssignments: [
        {
          id: 'ASN-1',
          incident_id: 'INC-1',
          machine_id: 'M013',
          technician_id: 'USR-T1',
          technician_name: 'Vikram Singh',
          status: 'PENDING ACCEPTANCE'
        } as any
      ]
    });
    assert(group !== null);
    assert(group.questions.some(q => /my assigned work orders/i.test(q)));
    assert(group.questions.some(q => /overdue/i.test(q)));
    assert(group.questions.some(q => q.includes('M013')));
    return `Personalized for open WO + overdue + M013`;
  });

  // 6. Personalized technician WITH ONLY pending incident assignment (0 WOs)
  check('Technician with 0 WOs and 1 pending assignment avoids misleading WO question', () => {
    const group = getRoleSuggestions('TECHNICIAN', {
      user: {
        id: 'USR-T2',
        name: 'Anil Sharma (Technician)',
        email: 'anil@factoryops.com',
        role: 'TECHNICIAN',
        factory_id: 'FAC-001'
      },
      workOrders: [],
      technicianAssignments: [
        {
          id: 'ASN-2',
          incident_id: 'INC-0083',
          machine_id: 'M005',
          technician_id: 'USR-T2',
          technician_name: 'Anil Sharma',
          status: 'PENDING ACCEPTANCE'
        } as any
      ]
    });
    assert(group !== null);
    assert(group.questions.every(q => !/my assigned work orders/i.test(q)), 'Must not suggest assigned WOs when user has 0');
    assert(group.questions.some(q => /incident assignments/i.test(q)));
    assert(group.questions.some(q => q.includes('M005')));
    return 'No misleading WO prompt; surfaced assignment and M005';
  });

  // 7. Personalized technician WITH ZERO assignments/WOs/incidents
  check('Technician with 0 assignments avoids misleading personal prompts', () => {
    const group = getRoleSuggestions('TECHNICIAN', {
      user: {
        id: 'USR-T3',
        name: 'Praveen Nair (Technician)',
        email: 'praveen@factoryops.com',
        role: 'TECHNICIAN',
        factory_id: 'FAC-001'
      },
      workOrders: [],
      incidents: [],
      technicianAssignments: []
    });
    assert(group !== null);
    for (const q of group.questions) {
      assert(!/\bmy\b/i.test(q), `Must not use "my ..." when technician has no assignments: ${q}`);
    }
    return 'Zero misleading personal prompts for unassigned technician';
  });

  // 8. MANAGER_SUPERVISOR adapts when pending verification exists
  check('MANAGER_SUPERVISOR surfaces pending verification assignments when present', () => {
    const withPending = getRoleSuggestions('MANAGER_SUPERVISOR', {
      technicianAssignments: [
        { id: 'ASN-9', status: 'RESOLVED_PENDING_VERIFICATION' } as any
      ]
    });
    assert(withPending?.questions[0].toLowerCase().includes('pending verification'));
    return 'Surfaced pending verification prompt accurately';
  });

  // 9. SUPER_ADMIN adapts multi-factory vs single-factory
  check('SUPER_ADMIN adapts multi-factory comparison when factoryCount > 1', () => {
    const single = getRoleSuggestions('SUPER_ADMIN', { factoryCount: 1 });
    const multi = getRoleSuggestions('SUPER_ADMIN', { factoryCount: 3 });
    assert(single && !single.questions[0].toLowerCase().includes('across all factories'));
    assert(multi && multi.questions[0].toLowerCase().includes('across all factories'));
    return 'Adapts cleanly between single-factory and multi-factory modes';
  });

  // 10. AIChatModal integration structure
  check('AIChatModal passes real user and operational context to getRoleSuggestions', () => {
    const modalSource = fs.readFileSync(
      path.resolve('src/components/AIChatModal.tsx'),
      'utf8'
    );
    assert(modalSource.includes('getRoleSuggestions(user?.role,'), 'Missing contextual getRoleSuggestions call');
    assert(modalSource.includes('technicianAssignments'), 'Missing technicianAssignments context');
    assert(modalSource.includes('onClick={() => handleSend(question)}'), 'Missing handleSend(question)');
    assert(modalSource.includes('disabled={isLoading}'), 'Missing isLoading guard');
    assert(modalSource.includes('overflow-x-hidden'), 'Chat scroll container must prevent horizontal overflow');
    return 'AIChatModal properly wired to contextual suggestions and overflow-safe ChatMarkdown';
  });

  try {
    const statusRes = await fetch('http://127.0.0.1:3000/api/ai/status');
    const statusText = await statusRes.text();
    console.log(`\n[INFO] Live Express /api/ai/status -> HTTP ${statusRes.status}, body=${statusText}`);
  } catch (err: any) {
    console.log(`\n[INFO] Live Express server check skipped: ${err?.message || err}`);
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
