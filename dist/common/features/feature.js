export const FEATURES = {
    reports: {
        label: "Reports and delivery",
        requirement: "Report rendering needs a Chromium browser and storage that keeps a file " +
            "permanently. This deployment has neither, so reports are part of the " +
            "premium plan.",
        notInPlan: "Reports are not part of this laboratory's plan. Contact support to add them.",
        covers: [
            "Generating, previewing and releasing reports",
            "Amending a released report",
            "Sending reports by email or WhatsApp",
            "Patient report links",
            "Branch letterheads and signature images",
        ],
    },
};
export const FEATURE_NAMES = Object.keys(FEATURES);
//# sourceMappingURL=feature.js.map