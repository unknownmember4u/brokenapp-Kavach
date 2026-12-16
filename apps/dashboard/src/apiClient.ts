import {
  classifyHorizontalAccuracy,
  type JourneySummary,
  type LocationRecord,
  type TrustedContactSummary,
  type UserRole
} from "@kavach/shared-types";

export interface DashboardSession {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  userId: string;
  role: UserRole;
  deviceId: string | null;
}

export interface LatestLocationView extends LocationRecord {
  receivedAt: string;
  isStale: boolean;
}

export interface ApiErrorResponse {
  error?: {
    code?: string;
    message?: string;
  };
}

export class DashboardApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "DashboardApiError";
  }
}

export function parsePairingInput(
  rawInput: string,
  explicitInvitationId?: string
): { invitationId: string; invitationCode: string } {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith("kavach://")) {
    const parsed = new URL(trimmed);
    const id = parsed.searchParams.get("id") ?? "";
    const secret = parsed.searchParams.get("secret") ?? "";
    if (!id || !secret) {
      throw new Error("Invalid KAVACH QR pairing payload");
    }
    return { invitationId: id, invitationCode: secret };
  }

  const id = explicitInvitationId?.trim() ?? "";
  if (!id || !trimmed) {
    throw new Error("Both Invitation ID and Pairing Code are required");
  }
  return { invitationId: id, invitationCode: trimmed };
}

export function formatLocationSummary(loc: LatestLocationView): {
  coordsText: string;
  accuracyLabel: string;
  ageSeconds: number;
} {
  const ageSeconds = Math.max(0, Math.round((Date.now() - Date.parse(loc.recordedAt)) / 1000));
  const accuracyClass = classifyHorizontalAccuracy(loc.accuracy);
  return {
    coordsText: `${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}`,
    accuracyLabel: `${accuracyClass} (±${Math.round(loc.accuracy)}m)`,
    ageSeconds
  };
}

/**
 * In-memory authenticated client for the Trusted Contact dashboard.
 * Never persists access/refresh tokens or location responses to CacheStorage.
 */
export class KavachDashboardClient {
  private session: DashboardSession | null = null;
  private refreshPromise: Promise<DashboardSession> | null = null;

  constructor(
    private readonly baseUrl = "",
    private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = typeof window !==
    "undefined"
      ? window.localStorage
      : null
  ) {}

  getSession(): DashboardSession | null {
    return this.session ? { ...this.session } : null;
  }

  private getStoredDeviceId(): string | undefined {
    try {
      const val = this.storage?.getItem("kavach_web_device_id");
      return val && val.length > 0 ? val : undefined;
    } catch {
      return undefined;
    }
  }

  private saveStoredDeviceId(deviceId: string): void {
    try {
      this.storage?.setItem("kavach_web_device_id", deviceId);
    } catch {
      // Ignore restricted storage contexts
    }
  }

