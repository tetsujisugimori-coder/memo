(function () {
  const section = document.getElementById("offlinePreparation");
  if (!section) return;
  const button = document.getElementById("prepareOfflineBtn");
  const status = document.getElementById("offlinePreparationStatus");
  const workerURL = new URL("offline-worker.js", location.href);
  const supported = window.isSecureContext && navigator.serviceWorker;
  const scope = new URL("./", workerURL).href;
  const appScript = Array.from(document.scripts).find(({ src }) => src && new URL(src).pathname.endsWith("/app.js"));
  const appVersion = appScript && new URL(appScript.src).searchParams.get("v");
  const onlineOnly = "外部AI、Web取得、外部描画ライブラリの読み込みには通信が必要です。";
  section.hidden = false;

  function query(worker) {
    if (worker?.scriptURL !== workerURL.href) return Promise.resolve(null);
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const finish = (ready) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(ready);
      };
      const timer = setTimeout(() => finish(null), 4000);
      channel.port1.onmessage = (event) => finish(event.data);
      try { worker.postMessage("verify-offline-shell", [channel.port2]); }
      catch { finish(null); }
    });
  }

  let refreshSequence = 0;
  async function refresh(registration, updateFailed = false) {
    const sequence = ++refreshSequence;
    const active = registration?.scope === scope ? registration.active : null;
    const waiting = registration?.scope === scope ? registration.waiting : null;
    const [current, next] = await Promise.all([query(active), query(waiting)]);
    if (sequence !== refreshSequence) return;
    const shellReady = current?.ready ?? (current === true);
    status.dataset.ready = String(Boolean(shellReady));
    status.textContent = (shellReady
      ? "オフライン起動の準備済み。このブラウザで、準備した同じURLを開いてください。"
      : "オフライン起動は未準備です。オンラインで準備してください。") +
      (appVersion ? " 起動中のアプリ資源版 " + appVersion + "。" : "") +
      (current?.revision ? " 稼働中のキャッシュ版 " + current.revision.slice(0, 12) + "。" : "") +
      (next?.ready ? " 新版 " + next.revision.slice(0, 12) + " は全タブを閉じると有効になります。" : "") +
      (updateFailed ? " 更新を完了できませんでした。通信や空き容量を確認してください。" : "") + onlineOnly;
  }

  if (!supported) {
    button.disabled = true;
    status.textContent = "この起動方法ではオフライン起動を準備できません。";
    return;
  }
  navigator.serviceWorker.getRegistration(scope).then(refresh).catch(() => refresh());
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "オフライン起動用の資源を照合中です。";
    try {
      let registration = await navigator.serviceWorker.getRegistration(scope);
      if (registration?.scope === scope) await registration.update();
      else registration = await navigator.serviceWorker.register(workerURL.href, { scope, updateViaCache: "none" });
      const installing = registration.installing;
      if (installing && installing.state === "installing") {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error()), 20000);
          const changed = () => {
            if (installing.state === "installing") return;
            clearTimeout(timer);
            installing.removeEventListener("statechange", changed);
            if (installing.state === "redundant") reject(new Error());
            else resolve();
          };
          installing.addEventListener("statechange", changed);
          changed();
        });
      }
      registration = await navigator.serviceWorker.getRegistration(scope);
      await refresh(registration);
    } catch {
      await refresh(await navigator.serviceWorker.getRegistration(scope).catch(() => null), true);
    } finally {
      button.disabled = false;
    }
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    navigator.serviceWorker.getRegistration(scope).then(refresh).catch(() => refresh());
  });
})();
