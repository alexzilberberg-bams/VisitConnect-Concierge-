import { index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
export const googleOauthFlows = sqliteTable('google_oauth_flows', {
  stateHash: text('state_hash').primaryKey(), tenantId: text('tenant_id').notNull(),
  nonce: text('nonce').notNull(), verifier: text('verifier').notNull(), expiresAt: text('expires_at').notNull(),
}, table => [index('google_oauth_flows_expiry').on(table.expiresAt)]);

export const staffAccessPolicy = sqliteTable('staff_access_policy', {
  tenantId: text('tenant_id').primaryKey(),
  policyJson: text('policy_json').notNull(),
  revision: text('revision').notNull(),
});

export const staffAccounts = sqliteTable('staff_accounts', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(), email: text('email').notNull(), username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(), role: text('role').notNull(), status: text('status').notNull(),
  version: text('version').notNull(),
  // TOTP second factor. The seed is sealed (see lib/totp.ts); a pending seed exists only while enrolling.
  mfaSecret: text('mfa_secret'), mfaEnabledAt: text('mfa_enabled_at'), mfaLastStep: text('mfa_last_step'),
  mfaPendingSecret: text('mfa_pending_secret'), mfaPendingExpires: text('mfa_pending_expires'),
}, table => [uniqueIndex('staff_accounts_email').on(table.tenantId, table.email), uniqueIndex('staff_accounts_username').on(table.tenantId, table.username)]);
export const staffSessions = sqliteTable('staff_sessions', {
  tokenHash: text('token_hash').primaryKey(), tenantId: text('tenant_id').notNull(), accountId: text('account_id').notNull(),
  version: text('version').notNull(), expiresAt: text('expires_at').notNull(),
  lastSeenAt: text('last_seen_at'),
}, table => [index('staff_sessions_account').on(table.tenantId, table.accountId)]);
export const staffLoginLimits = sqliteTable('staff_login_limits', {
  key: text('key').primaryKey(), count: text('count').notNull(), expiresAt: text('expires_at').notNull(),
});

export const practiceResultsBaseline = sqliteTable('practice_results_baseline', {
  tenantId: text('tenant_id').primaryKey(),
  manualMinutes: text('manual_minutes').notNull(),
  visitConnectMinutes: text('visitconnect_minutes').notNull(),
  hourlyCost: text('hourly_cost').notNull(),
  revision: text('revision').notNull(),
  updatedAt: text('updated_at').notNull(),
  updatedBy: text('updated_by').notNull(),
});

export const tenantState = sqliteTable("tenant_state", {
  tenantId: text("tenant_id").primaryKey(),
  profileJson: text("profile_json").notNull(),
  stepsJson: text("steps_json").notNull(),
  publishedAt: text("published_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const intakeRequests = sqliteTable("intake_requests", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  dataJson: text("data_json").notNull(),
  status: text("status").notNull(),
  priority: text("priority").notNull(),
  assignee: text("assignee").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("intake_requests_tenant_created_idx").on(table.tenantId, table.createdAt),
  index("intake_requests_status_idx").on(table.tenantId, table.status),
]);

export const auditEvents = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  dataJson: text("data_json").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [index("audit_events_tenant_created_idx").on(table.tenantId, table.createdAt)]);

export const checkinPasses = sqliteTable('checkin_passes', {
  requestId: text('request_id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  appointmentAt: text('appointment_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  formsVersion: text('forms_version').notNull(),
  status: text('status').notNull(),
  version: text('version').notNull(),
  arrivedAt: text('arrived_at'),
  // Telehealth and house calls (lib/visit-kinds.ts). The address is entered by staff for house calls only.
  visitKind: text('visit_kind').notNull().default('in-person'),
  visitAddress: text('visit_address'),
  enRouteAt: text('en_route_at'),
  etaMinutes: text('eta_minutes'),
});

export const teamMembers = sqliteTable("team_members", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  role: text("role").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("team_members_tenant_email_unique").on(table.tenantId, table.email)]);

// One row per held slot: the primary key stops two patients from instantly booking the same time.
export const bookedSlots = sqliteTable('booked_slots', {
  slotKey: text('slot_key').primaryKey(), tenantId: text('tenant_id').notNull(),
  requestId: text('request_id').notNull(), createdAt: text('created_at').notNull(),
}, table => [index('booked_slots_request').on(table.tenantId, table.requestId)]);

