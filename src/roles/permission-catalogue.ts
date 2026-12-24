/**
 * The permission catalogue (docs/PHASES.md §11).
 *
 * Permissions are platform-global definitions: the set of things this
 * software can do is a property of the software, not of any one laboratory
 * (docs/DATABASE.md §6). A tenant chooses which of them its roles grant.
 *
 * Codes are `resource:action`. They are **contract**. Renaming one silently
 * widens or narrows access for every tenant that granted it, so codes are
 * added, never edited — a replacement is a new code plus a migration that
 * moves the grants.
 */

export interface PermissionDefinition {
  readonly code: string;
  readonly description: string;
}

/**
 * Grouped only for readability here and on the role-editing screen; the
 * grouping carries no authorisation meaning.
 */
export const PERMISSION_CATALOGUE: readonly PermissionDefinition[] = [
  // --- Laboratory configuration -------------------------------------------
  { code: "tenant:read", description: "View laboratory settings" },
  { code: "tenant:manage", description: "Change laboratory settings" },
  { code: "branch:read", description: "View branches" },
  { code: "branch:manage", description: "Create and change branches" },
  { code: "user:read", description: "View users and their access" },
  { code: "user:manage", description: "Invite users and change their access" },
  { code: "role:read", description: "View roles and their permissions" },
  { code: "role:manage", description: "Create roles and assign permissions" },

  // --- Master data ---------------------------------------------------------
  { code: "masterdata:read", description: "View tests, packages and laboratory configuration" },
  { code: "masterdata:manage", description: "Change tests, packages and laboratory configuration" },
  { code: "doctor:read", description: "View referring doctors" },
  { code: "doctor:manage", description: "Create and change referring doctors" },

  // --- Patients and visits -------------------------------------------------
  { code: "patient:create", description: "Register patients" },
  { code: "patient:read", description: "View patient records" },
  { code: "patient:update", description: "Change patient records" },
  { code: "visit:create", description: "Create visits" },
  { code: "visit:read", description: "View visits" },
  { code: "visit:update", description: "Change visits" },

  // --- Orders --------------------------------------------------------------
  { code: "order:create", description: "Create test orders" },
  { code: "order:read", description: "View test orders" },
  { code: "order:update", description: "Change test orders" },
  { code: "order:cancel", description: "Cancel test orders" },

  // --- Samples -------------------------------------------------------------
  { code: "sample:read", description: "View samples" },
  { code: "sample:collect", description: "Record sample collection" },
  { code: "sample:receive", description: "Receive samples into the laboratory" },
  { code: "sample:reject", description: "Reject samples" },

  // --- Results -------------------------------------------------------------
  { code: "result:read", description: "View results" },
  { code: "result:enter", description: "Enter and save draft results" },
  { code: "result:submit", description: "Submit results for verification" },
  // Separate from result:submit on purpose: the person who enters a result
  // and the person who verifies it are different roles (docs/PRD.md §4).
  { code: "result:verify", description: "Verify results" },

  // --- Reports -------------------------------------------------------------
  { code: "report:read", description: "View reports" },
  { code: "report:generate", description: "Generate reports" },
  // Report release is server-authoritative and never offline by default
  // (docs/PRD.md §8, §15).
  { code: "report:release", description: "Release reports to patients" },
  // Separate from release on purpose (Phase 12.3): releasing authorises a
  // document to leave the building, delivering hands it over, and the
  // receptionist at the counter is not the person who verified it.
  { code: "report:deliver", description: "Send released reports to patients" },

  // --- Billing -------------------------------------------------------------
  { code: "billing:read", description: "View invoices and balances" },
  { code: "billing:create", description: "Create invoices" },
  { code: "payment:read", description: "View payments" },
  { code: "payment:create", description: "Record payments" },
  { code: "payment:refund", description: "Issue refunds" },

  // --- External laboratories (docs/PHASES.md Phase 19) ---------------------
  //
  // Ten codes, and two codes that are deliberately **absent**. There is no
  // `external_result:enter` and no `external_result:verify`: an externally
  // performed test produces an ordinary result, entered on the ordinary
  // sheet and signed under `result:verify`. A second verification code
  // would be a second answer to "who may sign this finding", and the rule
  // that a result is never verified by whoever entered it has to hold
  // whoever performed the test.
  //
  // `externallab:*` follows the `masterdata:*` shape — read and manage —
  // because an external laboratory and its test mappings are configuration.
  // The referral codes are granular because the acts are genuinely held by
  // different people: a technician raises and dispatches, a receptionist
  // records what came back, and an accountant reconciles the bill without
  // needing to see either.
  { code: "externallab:read", description: "View external laboratories and their test mappings" },
  {
    code: "externallab:manage",
    description: "Create, change and retire external laboratories and their test mappings",
  },
  { code: "referral:read", description: "View external referrals" },
  { code: "referral:create", description: "Refer a test to an external laboratory" },
  { code: "referral:update", description: "Update a referral and record follow-up" },
  { code: "referral:dispatch", description: "Dispatch specimens to an external laboratory" },
  { code: "referral:receive", description: "Record results received from an external laboratory" },
  { code: "referral:cancel", description: "Cancel an external referral" },
  // Separate from the referral codes on purpose: what the laboratory paid
  // for an outsourced test is commercially sensitive and is nobody's
  // business at the bench.
  { code: "externalcost:read", description: "View external laboratory costs" },
  { code: "externalcost:manage", description: "Record external laboratory costs and settlement" },

  // --- Oversight -----------------------------------------------------------
  { code: "dashboard:read", description: "View operational dashboards" },
  { code: "audit:read", description: "View the audit trail" },
] as const;

