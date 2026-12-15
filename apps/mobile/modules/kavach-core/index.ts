import { requireOptionalNativeModule } from "expo-modules-core";

export interface KavachCoreStatus {
  moduleName: string;
  version: string;
  elapsedRealtimeMs: number;
  jsEngineRequiredForSafety: boolean;
}

interface KavachCoreNativeModule {
  getCoreStatus(): KavachCoreStatus;
}

const nativeModule = requireOptionalNativeModule<KavachCoreNativeModule>("KavachCore");

const KavachCore = {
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
