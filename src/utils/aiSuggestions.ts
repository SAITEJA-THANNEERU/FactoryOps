export type CanonicalCopilotRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'MANAGER_SUPERVISOR'
  | 'PRODUCTION_PLANNER'
  | 'TECHNICIAN';

export interface RoleSuggestionGroup {
  role: CanonicalCopilotRole;
  category: string;
  questions: readonly [string, string, string, string];
}

const ROLE_ALIASES: Record<string, CanonicalCopilotRole> = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  FACTORY_OWNER: 'ADMIN',
  MANAGER_SUPERVISOR: 'MANAGER_SUPERVISOR',
  FACTORY_MANAGER: 'MANAGER_SUPERVISOR',
  SUPERVISOR: 'MANAGER_SUPERVISOR',
  PRODUCTION_PLANNER: 'PRODUCTION_PLANNER',
  ANALYST: 'PRODUCTION_PLANNER',
  TECHNICIAN: 'TECHNICIAN',
  OPERATOR: 'TECHNICIAN',
};

export const ROLE_SUGGESTIONS: Record<CanonicalCopilotRole, RoleSuggestionGroup> = {
  SUPER_ADMIN: {
    role: 'SUPER_ADMIN',
    category: 'Enterprise Intelligence',
    questions: [
      'Compare production performance across all factories.',
      'Which factories have the highest number of unresolved incidents?',
      'Show the overall machine health and maintenance status.',
      'Identify factories with unusual production downtime.',
    ],
  },
  ADMIN: {
    role: 'ADMIN',
    category: 'Factory Intelligence',
    questions: [
      'How many machines are currently active in my factory?',
      'Show all unresolved incidents in my factory.',
      'Which machines have the highest downtime?',
      "Give me a summary of today's factory production.",
    ],
  },
  MANAGER_SUPERVISOR: {
    role: 'MANAGER_SUPERVISOR',
    category: 'Team & Operations',
    questions: [
      'Show the attendance status of my team today.',
      'Which incidents are still awaiting resolution?',
      'Show the work orders assigned to my team.',
      'Which machines currently require maintenance attention?',
    ],
  },
  PRODUCTION_PLANNER: {
    role: 'PRODUCTION_PLANNER',
    category: 'Production Intelligence',
    questions: [
      "Show today's production performance.",
      'Which machines are currently unavailable for production?',
      'Show the pending work orders affecting production.',
      'Identify production bottlenecks in my factory.',
    ],
  },
  TECHNICIAN: {
    role: 'TECHNICIAN',
    category: 'Personal Maintenance Assistant',
    questions: [
      'Show my assigned work orders.',
      'What maintenance tasks are pending for me?',
      'Show the latest incidents assigned to me.',
      'Explain the troubleshooting procedure for a machine breakdown.',
    ],
  },
};

export function normalizeCopilotRole(role?: string | null): CanonicalCopilotRole | null {
  if (!role || typeof role !== 'string') {
    return null;
  }
  const normalized = role.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(ROLE_ALIASES, normalized)
    ? ROLE_ALIASES[normalized]
    : null;
}

export function getRoleSuggestions(role?: string | null): RoleSuggestionGroup | null {
  const canonicalRole = normalizeCopilotRole(role);
  return canonicalRole ? ROLE_SUGGESTIONS[canonicalRole] : null;
}
