import { TaraError, type User } from "@tara/sdk";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { api, errorText, token } from "./api";
import { Bookings } from "./bookings";
import { SignIn } from "./sign-in";

function App() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    if (!token.get()) return setUser(null);
    api.me().then(setUser, (problem) => {
      if (problem instanceof TaraError && problem.status === 401) {
        token.clear();
        setUser(null);
      } else setError(errorText(problem));
    });
  }, []);
  useEffect(load, [load]);

  async function signOut() {
    await api.auth.signOut().catch(() => {});
    token.clear();
    setUser(null);
  }

  if (error) return <main><p role="alert" className="error">Cannot reach Tara: {error}</p><button onClick={load}>Try again</button></main>;
  if (user === undefined) return <main>Loading…</main>;
  return <main>{user ? <Bookings user={user} onSignOut={signOut} /> : <SignIn onDone={load} />}</main>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
