/** The product API: sign-in and booking. Browsers use their cookie; every other app passes a token. */
import { TaraError } from "./index";

export type User = { id: string; name: string; email: string; image: string | null };
export type BookingPageInput = {
  handle: string;
  enabled: boolean;
  title: string;
  note: string;
  timezone: string;
  hours: { day: number; start: string; end: string }[];
  lengths: number[];
  bufferMinutes: number;
  noticeHours: number;
  daysAhead: number;
};
export type BookingPage = BookingPageInput;
export type BookingHost = { name: string; image: string | null; handle: string; title: string; note: string; lengths: number[]; timezone: string };
export type Booking = { id: string; title: string; note: string; startsAt: string; endsAt: string; role: "host" | "guest" };
export type DeviceClient = "tara-cli" | "tara-desktop" | "tara-mobile" | "taralab";
export type DeviceLogin = { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string; expires_in: number; interval: number };

export type TaraApiOptions = {
  /** Empty for the website itself. */
  baseUrl: string;
  token?: () => string | null;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

type Failure = { error?: string; error_description?: string; message?: string; errors?: Record<string, string[]> } | null;

export function createTaraApi({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraApiOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function raw(path: string, method = "GET", body?: unknown) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    const current = token?.();
    if (current) headers.authorization = `Bearer ${current}`;
    const response = await send(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { response, body: (await response.json().catch(() => null)) as unknown };
  }

  async function request<T>(path: string, method?: string, input?: unknown): Promise<T> {
    const { response, body } = await raw(path, method, input);
    if (!response.ok) {
      const failure = body as Failure;
      const field = Object.entries(failure?.errors ?? {})[0];
      const message = field ? `${field[0]}: ${field[1][0]}` : (failure?.error_description ?? failure?.message ?? failure?.error);
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return body as T;
  }

  const hostPath = (handle: string) => `/v1/booking/pages/${encodeURIComponent(handle)}`;

  return {
    me: async () => (await request<{ user: User }>("/v1/me")).user,
    /** The ten-minute token the core accepts, for the signed-in person. */
    coreToken: async () => (await request<{ token: string }>("/api/auth/token")).token,
    avatar: {
      /** Sets the profile picture (JPEG, PNG, WebP or GIF, up to 1 MB). Returns its address, which is now the person's `image`. */
      set: async (picture: Blob) => {
        const headers: Record<string, string> = { "content-type": picture.type };
        const current = token?.();
        if (current) headers.authorization = `Bearer ${current}`;
        const response = await send(`${base}/v1/me/avatar`, { method: "POST", headers, body: picture });
        const body = (await response.json().catch(() => null)) as { image?: string; error?: string } | null;
        if (!response.ok || !body?.image) throw new TaraError(response.status, body?.error ?? "The upload failed. Try again.");
        return body.image;
      },
      remove: () => request<{ ok: true }>("/v1/me/avatar", "DELETE"),
    },
    uploads: {
      /** Sends a JPEG, PNG, WebP or GIF of up to 1 MB. The key goes with the chat message. */
      add: async (picture: Blob) => {
        const headers: Record<string, string> = { "content-type": picture.type };
        const current = token?.();
        if (current) headers.authorization = `Bearer ${current}`;
        const response = await send(`${base}/v1/uploads`, { method: "POST", headers, body: picture });
        const body = (await response.json().catch(() => null)) as { key?: string; error?: string } | null;
        if (!response.ok || !body?.key) throw new TaraError(response.status, body?.error ?? "The upload failed. Try again.");
        return body.key;
      },
      /** Where an uploaded file is served back from, on the same address. */
      url: (key: string) => `${base}/v1/attachments/${key.split("/").map(encodeURIComponent).join("/")}`,
    },
    auth: {
      /** Returns the Google address to send the browser to. */
      // `oauthQuery` is set when another agent sent the person here: sign-in then carries on to its consent page.
      google: async (callbackURL: string, oauthQuery?: string) => (await request<{ url: string }>("/api/auth/sign-in/social", "POST", { provider: "google", callbackURL, oauth_query: oauthQuery })).url,
      signOut: () => request<unknown>("/api/auth/sign-out", "POST", {}),
    },
    device: {
      start: (client: DeviceClient) => request<DeviceLogin>("/api/auth/device/code", "POST", { client_id: client }),
      /** Asks once whether the person approved. */
      async poll(client: DeviceClient, deviceCode: string): Promise<{ token: string } | { slowDown: boolean }> {
        const { response, body } = await raw("/api/auth/device/token", "POST", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: deviceCode, client_id: client });
        if (response.ok) return { token: (body as { access_token: string }).access_token };
        const code = (body as Failure)?.error;
        if (code === "authorization_pending" || code === "slow_down") return { slowDown: code === "slow_down" };
        throw new TaraError(response.status, (body as Failure)?.error_description ?? "Sign-in failed");
      },
      /** Browser side: look the code up (this ties it to the signed-in person), then approve or deny. */
      lookup: (userCode: string) => request<{ status: string }>(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`),
      approve: (userCode: string) => request<unknown>("/api/auth/device/approve", "POST", { userCode }),
      deny: (userCode: string) => request<unknown>("/api/auth/device/deny", "POST", { userCode }),
    },
    booking: {
      page: async () => (await request<{ page: BookingPage | null }>("/v1/booking/page")).page,
      savePage: async (page: BookingPageInput) => (await request<{ page: BookingPage }>("/v1/booking/page", "PUT", page)).page,
      host: async (handle: string) => (await request<{ host: BookingHost }>(hostPath(handle))).host,
      slots: (handle: string, minutes: number, from = new Date()) =>
        request<{ host: BookingHost; slots: string[]; until: string }>(`${hostPath(handle)}/slots?minutes=${minutes}&from=${encodeURIComponent(from.toISOString())}`),
      book: async (handle: string, input: { startsAt: string; minutes: number; note?: string }) =>
        (await request<{ booking: Booking }>(`${hostPath(handle)}/bookings`, "POST", input)).booking,
      list: async () => (await request<{ bookings: Booking[] }>("/v1/bookings")).bookings,
      cancel: (id: string) => request<{ id: string }>(`/v1/bookings/${encodeURIComponent(id)}/cancel`, "POST", {}),
    },
  };
}

export type TaraApi = ReturnType<typeof createTaraApi>;

/** Waits for the person to approve a device sign-in, then returns the token. */
export async function waitForDevice(api: TaraApi, client: DeviceClient, login: DeviceLogin): Promise<string> {
  let wait = (login.interval || 5) * 1000;
  const until = Date.now() + login.expires_in * 1000;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const result = await api.device.poll(client, login.device_code);
    if ("token" in result) return result.token;
    if (result.slowDown) wait += 5000;
  }
  throw new TaraError(408, "The sign-in code expired. Start again.");
}
