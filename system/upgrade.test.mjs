// What becomes of the owner of a server that an earlier Molten was run on.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startStack } from "../scripts/dev.mjs";
import { OWN_AT_NODE } from "./address.mjs";

/** The server's record as earlier versions kept it, whose owner had a grant. `more` is the field beside it, which the claim sets to `held`. */
const earlier = (more, none, held) => `
@temper.automaton(name: "molten_system", visibility: "private", roles: ["system", "owner"])
@temper.statement("permit role(system) on automaton propose")
@temper.statement("permit role(system) on automaton deploy")
@temper.statement("permit role(system) on Install moves [prepare]")
@temper.statement("permit role(system) on Install read *")
@temper.statement("permit person on Install moves [claim]")
@temper.statement("permit role(owner) on Install read [status]")

pub enum InstallStatus { Unclaimed, Claimed }

@derive(temper.Entity)
pub struct Install {
    pub status: InstallStatus,
    pub setup_code: String,
    ${more},
}

@derive(temper.Transitions)
impl Install {
    @temper.action
    pub fn prepare(setup_code: String) -> Install {
        Install { status: InstallStatus.Unclaimed, setup_code: setup_code, ${none} }
    }

    @temper.action
    pub fn claim(mut self, setup_code: String, ctx: temper.Context) {
        if self.status != InstallStatus.Unclaimed || setup_code != self.setup_code {
            fail "No."
        }
        temper.give_grant(ctx.user(), role("owner"))
        ${held}
        self.setup_code = ""
        self.status = InstallStatus.Claimed
    }
}
`;

const SHAPES = {
  "in a field of its own, as up to 0.4.0": earlier("pub owner: Option<User>", "owner: None", "self.owner = Some(ctx.user())"),
  "by the grant alone, as data of 0.4.0 has it that 0.5.0 took over": earlier("@temper.initial([])\n    pub owners: Set<User>", "owners: Set()", ""),
};

for (const [shape, source] of Object.entries(SHAPES)) {
  test(`an upgrade puts the owner on the list of owners, where they were kept ${shape}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "molten-test-"));
    let stack;
    const start = async (more = {}) => { stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false, ...more }); };
    const ask = async (claims, method, path, body) => {
      const headers = { Authorization: `Bearer ${stack.token(claims)}`, "Idempotency-Key": randomBytes(12).toString("hex") };
      const said = await fetch(`${stack.url.node}${OWN_AT_NODE}/${path}`, { method, headers, body: body && JSON.stringify(body) });
      return { http: said.status, ...(await said.json()) };
    };
    const [ada, bob, system] = [{ subject: "p-ada" }, { subject: "p-bob" }, { subject: "test", roles: ["system"] }];
    const owners = async () => (await ask(system, "GET", "Install('main')")).fields.owners.sort();
    try {
      await start({ source });
      assert.equal((await ask(ada, "POST", "Install('main')/App.claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] })).http, 200);
      await stack.stop();

      await start();
      assert.equal(stack.ownerLink, null, "nobody is asked to claim it again");
      assert.deepEqual(await owners(), ["p-ada"]);
      assert.equal((await ask(ada, "POST", "Forge('home')/App.found", { title: "Home", name: "Ada" })).http, 200);
      assert.notEqual((await ask(bob, "POST", "Forge('his')/App.found", { title: "His", name: "Bob" })).http, 200);
      // The list is all there is: who is taken off it owns nothing, also after another start.
      assert.equal((await ask(ada, "POST", "Install('main')/App.add_owner", { who: "p-bob" })).http, 200);
      assert.equal((await ask(bob, "POST", "Install('main')/App.remove_owner", { who: "p-ada" })).http, 200);
      await stack.stop();
      await start();
      assert.deepEqual(await owners(), ["p-bob"]);
      assert.notEqual((await ask(ada, "POST", "Forge('more')/App.found", { title: "More", name: "Ada" })).http, 200);
    } finally {
      await stack?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
