import { useEffect, useRef, useState } from "react";
import { diagOn, logLines, startLog, type AnalysisLog } from "../diag";
import { PoseError, runPose, type PoseRun, type Status } from "../pose";
import { message } from "../session";
import { Progress } from "../ui";

const LABEL: Record<Status["step"], string> = {
  metadata: "Loading video…",
  play: "Loading video…",
  frame: "Loading video…",
  model: "Getting ready…",
  people: "Checking the camera setup…",
  frames: "",
};

/**
 * The picked video, made ready for iOS and run through pose on the phone. It starts by itself; when iOS won't open
 * the video without a tap (Low Power Mode, or a video it hasn't loaded), a large Analyze button lets the tap start it.
 * Every failure gets a sentence and Try again. `onRun` takes it from there (save, camera problems, navigation).
 */
export function AnalyzeVideo({ file, onRun, onBusy }: { file: File; onRun: (run: PoseRun) => Promise<void> | void; onBusy: (busy: boolean) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string>();
  const [status, setStatus] = useState<Status | null>(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [error, setError] = useState<string>();
  const [log, setLog] = useState<AnalysisLog>();
  const framesFrom = useRef(0);
  const running = useRef(false);
  const done = useRef<PoseRun>(undefined); // pose output for this file: Try again after a failed save doesn't redo it

  useEffect(() => {
    const u = URL.createObjectURL(file);
    done.current = undefined;
    setUrl(u);
    const v = video.current;
    return () => {
      v?.removeAttribute("src"); // let go of the file before revoking it, or the element tries to load a dead URL
      v?.load();
      URL.revokeObjectURL(u);
    };
  }, [file]);
  useEffect(() => { if (url) void start(false); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Called straight from a tap where there is one: runPose plays the video before its first await, so iOS counts the tap.
  async function start(tapped: boolean) {
    const v = video.current;
    if (!v || running.current) return; // one run per video element: a double tap doesn't start a second
    running.current = true;
    setError(undefined);
    setNeedsTap(false);
    onBusy(true);
    const l = startLog(file, tapped);
    setLog({ ...l.log });
    try {
      if (!done.current) {
        done.current = await runPose(v, { clip: file.name, model: "lite", delegate: "CPU", fps: 15 }, (s) => {
          if (s.step === "frames" && s.done === 0) framesFrom.current = performance.now();
          l.step(s.step);
          setStatus(s);
          if (diagOn()) setLog({ ...l.log, steps: [...l.log.steps] });
        });
      }
      setStatus(null);
      await onRun(done.current);
      l.ok();
    } catch (e) {
      l.fail(e);
      if (e instanceof PoseError && e.needsTap && !tapped) setNeedsTap(true);
      else setError(e instanceof PoseError ? e.message : `Couldn't save the result: ${message(e)}`);
    } finally {
      running.current = false;
      setStatus(null);
      setLog({ ...l.log });
      onBusy(false);
    }
  }

  return (
    <>
      <div className="stage">
        <video ref={video} src={url} playsInline muted preload="auto" style={{ maxHeight: "32svh", minHeight: 120, minWidth: 160 }} />
        {needsTap && <button className="analyze" onClick={() => start(true)}>Analyze</button>}
      </div>
      {needsTap && <p className="muted small" style={{ textAlign: "center" }}>Your iPhone needs a tap to open this video.</p>}
      {status && (status.step === "frames"
        ? <Progress done={status.done} total={status.total} started={framesFrom.current} />
        : <p className="muted">{LABEL[status.step]}{status.step === "model" && status.done > 0 && status.done < status.total ? ` ${Math.round((status.done / status.total) * 100)}%` : ""}</p>)}
      {status && <p className="muted small">Processing on this phone. The video never leaves it.</p>}
      {error && (
        <div className="problem">
          <p>{error}</p>
          <button onClick={() => start(true)}>Try again</button>
        </div>
      )}
      {log && diagOn() && <pre className="diag-log">{logLines(log).join("\n")}</pre>}
    </>
  );
}
