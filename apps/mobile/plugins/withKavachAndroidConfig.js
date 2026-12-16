const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties
} = require("expo/config-plugins");

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

const DATA_EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" />
    <exclude domain="file" />
    <exclude domain="database" />
    <exclude domain="sharedpref" />
    <exclude domain="external" />
  </device-transfer>
</data-extraction-rules>
`;

const BACKUP_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="root" path="." />
  <exclude domain="file" path="." />
  <exclude domain="database" path="." />
  <exclude domain="sharedpref" path="." />
  <exclude domain="external" path="." />
</full-backup-content>
`;

const ABI_SPLITS_BLOCK = `
    // KAVACH per-ABI release splits (P-03; no universal APK)
    splits {
        abi {
            enable true
            reset()
            include "arm64-v8a", "armeabi-v7a"
            universalApk false
        }
    }
`;

const REMOVED_DANGEROUS_PERMISSIONS = [
  "android.permission.CALL_PHONE",
  "android.permission.CAMERA",
  "android.permission.READ_CONTACTS",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.READ_SMS",
  "android.permission.RECORD_AUDIO",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.WRITE_EXTERNAL_STORAGE"
];

function withKavachAndroidConfig(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!manifest.$["xmlns:tools"]) {
      manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    }
    const existingPerms = manifest["uses-permission"] ?? [];
    const filteredPerms = existingPerms.filter(
      (item) => !REMOVED_DANGEROUS_PERMISSIONS.includes(item.$?.["android:name"])
    );
    for (const permName of REMOVED_DANGEROUS_PERMISSIONS) {
      filteredPerms.push({
        $: { "android:name": permName, "tools:node": "remove" }
      });
    }
    manifest["uses-permission"] = filteredPerms;

    const app = manifest.application?.[0];
    if (app && app.$) {
      delete app.$["android:debuggable"];
      app.$["android:allowBackup"] = "false";
      app.$["android:usesCleartextTraffic"] = "false";
      app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
      app.$["android:dataExtractionRules"] = "@xml/data_extraction_rules";
      app.$["android:fullBackupContent"] = "@xml/backup_rules";
    }
    return mod;
  });

  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const xmlDir = path.join(mod.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, "network_security_config.xml"),
        NETWORK_SECURITY_CONFIG_XML
      );
      fs.writeFileSync(path.join(xmlDir, "data_extraction_rules.xml"), DATA_EXTRACTION_RULES_XML);
      fs.writeFileSync(path.join(xmlDir, "backup_rules.xml"), BACKUP_RULES_XML);

      const proguardPath = path.join(mod.modRequest.platformProjectRoot, "app/proguard-rules.pro");
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, "utf8");
        const keepMarker = "# KAVACH & Expo Modules R8 keep rules";
        if (!current.includes(keepMarker)) {
          fs.writeFileSync(
            proguardPath,
            `${current.trimEnd()}\n\n${keepMarker}\n-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod\n-keep class * implements com.facebook.react.turbomodule.core.interfaces.TurboModule { *; }\n-keep class * implements com.facebook.react.bridge.NativeModule { *; }\n-keep @com.facebook.proguard.annotations.DoNotStrip class * { *; }\n-keepclassmembers class * {\n    @com.facebook.proguard.annotations.DoNotStrip *;\n    @com.facebook.react.bridge.ReactMethod <methods>;\n}\n-keep class com.kavach.core.** { *; }\n-keep class expo.modules.** { *; }\n-keepclassmembers class * extends expo.modules.kotlin.modules.Module { *; }\n`
          );
        }
      }
      return mod;
    }
  ]);

  config = withGradleProperties(config, (mod) => {
    const overrides = {
      reactNativeArchitectures: "armeabi-v7a,arm64-v8a",
      "android.enableMinifyInReleaseBuilds": "true",
      "android.enableShrinkResourcesInReleaseBuilds": "true",
      hermesEnabled: "true",
      newArchEnabled: "true"
    };
    for (const [key, value] of Object.entries(overrides)) {
      const existing = mod.modResults.find((item) => item.type === "property" && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        mod.modResults.push({ type: "property", key, value });
      }
    }
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    if (!contents.includes("resConfigs")) {
      contents = contents.replace(
        /versionName\s+"[^"]+"/,
        (match) => `${match}\n        resConfigs "en", "hi"`
      );
    }

    if (!contents.includes("KAVACH per-ABI release splits")) {
      contents = contents.replace(/android\s*\{/, `android {\n${ABI_SPLITS_BLOCK}`);
    }

    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

module.exports = withKavachAndroidConfig;
