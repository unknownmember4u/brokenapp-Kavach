import { PermissionsAndroid, Platform } from "react-native";

export interface PermissionStepResult {
  granted: boolean;
  status: string;
  guidance: string;
}

export async function requestForegroundLocationPermission(): Promise<PermissionStepResult> {
  if (Platform.OS !== "android") {
    return { granted: false, status: "unsupported", guidance: "Android-only permission" };
  }

  const results = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
  ]);

  const fine = results[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const coarse = results[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION];
  const granted =
    fine === PermissionsAndroid.RESULTS.GRANTED || coarse === PermissionsAndroid.RESULTS.GRANTED;

  return {
    granted,
    status: String(fine ?? coarse ?? "denied"),
    guidance: granted
      ? fine === PermissionsAndroid.RESULTS.GRANTED
        ? "Precise foreground location granted."
        : "Approximate location only; enable Precise location in App Settings for high accuracy."
      : "Location denied. KAVACH cannot acquire fixes until location permission is granted in App Settings."
  };
}

export async function requestBackgroundLocationPermission(): Promise<PermissionStepResult> {
  if (Platform.OS !== "android") {
    return { granted: false, status: "unsupported", guidance: "Android-only permission" };
  }

  const fgGranted = await PermissionsAndroid.check(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
  );
  if (!fgGranted) {
    return {
      granted: false,
      status: "foreground_required",
      guidance: "Grant foreground location first before requesting background location."
    };
  }

  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION,
    {
      title: "Background Location for Safety",
      message:
        "Choose 'Allow all the time' so KAVACH's native safety service can continue monitoring when the screen is off or after reboot.",
      buttonPositive: "Continue",
      buttonNegative: "Not Now"
    }
  );

  const granted = result === PermissionsAndroid.RESULTS.GRANTED;
  return {
    granted,
    status: result,
    guidance: granted
      ? "Background location granted ('Allow all the time')."
      : "Background location denied. Sharing will run only while foregrounded or while a foreground-started service survives OS limits."
  };
}

export async function requestSmsAndSimPermissions(): Promise<PermissionStepResult> {
  if (Platform.OS !== "android") {
    return { granted: false, status: "unsupported", guidance: "Android-only permission" };
  }
  const rationale = {
    title: "SMS fallback for KAVACH",
    message:
      "Allow SMS only if you want KAVACH to send consent-based journey updates to your configured trusted contact.",
    buttonPositive: "Allow",
    buttonNegative: "Not Now"
  };
  const smsResult = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.SEND_SMS,
    rationale
  );
  const phoneStatePermission = PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE;
  const phoneStateResult = phoneStatePermission
    ? await PermissionsAndroid.request(phoneStatePermission, {
        ...rationale,
        title: "SIM selection for KAVACH",
        message:
          "Allow SIM status access so KAVACH can select the configured SIM on dual-SIM devices. KAVACH does not read call history or messages."
      })
    : PermissionsAndroid.RESULTS.GRANTED;
  const smsGranted = smsResult === PermissionsAndroid.RESULTS.GRANTED;
  const phoneStateGranted = phoneStateResult === PermissionsAndroid.RESULTS.GRANTED;
  return {
    granted: smsGranted,
    status: smsGranted
      ? phoneStateGranted
        ? "granted"
        : "sms_granted_sim_status_limited"
      : "denied",
    guidance: smsGranted
      ? phoneStateGranted
        ? "SMS permission granted. Carrier send and delivery reports remain subject to SIM/network support."
        : "SMS permission granted, but dual-SIM discovery is limited. Select a SIM in system settings or retry permission."
      : "SMS permission denied. Messages remain queued and KAVACH will not claim they were sent."
  };
}

export async function requestNotificationPermission(): Promise<PermissionStepResult> {
  if (Platform.OS !== "android") {
    return { granted: false, status: "unsupported", guidance: "Android-only permission" };
  }

  const apiLevel =
    typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
  if (apiLevel < 33) {
    return {
      granted: true,
      status: "granted_by_os",
      guidance: "Notifications are enabled at install time on Android 10–12."
    };
  }

  const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  if (!perm) {
    return {
      granted: false,
      status: "unavailable",
      guidance: "Enable notifications in App Settings."
    };
  }

  const result = await PermissionsAndroid.request(perm);
  const granted = result === PermissionsAndroid.RESULTS.GRANTED;
  return {
    granted,
    status: result,
    guidance: granted
      ? "Notification permission granted for persistent tracking indicator."
      : "Notification permission denied. Persistent indicator visibility is degraded on Android 13+."
  };
}
