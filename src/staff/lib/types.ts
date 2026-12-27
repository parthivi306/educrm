import type { Considered } from '../../shared/allocation.ts';
import type { AlertKind, ApplicationStage, Channel, CourseId, Evidence, Language, PermissionChannel, ShareField, SharePermission, Stage, StepKind, Transport } from '../../shared/domain.ts';
import type { Role } from '../../shared/policy.ts';

export interface Me {
  id: string; name: string; role: Role; network: string; demo: boolean; now: number; clockOffset: number; idleMinutes: number; team: string | null;
  channels: Record<Channel, { transport: Transport; note: string; direct?: boolean }>; /** The office's phone line, for calls outside the browser. */ phone: { transport: Transport; note: string }; studentOrigin: string; workspace: string;
}
export type Bucket = 'offer' | 'waiting' | 'overdue' | 'today' | 'none' | 'later';
export interface TodayPerson {
  id: string; name: string; language: Language; course: string; stage: Stage; bucket: Bucket;
  since: number | null; due: number | null; step: StepKind | null; note: string | null; missed: number; offerExpires: number | null; covering: string | null;
  last: { kind: string; channel: Channel | null; direction: 'in' | 'out' | null; text: string } | null;
}
export interface Review {
  id: string; kind: 'same_number' | 'shared_message'; studentId: string; name: string; otherId: string | null; otherName: string | null; channel?: Channel; text?: string; at: number;
}
export interface Today { now: number; people: TodayPerson[]; reviews: Review[] }
export interface ListedStudent { id: string; name: string; course: string; language: Language; stage: Stage; owner: string | null; lastAt: number; waitingSince: number | null }

export interface BoardCard { id: string; name: string; course: string; language: Language; owner: string | null; waitingSince: number | null; step: StepKind | null; due: number | null }
export interface PipelineView { now: number; rest: number; stages: Array<{ stage: Stage; count: number; students: BoardCard[] }> }
export interface Enquiry {
  id: string; name: string; course: string; language: Language; source: string; at: number; owner: string | null; /** Why this person, or why nobody yet. */ why: string | null; state: 'nobody' | 'offered' | 'accepted';
  until: number | null; /** How many people let the offer run out. */ tries: number; accepted: number | null; reply: number | null; open: boolean;
}
export interface EnquiriesView { now: number; team: string; enquiries: Enquiry[] }

