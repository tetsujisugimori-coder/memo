"use strict";
// A localStorage interface experiment only. Same browser origin is not an independent backup.
function createRescue(storage, randomUUID) {
  const prefix = "srl-research-rescue-v1:";
  function put(draft) {
    if (typeof randomUUID !== "function") throw Error("secure unique ID unavailable");
    const id = randomUUID();
    const key = prefix + id;
    if (storage.getItem(key) !== null) throw Error("rescue ID already exists");
    const value = JSON.stringify({ id, draft });
    storage.setItem(key, value);
    if (storage.getItem(key) !== value) throw Error("rescue readback failed");
    return id;
  }
  function list() {
    const result = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(prefix)) result.push(JSON.parse(storage.getItem(key)));
    }
    return result;
  }
  return { put, list, exportJSON: () => JSON.stringify(list(), null, 2) };
}
module.exports = { createRescue };
