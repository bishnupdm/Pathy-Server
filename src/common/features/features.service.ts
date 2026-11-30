import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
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
 * Answers what this deployment can do.
 *
 * Reads configuration once at construction. A feature flag cannot change
 * while the process runs — it is a property of how the application was
 * deployed — so re-reading it per request would only invite a cache that
 * disagrees with the guard.
 */
@Injectable()
export class FeaturesService {
  private readonly enabled: Readonly<Record<FeatureName, boolean>>;

  constructor(config: ConfigService) {
    this.enabled = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).features;
  }

  isEnabled(name: FeatureName): boolean {
    return this.enabled[name];
  }

  /** The reason a feature is off, or null when it is on. */
  reasonFor(name: FeatureName): string | null {
    return this.enabled[name] ? null : FEATURES[name].requirement;
  }

  /**
   * Every feature with its state and its reason — never a filtered list.
   *
   * The caller needs the disabled ones most: they are what it has to badge.
   */
  describe(): readonly FeatureView[] {
    return FEATURE_NAMES.map((name) => {
      const enabled = this.enabled[name];
      return {
        name,
        label: FEATURES[name].label,
        enabled,
        reason: enabled ? null : FEATURES[name].requirement,
        covers: enabled ? [] : FEATURES[name].covers,
      };
    });
  }
}
