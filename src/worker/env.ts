import type { Lobby } from './lobby.ts';
import type { Workspace } from './workspace.ts';

export interface Env {
  ASSETS: Fetcher;
  WORKSPACE: DurableObjectNamespace<Workspace>;
  LOBBY: DurableObjectNamespace<Lobby>;

  /** Which address this deployment serves. "both" is for local use, split by host name. */
  SURFACE: 'staff' | 'student' | 'both';
  /** "demo" allows synthetic test workspaces. "office" has no such routes at all. */
  MODE: 'demo' | 'office';
  STAFF_ORIGIN: string;
  STUDENT_ORIGIN: string;

  /** 32 random bytes, base64. Every other key is derived from it per workspace. */
  MASTER_KEY: string;
  /** Office mode only, 24 characters or more. Lets one IT approver in with one browser, once. See domain/setup.ts. */
  SETUP_CODE?: string;

  // Optional providers. Without them the channel is simulated and labelled so.
  TURN_KEY_ID?: string;
  TURN_KEY_TOKEN?: string;
  /** "yes" lets test workspaces connect browsers directly when there is no relay. Both people are told. */
  DIRECT_CALLS?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  RESEND_REPLY_TO?: string;
  RESEND_WEBHOOK_SECRET?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_WHATSAPP_FROM?: string;
  TWILIO_SMS_FROM?: string;
  /** The office's phone line at Exotel: the account, then the number that both sides see. */
  EXOTEL_SID?: string;
  EXOTEL_KEY?: string;
  EXOTEL_TOKEN?: string;
  EXOTEL_NUMBER?: string;
  /** The office phone. It rings first, and then the student is called. */
  EXOTEL_DESK_PHONE?: string;
  /** Accounts hosted in Mumbai use api.in.exotel.com. */
  EXOTEL_HOST?: string;
  /** Comma-separated numbers and inboxes that agreed to receive real test messages. */
  TEST_DESTINATIONS?: string;
}
