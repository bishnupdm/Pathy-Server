import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { FEATURES, FEATURE_NAMES } from "./feature.js";
import type { FeatureName } from "./feature.js";

/** One feature as the browser sees it. */
export interface FeatureView {
  name: FeatureName;
  label: string;
  enabled: boolean;
  /**
   * Why it is off, or null when it is on.
   *
   * Deliberately a reason rather than a filtered list, which is the shape
   * `DeliveryChannelSender.unavailableReason` already established: a screen
   * that merely omitted reports could not tell a user whether the
   * laboratory cannot issue reports or they are not allowed to see them.
   */
  reason: string | null;
  /** What is unavailable while it is off. Empty when it is on. */
  covers: readonly string[];
}

/**
 * Answers what this deployment can do, and what a laboratory's plan includes.
 *
 * The first is read once at construction: it is a property of how the
 * application was deployed. The second is the operator's to change at any
 * time, so it comes with the request's own context (docs/SAAS_PLAN.md §4.3).
 */
@Injectable()
export class FeaturesService {
  private readonly enabled: Readonly<Record<FeatureName, boolean>>;

  constructor(config: ConfigService) {
    this.enabled = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).features;
  }

  /**
   * Whether the server can do it and this laboratory's plan includes it. With
   * no laboratory, the server's answer alone.
   */
  isEnabled(name: FeatureName, context?: TenantContext): boolean {
    return this.enabled[name] && (context?.reportsIncluded ?? true);
  }

  /** The reason a feature is off, or null when it is on. */
  reasonFor(name: FeatureName, context?: TenantContext): string | null {
    if (!this.enabled[name]) return FEATURES[name].requirement;
    return this.isEnabled(name, context) ? null : FEATURES[name].notInPlan;
  }

  /**
   * Every feature with its state and its reason — never a filtered list.
   *
   * The caller needs the disabled ones most: they are what it has to badge.
   */
  describe(context?: TenantContext): readonly FeatureView[] {
    return FEATURE_NAMES.map((name) => {
      const enabled = this.isEnabled(name, context);
      return {
        name,
        label: FEATURES[name].label,
        enabled,
        reason: this.reasonFor(name, context),
        covers: enabled ? [] : FEATURES[name].covers,
      };
    });
  }
}
