/* suyue-shell-v4.0.0 */

    (() => {
      if (["sample","local"].includes(document.querySelector('meta[name="suyue-mode"]')?.content) || !("serviceWorker" in navigator)) return;
      const workers = navigator.serviceWorker;
      let controller = workers.controller;
      let registration;
      let checking = false;
      let reloadPending = false;
      let reloading = false;

      async function checkShell() {
        if (document.visibilityState === "hidden" || reloading) return;
        if (reloadPending) {
          reloading = true;
          location.reload();
          return;
        }
        if (checking || !navigator.onLine) return;
        checking = true;
        try {
          registration ??= await workers.register("./sw.js", { scope: "./", updateViaCache: "none" });
          await registration.update();
        } catch {
          // Keep running the installed shell when an update is unavailable.
        } finally {
          checking = false;
        }
      }

      workers.addEventListener("controllerchange", () => {
        const next = workers.controller;
        if (!next || next === controller) return;
        reloadPending = Boolean(controller);
        controller = next;
        if (reloadPending) checkShell();
      });
      document.addEventListener("visibilitychange", checkShell);
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) checkShell();
      });
      window.addEventListener("online", checkShell);
      checkShell();
    })();
