/**
 * What somebody who is not an owner may do on the admin site (docs/API.md §25.2).
 *
 * Kept apart from `permission-catalogue.ts`, and never merged with it: an account
 * owner holds every code in there by construction, so one of these among them would
 * let every laboratory's owner run the platform.
 *
 * `manage` always comes with `view`. Agreements and the log have no `manage`:
 * publishing is an owner's, and nobody edits the log.
 */
export const OPERATOR_PERMISSIONS = [
  "laboratories:view",
  "laboratories:manage",
  "tickets:view",
  "tickets:manage",
  "announcements:view",
  "announcements:manage",
  "master-data:view",
  "master-data:manage",
  "billing:view",
  "billing:manage",
  "agreements:view",
  "errors:view",
  "errors:manage",
  "log:view",
] as const;
export type OperatorPermission = (typeof OPERATOR_PERMISSIONS)[number];

/** An owner may do everything. Anybody else, what their permissions say. */
export const OPERATOR_ROLES = ["OWNER", "STAFF"] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

/** Each once, in the order above, and never a `manage` without its `view`. */
export function completed(given: readonly OperatorPermission[]): OperatorPermission[] {
  return OPERATOR_PERMISSIONS.filter(
    (code) => given.includes(code) || given.includes(managing(code)),
  );
}

/** What is stored and what is held differ for an owner, whose row holds none. */
export const permissionsOf = (
  role: OperatorRole,
  stored: readonly OperatorPermission[],
): readonly OperatorPermission[] => (role === "OWNER" ? OPERATOR_PERMISSIONS : completed(stored));

/** "Manages laboratories, tickets. Sees billing." For the log. */
export function accessInWords(role: OperatorRole, given: readonly OperatorPermission[]): string {
  if (role === "OWNER") return "Owner";
  const sections = (level: string) =>
    given.filter((code) => code.endsWith(level)).map((code) => code.split(":")[0] ?? "");
  const manages = sections(":manage");
  const sees = sections(":view").filter((section) => !manages.includes(section));
  return (
    [
      manages.length > 0 ? `Manages ${manages.join(", ")}.` : "",
      sees.length > 0 ? `Sees ${sees.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ") || "Nothing yet"
  );
}

const managing = (code: OperatorPermission) =>
  code.replace(":view", ":manage") as OperatorPermission;
