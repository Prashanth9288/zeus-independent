// A-2.6 (AP-19, AP-41): the brands whose photos may be written to the LIVE Shopify store.
//
// One entry per owner yes under AP-41, written as the brand's handle, never a wildcard or a pattern: an entry matches a
// brand only when it is exactly equal to the brand's handle. It is empty now, so the photo writer can reach only the dev
// store. Adding an entry is a pull request of its own that the owner approves; the writer also needs the explicit --live
// flag and the live write token (SHOPIFY_LIVE_WRITE_TOKEN, which stays empty everywhere until the owner enters it for a
// live run) before it touches the live store (src/server/photos/write-guard.ts).
export const LIVE_BRAND_ALLOW_LIST: readonly string[] = []
