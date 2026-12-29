import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Hono } from "hono";
import initSqlJs from "sql.js";

import { registerChannelRoutes } from "../worker/src/api/channels.js";

const SQL = await initSqlJs();

function createRouteHarness(resultSets = []) {
	const calls = [];
	let resultIndex = 0;
	const db = {
		prepare(sql) {
			const call = { sql, binds: [], ran: false };
			calls.push(call);
			return {
				bind(...binds) {
					call.binds = binds;
					return this;
				},
				async all() {
					return { results: resultSets[resultIndex++] || [] };
				},
				async run() {
					call.ran = true;
					return { meta: { last_row_id: 7 } };
				},
			};
		},
		async batch() {
			return Array.from({ length: 5 }, () => ({ meta: { changes: 1 } }));
		},
	};
	const app = new Hono();
	app.use("*", async (c, next) => {
		c.set("session", { userId: 1, displayName: "Admin", isAdmin: true });
		await next();
	});
	registerChannelRoutes(app);

	return {
		calls,
		request(path, init) {
			return app.fetch(new Request(`https://example.com${path}`, init), { DB: db });
		},
	};
}

test("新库 schema 不再种子化 general，也不再创建系统群触发器", () => {
	const db = new SQL.Database();
	db.exec(readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"));
	assert.equal(
		db.exec("SELECT COUNT(*) FROM channels WHERE name = 'general'")[0].values[0][0],
		0,
	);
	assert.deepEqual(
		db.exec("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%general%'"),
		[],
	);
	// 建号不再自动产生任何成员关系。
	db.exec(
		"INSERT INTO users (username, password_hash, password_salt, display_name) VALUES ('fresh', 'hash', 'salt', 'Fresh')",
	);
	assert.equal(db.exec("SELECT COUNT(*) FROM channel_members")[0].values[0][0], 0);
	db.close();
});

test("名为 general 的群如今可创建、改名、移除成员与删除，与普通群无异", async () => {
	const create = createRouteHarness();
	const created = await create.request("/api/channels", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "General", kind: "public" }),
	});
	assert.equal(created.status, 200);
	assert.equal((await created.json()).channel.name, "General");

	const rename = createRouteHarness([[{ id: 1, name: "general", kind: "public" }], [{ role: "owner" }], [{ id: 1, name: "announcements", kind: "public", avatar_key: null }]]);
	const renamed = await rename.request("/api/channels/1", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ name: "announcements" }),
	});
	assert.equal(renamed.status, 200);

	const remove = createRouteHarness([[{ id: 1, name: "general", kind: "public" }], [{ role: "owner" }], [{ role: "member" }], []]);
	const removed = await remove.request("/api/channels/1/members/2", { method: "DELETE" });
	assert.equal(removed.status, 200);

	for (const path of ["/api/channels/1", "/api/admin/channels/1"]) {
		const harness = createRouteHarness([[{ id: 1, name: "general", kind: "public" }], [{ role: "owner" }]]);
		const response = await harness.request(path, { method: "DELETE" });
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), { ok: true });
	}
});
