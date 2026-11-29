import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { CatalogueService } from "./catalogue.service.js";
import { PackageTest } from "./entities/package-test.entity.js";
import { Package } from "./entities/package.entity.js";
import { Test } from "./entities/test.entity.js";
import type { CreatePackageDto } from "./dto/package.dto.js";

@Injectable()
export class PackagesService {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly repositories: TenantRepositoryFactory,
    private readonly dataSource: DataSource,
  ) {}

  async create(context: TenantContext, dto: CreatePackageDto): Promise<Package> {
    const { testIds, ...fields } = dto;
    const created = await this.catalogue.create(Package, context, { ...fields });

    if (testIds && testIds.length > 0) {
      await this.setTests(context, created.id, testIds);
    }

    return created;
  }

  /** A package with the tests it contains. */
  async detail(context: TenantContext, packageId: string) {
    const pkg = await this.repositories.for(Package, context).findByIdOrFail(packageId);

    const tests = await this.repositories
      .for(Test, context)
      .createQueryBuilder("test")
      .innerJoin(PackageTest, "link", "link.test_id = test.id AND link.tenant_id = test.tenant_id")
      .andWhere("link.package_id = :packageId", { packageId })
      .orderBy("test.name", "ASC")
      .getMany();

    return { ...pkg, tests };
  }

  /**
   * Replace a package's contents wholesale.
   *
   * A full replacement rather than add/remove deltas, for the same reason as
   * role permissions: two administrators editing concurrently end with one of
   * their intended sets rather than a merge of both.
   *
   * Every test is checked for ownership first. The composite foreign key
   * would refuse a cross-tenant link anyway, but a 404 reads better than a
   * constraint violation (docs/MULTI_TENANCY.md §22).
   */
  async setTests(
    context: TenantContext,
    packageId: string,
    testIds: readonly string[],
  ): Promise<{ packageId: string; testIds: readonly string[] }> {
    await this.repositories.for(Package, context).assertOwns(packageId);

    const tests = this.repositories.for(Test, context);
    for (const testId of testIds) {
      await tests.assertOwns(testId);
    }

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PackageTest);
      await repository.delete({ packageId, tenantId: context.tenantId });

      if (testIds.length > 0) {
        await repository.save(
          testIds.map((testId) =>
            repository.create({ tenantId: context.tenantId, packageId, testId }),
          ),
        );
      }
    });

    return { packageId, testIds };
  }
}
