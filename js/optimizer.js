import { summarizeSetPlan } from './set-plan.js?v=6bd2a0de4f0d';

export function optimize(state, catalog) {
  const priorities = new Map(catalog.rules.priorities.map(p => [p.id, p.weight]));
  const demand = new Map();
  let done = 0, unset = 0;
  const addDemand = (discId, count, priority, target) => {
    if (!demand.has(discId)) demand.set(discId, { discId, count: 0, score: 0, targets: [] });
    const need = demand.get(discId);
    need.count += count;
    need.score += priorities.get(priority) * count;
    need.targets.push(target);
  };
  let flexible = 0;
  for (const char of state.chars) {
    const plan = summarizeSetPlan(char);
    char.slots.forEach((slot, i) => {
      if (slot.done && (slot.discId || !plan.active)) done++;
      if (!slot.discId) { unset++; return; }
      if (slot.done) return;
      addDemand(slot.discId, 1, slot.priority, { characterId: char.characterId, slot: i + 1, main: slot.main, priority: slot.priority });
    });
    if (plan.feasible) for (const goal of plan.goals) {
      if (!goal.missing) continue;
      addDemand(goal.discId, goal.missing, plan.priority, { characterId: char.characterId, slot: null, slots: plan.candidates, count: goal.missing, main: '', priority: plan.priority, flexible: true });
      flexible += goal.missing;
    }
  }
  const stages = catalog.stages;
  const ranking = stages.map((stage, i) => {
    const needs = stage.discIds.map(id => demand.get(id));
    return { ...stage, count: needs.reduce((sum, n) => sum + (n?.count ?? 0), 0), score: needs.reduce((sum, n) => sum + (n?.score ?? 0), 0), both: needs.every(Boolean), order: i };
  }).filter(stage => stage.score > 0).sort((a, b) => b.score - a.score || Number(b.both) - Number(a.both) || b.count - a.count || a.order - b.order);
  const tuning = [...demand.values()].map(need => {
    const sources = stages.filter(stage => stage.discIds.includes(need.discId)).map(stage => {
      const partnerId = stage.discIds.find(id => id !== need.discId);
      return { stageId: stage.id, name: stage.name, partnerId, partnerCount: demand.get(partnerId)?.count ?? 0 };
    });
    const paired = sources.some(source => source.partnerCount > 0);
    return { ...need, sources, route: !sources.length ? 'no-stage' : paired ? 'paired' : 'one-sided' };
  }).sort((a, b) => Number(a.route === 'paired') - Number(b.route === 'paired') || catalog.discs.findIndex(d => d.id === a.discId) - catalog.discs.findIndex(d => d.id === b.discId));
  const { economy } = catalog.rules;
  const totalMasters = state.economy.hiFi + state.economy.salvage * economy.salvagePerSDisc;
  const cost = state.economy.mode === 'slot' ? economy.slotTuningCost : economy.randomTuningCost;
  return { demand, ranking, tuning, done, unset, flexible, total: state.chars.length * 6, pending: [...demand.values()].reduce((n, d) => n + d.count, 0), budget: { totalMasters, cost, attempts: Math.floor(totalMasters / cost), remainder: totalMasters % cost } };
}
