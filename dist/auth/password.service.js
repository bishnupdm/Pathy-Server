var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
function scryptAsync(password, salt, keylen, options) {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, keylen, options, (error, derivedKey) => {
            if (error)
                reject(error);
            else
                resolve(derivedKey);
        });
    });
}
const SCRYPT_PARAMS = { N: 65536, r: 8, p: 2 };
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEMORY = 256 * SCRYPT_PARAMS.N * SCRYPT_PARAMS.r;
let PasswordService = class PasswordService {
    dummyHash;
    async hash(password) {
        const salt = randomBytes(SALT_LENGTH);
        const derived = await this.derive(password, salt, SCRYPT_PARAMS);
        const { N, r, p } = SCRYPT_PARAMS;
        return `$scrypt$N=${String(N)},r=${String(r)},p=${String(p)}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
    }
    async verify(password, storedHash) {
        const parsed = this.parse(storedHash);
        if (!parsed)
            return false;
        const derived = await this.derive(password, parsed.salt, parsed.params);
        if (derived.length !== parsed.hash.length)
            return false;
        return timingSafeEqual(derived, parsed.hash);
    }
    needsRehash(storedHash) {
        const parsed = this.parse(storedHash);
        if (!parsed)
            return true;
        const { N, r, p } = parsed.params;
        return N < SCRYPT_PARAMS.N || r < SCRYPT_PARAMS.r || p < SCRYPT_PARAMS.p;
    }
    async burnTime(password) {
        this.dummyHash ??= this.hash(randomBytes(32).toString("base64url"));
        await this.verify(password, await this.dummyHash);
    }
    async derive(password, salt, params) {
        const normalised = password.normalize("NFKC");
        const maxmem = Math.max(MAX_MEMORY, 256 * params.N * params.r);
        return scryptAsync(normalised, salt, KEY_LENGTH, { ...params, maxmem });
    }
    parse(storedHash) {
        const match = /^\$scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(storedHash);
        if (!match)
            return null;
        const [, rawN, rawR, rawP, rawSalt, rawHash] = match;
        const N = Number(rawN);
        const r = Number(rawR);
        const p = Number(rawP);
        if (!N || !r || !p || N > 2 ** 22 || r > 32 || p > 16)
            return null;
        return {
            params: { N, r, p },
            salt: Buffer.from(rawSalt ?? "", "base64url"),
            hash: Buffer.from(rawHash ?? "", "base64url"),
        };
    }
};
PasswordService = __decorate([
    Injectable()
], PasswordService);
export { PasswordService };
//# sourceMappingURL=password.service.js.map