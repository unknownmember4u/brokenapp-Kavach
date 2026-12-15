import { requireOptionalNativeModule } from "expo-modules-core";

export interface KavachPingResult {
  ok: boolean;
  pong: string;
  version: string;
  elapsedRealtimeMs: number;
}

export interface KavachCoreStatus {
  moduleName: string;
  version: string;
  elapsedRealtimeMs: number;
  jsEngineRequiredForSafety: boolean;
}

interface KavachCoreNativeModule {
  ping(): KavachPingResult;
  getCoreStatus(): KavachCoreStatus;
}

const nativeModule = requireOptionalNativeModule<KavachCoreNativeModule>("KavachCore");

const KavachCore = {
  ping(): KavachPingResult {
    if (nativeModule) {
      return nativeModule.ping();
    }
    return {
      ok: false,
      pong: "kavach-core-unavailable",
      version: "0.1.0",
      elapsedRealtimeMs: 0
    };
  },
  getCoreStatus(): KavachCoreStatus {
    if (nativeModule) {
      return nativeModule.getCoreStatus();
    }
    return {
      moduleName: "kavach-core-unavailable",
      version: "0.1.0",
      elapsedRealtimeMs: 0,
      jsEngineRequiredForSafety: false
    };
  }
};

export default KavachCore;
