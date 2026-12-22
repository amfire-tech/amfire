import {
  boolean,
  customType,
  doublePrecision,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { EmailContent } from "@/knowledge/email-theme";

// ---------------------------------------------------------------------------
// Shared business records. The website, amfire HQ and the Client Hub are three
// interfaces over these same tables — a lead never has to explain their
// problem twice after becoming a client.
// ---------------------------------------------------------------------------

// Everything lives in its own "app" schema so it can share a Supabase database
// with other apps without table-name clashes.
export const appSchema = pgSchema("app");

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => Buffer.from(v),
});

// --- Identity & organisations ----------------------------------------------

export const orgKind = appSchema.enum("org_kind", ["internal", "client"]);
export const memberRole = appSchema.enum("member_role", ["owner", "staff", "client_admin", "client_member"]);

export const organizations = appSchema.table("organizations", {
  id: id(),
  name: text("name").notNull(),
  kind: orgKind("kind").notNull(),
  /** Billing details printed on tax invoices. */
  billingName: text("billing_name"),
  billingAddress: text("billing_address"),
  gstin: text("gstin"),
  /** State for GST place of supply, e.g. "Maharashtra". */
  state: text("state"),
  createdAt: createdAt(),
});

export const users = appSchema.table("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** Set when we emailed a one-time password; cleared once they choose their own. */
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** When they chose their own password; until then a proposal email carries a one-time one. */
  passwordSetAt: timestamp("password_set_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const memberships = appSchema.table(
  "memberships",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgId] })],
);

