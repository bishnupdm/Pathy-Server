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
 * `LABORATORY_ADMINISTRATOR` is the only one granted `role:manage`, which is
 * what makes it the role that can change all the others.
 */
export const DEFAULT_ROLES: readonly {
  name: string;
  description: string;
  permissions: readonly string[];
}[] = [
  {
    name: "Laboratory Administrator",
    description: "Manages laboratory configuration, users, roles and branches",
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
    ],
  },
  {
    name: "Doctor",
    description: "Views permitted patient and report information",
    permissions: ["patient:read", "order:read", "result:read", "report:read"],
  },
] as const;
