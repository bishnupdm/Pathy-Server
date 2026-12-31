import { Inject, Injectable } from "@nestjs/common";

import { DocumentChromeService } from "../documents/document-chrome.service.js";
import { pdfOptionsFor } from "../documents/document-chrome.html.js";
import { FilesService } from "../files/files.service.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../pdf/pdf-renderer.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportVersion } from "./entities/report-version.entity.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportHtmlService } from "./report-html.service.js";
import { withDates } from "./report-content.js";

/**
 * The PDF of one version of a report: opened in the laboratory, emailed, or
 * followed from a patient's link. All of them ask here.
 *
 * What it says is what the version holds. How it looks is the template its branch
 * prints in now, whenever it was released (the owner's decision, 2026-12-31). It is
 * drawn each time and kept nowhere. A version made before versions held their content
 * has its own PDF, and that is what it goes on giving.
 */
@Injectable()
export class ReportPdfService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
    private readonly documents: ReportDocumentService,
    private readonly chrome: DocumentChromeService,
    private readonly html: ReportHtmlService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  /** Whoever calls this has already decided that the caller may read it. */
  async ofVersion(context: TenantContext, versionId: string): Promise<Buffer> {
    const { fileId, content, report } = await this.repositories
      .for(ReportVersion, context)
      .createQueryBuilder("version")
      .addSelect("version.content")
      .innerJoinAndSelect("version.report", "report")
      .andWhere("version.id = :versionId", { versionId })
      .getOneOrFail();

    if (fileId !== null) return (await this.files.read(context, fileId)).bytes;
    if (content === null) throw new Error("This report version holds nothing to draw.");

    const [document, chrome] = await Promise.all([
      this.documents.inline(context, withDates(content.document)),
      this.chrome.forBranch(context, report.branchId, "REPORT"),
    ]);

    return this.pdf.render(this.html.render(document, chrome), pdfOptionsFor(chrome));
  }
}
