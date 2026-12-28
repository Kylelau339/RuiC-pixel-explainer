/**
 * PAYG keeps reserved inflight slots. Pass traffic cannot take them.
 * PAYG waiters are served before pass waiters.
 */
export function createInflightSplit({ max, reserved, waitMs, queueMax }) {
  let total = 0;
  let pass = 0;
  const paygWait = [];
  const passWait = [];

  function passCap() {
    return Math.max(0, max - reserved);
  }

  function setReserved(next) {
    const n = Number(next);
    if (!Number.isFinite(n) || n < 0) return reserved;
    reserved = Math.min(Math.max(0, max - 1), Math.floor(n));
    return reserved;
  }

  function snapshot() {
    return { max, reserved, active: total, total, pass, payg: total - pass, waiting: paygWait.length + passWait.length };
  }

  function grant(kind) {
    total += 1;
    if (kind === "pass") pass += 1;
  }

  function canGrant(kind) {
    if (max <= 0) return true;
    if (total >= max) return false;
    if (kind === "pass" && pass >= passCap()) return false;
    return true;
  }

  function release(kind) {
    if (max <= 0) return;
    const passAfterRelease = kind === "pass" ? Math.max(0, pass - 1) : pass;
    const nextPayg = paygWait[0] || null;
    const nextPass = !nextPayg && passWait[0] && passAfterRelease < passCap() ? passWait[0] : null;
    const next = nextPayg || nextPass;
    if (next) {
      const queue = next.kind === "payg" ? paygWait : passWait;
      queue.shift();
      clearTimeout(next.timer);
      if (next.kind === "pass") {
        pass = passAfterRelease + 1;
      } else {
        pass = passAfterRelease;
      }
      next.resolve({ ok: true, queued: true });
      return;
    }
    total = Math.max(0, total - 1);
    if (kind === "pass") pass = Math.max(0, pass - 1);
  }

  function acquire(kind = "payg") {
    if (max <= 0) return Promise.resolve({ ok: true, queued: false, release: () => {} });
    if (canGrant(kind)) {
      grant(kind);
      let done = false;
      return Promise.resolve({
        ok: true,
        queued: false,
        release: () => {
          if (done) return;
          done = true;
          release(kind);
        },
      });
    }
    const waiting = paygWait.length + passWait.length;
    if (waiting >= queueMax) return Promise.resolve({ ok: false, reason: "queue_full" });
    return new Promise((resolve) => {
      const entry = {
        kind,
        resolve: (result) => {
          if (!result.ok) return resolve(result);
          let done = false;
          resolve({
            ok: true,
            queued: true,
            release: () => {
              if (done) return;
              done = true;
              release(kind);
            },
          });
        },
        timer: setTimeout(() => {
          const q = kind === "payg" ? paygWait : passWait;
          const i = q.indexOf(entry);
          if (i >= 0) q.splice(i, 1);
          resolve({ ok: false, reason: "queue_timeout" });
        }, waitMs),
      };
      (kind === "payg" ? paygWait : passWait).push(entry);
    });
  }

  return { acquire, snapshot, setReserved };
}
