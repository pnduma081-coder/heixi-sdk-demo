import { randomBytes, randomUUID } from "node:crypto";
import { AppError } from "./errors.ts";

type Pass = {
  session: string;
  user: string;
  expires: number;
  pending: boolean;
};
export class SdkWorkbench {
  readonly issuer = randomUUID();
  private passes = new Map<string, Pass>();
  // SDK handoffs above authorize only signature/approval. Operator grants are
  // issued separately and cannot be obtained by exchanging an SDK handoff.
  private operators = new Map<string, { session: string; expires: number }>();
  private pairing?: { code: string; expires: number };
  issuePairCode() {
    const code = randomBytes(32).toString("base64url");
    const expires = Date.now() + 5 * 60_000;
    this.pairing = { code, expires };
    return { code, expiresAt: new Date(expires).toISOString() };
  }
  consumePairCode(code: unknown) {
    if (
      !this.pairing ||
      this.pairing.code !== code ||
      this.pairing.expires <= Date.now()
    )
      throw new AppError(
        401,
        "配对码无效、已使用或已过期，请在商户电脑重新生成",
      );
    this.pairing = undefined;
  }
  issueOperator(session: string) {
    for (const [key, pass] of this.operators)
      if (pass.expires <= Date.now()) this.operators.delete(key);
    const token = randomBytes(32).toString("base64url");
    this.operators.set(token, { session, expires: Date.now() + 4 * 3600_000 });
    return { token, issuer: this.issuer };
  }
  operator(token: string) {
    const pass = this.operators.get(token);
    if (!pass || pass.expires <= Date.now()) {
      this.operators.delete(token);
      throw new AppError(401, "工作台未连接或授权已失效，请重新连接自己的商户");
    }
    return pass;
  }
  disconnect(token: string) {
    this.operators.delete(token);
  }
  issue(session: string, user: string) {
    for (const [key, value] of this.passes)
      if (value.expires <= Date.now()) this.passes.delete(key);
    const code = randomBytes(32).toString("base64url");
    this.passes.set(code, {
      session,
      user,
      expires: Date.now() + 60000,
      pending: true,
    });
    return { code, issuer: this.issuer };
  }
  resolve(key: string, redeem: boolean) {
    const pass = this.passes.get(key);
    if (!pass || pass.expires <= Date.now() || pass.pending !== redeem)
      throw new AppError(401, "本次工作台授权已失效，请从本机工作台重新进入");
    return pass;
  }
  redeem(code: string) {
    const pass = this.resolve(code, true);
    const token = randomBytes(32).toString("base64url");
    this.passes.delete(code);
    this.passes.set(token, {
      ...pass,
      pending: false,
      expires: Date.now() + 4 * 3600_000,
    });
    return token;
  }
  revoke(session: string) {
    for (const [key, pass] of this.passes)
      if (pass.session === session) this.passes.delete(key);
  }
}
export const workbenchEndpoints: Readonly<Record<string, string>> =
  Object.freeze({
    "/merchant-workspace/redeem": "/merchant-workspace/redeem",
    "/merchant-workspace/config": "/api/config",
    "/merchant-workspace/session": "/api/session",
    "/merchant-workspace/signature": "/api/sdk/signature",
    "/merchant-workspace/approve": "/api/sdk/approve",
  });

export const merchantWorkspaceControls = new Set([
  "/merchant-workspace/connect",
  "/merchant-workspace/pair-code",
  "/merchant-workspace/pair",
  "/merchant-workspace/activate",
  "/merchant-workspace/resume",
  "/merchant-workspace/logout",
]);
