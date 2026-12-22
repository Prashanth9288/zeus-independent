// A-2.7: the largest picture the photo screen sends, shared by the screen and the endpoint. The upload service accepts
// 20 MB, but every request passes the request guard (src/proxy.ts), and Next.js keeps only the first 10 MB of a body
// that passes it, so a bigger upload would arrive cut off. 9 MB leaves room for the rest of the form. Raising it needs
// Next's proxyClientMaxBodySize raised first (next.config.ts).
export const MAX_UPLOAD_BYTES = 9 * 1024 * 1024
export const MAX_UPLOAD_TEXT = '9 MB'
