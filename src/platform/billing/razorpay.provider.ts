import { createHmac, timingSafeEqual } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import { ForgedMessageError } from "./payment-provider.js";
import type { NewPaymentLink, PaymentProvider, ProviderPayment } from "./payment-provider.js";

interface Link {
  id: string;
  short_url: string;
  status: "created" | "partially_paid" | "expired" | "cancelled" | "paid";
  payments: { payment_id: string; status: string }[] | null;
}

interface Message {
  event?: string;
  payload?: {
    payment_link?: { entity?: { id?: string } };
    payment?: { entity?: { id?: string } };
  };
}

/**
 * Razorpay Payment Links (https://razorpay.com/docs/api/payments/payment-links/).
 *
 * The payer is on Razorpay's own page, so no card or bank detail ever passes
 * through here.
 */
@Injectable()
export class RazorpayProvider implements PaymentProvider {
  private readonly config: AppEnvironment["platform"]["razorpay"];

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform.razorpay;
  }

  available(): boolean {
    return this.config.keyId !== "";
  }

  async createLink(link: NewPaymentLink): Promise<{ id: string; url: string }> {
    const made = await this.call<Link>("POST", "", {
      // Paise, as a whole number: the point is taken out, nothing is worked out.
      amount: Number(link.total.replace(".", "")),
      currency: "INR",
      reference_id: link.reference,
      description: link.description,
      customer: { name: link.payer.name, email: link.payer.email },
      // This system sends its own.
      notify: { sms: false, email: false },
      reminder_enable: false,
      callback_url: link.returnTo,
      callback_method: "get",
      expire_by: Math.floor(link.expiresAt.getTime() / 1000),
    });
    return { id: made.id, url: made.short_url };
  }

  async paymentFor(linkId: string): Promise<string | null> {
    const link = await this.call<Link>("GET", `/${encodeURIComponent(linkId)}`);
    if (link.status !== "paid") return null;
    const captured = link.payments?.find((payment) => payment.status === "captured");
    return (captured ?? link.payments?.[0])?.payment_id ?? linkId;
  }

  async cancelLink(linkId: string): Promise<void> {
    await this.call("POST", `/${encodeURIComponent(linkId)}/cancel`);
  }

  read(body: Buffer, signature: string | undefined): ProviderPayment | null {
    const expected = createHmac("sha256", this.config.webhookSecret).update(body).digest();
    const given = Buffer.from(signature ?? "", "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new ForgedMessageError("The signature is not Razorpay's.");
    }
    const { event, payload } = JSON.parse(body.toString("utf8")) as Message;
    const linkId = payload?.payment_link?.entity?.id;
    if (event !== "payment_link.paid" || !linkId) return null;
    return { linkId, paymentId: payload?.payment?.entity?.id ?? linkId };
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    const { apiBaseUrl, keyId, keySecret } = this.config;
    const response = await fetch(`${apiBaseUrl}/v1/payment_links${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = (await response.json().catch(() => ({}))) as {
      error?: { description?: string };
    };
    if (!response.ok) {
      throw new Error(
        `Razorpay answered ${String(response.status)}: ${answer.error?.description ?? "no reason"}`,
      );
    }
    return answer as T;
  }
}
