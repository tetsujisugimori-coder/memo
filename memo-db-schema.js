(function (scope) {
  scope.MemoNexusInstallDatabaseStores = (database) => {
    const stores = {
      notes: ["updatedAt", "title"],
      collections: ["parentId", "sortOrder"],
      attachments: ["memoId", "createdAt"],
      tags: [],
    };
    for (const [name, indices] of Object.entries(stores)) {
      if (database.objectStoreNames.contains(name)) continue;
      const store = database.createObjectStore(name, { keyPath: "id" });
      for (const field of indices) store.createIndex(field, field);
    }
    if (!database.objectStoreNames.contains("local-config")) {
      database.createObjectStore("local-config", { keyPath: "key" });
    }
    scope.MemoNexusNoteTombstone.installStore(database, "note-tombstones");
    scope.MemoNexusNoteConflictStore.installStore(database);
  };
})(globalThis);
