import type {
  Incident,
  Machine,
  SOP,
  TechnicianIncidentAssignment,
  User,
  WorkOrder
} from '../types/index.ts';

export type CanonicalCopilotRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'MANAGER_SUPERVISOR'
  | 'PRODUCTION_PLANNER'
  | 'TECHNICIAN';

export interface SuggestionContext {
  user?: Pick<User, 'id' | 'name' | 'email' | 'role' | 'factory_id' | 'factory_name'> | null;
  factoryCount?: number;
  machines?: Machine[];
  incidents?: Incident[];
  workOrders?: WorkOrder[];
  technicianAssignments?: TechnicianIncidentAssignment[];
  sops?: SOP[];
}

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
  OPERATOR: 'TECHNICIAN'
};

const CLOSED_WO_STATUSES = new Set(['completed', 'closed', 'cancelled']);
const CLOSED_INCIDENT_STATUSES = new Set(['resolved', 'closed']);
const CLOSED_ASSIGNMENT_STATUSES = new Set(['VERIFIED', 'CLOSED', 'REJECTED']);

function stripRoleSuffix(rawName?: string | null): string {
  if (!rawName || typeof rawName !== 'string') return '';
  return rawName.replace(/\s*\([^)]*\)\s*$/g, '').trim();
}

function matchesUserName(candidate?: string | null, cleanName?: string): boolean {
  if (!candidate || !cleanName) return false;
  const normCandidate = stripRoleSuffix(candidate).toLowerCase();
  const normTarget = cleanName.toLowerCase();
  return normCandidate.length > 0 && normCandidate === normTarget;
}

function isOverdueDate(rawDate?: string | null): boolean {
  if (!rawDate) return false;
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.getTime() < Date.now();
}

/**
 * Default schema-grounded suggestions per role.
 * Every question maps strictly to real FactoryOps tables:
 * machines, production, maintenance, incidents, work_orders, sops,
 * attendance_records, and technician_incident_assignments.
 * Never references nonexistent tables (e.g. team_id, production_orders).
 */
