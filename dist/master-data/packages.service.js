var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { CatalogueService } from "./catalogue.service.js";
import { PackageTest } from "./entities/package-test.entity.js";
import { Package } from "./entities/package.entity.js";
import { Test } from "./entities/test.entity.js";
let PackagesService = class PackagesService {
    catalogue;
    repositories;
    dataSource;
    constructor(catalogue, repositories, dataSource) {
        this.catalogue = catalogue;
        this.repositories = repositories;
        this.dataSource = dataSource;
    }
    async create(context, dto) {
        const { testIds, ...fields } = dto;
        const created = await this.catalogue.create(Package, context, { ...fields });
        if (testIds && testIds.length > 0) {
            await this.setTests(context, created.id, testIds);
        }
        return created;
    }
    async detail(context, packageId) {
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
    async setTests(context, packageId, testIds) {
        await this.repositories.for(Package, context).assertOwns(packageId);
        const tests = this.repositories.for(Test, context);
        for (const testId of testIds) {
            await tests.assertOwns(testId);
        }
        await this.dataSource.transaction(async (manager) => {
            const repository = manager.getRepository(PackageTest);
            await repository.delete({ packageId, tenantId: context.tenantId });
            if (testIds.length > 0) {
                await repository.save(testIds.map((testId) => repository.create({ tenantId: context.tenantId, packageId, testId })));
            }
        });
        return { packageId, testIds };
    }
};
PackagesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [CatalogueService,
        TenantRepositoryFactory,
        DataSource])
], PackagesService);
export { PackagesService };
//# sourceMappingURL=packages.service.js.map