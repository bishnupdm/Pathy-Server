var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource, In, IsNull } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { ReferenceRange } from "./entities/reference-range.entity.js";
const AGE_IN_RANGE_UNIT = `
  CASE rr."age_unit"
    WHEN 'DAY' THEN (CAST(CAST($3 AS timestamptz) AS date) - CAST($5 AS date))
    WHEN 'MONTH' THEN (
      EXTRACT(YEAR FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date))) * 12
      + EXTRACT(MONTH FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date)))
    )
    ELSE EXTRACT(YEAR FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date)))
  END
`;
let ReferenceRangesService = class ReferenceRangesService {
    repositories;
    dataSource;
    constructor(repositories, dataSource) {
        this.repositories = repositories;
        this.dataSource = dataSource;
    }
    async list(context, parameterId, includeHistory) {
        const builder = this.repositories
            .for(ReferenceRange, context)
            .createQueryBuilder("range")
            .andWhere("range.testParameterId = :parameterId", { parameterId })
            .orderBy("range.effectiveFrom", "DESC");
        if (!includeHistory)
            builder.andWhere("range.effectiveTo IS NULL");
        return builder.getMany();
    }
    async supersede(context, parameterId, dto, manager) {
        const gender = dto.gender ?? "ANY";
        const ageUnit = dto.ageUnit ?? "YEAR";
        const ageMin = dto.ageMin ?? null;
        const ageMax = dto.ageMax ?? null;
        if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
            throw refused("The first age is more than the last.");
        }
        if (dto.lowValue && dto.highValue && Number(dto.lowValue) > Number(dto.highValue)) {
            throw refused("The lowest normal value is more than the highest.");
        }
        const publish = async (manager) => {
            const repository = manager.getRepository(ReferenceRange);
            const now = new Date();
            const current = await repository.findOne({
                where: {
                    tenantId: context.tenantId,
                    testParameterId: parameterId,
                    gender,
                    ageMin: ageMin === null ? IsNull() : ageMin,
                    ageMax: ageMax === null ? IsNull() : ageMax,
                    ageUnit,
                    effectiveTo: IsNull(),
                },
            });
            if (current) {
                current.effectiveTo = now;
                await repository.save(current);
            }
            return repository.save(repository.create({
                tenantId: context.tenantId,
                testParameterId: parameterId,
                gender,
                ageMin,
                ageMax,
                ageUnit,
                lowValue: dto.lowValue ?? null,
                highValue: dto.highValue ?? null,
                criticalLow: dto.criticalLow ?? null,
                criticalHigh: dto.criticalHigh ?? null,
                effectiveFrom: now,
                effectiveTo: null,
                version: (current?.version ?? 0) + 1,
            }));
        };
        return manager ? publish(manager) : this.dataSource.transaction(publish);
    }
    async resolveForParameters(context, parameterIds, subject, at, manager) {
        if (parameterIds.length === 0)
            return new Map();
        const runner = manager ?? this.dataSource.manager;
        const rows = await runner.query(`
        SELECT DISTINCT ON (rr."test_parameter_id")
               rr."test_parameter_id" AS parameter_id,
               rr."id"                AS range_id
        FROM "reference_ranges" rr
        WHERE rr."tenant_id" = $1
          AND rr."test_parameter_id" = ANY(CAST($2 AS uuid[]))
          AND rr."effective_from" <= CAST($3 AS timestamptz)
          AND (rr."effective_to" IS NULL OR rr."effective_to" > CAST($3 AS timestamptz))
          AND (rr."gender" = 'ANY' OR rr."gender" = $4)
          AND (rr."age_min" IS NULL OR (${AGE_IN_RANGE_UNIT}) >= rr."age_min")
          AND (rr."age_max" IS NULL OR (${AGE_IN_RANGE_UNIT}) <= rr."age_max")
        ORDER BY rr."test_parameter_id",
                 CASE WHEN rr."gender" = 'ANY' THEN 1 ELSE 0 END,
                 CASE WHEN rr."age_min" IS NULL AND rr."age_max" IS NULL THEN 1 ELSE 0 END,
                 rr."effective_from" DESC
      `, [context.tenantId, [...parameterIds], at, subject.gender, subject.dateOfBirth]);
        if (rows.length === 0)
            return new Map();
        const ranges = await this.repositories
            .for(ReferenceRange, context)
            .find({ where: { id: In(rows.map((row) => row.range_id)) } });
        const byId = new Map(ranges.map((range) => [range.id, range]));
        const resolved = new Map();
        for (const row of rows) {
            const range = byId.get(row.range_id);
            if (range)
                resolved.set(row.parameter_id, range);
        }
        return resolved;
    }
    async retire(context, rangeId) {
        const repository = this.repositories.for(ReferenceRange, context);
        const range = await repository.findByIdOrFail(rangeId);
        if (range.effectiveTo === null) {
            range.effectiveTo = new Date();
            await repository.save(range);
        }
        return range;
    }
};
ReferenceRangesService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        DataSource])
], ReferenceRangesService);
export { ReferenceRangesService };
const refused = (message) => new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
//# sourceMappingURL=reference-ranges.service.js.map