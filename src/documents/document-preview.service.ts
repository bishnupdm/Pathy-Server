import { Inject, Injectable } from "@nestjs/common";

import { BillHtmlService } from "../billing/document/bill-html.service.js";
import { ReceiptHtmlService } from "../billing/document/receipt-html.service.js";
import type { BillDocument } from "../billing/document/bill-document.js";
import type { ReceiptDocument } from "../billing/document/receipt-document.js";
import { PDF_RENDERER } from "../pdf/pdf-renderer.js";
import type { PdfRenderer } from "../pdf/pdf-renderer.js";
import { ReportHtmlService } from "../reports/report-html.service.js";
import type { ReportDocument } from "../reports/report-document.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { DocumentChromeService } from "./document-chrome.service.js";
import { pdfOptionsFor } from "./document-chrome.html.js";
import type { DocumentChrome } from "./document-chrome.js";
import type { DocumentType } from "./document-types.js";

/**
 * A representative document, for configuring a template against
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.7).
 *
 * ## The sample lives on the server
 *
 * The browser could invent a patient of its own, and then there would be
 * two sets of made-up data to keep in step with three document models. So
 * the sample is built here, handed to the browser as the **same shape** a
 * real document has, and drawn by the **same components** that draw a real
 * one. An administrator configuring a header is looking at the code that
 * will print their reports.
 *
 * ## Nothing here reaches the database
 *
 * Not a convenience: a preview that read a real patient would put a real
 * person's results on a settings screen that anybody holding
 * `tenant:read` can open. The names below are invented and obviously so.
 *
 * ## It is a preview, and it says so
 *
 * Every sample carries a `PREVIEW` watermark, for the reason Phase 12.1
 * stamped its own: nothing here is releasable, and a printout of this
 * screen must never be mistaken for a document.
 */
@Injectable()
export class DocumentPreviewService {
  constructor(
    private readonly chrome: DocumentChromeService,
    private readonly reportHtml: ReportHtmlService,
    private readonly billHtml: BillHtmlService,
    private readonly receiptHtml: ReceiptHtmlService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
  ) {}

  sampleFor(documentType: DocumentType): ReportDocument | BillDocument | ReceiptDocument {
    switch (documentType) {
      case "REPORT":
        return sampleReport();
      case "INVOICE":
        return sampleBill();
      case "RECEIPT":
        return sampleReceipt();
    }
  }

  /** The same sample, rendered the way the printer will render it. */
  async renderSample(
    context: TenantContext,
    branchId: string,
    documentType: DocumentType,
  ): Promise<Buffer> {
    const chrome = await this.chrome.forBranch(context, branchId, documentType);
    const html = this.htmlFor(documentType, chrome);

    return this.pdf.render(html, pdfOptionsFor(chrome));
  }

  private htmlFor(documentType: DocumentType, chrome: DocumentChrome): string {
    switch (documentType) {
      case "REPORT":
        return this.reportHtml.render(sampleReport(), chrome);
      case "INVOICE":
        return this.billHtml.render(sampleBill(), chrome.page.size, chrome);
      case "RECEIPT":
        return this.receiptHtml.render(sampleReceipt(), chrome);
    }
  }
}

// ----------------------------------------------------------------- samples

/** A fixed moment, so two previews of one template are identical. */
const AT = (iso: string): Date => new Date(iso);

const SAMPLE_BRANCH = {
  name: "Sample Pathology Laboratory",
  address: "2nd Floor, Health Plaza, Bhubaneswar 751001",
  phone: "+91 98765 43210",
  email: "reports@example-lab.in",
  letterhead: null,
  footer: null,
};

/**
 * A quantitative panel and a culture, which is the pairing that exercises
 * a report layout: a long table that may break across a page, and a grid
 * that must not.
 */