export const paymentRequests = sqliteTable('payment_requests', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(), requestId: text('request_id').notNull(),
  amountCents: text('amount_cents').notNull(), description: text('description').notNull(),
  status: text('status').notNull(), provider: text('provider').notNull(), providerRef: text('provider_ref'),
  version: text('version').notNull(), createdAt: text('created_at').notNull(), createdBy: text('created_by').notNull(),
  paidAt: text('paid_at'),
}, table => [index('payment_requests_request').on(table.tenantId, table.requestId), index('payment_requests_created').on(table.tenantId, table.createdAt)]);

// Who opened which patient record or document. Kept apart from audit_events (changes) so routine reads
// cannot push change history out of the staff audit view. Rows are never updated or purged by the app.
export const phiAccessLog = sqliteTable('phi_access_log', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(),
  actorId: text('actor_id').notNull(), actor: text('actor').notNull(), role: text('role').notNull(),
  action: text('action').notNull(), detail: text('detail').notNull(), createdAt: text('created_at').notNull(),
}, table => [index('phi_access_log_tenant_created').on(table.tenantId, table.createdAt)]);

// Text messages (forms link and appointment reminder). The body is stored with any link token removed, so the
// outbox never holds a working credential. status: simulated (demo, nothing sent), sent, failed, opted-out.
export const textMessages = sqliteTable('text_messages', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(), requestId: text('request_id').notNull(),
  kind: text('kind').notNull(), status: text('status').notNull(), provider: text('provider').notNull(),
  providerRef: text('provider_ref'), body: text('body').notNull(), error: text('error'), createdAt: text('created_at').notNull(),
}, table => [index('text_messages_request').on(table.tenantId, table.requestId, table.createdAt)]);

// One reminder per booked appointment, sent by the Worker's scheduled job when remind_at has passed.
export const textReminders = sqliteTable('text_reminders', {
  requestId: text('request_id').primaryKey(), tenantId: text('tenant_id').notNull(),
  remindAt: text('remind_at').notNull(), appointmentAt: text('appointment_at').notNull(), origin: text('origin').notNull(),
  status: text('status').notNull(), updatedAt: text('updated_at').notNull(),
}, table => [index('text_reminders_due').on(table.status, table.remindAt)]);

// Numbers that replied STOP (or that staff opted out at the patient's request), by SHA-256 of the E.164 number.
export const textOptOuts = sqliteTable('text_opt_outs', {
  tenantId: text('tenant_id').notNull(), phoneHash: text('phone_hash').notNull(),
  source: text('source').notNull(), createdAt: text('created_at').notNull(),
}, table => [uniqueIndex('text_opt_outs_phone').on(table.tenantId, table.phoneHash)]);

// Memberships billed by VC Concierge (lib/membership-billing.ts): demo billing, or a Stripe subscription.
export const memberships = sqliteTable('memberships', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(), requestId: text('request_id'),
  memberName: text('member_name').notNull(), memberDob: text('member_dob').notNull(), memberPhone: text('member_phone').notNull(),
  planId: text('plan_id').notNull(), planName: text('plan_name').notNull(), interval: text('interval').notNull(), amountCents: text('amount_cents').notNull(),
  status: text('status').notNull(), provider: text('provider').notNull(), providerRef: text('provider_ref'),
  currentPeriodEnd: text('current_period_end'), cancelAtPeriodEnd: text('cancel_at_period_end').notNull().default('0'),
  failedAttempts: text('failed_attempts').notNull().default('0'), lastAttemptAt: text('last_attempt_at'),
  version: text('version').notNull(), createdAt: text('created_at').notNull(), createdBy: text('created_by').notNull(), updatedAt: text('updated_at').notNull(),
}, table => [index('memberships_member').on(table.tenantId, table.memberPhone), index('memberships_request').on(table.tenantId, table.requestId), index('memberships_renewal').on(table.tenantId, table.status, table.currentPeriodEnd)]);
export const membershipCharges = sqliteTable('membership_charges', {
  id: text('id').primaryKey(), tenantId: text('tenant_id').notNull(), membershipId: text('membership_id').notNull(),
  amountCents: text('amount_cents').notNull(), periodStart: text('period_start').notNull(), periodEnd: text('period_end').notNull(),
  status: text('status').notNull(), provider: text('provider').notNull(), providerRef: text('provider_ref'), createdAt: text('created_at').notNull(),
}, table => [index('membership_charges_membership').on(table.tenantId, table.membershipId, table.createdAt), uniqueIndex('membership_charges_provider_ref').on(table.tenantId, table.providerRef)]);
