import { PasswordReset } from "../../auth/entities/password-reset.entity.js";
import { Session } from "../../auth/entities/session.entity.js";
import { Invoice } from "../../billing/entities/invoice.entity.js";
import { Payment } from "../../billing/entities/payment.entity.js";
import { BranchMembership } from "../../branch/entities/branch-membership.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Doctor } from "../../doctors/entities/doctor.entity.js";
import { DocumentTemplateVersion } from "../../documents/entities/document-template-version.entity.js";
import { DocumentTemplate } from "../../documents/entities/document-template.entity.js";
import { LabBranding } from "../../documents/entities/lab-branding.entity.js";
import { AuditLog } from "../../audit/entities/audit-log.entity.js";
import { Expense } from "../../expenses/entities/expense.entity.js";
import { ExternalLaboratoryBranch } from "../../external-labs/entities/external-laboratory-branch.entity.js";
import { ExternalLaboratory } from "../../external-labs/entities/external-laboratory.entity.js";
import { ExternalReferralEvent } from "../../external-labs/entities/external-referral-event.entity.js";
import { ExternalReferral } from "../../external-labs/entities/external-referral.entity.js";
import { ExternalTestMapping } from "../../external-labs/entities/external-test-mapping.entity.js";
import { StoredFile } from "../../files/entities/file.entity.js";
import { ReportSignatory } from "../../files/entities/report-signatory.entity.js";
import { Antibiotic } from "../../master-data/entities/antibiotic.entity.js";
import { Container } from "../../master-data/entities/container.entity.js";
import { Department } from "../../master-data/entities/department.entity.js";
import { NarrativeTemplate } from "../../master-data/entities/narrative-template.entity.js";
import { Organism } from "../../master-data/entities/organism.entity.js";
import { PackageTest } from "../../master-data/entities/package-test.entity.js";
import { Package } from "../../master-data/entities/package.entity.js";
import { ReferenceRange } from "../../master-data/entities/reference-range.entity.js";
import { SampleType } from "../../master-data/entities/sample-type.entity.js";
import { TestParameterOption } from "../../master-data/entities/test-parameter-option.entity.js";
import { TestTemplate } from "../../master-data/entities/test-template.entity.js";
import { TestParameter } from "../../master-data/entities/test-parameter.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { NumberCounter } from "../../numbering/entities/number-counter.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { PatientDeliveryConsent } from "../../patients/entities/patient-delivery-consent.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { ReportDelivery } from "../../reports/entities/report-delivery.entity.js";
import { ReportLinkAccess } from "../../reports/entities/report-link-access.entity.js";
import { ReportVersion } from "../../reports/entities/report-version.entity.js";
import { Report } from "../../reports/entities/report.entity.js";
import { CriticalValueAcknowledgement } from "../../results/entities/critical-value-acknowledgement.entity.js";
import { MicroIsolate } from "../../results/entities/micro-isolate.entity.js";
import { MicroResultVersion } from "../../results/entities/micro-result-version.entity.js";
import { MicroResult } from "../../results/entities/micro-result.entity.js";
import { MicroSusceptibility } from "../../results/entities/micro-susceptibility.entity.js";
import { NarrativeResultVersion } from "../../results/entities/narrative-result-version.entity.js";
import { NarrativeResult } from "../../results/entities/narrative-result.entity.js";
import { ResultVersion } from "../../results/entities/result-version.entity.js";
import { Result } from "../../results/entities/result.entity.js";
import { MembershipPermission } from "../../roles/entities/membership-permission.entity.js";
import { MembershipRole } from "../../roles/entities/membership-role.entity.js";
import { SampleEvent } from "../../samples/entities/sample-event.entity.js";
import { SampleItem } from "../../samples/entities/sample-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
import { Permission } from "../../roles/entities/permission.entity.js";
import { RolePermission } from "../../roles/entities/role-permission.entity.js";
import { Role } from "../../roles/entities/role.entity.js";
import { TenantMembership } from "../../tenant/entities/tenant-membership.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { Visit } from "../../visits/entities/visit.entity.js";
export const ENTITIES = [
    Tenant,
    User,
    PasswordReset,
    Session,
    Branch,
    TenantMembership,
    Permission,
    Role,
    RolePermission,
    MembershipPermission,
    MembershipRole,
    BranchMembership,
    Department,
    SampleType,
    Container,
    Test,
    TestParameter,
    TestParameterOption,
    ReferenceRange,
    Doctor,
    Package,
    PackageTest,
    TestTemplate,
    Organism,
    Antibiotic,
    NarrativeTemplate,
    Patient,
    Visit,
    Order,
    OrderItem,
    Invoice,
    Payment,
    Sample,
    SampleItem,
    SampleEvent,
    Result,
    ResultVersion,
    CriticalValueAcknowledgement,
    MicroResult,
    MicroResultVersion,
    MicroIsolate,
    MicroSusceptibility,
    NarrativeResult,
    NarrativeResultVersion,
    StoredFile,
    ReportSignatory,
    Report,
    ReportVersion,
    PatientDeliveryConsent,
    ReportDelivery,
    ReportLinkAccess,
    AuditLog,
    Expense,
    ExternalLaboratory,
    ExternalLaboratoryBranch,
    ExternalTestMapping,
    ExternalReferral,
    ExternalReferralEvent,
    LabBranding,
    DocumentTemplate,
    DocumentTemplateVersion,
    NumberCounter,
];
export { Antibiotic, Branch, BranchMembership, Container, CriticalValueAcknowledgement, Department, Doctor, DocumentTemplate, DocumentTemplateVersion, AuditLog, Expense, ExternalLaboratory, ExternalLaboratoryBranch, ExternalReferral, ExternalReferralEvent, ExternalTestMapping, Invoice, LabBranding, MembershipPermission, MembershipRole, MicroIsolate, MicroResult, MicroResultVersion, MicroSusceptibility, NarrativeResult, NarrativeResultVersion, NarrativeTemplate, NumberCounter, Order, OrderItem, Organism, Package, PackageTest, Patient, PatientDeliveryConsent, Payment, Permission, ReferenceRange, Report, ReportDelivery, ReportLinkAccess, ReportSignatory, ReportVersion, Result, ResultVersion, Role, RolePermission, Sample, SampleEvent, SampleItem, SampleType, PasswordReset, Session, StoredFile, Tenant, TenantMembership, Test, TestParameter, TestParameterOption, TestTemplate, User, Visit, };
//# sourceMappingURL=index.js.map