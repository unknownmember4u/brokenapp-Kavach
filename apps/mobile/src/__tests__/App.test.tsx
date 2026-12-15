import renderer, { act, type ReactTestRenderer } from "react-test-renderer";
import KavachCore from "../../modules/kavach-core";
import { App } from "../App";

jest.mock("../../modules/kavach-core", () => ({
  __esModule: true,
  default: {
    ping: jest.fn(() => ({
      ok: true,
      pong: "kavach-core",
      version: "0.1.0",
      elapsedRealtimeMs: 12345
    })),
    getCoreStatus: jest.fn(() => ({
      moduleName: "kavach-core",
      version: "0.1.0",
      elapsedRealtimeMs: 12345,
      jsEngineRequiredForSafety: false
    }))
  }
}));

describe("KAVACH mobile Phase 0 placeholder", () => {
  it("renders placeholder screen and calls KavachCore.ping()", async () => {
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(<App />);
    });

    expect(KavachCore.ping).toHaveBeenCalledTimes(1);
    const pingText = tree?.root.findByProps({ testID: "kavach-ping-output" });
    expect(pingText?.props.children.join("")).toContain("PONG · kavach-core v0.1.0");
  });
});
