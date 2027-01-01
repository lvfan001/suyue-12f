/* suyue-shell-v5.5.1 */

    (() => {
      // Apply stored paper before the body can paint, including offline reloads.
      try {
        const value = localStorage.getItem("suyue-theme-v4");
        document.documentElement.dataset.theme = value === "sea" ? "chem-light"
          : /^(?:chem|econ)-(?:light|dark)$/.test(value) ? value : "green";
      } catch { document.documentElement.dataset.theme = "green"; }
      const pageMode = document.querySelector('meta[name="suyue-mode"]')?.content || "";
      if (["sample","local"].includes(pageMode) || !("serviceWorker" in navigator)) return;
      const workers = navigator.serviceWorker;
      let controller = workers.controller;
      let registration;
      let checking = false;
      let reloadPending = false;
      let reloading = false;

      const RELOAD_GUARD_KEY = "suyue-sw-reload-ts";
      function isEditingAuthInput() {
        const pair = document.getElementById("pair-link");
        if (pair && pair.value && pair.value.trim()) return true;
        const active = document.activeElement;
        return Boolean(
          active &&
          /^(INPUT|TEXTAREA)$/.test(active.tagName) &&
          (active.id === "pair-link" || active.closest?.(".unlock-card"))
        );
      }

      async function checkShell() {
        if (document.visibilityState === "hidden" || reloading) return;
        if (reloadPending) {
          // Wait for the app to consume the fragment and commit the keys. Never
          // copy a one-use credential into storage to survive a shell update,
          // and never interrupt an active pairing/login input or trigger a reload loop.
          if (window.__suyueClaimInFlight || (!pageMode && location.hash.startsWith("#claim=")) || isEditingAuthInput()) return;
          try {
            const lastTs = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || "0");
            if (lastTs && Date.now() - lastTs < 5000) {
              reloadPending = false;
              return;
            }
            sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
          } catch {}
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
      window.__suyueFlushShellReload = checkShell;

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
      // A controlled reopen already has a complete version. Let its critical
      // resources start first instead of competing with a worker update.
      if (controller) window.addEventListener("load", checkShell, { once: true });
      else checkShell();
    })();
