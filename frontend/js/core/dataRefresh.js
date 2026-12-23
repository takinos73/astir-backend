// One pending read per channel. A hidden page never schedules another read.
window.createDataRefresh = function ({ context, read, blocked = () => false }) {
  let timer, pending, key, suspended = false;

  function current() {
    if (suspended || document.hidden || !navigator.onLine) return null;
    return context();
  }

  function sync(immediate = false) {
    const target = current();
    if (!immediate && target?.key === key) return;
    clearTimeout(timer);
    pending?.abort();
    pending = null;
    key = target?.key;
    if (!target) return;
    if (immediate) run();
    else timer = setTimeout(run, target.seconds * 1000);
  }

  async function run() {
    const target = current();
    if (!target || target.key !== key) return sync();
    if (blocked(target)) {
      timer = setTimeout(run, 5000);
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const valid = () => !controller.signal.aborted &&
      current()?.key === target.key && !blocked(target);
    try {
      await read(target, controller.signal, valid);
    } catch (error) {
      if (!controller.signal.aborted) console.warn("Refresh failed", error);
    } finally {
      if (pending === controller) {
        pending = null;
        if (current()?.key !== key) sync();
        else timer = setTimeout(run, blocked(target) ? 5000 : target.seconds * 1000);
      }
    }
  }

  document.addEventListener("visibilitychange", () => sync(true));
  window.addEventListener("offline", () => sync());
  window.addEventListener("online", () => sync(true));
  window.addEventListener("pagehide", () => { suspended = true; sync(); });
  window.addEventListener("pageshow", event => {
    suspended = false;
    if (event.persisted) sync(true);
  });
  return sync;
};
