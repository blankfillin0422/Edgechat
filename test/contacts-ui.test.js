import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { useContacts } from "../frontend/src/composables/useContacts.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));

function emptyRequests() {
	return {
		async listIncomingFriendRequests() { return { requests: [] }; },
		async listOutgoingFriendRequests() { return { requests: [] }; },
	};
}

test("好友列表按名称稳定排序；首次加载拉好友与收发请求且不重复", async () => {
	const calls = [];
	const contacts = useContacts({
		async getContacts() {
			calls.push("friends");
			return { users: [
				{ id: 4, username: "zulu", displayName: "Same", avatarUrl: "" },
				{ id: 2, username: "alpha", displayName: "Same", avatarUrl: "" },
				{ id: 3, username: "beta", displayName: "Beta", avatarUrl: "" },
			] };
		},
		async listIncomingFriendRequests() { calls.push("incoming"); return { requests: [] }; },
		async listOutgoingFriendRequests() { calls.push("outgoing"); return { requests: [] }; },
	});
	await contacts.load();
	await contacts.load();
	assert.deepEqual(calls, ["friends", "incoming", "outgoing"], "首次加载后不重复读取");
	assert.deepEqual(contacts.friends.value.map((user) => user.id), [3, 2, 4]);
});

test("精确搜索：命中显示结果，查无此人进 notFound，空串不发请求", async () => {
	const calls = [];
	const contacts = useContacts({
		async getContacts() { return { users: [] }; },
		...emptyRequests(),
		async searchUsers(query) {
			calls.push(query);
			if (query === "alice") return { users: [{ id: 1, username: "alice", displayName: "Alice", avatarUrl: "" }] };
			const error = new Error("该用户不存在");
			error.status = 404;
			throw error;
		},
	});
	contacts.query.value = "";
	await contacts.search();
	assert.deepEqual(calls, []);
	assert.equal(contacts.searchState.value, "idle");
	contacts.query.value = "alice";
	await contacts.search();
	assert.equal(contacts.searchState.value, "done");
	assert.deepEqual(contacts.searchResults.value.map((user) => user.id), [1]);
	contacts.query.value = "nobody";
	await contacts.search();
	assert.equal(contacts.searchState.value, "notFound");
	assert.deepEqual(contacts.searchResults.value, []);
	contacts.clearSearch();
	assert.equal(contacts.searchState.value, "idle");
	assert.equal(contacts.query.value, "");
});

test("好友请求收发：同意进入好友列表，拒绝只移除请求，撤回移除发出请求", async () => {
	const alice = { id: 2, username: "alice", displayName: "Alice", avatarUrl: "" };
	const bob = { id: 3, username: "bob", displayName: "Bob", avatarUrl: "" };
	const carol = { id: 4, username: "carol", displayName: "Carol", avatarUrl: "" };
	const contacts = useContacts({
		async getContacts() { return { users: [] }; },
		async listIncomingFriendRequests() {
			return { requests: [
				{ id: 11, requesterId: 2, targetId: 1, status: "pending", createdAt: "", updatedAt: "", user: alice },
				{ id: 12, requesterId: 3, targetId: 1, status: "pending", createdAt: "", updatedAt: "", user: bob },
			] };
		},
		async listOutgoingFriendRequests() {
			return { requests: [
				{ id: 13, requesterId: 1, targetId: 4, status: "pending", createdAt: "", updatedAt: "", user: carol },
			] };
		},
		async sendFriendRequest(userId) {
			return { request: { id: 14, requesterId: 1, targetId: userId, status: "pending", createdAt: "", updatedAt: "" }, created: true };
		},
		async respondFriendRequest() { return { request: {} }; },
		async withdrawFriendRequest() { return { ok: true }; },
	});
	await contacts.load();
	assert.equal(contacts.incoming.value.length, 2);
	assert.equal(contacts.outgoing.value.length, 1);
	assert.equal(await contacts.respondRequest(11, "accept"), true);
	assert.deepEqual(contacts.friends.value.map((user) => user.id), [2]);
	assert.deepEqual(contacts.incoming.value.map((item) => item.id), [12]);
	assert.equal(await contacts.respondRequest(12, "reject"), true);
	assert.deepEqual(contacts.incoming.value, []);
	assert.deepEqual(contacts.friends.value.map((user) => user.id), [2]);
	assert.equal(await contacts.withdrawRequest(13), true);
	assert.deepEqual(contacts.outgoing.value, []);
	const dave = { id: 5, username: "dave", displayName: "Dave", avatarUrl: "" };
	assert.equal(await contacts.sendFriendRequest(dave), true);
	assert.deepEqual(contacts.outgoing.value.map((item) => item.user.id), [5]);
	assert.equal(contacts.isFriend(2), true);
	assert.equal(contacts.isFriend(5), false);
});

test("通讯录失败状态可重试且不会把失败投影为空列表", async () => {
	let calls = 0;
	const contacts = useContacts({
		async getContacts() {
			calls += 1;
			if (calls === 1) throw new Error("offline");
			return { users: [{ id: 1, username: "self", displayName: "Self", avatarUrl: "" }] };
		},
		...emptyRequests(),
	});
	await contacts.load();
	assert.equal(contacts.error.value, "offline");
	assert.equal(contacts.loading.value, false);
	await contacts.load(true);
	assert.equal(contacts.error.value, "");
	assert.equal(contacts.friends.value.length, 1);
	contacts.dispose();
	await flush();
});

