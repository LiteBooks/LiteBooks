import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { CircleAlert, CircleCheck, Download, ExternalLink, RefreshCw } from "lucide-react";
import { api } from "../api";
import { ErrorState, formatDate, plural } from "../components/Common";
import { useApp } from "../context";
import {
  Badge, Button, Callout, Card, CardContent, CardFooter, CardHeader, ConfirmDialog, DescriptionList, Page, Skeleton, Spinner,
} from "@/components/ui";

const POLL_INTERVAL = 2000;
const RESTART_GRACE_MS = 5 * 60 * 1000;

const STEP_LABELS = {
  queued: "Queued",
  backup: "Backing up the database",
  pull: "Downloading the new version",
  apply: "Restarting LiteBooks",
  verify: "Verifying the new version",
  done: "Done",
};

const PAGE = { title: "Software update", description: "Install new versions of LiteBooks.", width: "medium" };

/** A commit SHA or version identifier, in regular text with tabular figures. */
function Sha({ children }) {
  return <span className="num text-muted-foreground">{children}</span>;
}

function CardTitle({ icon: Icon, iconClass, children }) {
  return <span className="flex items-center gap-2">{Icon && <Icon className={iconClass || "size-4"} />}{children}</span>;
}

function LogBlock({ text }) {
  const boxRef = useRef(null);
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [text]);
  if (!text) return null;
  return (
    <div ref={boxRef} className="mt-4 max-h-80 overflow-auto rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground">
      {text}
    </div>
  );
}

function ProgressBar() {
  return (
    <div className="h-1 overflow-hidden rounded-full bg-accent" role="progressbar" aria-label="Update in progress">
      <motion.div className="h-full w-1/3 rounded-full bg-primary" initial={{ x: "-100%" }} animate={{ x: "300%" }} transition={{ repeat: Infinity, duration: 1.4, ease: "easeInOut" }} />
    </div>
  );
}

function VersionCard({ current, state }) {
  return (
    <Card>
      <CardHeader title="Installed version" />
      <CardContent>
        <DescriptionList
          columns={2}
          items={[
            ["Version", <>LiteBooks {current.version} <Sha>{current.short_sha}</Sha></>],
            current.built_at && current.built_at !== "unknown" && ["Built", formatDate(current.built_at, { dateStyle: "medium", timeStyle: "short" })],
            [state.channel === "releases" ? "Following releases of" : "Tracking", state.channel === "releases" ? state.repo : <>{state.repo} on {state.branch}</>],
            ["Last checked", state.last_checked_at ? formatDate(state.last_checked_at, { dateStyle: "medium", timeStyle: "short" }) : "Never"],
          ]}
        />
      </CardContent>
    </Card>
  );
}

