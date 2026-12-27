/** Words and rules both the server and the screens rely on. */

// ── Courses and languages, as offered on TAWG's public enquiry form ──────────

export const COURSES = {
  mba: { label: 'Online MBA', level: 'After graduation', years: '2 years' },
  mca: { label: 'Online MCA', level: 'After graduation', years: '2 years' },
  mcom: { label: 'Online M.Com', level: 'After graduation', years: '2 years' },
  ma: { label: 'Online MA', level: 'After graduation', years: '2 years' },
  bba: { label: 'Online BBA', level: 'After 12th', years: '3 years' },
  bca: { label: 'Online BCA', level: 'After 12th', years: '3 years' },
  bcom: { label: 'Online B.Com', level: 'After 12th', years: '3 years' },
  ba: { label: 'Online BA', level: 'After 12th', years: '3 years' },
  unsure: { label: 'Not sure yet', level: '', years: '' },
} as const;
export type CourseId = keyof typeof COURSES;

/** Where a university's approval to teach online is looked up. */
export const DEFAULT_CHECK = 'UGC-DEB list';

export const LANGUAGES = { hi: 'Hindi', en: 'English' } as const;
export type Language = keyof typeof LANGUAGES;

// ── Channels ────────────────────────────────────────────────────────────────

export const CHANNELS = {
  chat: 'Web chat',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  email: 'Email',
  call: 'Call',
  video: 'Video',
  visit: 'Walk-in',
} as const;
export type Channel = keyof typeof CHANNELS;

/** Channels that reach out to a student and so need that student's permission. */
export const PERMISSION_CHANNELS = ['call', 'whatsapp', 'sms', 'email'] as const;
export type PermissionChannel = (typeof PERMISSION_CHANNELS)[number];

/** What a channel really is right now. Shown next to every message and call. */
export type Transport = 'live' | 'sandbox' | 'simulated' | 'unavailable';
export const TRANSPORT_LABEL: Record<Transport, string> = {
  live: 'Live',
  sandbox: 'Provider test account',
  simulated: 'Simulated',
  unavailable: 'Not available',
};

export const CONSENT = {
  version: 2,
  /** Our own wording, modelled on what a counselling business needs to ask. */
  en: 'I agree that a counsellor may contact me about my enquiry by call, WhatsApp, SMS and email. I can change this at any time.',
  hi: 'मैं सहमत हूँ कि काउंसलर मेरी पूछताछ के बारे में मुझसे कॉल, WhatsApp, SMS और ईमेल से संपर्क कर सकते हैं। मैं इसे कभी भी बदल सकता/सकती हूँ।',
} as const;

// ── Student stages. They move on evidence, not by dragging a card ────────────

export const STAGES = ['new', 'contacted', 'counselled', 'applying', 'enrolled'] as const;
export type Stage = (typeof STAGES)[number] | 'closed';

export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New',
  contacted: 'Contacted',
  counselled: 'Counselled',
  applying: 'Applying',
  enrolled: 'Enrolled',
  closed: 'Closed',
};

export const STAGE_MEANING: Record<Stage, string> = {
  new: 'Enquiry received. Nobody has spoken with the student yet.',
  contacted: 'The student replied to us, or a call connected.',
  counselled: 'A counselling outcome is saved.',
  applying: 'At least one application is under way.',
  enrolled: 'One application is enrolled.',
  closed: 'No longer active. The reason is recorded.',
};

export const CLOSE_REASONS = {
  other_provider: 'Chose another provider',
  not_eligible: 'Not eligible',
  budget: 'Outside budget',
  postponed: 'Postponed to a later session',
  no_response: 'No response after repeated attempts',
  duplicate: 'Duplicate enquiry',
  asked_to_stop: 'Asked us to stop',
  classes_started: 'Classes started, support finished',
} as const;
export type CloseReason = keyof typeof CLOSE_REASONS;

// ── Applications. One student can have several, each with its own progress ────

export const APPLICATION_STAGES = ['shortlisted', 'started', 'submitted', 'enrolled', 'classes'] as const;
export type ApplicationStage = (typeof APPLICATION_STAGES)[number] | 'dropped';

export const APPLICATION_STAGE_LABEL: Record<ApplicationStage, string> = {
  shortlisted: 'Shortlisted',
  started: 'Application started',
  submitted: 'Submitted',
  enrolled: 'Enrolled',
  classes: 'Classes started',
  dropped: 'Not pursuing',
};

/** Neither decided nor given up. */
export const isUndecided = (stage: ApplicationStage): boolean => stage === 'shortlisted' || stage === 'started' || stage === 'submitted';

