import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ref } from "vue";

import { useConversationCreation } from "../frontend/src/composables/useConversationCreation.js";

function readDialog() {
	return readFileSync(new URL("../frontend/src/components/chat/AddConversationDialog.vue", import.meta.url), "utf8");
}

function readChatPage() {
	return readFileSync(new URL("../frontend/src/pages/ChatPage.vue", import.meta.url), "utf8");
}

function createHarness(overrides = {}) {
	const users = ref([
		{ id: 1, username: "alice", displayName: "Alice" },
		{ id: 2, username: "bob", displayName: "Bob" },
		{ id: 3, username: "carol", displayName: "Carol" },
	]);
	const error = ref("");
	const calls = [];
	const conversationApi = {
		async openDm(userId) {
			calls.push(["openDm", userId]);
			return { dm: { id: 21, kind: "dm", otherUser: users.value[0] } };
		},
		async sendFriendRequest(userId) {
			calls.push(["sendFriendRequest", userId]);
			return { request: { id: 9, requesterId: 0, targetId: userId, status: "pending" }, created: true };
		},
		...overrides.conversationApi,
	};
	const creation = useConversationCreation({
		error,
		refreshAndOpen: overrides.refreshAndOpen || (async (identity, fallback) => {
			calls.push(["refreshAndOpen", identity, fallback]);
			return true;
		}),
		openGroupDialog: () => calls.push(["openGroupDialog"]),
		conversationApi,
	});

	return { creation, users, error, calls };
}

test("添加人员入口同时保留新私聊和创建群聊动作", () => {
	const { creation, calls } = createHarness();
	assert.equal("usersWithoutDm" in creation, false, "不再提供全量用户列表");

	creation.open();
	assert.equal(creation.show.value, true);
	creation.startGroupCreation();
	assert.equal(creation.show.value, false);
	assert.deepEqual(calls, [["openGroupDialog"]]);
});

test("发起新私聊后刷新侧栏并自动打开对应会话", async () => {
	const { creation, users, calls } = createHarness();
	creation.open();
	assert.deepEqual(await creation.openDm(users.value[0]), { ok: true });

	assert.deepEqual(calls, [
		["openDm", 1],
		[
			"refreshAndOpen",
			{ kind: "dm", id: 21 },
			{
				kind: "dm",
				id: 21,
				source: {
					id: 21,
					kind: "dm",
					otherUser: users.value[0],
				},
			},
		],
	]);
	assert.equal(creation.show.value, false);
	assert.equal(creation.openingDmUserId.value, null);
});

test("私聊创建失败时保留弹窗并向用户显示错误", async () => {
	const { creation, users, error, calls } = createHarness({
		conversationApi: {
			async openDm(userId) {
				calls.push(["openDm", userId]);
				throw new Error("暂时无法发起对话");
			},
		},
	});
	creation.open();
	assert.deepEqual(await creation.openDm(users.value[2]), { ok: false, error: "暂时无法发起对话" });

	assert.equal(creation.show.value, true);
	assert.equal(creation.openingDmUserId.value, null);
	assert.equal(error.value, "暂时无法发起对话");
	assert.deepEqual(calls, [["openDm", 3]]);
});

test("创建私信接口成功但未能进入会话时，明确返回失败并保留弹窗", async () => {
	const { creation, users } = createHarness({ refreshAndOpen: async () => false });
	creation.open();
	const result = await creation.openDm(users.value[0]);
	assert.equal(result.ok, false);
	assert.ok(result.error);
	assert.equal(creation.show.value, true);
});

test("非好友发送好友请求：成功返回 ok，失败写入错误并保留弹窗", async () => {
	const { creation, users, calls } = createHarness();
	creation.open();
	assert.deepEqual(await creation.sendFriendRequest(users.value[2]), { ok: true });
	assert.deepEqual(calls, [["sendFriendRequest", 3]]);
	assert.equal(creation.sendingRequestUserId.value, null);
	assert.equal(creation.show.value, true, "发送请求后不关闭弹窗，由弹窗显示已发送状态");

	const failing = createHarness({
		conversationApi: {
			async sendFriendRequest() {
				throw new Error("该用户不存在");
			},
		},
	});
	failing.creation.open();
	assert.deepEqual(await failing.creation.sendFriendRequest(failing.users.value[0]), { ok: false, error: "该用户不存在" });
	assert.equal(failing.error.value, "该用户不存在");
	assert.equal(failing.creation.show.value, true);
	assert.equal(failing.creation.sendingRequestUserId.value, null);
});

test("新对话弹窗按精确搜索呈现：无结果提示不存在，好友开始对话，非好友发送请求", () => {
	const dialog = readDialog();
	assert.match(dialog, /conversation\.searchUsers/);
	assert.match(dialog, /conversation\.userNotFound/);
	assert.match(dialog, /conversation\.sendFriendRequest/);
	assert.match(dialog, /conversation\.requestSent/);
	assert.match(dialog, /conversation\.start/);
	assert.match(dialog, /friends:\s*\{ type: Array/);
	assert.match(dialog, /isFriend\(user\)/);
	assert.doesNotMatch(dialog, /usersWithoutDm/);
	assert.doesNotMatch(dialog, /:users=/);
	assert.match(readChatPage(), /:friends="users"/);
	assert.doesNotMatch(readChatPage(), /:users="usersWithoutDm"/);
});
