import KavachCore from "../../modules/kavach-core";

describe("KavachCore Phase 2 safe session bridge", () => {
  it("returns safe session status without exposing access or refresh tokens", () => {
    const status = KavachCore.getSessionStatus();
    expect(status.authenticated).toBe(false);
    expect("accessToken" in status).toBe(false);
    expect("refreshToken" in status).toBe(false);
    expect(typeof status.serverClockSkewMs).toBe("number");
    expect(typeof status.pendingOutboxCount).toBe("number");
  });
});
