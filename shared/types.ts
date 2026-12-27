import type { OnlineSdkVersion } from "./sdk-release.ts";
export type JsonObject = Record<string, unknown>;
// 商户本人账户快照，与 externalUserId 对应的用户余额无关。
export type MerchantAccount = {
  credit: number;
  membershipActive: boolean;
  membershipLevel:
    | "TRIAL"
    | "STANDARD"
    | "PROFESSIONAL"
    | "ADVANCED"
    | "FLAGSHIP"
    | null;
  membershipName: string | null;
  membershipExpireTime: string | null;
};
export type User = {
  id: string;
  name: string;
  externalUserId: string;
  credits: number;
};
export type Ledger = {
  id: string;
  userId: string;
  kind: string;
  delta: number;
  balance: number;
  reference: string;
  createdAt: string;
};
export type StoredResult = {
  id: string;
  userId: string;
  source: string;
  reference: string;
  submissionNo: string;
  status: string;
  payload: JsonObject;
  files: SavedFile[];
  receiptId: string;
  createdAt: string;
};
export type SavedFile = {
  id: string;
  name: string;
  contentType: string;
  bytes: number;
};
export type RequestRecord = {
  id: string;
  operation: string;
  body: JsonObject;
  response: unknown;
  status: string;
  createdAt: string;
};
export type SessionState = {
  user: User;
  users: User[];
  ledger: Ledger[];
  results: StoredResult[];
  requests: RequestRecord[];
  platformCosts?: Array<{
    eventId: string;
    kind: string;
    delta: number;
    payload: JsonObject;
    createdAt: string;
  }>;
  pendingSales?: JsonObject[];
  saleRecords?: Array<{
    settlementId: string;
    quoteId: string;
    requestId: string;
    kind: string;
    amount: number;
    status: string;
    createdAt: string;
    policy: string | null;
  }>;
  legacyReservations?: Array<{
    quoteId: string;
    requestId: string;
    amount: number;
    createdAt: string;
  }>;
  generationFailure?: { submissionNo: string; reason: string; at: string };
  eventSyncError?: string;
  eventFailures?: Array<{
    eventKey: string;
    category: string;
    reason: string;
    attempts: number;
    paused: boolean;
    nextAttemptAt: string | null;
    submissionNo?: string;
  }>;
};
export type DemoConfig = {
  quoteOnly?: boolean;
  sdkMode?: "f065-local";
  apiOrigin?: string;
  sdkScriptUrl?: string;
  sdkVersion?: OnlineSdkVersion;
  sdkDocsUrl?: string;
  apiDocsUrl?: string;
  configurationIssues?: string[];
  callbackOrigin?: string;
  apiReady: boolean;
  callbacksReady: boolean;
  sdkReady: boolean;
  missing: string[];
  hostOrigin: string;
  sdkApiOrigin: string;
};
export type ConnectionReport = {
  apiOrigin: string;
  parentOrigin: string;
  checks: Array<{
    name: string;
    status: "passed" | "failed";
    message: string;
    details?: unknown;
  }>;
};
export type MerchantEvent = {
  eventId: string;
  eventVersion: string;
  eventType: string;
  externalUserId: string;
  occurredAt: string;
  data: JsonObject;
};