export const ROLE_SUGGESTIONS: Record<CanonicalCopilotRole, RoleSuggestionGroup> = {
  SUPER_ADMIN: {
    role: 'SUPER_ADMIN',
    category: 'Enterprise Intelligence',
    questions: [
      'Which machines currently have unresolved incidents or warnings?',
      'Summarize overall machine health, OEE, and maintenance status.',
      'Which machines have the highest unplanned downtime?',
      'List all overdue or pending work orders.'
    ]
  },
  ADMIN: {
    role: 'ADMIN',
    category: 'Factory Intelligence',
    questions: [
      'How many machines are currently active in my factory?',
      'Show all unresolved incidents in my factory.',
      'Which work orders are currently open or overdue?',
      'Summarize production output, defects, and top downtime machines.'
    ]
  },
  MANAGER_SUPERVISOR: {
    role: 'MANAGER_SUPERVISOR',
    category: 'Operations & Supervision',
    questions: [
      'Show the latest technician incident assignments and their status.',
      'Which incidents are currently unresolved?',
      'Show open, in-progress, and pending-parts work orders.',
      'Which machines currently require maintenance attention?'
    ]
  },
  PRODUCTION_PLANNER: {
    role: 'PRODUCTION_PLANNER',
    category: 'Production Intelligence',
    questions: [
      'Summarize recent production performance, OEE, and defect units.',
      'Which production lines or machines have the most unplanned downtime?',
      'Show open work orders that may affect machine availability.',
      'Compare production output and downtime across shifts.'
    ]
  },
  TECHNICIAN: {
    role: 'TECHNICIAN',
    category: 'Personal Maintenance Assistant',
    questions: [
      'What is the attendance check-in policy?',
      'What is the FactoryOps maintenance management process?',
      'Explain the CNC milling warm-up and zero referencing protocol.',
      'Which machines currently have unresolved incidents in the factory?'
    ]
  }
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

function buildSuperAdminSuggestions(context?: SuggestionContext): RoleSuggestionGroup {
  if (context?.factoryCount && context.factoryCount > 1) {
    return {
      role: 'SUPER_ADMIN',
      category: 'Enterprise Intelligence',
      questions: [
        'Compare production performance and OEE across all factories.',
        'Which factories have the highest number of unresolved incidents?',
        'Show the overall machine health and maintenance status.',
        'Which machines have the highest unplanned downtime?'
      ]
    };
  }
  return ROLE_SUGGESTIONS.SUPER_ADMIN;
}

function buildManagerSuggestions(context?: SuggestionContext): RoleSuggestionGroup {
  const assignments = context?.technicianAssignments ?? [];
  const hasPendingVerification = assignments.some(
    a => String(a.status || '').toUpperCase() === 'RESOLVED_PENDING_VERIFICATION'
  );

  return {
    role: 'MANAGER_SUPERVISOR',
    category: 'Operations & Supervision',
    questions: [
      hasPendingVerification
        ? 'Which completed technician assignments are pending verification?'
        : 'Show the latest technician incident assignments and their status.',
      'Which incidents are currently unresolved?',
      'Show open, in-progress, and pending-parts work orders.',
      'Which machines currently require maintenance attention?'
    ]
  };
}

function buildTechnicianSuggestions(context?: SuggestionContext): RoleSuggestionGroup {
  const user = context?.user;
  if (!user) {
    return ROLE_SUGGESTIONS.TECHNICIAN;
  }

  const userId = String(user.id || '').trim();
  const cleanName = stripRoleSuffix(user.name);
  const workOrders = context?.workOrders ?? [];
  const incidents = context?.incidents ?? [];
  const assignments = context?.technicianAssignments ?? [];
  const sops = context?.sops ?? [];

  const myOpenWorkOrders = workOrders.filter(wo => {
    const status = String(wo.status || '').toLowerCase();
    if (CLOSED_WO_STATUSES.has(status)) return false;
    return (
      (userId && wo.technician_id === userId) ||
      (userId && wo.assigned_to === userId) ||
      matchesUserName(wo.assigned_to, cleanName) ||
      matchesUserName(wo.technician_name, cleanName)
    );
  });

  const myOverdueWorkOrders = myOpenWorkOrders.filter(wo => isOverdueDate(wo.due_date));

  const myOpenAssignments = assignments.filter(a => {
    const status = String(a.status || '').toUpperCase();
    if (CLOSED_ASSIGNMENT_STATUSES.has(status)) return false;
    return (
      (userId && a.technician_id === userId) ||
      matchesUserName(a.technician_name, cleanName)
    );
  });

  const myOpenIncidents = incidents.filter(inc => {
    const status = String(inc.status || '').toLowerCase();
    if (CLOSED_INCIDENT_STATUSES.has(status)) return false;
    return (
      (userId && inc.technician_id === userId) ||
      matchesUserName(inc.technician_name, cleanName)
    );
  });

  const linkedMachineIds = Array.from(
    new Set(
      [
        ...myOpenAssignments.map(a => a.machine_id),
        ...myOpenWorkOrders.map(wo => wo.machine_id),
        ...myOpenIncidents.map(inc => inc.machine_id)
      ]
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map(id => id.trim())
    )
  );

  const primaryMachine = linkedMachineIds[0] || null;
  const firstSopTitle = sops.find(s => typeof s.title === 'string' && s.title.trim().length > 0)?.title;

  const q1 =
    myOpenWorkOrders.length > 0
      ? 'Show my assigned work orders and their current status.'
      : myOpenAssignments.length > 0
        ? 'Show the incident assignments waiting for my action.'
        : 'What is the attendance check-in policy?';

  const q2 =
    myOverdueWorkOrders.length > 0
      ? 'Which of my assigned work orders are overdue?'
      : myOpenAssignments.length > 0
        ? 'What troubleshooting steps apply to my assigned incident?'
        : 'What is the FactoryOps maintenance management process?';

  const q3 =
    myOpenIncidents.length > 0 || myOpenAssignments.length > 0
      ? 'Show unresolved incidents assigned to me.'
      : primaryMachine
        ? `Show recent maintenance history for ${primaryMachine}.`
        : firstSopTitle
          ? `Summarize the SOP: ${firstSopTitle}.`
          : 'Explain the CNC milling warm-up and zero referencing protocol.';

  const q4 = primaryMachine
    ? `What is the current health status and recent downtime for ${primaryMachine}?`
    : 'Which machines currently have unresolved incidents in the factory?';

  return {
    role: 'TECHNICIAN',
    category: 'Personal Maintenance Assistant',
    questions: [q1, q2, q3, q4]
  };
}

export function getRoleSuggestions(
  role?: string | null,
  context?: SuggestionContext
): RoleSuggestionGroup | null {
  const canonicalRole = normalizeCopilotRole(role);
  if (!canonicalRole) return null;

  switch (canonicalRole) {
    case 'SUPER_ADMIN':
      return buildSuperAdminSuggestions(context);
    case 'MANAGER_SUPERVISOR':
      return buildManagerSuggestions(context);
    case 'TECHNICIAN':
      return buildTechnicianSuggestions(context);
    case 'ADMIN':
    case 'PRODUCTION_PLANNER':
    default:
      return ROLE_SUGGESTIONS[canonicalRole];
  }
}
