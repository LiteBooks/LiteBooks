import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { api } from "../api";
import { BrandMark } from "../components/Common";
import { useApp } from "../context";
import { easeOut } from "@/lib/motion";
import { BackgroundBeams, Button, Callout, Field, GridBackground, Input } from "@/components/ui";

export default function LoginPage() {
  const { session, refreshSession } = useApp();
  const navigate = useNavigate();
  const [values, setValues] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { document.title = "Sign in · LiteBooks"; if (session?.authenticated) navigate("/"); }, [session?.authenticated]);
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("/api/auth/login/", { method: "POST", body: values });
      await refreshSession();
      navigate("/");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-background p-4">
      <GridBackground className="opacity-60" />
      <BackgroundBeams />
      <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 h-[420px] w-[620px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/10 blur-3xl" />
      <motion.div initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.5, ease: easeOut }} className="relative w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center text-center">
          <motion.div initial={{ rotate: -8, scale: 0.8 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.1 }}><BrandMark size={52} /></motion.div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1 text-sm text-muted-foreground">Sign in to your LiteBooks workspace.</p>
        </div>
        <form onSubmit={submit} className="rounded-2xl border border-border bg-surface/80 p-6 shadow-lg backdrop-blur-xl">
          <div className="space-y-4">
            {error && <Callout tone="danger">{error}</Callout>}
            <Field label="Username"><Input required autoFocus autoComplete="username" value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })} /></Field>
            <Field label="Password"><Input required type="password" autoComplete="current-password" value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} /></Field>
            <Button type="submit" variant="primary" size="lg" className="group w-full" loading={saving}>
              Sign in
              {!saving && <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />}
            </Button>
          </div>
        </form>
        <p className="mt-6 text-center text-xs text-subtle-foreground">Business books, kept close.</p>
      </motion.div>
    </div>
  );
}
