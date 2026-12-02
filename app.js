// Main Application Controller & UI Renderer
window.MSM = window.MSM || {};

(function () {
  const STORAGE_KEY = "msm_zapping_planner_v2";
  const Scheduler = window.MSM.Scheduler;

  const STATUES_BY_ID = {};
  for (const s of window.MSM.STATUES) STATUES_BY_ID[s.id] = s;

  const ISLANDS_BY_ID = {};
  for (const isl of window.MSM.ISLANDS) ISLANDS_BY_ID[isl.id] = isl;

  function createDefaultState() {
    const islands = {};
    for (const isl of window.MSM.ISLANDS) {
      islands[isl.id] = {
        unlocked: !!isl.defaultUnlocked,
        structures: 1,
        enhanced: false,
      };
    }
    return {
      activeTab: "plan",
      amberWaveDays: 14,
      hideCompleted: false,
      preBreedOpen: true,
      islands,
      activeStatues: [], // { instanceId, statueId, startedAt: number|null }
      tasks: [], // { id, instanceId, statueId, monsterId, islandId, count, done }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const def = createDefaultState();
      // Merge islands in case new islands were added later
      const mergedIslands = { ...def.islands, ...(parsed.islands || {}) };
      return { ...def, ...parsed, islands: mergedIslands };
    } catch (e) {
      return createDefaultState();
    }
  }

  let state = loadState();
  let pickerFilter = "All";
  let pickerSearch = "";

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("Could not save to localStorage:", e);
    }
  }

  // --- ACTIONS ---

  function setTab(tab) {
    state.activeTab = tab;
    saveState();
    render();
  }

  function addStatue(statueId) {
    const statue = STATUES_BY_ID[statueId];
    if (!statue) return;
    const instanceId = `${statueId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const instance = { instanceId, statueId, startedAt: null };
    const newTasks = Scheduler.scheduleNewStatue(instance, statue, state.islands, state.tasks);
    state.activeStatues.push(instance);
    state.tasks.push(...newTasks);
    saveState();
    showToast(`Added ${statue.name} to Active Plan`);
    render();
  }

  function removeStatue(instanceId) {
    state.activeStatues = state.activeStatues.filter((s) => s.instanceId !== instanceId);
    state.tasks = state.tasks.filter((t) => t.instanceId !== instanceId);
    saveState();
    render();
  }

  function toggleStatueTimer(instanceId) {
    const inst = state.activeStatues.find((s) => s.instanceId === instanceId);
    if (!inst) return;
    inst.startedAt = inst.startedAt ? null : Date.now();
    saveState();
    render();
  }

  function updateTaskDone(taskId, delta) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.done = Math.max(0, Math.min(task.count, task.done + delta));
    saveState();
    render();
  }

  function toggleTaskComplete(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.done = task.done >= task.count ? 0 : task.count;
    saveState();
    render();
  }

  function rebalancePlan() {
    state.tasks = Scheduler.rebalanceRemainingTasks(state.tasks, state.islands);
    saveState();
    showToast("Rebalanced remaining eggs across unlocked islands");
    render();
  }

  function toggleIsland(islandId) {
    state.islands[islandId].unlocked = !state.islands[islandId].unlocked;
    saveState();
    render();
  }

  function setIslandStructures(islandId, num) {
    state.islands[islandId].structures = num;
    saveState();
    render();
  }

  function toggleIslandEnhanced(islandId) {
    state.islands[islandId].enhanced = !state.islands[islandId].enhanced;
    saveState();
    render();
  }

  function toggleIslandGroup(groupName, unlock) {
    for (const isl of window.MSM.ISLANDS) {
      if (isl.group === groupName) {
        state.islands[isl.id].unlocked = unlock;
      }
    }
    saveState();
    render();
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `msm-planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup downloaded");
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!parsed.islands || !Array.isArray(parsed.tasks)) {
          throw new Error("Invalid backup file");
        }
        const def = createDefaultState();
        state = { ...def, ...parsed, islands: { ...def.islands, ...parsed.islands } };
        saveState();
        showToast("Backup restored!");
        render();
      } catch (err) {
        alert("Could not import that file. Make sure it is a valid planner backup JSON.");
      }
    };
    reader.readAsText(file);
  }

  function resetAll() {
    if (!confirm("Reset all islands, active statues, and progress?")) return;
    state = createDefaultState();
    saveState();
    render();
  }

  // --- TOAST ---
  let toastTimeout = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.classList.remove("show"), 2400);
  }

  // --- RENDERING ---

  function renderTabs() {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const isActive = btn.dataset.tab === state.activeTab;
      btn.classList.toggle("active", isActive);
    });
    const planCount = document.getElementById("badge-plan");
    if (planCount) {
      const rem = state.tasks.reduce((sum, t) => sum + (t.count - t.done), 0);
      planCount.textContent = rem > 0 ? rem : "";
      planCount.style.display = rem > 0 ? "inline-flex" : "none";
    }
  }

  function renderActivePlan(container) {
    if (state.activeStatues.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">⚡</div>
          <h2>No Active Statues Yet</h2>
          <p>Head over to <strong>Statue Picker</strong> to choose Wublins or Amber Vessels to wake up.</p>
          <button class="btn btn-primary" id="btn-go-picker">Pick a Statue</button>
        </div>
      `;
      container.querySelector("#btn-go-picker").addEventListener("click", () => setTab("picker"));
      return;
    }

    const totalEggs = state.tasks.reduce((s, t) => s + t.count, 0);
    const doneEggs = state.tasks.reduce((s, t) => s + t.done, 0);
    const pct = totalEggs > 0 ? Math.round((doneEggs / totalEggs) * 100) : 0;

    let html = `
      <div class="plan-header card">
        <div class="plan-progress-row">
          <div>
            <div class="section-title">Overall Progress</div>
            <div class="muted">${doneEggs} / ${totalEggs} eggs zapped (${pct}%)</div>
          </div>
          <div class="plan-actions">
            <label class="toggle-chip">
              <input type="checkbox" id="chk-hide-done" ${state.hideCompleted ? "checked" : ""} />
              <span>Hide Completed</span>
            </label>
            <button class="btn btn-secondary" id="btn-rebalance">⚖️ Rebalance Remaining</button>
          </div>
        </div>
        <div class="progress-bar-track">
          <div class="progress-bar-fill" style="width:${pct}%"></div>
        </div>
        <div class="active-statues-strip">
    `;

    for (const inst of state.activeStatues) {
      const statue = STATUES_BY_ID[inst.statueId];
      if (!statue) continue;
      const instTasks = state.tasks.filter((t) => t.instanceId === inst.instanceId);
      const sTotal = instTasks.reduce((s, t) => s + t.count, 0);
      const sDone = instTasks.reduce((s, t) => s + t.done, 0);
      const urgency = Scheduler.getUrgencyHours(inst, statue, state.amberWaveDays);

      let timerBadge = "";
      if (statue.type === "Wublin") {
        timerBadge = inst.startedAt
          ? `<span class="pill pill-warn">⏳ ${Scheduler.formatHours(urgency)} left</span>`
          : `<span class="pill pill-neutral">Not started (${statue.days}d)</span>`;
      } else if (statue.days === "wave") {
        timerBadge = `<span class="pill pill-amber">🌊 ${state.amberWaveDays}d wave</span>`;
      } else {
        timerBadge = `<span class="pill pill-ok">No limit</span>`;
      }

      html += `
        <div class="statue-chip ${sDone >= sTotal ? "statue-done" : ""}">
          <div class="statue-chip-top">
            <strong>${statue.name}</strong>
            <span class="muted">${sDone}/${sTotal}</span>
          </div>
          <div class="statue-chip-bottom">
            ${timerBadge}
            <div class="statue-chip-btns">
              ${
                statue.type === "Wublin"
                  ? `<button class="btn-mini" data-start="${inst.instanceId}">${
                      inst.startedAt ? "Reset Timer" : "Start Timer"
                    }</button>`
                  : ""
              }
              <button class="btn-mini btn-danger-text" data-remove="${inst.instanceId}" title="Remove statue">✕</button>
            </div>
          </div>
        </div>
      `;
    }
    html += `</div></div>`;

    // Pre-Breed First callout
    const preBreeds = Scheduler.getPreBreedRecommendations(
      state.activeStatues,
      state.tasks,
      STATUES_BY_ID
    );
    if (preBreeds.length > 0) {
      html += `
        <div class="card prebreed-card">
          <button class="prebreed-toggle" id="btn-toggle-prebreed">
            <span>🥚 <strong>Pre-Breed First</strong> — Finish these long eggs before zapping your first egg & starting the timer</span>
            <span>${state.preBreedOpen ? "▾" : "▸"}</span>
          </button>
          ${
            state.preBreedOpen
              ? `<div class="prebreed-body">
                  ${preBreeds
                    .map((pb) => {
                      const items = pb.tasks
                        .map((t) => {
                          const m = window.MSM.MONSTERS[t.monsterId];
                          const isl = ISLANDS_BY_ID[t.islandId];
                          const rem = t.count - t.done;
                          return `<span class="prebreed-pill">${rem}× ${m.name} (${
                            isl ? isl.name : "Unassigned"
                          })</span>`;
                        })
                        .join("");
                      return `<div class="prebreed-row"><strong>${pb.statue.name}:</strong> ${items}</div>`;
                    })
                    .join("")}
                </div>`
              : ""
          }
        </div>
      `;
    }

    // Group tasks by island
    const tasksByIsland = {};
    for (const task of state.tasks) {
      if (state.hideCompleted && task.done >= task.count) continue;
      if (!tasksByIsland[task.islandId]) tasksByIsland[task.islandId] = [];
      tasksByIsland[task.islandId].push(task);
    }

    // Island order: Unassigned first (if any), then ISLANDS order
    const islandOrder = ["unassigned", ...window.MSM.ISLANDS.map((i) => i.id)].filter(
      (id) => tasksByIsland[id] && tasksByIsland[id].length > 0
    );

    if (islandOrder.length === 0) {
      html += `<div class="card empty-state"><p>🎉 All eggs are checked off!</p></div>`;
    } else {
      html += `<div class="island-grid">`;
      for (const islandId of islandOrder) {
        const tasks = tasksByIsland[islandId];
        const isl = ISLANDS_BY_ID[islandId];
        const cfg = state.islands[islandId];

        // Sort tasks inside each island: incomplete first, then tightest deadline, then longest breed time
        tasks.sort((a, b) => {
          const doneA = a.done >= a.count ? 1 : 0;
          const doneB = b.done >= b.count ? 1 : 0;
          if (doneA !== doneB) return doneA - doneB;

          const instA = state.activeStatues.find((s) => s.instanceId === a.instanceId);
          const instB = state.activeStatues.find((s) => s.instanceId === b.instanceId);
          const urgA = instA
            ? Scheduler.getUrgencyHours(instA, STATUES_BY_ID[a.statueId], state.amberWaveDays)
            : 999999;
          const urgB = instB
            ? Scheduler.getUrgencyHours(instB, STATUES_BY_ID[b.statueId], state.amberWaveDays)
            : 999999;
          if (urgA !== urgB) return urgA - urgB;

          const hA = (window.MSM.MONSTERS[a.monsterId] || { hours: 0 }).hours;
          const hB = (window.MSM.MONSTERS[b.monsterId] || { hours: 0 }).hours;
          return hB - hA;
        });

        // Estimate remaining island finish time
        const slotLoads = Scheduler.buildSlotLoads(state.islands, tasks);
        const slots = slotLoads[islandId] || [0];
        const estIslandHours = Math.max(...slots);

        const title = isl ? isl.name : "⚠️ Unassigned (Unlock Island)";
        const meta = isl
          ? `${cfg.structures}× Struct${cfg.enhanced ? " · Enhanced" : ""} · Est. ${Scheduler.formatHours(
              estIslandHours
            )} left`
          : "Enable required islands in My Islands, then tap Rebalance";

        html += `
          <div class="card island-card ${islandId === "unassigned" ? "card-warn" : ""}">
            <div class="island-card-header">
              <div>
                <h3>${title}</h3>
                <div class="muted small">${meta}</div>
              </div>
            </div>
            <div class="task-list">
        `;

        for (const task of tasks) {
          const monster = window.MSM.MONSTERS[task.monsterId];
          const statue = STATUES_BY_ID[task.statueId];
          const isDone = task.done >= task.count;
          const breedTime = cfg
            ? Scheduler.getBreedHours(task.monsterId, cfg)
            : monster.hours;

          html += `
            <div class="task-row ${isDone ? "task-done" : ""}">
              <button class="check-circle ${isDone ? "checked" : ""}" data-toggle="${task.id}" aria-label="Toggle complete">
                ${isDone ? "✓" : ""}
              </button>
              <div class="task-info">
                <div class="task-name">
                  <strong>${task.count}× ${monster.name}</strong>
                  <span class="muted small">(${Scheduler.formatHours(breedTime)})</span>
                </div>
                <div class="task-sub muted small">For ${statue ? statue.name : task.statueId}</div>
              </div>
              <div class="task-controls">
                ${
                  task.count > 1
                    ? `
                      <button class="step-btn" data-step="${task.id}" data-delta="-1" ${
                        task.done <= 0 ? "disabled" : ""
                      }>−</button>
                      <span class="step-count">${task.done}/${task.count}</span>
                      <button class="step-btn" data-step="${task.id}" data-delta="1" ${
                        isDone ? "disabled" : ""
                      }>+</button>
                    `
                    : `<span class="step-count">${isDone ? "Done" : "0/1"}</span>`
                }
              </div>
            </div>
          `;
        }

        html += `</div></div>`;
      }
      html += `</div>`;
    }

    container.innerHTML = html;

    // Bind events
    container.querySelector("#chk-hide-done")?.addEventListener("change", (e) => {
      state.hideCompleted = e.target.checked;
      saveState();
      render();
    });
    container.querySelector("#btn-rebalance")?.addEventListener("click", rebalancePlan);
    container.querySelector("#btn-toggle-prebreed")?.addEventListener("click", () => {
      state.preBreedOpen = !state.preBreedOpen;
      saveState();
      render();
    });
    container.querySelectorAll("[data-start]").forEach((btn) =>
      btn.addEventListener("click", () => toggleStatueTimer(btn.dataset.start))
    );
    container.querySelectorAll("[data-remove]").forEach((btn) =>
      btn.addEventListener("click", () => removeStatue(btn.dataset.remove))
    );
    container.querySelectorAll("[data-toggle]").forEach((btn) =>
      btn.addEventListener("click", () => toggleTaskComplete(btn.dataset.toggle))
    );
    container.querySelectorAll("[data-step]").forEach((btn) =>
      btn.addEventListener("click", () =>
        updateTaskDone(btn.dataset.step, Number(btn.dataset.delta))
      )
    );
  }

  function renderPicker(container) {
    const filtered = window.MSM.STATUES.filter((s) => {
      if (pickerFilter !== "All" && s.type !== pickerFilter) return false;
      if (pickerSearch && !s.name.toLowerCase().includes(pickerSearch.toLowerCase())) return false;
      return true;
    });

    let html = `
      <div class="card picker-toolbar">
        <div class="picker-filters">
          ${["All", "Wublin", "Amber"]
            .map(
              (f) =>
                `<button class="filter-btn ${pickerFilter === f ? "active" : ""}" data-filter="${f}">${
                  f === "Amber" ? "Amber Vessels" : f === "Wublin" ? "Wublins" : "All Statues"
                }</button>`
            )
            .join("")}
        </div>
        <div class="picker-inputs">
          <input type="search" id="picker-search" class="text-input" placeholder="Search statue..." value="${pickerSearch}" />
          <label class="wave-input-wrap">
            <span class="small muted">Amber Wave Days:</span>
            <input type="number" id="amber-days" class="num-input" min="1" max="60" value="${state.amberWaveDays}" />
          </label>
        </div>
      </div>
      <div class="picker-grid">
    `;

    for (const s of filtered) {
      const totalEggs = Object.values(s.eggs).reduce((a, b) => a + b, 0);
      const feas = Scheduler.checkFeasibility(s, state.islands, state.amberWaveDays);
      const activeCount = state.activeStatues.filter((a) => a.statueId === s.id).length;

      const eggPreview = Object.entries(s.eggs)
        .map(([mId, qty]) => `${qty}× ${(window.MSM.MONSTERS[mId] || { name: mId }).name}`)
        .join(", ");

      html += `
        <div class="card statue-card">
          <div class="statue-card-top">
            <div>
              <h3>${s.name}</h3>
              <span class="pill ${s.type === "Wublin" ? "pill-wublin" : "pill-amber"}">${s.type}</span>
              <span class="muted small"> · ${totalEggs} eggs</span>
            </div>
            <button class="btn btn-primary btn-sm" data-add="${s.id}">
              + Add${activeCount > 0 ? ` (${activeCount})` : ""}
            </button>
          </div>
          <div class="feas-badge feas-${feas.status}">${feas.label}</div>
          <div class="egg-preview muted small">${eggPreview}</div>
        </div>
      `;
    }

    html += `</div>`;
    container.innerHTML = html;

    container.querySelectorAll("[data-filter]").forEach((btn) =>
      btn.addEventListener("click", () => {
        pickerFilter = btn.dataset.filter;
        render();
      })
    );
    const searchEl = container.querySelector("#picker-search");
    searchEl.addEventListener("input", (e) => {
      pickerSearch = e.target.value;
      render();
      const refocused = document.getElementById("picker-search");
      if (refocused) {
        refocused.focus();
        refocused.setSelectionRange(refocused.value.length, refocused.value.length);
      }
    });
    container.querySelector("#amber-days").addEventListener("change", (e) => {
      state.amberWaveDays = Math.max(1, Number(e.target.value) || 14);
      saveState();
      render();
    });
    container.querySelectorAll("[data-add]").forEach((btn) =>
      btn.addEventListener("click", () => addStatue(btn.dataset.add))
    );
  }

  function renderIslands(container) {
    const groups = ["Natural", "Fire", "Magical", "Mirror Natural", "Mirror Magical"];

    let html = `
      <div class="card settings-bar">
        <div>
          <div class="section-title">My Islands & Breeding Structures</div>
          <div class="muted small">Toggle the islands you own. Changes apply to new statues or when you tap <strong>Rebalance Remaining</strong>.</div>
        </div>
        <div class="settings-actions">
          <button class="btn btn-secondary btn-sm" id="btn-export">Export Backup</button>
          <label class="btn btn-secondary btn-sm file-btn">
            Import Backup
            <input type="file" id="input-import" accept=".json" hidden />
          </label>
          <button class="btn btn-danger btn-sm" id="btn-reset">Reset All</button>
        </div>
      </div>
    `;

    for (const group of groups) {
      const groupIslands = window.MSM.ISLANDS.filter((i) => i.group === group);
      html += `
        <div class="island-group-header">
          <h3>${group} Islands</h3>
          <div class="group-btns">
            <button class="btn-mini" data-group-on="${group}">Enable All</button>
            <button class="btn-mini" data-group-off="${group}">Disable All</button>
          </div>
        </div>
        <div class="setup-grid">
      `;

      for (const isl of groupIslands) {
        const cfg = state.islands[isl.id];
        html += `
          <div class="card setup-card ${cfg.unlocked ? "" : "setup-locked"}">
            <div class="setup-card-top">
              <label class="switch-row">
                <input type="checkbox" data-isl-toggle="${isl.id}" ${cfg.unlocked ? "checked" : ""} />
                <strong>${isl.name}</strong>
              </label>
            </div>
            ${
              cfg.unlocked
                ? `
                  <div class="setup-controls">
                    <div class="seg-control">
                      <button class="${cfg.structures === 1 ? "active" : ""}" data-struct="${isl.id}" data-val="1">1 Struct</button>
                      <button class="${cfg.structures === 2 ? "active" : ""}" data-struct="${isl.id}" data-val="2">2 Structs</button>
                    </div>
                    <button class="enh-btn ${cfg.enhanced ? "active" : ""}" data-enh="${isl.id}">
                      ${cfg.enhanced ? "⚡ Enhanced (-25%)" : "Standard"}
                    </button>
                  </div>
                `
                : `<div class="muted small">Locked / Not used</div>`
            }
          </div>
        `;
      }
      html += `</div>`;
    }

    container.innerHTML = html;

    container.querySelector("#btn-export").addEventListener("click", exportBackup);
    container.querySelector("#input-import").addEventListener("change", (e) => {
      if (e.target.files[0]) importBackup(e.target.files[0]);
    });
    container.querySelector("#btn-reset").addEventListener("click", resetAll);

    container.querySelectorAll("[data-group-on]").forEach((btn) =>
      btn.addEventListener("click", () => toggleIslandGroup(btn.dataset.groupOn, true))
    );
    container.querySelectorAll("[data-group-off]").forEach((btn) =>
      btn.addEventListener("click", () => toggleIslandGroup(btn.dataset.groupOff, false))
    );
    container.querySelectorAll("[data-isl-toggle]").forEach((chk) =>
      chk.addEventListener("change", () => toggleIsland(chk.dataset.islToggle))
    );
    container.querySelectorAll("[data-struct]").forEach((btn) =>
      btn.addEventListener("click", () =>
        setIslandStructures(btn.dataset.struct, Number(btn.dataset.val))
      )
    );
    container.querySelectorAll("[data-enh]").forEach((btn) =>
      btn.addEventListener("click", () => toggleIslandEnhanced(btn.dataset.enh))
    );
  }

  function render() {
    renderTabs();
    const main = document.getElementById("main-content");
    if (!main) return;
    if (state.activeTab === "plan") renderActivePlan(main);
    else if (state.activeTab === "picker") renderPicker(main);
    else renderIslands(main);
  }

  // Init
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });
    render();

    // Register Service Worker for offline iPad PWA support (only over http/https)
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
        console.warn("SW registration failed:", err);
      });
    }
  });
})();
