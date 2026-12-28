export interface Zone { id: string; code: string; name: string; kind: string; accessible: boolean; capacity: number; remaining: number; status: string }
export interface Station { id: string; code: string; name: string; district: string; zones: Zone[] }
export interface StationsResponse { serverTime: string; stations: Station[] }
export interface User { username: string; displayName: string; role: string; stationIds: string[] }
export interface ActiveHold { holdId: string; zoneId: string; stationId: string; visitorName: string; quantity: number; status: string; createdAt: string; expiresAt: string; waitlistId: string | null }
export interface WaitlistItem { waitlistId: string; zoneId: string; stationId: string; visitorName: string; quantity: number; seq: number; status: string; createdAt: string; promotedHoldId: string | null }
export interface ActiveVisit { visitId: string; zoneId: string; stationId: string; visitorName: string; quantity: number; kind: string; createdAt: string; holdId: string | null }
export interface Conflict { conflictId: string; holdId: string; zoneId: string; stationId: string; visitorName: string; quantity: number; reason: string; attemptedAt: string; staffUsername: string; resolved: boolean }
export interface NotificationItem { eventId: string; type: string; waitlistId: string; holdId: string; zoneId: string; stationId: string; createdAt: string }
export interface BoardResponse { serverTime: string; stations: Station[]; activeHolds: ActiveHold[]; waitlist: WaitlistItem[]; activeVisits: ActiveVisit[]; conflicts: Conflict[]; notifications: NotificationItem[] }
export interface AuditEntry { seq: number; eventId: string; type: string; at: string; actor: { kind: string; name: string }; stationId: string; zoneId: string | null; payload: Record<string, unknown>; prevHash: string; hash: string }
export interface VisitorRecord { kind: 'hold' | 'waitlist'; id: string; token: string; zoneId: string; visitorName: string; quantity: number; createdAt: string; status?: string; expiresAt?: string | null; position?: number | null; hold?: { holdId: string; status: string; expiresAt: string } | null }
export interface OutboxItem { id: string; kind: 'hold' | 'checkin'; body: Record<string, unknown>; idempotencyKey: string; createdAt: number; label: string; status: 'pending'; actor?: string }
