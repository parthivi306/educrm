/**
 * Who may do what. Every staff route names one of these actions, the server
 * decides from this table, and the test suite calls every route as every role.
 *
 *   own   students assigned to this person, or covered by them
 *   team  students in this person's team
 *   all   business-wide, but only as counts, alerts and references
 */
export type Role = 'counsellor' | 'lead' | 'manager' | 'it';
export type Scope = 'own' | 'team' | 'all';

export const ROLES: Role[] = ['counsellor', 'lead', 'manager', 'it'];

export const ROLE_LABEL: Record<Role, string> = {
  counsellor: 'Counsellor',
  lead: 'Team lead',
  manager: 'Manager',
  it: 'IT approver',
};

type Grants = Partial<Record<Role, Scope>>;

export const POLICY = {
  'session.use': { counsellor: 'own', lead: 'own', manager: 'own', it: 'own' },

  // Student records
  'today.read': { counsellor: 'own' },
  'student.list': { counsellor: 'own', lead: 'team' },
  'student.read': { counsellor: 'own', lead: 'team' },
  'student.accept': { counsellor: 'own', lead: 'own' },
  'student.contact': { counsellor: 'own', lead: 'own' },
  'student.record': { counsellor: 'own', lead: 'own' },
  'student.identity': { counsellor: 'own', lead: 'team' },
  'application.write': { counsellor: 'own', lead: 'own' },
  'application.share': { counsellor: 'own', lead: 'own' },
  'programme.read': { counsellor: 'own', lead: 'team' },
  'programme.write': { lead: 'team', manager: 'all' },

  // Team
  'team.read': { lead: 'team' },
  'student.reassign': { lead: 'team' },
  'student.takeover': { lead: 'team' },
  'shift.write': { lead: 'team' },

  // Business and security
  'business.read': { manager: 'all' },
  'audit.read': { manager: 'all' },
  'alert.read': { manager: 'all', it: 'all' },
  'alert.resolve': { manager: 'all', it: 'all' },
  'access.revoke': { manager: 'all', it: 'all' },

  // Browsers and networks
  'device.read': { manager: 'all', it: 'all' },
  'device.approve': { it: 'all' },
  'network.write': { it: 'all' },
  'person.access': { it: 'all' },
  'form.write': { it: 'all' },

  // Granted to nobody. The routes exist so that an attempt is refused and recorded.
  'contact.reveal': {},
  'student.export': {},
} as const satisfies Record<string, Grants>;

export type Action = keyof typeof POLICY;

export function scopeFor(role: Role, action: Action): Scope | null {
  return (POLICY[action] as Grants)[role] ?? null;
}

export const can = (role: Role, action: Action): boolean => scopeFor(role, action) !== null;
