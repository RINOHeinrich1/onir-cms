"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { requestRegisteredLogout } from "@/lib/registered-account-logout";
import { RegisteredProfileControl } from "./RegisteredProfile";
import { RegisteredSecurityControl } from "./RegisteredSecurity";

const LOGOUT_SIGNAL = "onir:app-user-logout";

const LogoutContext = createContext<(() => Promise<void>) | null>(null);

export function useRegisteredLogout(): (() => Promise<void>) | null {
  return useContext(LogoutContext);
}

/**
 * Le runtime privé est démonté dès la demande de déconnexion et n'est jamais
 * remonté après une erreur. La réponse serveur est seule habilitée à confirmer
 * la révocation. Un rechargement complet reconstruit ensuite le contexte public,
 * y compris les champs d'inscription et toutes les ressources eager.
 */
export function RegisteredLogoutBoundary({
  children,
  endpoint = "/api/app-auth/logout",
  showControl = false,
  profileToken,
}: {
  children: ReactNode;
  endpoint?: string;
  showControl?: boolean;
  profileToken?: string;
}) {
  const [status, setStatus] = useState<"idle" | "pending" | "error">("idle");
  const inFlight = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    // Le cache de navigation ne doit pas restaurer une vue privée après logout.
    const hide = () => {
      if (root.current !== null) root.current.style.display = "none";
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LOGOUT_SIGNAL) return;
      hide();
      window.location.reload();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("storage", onStorage);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const logout = useCallback((): Promise<void> => {
    if (!mounted.current) return Promise.reject(new Error("Déconnexion indisponible"));
    if (inFlight.current !== null) return inFlight.current;
    setStatus("pending");
    const pending = requestRegisteredLogout(endpoint)
      .then(() => {
        if (!mounted.current) return;
        try {
          window.localStorage.setItem(LOGOUT_SIGNAL, String(Date.now()));
        } catch {
          // Le stockage peut être bloqué ; la session serveur est néanmoins révoquée.
        }
        window.location.reload();
      })
      .catch((error: unknown) => {
        if (mounted.current) setStatus("error");
        inFlight.current = null;
        throw error;
      });
    inFlight.current = pending;
    return pending;
  }, [endpoint]);

  return (
    <div className="registered-account-boundary" ref={root}>
      {status === "idle" ? (
        <LogoutContext.Provider value={logout}>
          {showControl ? <RegisteredLogoutButton logout={logout} /> : null}
          {showControl && profileToken !== undefined ? (
            <RegisteredProfileControl token={profileToken} />
          ) : null}
          {showControl && profileToken !== undefined ? (
            <RegisteredSecurityControl token={profileToken} reauthenticate={logout} />
          ) : null}
          {children}
        </LogoutContext.Provider>
      ) : (
        <section className="chat-gate">
          {status === "pending" ? (
            <p role="status">Déconnexion en cours…</p>
          ) : (
            <div className="card">
              <p role="alert">
                La déconnexion n’a pas été confirmée. Vos données sont masquées. Réessayez.
              </p>
              <RegisteredLogoutButton logout={logout} retry />
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function RegisteredLogoutButton({
  logout,
  retry = false,
}: {
  logout: () => Promise<void>;
  retry?: boolean;
}) {
  return (
    <div className="registered-account-controls">
      <button
        type="button"
        className="btn ghost small"
        onClick={() => void logout().catch(() => undefined)}
      >
        {retry ? "Réessayer la déconnexion" : "Se déconnecter"}
      </button>
    </div>
  );
}
