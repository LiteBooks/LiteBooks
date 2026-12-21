import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";

const AppContext = createContext(null);

// notify("Saved.") shows a toast; severity: success | error | warning | info.
function notify(message, severity = "success") {
  const show = { success: toast.success, error: toast.error, warning: toast.warning, info: toast.info }[severity] || toast;
  show(message);
}

export function AppProvider({ children }) {
  const [session, setSession] = useState(null);
  const [options, setOptions] = useState(null);

  const refreshSession = async () => {
    const data = await api("/api/auth/session/");
    setSession(data);
    return data;
  };

  const refreshOptions = async () => {
    const data = await api("/api/options/");
    setOptions(data);
    return data;
  };

  useEffect(() => { refreshSession().catch((error) => setSession({ authenticated: false, error: error.message })); }, []);
  useEffect(() => {
    if (session?.authenticated) refreshOptions().catch((error) => notify(error.message, "error"));
    else setOptions(null);
  }, [session?.authenticated]);

  const value = useMemo(() => ({ session, options, refreshSession, refreshOptions, notify }), [session, options]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  return useContext(AppContext);
}