  async login(phoneNumber: string, password: string): Promise<DashboardSession> {
    const knownDeviceId = this.getStoredDeviceId();
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        phoneNumber: phoneNumber.trim(),
        password,
        ...(knownDeviceId ? { deviceId: knownDeviceId } : {})
      })
    });

    const data = await this.parseJsonOrThrow<{
      accessToken: string;
      refreshToken: string;
      expiresInSeconds: number;
      userId: string;
      role: UserRole;
      deviceId: string | null;
    }>(res);

    this.session = {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresAtMs: Date.now() + data.expiresInSeconds * 1000,
      userId: data.userId,
      role: data.role,
      deviceId: data.deviceId
    };

    if (!this.session.deviceId) {
      const device = await this.authorizedFetch<{ id: string }>("/api/v1/devices/register", {
        method: "POST",
        body: JSON.stringify({
          deviceName: "KAVACH Web Dashboard",
          platform: "web"
        })
      });
      this.session.deviceId = device.id;
      this.saveStoredDeviceId(device.id);
    }

    return { ...this.session };
  }

  async refresh(): Promise<DashboardSession> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    const active = this.session;
    if (!active || !active.deviceId) {
      throw new DashboardApiError(401, "UNAUTHORIZED", "No refreshable device session");
    }

    this.refreshPromise = (async () => {
      const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          refreshToken: active.refreshToken,
          deviceId: active.deviceId
        })
      });
      const data = await this.parseJsonOrThrow<{
        accessToken: string;
        refreshToken: string;
        expiresInSeconds: number;
        userId: string;
        role: UserRole;
        deviceId: string | null;
      }>(res);

      this.session = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAtMs: Date.now() + data.expiresInSeconds * 1000,
        userId: data.userId,
        role: data.role,
        deviceId: data.deviceId
      };
      return { ...this.session };
    })();

    try {
      return await this.refreshPromise;
    } catch (err) {
      this.session = null;
      throw err;
    } finally {
      this.refreshPromise = null;
    }
  }

  async logout(): Promise<void> {
    const active = this.session;
    this.session = null;
    if (!active) return;

    await this.fetchImpl(`${this.baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${active.accessToken}`
      },
      cache: "no-store",
      body: JSON.stringify({ refreshToken: active.refreshToken })
    }).catch(() => {});
  }

  async acceptPairing(
    invitationId: string,
    invitationCode: string
  ): Promise<TrustedContactSummary> {
    return this.authorizedFetch<TrustedContactSummary>(
      `/api/v1/contacts/invitations/${encodeURIComponent(invitationId)}/accept`,
      {
        method: "POST",
        body: JSON.stringify({ invitationCode })
      }
    );
  }

  async listContacts(): Promise<TrustedContactSummary[]> {
    const res = await this.authorizedFetch<{ contacts: TrustedContactSummary[] }>(
      "/api/v1/contacts",
      { method: "GET" }
    );
    return res.contacts;
  }

  async revokeContact(contactId: string): Promise<void> {
    await this.authorizedFetch<{ ok: true }>(`/api/v1/contacts/${encodeURIComponent(contactId)}`, {
      method: "DELETE"
    });
  }

  async getLatestLocation(subjectUserId?: string): Promise<LatestLocationView> {
    const query = subjectUserId ? `?subjectUserId=${encodeURIComponent(subjectUserId)}` : "";
    return this.authorizedFetch<LatestLocationView>(`/api/v1/locations/latest${query}`, {
      method: "GET"
    });
  }

  async getActiveJourney(subjectUserId?: string): Promise<JourneySummary | null> {
    const query = subjectUserId ? `?subjectUserId=${encodeURIComponent(subjectUserId)}` : "";
    try {
      return await this.authorizedFetch<JourneySummary>(`/api/v1/journeys/active${query}`, {
        method: "GET"
      });
    } catch (err) {
      if (err instanceof DashboardApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  async authorizedFetch<T>(path: string, init: RequestInit): Promise<T> {
    const active = this.session;
    if (!active) {
      throw new DashboardApiError(401, "UNAUTHORIZED", "Not authenticated");
    }

    const doRequest = (token: string) =>
      this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        cache: "no-store",
        headers: {
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers ?? {}),
          Authorization: `Bearer ${token}`
        }
      });

    let res = await doRequest(active.accessToken);
    if (res.status === 401 && active.deviceId) {
      const renewed = await this.refresh();
      res = await doRequest(renewed.accessToken);
    }

    return this.parseJsonOrThrow<T>(res);
  }

  private async parseJsonOrThrow<T>(res: Response): Promise<T> {
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) {
      const errBody = json as ApiErrorResponse;
      throw new DashboardApiError(
        res.status,
        errBody.error?.code ?? "INTERNAL_ERROR",
        errBody.error?.message ?? `Request failed with status ${res.status}`
      );
    }
    return json as T;
  }
}
