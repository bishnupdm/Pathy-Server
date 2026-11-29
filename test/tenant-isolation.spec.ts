import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DataSource } from "typeorm";
import type { TestingModule } from "@nestjs/testing";

import { PasswordService } from "../src/auth/password.service.js";
import { Invoice } from "../src/billing/entities/invoice.entity.js";
import { Payment } from "../src/billing/entities/payment.entity.js";
import { Department } from "../src/master-data/entities/department.entity.js";
import { Doctor } from "../src/doctors/entities/doctor.entity.js";
import { Test as LabTest } from "../src/master-data/entities/test.entity.js";
import { Order } from "../src/orders/entities/order.entity.js";
import { OrderItem } from "../src/orders/entities/order-item.entity.js";
import { Patient } from "../src/patients/entities/patient.entity.js";
import { SampleItem } from "../src/samples/entities/sample-item.entity.js";
import { Sample } from "../src/samples/entities/sample.entity.js";
import { SampleType } from "../src/master-data/entities/sample-type.entity.js";
import { Visit } from "../src/visits/entities/visit.entity.js";
import { TenantRepositoryFactory } from "../src/tenant/tenant-scoped.repository.js";
import { createTestingApp, seedTenant, truncateAll } from "./fixtures.js";
import type { TenantFixture } from "./fixtures.js";

/**
 * The Phase 4 hard gate (docs/PHASES.md §10, §33).
 *
 * Every case is the same shape: two laboratories exist, and one attempts to
 * reach the other's data. Nothing here is mocked — these run against real
 * PostgreSQL, because half the isolation is enforced by composite foreign
 * keys and a mocked database would report success while enforcing nothing.
 *
 * `docs/PHASES.md` §10 names patients, orders and reports. Patients and
 * visits arrived in Phase 7, orders in Phase 8 and invoices and payments in
 * Phase 9; each has its own block below, stated in the document's own words.
 * Billing is the one where a leak would be worst — money attributed to the
 * wrong laboratory is not a privacy failure but an accounting one — so its
 * block below checks the financial columns specifically, not just the row.
 * Reports arrive in Phase 12;
 * until then the same assertions run against the tenant-owned entities that
 * exist today. The mechanism under test — `TenantScopedRepository` — is the
 * one that phase will use too, so extending this suite is a matter of adding
 * entities to the blocks below.
 */
