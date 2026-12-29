import type { Hono } from "hono";
import { listFriends } from "../data/friend-requests.ts";

export function registerContactRoutes(app: Hono) {
	app.get("/api/contacts", async (c) => {
		const session = c.get("session");
		// 通讯录只返回我的好友，不再返回全站用户目录。
		const users = await listFriends(c.env.DB, session.userId);
		return c.json({ users });
	});
}