export const loginTokens = appSchema.table("login_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const sessions = appSchema.table("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// --- Leads & discovery -----------------------------------------------------

export const leadStatus = appSchema.enum("lead_status", [
  "new",
  "qualified",
  "disqualified",
  "proposal_sent",
  "won",
  "lost",
]);

export const leads = appSchema.table(
  "leads",
  {
    id: id(),
    /** Unguessable reference shown to the visitor after discovery. */
    publicRef: text("public_ref").notNull().unique(),
    status: leadStatus("status").notNull().default("new"),
    name: text("name").notNull(),
    /** Null only for leads added in HQ from a conversation, until someone asks for it. */
    email: text("email"),
    /** WhatsApp / phone for the free demo call. */
    phone: text("phone"),
    callTime: text("call_time"),
    company: text("company").notNull(),
    goal: text("goal").notNull(),
    businessType: text("business_type").notNull(),
    urgency: text("urgency").notNull(),
    teamSize: text("team_size"),
    problem: text("problem").notNull(),
    currentTools: text("current_tools"),
    /** Currency the visitor was viewing prices in when they booked: "INR" or "USD". */
    currency: text("currency").notNull().default("INR"),
    /** When the visitor consented on the discovery form. Null for leads added in HQ. */
    consentAt: timestamp("consent_at", { withTimezone: true }),
    /**
     * Where the lead came from (LEAD_SOURCES in lib/attribution.ts): the
     * visitor's first meaningful visit for form leads, or what staff chose when
     * adding one by hand. "unknown" for leads from before this was recorded.
     */
    source: text("source").notNull().default("unknown"),
    /** Staff note on the source, e.g. "DM after the Oct 21 post" or "referred by Rahul". */
    sourceNote: text("source_note"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    /** Host of the referring site only, never the full URL. */
    referrer: text("referrer"),
    /** First page the visitor landed on, without its query string. */
    landingPath: text("landing_path"),
    qualificationScore: integer("qualification_score").notNull().default(0),
    qualificationNotes: text("qualification_notes"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    nextAction: text("next_action"),
    /** Expected deal value in minor units, set by staff; the latest proposal total is used when empty. */
    dealValue: integer("deal_value"),
    /** When someone should next contact this lead. The Sales agent drafts the follow-up. */
    nextFollowUpAt: timestamp("next_follow_up_at", { withTimezone: true }),
    clientOrgId: uuid("client_org_id").references(() => organizations.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("leads_status_idx").on(t.status), index("leads_source_idx").on(t.source)],
);

// --- Agent work ------------------------------------------------------------

export const agentRunStatus = appSchema.enum("agent_run_status", ["running", "succeeded", "failed"]);

/** Every agent invocation is recorded with its inputs, outputs and cost. */
export const agentRuns = appSchema.table("agent_runs", {
  id: id(),
  role: text("role").notNull(),
  engine: text("engine").notNull(), // "rules" | "gemini"
  model: text("model"),
  subjectType: text("subject_type").notNull(),
  subjectId: uuid("subject_id").notNull(),
  status: agentRunStatus("status").notNull().default("running"),
  input: jsonb("input").notNull(),
  output: jsonb("output"),
  error: text("error"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  /** Estimated cost in micro-dollars (1e-6 USD) to avoid float drift. */
  costMicroUsd: integer("cost_micro_usd"),
  triggeredBy: uuid("triggered_by").references(() => users.id),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const servicePath = appSchema.enum("service_path", ["build", "operate", "automate"]);
export const recommendationStatus = appSchema.enum("recommendation_status", ["proposed", "accepted", "rejected"]);

/** A recommendation is a proposal from an agent — never a commitment. */
export const recommendations = appSchema.table("recommendations", {
  id: id(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  agentRunId: uuid("agent_run_id").references(() => agentRuns.id),
  path: servicePath("path").notNull(),
  headline: text("headline").notNull(),
  summary: text("summary").notNull(),
  approach: jsonb("approach").$type<string[]>().notNull(),
  assumptions: jsonb("assumptions").$type<string[]>().notNull(),
  risks: jsonb("risks").$type<string[]>().notNull(),
  openQuestions: jsonb("open_questions").$type<string[]>().notNull(),
  size: text("size").notNull(), // "small" | "medium" | "large"
  status: recommendationStatus("status").notNull().default("proposed"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// --- Proposals -------------------------------------------------------------

export const proposalStatus = appSchema.enum("proposal_status", ["draft", "sent", "accepted", "declined", "withdrawn"]);

export type ProposalMilestone = {
  title: string;
  description: string;
  weeks: number;
  /** Amount in minor units (pence/cents). */
  amount: number;
  /** Dates agreed with the client (YYYY-MM-DD). Without them, milestones run one after another for `weeks`. */
  startsOn?: string;
  endsOn?: string;
};

export const proposals = appSchema.table("proposals", {
  id: id(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  recommendationId: uuid("recommendation_id").references(() => recommendations.id),
  clientOrgId: uuid("client_org_id").references(() => organizations.id),
  status: proposalStatus("status").notNull().default("draft"),
  path: servicePath("path").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  scope: jsonb("scope").$type<string[]>().notNull(),
  outOfScope: jsonb("out_of_scope").$type<string[]>().notNull(),
  assumptions: jsonb("assumptions").$type<string[]>().notNull(),
  milestones: jsonb("milestones").$type<ProposalMilestone[]>().notNull(),
  currency: text("currency").notNull(),
  /** Taken off the milestone total, in minor units — e.g. the free-demo offer. */
  discount: integer("discount").notNull().default(0),
  /** What the discount is, shown on the proposal: "Free-demo offer · DEMO5K-…". */
  discountNote: text("discount_note"),
  /** Operate only: the monthly plan price after onboarding, in minor units. Null means the rate card. */
  monthlyAmount: integer("monthly_amount"),
  /** Operate only: date of the first monthly bill; later bills fall on the same day each month. */
  monthlyStartsOn: timestamp("monthly_starts_on", { withTimezone: true }),
  terms: text("terms").notNull(),
  /** Set when pricing falls below the guideline floor and the owner approved it anyway. */
  pricingOverrideNote: text("pricing_override_note"),
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  decidedBy: uuid("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  clientNote: text("client_note"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The owner's own proposal document (PDF), shown to the client alongside the proposal. One per proposal. */
export const proposalFiles = appSchema.table("proposal_files", {
  id: id(),
  proposalId: uuid("proposal_id")
    .notNull()
    .unique()
    .references(() => proposals.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  content: bytea("content").notNull(),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  createdAt: createdAt(),
});

// --- Delivery --------------------------------------------------------------

export const projectStatus = appSchema.enum("project_status", ["active", "on_hold", "completed"]);
export const milestoneStatus = appSchema.enum("milestone_status", [
  "not_started",
  "in_progress",
  "awaiting_approval",
  "blocked",
  "done",
]);
export const taskStatus = appSchema.enum("task_status", ["todo", "doing", "blocked", "done"]);

export const projects = appSchema.table("projects", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  proposalId: uuid("proposal_id").references(() => proposals.id),
  name: text("name").notNull(),
  status: projectStatus("status").notNull().default("active"),
  /** Currency of the milestone amounts, from the accepted proposal. */
  currency: text("currency").notNull().default("INR"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

export const milestones = appSchema.table(
  "milestones",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** When work on it starts; with dueDate, the date range shown to the client. */
    startDate: timestamp("start_date", { withTimezone: true }),
    dueDate: timestamp("due_date", { withTimezone: true }),
    status: milestoneStatus("status").notNull().default("not_started"),
    /** Plain-language reason shown to the client when blocked. */
    blockerNote: text("blocker_note"),
    /** When the milestone was last set ready for the client's approval. */
    readyAt: timestamp("ready_at", { withTimezone: true }),
    /** What the client asked to change instead of approving, and when. */
    clientFeedback: text("client_feedback"),
    clientFeedbackAt: timestamp("client_feedback_at", { withTimezone: true }),
    amount: integer("amount").notNull().default(0),
    approvedBy: uuid("approved_by").references(() => users.id),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("milestones_project_idx").on(t.projectId)],
);

export const tasks = appSchema.table("tasks", {
  id: id(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  milestoneId: uuid("milestone_id").notNull().references(() => milestones.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  title: text("title").notNull(),
  status: taskStatus("status").notNull().default("todo"),
  clientVisible: boolean("client_visible").notNull().default(true),
  createdAt: createdAt(),
});

export const projectUpdates = appSchema.table("project_updates", {
  id: id(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  authorId: uuid("author_id").references(() => users.id),
  body: text("body").notNull(),
  createdAt: createdAt(),
});

export const requestStatus = appSchema.enum("request_status", ["open", "resolved"]);

/** "Talk to a person" — always available to clients. */
export const supportRequests = appSchema.table("support_requests", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  authorId: uuid("author_id").references(() => users.id),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: requestStatus("status").notNull().default("open"),
  createdAt: createdAt(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

/** A change the client asks for during a project. Accepted changes become milestones. */
export const changeRequestStatus = appSchema.enum("change_request_status", ["submitted", "estimated", "accepted", "declined"]);

export const changeRequests = appSchema.table("change_requests", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").references(() => users.id),
  description: text("description").notNull(),
  status: changeRequestStatus("status").notNull().default("submitted"),
  /** Minor units, in the project's currency. Set by staff; priced by people, never by AI. */
  estimateAmount: integer("estimate_amount"),
  estimateWeeks: integer("estimate_weeks"),
  estimateNote: text("estimate_note"),
  estimatedBy: uuid("estimated_by").references(() => users.id),
  estimatedAt: timestamp("estimated_at", { withTimezone: true }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  milestoneId: uuid("milestone_id").references(() => milestones.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const checklistStatus = appSchema.enum("checklist_status", ["open", "done"]);

/** "What we need from you": things the client must provide (logins, data, content) for work to continue. */
export const checklistItems = appSchema.table(
  "checklist_items",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    title: text("title").notNull(),
    detail: text("detail"),
    dueDate: timestamp("due_date", { withTimezone: true }),
    status: checklistStatus("status").notNull().default("open"),
    /** The client's note when they mark it done ("sent the price list by email"). */
    clientNote: text("client_note"),
    doneBy: uuid("done_by").references(() => users.id),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("checklist_project_idx").on(t.projectId)],
);

/** The client's rating after approving a milestone. Feeds the account health score. */
export const milestoneFeedback = appSchema.table("milestone_feedback", {
  id: id(),
  milestoneId: uuid("milestone_id").notNull().unique().references(() => milestones.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").references(() => users.id),
  rating: integer("rating").notNull(),
  comment: text("comment"),
  createdAt: createdAt(),
});

// --- Relationships -------------------------------------------------------------

export const interactionKind = appSchema.enum("interaction_kind", ["call", "whatsapp", "email", "linkedin", "meeting", "note"]);

/** Every conversation with a lead or client: logged by staff, or recorded when an approved message is sent. */
export const interactions = appSchema.table(
  "interactions",
  {
    id: id(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").references(() => organizations.id),
    kind: interactionKind("kind").notNull(),
    /** "in" (they contacted us), "out" (we contacted them) or null for notes. */
    direction: text("direction"),
    summary: text("summary").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    authorId: uuid("author_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("interactions_lead_idx").on(t.leadId), index("interactions_org_idx").on(t.orgId)],
);

// --- Money -----------------------------------------------------------------------

export const invoiceStatus = appSchema.enum("invoice_status", ["draft", "sent", "paid", "void"]);
export const paymentMethod = appSchema.enum("payment_method", ["upi", "bank_transfer", "card", "cash", "razorpay", "other"]);
export const subscriptionStatus = appSchema.enum("subscription_status", ["active", "paused", "cancelled"]);

/** One service inside a monthly plan, so the client sees what they pay for. */
export type PlanItem = {
  name: string;
  /** What the service covers, e.g. "8 posts a month". */
  detail?: string;
  /** Monthly amount in minor units. Zero shows as "Free"; below zero is a discount off the full price. */
  amount: number;
};

/** Monthly retainers (Operate plans). The source of MRR. */
export const subscriptions = appSchema.table("subscriptions", {
  id: id(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  /** Monthly amount before tax, in minor units. */
  amount: integer("amount").notNull(),
  currency: text("currency").notNull(),
  /** The services the plan is made of; their amounts add up to `amount`. Empty for a plain plan. */
  items: jsonb("items").$type<PlanItem[]>().notNull().default([]),
  status: subscriptionStatus("status").notNull().default("active"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  nextInvoiceAt: timestamp("next_invoice_at", { withTimezone: true }).notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const invoices = appSchema.table(
  "invoices",
  {
    id: id(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** One invoice per milestone. */
    milestoneId: uuid("milestone_id").unique().references(() => milestones.id, { onDelete: "set null" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
    /** Sequential per year, e.g. AMF-2026-0007. */
    number: text("number").notNull().unique(),
    title: text("title").notNull(),
    currency: text("currency").notNull(),
    subtotal: integer("subtotal").notNull(),
    /** The plan's services at the time of the invoice, shown as its lines. Empty means one line: the title. */
    items: jsonb("items").$type<PlanItem[]>().notNull().default([]),
    /** GST in basis points: 1800 = 18%. Zero for clients billed in US dollars. */
    taxRate: integer("tax_rate").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    total: integer("total").notNull(),
    status: invoiceStatus("status").notNull().default("draft"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** Razorpay payment link, when Razorpay is configured. */
    paymentLinkUrl: text("payment_link_url"),
    /** The client's state when the invoice was sent; decides CGST + SGST or IGST. */
    placeOfSupply: text("place_of_supply"),
    /** A record of money received before amfire HQ (e.g. a past project), not an invoice that was issued from here. */
    isRecord: boolean("is_record").notNull().default(false),
    sentBy: uuid("sent_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("invoices_org_idx").on(t.orgId), index("invoices_status_idx").on(t.status)],
);

export const payments = appSchema.table("payments", {
  id: id(),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  amount: integer("amount").notNull(),
  method: paymentMethod("method").notNull(),
  /** UTR, cheque number or Razorpay payment id. Unique so a webhook can't record a payment twice. */
  reference: text("reference").unique(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  recordedBy: uuid("recorded_by").references(() => users.id),
  createdAt: createdAt(),
});

/** Hours spent on a project, so HQ can show the effective rate earned. */
export const timeEntries = appSchema.table("time_entries", {
  id: id(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  userId: uuid("user_id").references(() => users.id),
  minutes: integer("minutes").notNull(),
  note: text("note"),
  workedOn: timestamp("worked_on", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

// --- Company Brain: what agents share ---------------------------------------------

/**
 * A short, typed fact an agent posts for the others ("payment overdue",
 * "client went quiet"). Agents never call each other; they read signals.
 * Each team run posts a fresh set, linked to that run.
 */
export const signals = appSchema.table(
  "signals",
  {
    id: id(),
    teamRunId: uuid("team_run_id").notNull().references(() => agentRuns.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    kind: text("kind").notNull(),
    severity: text("severity").notNull(), // "info" | "warn" | "critical"
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    orgId: uuid("org_id").references(() => organizations.id),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("signals_run_idx").on(t.teamRunId)],
);

/**
 * The dossier: facts about a lead or client, with where each came from.
 * A newer fact supersedes an older one instead of overwriting it.
 */
export const memories = appSchema.table(
  "memories",
  {
    id: id(),
    subjectType: text("subject_type").notNull(), // "lead" | "organization"
    subjectId: uuid("subject_id").notNull(),
    fact: text("fact").notNull(),
    /** "owner", "staff" or an agent role. */
    source: text("source").notNull(),
    confidence: integer("confidence").notNull().default(100),
    supersededBy: uuid("superseded_by"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("memories_subject_idx").on(t.subjectType, t.subjectId)],
);

export const approvalStatus = appSchema.enum("approval_status", ["pending", "approved", "rejected", "merged"]);

/** The decision inbox: everything an agent wants done that needs a person. */
export const approvals = appSchema.table(
  "approvals",
  {
    id: id(),
    role: text("role").notNull(),
    kind: text("kind").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    orgId: uuid("org_id").references(() => organizations.id),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Why the agent suggests this, in one or two sentences. */
    reason: text("reason").notNull(),
    /** "whatsapp" | "email" | "hub" | "linkedin" | "internal" */
    channel: text("channel").notNull(),
    recipientName: text("recipient_name"),
    recipient: text("recipient"),
    draft: text("draft").notNull(),
    finalText: text("final_text"),
    /** What approving does: the invoice to send, the project to post to, the point to merge… */
    data: jsonb("data").$type<ApprovalData>().notNull().default({}),
    status: approvalStatus("status").notNull().default("pending"),
    /** Stops the same suggestion being made twice in one period. */
    fingerprint: text("fingerprint").notNull().unique(),
    mergedInto: uuid("merged_into"),
    teamRunId: uuid("team_run_id").references(() => agentRuns.id, { onDelete: "set null" }),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("approvals_status_idx").on(t.status)],
);

export type ApprovalData = {
  invoiceId?: string;
  projectId?: string;
  /** One sentence the Chief of Staff can fold into a combined message to the same person. */
  point?: string;
  href?: string;
};

/** When the owner edits a draft before approving it, both versions are kept so agents learn the owner's voice. */
export const draftEdits = appSchema.table("draft_edits", {
  id: id(),
  approvalId: uuid("approval_id").notNull().references(() => approvals.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  kind: text("kind").notNull(),
  original: text("original").notNull(),
  edited: text("edited").notNull(),
  createdAt: createdAt(),
});

export const agentSettings = appSchema.table("agent_settings", {
  role: text("role").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  /** Daily AI spend limit in micro-dollars; once reached the agent uses rules only. */
  dailyBudgetMicroUsd: integer("daily_budget_micro_usd").notNull().default(200_000),
  updatedAt: updatedAt(),
});

/** Owner settings edited in HQ, one row per key (e.g. "brief_emails": the morning brief's recipients). */
export const appSettings = appSchema.table("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

/** The Chief of Staff's brief, one per team run. */
export const briefs = appSchema.table("briefs", {
  id: id(),
  teamRunId: uuid("team_run_id").notNull().references(() => agentRuns.id, { onDelete: "cascade" }),
  headline: text("headline").notNull(),
  body: jsonb("body").$type<BriefBody>().notNull(),
  createdAt: createdAt(),
});

export type BriefBody = {
  sections: { title: string; lines: { text: string; href?: string }[] }[];
  teamActivity: string[];
  narrative?: string;
};

// --- Growth ------------------------------------------------------------------------

/** A LinkedIn (or other) post with its own tracked link, so leads can be traced to the post. */
export const contentPosts = appSchema.table("content_posts", {
  id: id(),
  title: text("title").notNull(),
  channel: text("channel").notNull().default("linkedin"),
  /** Tracked link: /go/{slug} → targetPath?utm_source={channel}&utm_content={slug} */
  slug: text("slug").notNull().unique(),
  targetPath: text("target_path").notNull().default("/start"),
  postUrl: text("post_url"),
  clicks: integer("clicks").notNull().default(0),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});

// --- Outreach -------------------------------------------------------------------
//
// The calling desk: businesses, CA firms and people we plan to contact, before
// any of them is a lead. Claude researches them through the HQ connector
// (/api/mcp); the owner calls, messages and visits from HQ, and every attempt
// is a touch, so activity and what works can be measured.

export const prospectStatus = appSchema.enum("prospect_status", [
  "to_contact",
  "trying",
  "talking",
  "meeting",
  "lead",
  "partner",
  "not_now",
  "dropped",
]);
export const touchChannel = appSchema.enum("touch_channel", ["call", "whatsapp", "email", "linkedin", "visit", "note"]);

export const prospects = appSchema.table(
  "prospects",
  {
    id: id(),
    /** The business or firm. */
    name: text("name").notNull(),
    contactName: text("contact_name"),
    contactRole: text("contact_role"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    linkedinUrl: text("linkedin_url"),
    mapsUrl: text("maps_url"),
    city: text("city").notNull().default("Pune"),
    area: text("area"),
    industry: text("industry"),
    /** A company's MCA Corporate Identification Number: the one sure way to tell two companies apart. */
    cin: text("cin").unique(),
    /** "business", "school", "ca_firm", "manufacturer" or "network" (someone the owner knows). */
    kind: text("kind").notNull().default("business"),
    /** A = gets a personal demo, B = an audit page, C = a researched call. */
    tier: text("tier").notNull().default("C"),
    score: integer("score").notNull().default(50),
    /** Why now: the job ad, the review, the ranking gap that makes this business worth a call. */
    signal: text("signal"),
    /** The 30-second research brief read before calling. */
    brief: text("brief"),
    /** Suggested first line for the call or message. */
    opener: text("opener"),
    status: prospectStatus("status").notNull().default("to_contact"),
    statusReason: text("status_reason"),
    /** Asked not to be contacted, or a number to never call again. */
    doNotContact: boolean("do_not_contact").notNull().default(false),
    nextFollowUpAt: timestamp("next_follow_up_at", { withTimezone: true }),
    /** Calls that didn't reach anyone in a row; reset by any real conversation. */
    missedCalls: integer("missed_calls").notNull().default(0),
    lastTouchAt: timestamp("last_touch_at", { withTimezone: true }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    /** A CA firm's referral link (a tracked link in content_posts, channel "referral"). */
    referralPostId: uuid("referral_post_id").references(() => contentPosts.id, { onDelete: "set null" }),
    /** "claude", "owner" or "import". */
    source: text("source").notNull().default("owner"),
    /** Where the research came from (a listing, a job ad, a review). */
    sourceUrl: text("source_url"),
    notes: text("notes"),
    // --- Signal engine (src/server/engine.ts) ---
    /** Fit facts, e.g. { board: "CBSE", students: 900 } or { partners: 4 } (FIT_RULES in knowledge/engine.ts). */
    facts: jsonb("facts").$type<Record<string, string | number | boolean>>().notNull().default({}),
    pincode: text("pincode"),
    /** From the Google Maps link when it has them, for distance filters. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    /** How the score was made: fit, trigger, timing and reach (0–1), the signals behind it and what's missing. */
    scoreParts: jsonb("score_parts").$type<ScoreParts>(),
    /** The one-sentence reason to contact them now, from their strongest signal. */
    reason: text("reason"),
    scoredAt: timestamp("scored_at", { withTimezone: true }),
    /** The personal asset the play sends: readiness report, check or demo link. */
    assetUrl: text("asset_url"),
    /**
     * The asset goes out as {site}/r/{linkToken}, which forwards to assetUrl and
     * counts real opens (src/server/asset-links.ts), so the desk knows who read it.
     */
    linkToken: text("link_token")
      .notNull()
      .unique()
      .default(sql`substr(md5(random()::text || clock_timestamp()::text), 1, 12)`),
    linkOpens: integer("link_opens").notNull().default(0),
    linkFirstOpenedAt: timestamp("link_first_opened_at", { withTimezone: true }),
    linkLastOpenedAt: timestamp("link_last_opened_at", { withTimezone: true }),
    /** Visits to their personal live demo link ({site}/demo?p={linkToken}); details in demo_visits. */
    demoVisits: integer("demo_visits").notNull().default(0),
    /** When on, their live demo link shows their company, name, role, place and industry instead of the demo company's. */
    demoPersonal: boolean("demo_personal").notNull().default(false),
    demoFirstVisitAt: timestamp("demo_first_visit_at", { withTimezone: true }),
    demoLastVisitAt: timestamp("demo_last_visit_at", { withTimezone: true }),
    /** The play (sequence of touches) they're on, the next step's index and when it started. */
    play: text("play"),
    playStep: integer("play_step").notNull().default(0),
    playStartedAt: timestamp("play_started_at", { withTimezone: true }),
    /** Why the play stopped: they replied, finished, opted out. */
    playEndedReason: text("play_ended_reason"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("prospects_status_idx").on(t.status), index("prospects_follow_up_idx").on(t.nextFollowUpAt), index("prospects_phone_idx").on(t.phone)],
);

export type ScoreParts = {
  fit: number;
  trigger: number;
  timing: number;
  reach: number;
  timingLabel?: string;
  /** The signals that made the trigger score, strongest first. */
  top: { signalId: string; type: string; contribution: number }[];
  /** Research that would sharpen the score: facts, a decision maker, a signal. */
  missing: string[];
};

/** One attempt to reach a prospect: a call, a message, a visit. Claude adds the transcript and analysis of recorded calls. */
export const touches = appSchema.table(
  "touches",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    channel: touchChannel("channel").notNull(),
    /** OUTCOMES in knowledge/outreach.ts, e.g. "no_answer", "interested", "meeting_booked". */
    outcome: text("outcome").notNull(),
    /** The objection they raised (OBJECTIONS in knowledge/outreach.ts), if any. */
    objection: text("objection"),
    note: text("note"),
    durationSec: integer("duration_sec"),
    recordingRef: text("recording_ref"),
    transcript: text("transcript"),
    /** Claude's call review: summary, objections, talk ratio, next step, coaching. */
    analysis: jsonb("analysis"),
    /** "owner" or "claude". */
    loggedBy: text("logged_by").notNull().default("owner"),
    authorId: uuid("author_id").references(() => users.id),
    // What the engine learns from: who it was with, the reason used, and the play step and message variant.
    contactId: uuid("contact_id").references(() => prospectContacts.id, { onDelete: "set null" }),
    signalId: uuid("signal_id").references(() => buyingSignals.id, { onDelete: "set null" }),
    play: text("play"),
    playStep: integer("play_step"),
    variant: text("variant"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("touches_prospect_idx").on(t.prospectId), index("touches_occurred_idx").on(t.occurredAt)],
);

/** The people at a school or firm: principal, trustee, partner, coordinator. Several per prospect. */
export const prospectContacts = appSchema.table(
  "prospect_contacts",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Their title, e.g. "Principal", "Managing partner". */
    title: text("title"),
    /** CONTACT_ROLES in knowledge/engine.ts: decision_maker, budget_owner, champion, influencer, gatekeeper. */
    role: text("role").notNull().default("decision_maker"),
    phone: text("phone"),
    email: text("email"),
    linkedinUrl: text("linkedin_url"),
    /** Where the name and details were published. */
    sourceUrl: text("source_url"),
    notes: text("notes"),
    doNotContact: boolean("do_not_contact").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("prospect_contacts_prospect_idx").on(t.prospectId)],
);

/** A dated reason to contact a prospect now: a job ad, a new principal, a deadline. Fades with time. */
export const buyingSignals = appSchema.table(
  "buying_signals",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    /** SIGNAL_TYPES in knowledge/engine.ts. */
    type: text("type").notNull(),
    /** One line with specifics: "Hiring a robotics teacher at ₹30k, Naukri, 20 Oct". */
    title: text("title").notNull(),
    detail: text("detail"),
    sourceUrl: text("source_url"),
    /** When it happened (the ad's date, the day they joined); the fade is counted from here. */
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    /** After this it no longer counts. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** How sure the researcher is that it's real and current, 0–1. */
    confidence: doublePrecision("confidence").notNull().default(0.8),
    /** "claude", "owner" or "engine". */
    foundBy: text("found_by").notNull().default("claude"),
    /** Same type and source on the same prospect is one signal. */
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("buying_signals_prospect_idx").on(t.prospectId), uniqueIndex("buying_signals_dedupe_idx").on(t.prospectId, t.dedupeKey)],
);

/** What the owner or Claude told the engine about a lead or a reason (FEEDBACK_KINDS). */
export const engineFeedback = appSchema.table(
  "engine_feedback",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    signalId: uuid("signal_id").references(() => buyingSignals.id, { onDelete: "set null" }),
    touchId: uuid("touch_id").references(() => touches.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    note: text("note"),
    /** "owner" or "claude". */
    givenBy: text("given_by").notNull().default("owner"),
    createdAt: createdAt(),
  },
  (t) => [index("engine_feedback_prospect_idx").on(t.prospectId)],
);

/**
 * What the engine has learned: for each segment and dimension (a signal type,
 * a channel, a play step, a message variant, an area, a fit band, an hour)
 * how many tries, how many turned into a conversation, a meeting, a win, and
 * the weight it now uses. Rebuilt from the raw history on every learning run.
 */
export const engineStats = appSchema.table(
  "engine_stats",
  {
    id: id(),
    segment: text("segment").notNull(),
    dimension: text("dimension").notNull(),
    key: text("key").notNull(),
    trials: doublePrecision("trials").notNull().default(0),
    successes: doublePrecision("successes").notNull().default(0),
    meetings: integer("meetings").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    /** The rate the engine uses now: the prior, moved by the evidence. */
    weight: doublePrecision("weight").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("engine_stats_key_idx").on(t.segment, t.dimension, t.key)],
);

/**
 * A personal key for the HQ connector. Claude Code signed in to that person's
 * own Claude account uses it, so their hunts run on their plan and are
 * credited to them. Only the hash is stored; the key is shown once.
 */
export const connectorTokens = appSchema.table("connector_tokens", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Where it's used, e.g. "Cloud routine" or "Laptop". */
  label: text("label").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  /** The key's first characters, to tell keys apart. */
  hint: text("hint").notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  /**
   * "personal" (acts as its person, for their own Claude), "runner" (the
   * laptop runner's control key: /api/team only) or "run" (one agent run:
   * read-only tools for one task, expires with it). Runner and run keys can
   * never act as the owner (src/server/team-tasks.ts).
   */
  kind: text("kind").notNull().default("personal"),
  /** For a run key: the task it was minted for. */
  taskId: uuid("task_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  /** The runner's last check-in and what it said about itself (version, host, capacity, usage). */
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  runnerInfo: jsonb("runner_info").$type<Record<string, unknown>>(),
  createdAt: createdAt(),
});

export type HuntPlace = { city?: string; area?: string; pincode?: string; near?: { area: string; km: number } };
export type HuntResult = { added: number; updated: number; warm: number; summary: string };

/**
 * A request to find warm leads, made from HQ and run by someone's own Claude
 * (a cloud routine or their laptop) which claims it through the connector.
 */
export const huntRequests = appSchema.table(
  "hunt_requests",
  {
    id: id(),
    /** SEGMENTS in knowledge/engine.ts. */
    segment: text("segment").notNull(),
    place: jsonb("place").$type<HuntPlace>().notNull().default({}),
    count: integer("count").notNull().default(25),
    /** Anything else the hunter should know: "only CBSE", "firms with audit practices". */
    brief: text("brief"),
    /** Whose Claude should run it; null = whoever's Claude is free first. */
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    /** "queued", "running", "done", "failed" or "cancelled". */
    status: text("status").notNull().default("queued"),
    claimedBy: uuid("claimed_by").references(() => users.id, { onDelete: "set null" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    result: jsonb("result").$type<HuntResult>(),
    error: text("error"),
    // --- The revenue team's task queue (src/server/team-tasks.ts) ---
    /** "hunt" (a person's Claude, through claim_hunt) or a runner task type: TASK_TYPES. */
    type: text("type").notNull().default("hunt"),
    /** The task's input, checked against its type's schema. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** Higher runs first: a chat question before a research batch. */
    priority: integer("priority").notNull().default(0),
    /** A running task whose lease passes this goes back in the queue. */
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    /** Bumped on every claim; a result carrying an older fence is refused (a laptop woke from sleep). */
    fence: integer("fence").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    /** A retried task waits until then. */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    /** The task that asked for this one (a handoff between roles). */
    parentId: uuid("parent_id"),
    /** The same request twice makes one task. */
    idempotencyKey: text("idempotency_key").unique(),
    /** The validated result the runner submitted. */
    output: jsonb("output").$type<Record<string, unknown>>(),
    /** What the run is doing, newest last, capped: [{ at, text }]. */
    progress: jsonb("progress").$type<{ at: string; text: string }[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("hunt_requests_status_idx").on(t.status, t.createdAt), index("hunt_requests_queue_idx").on(t.status, t.type, t.priority)],
);

/** One learning run: how many prospects it rescored and what changed, so the owner can see the engine learn. */
export const engineRuns = appSchema.table("engine_runs", {
  id: id(),
  trigger: text("trigger").notNull(),
  prospectsScored: integer("prospects_scored").notNull().default(0),
  touchesRead: integer("touches_read").notNull().default(0),
  /** Weights that moved: [{ segment, dimension, key, from, to, trials }]. */
  changes: jsonb("changes").$type<{ segment: string; dimension: string; key: string; from: number | null; to: number; trials: number }[]>().notNull().default([]),
  /** Plain-language lessons for the owner and for tomorrow's research. */
  insights: jsonb("insights").$type<string[]>().notNull().default([]),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A prospect's personal demo page (/demo/{slug}): "your AI salesperson",
 * answering from their own catalogue and prices, plus a short audit. Claude
 * researches the knowledge from public sources; opening it alerts the owner.
 */
export const demos = appSchema.table("demos", {
  id: id(),
  prospectId: uuid("prospect_id")
    .notNull()
    .unique()
    .references(() => prospects.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  businessName: text("business_name").notNull(),
  /** The first message the AI salesperson sends. */
  greeting: text("greeting").notNull(),
  /** What the demo answers from: products, prices, hours, location, policies, FAQs. */
  knowledge: text("knowledge").notNull(),
  sampleQuestions: jsonb("sample_questions").$type<string[]>().notNull().default([]),
  /** Findings shown under the chat: [{ title, finding, impact, fix }]. */
  audit: jsonb("audit").$type<{ title: string; finding: string; impact: string; fix: string }[]>().notNull().default([]),
  views: integer("views").notNull().default(0),
  chats: integer("chats").notNull().default(0),
  firstViewedAt: timestamp("first_viewed_at", { withTimezone: true }),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One visit to the live operating-system demo (/demo, or the demo on /services).
 * A personal link (/demo?p={linkToken}) ties the visit to a prospect; other
 * visits stay anonymous and keep only coarse facts: city from the request,
 * device type, where they came from. No IP address is stored. Staff and
 * automated link checkers are never recorded (src/server/demo-visits.ts).
 */
export const demoVisits = appSchema.table(
  "demo_visits",
  {
    id: id(),
    prospectId: uuid("prospect_id").references(() => prospects.id, { onDelete: "set null" }),
    /** A random id kept in the visitor's browser, so repeat anonymous visits group together. */
    visitorId: text("visitor_id"),
    /** "demo" (the shareable page) or "services" (the demo on the Services page). */
    page: text("page").notNull().default("demo"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** Seconds the demo was on screen and the tab visible. */
    activeSeconds: integer("active_seconds").notNull().default(0),
    /** Modules opened, in order, e.g. ["home", "trace", "finance"]. */
    views: jsonb("views").$type<string[]>().notNull().default([]),
    /** What they did, e.g. ["approve:price", "order:SO-1182", "fullscreen", "cta"]. */
    actions: jsonb("actions").$type<string[]>().notNull().default([]),
    /** The name the reader typed when the proposal or its demo opened (the only thing asked). */
    viewerName: text("viewer_name"),
    /** "phone", "tablet" or "desktop". */
    device: text("device"),
    city: text("city"),
    region: text("region"),
    country: text("country"),
    /** The referring site's host, e.g. "linkedin.com". */
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    createdAt: createdAt(),
  },
  (t) => [index("demo_visits_prospect_idx").on(t.prospectId), index("demo_visits_started_idx").on(t.startedAt)],
);

/**
 * An outreach email to a prospect in the "Toran" theme: drafted by the owner or
 * Claude, tested on the owner's own inbox, then sent from HQ. The client button
 * stays locked until a test was sent of the current version.
 */
export const outreachEmails = appSchema.table(
  "outreach_emails",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    toEmail: text("to_email"),
    cc: text("cc"),
    subject: text("subject").notNull(),
    /** EmailContent in knowledge/email-theme.ts. */
    content: jsonb("content").$type<EmailContent>().notNull(),
    /** "draft" until sent to the prospect, then "sent". */
    status: text("status").notNull().default("draft"),
    /** Goes up on every save; a test counts only for the version it was sent of. */
    version: integer("version").notNull().default(1),
    testedVersion: integer("tested_version"),
    testSentTo: text("test_sent_to"),
    testSentAt: timestamp("test_sent_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Resend's id for the last test or send, to look up whether it was delivered. */
    resendId: text("resend_id"),
    touchId: uuid("touch_id").references(() => touches.id, { onDelete: "set null" }),
    /** "owner" or "claude". */
    draftedBy: text("drafted_by").notNull().default("owner"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("outreach_emails_prospect_idx").on(t.prospectId, t.createdAt)],
);

/** A test enquiry the owner sent a business, timed until they replied: evidence for the pitch and the Pune report. */
export const responseTests = appSchema.table(
  "response_tests",
  {
    id: id(),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    /** "whatsapp", "website", "call" or "email". */
    channel: text("channel").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("response_tests_prospect_idx").on(t.prospectId)],
);

/** What Claude writes back: the nightly review, research notes, playbook changes. */
export const outreachNotes = appSchema.table(
  "outreach_notes",
  {
    id: id(),
    /** "review", "research" or "playbook". */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    author: text("author").notNull().default("claude"),
    createdAt: createdAt(),
  },
  (t) => [index("outreach_notes_kind_idx").on(t.kind, t.createdAt)],
);

/** Outgoing notifications (the brief by email or WhatsApp), including ones skipped because a channel isn't set up. */
export const notifications = appSchema.table("notifications", {
  id: id(),
  channel: text("channel").notNull(),
  recipient: text("recipient"),
  subject: text("subject"),
  body: text("body").notNull(),
  status: text("status").notNull(), // "sent" | "failed" | "skipped"
  error: text("error"),
  /** Stops a once-a-period email (the weekly client digest) going out twice. */
  dedupeKey: text("dedupe_key").unique(),
  createdAt: createdAt(),
});

/** A conversation on a client's support request: the client and amfire reply back and forth. */
export const supportMessages = appSchema.table(
  "support_messages",
  {
    id: id(),
    requestId: uuid("request_id").notNull().references(() => supportRequests.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    authorId: uuid("author_id").references(() => users.id),
    /** True when written by amfire staff. */
    fromStaff: boolean("from_staff").notNull().default(false),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("support_messages_request_idx").on(t.requestId)],
);

// --- Rate limits ---------------------------------------------------------------

/** Fixed-window counters shared by every server instance (serverless-safe). */
export const rateLimits = appSchema.table("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

// --- Audit -----------------------------------------------------------------

export const auditEvents = appSchema.table(
  "audit_events",
  {
    id: id(),
    actorId: uuid("actor_id").references(() => users.id),
    orgId: uuid("org_id").references(() => organizations.id),
    action: text("action").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id"),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_subject_idx").on(t.subjectType, t.subjectId)],
);

export type Lead = typeof leads.$inferSelect;
export type Recommendation = typeof recommendations.$inferSelect;
export type Proposal = typeof proposals.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type User = typeof users.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type Interaction = typeof interactions.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type Signal = typeof signals.$inferSelect;
export type Memory = typeof memories.$inferSelect;
export type ChangeRequest = typeof changeRequests.$inferSelect;
export type ContentPost = typeof contentPosts.$inferSelect;
export type ChecklistItem = typeof checklistItems.$inferSelect;
export type Prospect = typeof prospects.$inferSelect;
export type Touch = typeof touches.$inferSelect;
export type OutreachNote = typeof outreachNotes.$inferSelect;
export type Demo = typeof demos.$inferSelect;
export type OutreachEmail = typeof outreachEmails.$inferSelect;
export type ResponseTest = typeof responseTests.$inferSelect;
export type ProspectContact = typeof prospectContacts.$inferSelect;
export type BuyingSignal = typeof buyingSignals.$inferSelect;
export type EngineStat = typeof engineStats.$inferSelect;
export type EngineRun = typeof engineRuns.$inferSelect;
export type ConnectorToken = typeof connectorTokens.$inferSelect;
export type HuntRequest = typeof huntRequests.$inferSelect;
export type ServicePath = (typeof servicePath.enumValues)[number];
export type MemberRole = (typeof memberRole.enumValues)[number];
