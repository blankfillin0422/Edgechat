import type { Hono } from "hono";
import {
	listIncomingFriendRequests,
	listOutgoingFriendRequests,
	respondFriendRequest,
	searchUsersExact,
	sendFriendRequest,
	withdrawFriendRequest,
} from "../data/friend-requests.ts";
import { errorResponse, parseJsonRequest } from "../utils.js";

export function registerFriendRequestRoutes(app: Hono) {
	// 精确搜索：只接受非空完整输入，空串返回空数组；查无此人返回 404“该用户不存在”。
	// username 精确匹配优先，其次 display_name 精确匹配；不是 LIKE 模糊搜索。
	app.get("/api/users/search", async (c) => {
		const session = c.get("session");
		const query = String(c.req.query("q") || "").trim();
		if (!query) return c.json({ users: [] });
		const users = await searchUsersExact(c.env.DB, session.userId, query);
		if (!users.length) return errorResponse("该用户不存在", 404);
		return c.json({ users });
	});

	app.get("/api/friend-requests/incoming", async (c) => {
		const session = c.get("session");
		const requests = await listIncomingFriendRequests(c.env.DB, session.userId);
		return c.json({ requests });
	});

	app.get("/api/friend-requests/outgoing", async (c) => {
		const session = c.get("session");
		const requests = await listOutgoingFriendRequests(c.env.DB, session.userId);
		return c.json({ requests });
	});

	app.post("/api/friend-requests", async (c) => {
		const session = c.get("session");
		const payload = await parseJsonRequest(c.req.raw);
		const targetUserId = Number(payload.targetUserId);
		const result = await sendFriendRequest(c.env.DB, session.userId, targetUserId);
		if ("error" in result) {
			if (result.error === "self") return errorResponse("不能添加自己为好友");
			return errorResponse("该用户不存在", 404);
		}
		return c.json({ request: result.request, created: result.created });
	});

	app.post("/api/friend-requests/:id/accept", async (c) => {
		const session = c.get("session");
		const result = await respondFriendRequest(c.env.DB, Number(c.req.param("id")), session.userId, "accept");
		if ("error" in result) {
			if (result.error === "not_found") return errorResponse("好友请求不存在", 404);
			if (result.error === "forbidden") return errorResponse("无权操作该好友请求", 403);
			return errorResponse("该好友请求已处理");
		}
		return c.json({ request: result.request });
	});

	app.post("/api/friend-requests/:id/reject", async (c) => {
		const session = c.get("session");
		const result = await respondFriendRequest(c.env.DB, Number(c.req.param("id")), session.userId, "reject");
		if ("error" in result) {
			if (result.error === "not_found") return errorResponse("好友请求不存在", 404);
			if (result.error === "forbidden") return errorResponse("无权操作该好友请求", 403);
			return errorResponse("该好友请求已处理");
		}
		return c.json({ request: result.request });
	});

	app.delete("/api/friend-requests/:id", async (c) => {
		const session = c.get("session");
		const result = await withdrawFriendRequest(c.env.DB, Number(c.req.param("id")), session.userId);
		if ("error" in result) {
			if (result.error === "not_found") return errorResponse("好友请求不存在", 404);
			if (result.error === "forbidden") return errorResponse("无权操作该好友请求", 403);
			return errorResponse("该好友请求已处理");
		}
		return c.json({ ok: true });
	});
}
