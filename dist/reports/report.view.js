export function reportView(report) {
    return {
        id: report.id,
        reportNumber: report.reportNumber,
        branchId: report.branchId,
        patientId: report.patientId,
        orderId: report.orderId,
        status: report.status,
        currentVersionId: report.currentVersionId,
        currentVersionNumber: report.currentVersion?.versionNumber ?? null,
        releasedAt: report.releasedAt,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
        ...(report.patient !== undefined
            ? {
                patient: report.patient
                    ? {
                        id: report.patient.id,
                        patientCode: report.patient.patientCode,
                        firstName: report.patient.firstName,
                        lastName: report.patient.lastName,
                    }
                    : null,
            }
            : {}),
        ...(report.order !== undefined
            ? {
                order: report.order
                    ? { id: report.order.id, orderNumber: report.order.orderNumber }
                    : null,
            }
            : {}),
    };
}
//# sourceMappingURL=report.view.js.map