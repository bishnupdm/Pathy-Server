import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * Which tests a package contains (docs/DATABASE.md §16).
 *
 * `docs/DATABASE.md` §16 lists only `id`, `package_id` and `test_id`.
 * `tenant_id` is added here because both sides are tenant-owned: without it
 * nothing in the database stops one tenant's package from being linked to
 * another tenant's test. §7 permits omitting `tenant_id` only where scope is
 * "inherited safely through another parent", and a pair of independent
 * single-column foreign keys is not safe inheritance. Carrying `tenant_id`
 * lets the migration declare composite foreign keys to both parents, which is
 * what §40 requires of the database itself.
 */
@Entity("package_tests")
@Index("uq_package_tests_package_test", ["packageId", "testId"], { unique: true })
@Index("ix_package_tests_test", ["testId"])
@Index("ix_package_tests_tenant", ["tenantId"])
export class PackageTest extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "package_id", type: "uuid" })
  packageId!: string;

  @Column({ name: "test_id", type: "uuid" })
  testId!: string;
}
