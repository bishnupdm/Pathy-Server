/**
 * The catalogue of gateable features.
 *
 * A **feature** is a capability of the deployment, not of the caller. The
 * distinction matters at every layer below this one:
 *
 * - A *permission* (`roles/permission-catalogue.ts`) is granted to a role
 *   and resolved per request against the tenancy. Two callers at the same
 *   laboratory get different answers.
 * - A *feature* is a property of the installation. Every caller gets the
 *   same answer, no role changes it, and the fix is a deployment change
 *   rather than an administrative one.
 *
 * Keeping them apart is what stops a paywalled screen from looking like a
 * broken role assignment, and it is why `@RequiresFeature` runs *after*
 * `@RequirePermissions` in `RequestContextGuard`: a caller who could not
 * perform the operation anyway is refused for lacking permission and is
 * never told what the laboratory has not bought.
 *
 * Names are contract — the web application matches on them — so renaming
 * one is a breaking change. Add a new name instead.
 */
export const FEATURES = {
  reports: {
    label: "Reports and delivery",
    /**
     * Why a host might not have it, in the words of whoever has to fix it.
     *
     * Surfaced to the browser and shown beside the badge, so it must say
     * something a laboratory administrator can act on rather than naming
     * an environment variable they have never heard of.
     */
    requirement:
      "Report rendering needs a Chromium browser and storage that keeps a file " +
      "permanently. This deployment has neither, so reports are part of the " +
      "premium plan.",
    /** The other way to be without it: the server can, the plan does not. */
    notInPlan: "Reports are not part of this laboratory's plan. Contact support to add them.",
    /** What stops working. Rendered as the badge's explanation. */
    covers: [
      "Generating, previewing and releasing reports",
      "Amending a released report",
      "Sending reports by email or WhatsApp",
      "Patient report links",
      "Branch letterheads and signature images",
    ],
  },
} as const;

export type FeatureName = keyof typeof FEATURES;

export const FEATURE_NAMES = Object.keys(FEATURES) as readonly FeatureName[];
