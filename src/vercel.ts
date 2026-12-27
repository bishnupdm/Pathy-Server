import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Express } from "express";

import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";

/**
 * The serverless entry point.
 *
 * A serverless host invokes a handler and may freeze or discard the process
 * afterwards, so this file does the two things `main.ts` must not: it never
 * binds a port, and it never registers a signal handler.
 *
 * ## Why the promise is cached rather than the application
 *
 * Booting Nest means building the whole injector and opening a PostgreSQL
 * pool — seconds, not milliseconds. A warm instance must reuse it. But a
 * cold instance can be handed several requests before the first boot
 * finishes, and caching the *application* would start a second boot for
 * each of them, each opening its own pool. Caching the in-flight promise
 * makes every concurrent caller await the same boot.
 *
 * A failed boot clears the cache, so a deployment that came up against an
 * unreachable database can recover on the next request instead of serving
 * a rejected promise for the life of the instance.
 *
 * ## What still does not work here
 *
 * `DeliveryWorkerService` polls on a `setInterval`, and an interval does
 * not run in a frozen process. Set `DELIVERY_WORKER_ENABLED=false` on a
 * serverless host; with `FEATURE_REPORTS=false` there is nothing for it to
 * send in any case.
 */
let booting: Promise<Express> | null = null;

async function create(): Promise<Express> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  configureApp(app);

  // `init` rather than `listen`: it runs the module lifecycle and leaves
  // the HTTP adapter ready, without opening a socket the host would ignore.
  await app.init();

  // Typed as Express because the application is created as a
  // `NestExpressApplication`, which is the same commitment `AppModule`
  // already makes by importing `@nestjs/platform-express`.
  return app.getHttpAdapter().getInstance();
}

export function instance(): Promise<Express> {
  booting ??= create().catch((error: unknown) => {
    booting = null;
    throw error;
  });

  return booting;
}

/**
 * The host's handler. Typed structurally rather than against
 * `@vercel/node`, which is a build-time dependency of the platform and not
 * something the application should have to install to compile.
 */
export default async function handler(request: unknown, response: unknown): Promise<void> {
  const express = await instance();
  express(request as Parameters<Express>[0], response as Parameters<Express>[1]);
}
