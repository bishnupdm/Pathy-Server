import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Relation } from "typeorm";

import { Branch } from "../../branch/entities/branch.entity.js";
import { ExternalLaboratory } from "./external-laboratory.entity.js";

/**
 * Which branches may refer to one external laboratory
 * (docs/PHASES.md Phase 19).
 *
 * Only consulted when the laboratory says `all_branches = false`. A
 * laboratory with the flag set true has no rows here and is available
 * everywhere; one with it false and no rows is available nowhere, which is a
 * state the service refuses to store rather than one anybody has to reason
 * about.
 *
 * Modelled on `branch_memberships`: a grant table with no `updated_at` and
 * no `version`, replaced wholesale rather than patched, because "which
 * branches" is one answer and a partial update of it is how a branch is
 * silently left in.
 *
 * A grant cannot outlive its branch, for the reason Phase 5.1 recorded about
 * `branches.status`: the availability read intersects with the branches a
 * membership is authorised for, which `TenantContextService` already
 * resolves through branch status. So retiring a branch withdraws it from
 * every referral path without this table being touched.
 */
@Entity("external_laboratory_branches")
@Index("uq_external_laboratory_branches_pair", ["externalLaboratoryId", "branchId"], {
  unique: true,
})
@Index("ix_external_laboratory_branches_tenant", ["tenantId"])
@Index("ix_external_laboratory_branches_branch", ["tenantId", "branchId"])
export class ExternalLaboratoryBranch {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "external_laboratory_id", type: "uuid" })
  externalLaboratoryId!: string;

  /** `Relation<T>` for the reason given on `OrderItem.order`. */
  @ManyToOne(() => ExternalLaboratory, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "external_laboratory_id" })
  externalLaboratory!: Relation<ExternalLaboratory>;

  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