test("通讯录页面只渲染头像和一个名字并复用资料卡与工作区生命周期", () => {
	const read = (path) => readFileSync(new URL(`../frontend/src/${path}`, import.meta.url), "utf8");
	const page = read("pages/ContactsPage.vue");
	const chat = read("pages/ChatPage.vue");
	const app = read("App.vue");
	const router = read("router.js");
	assert.match(page, /<UiAvatar/);
	assert.match(page, /<span>\{\{ user\.displayName \|\| user\.username \}\}<\/span>/);
	assert.doesNotMatch(page, /user\.bio|createdAt|lastActive|send-message/);
	assert.match(page, /@click="emit\('openProfile', user\)"/);
	assert.match(page, /min-height:\s*80px/);
	assert.match(page, /text-overflow:\s*ellipsis/);
	assert.match(page, /safe-area-inset-bottom/);
	assert.match(router, /path:\s*'\/contacts'[\s\S]*component:\s*\(\) => import\('\.\/pages\/ChatPage\.vue'\)/);
	assert.match(app, /route\.meta\.workspace \? 'workspace' : route\.path/);
	assert.match(chat, /activeRoom:\s*inboxActiveRoom/);
	assert.match(chat, /roomVisible:\s*computed\(\(\) => !isContactsView\.value\)/);
	assert.match(chat, /inboxActiveRoom = computed\(\(\) => isContactsView\.value \? null : activeRoom\.value\)/);
	assert.match(chat, /watch\(isContactsView,[\s\S]*pauseRoom\(\)[\s\S]*activateRoom\(\)/);
	assert.match(chat, /v-if="!isContactsView" class="chat-main"/);
	assert.match(chat, /v-if="contactsVisited"[\s\S]*v-show="isContactsView"/);
	assert.match(page, /:aria-pressed="view === 'blocked'"/);
	assert.match(page, /@click="unblockContact\(user.id\)"/);
	assert.match(chat, /@unblocked="applyBlockState\(\$event, false\)"/);
	assert.match(page, /contacts\.pendingRequests/);
	assert.match(page, /contacts\.accept/);
	assert.match(page, /contacts\.reject/);
	assert.match(page, /contacts\.withdraw/);
	assert.match(page, /contacts\.addFriend/);
	assert.match(page, /searchState === 'notFound'/);
	assert.match(page, /contacts\.noResults/);
	assert.match(page, /@submit\.prevent="onSearchSubmit"/);
	assert.match(page, /searchResultState\(user\)/);
});

test("拉黑视图按需读取、解除成功后移除，失败保留且可重试", async () => {
	const calls = [];
	let fail = true;
	const friend = { id: 2, username: "alice", displayName: "Alice", avatarUrl: "" };
	const contacts = useContacts({
		async getContacts() { calls.push("all"); return { users: [friend] }; },
		async listIncomingFriendRequests() { calls.push("incoming"); return { requests: [] }; },
		async listOutgoingFriendRequests() { calls.push("outgoing"); return { requests: [] }; },
		async getBlockedUsers() { calls.push("blocked"); return { users: [friend] }; },
		async unblockUser(id) {
			calls.push(id);
			if (fail) throw new Error("offline");
			return { blockedByMe: false };
		},
	});
	await contacts.load();
	assert.deepEqual(calls, ["all", "incoming", "outgoing"]);
	await contacts.selectView("blocked");
	assert.deepEqual(calls, ["all", "incoming", "outgoing", "blocked"]);
	assert.equal(contacts.blockedUsers.value.length, 1);
	assert.equal(await contacts.unblock(2), false);
	assert.equal(contacts.actionError.value, "offline");
	assert.equal(contacts.blockedUsers.value.length, 1);
	assert.equal(contacts.savingUserId.value, null);
	fail = false;
	assert.equal(await contacts.unblock(2), true);
	assert.equal(contacts.actionError.value, "");
	assert.equal(contacts.blockedUsers.value.length, 0);
	assert.equal(contacts.friends.value.length, 1, "解除拉黑不移除好友");
	contacts.dispose();
});

test("切换通讯录视图丢弃迟到响应，解除操作不重复提交", async () => {
	let resolveAll;
	let resolveUnblock;
	let writes = 0;
	const user = { id: 2, username: "alice", displayName: "Alice", avatarUrl: "" };
	const contacts = useContacts({
		getContacts: () => new Promise((resolve) => { resolveAll = resolve; }),
		...emptyRequests(),
		async getBlockedUsers() { return { users: [user] }; },
		unblockUser: () => { writes += 1; return new Promise((resolve) => { resolveUnblock = resolve; }); },
	});
	const pending = contacts.load();
	await contacts.selectView("blocked");
	resolveAll({ users: [] });
	await pending;
	assert.equal(contacts.blockedUsers.value.length, 1);
	const saving = contacts.unblock(2);
	assert.equal(contacts.savingUserId.value, 2);
	assert.equal(await contacts.unblock(2), false);
	await contacts.selectView("all");
	assert.equal(contacts.view.value, "blocked");
	assert.equal(writes, 1);
	resolveUnblock({ blockedByMe: false });
	assert.equal(await saving, true);
	assert.equal(contacts.blockedUsers.value.length, 0);
	contacts.dispose();
});
