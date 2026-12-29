import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import initSqlJs from "sql.js";
import { createSession, hashPassword } from "../worker/src/auth.js";
import worker from "../worker/src/index.js";
import { createD1Adapter, createKvAdapter } from "./support/d1.js";

const SQL = await initSqlJs();
const schema = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");
const password = await hashPassword("password");

async function harness() {
	const database = new SQL.Database();
	database.exec(schema);
	const users = [
		["alice", "Alice"],
		["bob", "Bob"],
		["carol", "Same name"],
		["dave", "Same name"],
		["eve", "Eve"],
	];
	for (const [username, displayName] of users) {
		database.run(
			"INSERT INTO users (username, display_name, password_hash, password_salt) VALUES (?, ?, ?, ?)",
			[username, displayName, password.hash, password.salt],
		);
	}
	const env = { DB: createD1Adapter(database), SESSIONS: createKvAdapter() };
	const sessions = {};
	for (const id of [1, 2, 3, 4, 5]) {
		sessions[id] = await createSession(env, {
			id, username: users[id - 1][0], display_name: users[id - 1][1], is_super_admin: 0, session_version: 0,
		});
	}
	async function request(path, { token, method = "GET", body } = {}) {
		const response = await worker.fetch(new Request(`https://edgechat.test/api${path}`, {
			method,
			headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		}), env, {});
		return { status: response.status, payload: await response.json() };
	}
	return { database, sessions, request };
}

const alice = (h) => h.sessions[1].token;
const bob = (h) => h.sessions[2].token;
const carol = (h) => h.sessions[3].token;
const eve = (h) => h.sessions[5].token;

test("用户搜索只接受精确相等：用户名大小写不敏感，昵称同名返回全部候选", async () => {
	const h = await harness();
	assert.equal((await h.request("/users/search", { token: "" })).status, 401);
	assert.deepEqual(await h.request("/users/search", { token: alice(h) }), { status: 200, payload: { users: [] } });
	assert.deepEqual(await h.request("/users/search?q=", { token: alice(h) }), { status: 200, payload: { users: [] } });
	assert.deepEqual(await h.request("/users/search?q=%20%20", { token: alice(h) }), { status: 200, payload: { users: [] } });

	const byUsername = await h.request("/users/search?q=ALICE", { token: bob(h) });
	assert.equal(byUsername.status, 200);
	assert.deepEqual(byUsername.payload.users.map((user) => user.username), ["alice"]);
	assert.deepEqual(Object.keys(byUsername.payload.users[0]).sort(), ["avatarUrl", "displayName", "id", "username"]);

	const byDisplayName = await h.request("/users/search?q=Same%20name", { token: alice(h) });
	assert.equal(byDisplayName.status, 200);
	assert.deepEqual(byDisplayName.payload.users.map((user) => user.username), ["carol", "dave"]);

	const partial = await h.request("/users/search?q=ali", { token: bob(h) });
	assert.equal(partial.status, 404);
	assert.equal(partial.payload.error, "该用户不存在");
	const missing = await h.request("/users/search?q=nobody", { token: alice(h) });
	assert.equal(missing.status, 404);
	assert.equal(missing.payload.error, "该用户不存在");
});

test("搜索不泄露拉黑关系：任一方向拉黑都按查无此人处理", async () => {
	const h = await harness();
	h.database.run("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (2, 1)");
	const blockedByTarget = await h.request("/users/search?q=alice", { token: bob(h) });
	assert.equal(blockedByTarget.status, 404);
	assert.equal(blockedByTarget.payload.error, "该用户不存在");
	h.database.run("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (1, 3)");
	const blockedByMe = await h.request("/users/search?q=carol", { token: alice(h) });
	assert.equal(blockedByMe.status, 404);
});

