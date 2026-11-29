export function resultView(result) {
    return {
        id: result.id,
        orderItemId: result.orderItemId,
        testParameterId: result.testParameterId,
        sampleId: result.sampleId,
        branchId: result.branchId,
        value: result.valueNumeric ?? result.valueText,
        unit: result.unit,
        flag: result.flag,
        status: result.status,
        referenceRangeId: result.referenceRangeId,
        previousResultId: result.previousResultId,
        deltaPercent: result.deltaPercent,
        enteredBy: result.enteredBy,
        verifiedBy: result.verifiedBy,
        version: result.version,
        createdAt: result.createdAt,
        updatedAt: result.updatedAt,
        ...(result.referenceRange !== undefined ? { referenceRange: result.referenceRange } : {}),
        ...(result.testParameter !== undefined ? { testParameter: result.testParameter } : {}),
        ...(result.previousResult !== undefined
            ? { previousResult: result.previousResult ? resultView(result.previousResult) : null }
            : {}),
    };
}
export function resultVersionView(version) {
    return {
        id: version.id,
        resultId: version.resultId,
        versionNumber: version.versionNumber,
        value: version.valueNumeric ?? version.valueText,
        unit: version.unit,
        flag: version.flag,
        status: version.status,
        reason: version.reason,
        createdBy: version.createdBy,
        createdAt: version.createdAt,
    };
}
//# sourceMappingURL=result.view.js.map