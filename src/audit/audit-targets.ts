/**
 * Which table a route's first word is about, and how its record is named.
 *
 * `label` and `branch` are SQL over the row aliased `t`. They are constants
 * in this file and nothing a caller sends reaches them.
 */
export interface AuditTarget {
  table: string;
  label: string;
  branch?: string;
}

const NAMED = `t."name"`;
const ORDER_OF_ITEM = `FROM "orders" o WHERE o."id" = t."order_id" AND o."tenant_id" = t."tenant_id"`;

export const AUDIT_TARGETS: Readonly<Record<string, AuditTarget>> = {
  patients: {
    table: "patients",
    label: `concat_ws(' ', t."first_name", t."last_name", '(' || t."patient_code" || ')')`,
  },
  visits: { table: "visits", label: `t."visit_number"`, branch: `t."branch_id"` },
  orders: { table: "orders", label: `t."order_number"`, branch: `t."branch_id"` },
  "order-items": {
    table: "order_items",
    label: `(SELECT o."order_number" || coalesce(' · ' || x."name", '')
               FROM "orders" o LEFT JOIN "tests" x ON x."id" = t."test_id"
              WHERE o."id" = t."order_id" AND o."tenant_id" = t."tenant_id")`,
    branch: `(SELECT o."branch_id" ${ORDER_OF_ITEM})`,
  },
  results: {
    table: "results",
    label: `(SELECT o."order_number" || ' · ' || p."name"
               FROM "order_items" i
               JOIN "orders" o ON o."id" = i."order_id"
               JOIN "test_parameters" p ON p."id" = t."test_parameter_id"
              WHERE i."id" = t."order_item_id" AND i."tenant_id" = t."tenant_id")`,
    branch: `t."branch_id"`,
  },
  samples: { table: "samples", label: `t."barcode"`, branch: `t."branch_id"` },
  reports: { table: "reports", label: `t."report_number"`, branch: `t."branch_id"` },
  deliveries: {
    table: "report_deliveries",
    label: `(SELECT r."report_number" FROM "reports" r
              WHERE r."id" = t."report_id" AND r."tenant_id" = t."tenant_id")`,
    branch: `t."branch_id"`,
  },
  invoices: { table: "invoices", label: `t."invoice_number"`, branch: `t."branch_id"` },
  payments: { table: "payments", label: `t."payment_number"`, branch: `t."branch_id"` },
  expenses: {
    table: "expenses",
    label: `coalesce(t."paid_to", t."category")`,
    branch: `t."branch_id"`,
  },
  referrals: {
    table: "external_referrals",
    label: `t."referral_number"`,
    branch: `t."branch_id"`,
  },
  members: {
    table: "tenant_memberships",
    label: `(SELECT u."name" FROM "users" u WHERE u."id" = t."user_id")`,
  },
  roles: { table: "roles", label: NAMED },
  branches: { table: "branches", label: NAMED },
  doctors: { table: "doctors", label: NAMED },
  tests: { table: "tests", label: NAMED },
  packages: { table: "packages", label: NAMED },
  departments: { table: "departments", label: NAMED },
  containers: { table: "containers", label: NAMED },
  "sample-types": { table: "sample_types", label: NAMED },
  organisms: { table: "organisms", label: NAMED },
  antibiotics: { table: "antibiotics", label: NAMED },
  "narrative-templates": { table: "narrative_templates", label: NAMED },
  "external-laboratories": { table: "external_laboratories", label: NAMED },
  tickets: { table: "support_tickets", label: `concat('#', t."number", ' ', t."subject")` },
  "external-test-mappings": { table: "external_test_mappings", label: `t."external_test_name"` },
};

/** Sign-in and account events, which no tenant-owned route carries. */
export const ACCOUNT_ENTITY = "account";

export interface AuditRoute {
  entity: string;
  action: string;
  /** The name of the parameter holding the record's id, when there is one. */
  idParam: string | null;
}

/**
 * What a route does, read off its own pattern:
 * `POST /orders/:id/cancel` is `orders` and `cancel`. What is under `/account`
 * is named by its second word, since `account` alone means signing in.
 */
export function describeRoute(method: string, pattern: string): AuditRoute | null {
  const [entity, ...rest] = pattern
    .replace(/^\/?api\/v\d+\/(account\/)?/, "")
    .split("/")
    .filter(Boolean);
  if (!entity) return null;

  const words = rest.filter((part) => !part.startsWith(":"));
  const verb = method === "POST" ? "create" : method === "DELETE" ? "delete" : "update";
  const first = rest[0];

  return {
    entity,
    action:
      words.length === 0 ? verb : method === "POST" ? words.join(".") : [...words, verb].join("."),
    idParam: first?.startsWith(":") ? first.slice(1) : null,
  };
}
