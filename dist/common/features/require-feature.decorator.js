import { SetMetadata } from "@nestjs/common";
export const REQUIRED_FEATURE_KEY = "features:requiredFeature";
export const RequiresFeature = (feature) => SetMetadata(REQUIRED_FEATURE_KEY, feature);
//# sourceMappingURL=require-feature.decorator.js.map