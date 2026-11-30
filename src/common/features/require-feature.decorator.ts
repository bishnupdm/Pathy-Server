import { SetMetadata } from "@nestjs/common";

import type { FeatureName } from "./feature.js";

export const REQUIRED_FEATURE_KEY = "features:requiredFeature";

/**
 * Declares the deployment feature a route needs.
 *
 *   @RequirePermissions("report:generate")
 *   @RequiresFeature("reports")
 *   @Post(":id/report")
 *   generate(...) { … }
 *
 * One feature per route, not a list: a route that genuinely needed two
 * would be doing two things. The guard refuses with **402**, which says the
 * request was well-formed and the laboratory is not entitled to it — as
 * distinct from 403, which says this caller is not.
 *
 * Reads are deliberately left undecorated even on gated resources, so a
 * laboratory that switches a feature off can still see what it recorded
 * while it was on. Gating a read would turn a paywall into data loss.
 */
export const RequiresFeature = (feature: FeatureName) => SetMetadata(REQUIRED_FEATURE_KEY, feature);
