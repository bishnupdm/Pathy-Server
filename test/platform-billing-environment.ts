import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

interface Link {
  id: string;
  short_url: string;
  status: string;
  amount: number;
  reference_id: string;
  callback_url: string;
  payments: { payment_id: string; status: string }[];
}

/** The payment company: as much of it as this system uses. */
export const company = {
  links: [] as Link[],
  /** Set to make it answer every request with an error. */
  down: false,
  authorization: "",
};

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  let body = "";
  request.on("data", (part: Buffer) => (body += part.toString()));
  request.on("end", () => {
    company.authorization = request.headers.authorization ?? "";
    const answer = (status: number, value: object) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (company.down) {
      answer(500, { error: { description: "down" } });
      return;
    }
    const [, , , id, action] = (request.url ?? "").split("/");
    if (id === undefined) {
      const at = company.links.length + 1;
      const link: Link = {
        ...(JSON.parse(body) as Pick<Link, "amount" | "reference_id" | "callback_url">),
        id: `plink_${String(at)}`,
        short_url: `https://pay.example/${String(at)}`,
        status: "created",
        payments: [],
      };
      company.links.push(link);
      answer(200, link);
      return;
    }
    const link = company.links.find((one) => one.id === id);
    if (!link || (action === "cancel" && link.status !== "created")) {
      answer(400, { error: { description: "not possible" } });
      return;
    }
    if (action === "cancel") link.status = "cancelled";
    answer(200, link);
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
server.unref();

// Read while the application is being imported, so it is imported first.
process.env.WEB_BASE_URL = "https://lab.example";
process.env.ADMIN_ORIGINS = "https://admin.example";
process.env.SMTP_HOST = "smtp.example";
process.env.SMTP_FROM = "lab@lab.example";
process.env.ALERT_EMAIL = "oncall@lab.example";
process.env.RAZORPAY_API_BASE_URL = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "a key secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "a webhook secret";
process.env.CRON_SECRET = "a long scheduler secret";
