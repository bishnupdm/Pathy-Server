export function requestPath(request) {
    const [path] = request.originalUrl.split("?");
    return path ?? request.path;
}
//# sourceMappingURL=request-path.js.map