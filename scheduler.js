// Scheduling "Brain" for My Singing Monsters Zapping Planner
// Handles unit-level egg splitting, load balancing across islands,
// feasibility checks, and Pre-Breed First recommendations.
window.MSM = window.MSM || {};

(function () {
  const ENHANCED_FACTOR = 0.75;

  function getBreedHours(monsterId, islandConfig) {
    const monster = window.MSM.MONSTERS[monsterId];
    if (!monster) return 0;
    return islandConfig && islandConfig.enhanced
      ? monster.hours * ENHANCED_FACTOR
      : monster.hours;
  }

  function formatHours(hours) {
    if (hours <= 0) return "0m";
    const totalMinutes = Math.round(hours * 60);
    if (totalMinutes < 60) return `${totalMinutes}m`;
    const d = Math.floor(totalMinutes / (60 * 24));
    const h = Math.floor((totalMinutes % (60 * 24)) / 60);
    const m = totalMinutes % 60;
    if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }

  function getStatueDays(statue, amberWaveDays) {
    if (statue.days === "wave") return Number(amberWaveDays) || 14;
    return statue.days; // number or null (no limit)
  }

  // Returns unlocked islands eligible for a given monster
  function getEligibleUnlockedIslands(monsterId, islandConfigs) {
    const monster = window.MSM.MONSTERS[monsterId];
    if (!monster) return [];
    return monster.islands.filter(
      (islandId) => islandConfigs[islandId] && islandConfigs[islandId].unlocked
    );
  }

  // Builds initial parallel breeding-structure load map from existing active tasks
  function buildSlotLoads(islandConfigs, existingTasks) {
    const slotLoads = {};
    for (const island of window.MSM.ISLANDS) {
      const cfg = islandConfigs[island.id];
      if (!cfg || !cfg.unlocked) continue;
      const slots = cfg.structures === 2 ? 2 : 1;
      slotLoads[island.id] = new Array(slots).fill(0);
    }

    if (existingTasks && existingTasks.length) {
      for (const task of existingTasks) {
        const remaining = Math.max(0, task.count - task.done);
        if (remaining === 0 || !slotLoads[task.islandId]) continue;
        const cfg = islandConfigs[task.islandId];
        const breedTime = getBreedHours(task.monsterId, cfg);
        const slots = slotLoads[task.islandId];
        for (let i = 0; i < remaining; i++) {
          let minIdx = 0;
          for (let s = 1; s < slots.length; s++) {
            if (slots[s] < slots[minIdx]) minIdx = s;
          }
          slots[minIdx] += breedTime;
        }
      }
    }
    return slotLoads;
  }

  /**
   * Splits a list of required egg units ONE BY ONE across unlocked islands
   * to minimize the bottleneck (makespan) across all breeding structures.
   *
   * units: Array of { instanceId, statueId, monsterId }
   * Returns grouped tasks: Array of { id, instanceId, statueId, monsterId, islandId, count, done }
   */
  function assignEggUnits(units, islandConfigs, existingTasks) {
    const slotLoads = buildSlotLoads(islandConfigs, existingTasks);

    // Sort units: most restricted (fewest unlocked islands) first, then longest base breeding time first
    const sortedUnits = [...units].sort((a, b) => {
      const eligA = getEligibleUnlockedIslands(a.monsterId, islandConfigs).length;
      const eligB = getEligibleUnlockedIslands(b.monsterId, islandConfigs).length;
      if (eligA !== eligB) return eligA - eligB;
      const hA = (window.MSM.MONSTERS[a.monsterId] || { hours: 0 }).hours;
      const hB = (window.MSM.MONSTERS[b.monsterId] || { hours: 0 }).hours;
      return hB - hA;
    });

    const grouped = new Map();

    for (const unit of sortedUnits) {
      const eligible = getEligibleUnlockedIslands(unit.monsterId, islandConfigs);
      let chosenIsland = "unassigned";

      if (eligible.length > 0) {
        let bestIsland = eligible[0];
        let bestFinish = Infinity;
        let bestSlotIdx = 0;

        for (const islandId of eligible) {
          const slots = slotLoads[islandId];
          if (!slots) continue;
          let minIdx = 0;
          for (let s = 1; s < slots.length; s++) {
            if (slots[s] < slots[minIdx]) minIdx = s;
          }
          const breedTime = getBreedHours(unit.monsterId, islandConfigs[islandId]);
          const projectedFinish = slots[minIdx] + breedTime;
          if (projectedFinish < bestFinish) {
            bestFinish = projectedFinish;
            bestIsland = islandId;
            bestSlotIdx = minIdx;
          }
        }

        chosenIsland = bestIsland;
        slotLoads[bestIsland][bestSlotIdx] += getBreedHours(
          unit.monsterId,
          islandConfigs[bestIsland]
        );
      }

      const key = `${unit.instanceId}__${unit.monsterId}__${chosenIsland}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          id: key,
          instanceId: unit.instanceId,
          statueId: unit.statueId,
          monsterId: unit.monsterId,
          islandId: chosenIsland,
          count: 0,
          done: 0,
        });
      }
      grouped.get(key).count += 1;
    }

    return Array.from(grouped.values());
  }

  /**
   * Creates initial tasks for a newly added statue instance.
   */
  function scheduleNewStatue(instance, statue, islandConfigs, existingTasks) {
    const units = [];
    for (const [monsterId, qty] of Object.entries(statue.eggs)) {
      for (let i = 0; i < qty; i++) {
        units.push({
          instanceId: instance.instanceId,
          statueId: statue.id,
          monsterId,
        });
      }
    }
    return assignEggUnits(units, islandConfigs, existingTasks);
  }

  /**
   * Rebalances ONLY unchecked eggs across currently unlocked islands,
   * preserving all completed ("done") counts in place.
   */
  function rebalanceRemainingTasks(activeTasks, islandConfigs) {
    const keptCompleted = [];
    const remainingUnits = [];

    for (const task of activeTasks) {
      if (task.done > 0) {
        keptCompleted.push({
          ...task,
          count: task.done,
        });
      }
      const rem = Math.max(0, task.count - task.done);
      for (let i = 0; i < rem; i++) {
        remainingUnits.push({
          instanceId: task.instanceId,
          statueId: task.statueId,
          monsterId: task.monsterId,
        });
      }
    }

    const newlyAssigned = assignEggUnits(remainingUnits, islandConfigs, []);

    // Merge newly assigned remaining tasks with any kept completed tasks on the same island
    const merged = new Map();
    for (const t of keptCompleted) {
      merged.set(t.id, { ...t });
    }
    for (const t of newlyAssigned) {
      if (merged.has(t.id)) {
        merged.get(t.id).count += t.count;
      } else {
        merged.set(t.id, { ...t });
      }
    }

    return Array.from(merged.values());
  }

  /**
   * Computes feasibility for a single statue against the user's current islands.
   */
  function checkFeasibility(statue, islandConfigs, amberWaveDays) {
    const units = [];
    let missingCount = 0;
    for (const [monsterId, qty] of Object.entries(statue.eggs)) {
      const eligible = getEligibleUnlockedIslands(monsterId, islandConfigs);
      if (eligible.length === 0) missingCount += qty;
      for (let i = 0; i < qty; i++) {
        units.push({ instanceId: "sim", statueId: statue.id, monsterId });
      }
    }

    if (missingCount > 0) {
      return {
        status: "missing",
        label: `Missing islands (${missingCount} eggs)`,
        estHours: Infinity,
      };
    }

    const simTasks = assignEggUnits(units, islandConfigs, []);
    const loads = buildSlotLoads(islandConfigs, simTasks);
    let maxHours = 0;
    for (const slots of Object.values(loads)) {
      for (const h of slots) {
        if (h > maxHours) maxHours = h;
      }
    }

    const limitDays = getStatueDays(statue, amberWaveDays);
    if (limitDays === null) {
      return {
        status: "ok",
        label: `Est. ${formatHours(maxHours)} · No time limit`,
        estHours: maxHours,
      };
    }

    const limitHours = limitDays * 24;
    if (maxHours <= limitHours * 0.8) {
      return {
        status: "ok",
        label: `Est. ${formatHours(maxHours)} / ${limitDays}d limit`,
        estHours: maxHours,
      };
    } else if (maxHours <= limitHours) {
      return {
        status: "tight",
        label: `Tight: ${formatHours(maxHours)} / ${limitDays}d`,
        estHours: maxHours,
      };
    } else {
      return {
        status: "hard",
        label: `Pre-breed needed: ${formatHours(maxHours)} / ${limitDays}d`,
        estHours: maxHours,
      };
    }
  }

  /**
   * Computes remaining deadline hours for an active statue instance (used for sorting).
   */
  function getUrgencyHours(instance, statue, amberWaveDays) {
    const limitDays = getStatueDays(statue, amberWaveDays);
    if (limitDays === null) return 999999; // No timer
    if (statue.type === "Amber") return limitDays * 24;
    if (instance.startedAt) {
      const elapsedHours = (Date.now() - instance.startedAt) / (1000 * 60 * 60);
      return Math.max(0, limitDays * 24 - elapsedHours);
    }
    return limitDays * 24;
  }

  /**
   * Returns Pre-Breed recommendations for unstarted Wublins:
   * picks the longest-breeding eggs (>= 12h, or top longest if all are short).
   */
  function getPreBreedRecommendations(activeStatues, activeTasks, statuesById) {
    const recs = [];
    for (const inst of activeStatues) {
      const statue = statuesById[inst.statueId];
      if (!statue || statue.type !== "Wublin" || inst.startedAt) continue;

      const instTasks = activeTasks.filter(
        (t) => t.instanceId === inst.instanceId && t.done < t.count
      );
      if (!instTasks.length) continue;

      let maxH = 0;
      for (const t of instTasks) {
        const h = (window.MSM.MONSTERS[t.monsterId] || { hours: 0 }).hours;
        if (h > maxH) maxH = h;
      }

      const threshold = maxH >= 24 ? 24 : maxH >= 12 ? 12 : maxH;
      const topTasks = instTasks.filter((t) => {
        const h = (window.MSM.MONSTERS[t.monsterId] || { hours: 0 }).hours;
        return h >= threshold;
      });

      if (topTasks.length) {
        recs.push({
          instance: inst,
          statue,
          tasks: topTasks,
        });
      }
    }
    return recs;
  }

  window.MSM.Scheduler = {
    getBreedHours,
    formatHours,
    getStatueDays,
    getEligibleUnlockedIslands,
    buildSlotLoads,
    scheduleNewStatue,
    rebalanceRemainingTasks,
    checkFeasibility,
    getUrgencyHours,
    getPreBreedRecommendations,
  };
})();
