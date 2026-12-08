import { useCallback, useEffect, useRef, useState } from "react";
import { api, elapsedSeconds, formatElapsed, formatFileSize } from "./api.js";
import HarnessIcon from "./HarnessIcon";
import { uiText } from "./display-copy.js";

const installPath = "/api/assistant/cli-install";
const installNoticeSuffix = " Installed. Send the message again.";
const installNoticeSuffixEn = " installed. Send your message again.";
const statusMessages = {
  checking: ["Checking the install status…", "Checking installation status…"],
  submitting: ["Submitting the install…", "Starting installation…"],
  recovering: ["Confirming the install status…", "Confirming installation status…"],
};

// Keep the sentence in sync with assistantCLIMissingError. The engine id in
// the parentheses is what the install request sends; it is not a package name.
const missingCLI =
  /^(.+) \(([a-z0-9-]+)\) is not installed on this server\. Install it to use it in this conversation\./;

export function cliInstallHint(text) {
  const value = String(text || "").trim();
  const match = missingCLI.exec(value);
  if (!match) return null;
  return { label: match[1], engine: match[2] };
}

export function cliInstallNotice(label) {
  return label + installNoticeSuffix;
}

export function isCLIInstallNotice(text) {
  const value = String(text || "");
  return value.endsWith(installNoticeSuffix) || value.endsWith(installNoticeSuffixEn);
}

export function displayCLIInstallNotice(text) {
  if (!String(text || "").endsWith(installNoticeSuffix)) return text;
  const label = text.slice(0, -installNoticeSuffix.length);
  return uiText(text, `${label} is installed. Send your message again.`);
}

function installMemory(engine) {
  return `orqestra.cli-install.${engine}`;
}

function rememberedInstall(engine) {
  try {
    return sessionStorage.getItem(installMemory(engine)) === "installing";
  } catch {
    return false;
  }
}

function rememberInstall(engine, installing) {
  try {
    if (installing) sessionStorage.setItem(installMemory(engine), "installing");
    else sessionStorage.removeItem(installMemory(engine));
  } catch {
    // A private window can reject storage. The server status still restores it.
  }
}

// A finished install replaces the missing-CLI sentence and the generic
// generation failure that the same turn may have kept.
export function cliFailureSettles(text, engine, sameEngine) {
  const value = String(text || "").trim();
  const missing = cliInstallHint(value);
  if (missing) return missing.engine === engine;
  return (
    sameEngine &&
    (value === "The AI assistant failed to generate a reply. Try again later." ||
      value === "The AI assistant failed to generate a reply. See diagnostics for the reason.")
  );
}

async function requestCLIInstall(engine, signal, start = false) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const result = start
    ? await api(installPath, {
        method: "POST",
        body: JSON.stringify({ engine }),
        headers: { Prefer: "respond-async" },
        signal: requestSignal,
      })
    : await api(`${installPath}?engine=${encodeURIComponent(engine)}`, {
        signal: requestSignal,
        cache: "no-store",
      });
  if (result?.installed === true) return { status: "installed" };
  if (["missing", "installing", "installed", "failed"].includes(result?.status))
    return result;
  throw new Error(uiText("Couldn't read the install status", "Could not read the installation status."));
}

function installRequestRejected(error) {
  return error.status >= 400 && error.status < 500 && error.status !== 408;
}

const nextStatusCheck = () => new Promise((resolve) => setTimeout(resolve, 1000));

async function followCLIInstall(engine, start, signal, update) {
  let pending = start || rememberedInstall(engine);
  let result;
  let lastProgress;
  let submitError;
  if (start) {
    try {
      result = await requestCLIInstall(engine, signal, true);
    } catch (error) {
      if (signal.aborted) return;
      if (installRequestRejected(error)) {
        rememberInstall(engine, false);
        update({ status: "failed", error: error.message });
        return;
      }
      submitError = error.message;
      update({ status: "recovering" });
    }
  }

  let misses = 0;
  let connectionErrors = 0;
  while (!signal.aborted) {
    try {
      result ??= await requestCLIInstall(engine, signal);
      if (signal.aborted) return;
      connectionErrors = 0;
    } catch (error) {
      if (signal.aborted) return;
      connectionErrors += 1;
      const rejected = installRequestRejected(error);
      if (!pending || rejected || connectionErrors >= 3) {
        update({
          status: "unavailable",
          error: rejected ? error.message : uiText("The install status is temporarily unavailable.", "The installation status is temporarily unavailable."),
        });
        return;
      }
      update({ ...(lastProgress || { status: "recovering" }), syncing: true });
      await nextStatusCheck();
      continue;
    }

    if (result.status === "installing") {
      pending = true;
      rememberInstall(engine, true);
      lastProgress = result;
      misses = 0;
      update(result);
    } else if (result.status === "missing" && pending && ++misses < 3) {
      update({ ...(lastProgress || { status: "recovering" }), syncing: true });
    } else {
      rememberInstall(engine, false);
      update(result.status === "missing" && pending
        ? { status: "failed", error: submitError || uiText("The server didn't find the install task. Try again.", "The server could not find the installation job. Try again.") }
        : result);
      return;
    }
    result = null;
    await nextStatusCheck();
  }
}