export const PERMISSION_CODES: readonly string[] = PERMISSION_CATALOGUE.map(
  (permission) => permission.code,
);

const PERMISSION_CODE_SET = new Set(PERMISSION_CODES);

export function isKnownPermission(code: string): boolean {
  return PERMISSION_CODE_SET.has(code);
}

/**
 * Starting roles for a new laboratory, from the user roles in docs/PRD.md §4.
 *
 * A starting point, not a fixed model: roles are tenant-owned, so a
 * laboratory can edit, delete or replace any of these. They exist so a new
 * tenant is usable immediately rather than needing every role built by hand.
 *
 * `Account owner` is the only one granted `role:manage`, which is what makes
 * it the role that can change all the others. It is also the role the
 * laboratory's owner holds — but the owner's authority comes from
 * `tenant_memberships.is_owner`, not from this grant: nothing may be gated
 * on a role's name, and a role is editable while ownership is not
 * (migration `AccountOwner1760198400000`).
 */
export const DEFAULT_ROLES: readonly {
  name: string;
  description: string;
  permissions: readonly string[];
}[] = [
  {
    name: "Account owner",
    description: "Owns this laboratory account and holds every permission",
    // Everything: this is the role that bootstraps the rest.
    permissions: PERMISSION_CODES,
  },
  {
    name: "Branch Manager",
    description: "Runs branch operations and monitors workload",
    permissions: [
      "branch:read",
      "user:read",
      "masterdata:read",
      "doctor:read",
      "patient:read",
      "visit:read",
      "order:read",
      "order:update",
      "order:cancel",
      "sample:read",
      "result:read",
      "report:read",
      "report:deliver",
      "billing:read",
      "payment:read",
      "dashboard:read",
      // Oversight of what has been sent out and what it cost: a branch
      // manager chases the overdue referral and reconciles the bill.
      "externallab:read",
      "referral:read",
      "referral:update",
      "externalcost:read",
    ],
  },
  {
    name: "Receptionist",
    description: "Registers patients and creates visits, orders and payments",
    permissions: [
      "masterdata:read",
      "doctor:read",
      "patient:create",
      "patient:read",
      "patient:update",
      "visit:create",
      "visit:read",
      "visit:update",
      "order:create",
      "order:read",
      "billing:read",
      "billing:create",
      "payment:read",
      "payment:create",
      // Handing a released report over at the counter is front-desk work.
      "report:read",
      "report:deliver",
      // The front desk is where an external laboratory's envelope arrives.
      "externallab:read",
      "referral:read",
      "referral:receive",
    ],
  },
  {
    name: "Sample Collector",
    description: "Collects samples and records collection events",
    permissions: [
      "patient:read",
      "visit:read",
      "order:read",
      "sample:read",
      "sample:collect",
      "sample:reject",
    ],
  },
  {
    name: "Technician",
    description: "Processes samples and enters results",
    permissions: [
      "masterdata:read",
      "patient:read",
      "order:read",
      "sample:read",
      "sample:receive",
      "sample:reject",
      "result:read",
      "result:enter",
      "result:submit",
      // Deciding that a test cannot be run here, and sending it out, is
      // bench work. The cost codes are deliberately not granted.
      "externallab:read",
      "referral:read",
      "referral:create",
      "referral:update",
      "referral:dispatch",
      "referral:cancel",
    ],
  },
  {
    name: "Verifier",
    description: "Reviews and verifies results, and releases reports",
    permissions: [
      "masterdata:read",
      "patient:read",
      "order:read",
      "sample:read",
      "result:read",
      "result:verify",
      "report:read",
      "report:generate",
      "report:release",
      "report:deliver",
      // A verifier signing an outsourced finding has to be able to see
      // which laboratory produced it and read the report they sent.
      "externallab:read",
      "referral:read",
    ],
  },
  {
    name: "Accountant",
    description: "Manages invoices, payments and outstanding balances",
    permissions: [
      "patient:read",
      "order:read",
      "billing:read",
      "billing:create",
      "payment:read",
      "payment:create",
      "payment:refund",
      "dashboard:read",
      // Outsourced cost is a payable, which is this role's work. It carries
      // no referral:create — an accountant does not decide what is sent out.
      "referral:read",
      "externalcost:read",
      "externalcost:manage",
    ],
  },
  {
    name: "Doctor",
    description: "Views permitted patient and report information",
    permissions: ["patient:read", "order:read", "result:read", "report:read"],
  },
] as const;