export interface TimelineEvent {
  id: number; at: number; kind: string; channel: Channel | null; direction: 'in' | 'out' | null;
  by: string; byId: string | null; byName: string | null; body: string | null; data: Record<string, any>; actionId: string | null;
}
export interface Application {
  id: string; university: string; title: string; session: string; stage: ApplicationStage; evidence: Evidence | null; dropReason: string | null; version: number;
  share: SharePermission; shareFields: ShareField[]; shareAt: number | null; sharedAt: number | null; programmeId: string; /** The student tapped it on their own page. */ picked: boolean;
}
export interface Suggestion {
  id: string; eventId: number; kind: 'callback' | 'no_calls'; at?: number | null; alternative?: number | null; ask?: 'am_or_pm' | 'time' | 'day' | null; options?: number[]; withWhom?: string | null; phrase: string;
}
export interface StudentRecord {
  now: number;
  student: {
    id: string; name: string; language: Language; course: string; universityPref: string | null; ledBy: 'self' | 'guardian' | 'unknown'; stage: Stage; closeReason: string | null;
    source: string; createdAt: number; waitingSince: number | null; version: number; teamId: string; teamLevel: string;
    owner: { id: string; name: string } | null; cover: { id: string; name: string; until: number } | null; accepted: boolean; queueReason: string | null; own: boolean;
  };
  /** The latest offer, and how everybody in the team compared at that moment. */
  offer: { state: string; summary: string; expiresAt: number | null; considered: Considered[] } | null;
  contacts: { phone: string | null; email: string | null; offered: Array<{ kind: string; masked: string }> };
  permissions: Record<PermissionChannel, { allowed: boolean; at: number } | null>;
  /** The sentence behind the tick box, as it stood that day. Null when somebody only wrote to us. */
  agreed: { text: string; at: number } | null;
  whatsappOpenUntil: number | null;
  online: boolean;
  step: { id: string; kind: StepKind; note: string; due_at: number; missed: number } | null;
  outcome: { course: string; budget: string; session: string; summary: string; created_at: number; by_name: string } | null;
  applications: Application[];
  suggestion: Suggestion | null;
  call: { id: string; kind: string; state: string; transport: string; connected_at: number | null; staff_id: string } | null;
  timeline: TimelineEvent[];
  more: boolean;
}
export interface Programme {
  id: string; course: string; title: string; mode: string; session: string; fee: number; fee_basis: string; exam: string; recognition: 'listed' | 'not_checked'; source: string; checked_at: number | null; university: string; city: string;
}
export interface ListedProgramme {
  id: string; universityId: string; course: CourseId; title: string; session: string; fee: number; instalments: number; exam: string;
  recognition: 'listed' | 'not_checked' | 'not_listed'; source: string; checkedAt: number | null; checkedBy: string | null; closed: boolean; version: number; applying: number;
}
export interface ProgrammeList { now: number; universities: Array<{ id: string; name: string; city: string }>; programmes: ListedProgramme[] }
export type Trouble = 'unassigned' | 'left' | 'waiting' | 'missed' | 'overdue' | 'held';
export interface StuckStudent {
  id: string; name: string; course: string; language: Language; stage: Stage; ownerId: string | null; owner: string | null; trouble: Trouble; why: string | null; wait: number; due: number | null; missed: number; version: number; since: number;
}
export interface TeamPerson { id: string; name: string; languages: Language[]; capacity: number; inUse: number; onShift: boolean; awayUntil: number | null; waiting: number; overdue: number }
/** `rest` is how long a large overview waits before it is read again. Nothing for a small office. */
export interface TeamView { now: number; rest: number; team: string; stuck: StuckStudent[]; people: TeamPerson[]; reviews: Review[]; open: number }
export interface BusinessView {
  now: number; rest: number; days: number; since: number; enquiries: number; funnel: Array<{ stage: Stage; count: number; left: number }>; sources: Array<{ source: string; line: number[] }>; closes: Array<{ reason: string; count: number }>;
  firstReply: { median: number | null; answered: number; unanswered: number }; missed: { overdueNow: number; open: number }; stopped: { consent: number; sharing: number }; teams: Array<{ name: string; open: number; places: number }>;
}
export interface Alert {
  id: string; kind: AlertKind; staffId: string | null; staff: string | null; student: string | null; deviceId: string | null; device: string | null; network: string | null; actionId: string | null;
  count: number; firstAt: number; lastAt: number; open: boolean; resolution: string | null; resolver: string | null;
}
export interface Stop { id: string; channel: Channel; state: string; reason: string | null; at: number }
export interface AuditRow { seq: number; at: number; by: string; byKind: string; network: string | null; action: string; target: string | null; decision: 'allowed' | 'refused' | 'done'; reason: string | null; detail: Record<string, any> }
export interface AuditView { now: number; rows: AuditRow[]; older: number | null; total: number; people: Array<{ id: string; name: string }> }
export interface ActionEvidence {
  id: string; channel: Channel; state: string; reason: string | null; createdAt: number; dueAt: number; sentAt: number | null; settledAt: number | null; contactLookups: number; providerCalls: number; transport: Transport | null; by: string; student: string | null;
  log: Array<{ seq: number; at: number; action: string; decision: string; reason: string | null }>;
}
export interface Device {
  id: string; label: string; assetTag: string | null; status: 'pending' | 'approved' | 'revoked'; officeId: string | null; confirm: string; network: string | null; createdAt: number; approvedAt: number | null; revokedAt: number | null; lastSeenAt: number | null; approver: string | null; people: Array<{ id: string; name: string }>;
}
export interface AccessView {
  now: number; offices: Array<{ id: string; name: string }>; devices: Device[];
  networks: Array<{ id: string; officeId: string; cidr: string; label: string; status: string; approver: string | null; createdAt: number }>;
  teams: Array<{ id: string; name: string }>; staff: Colleague[];
  forms: Array<{ id: string; label: string; channels: PermissionChannel[]; createdAt: number; closedAt: number | null; received: number; lastAt: number | null }>;
}
export interface Colleague {
  id: string; name: string; login: string; role: Role; status: string; teamId: string | null; team: string | null; languages: Language[]; capacity: number; sessions: number;
  /** Has chosen a password. Until then a start code is waiting, or has run out. */ started: boolean; code: 'waiting' | 'over' | null; /** A new account, or a change, that somebody still has to approve. */ asked: boolean;
}
export interface StartCode { code: string; hours: number }
/** Something only this reader can answer. `at` goes back with the answer, so nobody says yes to a version they never saw. */
export interface PersonAsk { id: string; name: string; why: 'new' | 'back' | 'role'; by: string; at: number; role: Role; team: string | null; was: { role: Role; team: string | null } | null; languages: Language[] }
export interface PersonRow { id: string; name: string; role: Role; team: string | null; on: boolean; started: boolean; here: boolean; away: boolean; students: number; places: number | null }
export interface PeopleView { now: number; asks: PersonAsk[]; people: PersonRow[] }
