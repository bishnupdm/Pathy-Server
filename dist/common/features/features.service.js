var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import { FEATURES, FEATURE_NAMES } from "./feature.js";
let FeaturesService = class FeaturesService {
    enabled;
    constructor(config) {
        this.enabled = config.getOrThrow(APP_CONFIG_KEY).features;
    }
    isEnabled(name, context) {
        return this.enabled[name] && (context?.reportsIncluded ?? true);
    }
    reasonFor(name, context) {
        if (!this.enabled[name])
            return FEATURES[name].requirement;
        return this.isEnabled(name, context) ? null : FEATURES[name].notInPlan;
    }
    describe(context) {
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
};
FeaturesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [ConfigService])
], FeaturesService);
export { FeaturesService };
//# sourceMappingURL=features.service.js.map