describe("tenant isolation", () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let factory: TenantRepositoryFactory;
  let passwords: PasswordService;
  let alpha: TenantFixture;
  let beta: TenantFixture;

  beforeAll(async () => {
    moduleRef = await createTestingApp();
    await moduleRef.init();
    dataSource = moduleRef.get(DataSource);
    factory = moduleRef.get(TenantRepositoryFactory);
    passwords = moduleRef.get(PasswordService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    alpha = await seedTenant(dataSource, passwords, "ALPHA");
    beta = await seedTenant(dataSource, passwords, "BETA");
  });

  describe("read", () => {
    it("Tenant A cannot read Tenant B's record by id", async () => {
      const repo = factory.for(Department, alpha.context);

      expect(await repo.findOne({ where: { id: beta.department.id } })).toBeNull();
    });

    it("Tenant A cannot read Tenant B's record by id even via findByIdOrFail", async () => {
      const repo = factory.for(Department, alpha.context);

      // 404, never 403: confirming the row exists would let one laboratory
      // probe another's data for valid identifiers.
      await expect(repo.findByIdOrFail(beta.department.id)).rejects.toMatchObject({
        status: 404,
      });
    });

    it("listing returns only the caller's own records", async () => {
      const found = await factory.for(Department, alpha.context).find();

      expect(found).toHaveLength(1);
      expect(found[0]?.id).toBe(alpha.department.id);
    });

    it("counts exclude the other tenant", async () => {
      expect(await factory.for(Department, alpha.context).count()).toBe(1);
    });

    it("an explicit tenantId in the caller's filter cannot widen the scope", async () => {
      // The tenant predicate is applied last, so a caller asking for another
      // tenant's rows has the request overwritten rather than honoured.
      const found = await factory
        .for(Department, alpha.context)
        .find({ where: { tenantId: beta.context.tenantId } });

      expect(found).toHaveLength(1);
      expect(found[0]?.tenantId).toBe(alpha.context.tenantId);
    });

    it("an OR filter cannot smuggle in an unscoped branch", async () => {
      const found = await factory
        .for(Department, alpha.context)
        .find({ where: [{ code: "BIO" }, { tenantId: beta.context.tenantId }] });

      expect(found.every((row) => row.tenantId === alpha.context.tenantId)).toBe(true);
    });

    it("the query builder carries the tenant predicate", async () => {
      const rows = await factory
        .for(Department, alpha.context)
        .createQueryBuilder("department")
        .andWhere("department.code = :code", { code: "BIO" })
        .getMany();

      expect(rows).toHaveLength(1);
      expect(rows[0]?.tenantId).toBe(alpha.context.tenantId);
    });
  });

  describe("update", () => {
    it("Tenant A cannot update Tenant B's record", async () => {
      const result = await factory
        .for(Department, alpha.context)
        .update({ id: beta.department.id }, { name: "Hijacked" });

      expect(result.affected).toBe(0);

      const untouched = await dataSource
        .getRepository(Department)
        .findOneByOrFail({ id: beta.department.id });
      expect(untouched.name).toBe("Biochemistry");
    });

    it("an update cannot move a record into another tenant", async () => {
      await factory
        .for(Department, alpha.context)
        .update({ id: alpha.department.id }, { name: "Renamed" });

      const row = await dataSource
        .getRepository(Department)
        .findOneByOrFail({ id: alpha.department.id });
      expect(row.tenantId).toBe(alpha.context.tenantId);
    });
  });

  describe("delete", () => {
    it("Tenant A cannot delete Tenant B's record", async () => {
      const result = await factory
        .for(Department, alpha.context)
        .delete({ id: beta.department.id });

      expect(result.affected).toBe(0);
      expect(await dataSource.getRepository(Department).existsBy({ id: beta.department.id })).toBe(
        true,
      );
    });
  });

  describe("create", () => {
    it("a created record is stamped with the caller's tenant", async () => {
      const saved = await factory
        .for(Doctor, alpha.context)
        .save({ name: "Dr Who", status: "ACTIVE" });

      expect(saved.tenantId).toBe(alpha.context.tenantId);
    });

    it("a caller cannot write a record into another tenant", async () => {
      const saved = await factory
        .for(Doctor, alpha.context)
        .save({ name: "Impostor", status: "ACTIVE", tenantId: beta.context.tenantId } as never);

      expect(saved.tenantId).toBe(alpha.context.tenantId);
      expect(await factory.for(Doctor, beta.context).count()).toBe(0);
    });
  });

  describe("relationships", () => {
    it("Tenant A cannot create a record referencing Tenant B's record", async () => {
      // docs/MULTI_TENANCY.md §22 — the database itself refuses this through
      // the composite foreign key, independently of application checks.
      await expect(
        factory.for(LabTest, alpha.context).save({
          name: "Glucose",
          code: "GLU",
          departmentId: beta.department.id,
          price: "10.00",
          status: "ACTIVE",
        } as never),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("the same record referencing its own tenant is accepted", async () => {
      const saved = await factory.for(LabTest, alpha.context).save({
        name: "Glucose",
        code: "GLU",
        departmentId: alpha.department.id,
        price: "10.00",
        status: "ACTIVE",
      } as never);

      expect(saved.tenantId).toBe(alpha.context.tenantId);
    });

    it("assertOwns rejects another tenant's record before a relationship is made", async () => {
      await expect(
        factory.for(Department, alpha.context).assertOwns(beta.department.id),
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        factory.for(Department, alpha.context).assertOwns(alpha.department.id),
      ).resolves.toBeUndefined();
    });
  });

  describe("branch authorisation", () => {
    it("rejects a branch the membership does not cover", () => {
      // docs/MULTI_TENANCY.md §11 — belonging to a laboratory is not
      // permission to work at every one of its locations.
      expect(() => factory.assertBranchAuthorized(alpha.context, beta.branch.id)).toThrow(
        /not authorised to act in that branch/i,
      );
    });

    it("accepts an authorised branch", () => {
      expect(() => factory.assertBranchAuthorized(alpha.context, alpha.branch.id)).not.toThrow();
    });

    it("an empty branch list authorises nothing", () => {
      const noBranches = { ...alpha.context, authorizedBranchIds: [] };

      expect(() => factory.assertBranchAuthorized(noBranches, alpha.branch.id)).toThrow();
    });
  });

  /**
   * The cases docs/PHASES.md §10 names for patients, in its own words.
   *
   * They run at the repository layer rather than over HTTP — the HTTP
   * behaviour is covered in `patients-visits.spec.ts`. The point of
   * duplicating them here is that this file is the Phase 4 gate: the
   * mechanism must hold whether or not a controller remembers to ask it to.
   */
  describe("patients and visits", () => {
    const patientOf = async (fixture: TenantFixture, code: string) =>
      dataSource.getRepository(Patient).save({
        tenantId: fixture.tenant.id,
        patientCode: code,
        firstName: "Ramesh",
        lastName: "Kumar",
        gender: "MALE" as const,
        version: 1,
      });

    it("Tenant A cannot read Tenant B's patient", async () => {
      const theirs = await patientOf(beta, "P-2026-000001");

      expect(await factory.for(Patient, alpha.context).findOne({ where: { id: theirs.id } })).toBe(
        null,
      );
      await expect(
        factory.for(Patient, alpha.context).findByIdOrFail(theirs.id),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("Tenant A cannot update Tenant B's patient", async () => {
      const theirs = await patientOf(beta, "P-2026-000001");

      const result = await factory
        .for(Patient, alpha.context)
        .update({ id: theirs.id }, { firstName: "Hijacked" });

      expect(result.affected).toBe(0);
      const row = await dataSource.getRepository(Patient).findOneByOrFail({ id: theirs.id });
      expect(row.firstName).toBe("Ramesh");
      expect(row.tenantId).toBe(beta.tenant.id);
    });

    it("Tenant A cannot delete Tenant B's patient", async () => {
      const theirs = await patientOf(beta, "P-2026-000001");

      const result = await factory.for(Patient, alpha.context).delete({ id: theirs.id });

      expect(result.affected).toBe(0);
      expect(await dataSource.getRepository(Patient).existsBy({ id: theirs.id })).toBe(true);
    });

    it("an insert cannot overwrite Tenant B's patient through a colliding id", async () => {
      // `save()` would find the row by primary key — a lookup no tenant
      // predicate can scope — and update it. `insert()` refuses.
      const theirs = await patientOf(beta, "P-2026-000001");

      await expect(
        factory.for(Patient, alpha.context).insert({
          id: theirs.id,
          patientCode: "P-2026-000009",
          firstName: "Impostor",
          gender: "MALE" as const,
          version: 1,
        }),
      ).rejects.toThrow();

      const row = await dataSource.getRepository(Patient).findOneByOrFail({ id: theirs.id });
      expect(row.tenantId).toBe(beta.tenant.id);
      expect(row.firstName).toBe("Ramesh");
    });

    it("Tenant A cannot create a visit for Tenant B's patient", async () => {
      // The composite foreign key refuses it at the database, independently
      // of any application check (docs/DATABASE.md §40).
      const theirs = await patientOf(beta, "P-2026-000001");

      await expect(
        factory.for(Visit, alpha.context).save({
          branchId: alpha.branch.id,
          patientId: theirs.id,
          visitNumber: "V-2026-000001",
          visitDate: new Date(),
          status: "OPEN" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot create a visit in Tenant B's branch", async () => {
      const mine = await patientOf(alpha, "P-2026-000001");

      await expect(
        factory.for(Visit, alpha.context).save({
          branchId: beta.branch.id,
          patientId: mine.id,
          visitNumber: "V-2026-000001",
          visitDate: new Date(),
          status: "OPEN" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("both laboratories number their patients from one without collision", async () => {
      await patientOf(alpha, "P-2026-000001");
      await patientOf(beta, "P-2026-000001");

      const all = await dataSource
        .getRepository(Patient)
        .find({ where: { patientCode: "P-2026-000001" } });

      expect(all).toHaveLength(2);
      expect(new Set(all.map((row) => row.tenantId)).size).toBe(2);
    });
  });

  /**
   * "Tenant A cannot create an order for Tenant B patient" — docs/PHASES.md
   * §10, now literally, since orders exist.
   */
  describe("orders", () => {
    const patientFor = async (fixture: TenantFixture) =>
      dataSource.getRepository(Patient).save({
        tenantId: fixture.tenant.id,
        patientCode: "P-2026-000001",
        firstName: "Ramesh",
        gender: "MALE" as const,
        version: 1,
      });

    const visitFor = async (fixture: TenantFixture, patientId: string) =>
      dataSource.getRepository(Visit).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId,
        visitNumber: "V-2026-000001",
        visitDate: new Date(),
        status: "OPEN" as const,
        version: 1,
      });

    const orderFor = async (fixture: TenantFixture, patientId: string, visitId: string) =>
      dataSource.getRepository(Order).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId,
        visitId,
        orderNumber: "ORD-2026-000001",
        status: "CONFIRMED" as const,
        priority: "ROUTINE" as const,
        totalAmount: "300.00",
        discountAmount: "0.00",
        netAmount: "300.00",
        version: 1,
      });

    it("Tenant A cannot create an order for Tenant B's patient", async () => {
      const theirPatient = await patientFor(beta);
      const theirVisit = await visitFor(beta, theirPatient.id);
      const mine = await patientFor(alpha);
      const myVisit = await visitFor(alpha, mine.id);

      // Their patient on my visit: refused by the composite foreign key.
      await expect(
        factory.for(Order, alpha.context).save({
          branchId: alpha.branch.id,
          patientId: theirPatient.id,
          visitId: myVisit.id,
          orderNumber: "ORD-2026-000009",
          status: "CONFIRMED" as const,
          priority: "ROUTINE" as const,
          totalAmount: "0",
          discountAmount: "0",
          netAmount: "0",
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);

      // And their visit likewise.
      await expect(
        factory.for(Order, alpha.context).save({
          branchId: alpha.branch.id,
          patientId: mine.id,
          visitId: theirVisit.id,
          orderNumber: "ORD-2026-000010",
          status: "CONFIRMED" as const,
          priority: "ROUTINE" as const,
          totalAmount: "0",
          discountAmount: "0",
          netAmount: "0",
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot read, update or delete Tenant B's order", async () => {
      const theirPatient = await patientFor(beta);
      const theirVisit = await visitFor(beta, theirPatient.id);
      const theirs = await orderFor(beta, theirPatient.id, theirVisit.id);

      const scoped = factory.for(Order, alpha.context);

      expect(await scoped.findOne({ where: { id: theirs.id } })).toBe(null);
      expect((await scoped.update({ id: theirs.id }, { priority: "STAT" })).affected).toBe(0);
      expect((await scoped.delete({ id: theirs.id })).affected).toBe(0);

      const row = await dataSource.getRepository(Order).findOneByOrFail({ id: theirs.id });
      expect(row.tenantId).toBe(beta.tenant.id);
      expect(row.priority).toBe("ROUTINE");
    });

    it("an order line cannot reference another laboratory's test", async () => {
      const mine = await patientFor(alpha);
      const myVisit = await visitFor(alpha, mine.id);
      const myOrder = await orderFor(alpha, mine.id, myVisit.id);

      const theirTest = await dataSource.getRepository(LabTest).save({
        tenantId: beta.tenant.id,
        name: "Theirs",
        code: "THEIRS",
        price: "100.00",
        status: "ACTIVE" as const,
        version: 1,
      });

      await expect(
        factory.for(OrderItem, alpha.context).save({
          orderId: myOrder.id,
          testId: theirTest.id,
          packageId: null,
          price: "100.00",
          discount: "0",
          status: "PENDING" as const,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("both laboratories number their orders from one without collision", async () => {
      for (const fixture of [alpha, beta]) {
        const patient = await patientFor(fixture);
        const visit = await visitFor(fixture, patient.id);
        await orderFor(fixture, patient.id, visit.id);
      }

      const all = await dataSource
        .getRepository(Order)
        .find({ where: { orderNumber: "ORD-2026-000001" } });

      expect(all).toHaveLength(2);
      expect(new Set(all.map((row) => row.tenantId)).size).toBe(2);
    });
  });

  describe("invoices and payments", () => {
    const orderChainFor = async (fixture: TenantFixture) => {
      const patient = await dataSource.getRepository(Patient).save({
        tenantId: fixture.tenant.id,
        patientCode: "P-2026-000001",
        firstName: "Ramesh",
        gender: "MALE" as const,
        version: 1,
      });
      const visit = await dataSource.getRepository(Visit).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId: patient.id,
        visitNumber: "V-2026-000001",
        visitDate: new Date(),
        status: "OPEN" as const,
        version: 1,
      });
      return dataSource.getRepository(Order).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId: patient.id,
        visitId: visit.id,
        orderNumber: "ORD-2026-000001",
        status: "CONFIRMED" as const,
        priority: "ROUTINE" as const,
        totalAmount: "800.00",
        discountAmount: "0.00",
        netAmount: "800.00",
        version: 1,
      });
    };

    const invoiceFor = async (fixture: TenantFixture, orderId: string) =>
      dataSource.getRepository(Invoice).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        orderId,
        invoiceNumber: "INV-2026-000001",
        subtotal: "800.00",
        discount: "0.00",
        tax: "0.00",
        paidAmount: "0.00",
        status: "ISSUED" as const,
        version: 1,
      });

    it("Tenant A cannot raise an invoice against Tenant B's order", async () => {
      const theirOrder = await orderChainFor(beta);

      // Their order, stamped with my tenant: refused by the composite
      // foreign key, so the database itself will not let money be billed
      // across laboratories.
      await expect(
        factory.for(Invoice, alpha.context).save({
          branchId: alpha.branch.id,
          orderId: theirOrder.id,
          invoiceNumber: "INV-2026-000009",
          subtotal: "800.00",
          discount: "0.00",
          tax: "0.00",
          paidAmount: "0.00",
          status: "ISSUED" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot raise an invoice in Tenant B's branch", async () => {
      const myOrder = await orderChainFor(alpha);

      await expect(
        factory.for(Invoice, alpha.context).save({
          branchId: beta.branch.id,
          orderId: myOrder.id,
          invoiceNumber: "INV-2026-000010",
          subtotal: "800.00",
          discount: "0.00",
          tax: "0.00",
          paidAmount: "0.00",
          status: "ISSUED" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot read, update or delete Tenant B's invoice", async () => {
      const theirOrder = await orderChainFor(beta);
      const theirs = await invoiceFor(beta, theirOrder.id);

      const scoped = factory.for(Invoice, alpha.context);

      expect(await scoped.findOne({ where: { id: theirs.id } })).toBe(null);
      expect((await scoped.update({ id: theirs.id }, { status: "CANCELLED" })).affected).toBe(0);
      expect((await scoped.delete({ id: theirs.id })).affected).toBe(0);

      const row = await dataSource.getRepository(Invoice).findOneByOrFail({ id: theirs.id });
      expect(row.tenantId).toBe(beta.tenant.id);
      expect(row.status).toBe("ISSUED");
    });

    it("Tenant A cannot write off Tenant B's balance", async () => {
      const theirOrder = await orderChainFor(beta);
      const theirs = await invoiceFor(beta, theirOrder.id);

      // The money columns specifically: a scoped update must not be able to
      // mark another laboratory's invoice settled.
      expect(
        (
          await factory
            .for(Invoice, alpha.context)
            .update({ id: theirs.id }, { paidAmount: "800.00" })
        ).affected,
      ).toBe(0);

      const row = await dataSource.getRepository(Invoice).findOneByOrFail({ id: theirs.id });
      expect(row.paidAmount).toBe("0.00");
      expect(row.balanceAmount).toBe("800.00");
    });

    it("a payment cannot reference another laboratory's invoice", async () => {
      const theirOrder = await orderChainFor(beta);
      const theirInvoice = await invoiceFor(beta, theirOrder.id);

      await expect(
        factory.for(Payment, alpha.context).save({
          branchId: alpha.branch.id,
          invoiceId: theirInvoice.id,
          paymentNumber: "RCP-2026-000009",
          amount: "100.00",
          method: "CASH" as const,
          status: "COMPLETED" as const,
          reference: null,
          paidAt: new Date(),
          createdBy: alpha.user.id,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot read or void Tenant B's payment", async () => {
      const theirOrder = await orderChainFor(beta);
      const theirInvoice = await invoiceFor(beta, theirOrder.id);
      const theirs = await dataSource.getRepository(Payment).save({
        tenantId: beta.tenant.id,
        branchId: beta.branch.id,
        invoiceId: theirInvoice.id,
        paymentNumber: "RCP-2026-000001",
        amount: "100.00",
        method: "CASH" as const,
        status: "COMPLETED" as const,
        reference: null,
        paidAt: new Date(),
        createdBy: beta.user.id,
      });

      const scoped = factory.for(Payment, alpha.context);

      expect(await scoped.findOne({ where: { id: theirs.id } })).toBe(null);
      expect((await scoped.update({ id: theirs.id }, { status: "VOIDED" })).affected).toBe(0);
      expect((await scoped.delete({ id: theirs.id })).affected).toBe(0);

      const row = await dataSource.getRepository(Payment).findOneByOrFail({ id: theirs.id });
      expect(row.status).toBe("COMPLETED");
    });

    it("both laboratories number their invoices and receipts from one without collision", async () => {
      for (const fixture of [alpha, beta]) {
        const order = await orderChainFor(fixture);
        const invoice = await invoiceFor(fixture, order.id);
        await dataSource.getRepository(Payment).save({
          tenantId: fixture.tenant.id,
          branchId: fixture.branch.id,
          invoiceId: invoice.id,
          paymentNumber: "RCP-2026-000001",
          amount: "100.00",
          method: "CASH" as const,
          status: "COMPLETED" as const,
          reference: null,
          paidAt: new Date(),
          createdBy: fixture.user.id,
        });
      }

      const invoices = await dataSource
        .getRepository(Invoice)
        .find({ where: { invoiceNumber: "INV-2026-000001" } });
      const receipts = await dataSource
        .getRepository(Payment)
        .find({ where: { paymentNumber: "RCP-2026-000001" } });

      expect(invoices).toHaveLength(2);
      expect(new Set(invoices.map((row) => row.tenantId)).size).toBe(2);
      expect(receipts).toHaveLength(2);
      expect(new Set(receipts.map((row) => row.tenantId)).size).toBe(2);
    });
  });

  describe("samples", () => {
    const orderChainFor = async (fixture: TenantFixture) => {
      const patient = await dataSource.getRepository(Patient).save({
        tenantId: fixture.tenant.id,
        patientCode: "P-2026-000001",
        firstName: "Ramesh",
        gender: "MALE" as const,
        version: 1,
      });
      const visit = await dataSource.getRepository(Visit).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId: patient.id,
        visitNumber: "V-2026-000001",
        visitDate: new Date(),
        status: "OPEN" as const,
        version: 1,
      });
      return dataSource.getRepository(Order).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        patientId: patient.id,
        visitId: visit.id,
        orderNumber: "ORD-2026-000001",
        status: "CONFIRMED" as const,
        priority: "ROUTINE" as const,
        totalAmount: "300.00",
        discountAmount: "0.00",
        netAmount: "300.00",
        version: 1,
      });
    };

    const sampleTypeFor = async (fixture: TenantFixture) =>
      dataSource.getRepository(SampleType).save({
        tenantId: fixture.tenant.id,
        name: "Serum",
        // The same code in both laboratories on purpose.
        code: "SER",
        status: "ACTIVE" as const,
      });

    const sampleFor = async (fixture: TenantFixture, orderId: string, barcode: string) =>
      dataSource.getRepository(Sample).save({
        tenantId: fixture.tenant.id,
        branchId: fixture.branch.id,
        orderId,
        sampleTypeId: (await sampleTypeFor(fixture)).id,
        containerId: null,
        barcode,
        status: "PENDING" as const,
        version: 1,
      });

    it("Tenant A cannot draw a sample against Tenant B's order", async () => {
      const theirOrder = await orderChainFor(beta);
      const myType = await sampleTypeFor(alpha);

      // Their order, stamped with my tenant: refused by the composite
      // foreign key, so the database itself will not let a specimen be
      // attached across laboratories.
      await expect(
        factory.for(Sample, alpha.context).save({
          branchId: alpha.branch.id,
          orderId: theirOrder.id,
          sampleTypeId: myType.id,
          containerId: null,
          barcode: "S-2026-000009",
          status: "PENDING" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot draw a sample in Tenant B's branch", async () => {
      const myOrder = await orderChainFor(alpha);
      const myType = await sampleTypeFor(alpha);

      await expect(
        factory.for(Sample, alpha.context).save({
          branchId: beta.branch.id,
          orderId: myOrder.id,
          sampleTypeId: myType.id,
          containerId: null,
          barcode: "S-2026-000010",
          status: "PENDING" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("a sample cannot reference another laboratory's sample type", async () => {
      const myOrder = await orderChainFor(alpha);
      const theirType = await sampleTypeFor(beta);

      await expect(
        factory.for(Sample, alpha.context).save({
          branchId: alpha.branch.id,
          orderId: myOrder.id,
          sampleTypeId: theirType.id,
          containerId: null,
          barcode: "S-2026-000011",
          status: "PENDING" as const,
          version: 1,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("Tenant A cannot read, collect or delete Tenant B's sample", async () => {
      const theirOrder = await orderChainFor(beta);
      const theirs = await sampleFor(beta, theirOrder.id, "S-2026-000001");

      const scoped = factory.for(Sample, alpha.context);

      expect(await scoped.findOne({ where: { id: theirs.id } })).toBe(null);
      expect(
        (await scoped.update({ id: theirs.id }, { status: "COLLECTED", collectedAt: new Date() }))
          .affected,
      ).toBe(0);
      expect((await scoped.delete({ id: theirs.id })).affected).toBe(0);

      const row = await dataSource.getRepository(Sample).findOneByOrFail({ id: theirs.id });
      expect(row.status).toBe("PENDING");
      expect(row.collectedAt).toBe(null);
    });

    it("a sample link cannot join another laboratory's order line", async () => {
      const myOrder = await orderChainFor(alpha);
      const mySample = await sampleFor(alpha, myOrder.id, "S-2026-000002");

      const theirOrder = await orderChainFor(beta);
      const theirTest = await dataSource.getRepository(LabTest).save({
        tenantId: beta.tenant.id,
        departmentId: beta.department.id,
        name: "Their test",
        code: "THR",
        price: "100.00",
        status: "ACTIVE" as const,
        version: 1,
      });
      const theirLine = await dataSource.getRepository(OrderItem).save({
        tenantId: beta.tenant.id,
        orderId: theirOrder.id,
        testId: theirTest.id,
        packageId: null,
        price: "100.00",
        discount: "0.00",
        status: "PENDING" as const,
      });

      await expect(
        factory.for(SampleItem, alpha.context).save({
          sampleId: mySample.id,
          orderItemId: theirLine.id,
        }),
      ).rejects.toThrow(/foreign key constraint/i);
    });

    it("both laboratories number their barcodes from one without collision", async () => {
      for (const fixture of [alpha, beta]) {
        const order = await orderChainFor(fixture);
        await sampleFor(fixture, order.id, "S-2026-000001");
      }

      const samples = await dataSource
        .getRepository(Sample)
        .find({ where: { barcode: "S-2026-000001" } });

      expect(samples).toHaveLength(2);
      expect(new Set(samples.map((row) => row.tenantId)).size).toBe(2);
    });
  });

  describe("tenant-scoped uniqueness", () => {
    it("both laboratories use the code BIO without collision", async () => {
      const all = await dataSource.getRepository(Department).find({ where: { code: "BIO" } });

      expect(all).toHaveLength(2);
      expect(new Set(all.map((d) => d.tenantId)).size).toBe(2);
    });
  });
});
