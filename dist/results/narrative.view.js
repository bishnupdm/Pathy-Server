import { narrativeRevision } from "./stale-sheet.js";
export function narrativeSheetView(input) {
    return {
        orderItem: input.entry.orderItem,
        sample: input.entry.sample,
        drawnAt: input.entry.drawnAt,
        enterable: input.enterable,
        blockedReason: input.blockedReason,
        requiresVerification: input.requiresVerification,
        result: input.result === null ? null : narrativeResultView(input.result),
        revision: narrativeRevision(input.result),
        templates: input.templates,
        versions: input.versions.map(narrativeVersionView),
    };
}
export function narrativeResultView(result) {
    return {
        id: result.id,
        orderItemId: result.orderItemId,
        sampleId: result.sampleId,
        branchId: result.branchId,
        grossDescription: result.grossDescription,
        microscopy: result.microscopy,
        impression: result.impression,
        note: result.note,
        status: result.status,
        enteredBy: result.enteredBy,
        verifiedBy: result.verifiedBy,
        verifiedAt: result.verifiedAt,
        version: result.version,
        createdAt: result.createdAt,
        updatedAt: result.updatedAt,
    };
}
export function narrativeVersionView(version) {
    return {
        id: version.id,
        versionNumber: version.versionNumber,
        grossDescription: version.grossDescription,
        microscopy: version.microscopy,
        impression: version.impression,
        note: version.note,
        status: version.status,
        reason: version.reason,
        createdBy: version.createdBy,
        createdAt: version.createdAt,
    };
}
//# sourceMappingURL=narrative.view.js.map