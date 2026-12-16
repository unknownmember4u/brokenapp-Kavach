import { TransformRequestManager, type StyleSpecification } from "@maplibre/maplibre-react-native";

export type MapTheme = "day" | "lowlight";

export function buildOfflineFallbackStyle(theme: MapTheme): StyleSpecification {
  const isNight = theme === "lowlight";
  return {
    version: 8,
    name: isNight ? "kavach-offline-lowlight" : "kavach-offline-day",
    sources: {},
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": isNight ? "#0f172a" : "#f1f5f9"
        }
      }
    ]
  };
}

export function resolvePrivateMapStyle(
  baseUrl: string | null,
  theme: MapTheme,
  forceOffline: boolean
): string | StyleSpecification {
  if (forceOffline || !baseUrl) {
    return buildOfflineFallbackStyle(theme);
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}/api/v1/tiles/styles/${theme}.json`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function configurePrivateTileAuth(baseUrl: string | null, authHeader: string | null): void {
  const transformId = "kavach-tile-auth";
  if (!baseUrl || !authHeader) {
    TransformRequestManager.removeHeader(transformId);
    return;
  }

  const cleanBase = baseUrl.replace(/\/+$/, "");
  TransformRequestManager.addHeader({
    id: transformId,
    match: `^${escapeRegex(cleanBase)}/api/v1/tiles/`,
    name: "Authorization",
    value: authHeader
  });
}
