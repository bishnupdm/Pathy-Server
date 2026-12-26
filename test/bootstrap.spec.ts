import { Controller, Get, Header, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { configureApp } from "../src/bootstrap.js";

const rows = Array.from({ length: 200 }, (_, index) => ({ id: index, name: "Sample Patient" }));

@Controller({ path: "rows", version: "1" })
class RowsController {
  @Get()
  list() {
    return rows;
  }

  @Get("kept")
  @Header("Cache-Control", "max-age=60")
  kept() {
    return rows;
  }
}

@Controller({ path: "auth", version: "1" })
class TokenController {
  @Get("token")
  token() {
    return rows;
  }
}

@Module({
  controllers: [RowsController, TokenController],
  providers: [
    {
      provide: ConfigService,
      useValue: {
        getOrThrow: () => ({
          logLevel: "error",
          corsOrigins: ["https://app.lab.example"],
          platform: { adminOrigins: [] },
          safety: { trustProxyHops: 0 },
        }),
      },
    },
  ],
})
class SmallModule {}

/** What every answer carries, whichever way the API is started. */
describe("answers over a weak connection", () => {
  let app: NestExpressApplication;
  const get = (path: string) =>
    request(app.getHttpServer()).get(path).set("Accept-Encoding", "gzip");

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(SmallModule, { logger: false });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app.close());

  it("compresses a list, and nothing that carries a token", async () => {
    const list = await get("/api/v1/rows").expect(200);
    expect(list.headers["content-encoding"]).toBe("gzip");
    expect(list.body).toHaveLength(rows.length);

    const token = await get("/api/v1/auth/token").expect(200);
    expect(token.headers["content-encoding"]).toBeUndefined();
  });

  it("is kept by no cache unless the handler says so", async () => {
    expect((await get("/api/v1/rows")).headers["cache-control"]).toBe("no-store");
    expect((await get("/api/v1/rows/kept")).headers["cache-control"]).toBe("max-age=60");
  });

  it("lets a browser remember that it may ask", async () => {
    const asked = await request(app.getHttpServer())
      .options("/api/v1/rows")
      .set("Origin", "https://app.lab.example")
      .set("Access-Control-Request-Method", "GET");
    expect(asked.headers["access-control-max-age"]).toBe("7200");
  });
});