function sampleReport(): ReportDocument {
  return {
    branch: { ...SAMPLE_BRANCH, accreditationNumber: null },
    patient: {
      name: "Ananya Sample",
      code: "P10123",
      gender: "FEMALE",
      age: "34 y",
      ageIsEstimated: false,
    },
    order: {
      number: "2600456",
      placedAt: AT("2026-03-04T09:15:00+05:30"),
      priority: "ROUTINE",
      referringDoctor: "Dr. R. Example",
    },
    report: { number: "R2600456", version: 1, releasedAt: null },
    timeline: {
      registeredAt: AT("2026-03-04T09:15:00+05:30"),
      collectedAt: AT("2026-03-04T09:40:00+05:30"),
      receivedAt: AT("2026-03-04T10:05:00+05:30"),
      reportedAt: AT("2026-03-04T13:20:00+05:30"),
    },
    awaiting: [],
    sections: [
      {
        kind: "QUANTITATIVE",
        testName: "Complete Blood Count",
        testCode: "CBC",
        method: "Automated impedance / flow cytometry",
        departmentName: "Haematology",
        specimen: {
          barcode: "SMP-000789",
          collectedAt: AT("2026-03-04T09:40:00+05:30"),
          receivedAt: AT("2026-03-04T10:05:00+05:30"),
        },
        pending: false,
        verified: true,
        verifiedBy: {
          name: "Dr. S. Example",
          designation: "Consultant Pathologist",
          registrationNumber: "MCI-000000",
        },
        verifiedAt: AT("2026-03-04T13:10:00+05:30"),
        rows: [
          {
            parameter: "Haemoglobin",
            value: "11.2",
            unit: "g/dL",
            referenceRange: "12.0 – 15.0",
            flag: "LOW",
          },
          {
            parameter: "RBC count",
            value: "4.31",
            unit: "million/µL",
            referenceRange: "3.80 – 4.80",
            flag: "NORMAL",
          },
          {
            parameter: "Haematocrit",
            value: "35.4",
            unit: "%",
            referenceRange: "36.0 – 46.0",
            flag: "LOW",
          },
          {
            parameter: "MCV",
            value: "82.1",
            unit: "fL",
            referenceRange: "80 – 100",
            flag: "NORMAL",
          },
          { parameter: "MCH", value: "26.0", unit: "pg", referenceRange: "27 – 32", flag: "LOW" },
          {
            parameter: "MCHC",
            value: "31.6",
            unit: "g/dL",
            referenceRange: "31.5 – 34.5",
            flag: "NORMAL",
          },
          {
            parameter: "Platelet count",
            value: "268",
            unit: "thousand/µL",
            referenceRange: "150 – 410",
            flag: "NORMAL",
          },
          {
            parameter: "Total leucocyte count",
            value: "11 400",
            unit: "/µL",
            referenceRange: "4 000 – 10 000",
            flag: "HIGH",
          },
          {
            parameter: "Neutrophils",
            value: "74",
            unit: "%",
            referenceRange: "40 – 80",
            flag: "NORMAL",
          },
          {
            parameter: "Lymphocytes",
            value: "19",
            unit: "%",
            referenceRange: "20 – 40",
            flag: "LOW",
          },
          {
            parameter: "Monocytes",
            value: "5",
            unit: "%",
            referenceRange: "2 – 10",
            flag: "NORMAL",
          },
          {
            parameter: "Eosinophils",
            value: "2",
            unit: "%",
            referenceRange: "1 – 6",
            flag: "NORMAL",
          },
        ],
      },
      {
        kind: "MICROBIOLOGY",
        testName: "Urine culture and sensitivity",
        testCode: "URCS",
        method: "Calibrated loop, CLSI disc diffusion",
        departmentName: "Microbiology",
        specimen: {
          barcode: "SMP-000790",
          collectedAt: AT("2026-03-04T09:45:00+05:30"),
          receivedAt: AT("2026-03-04T10:05:00+05:30"),
        },
        pending: false,
        verified: true,
        verifiedBy: {
          name: "Dr. M. Example",
          designation: "Consultant Microbiologist",
          registrationNumber: "MCI-000001",
        },
        verifiedAt: AT("2026-03-06T11:00:00+05:30"),
        culture: {
          result: "GROWTH",
          colonyCount: "> 100 000 CFU/mL",
          note: null,
          isolates: [
            {
              organism: "Escherichia coli",
              colonyCount: "> 100 000 CFU/mL",
              note: null,
              susceptibilities: [
                { antibiotic: "Nitrofurantoin", interpretation: "SUSCEPTIBLE", mic: "≤ 16" },
                { antibiotic: "Ciprofloxacin", interpretation: "RESISTANT", mic: "≥ 4" },
                { antibiotic: "Cefixime", interpretation: "INTERMEDIATE", mic: "2" },
                { antibiotic: "Meropenem", interpretation: "SUSCEPTIBLE", mic: "≤ 0.25" },
              ],
            },
          ],
        },
      },
    ],
    signatories: [
      {
        name: "Dr. S. Example",
        designation: "Consultant Pathologist",
        registrationNumber: "MCI-000000",
        signature: null,
      },
      {
        name: "Dr. M. Example",
        designation: "Consultant Microbiologist",
        registrationNumber: "MCI-000001",
        signature: null,
      },
    ],
    generatedAt: AT("2026-03-04T13:20:00+05:30"),
    watermark: "PREVIEW",
  };
}

