// Contract C7 (team/contracts/widgets.md). Stand-ins from B-1.4.
// B-2.4 fills securityHeaders() (the noindex header while indexing is off, framing and cookie headers) and
// next.config.ts returns it for every path. isIndexingOn() is the one switch that Person A's search-engine code
// and B-2.4 both read; it stays false until the owner approves public launch (AP-31).
export type SecurityHeader = { key: string; value: string }

export function isIndexingOn(): boolean {
  return false
}

export function securityHeaders(): SecurityHeader[] {
  return []
}