export function CLIInstallAction({ text, executor, onResult }) {
  const hint = executor || cliInstallHint(text);
  if (!hint) return null;
  return <CLIInstallControl key={hint.engine} {...hint} onResult={onResult} />;
}

function CLIInstallControl({ engine, label, onResult }) {
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const operation = useRef(null);
  const [view, setView] = useState(() =>
    ({ status: rememberedInstall(engine) ? "recovering" : "checking" }),
  );

  const follow = useCallback((start = false) => {
    operation.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    const status = start ? "submitting" : rememberedInstall(engine) ? "recovering" : "checking";
    if (start) rememberInstall(engine, true);
    setView({ status });
    void followCLIInstall(engine, start, controller.signal, (next) => {
      setView(next);
      if (next.status === "installed") onResultRef.current?.(cliInstallNotice(label), engine);
    });
  }, [engine, label]);

  useEffect(() => {
    follow();
    return () => operation.current?.abort();
  }, [follow]);

  const { status } = view;
  const failed = status === "failed";
  const unavailable = status === "unavailable";
  return (
    <div className="credential-action cli-install-action">
      {status === "installing" || (failed && view.phase) ? (
        <CLIInstallProgress label={label} view={view} />
      ) : null}
      {statusMessages[status] ? (
        <span className="cli-install-status" role="status">
          <HarnessIcon name="spinner" size={14} motion="busy" />
          {uiText(...statusMessages[status])}
        </span>
      ) : null}
      {status === "installed" ? (
        <span className="cli-install-status" role="status">{displayCLIInstallNotice(cliInstallNotice(label))}</span>
      ) : null}
      {failed || unavailable ? (
        <small className="cli-install-error" role="alert">
          {view.error || uiText("Installation failed.", "Installation failed.")}
        </small>
      ) : null}
      {status === "missing" || failed || unavailable ? (
        <button type="button" onClick={() => follow(!unavailable)}>
          <HarnessIcon name={unavailable ? "refresh" : "download"} size={13} />
          {unavailable
            ? uiText("Check again", "Check again")
            : failed ? uiText("Retry install", "Retry installation") : uiText(`Install ${label}`, `Install ${label}`)}
        </button>
      ) : null}
      {status === "installing" ? (
        view.syncing ? <small role="status">{uiText("Re-syncing the install status…", "Refreshing installation status…")}</small>
          : <small>{uiText("The install continues on the server; closing the page won't interrupt it.", "Installation continues on the server after you close this page.")}</small>
      ) : null}
    </div>
  );
}

function phaseDescription(phase, label) {
  switch (phase) {
    case "waiting": return [0, uiText("Waiting for the install…", "Waiting to install…")];
    case "preparing": return [0, uiText("Preparing the install…", "Preparing to install…")];
    case "downloading": return [1, uiText("Downloading the install script…", "Downloading the installation script…")];
    case "verifying": return [2, uiText(`Verifying ${label}…`, `Verifying ${label}…`)];
    default: return [1, uiText(`Downloading and installing ${label}…`, `Downloading and installing ${label}…`)];
  }
}

function CLIInstallProgress({ label, view }) {
  const installStages = uiText(["Prepare", "Download and install", "Verify"], ["Preparation", "Download and installation", "Verification"]);
  const failed = view.status === "failed";
  const [step, description] = phaseDescription(view.phase, label);
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (failed || !view.startedAt) return;
    const timer = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, [failed, view.startedAt]);
  const elapsed = elapsedSeconds(view.startedAt, failed ? view.updatedAt : now);
  const duration = elapsed !== null ? formatElapsed(elapsed) : "";
  const total = view.totalBytes || 0;
  const downloaded = view.downloadedBytes || 0;
  const size = total
    ? `${formatFileSize(downloaded)} / ${formatFileSize(total)}`
    : downloaded ? uiText(`Downloaded ${formatFileSize(downloaded)}`, `Downloaded ${formatFileSize(downloaded)}`) : "";
  return (
    <div className="cli-install-progress">
      <div className="cli-install-progress-heading">
        <strong role="status">{failed ? uiText(`${installStages[step]} failed`, `${installStages[step]} failed`) : description}</strong>
        {duration ? <small>{uiText(`Elapsed time: ${duration}`, `Elapsed time: ${duration}`)}</small> : null}
      </div>
      <ol className="cli-install-stages" aria-label={uiText("Installation stages", "Installation stages")}>
        {installStages.map((name, index) => (
          <li key={name} data-state={index < step ? "done" : index === step ? (failed ? "failed" : "active") : "pending"}
            aria-current={index === step ? "step" : undefined}>
            <span className="cli-install-step" aria-hidden="true">
              {index < step ? <HarnessIcon name="check" size={11} interactive={false} /> : null}
            </span>
            {name}
          </li>
        ))}
      </ol>
      {!failed ? (
        <>
          {size ? <small className="cli-install-size">{size}</small> : null}
          <div className="cli-install-meter" role="progressbar"
            aria-label={total ? uiText("Installation script download progress", "Installation script download progress") : description}
            aria-valuemin={total ? 0 : undefined}
            aria-valuemax={total || undefined}
            aria-valuenow={total ? downloaded : undefined}
            aria-valuetext={size || undefined}
            data-measured={total > 0}>
            <span style={total ? { width: `${Math.min(1, downloaded / total) * 100}%` } : undefined} />
          </div>
        </>
      ) : null}
    </div>
  );
}
