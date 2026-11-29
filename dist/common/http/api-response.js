export class ApiPayload {
    data;
    meta;
    constructor(data, meta) {
        this.data = data;
        this.meta = meta;
    }
}
export function withMeta(data, meta) {
    return new ApiPayload(data, meta);
}
//# sourceMappingURL=api-response.js.map