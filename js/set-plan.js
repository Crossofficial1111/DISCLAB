export const PLAN_LAYOUTS = {
  '4-2': { label: '4＋2', counts: [4, 2] },
  '2-2-2': { label: '2＋2＋2', counts: [2, 2, 2] }
};

export function emptySetPlan() { return { mode: '', sets: [], priority: 'normal' }; }

/** Normalize the first release's four/two format without discarding slot data. */
export function normalizeSetPlan(raw) {
  if (raw === undefined) return emptySetPlan();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('セット構成が不正です。');
  if (raw.mode === undefined) return { mode: '4-2', sets: [raw.four, raw.two], priority: raw.priority };
  return { mode: raw.mode, sets: Array.isArray(raw.sets) ? [...raw.sets] : raw.sets, priority: raw.priority };
}

export function validateSetPlan(raw, catalog) {
  const plan = normalizeSetPlan(raw);
  const counts = PLAN_LAYOUTS[plan.mode]?.counts ?? [];
  if (!['', '4-2', '2-2-2'].includes(plan.mode) || !Array.isArray(plan.sets) || plan.sets.length !== counts.length || !plan.sets.every(id => typeof id === 'string' && (!id || catalog.discs.some(d => d.id === id))) || !catalog.rules.priorities.some(p => p.id === plan.priority)) throw new Error('セット構成が不正です。');
  const chosen = plan.sets.filter(Boolean);
  if (new Set(chosen).size !== chosen.length) throw new Error('目標構成には異なるディスクを選択してください。');
  return plan;
}

/** Derive flexible demand without assigning an arbitrary set to a specific slot. */
export function summarizeSetPlan(character) {
  const plan = normalizeSetPlan(character.setPlan);
  const layout = PLAN_LAYOUTS[plan.mode];
  const candidates = character.slots.flatMap((slot, i) => !slot.discId && !slot.done ? [i + 1] : []);
  const goals = (layout?.counts ?? []).flatMap((count, index) => {
    const discId = plan.sets[index];
    if (!discId) return [];
    const assigned = character.slots.filter(slot => slot.discId === discId);
    return [{ index, discId, count, assigned: assigned.length,
      done: assigned.filter(slot => slot.done).length,
      missing: Math.max(0, count - assigned.length),
      pending: Math.max(0, count - assigned.filter(slot => slot.done).length) }];
  });
  const active = goals.length > 0;
  const missing = goals.reduce((sum, goal) => sum + goal.missing, 0);
  const feasible = missing <= candidates.length;
  const issues = [];
  if (active) {
    if (!feasible) issues.push('構成を満たす空き部位が足りません。セットの割り当てと完了状態を確認してください。部位未定分は集計を停止しています。');
    for (const goal of goals) if (goal.assigned > goal.count) issues.push(`${goal.count}セット側に${goal.assigned}部位が割り当てられています。`);
    const outside = character.slots.flatMap((slot, i) => slot.discId && !goals.some(goal => goal.discId === slot.discId) ? [i + 1] : []);
    // A partial plan leaves room for another set.
    if (goals.length === layout.counts.length && outside.length) issues.push(`${outside.join('・')}番は目標構成以外のセットです。`);
    const unnamedDone = character.slots.flatMap((slot, i) => !slot.discId && slot.done ? [i + 1] : []);
    if (unnamedDone.length) issues.push(`${unnamedDone.join('・')}番はセット未選択のまま完了しています。構成の完成枚数には含めません。`);
  }
  return { mode: plan.mode, active, goals, candidates, missing, feasible, issues, priority: plan.priority };
}