function sampleBill(): BillDocument {
  return {
    branch: SAMPLE_BRANCH,
    patient: {
      name: "Ananya Sample",
      code: "P10123",
      gender: "FEMALE",
      age: "34 y",
      ageIsEstimated: false,
      phone: "+91 90000 00000",
    },
    bill: {
      number: "INV-2026-000321",
      raisedAt: AT("2026-03-04T09:20:00+05:30"),
      status: "PARTIALLY_PAID",
    },
    order: {
      number: "2600456",
      placedAt: AT("2026-03-04T09:15:00+05:30"),
      referringDoctor: "Dr. R. Example",
      visitNumber: "VIS-000210",
    },
    lines: [
      {
        serial: 1,
        label: "Complete Blood Count",
        isPackage: false,
        included: false,
        price: "350.00",
        discount: "0.00",
        netAmount: "350.00",
        cancelled: false,
        departmentName: "Haematology",
      },
      {
        serial: 2,
        label: "Urine culture and sensitivity",
        isPackage: false,
        included: false,
        price: "650.00",
        discount: "50.00",
        netAmount: "600.00",
        cancelled: false,
        departmentName: "Microbiology",
      },
      {
        serial: 3,
        label: "Lipid profile",
        isPackage: false,
        included: false,
        price: "550.00",
        discount: "0.00",
        netAmount: "550.00",
        cancelled: false,
        departmentName: "Biochemistry",
      },
    ],
    departments: [
      {
        departmentId: null,
        name: "Haematology",
        price: "350.00",
        discount: "0.00",
        netAmount: "350.00",
      },
      {
        departmentId: null,
        name: "Microbiology",
        price: "650.00",
        discount: "50.00",
        netAmount: "600.00",
      },
      {
        departmentId: null,
        name: "Biochemistry",
        price: "550.00",
        discount: "0.00",
        netAmount: "550.00",
      },
    ],
    totals: {
      subtotal: "1550.00",
      discount: "50.00",
      tax: "0.00",
      total: "1500.00",
      paid: "1000.00",
      balance: "500.00",
      totalInWords: "One thousand five hundred rupees only",
      paidInWords: "One thousand rupees only",
    },
    payments: [
      {
        number: "RCP-2026-000654",
        amount: "1000.00",
        method: "UPI",
        reference: "UPI-SAMPLE-REF",
        paidAt: AT("2026-03-04T09:25:00+05:30"),
        receivedBy: "Front desk",
        voided: false,
      },
    ],
    generatedAt: AT("2026-03-04T09:30:00+05:30"),
    watermark: "PREVIEW",
  };
}

function sampleReceipt(): ReceiptDocument {
  return {
    branch: SAMPLE_BRANCH,
    patient: {
      name: "Ananya Sample",
      code: "P10123",
      gender: "FEMALE",
      age: "34 y",
      ageIsEstimated: false,
      phone: "+91 90000 00000",
    },
    payment: {
      number: "RCP-2026-000654",
      amount: "1000.00",
      method: "UPI",
      reference: "UPI-SAMPLE-REF",
      paidAt: AT("2026-03-04T09:25:00+05:30"),
      receivedBy: "Front desk",
      voided: false,
    },
    invoice: {
      number: "INV-2026-000321",
      raisedAt: AT("2026-03-04T09:20:00+05:30"),
      status: "PARTIALLY_PAID",
      total: "1500.00",
      previouslyPaid: "0.00",
      balanceAfter: "500.00",
    },
    order: {
      number: "2600456",
      placedAt: AT("2026-03-04T09:15:00+05:30"),
      visitNumber: "VIS-000210",
      referringDoctor: "Dr. R. Example",
    },
    amountInWords: "One thousand rupees only",
    generatedAt: AT("2026-03-04T09:30:00+05:30"),
    watermark: "PREVIEW",
  };
}
