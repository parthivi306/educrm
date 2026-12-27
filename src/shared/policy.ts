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

  // People. IT prepares an account. Whoever answers for that person's work says yes, and can stop it.
  'people.read': { lead: 'team', manager: 'all' },
  'person.approve': { lead: 'team', manager: 'all' },
  'person.stop': { lead: 'team', manager: 'all', it: 'all' },
  'person.access': { it: 'all' },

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

/** The lines of the table people ask about, in plain words. The answers on screen still come from POLICY. */
export const RIGHTS: Array<{ title: string; lines: Array<[Action, string]> }> = [
  { title: 'Students', lines: [
    ['student.read', 'Open a student and the timeline'], ['student.contact', 'Write, call and plan'], ['student.reassign', 'Move a student to somebody else'],
    ['application.share', 'Share details with a university, once the student agrees'], ['contact.reveal', 'See a phone number or an email address'], ['student.export', 'Export students'],
  ] },
  { title: 'Team and business', lines: [['shift.write', 'Set shifts and cover'], ['programme.write', 'Keep fees and approvals right'], ['business.read', 'See the business figures, without names']] },
  { title: 'People and access', lines: [
    ['person.access', 'Prepare an account'], ['person.approve', 'Approve an account'], ['person.stop', 'Stop somebody at once'], ['device.approve', 'Approve a browser'], ['network.write', 'Approve a network'],
    ['access.revoke', 'Remove a browser'], ['alert.read', 'See security alerts'], ['audit.read', 'Read the activity log'],
  ] },
];
