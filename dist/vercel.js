import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";
let booting = null;
async function create() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
        rawBody: true,
    });
    configureApp(app);
    await app.init();
    return app.getHttpAdapter().getInstance();
}
export function instance() {
    booting ??= create().catch((error) => {
        booting = null;
        throw error;
    });
    return booting;
}
export default async function handler(request, response) {
    const express = await instance();
    express(request, response);
}
//# sourceMappingURL=vercel.js.map