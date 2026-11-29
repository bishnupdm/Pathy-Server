const PERMISSIONS = [
    ["tenant:read", "View laboratory settings"],
    ["tenant:manage", "Change laboratory settings"],
    ["branch:read", "View branches"],
    ["branch:manage", "Create and change branches"],
    ["user:read", "View users and their access"],
    ["user:manage", "Invite users and change their access"],
    ["role:read", "View roles and their permissions"],
    ["role:manage", "Create roles and assign permissions"],
    ["masterdata:read", "View tests, packages and laboratory configuration"],
    ["masterdata:manage", "Change tests, packages and laboratory configuration"],
    ["doctor:read", "View referring doctors"],
    ["doctor:manage", "Create and change referring doctors"],
    ["patient:create", "Register patients"],
    ["patient:read", "View patient records"],
    ["patient:update", "Change patient records"],
    ["visit:create", "Create visits"],
    ["visit:read", "View visits"],
    ["visit:update", "Change visits"],
    ["order:create", "Create test orders"],
    ["order:read", "View test orders"],
    ["order:update", "Change test orders"],
    ["order:cancel", "Cancel test orders"],
    ["sample:read", "View samples"],
    ["sample:collect", "Record sample collection"],
    ["sample:receive", "Receive samples into the laboratory"],
    ["sample:reject", "Reject samples"],
    ["result:read", "View results"],
    ["result:enter", "Enter and save draft results"],
    ["result:submit", "Submit results for verification"],
    ["result:verify", "Verify results"],
    ["report:read", "View reports"],
    ["report:generate", "Generate reports"],
    ["report:release", "Release reports to patients"],
    ["billing:read", "View invoices and balances"],
    ["billing:create", "Create invoices"],
    ["payment:read", "View payments"],
    ["payment:create", "Record payments"],
    ["payment:refund", "Issue refunds"],
    ["dashboard:read", "View operational dashboards"],
    ["audit:read", "View the audit trail"],
];
export class SeedPermissions1758556800000 {
    name = "SeedPermissions1758556800000";
    async up(queryRunner) {
        for (const [code, description] of PERMISSIONS) {
            await queryRunner.query(`INSERT INTO "permissions" ("code", "description")
         VALUES ($1, $2)
         ON CONFLICT ("code") DO UPDATE SET "description" = EXCLUDED."description",
                                            "updated_at" = now()`, [code, description]);
        }
    }
    async down(queryRunner) {
        await queryRunner.query(`DELETE FROM "permissions" WHERE "code" = ANY($1)`, [
            PERMISSIONS.map(([code]) => code),
        ]);
    }
}
//# sourceMappingURL=1758556800000-SeedPermissions.js.map