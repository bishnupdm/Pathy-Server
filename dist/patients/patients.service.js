var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { Patient } from "./entities/patient.entity.js";
import { MAX_AGE } from "./dto/patient.dto.js";
const DUPLICATE_SAMPLE = 5;
const PHONE_TAIL = 10;
let PatientsService = class PatientsService {
    repositories;
    numbering;
    dataSource;
    constructor(repositories, numbering, dataSource) {
        this.repositories = repositories;
        this.numbering = numbering;
        this.dataSource = dataSource;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        const builder = this.repositories
            .for(Patient, context)
            .createQueryBuilder("patient")
            .orderBy("patient.createdAt", "DESC")
            .skip(skip)
            .take(take);
        if (query.search)
            this.applySearch(builder, query.search);
        if (query.dateOfBirth) {
            builder.andWhere("patient.dateOfBirth = :dateOfBirth", { dateOfBirth: query.dateOfBirth });
        }
        const [rows, total] = await builder.getManyAndCount();
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(context, id) {
        return this.repositories.for(Patient, context).findByIdOrFail(id);
    }
    async create(context, dto) {
        const { id, allowDuplicate, age, ...fields } = dto;
        if (id) {
            const existing = await this.repositories.for(Patient, context).findOne({ where: { id } });
            if (existing)
                return existing;
        }
        const birth = this.resolveBirthDate(dto.dateOfBirth, age);
        if (allowDuplicate !== true) {
            await this.refuseObviousDuplicates(context, dto, birth.dateOfBirth ?? null);
        }
        try {
            return await this.dataSource.transaction(async (manager) => {
                const repository = this.repositories.inTransaction(Patient, context, manager);
                const patientCode = await this.numbering.next(manager, NumberScope.PATIENT, context.tenantId);
                const row = await repository.insert({
                    ...(id ? { id } : {}),
                    ...fields,
                    ...birth,
                    patientCode,
                    version: 1,
                });
                return repository.findByIdOrFail(row.id);
            });
        }
        catch (error) {
            throw this.describeInsertFailure(error);
        }
    }
    describeInsertFailure(error) {
        if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION)
            return error;
        return new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "That patient identifier is already in use. Generate a new one and retry.",
        });
    }
    async update(context, id, dto) {
        const { expectedVersion, age, ...changes } = dto;
        const repository = this.repositories.for(Patient, context);
        const existing = await repository.findByIdOrFail(id);
        const birth = this.resolveBirthDate(dto.dateOfBirth, age);
        const defined = Object.fromEntries(Object.entries({ ...changes, ...birth }).filter(([, value]) => value !== undefined));
        const result = await repository.update({ id, version: expectedVersion ?? existing.version }, {
            ...defined,
            version: existing.version + 1,
        });
        if (result.affected === 0) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "This patient has been changed by someone else since you loaded it. " +
                    "Reload the record and reapply your changes.",
            });
        }
        return repository.findByIdOrFail(id);
    }
    resolveBirthDate(dateOfBirth, age) {
        if (age === undefined) {
            return dateOfBirth === undefined ? {} : { dateOfBirth, dobIsEstimated: false };
        }
        if (dateOfBirth !== undefined && dateOfBirth !== null) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: "Give either a date of birth or an age, not both.",
            });
        }
        if (age.value > MAX_AGE[age.unit]) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `An age of ${String(age.value)} ${age.unit.toLowerCase()}s is not a lifespan.`,
            });
        }
        return { dateOfBirth: birthDateFrom(age), dobIsEstimated: true };
    }
    async refuseObviousDuplicates(context, dto, dateOfBirth) {
        const phoneTail = tailOf(dto.phone);
        const hasNameMatch = dateOfBirth !== null;
        if (!phoneTail && !hasNameMatch)
            return;
        const builder = this.repositories.for(Patient, context).createQueryBuilder("patient");
        const clauses = [];
        const parameters = {};
        if (phoneTail) {
            clauses.push(`right(regexp_replace(patient.phone, '\\D', '', 'g'), ${String(PHONE_TAIL)}) = :phoneTail`);
            parameters.phoneTail = phoneTail;
        }
        if (hasNameMatch) {
            clauses.push("(lower(patient.firstName) = :firstName" +
                " AND lower(coalesce(patient.lastName, '')) = :lastName" +
                " AND patient.dateOfBirth = :dateOfBirth)");
            parameters.firstName = dto.firstName.toLowerCase();
            parameters.lastName = (dto.lastName ?? "").toLowerCase();
            parameters.dateOfBirth = dateOfBirth;
        }
        const matches = await builder
            .andWhere(`(${clauses.join(" OR ")})`, parameters)
            .orderBy("patient.createdAt", "DESC")
            .take(DUPLICATE_SAMPLE)
            .getMany();
        if (matches.length === 0)
            return;
        const named = matches
            .map((patient) => `${fullName(patient)} (${patient.patientCode})`)
            .join(", ");
        throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: `This looks like someone already registered here: ${named}. ` +
                "Open that record to add a visit, or confirm this is a different person to register anyway.",
        });
    }
    applySearch(builder, search) {
        const digits = digitsOf(search);
        const clauses = [
            "patient.patientCode ILIKE :search",
            "patient.firstName ILIKE :search",
            "patient.lastName ILIKE :search",
            "patient.email ILIKE :search",
            "(patient.firstName || ' ' || coalesce(patient.lastName, '')) ILIKE :search",
            ...(digits ? ["regexp_replace(patient.phone, '\\D', '', 'g') LIKE :digits"] : []),
        ];
        builder.andWhere(`(${clauses.join(" OR ")})`, {
            search: `%${search}%`,
            ...(digits ? { digits: `%${digits}%` } : {}),
        });
    }
};
PatientsService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        NumberingService,
        DataSource])
], PatientsService);
export { PatientsService };
function birthDateFrom(age, now = new Date()) {
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const day = now.getUTCDate();
    const born = age.unit === "YEAR"
        ? Date.UTC(year - age.value, month, day)
        : age.unit === "MONTH"
            ? Date.UTC(year, month - age.value, day)
            : Date.UTC(year, month, day - age.value);
    return new Date(born).toISOString().slice(0, 10);
}
function digitsOf(value) {
    return (value ?? "").replace(/\D/g, "");
}
function tailOf(value) {
    const digits = digitsOf(value);
    return digits.length >= PHONE_TAIL ? digits.slice(-PHONE_TAIL) : "";
}
function fullName(patient) {
    return patient.lastName ? `${patient.firstName} ${patient.lastName}` : patient.firstName;
}
//# sourceMappingURL=patients.service.js.map