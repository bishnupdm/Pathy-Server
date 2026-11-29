export function systemContext(tenantId, authorizedBranchIds = []) {
    return {
        tenantId,
        tenantCode: "",
        userId: null,
        membershipId: null,
        authorizedBranchIds,
        permissions: new Set(),
    };
}
//# sourceMappingURL=tenant-context.js.map