import { randomBytes } from "node:crypto";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const GROUPS = 4;
const GROUP_LENGTH = 4;
const UNBIASED_CEILING = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
export function generateTemporaryPassword() {
    const groups = [];
    for (let group = 0; group < GROUPS; group += 1) {
        let text = "";
        while (text.length < GROUP_LENGTH) {
            for (const byte of randomBytes(GROUP_LENGTH * 2)) {
                if (byte >= UNBIASED_CEILING)
                    continue;
                text += ALPHABET[byte % ALPHABET.length];
                if (text.length === GROUP_LENGTH)
                    break;
            }
        }
        groups.push(text);
    }
    return groups.join("-");
}
//# sourceMappingURL=temporary-password.js.map