/** How we know. A reported outcome always names its source. */
export const EVIDENCE = {
  student_said: 'Student told us',
  seen_portal: 'Seen on the university portal with the student',
  university_confirmed: 'University confirmed',
} as const;
export type Evidence = keyof typeof EVIDENCE;

export type SharePermission = 'not_asked' | 'pending' | 'agreed' | 'declined' | 'withdrawn';
export const SHARE_LABEL: Record<SharePermission, string> = {
  not_asked: 'Not asked',
  pending: 'Waiting for the student',
  agreed: 'Agreed',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

export const SHARE_FIELDS = {
  name: 'Full name',
  mobile: 'Mobile number',
  email: 'Email',
  programme: 'Programme (with session)',
  qualification: 'Highest qualification',
} as const;
export type ShareField = keyof typeof SHARE_FIELDS;

// ── Next steps ──────────────────────────────────────────────────────────────

export const STEP_KINDS = {
  callback: 'Call back',
  message: 'Send a message',
  documents: 'Check documents',
  application: 'Help with the application',
  visit: 'Office visit',
  review: 'Internal review',
} as const;
export type StepKind = keyof typeof STEP_KINDS;

export const BUDGETS = {
  unknown: 'Not decided',
  under_75k: 'Under ₹75,000',
  '75k_150k': '₹75,000 to ₹1,50,000',
  over_150k: 'Over ₹1,50,000',
} as const;
export type Budget = keyof typeof BUDGETS;

// ── Message states. "Delivered" needs evidence from the provider ─────────────

export type SendState =
  | 'queued'
  | 'held'
  | 'sending'
  | 'accepted'
  | 'delivered'
  | 'failed'
  | 'unknown'
  | 'blocked'
  | 'cancelled'
  | 'saved'
  | 'seen';

export const SEND_LABEL: Record<SendState, string> = {
  queued: 'Scheduled',
  held: 'Held for review',
  sending: 'Sending',
  accepted: 'Accepted by provider',
  delivered: 'Delivered',
  failed: 'Not delivered',
  unknown: 'Unknown, not resent',
  blocked: 'Blocked',
  cancelled: 'Cancelled',
  saved: 'On their page, not opened yet',
  seen: 'Seen',
};

/**
 * Commercial SMS in India must use registered templates, and WhatsApp needs an
 * approved template once 24 hours have passed since the student's last message.
 */
export const TEMPLATES = {
  fee_reminder: {
    label: 'Fee reminder',
    text: 'Hello {name}, a reminder that the fee date for {programme} is {date}. Reply here if you need help. EduCRM',
  },
  callback_confirm: {
    label: 'Callback confirmation',
    text: 'Hello {name}, your counselling call is booked for {date}. Reply here to change it. EduCRM',
  },
  documents: {
    label: 'Documents needed',
    text: 'Hello {name}, please keep your marksheets and photo ID ready for {programme}. Reply here if anything is missing. EduCRM',
  },
  open_link: {
    label: 'Private chat link',
    text: 'Hello {name}, open this private link to chat with your counsellor. It works once and expires in 30 minutes: {link}',
  },
} as const;
export type TemplateId = keyof typeof TEMPLATES;

/** Working minutes a counsellor has to accept a new student before it is offered on. */
export const ACCEPT_MINUTES = 5;
/** Working minutes after which an unanswered student shows up on the team lead's screen. */
export const WAIT_TARGET_MINUTES = 15;

// ── Alerts ──────────────────────────────────────────────────────────────────

export const ALERTS = {
  unknown_browser: 'A computer that is not registered tried to open the CRM',
  password_elsewhere: 'Correct password from a browser that is not registered',
  revoked_browser: 'A revoked browser tried to sign in',
  network_mismatch: 'Registered browser used on a network that is not approved',
  replayed_request: 'A signed request was sent twice',
  bad_signature: 'A request did not match its signature',
  repeated_failures: 'Repeated wrong passwords',
  rapid_viewing: 'Student records opened unusually fast',
  export_attempt: 'Attempt to export student records',
  contact_reveal: 'Attempt to read a student’s phone number',
  wrong_role: 'Attempt to use a page of another role',
  contact_typed: 'Attempt to send a phone number or email in a message',
  outside_scope: 'Attempt to open a student outside this person’s access',
  consent_block: 'Message stopped because permission was withdrawn',
  share_block: 'University sharing stopped because there was no permission',
  person_added: 'A new account was opened',
  start_code: 'IT gave somebody a code to choose a new password',
} as const;
export type AlertKind = keyof typeof ALERTS;
