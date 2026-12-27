var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var LocalDiskStorage_1;
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
let LocalDiskStorage = LocalDiskStorage_1 = class LocalDiskStorage {
    name = "LOCAL_DISK";
    logger = new Logger(LocalDiskStorage_1.name);
    root;
    constructor(config) {
        const app = config.getOrThrow(APP_CONFIG_KEY);
        this.root = resolve(process.cwd(), app.storage.root);
    }
    async put(key, bytes) {
        const path = this.pathFor(key);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes);
    }
    async get(key) {
        return readFile(this.pathFor(key));
    }
    async remove(key) {
        await rm(this.pathFor(key), { force: true });
    }
    async removeAll(folder) {
        const path = this.pathFor(folder);
        if (!/^tenant\/[0-9a-f-]{36}$/.test(folder)) {
            throw new Error("Only one laboratory's folder can be removed whole.");
        }
        await rm(path, { recursive: true, force: true });
    }
    pathFor(key) {
        if (key.trim() === "" || isAbsolute(key)) {
            throw new Error("A storage key must be a relative path.");
        }
        const path = resolve(this.root, key);
        if (path !== this.root && !path.startsWith(this.root + sep)) {
            this.logger.error(`Refused a storage key that escapes the store: ${key}`);
            throw new Error("A storage key must stay inside the file store.");
        }
        return path;
    }
    get rootDirectory() {
        return join(this.root);
    }
};
LocalDiskStorage = LocalDiskStorage_1 = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [ConfigService])
], LocalDiskStorage);
export { LocalDiskStorage };
//# sourceMappingURL=local-disk.storage.js.map