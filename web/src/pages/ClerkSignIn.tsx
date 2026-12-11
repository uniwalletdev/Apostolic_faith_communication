import { ClerkProvider, SignIn, useAuth, useClerk } from "@clerk/react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorNote } from "../ui";

// Clerk sign-in, shown on the login page when the Clerk keys are set.
// Clerk checks who the person is; AFM Connect then lets them in only if a
// national admin has added their email under Staff & roles.

export default function ClerkSignIn({ publishableKey }: { publishableKey: string }) {
  return (
    <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/login"
      appearance={{
        variables: { colorPrimary: "#1F2A5C", borderRadius: "0.6rem", fontFamily: "inherit" },
        elements: { rootBox: "w-full", cardBox: "w-full max-w-none shadow-none border border-plum-100", card: "shadow-none" },
      }}>
      <Inner />
    </ClerkProvider>
  );
}

function Inner() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const clerk = useClerk();
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 12_000); return () => clearTimeout(t); }, []);
  // Coming from "Sign out" in AFM Connect: end the Clerk session too, once.
  const signedOut = useRef(new URLSearchParams(window.location.search).has("signedout"));

  useEffect(() => {
    if (!isLoaded) return;
    if (signedOut.current) {
      signedOut.current = false;
      window.history.replaceState(null, "", "/login");
      if (isSignedIn) { void clerk.signOut(); return; }
    }
    if (!isSignedIn || busy || err) return;
    setBusy(true);
    (async () => {
      try {
        const token = await getToken();
        await api("/auth/clerk", { body: { token } });
        window.location.href = "/";
      } catch (x) { setErr(x); setBusy(false); }
    })();
  }, [isLoaded, isSignedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isLoaded) return slow
    ? <p className="text-sm rounded-lg bg-gold-soft text-gold-dark p-3 text-left">Clerk sign-in didn't load. Check your connection, or use the admin sign-in below. (Admins: check <code>CLERK_PUBLISHABLE_KEY</code> in Railway.)</p>
    : <p className="text-muted text-sm py-4">Loading sign-in…</p>;
  if (isSignedIn) {
    return busy ? <p className="text-muted text-sm py-4">Signing you in…</p> : (
      <div className="flex flex-col gap-3 text-left">
        <ErrorNote error={err} />
        <button className="btn-outline" onClick={() => { setErr(null); void clerk.signOut(); }}>Use a different account</button>
      </div>
    );
  }
  return <SignIn routing="hash" />;
}
