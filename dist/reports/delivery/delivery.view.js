export function deliveryView(delivery) {
    return {
        id: delivery.id,
        reportId: delivery.reportId,
        reportVersionId: delivery.reportVersionId,
        branchId: delivery.branchId,
        channel: delivery.channel,
        destination: delivery.destination,
        status: delivery.status,
        attempts: delivery.attempts,
        nextAttemptAt: delivery.nextAttemptAt,
        sentAt: delivery.sentAt,
        failureReason: delivery.failureReason,
        hasLink: delivery.tokenHash !== null,
        linkExpiresAt: delivery.tokenExpiresAt,
        requestedBy: delivery.requestedBy,
        createdAt: delivery.createdAt,
        updatedAt: delivery.updatedAt,
        ...(delivery.report !== undefined
            ? {
                report: delivery.report
                    ? { id: delivery.report.id, reportNumber: delivery.report.reportNumber }
                    : null,
            }
            : {}),
    };
}
//# sourceMappingURL=delivery.view.js.map