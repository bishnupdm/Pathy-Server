import type { Response } from "express";

export function sendPdf(
  response: Response,
  { name, bytes }: { name: string; bytes: Buffer },
): void {
  response
    .setHeader("Content-Type", "application/pdf")
    .setHeader("Content-Length", String(bytes.length))
    .setHeader("Content-Disposition", `inline; filename="${name}"`)
    .send(bytes);
}
