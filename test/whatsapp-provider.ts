import { createServer } from "node:http";
import type { Server } from "node:http";

/**
 * A stand-in for Meta's WhatsApp Cloud API.
 *
 * `WhatsAppChannel` is exercised exactly as written — the same `fetch`, the
 * same template body — against this server rather than against a stub, which
 * is what makes "sends a tokenised link, never the document" a statement
 * about the request that actually went out.
 *
 * It is also the only way to obtain the plaintext link token. Only its digest
 * is stored, so the message is the single place the token exists — precisely
 * as it is for the patient.
 *
 * ## Why the configuration is set here, at import time
 *
 * See `environment.ts`: the application validates `process.env` while it is
 * being imported, so a suite that assigns these in `beforeAll` would be
 * configuring a channel that has already read its configuration. Import this
 * module before anything that loads the application.
 *
 * ## Why the port is fixed
 *
 * The channel's base URL has to be in `process.env` before the application is
 * imported, and binding port 0 to learn a free one is asynchronous. Suites run
 * one at a time (`fileParallelism` is off), so one agreed port is enough — and
 * a second concurrent `vitest` fails loudly on `EADDRINUSE` rather than
 * quietly sharing it.
 */
const PORT = 47_311;

/** One captured call to the provider. */
export interface ProviderCall {
  path: string;
  authorization: string | null;
  body: {
    messaging_product: string;
    to: string;
    type: string;
    template: {
      name: string;
      language: { code: string };
      components: { type: string; parameters: { type: string; text: string }[] }[];
    };
  };
  /** The request as it went out, for asserting what is *not* in it. */
  raw: string;
}

export const PROVIDER = {
  /** Every call since the last `reset()`, oldest first. */
  calls: [] as ProviderCall[],
  /** Whether the provider accepts the message or refuses it. */
  mode: "ok" as "ok" | "reject",
  /** The provider's own words when it refuses — they end in `failure_reason`. */
  refusal: "Template not approved",

  reset(): void {
    PROVIDER.calls = [];
    PROVIDER.mode = "ok";
  },

  /** The link the provider was last handed, which is the patient's link. */
  lastLink(): string {
    const parameters = PROVIDER.calls.at(-1)?.body.template.components[0]?.parameters ?? [];
    const link = parameters.at(-1)?.text;

    if (link === undefined) throw new Error("the provider has been sent no link");
    return link;
  },

  /** The token inside it — the credential, which exists nowhere else. */
  lastToken(): string {
    return PROVIDER.lastLink().split("/").at(-1) ?? "";
  },
};

let server: Server | null = null;

/** Start listening. Call once, from `beforeAll`. */
export async function startProvider(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");

        PROVIDER.calls.push({
          path: incoming.url ?? "",
          authorization: incoming.headers.authorization ?? null,
          body: JSON.parse(raw) as ProviderCall["body"],
          raw,
        });

        if (PROVIDER.mode === "ok") {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ messages: [{ id: "wamid.TEST" }] }));
          return;
        }

        // The shape of a real refusal: a status and the provider's own words.
        response.writeHead(400, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: { message: PROVIDER.refusal } }));
      });
    });

    server.on("error", reject);
    server.listen(PORT, "127.0.0.1", resolve);
  });
}

export async function stopProvider(): Promise<void> {
  const listening = server;
  server = null;
  if (listening === null) return;

  await new Promise<void>((resolve) => listening.close(() => resolve()));
}

/** Where the patient's link points, for the suite to recognise. */
export const PUBLIC_BASE_URL = "https://reports.alpha.test";

process.env.WHATSAPP_API_BASE_URL = `http://127.0.0.1:${String(PORT)}`;
process.env.WHATSAPP_PHONE_NUMBER_ID = "1234567890";
process.env.WHATSAPP_ACCESS_TOKEN = "test-provider-token";
process.env.WHATSAPP_TEMPLATE_NAME = "report_ready";
process.env.WHATSAPP_TEMPLATE_LANGUAGE = "en";
process.env.PUBLIC_BASE_URL = PUBLIC_BASE_URL;

// Email is deliberately left unconfigured, so the suite can assert what a
// receptionist is shown for a channel this deployment has not set up.
// Emptied, not deleted: a missing one is filled in again from `.env`, and a test
// would then have a real mail server to send through.
process.env.SMTP_HOST = "";
process.env.SMTP_FROM = "";

// Small enough to reach both limits inside a test rather than by waiting.
process.env.REPORT_LINK_MAX_ACCESSES = "2";
process.env.DELIVERY_MAX_ATTEMPTS = "2";
