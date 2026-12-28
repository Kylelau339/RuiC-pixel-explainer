/**
 * PAYG keeps reserved inflight slots. Pass traffic cannot take them.
 * PAYG waiters are served before pass waiters. A max of 0 or less is uncapped.
 */
export function createInflightSplit({ max, reserved, waitMs, queueMax }) {
  const active = { payg: 0, pass: 0 };
  const waiting = { payg: [], pass: [] };

  // At least one slot stays open to pass traffic, whatever max is set to at runtime.
  const reservedNow = () => Math.min(Math.max(0, max - 1), reserved);
  const total = () => active.payg + active.pass;
  const queued = () => waiting.payg.length + waiting.pass.length;

  function canGrant(kind) {
    if (max <= 0) return true;
    if (total() >= max) return false;
    return kind !== "pass" || active.pass < max - reservedNow();
  }

  function grant(kind, wasQueued) {
    active[kind] += 1;
    let done = false;
    return {
      ok: true,
      queued: wasQueued,
      release: () => {
        if (done) return;
        done = true;
        active[kind] -= 1;
        drain();
      },
    };
  }

  function drain() {
    for (const kind of ["payg", "pass"]) {
      while (waiting[kind].length && canGrant(kind)) waiting[kind][0].settle(grant(kind, true));
    }
  }

  function acquire(kind = "payg", signal) {
    if (signal?.aborted) return Promise.resolve({ ok: false, reason: "client_closed" });
    if (canGrant(kind)) return Promise.resolve(grant(kind, false));
    if (queued() >= queueMax) return Promise.resolve({ ok: false, reason: "queue_full" });
    return new Promise((resolve) => {
      const onAbort = () => entry.settle({ ok: false, reason: "client_closed" });
      const entry = {
        settle: (result) => {
          waiting[kind].splice(waiting[kind].indexOf(entry), 1);
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(result);
        },
      };
      const timer = setTimeout(() => entry.settle({ ok: false, reason: "queue_timeout" }), waitMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      waiting[kind].push(entry);
    });
  }

  function setReserved(next) {
    const n = Math.floor(Number(next));
    if (Number.isFinite(n) && n >= 0 && n !== reserved) {
      reserved = n;
      drain();
    }
    return reservedNow();
  }

  function configure(next) {
    ({ max, waitMs, queueMax } = next);
    drain();
  }

  function snapshot() {
    return { max, reserved: reservedNow(), active: total(), total: total(), pass: active.pass, payg: active.payg, waiting: queued() };
  }

  return { acquire, snapshot, setReserved, configure };
}
