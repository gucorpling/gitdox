export function createIdentityDraft(commit, delay = 300, schedule = setTimeout, cancel = clearTimeout) {
  let pending = null;
  let timer = null;

  const flush = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    if (pending === null) return;
    const value = pending.trim();
    pending = null;
    commit(value);
  };

  return {
    update(value) {
      pending = value;
      if (timer !== null) cancel(timer);
      timer = schedule(flush, delay);
    },
    hasPending() {
      return pending !== null;
    },
    flush
  };
}
