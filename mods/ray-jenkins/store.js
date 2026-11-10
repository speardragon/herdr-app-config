// State shared by every copy of ray-jenkins: module code is shared by copies,
// so the status bar chip, the side panel and the big stage view read jk once.
// `version` grows with every change; a copy that shows something redraws when
// it sees a new one (see watch in main.js).

import { readJobs, readBuilds, readGroups } from "./jobs.js";

export const store = {
  list: { state: "loading" }, // readJobs()
  listAt: 0,
  groups: null,               // readGroups(), once
  builds: new Map(),          // "name#n" -> parseStatus()
  focus: null,                // a pipeline the chip asked the panel to show
  version: 0,
};

const bump = () => { store.version += 1; };

let listing = null;

// Rereads `jk list` when the last read is older than maxAge ms.
export function freshList(maxAge) {
  if (listing || Date.now() - store.listAt < maxAge) return listing ?? Promise.resolve(store.list);
  listing = readJobs()
    .then((result) => {
      store.list = result;
      store.listAt = Date.now();
      bump();
      return result;
    })
    .finally(() => { listing = null; });
  return listing;
}

export function loadGroups() {
  if (store.groups) return;
  store.groups = [];
  readGroups().then((groups) => { store.groups = groups; bump(); });
}

export const lastBuild = (name) => store.list.rows?.find((r) => r.name === name)?.build ?? 0;

const numbersOf = (name, count) => {
  const last = lastBuild(name);
  return Array.from({ length: Math.min(count, last) }, (_, i) => last - i);
};

// The last `count` builds read so far, newest first.
export const buildsOf = (name, count) => numbersOf(name, count)
  .map((n) => store.builds.get(`${name}#${n}`))
  .filter(Boolean);

const loading = new Map();

// Reads the builds not read yet or still running; finished ones never change.
export function loadBuilds(name, count) {
  if (loading.has(name)) return loading.get(name);
  const need = numbersOf(name, count).filter((n) => {
    const b = store.builds.get(`${name}#${n}`);
    return !b || b.kind === "running";
  });
  if (!need.length) return Promise.resolve();
  const job = readBuilds(name, need)
    .then((builds) => {
      for (const b of builds) store.builds.set(`${name}#${b.number}`, b);
      bump();
    })
    .catch(() => null)
    .finally(() => loading.delete(name));
  loading.set(name, job);
  return job;
}

export function focusPipeline(name) {
  store.focus = name;
  bump();
}