function CommitList({ commits }) {
  if (!commits?.length) return null;
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-foreground">Changes since your version</p>
      <ul className="max-h-64 divide-y divide-border overflow-auto rounded-lg border border-border">
        {commits.map((commit) => (
          <li key={commit.sha} className="flex items-baseline gap-3 px-3 py-2 text-sm">
            <span className="num w-16 shrink-0 text-[13px] text-muted-foreground">{commit.sha}</span>
            <span className="min-w-0 text-foreground">{commit.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SystemUpdatePage() {
  const { session, notify } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const restartSince = useRef(null);

  const canApply = Boolean(session?.permissions?.update_system);
  const run = data?.run;
  const active = Boolean(run?.active);

  const load = useCallback(async () => {
    try {
      const response = await api("/api/system/update/");
      setData(response);
      setError(null);
    } catch (requestError) {
      setError(requestError);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // While a run is in flight the web container is replaced underneath us, so
  // failed requests are the expected mid-update state rather than an error.
  useEffect(() => {
    if (!active) {
      restartSince.current = null;
      setRestarting(false);
      return undefined;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const response = await api("/api/system/update/status/");
        if (cancelled) return;
        restartSince.current = null;
        setRestarting(false);
        setData((current) => ({ ...current, ...response }));
        if (response.run && !response.run.active) {
          if (response.run.status === "success") {
            // The frontend bundle changed with the image; drop the old one.
            window.location.reload();
          } else {
            notify("The update did not complete. See the log below.", "error");
          }
        }
      } catch {
        if (cancelled) return;
        restartSince.current = restartSince.current || Date.now();
        setRestarting(true);
        if (Date.now() - restartSince.current > RESTART_GRACE_MS) {
          setRestarting(false);
          notify("Lost contact with LiteBooks while updating. Check the server.", "error");
        }
      }
    };
    const timer = setInterval(tick, POLL_INTERVAL);
    return () => { cancelled = true; clearInterval(timer); };
  }, [active, notify]);

  const check = async () => {
    setChecking(true);
    try {
      const response = await api("/api/system/update/check/", { method: "POST" });
      setData((current) => ({ ...current, ...response }));
      notify(response.state.update_available ? "An update is available." : "LiteBooks is up to date.", "info");
    } catch (requestError) {
      notify(requestError.message, "error");
    } finally {
      setChecking(false);
    }
  };

  const apply = async () => {
    setApplying(true);
    try {
      const response = await api("/api/system/update/apply/", { method: "POST", body: { target_sha: data.state.latest_sha } });
      setConfirming(false);
      setData((current) => ({ ...current, run: response.run }));
    } catch (requestError) {
      notify(requestError.message, "error");
    } finally {
      setApplying(false);
    }
  };

  if (!data && !error) {
    return (
      <Page {...PAGE}>
        <div className="space-y-6">
          <Card><CardContent className="space-y-3 pt-5"><Skeleton className="h-4 w-48" /><Skeleton className="h-3.5 w-72" /></CardContent></Card>
          <Card><CardContent className="grid gap-4 pt-5 sm:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className="space-y-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-4 w-40" /></div>)}</CardContent></Card>
        </div>
      </Page>
    );
  }
  if (error) return <Page {...PAGE}><ErrorState error={error} /></Page>;

  const { current, state } = data;
  const failed = run && run.status === "failed";
  // Verification runs last, after the image is pulled and the container is
  // already serving, so a failure here often means the new version did land.
  const landed = Boolean(failed && run.to_sha && run.to_sha === current.short_sha);
  // The installed version is neither what this run started from nor what it
  // aimed at, so the install moved on afterwards and its warning is spent.
  const movedOn = Boolean(failed && !landed && run.from_sha && run.from_sha !== current.short_sha);

  return (
    <Page
      {...PAGE}
      actions={(
        <Button loading={checking} disabled={active || !state.enabled} onClick={check}>
          {!checking && <RefreshCw />}{checking ? "Checking…" : "Check for updates"}
        </Button>
      )}
    >
      <div className="space-y-6">
        {!state.enabled && (
          <Callout title="Updates are turned off">
            Software updates are disabled on this installation (LITEBOOKS_UPDATES_ENABLED=false).
          </Callout>
        )}

        {active && (
          <Card>
            <CardHeader
              title={<CardTitle icon={Spinner} iconClass="size-4 text-primary">{restarting ? "Restarting LiteBooks…" : STEP_LABELS[run.step] || "Updating"}</CardTitle>}
              description={restarting
                ? "The application is being replaced. This page will come back on its own — do not close it or power off the server."
                : "A database backup is taken before anything changes."}
              action={<Badge tone="primary"><span className="num">{run.from_sha} → {run.to_sha}</span></Badge>}
            />
            <CardContent>
              <ProgressBar />
              <LogBlock text={run.log} />
            </CardContent>
          </Card>
        )}

        {failed && (
          <Card>
            <CardHeader
              title={<CardTitle icon={CircleAlert} iconClass="size-4 text-danger">Update failed</CardTitle>}
              action={<Badge tone="danger">{STEP_LABELS[run.step] || run.step}</Badge>}
            />
            <CardContent className="space-y-3">
              {landed ? (
                <Callout tone="success">
                  Your installation is already running <span className="num font-medium">{run.to_sha}</span>. The new version was installed and is
                  serving; only the final verification step did not confirm it, so there is nothing to restore.
                </Callout>
              ) : movedOn ? (
                <Callout>
                  This is a report from an earlier attempt to install <span className="num font-medium">{run.to_sha}</span>. Your installation has
                  changed since and now runs <span className="num font-medium">{current.short_sha}</span>, so the warning below no longer applies.
                </Callout>
              ) : (
                <p className="text-sm text-muted-foreground">
                  LiteBooks was not rolled back automatically: database migrations may already have run, and reverting the
                  application without reverting the database can leave the two out of step. Use the backup below to restore if needed.
                </p>
              )}
              {run.backup_path && <p className="text-sm text-foreground">Pre-update backup: <span className="text-muted-foreground break-all">{run.backup_path}</span></p>}
              <LogBlock text={run.log} />
            </CardContent>
          </Card>
        )}

        {!active && state.update_available && (
          <Card>
            <CardHeader
              title={<CardTitle icon={Download} iconClass="size-4 text-primary">{state.latest_version ? `LiteBooks ${state.latest_version} is available` : "Update available"}</CardTitle>}
              action={<Badge tone="primary">{plural(state.commits_behind, "commit")} behind</Badge>}
            >
              <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
                {state.latest_version
                  ? <span className="num">{current.version} → {state.latest_version}</span>
                  : <span className="num">{current.short_sha} → {state.latest_short_sha}</span>}
                {state.latest_committed_at && <span>· {state.latest_version ? "Released " : ""}{formatDate(state.latest_committed_at, { dateStyle: "medium" })}</span>}
                {state.latest_release_url && (
                  <span>· <a href={state.latest_release_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Release notes<ExternalLink className="size-3.5" /></a></span>
                )}
              </p>
            </CardHeader>
            {state.commit_log?.length > 0 && <CardContent><CommitList commits={state.commit_log} /></CardContent>}
            <CardFooter className="justify-end">
              {canApply
                ? <Button variant="primary" onClick={() => setConfirming(true)}><Download />Update now</Button>
                : <p className="mr-auto text-sm text-muted-foreground">Only an owner can install updates.</p>}
            </CardFooter>
          </Card>
        )}

        {!active && !state.update_available && state.enabled && (
          <Card>
            <CardHeader
              title={<CardTitle icon={CircleCheck} iconClass="size-4 text-success">LiteBooks is up to date</CardTitle>}
            />
            {state.latest_sha && !state.image_available && state.latest_sha !== current.sha && (
              <CardContent>
                <Callout>
                  {state.latest_version ? <>LiteBooks {state.latest_version}</> : <>Commit <span className="num font-medium">{state.latest_short_sha}</span></>} is newer than your version, but its image has not finished
                  publishing yet. Check again in a few minutes.
                </Callout>
              </CardContent>
            )}
          </Card>
        )}

        {state.check_error && <Callout tone="warning" title="Couldn't check for updates">{state.check_error}</Callout>}

        <VersionCard current={current} state={state} />
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Update LiteBooks to ${state.latest_version || state.latest_short_sha}?`}
        description="LiteBooks will back up the database, download the new version, and restart. This usually takes under a minute."
        confirmLabel={applying ? "Starting…" : "Back up and update"}
        tone="primary"
        loading={applying}
        onConfirm={apply}
      >
        <p className="text-sm text-muted-foreground">Everyone will be signed out briefly while the application restarts. Do not power off the server during the update.</p>
      </ConfirmDialog>
    </Page>
  );
}
