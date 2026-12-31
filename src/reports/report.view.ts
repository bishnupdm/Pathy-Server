import type { ReportStatus } from "../database/entities/status.js";
import type { ReportVersion } from "./entities/report-version.entity.js";
import type { Report } from "./entities/report.entity.js";

/** A report on the wire (docs/DATABASE.md §27, docs/API.md §20). */
export interface ReportView {
  id: string;
  reportNumber: string;
  branchId: string;
  patientId: string;
  orderId: string;
  status: ReportStatus;
  currentVersionId: string | null;
  /** The number of the version that stands now, for a screen to show. */
  currentVersionNumber: number | null;
  releasedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  patient?: { id: string; patientCode: string; firstName: string; lastName: string | null } | null;
  order?: { id: string; orderNumber: string } | null;
}

/** What `reports/:id` answers with: the report and every version it has had. */
export interface ReportDetailView {
  report: ReportView;
  versions: ReportVersion[];
  /**
   * A result has been signed since the unreleased version was made, so what it
   * shows is not all of it. Releasing makes it again. Never true once released.
   */
  outOfDate: boolean;
}

export function reportView(report: Report): ReportView {
  return {
    id: report.id,
    reportNumber: report.reportNumber,
    branchId: report.branchId,
    patientId: report.patientId,
    orderId: report.orderId,
    status: report.status,
    currentVersionId: report.currentVersionId,
    currentVersionNumber: report.currentVersion?.versionNumber ?? null,
    releasedAt: report.releasedAt,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    // Relations only when they were loaded: an absent key says "not asked
    // for", where null would claim there is none.
    ...(report.patient !== undefined
      ? {
          patient: report.patient
            ? {
                id: report.patient.id,
                patientCode: report.patient.patientCode,
                firstName: report.patient.firstName,
                lastName: report.patient.lastName,
              }
            : null,
        }
      : {}),
    ...(report.order !== undefined
      ? {
          order: report.order
            ? { id: report.order.id, orderNumber: report.order.orderNumber }
            : null,
        }
      : {}),
  };
}
