import { waitForDevice, type DeviceLogin } from "@tara/sdk";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";

import { api, errorText, token } from "./api";

/** The app never sees a password: the person approves the code on the website. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [login, setLogin] = useState<DeviceLogin>();
  const [error, setError] = useState("");

  async function start() {
    setError("");
    try {
      const request = await api.device.start("tara-desktop");
      setLogin(request);
      // If the browser cannot be opened, the address and code on screen still work.
      await openUrl(request.verification_uri_complete).catch(() => {});
      token.set(await waitForDevice(api, "tara-desktop", request));
      onDone();
    } catch (problem) {
      setError(errorText(problem));
      setLogin(undefined);
    }
  }

  return (
    <>
      <h1>Tara</h1>
      {login ? (
        <>
          <p>Approve the sign-in in your browser. It must show this code:</p>
          <p className="code">{login.user_code}</p>
          <p>If no page opened, go to {login.verification_uri}</p>
        </>
      ) : (
        <button onClick={start}>Sign in</button>
      )}
      {error ? <p role="alert" className="error">{error}</p> : null}
    </>
  );
}
