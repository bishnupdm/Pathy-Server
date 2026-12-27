export function systemContext(tenantId, authorizedBranchIds = []) {
    return {
        tenantId,
        tenantCode: "",
        userId: null,
        membershipId: null,
        authorizedBranchIds,
        permissions: new Set(),
        isOwner: false,
        reportsIncluded: true,
    };
}
//# sourceMappingURL=tenant-context.js.map