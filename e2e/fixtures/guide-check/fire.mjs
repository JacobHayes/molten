// An automation that makes a move: say how each of the forge's is set, run each now as its owner, and say what the
// tender made of it and which records the app it names has afterwards.
export default async ({ sleep, all, move, forge }) => {
  const automations = `automations_${forge}`;
  const out = [];
  for (const row of await all(automations, "Automation")) {
    const f = row.fields;
    const one = { id: row.id, status: f.status, does: f.does, app: f.app, record: f.record, move: f.move_name, input: f.input, plan: f.plan, zone: f.zone, next: new Date(f.next).toISOString(), cycle: f.cycle, wall: f.wall };
    const ran = await move("Automation", row.id, "run_now", {}, automations);
    one.run_now = ran.http === 200 ? "ok" : ran.message;
    for (let i = 0; i < 100 && ran.http === 200; i++) {
      await sleep(200);
      const now = (await all(automations, "Automation")).find((r) => r.id === row.id).fields;
      if (now.state === "Idle" && now.history.length > 0) { one.fired = now.history.at(-1); break; }
    }
    if (f.app && f.record) one.records = (await all(f.app, f.record).catch((e) => [{ fields: String(e.message) }])).map((r) => r.fields);
    out.push(one);
  }
  return out;
};
