import {
  OfflineManager,
  type OfflinePack,
  type OfflinePackError,
  type OfflinePackStatus
} from "@maplibre/maplibre-react-native";

export const P19_DEFAULT_MAX_PACK_BYTES = 150_000_000;

export interface OfflineRegionDefinition {
  id: string;
  name: string;
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  estimatedBytes: number;
  maxPackBytes: number;
}

export const OFFLINE_REGIONS: readonly OfflineRegionDefinition[] = [
  {
    id: "india-ncr-default",
    name: "Delhi NCR (Default Home Region)",
    bounds: [76.84, 28.4, 77.55, 28.88],
    minZoom: 5,
    maxZoom: 14,
    estimatedBytes: 42_000_000,
    maxPackBytes: P19_DEFAULT_MAX_PACK_BYTES
  },
  {
    id: "india-custom-metro",
    name: "Mumbai Metro (Template Region)",
    bounds: [72.75, 18.88, 73.05, 19.32],
    minZoom: 5,
    maxZoom: 14,
    estimatedBytes: 38_000_000,
    maxPackBytes: P19_DEFAULT_MAX_PACK_BYTES
  }
];

export function validatePackSizeLimit(
  estimatedOrActualBytes: number,
  maxBytes = P19_DEFAULT_MAX_PACK_BYTES
): { allowed: boolean; reason?: string } {
  if (estimatedOrActualBytes > maxBytes) {
    return {
      allowed: false,
      reason: `Region pack (${formatMegabytes(estimatedOrActualBytes)}) exceeds P-19 limit (${formatMegabytes(maxBytes)})`
    };
  }
  return { allowed: true };
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export async function downloadOfflineRegionPack(
  region: OfflineRegionDefinition,
  mapStyleUrl: string,
  onProgress: (pack: OfflinePack, status: OfflinePackStatus) => void,
  onError: (pack: OfflinePack, err: OfflinePackError) => void,
  sizeLimitBytes = P19_DEFAULT_MAX_PACK_BYTES
): Promise<OfflinePack> {
  const check = validatePackSizeLimit(region.estimatedBytes, sizeLimitBytes);
  if (!check.allowed) {
    throw new Error(check.reason);
  }

  return OfflineManager.createPack(
    {
      mapStyle: mapStyleUrl,
      bounds: region.bounds,
      minZoom: region.minZoom,
      maxZoom: region.maxZoom,
      metadata: {
        regionId: region.id,
        name: region.name,
        maxPackBytes: sizeLimitBytes
      }
    },
    onProgress,
    onError
  );
}

export async function listOfflinePacks(): Promise<OfflinePack[]> {
  return OfflineManager.getPacks();
}

export async function deleteOfflinePack(packId: string): Promise<void> {
  await OfflineManager.deletePack(packId);
}
