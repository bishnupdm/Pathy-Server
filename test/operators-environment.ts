import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** The company's sign-in service, which a test answers for by setting `answer`. */
export const provider = {
  issuer: "",
  answer: (_path: string, _body: URLSearchParams, _request: IncomingMessage): object => ({}),
};

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  let body = "";
  request.on("data", (part: Buffer) => (body += part.toString()));
  request.on("end", () => {
    const found = provider.answer(request.url ?? "", new URLSearchParams(body), request);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(found));
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
server.unref();
provider.issuer = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

// Read while the application is being imported, so it is imported first.
process.env.ADMIN_ORIGINS = "https://admin.example";
process.env.PUBLIC_BASE_URL = "https://api.example";
process.env.OPERATOR_SSO_ISSUER = provider.issuer;
process.env.OPERATOR_SSO_CLIENT_ID = "lab-admin";
process.env.OPERATOR_SSO_CLIENT_SECRET = "a client secret";
process.env.OPERATOR_ADDRESSES = "198.51.100.7, 10.1.0.0/16, 2001:db8::/32";
process.env.TRUST_PROXY_HOPS = "1";
