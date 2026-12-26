export function systemContext(tenantId, authorizedBranchIds = []) {
    return {
        tenantId,
        tenantCode: "",
        userId: null,
        membershipId: null,
        authorizedBranchIds,
        permissions: new Set(),
        reportsIncluded: true,
    };
}
//# sourceMappingURL=tenant-context.js.map