test("好友请求全生命周期：发送、重复发送、同意、拒绝后重发、撤回", async () => {
	const h = await harness();
	const send = (token, targetUserId) => h.request("/friend-requests", { token, method: "POST", body: { targetUserId } });

	const created = await send(alice(h), 2);
	assert.equal(created.status, 200);
	assert.equal(created.payload.request.status, "pending");
	assert.equal(created.payload.request.targetId, 2);
	assert.equal(created.payload.request.requesterId, 1);
	assert.equal(created.payload.created, true);

	const duplicate = await send(alice(h), 2);
	assert.equal(duplicate.status, 200);
	assert.equal(duplicate.payload.created, false);
	assert.equal(duplicate.payload.request.status, "pending");
	assert.equal((await h.request("/friend-requests/outgoing", { token: alice(h) })).payload.requests.length, 1);

	const incoming = await h.request("/friend-requests/incoming", { token: bob(h) });
	assert.equal(incoming.status, 200);
	assert.equal(incoming.payload.requests.length, 1);
	assert.equal(incoming.payload.requests[0].user.username, "alice");

	assert.equal((await h.request(`/friend-requests/${incoming.payload.requests[0].id}/accept`, { token: alice(h), method: "POST" })).status, 403, "只有目标本人可操作");
	const accepted = await h.request(`/friend-requests/${incoming.payload.requests[0].id}/accept`, { token: bob(h), method: "POST" });
	assert.equal(accepted.status, 200);
	assert.equal(accepted.payload.request.status, "accepted");
	assert.deepEqual((await h.request("/contacts", { token: alice(h) })).payload.users.map((user) => user.username), ["bob"]);
	assert.equal((await h.request(`/friend-requests/${incoming.payload.requests[0].id}/accept`, { token: bob(h), method: "POST" })).status, 400, "已处理不可重复操作");

	const again = await send(alice(h), 2);
	assert.equal(again.status, 200);
	assert.equal(again.payload.request.status, "accepted");
	assert.equal(again.payload.created, false);

	// 拒绝后可重发，重发把旧行改回 pending。
	const toCarol = await send(alice(h), 3);
	assert.equal(toCarol.status, 200);
	const carolIncoming = await h.request("/friend-requests/incoming", { token: carol(h) });
	const rejected = await h.request(`/friend-requests/${carolIncoming.payload.requests[0].id}/reject`, { token: carol(h), method: "POST" });
	assert.equal(rejected.status, 200);
	assert.equal(rejected.payload.request.status, "rejected");
	assert.deepEqual((await h.request("/contacts", { token: alice(h) })).payload.users.map((user) => user.username), ["bob"]);
	const resend = await send(alice(h), 3);
	assert.equal(resend.status, 200);
	assert.equal(resend.payload.request.status, "pending");
	assert.equal(resend.payload.created, false);

	// 撤回：只有请求方可撤回已发出的 pending 请求。
	const carolPending = (await h.request("/friend-requests/incoming", { token: carol(h) })).payload.requests[0];
	assert.equal((await h.request(`/friend-requests/${carolPending.id}`, { token: bob(h), method: "DELETE" })).status, 403);
	const withdrawn = await h.request(`/friend-requests/${carolPending.id}`, { token: alice(h), method: "DELETE" });
	assert.equal(withdrawn.status, 200);
	assert.deepEqual((await h.request("/friend-requests/outgoing", { token: alice(h) })).payload.requests.map((item) => item.user.username), []);
});

test("对方已有 pending 时发送即接受；不能对自己发请求；目标不存在按不存在处理", async () => {
	const h = await harness();
	const eveToAlice = await h.request("/friend-requests", { token: eve(h), method: "POST", body: { targetUserId: 1 } });
	assert.equal(eveToAlice.status, 200);
	const aliceSends = await h.request("/friend-requests", { token: alice(h), method: "POST", body: { targetUserId: 5 } });
	assert.equal(aliceSends.status, 200);
	assert.equal(aliceSends.payload.request.status, "accepted");
	assert.deepEqual((await h.request("/contacts", { token: alice(h) })).payload.users.map((user) => user.username), ["eve"]);

	assert.equal((await h.request("/friend-requests", { token: alice(h), method: "POST", body: { targetUserId: 1 } })).status, 400);
	assert.equal((await h.request("/friend-requests", { token: alice(h), method: "POST", body: { targetUserId: 999 } })).status, 404);
	assert.equal((await h.request("/friend-requests", { token: alice(h), method: "POST", body: {} })).status, 400);
	assert.equal((await h.request("/friend-requests/incoming", { token: "" })).status, 401);
});

test("好友请求被拉黑时按不存在处理；拉黑后已接受的好友仍在通讯录", async () => {
	const h = await harness();
	h.database.run("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (2, 1)");
	assert.equal((await h.request("/friend-requests", { token: alice(h), method: "POST", body: { targetUserId: 2 } })).status, 404);
	h.database.run("INSERT INTO friend_requests (requester_id, target_id, status) VALUES (1, 4, 'accepted')");
	assert.deepEqual((await h.request("/contacts", { token: alice(h) })).payload.users.map((user) => user.username), ["dave"]);
	h.database.run("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (4, 1)");
	assert.deepEqual((await h.request("/contacts", { token: alice(h) })).payload.users.map((user) => user.username), ["dave"], "拉黑不解除好友关系");
});

test("开私聊须是好友：非好友 403，好友可开，既有私聊会话豁免", async () => {
	const h = await harness();
	const nonFriend = await h.request("/dm/open", { token: alice(h), method: "POST", body: { userId: 2 } });
	assert.equal(nonFriend.status, 403);
	assert.equal(nonFriend.payload.error, "请先添加对方为好友");

	h.database.run("INSERT INTO friend_requests (requester_id, target_id, status) VALUES (1, 2, 'accepted')");
	const friend = await h.request("/dm/open", { token: alice(h), method: "POST", body: { userId: 2 } });
	assert.equal(friend.status, 200);
	assert.ok(friend.payload.dm.id);

	// 既有 DM 会话：关系解除后仍能打开，不产生新未经同意的私聊。
	h.database.run("DELETE FROM friend_requests WHERE requester_id = 1 AND target_id = 2");
	const existing = await h.request("/dm/open", { token: alice(h), method: "POST", body: { userId: 2 } });
	assert.equal(existing.status, 200);
	assert.equal(existing.payload.dm.id, friend.payload.dm.id);
});
