/**
 * CloudAdapter contract (planning/CLOUD-API.md "Client adapter (S)"). Every
 * screen in `app/account/**`, `app/paywall/**`, `app/usage/**` and the
 * `cloud` voice path (`src/voice/availability.ts`, `sessionManager.ts`)
 * codes only against this interface — never against `NullCloud`,
 * `FakeCloudAdapter` or `HttpCloudAdapter` directly, so a build with no
 * `CloudAdapter` configured (the OSS default, CONTRACTS §0 "never add
 * auth/payments/analytics as a default") never imports fetch/SecureStore
 * logic at all.
 */
import type { SessionOptions } from '@sotto/voice';

export type Plan = 'free' | 'standard' | 'plus';
export type BillingStatus = 'active' | 'trialing' | 'canceling' | 'expired';

export type CloudProviderId =
  'none' | 'cascade-openai' | 'cascade-open' | 'realtime-mini' | 'realtime';

export interface CloudUser {
  id: string;
  email: string;
}

export interface Entitlement {
  plan: Plan;
  tutorMinutesCap: number;
  tutorMinutesUsed: number;
  tutorMinutesRemaining: number;
  importBooksCap: number;
  importsUsed: number;
  /** Optional: sotto-cloud R4-D1 serves this from the plan table (not yet
   * metered per-user, DECISIONS.md #31). Absent on older servers — Usage
   * only renders the narrated block when this is a positive number. */
  narratedMinutesCap?: number;
  renewsAt: string | null;
  /** When used minutes and imports go back to zero: monthly, even on a yearly
   * plan. Null when they will not. Absent on older servers. */
  allowanceResetsAt?: string | null;
  /** Explicit billing copy from newer servers; optional for compatibility. */
  billingEndsAt?: string | null;
  billingStatus?: BillingStatus | null;
  provider: CloudProviderId;
}

export interface Me {
  hostedSessions?: {
    id: string;
    startedAt: number;
    endedAt: number;
    audioSeconds: number;
    provider: string;
    status: string;
  }[];
  user: CloudUser;
  entitlement: Entitlement;
}

/**
 * Which sign-in methods the server actually has registered
 * (`GET /auth/config`, sotto-cloud run 7 lane C). The signed-out screen draws
 * a provider button only for what this advertises: before this run the client
 * showed an Apple button on iOS that called `POST /auth/apple`, a route which
 * 404s in production. An adapter that cannot ask must answer
 * magic-link-only — an unknown must never become a button.
 */
export interface AuthConfig {
  magicLink: boolean;
  apple: boolean;
  google: boolean;
}

export const MAGIC_LINK_ONLY: AuthConfig = { magicLink: true, apple: false, google: false };

export interface PlanOffer {
  id: string;
  name: string;
  priceUsd: number;
  /** sotto-cloud R4-D1: the annual price (billing/plans always sends this,
   * 0 on the free plan). */
  yearlyPriceUsd: number;
  tutorMinutesCap: number;
  importBooksCap: number;
  narratedMinutesCap?: number;
  provider: CloudProviderId;
  appleProductId: string;
  stripePriceId: string;
  stripeYearlyPriceId?: string;
}

export type BillingInterval = 'month' | 'year';

export interface PlansResponse {
  trialDays?: number;
  plans: PlanOffer[];
  billing: 'stripe' | 'stub';
}

export interface CloudVoiceSession {
  sessionId: string;
  wsUrl: string;
  sampleRate: number;
  limits: { maxMs: number; idleMs: number };
  provider: CloudProviderId;
  remainingSeconds: number;
}

export interface RealtimeSecret {
  value: string;
  expiresAt: string;
  model: string;
  maxSeconds: number;
  callId: string;
}

export interface ImportEstimate {
  minutes: number;
  costUsd: number;
}

export interface ImportProgressEvent {
  type: 'progress' | 'done' | 'error';
  message?: string;
}

export interface ImportHandle {
  jobId: string;
  estimate: ImportEstimate;
}

export interface ImportOptions {
  bookTitle?: string;
  sourceLocale?: string;
}

/** Server error shape (CLOUD-API.md preamble): `{ error, message }`, always
 * an English learner-facing string. `status` is the client's own addition
 * (the HTTP status the body came with) so `HttpCloudAdapter.me()` can tell
 * "signed out" (401) apart from every other failure without inventing a
 * server error code the contract never specifies. */
export class CloudError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message?: string, status?: number) {
    super(message ?? code);
    this.name = 'CloudError';
    this.code = code;
    this.status = status;
  }
}

export interface CloudAdapter {
  readonly enabled: boolean;
  me(): Promise<Me | null>;
  trialEligibility?(): Promise<{ eligible: boolean; trialDays: number }>;
  signInWithApple(identityToken: string, kind: 'native' | 'web'): Promise<Me>;
  /** Which sign-in methods to offer. Never rejects: an unreachable or older
   * server answers `MAGIC_LINK_ONLY`. */
  authConfig(): Promise<AuthConfig>;
  /**
   * `returnTo` is where the link should land the learner — a path on the
   * app's own origin, validated by `src/cloud/returnTo.ts` before it is sent
   * and again by the server on both legs of the link.
   */
  requestMagicLink(email: string, kind: 'native' | 'web', returnTo?: string): Promise<void>;
  completeNativeSession(token: string): Promise<Me>;
  signOut(): Promise<void>;
  /** Rejects with `reauth_required` when the sign-in is not recent and there
   * is no valid `confirmToken`. */
  deleteAccount(confirmToken?: string): Promise<void>;
  /** Emails the link that carries that token. */
  requestAccountDeletion(): Promise<void>;
  plans(): Promise<PlansResponse>;
  checkout(plan: string, interval?: BillingInterval, returnTo?: string): Promise<{ url: string }>;
  portal(): Promise<{ url: string }>;
  /** Reconcile Stripe after returning from the customer portal. */
  refreshBilling?(): Promise<Entitlement>;
  submitAppleTransaction(jws: string): Promise<Entitlement>;
  /** Staging only; NullCloud/production HTTP throws `no_cloud`/404. */
  stubSubscribe(plan: string): Promise<Entitlement>;
  voiceSession(opts: SessionOptions): Promise<CloudVoiceSession>;
  realtimeSecret(opts: SessionOptions): Promise<RealtimeSecret>;
  /** POST /voice/realtime/end (CLOUD-API.md): reported client-side audio
   * seconds for a Realtime call — a cross-check only, never trusted for
   * the cap or the spend ceiling (those are booked server-side off wall
   * clock; see sotto-cloud DECISIONS.md #22 and adversarial review 3
   * finding 4). Finding 3's missing half: without this, a Realtime call
   * is only ever closed by the server's reaper, at the full ceiling. */
  realtimeEnd(
    callId: string,
    report: { audioSecondsIn: number; audioSecondsOut: number },
  ): Promise<void>;
  importResource?(path: string, init?: RequestInit): Promise<Response>;
  importBook(
    file: Blob,
    opts: ImportOptions,
    onProgress?: (e: ImportProgressEvent) => void,
  ): Promise<ImportHandle>;
}
