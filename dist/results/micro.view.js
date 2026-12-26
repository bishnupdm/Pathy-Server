import { cultureRevision } from "./stale-sheet.js";
export function microSheetView(input) {
    return {
        orderItem: input.entry.orderItem,
        sample: input.entry.sample,
        drawnAt: input.entry.drawnAt,
        enterable: input.enterable,
        blockedReason: input.blockedReason,
        requiresVerification: input.requiresVerification,
        result: input.result === null ? null : microResultView(input.result),
        revision: cultureRevision(input.result),
        organisms: input.organisms,
        antibiotics: input.antibiotics,
        versions: input.versions.map(microVersionView),
    };
}
export function microResultView(result) {
    return {
        id: result.id,
        orderItemId: result.orderItemId,
        sampleId: result.sampleId,
        branchId: result.branchId,
        cultureResult: result.cultureResult,
        colonyCount: result.colonyCount,
        note: result.note,
        status: result.status,
        isolates: [...(result.isolates ?? [])]
            .sort((left, right) => left.displayOrder - right.displayOrder ||
            (left.organism?.name ?? "").localeCompare(right.organism?.name ?? ""))
            .map((isolate) => ({
            id: isolate.id,
            organismId: isolate.organismId,
            organismName: isolate.organism?.name ?? "",
            organismCode: isolate.organism?.code ?? "",
            gramStain: isolate.organism?.gramStain ?? null,
            colonyCount: isolate.colonyCount,
            note: isolate.note,
            displayOrder: isolate.displayOrder,
            susceptibilities: [...(isolate.susceptibilities ?? [])]
                .sort((left, right) => (left.antibiotic?.displayOrder ?? 0) - (right.antibiotic?.displayOrder ?? 0) ||
                (left.antibiotic?.name ?? "").localeCompare(right.antibiotic?.name ?? ""))
                .map((cell) => ({
                id: cell.id,
                antibioticId: cell.antibioticId,
                antibioticName: cell.antibiotic?.name ?? "",
                antibioticCode: cell.antibiotic?.code ?? "",
                interpretation: cell.interpretation,
                mic: cell.mic,
            })),
        })),
        enteredBy: result.enteredBy,
        verifiedBy: result.verifiedBy,
        verifiedAt: result.verifiedAt,
        version: result.version,
        createdAt: result.createdAt,
        updatedAt: result.updatedAt,
    };
}
export function microVersionView(version) {
    return {
        id: version.id,
        versionNumber: version.versionNumber,
        cultureResult: version.cultureResult,
        colonyCount: version.colonyCount,
        note: version.note,
        isolates: version.isolates,
        status: version.status,
        reason: version.reason,
        createdBy: version.createdBy,
        createdAt: version.createdAt,
    };
}
//# sourceMappingURL=micro.view.js.map