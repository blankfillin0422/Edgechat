import type { UserSummary } from "../../../shared/user-profile.ts";
import { publicFileUrl } from "../utils.js";
import { activeUserSql } from "../user-status.js";
import { getUserBlockStatus } from "./user-blocks.ts";

interface QueryResult<T> {
	results: T[];
}

interface RunResult {
	meta: { last_row_id?: number; changes: number };
}

interface Statement {
	bind(...values: unknown[]): Statement;
	all<T>(): Promise<QueryResult<T>>;
	run(): Promise<RunResult>;
}

interface Database {
	prepare(sql: string): Statement;
}

interface FriendRequestRow {
	id: number;
	requester_id: number;
	target_id: number;
	status: string;
	created_at: string;
	updated_at: string;
}

interface UserRow {
	id: number;
	username: string;
	display_name: string;
	avatar_key: string | null;
}

export interface FriendRequest {
	id: number;
	requesterId: number;
	targetId: number;
	status: "pending" | "accepted" | "rejected";
	createdAt: string;
	updatedAt: string;
}

export interface FriendRequestWithUser extends FriendRequest {
	user: UserSummary;
}

function mapRequest(row: FriendRequestRow): FriendRequest {
	return {
		id: Number(row.id),
		requesterId: Number(row.requester_id),
		targetId: Number(row.target_id),
		status: row.status as FriendRequest["status"],
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function mapUserSummary(row: UserRow): UserSummary {
	return {
		id: Number(row.id),
		username: row.username,
		displayName: row.display_name,
		avatarUrl: row.avatar_key ? publicFileUrl(row.avatar_key) : "",
	};
}

const REQUEST_COLUMNS = "id, requester_id, target_id, status, created_at, updated_at";

async function findRequest(
	db: Database,
	requesterId: number,
	targetId: number,
): Promise<FriendRequest | null> {
	const { results } = await db
		.prepare(
			`SELECT ${REQUEST_COLUMNS} FROM friend_requests
			 WHERE requester_id = ? AND target_id = ? LIMIT 1`,
		)
		.bind(requesterId, targetId)
		.all<FriendRequestRow>();
	return results[0] ? mapRequest(results[0]) : null;
}

async function findRequestById(db: Database, requestId: number): Promise<FriendRequest | null> {
	const { results } = await db
		.prepare(`SELECT ${REQUEST_COLUMNS} FROM friend_requests WHERE id = ? LIMIT 1`)
		.bind(requestId)
		.all<FriendRequestRow>();
	return results[0] ? mapRequest(results[0]) : null;
}

/** 双向查询：任一方向 status = 'accepted' 的行即好友关系。 */
export async function areFriends(db: Database, userId: number, otherUserId: number): Promise<boolean> {
	const { results } = await db
		.prepare(
			`SELECT 1 FROM friend_requests
			 WHERE status = 'accepted'
			   AND ((requester_id = ? AND target_id = ?) OR (requester_id = ? AND target_id = ?))
			 LIMIT 1`,
		)
		.bind(userId, otherUserId, otherUserId, userId)
		.all();
	return results.length > 0;
}

export async function listFriends(db: Database, userId: number): Promise<UserSummary[]> {
	const { results } = await db
		.prepare(
			`SELECT u.id, u.username, u.display_name, u.avatar_key
			 FROM friend_requests fr
			 JOIN users u ON u.id = CASE WHEN fr.requester_id = ? THEN fr.target_id ELSE fr.requester_id END
			 WHERE fr.status = 'accepted'
			   AND ((fr.requester_id = ?) OR (fr.target_id = ?))
			   AND u.deleted_at IS NULL
			   AND ${activeUserSql("u")}
			 ORDER BY u.display_name ASC, u.username ASC, u.id ASC`,
		)
		.bind(Number(userId), Number(userId), Number(userId))
		.all<UserRow>();
	return results.map(mapUserSummary);
}

/**
 * 精确搜索：先按 username 精确查（大小写不敏感），命中则返回该用户；
 * 未命中再按 display_name 精确查，返回所有精确匹配的候选。
 * 空串不查询；本人、拉黑关系（任一方向）按查无此人处理，不泄露拉黑状态。
 */
export async function searchUsersExact(
	db: Database,
	requesterId: number,
	query: string,
): Promise<UserSummary[]> {
	const keyword = String(query || "").trim();
	if (!keyword) return [];
	const me = Number(requesterId);

	const { results: byUsername } = await db
		.prepare(
			`SELECT id, username, display_name, avatar_key
			 FROM users
			 WHERE username = ? COLLATE NOCASE
			   AND deleted_at IS NULL
			   AND ${activeUserSql()}
			 LIMIT 1`,
		)
		.bind(keyword)
		.all<UserRow>();
	if (byUsername[0]) {
		const user = byUsername[0];
		if (Number(user.id) === me) return [];
		const block = await getUserBlockStatus(db, me, Number(user.id));
		if (block.blockedByMe || block.blockedMe) return [];
		return [mapUserSummary(user)];
	}

	const { results: byDisplayName } = await db
		.prepare(
			`SELECT id, username, display_name, avatar_key
			 FROM users
			 WHERE display_name = ? COLLATE NOCASE
			   AND deleted_at IS NULL
			   AND ${activeUserSql()}
			 ORDER BY username ASC, id ASC`,
		)
		.bind(keyword)
		.all<UserRow>();
	const candidates: UserSummary[] = [];
	for (const user of byDisplayName) {
		if (Number(user.id) === me) continue;
		const block = await getUserBlockStatus(db, me, Number(user.id));
		if (block.blockedByMe || block.blockedMe) continue;
		candidates.push(mapUserSummary(user));
	}
	return candidates;
}

export type SendFriendRequestResult =
	| { request: FriendRequest; created: boolean }
	| { error: "self" | "not_found" | "blocked" };

export async function sendFriendRequest(
	db: Database,
	requesterId: number,
	targetId: number,
): Promise<SendFriendRequestResult> {
	const from = Number(requesterId);
	const to = Number(targetId);
	if (!Number.isInteger(to) || to <= 0 || to === from) return { error: "self" };

	const { results: target } = await db
		.prepare(
			`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL AND ${activeUserSql()} LIMIT 1`,
		)
		.bind(to)
		.all();
	if (!target[0]) return { error: "not_found" };

	const block = await getUserBlockStatus(db, from, to);
	if (block.blockedByMe || block.blockedMe) return { error: "blocked" };

	// 对方已发来待处理请求：直接接受，双方成为好友，不再新建反向请求。
	const reverse = await findRequest(db, to, from);
	if (reverse?.status === "pending") {
		await db
			.prepare(
				`UPDATE friend_requests SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
			)
			.bind(reverse.id)
			.run();
		const accepted = await findRequestById(db, reverse.id);
		return { request: accepted as FriendRequest, created: false };
	}
	if (reverse?.status === "accepted") {
		return { request: reverse, created: false };
	}

	const existing = await findRequest(db, from, to);
	if (existing?.status === "accepted" || existing?.status === "pending") {
		return { request: existing, created: false };
	}
	if (existing?.status === "rejected") {
		// 拒绝后可重发：把旧行改回 pending 并更新时间，不建新行。
		await db
			.prepare(
				`UPDATE friend_requests SET status = 'pending', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
			)
			.bind(existing.id)
			.run();
		const resent = await findRequestById(db, existing.id);
		return { request: resent as FriendRequest, created: false };
	}

	const created = await db
		.prepare(
			`INSERT INTO friend_requests (requester_id, target_id, status) VALUES (?, ?, 'pending')`,
		)
		.bind(from, to)
		.run()
		.catch(async () => {
			// 并发重发撞上唯一约束时直接返回已存在的那一行。
			const raced = await findRequest(db, from, to);
			if (!raced) throw new Error("friend request insert failed");
			return { meta: { last_row_id: raced.id, changes: 0 } };
		});
	const request = await findRequestById(db, Number(created.meta.last_row_id));
	return { request: request as FriendRequest, created: true };
}

export async function listIncomingFriendRequests(
	db: Database,
	userId: number,
): Promise<FriendRequestWithUser[]> {
	const { results } = await db
		.prepare(
			`SELECT fr.id, fr.requester_id, fr.target_id, fr.status, fr.created_at, fr.updated_at,
			        u.id AS user_id, u.username, u.display_name, u.avatar_key
			 FROM friend_requests fr
			 JOIN users u ON u.id = fr.requester_id
			 WHERE fr.target_id = ? AND fr.status = 'pending'
			   AND u.deleted_at IS NULL
			 ORDER BY fr.updated_at DESC, fr.id DESC`,
		)
		.bind(Number(userId))
		.all<FriendRequestRow & UserRow>();
	return results.map((row) => ({
		...mapRequest(row),
		user: mapUserSummary({ ...row, id: row.user_id }),
	}));
}

export async function listOutgoingFriendRequests(
	db: Database,
	userId: number,
): Promise<FriendRequestWithUser[]> {
	const { results } = await db
		.prepare(
			`SELECT fr.id, fr.requester_id, fr.target_id, fr.status, fr.created_at, fr.updated_at,
			        u.id AS user_id, u.username, u.display_name, u.avatar_key
			 FROM friend_requests fr
			 JOIN users u ON u.id = fr.target_id
			 WHERE fr.requester_id = ? AND fr.status IN ('pending', 'rejected')
			   AND u.deleted_at IS NULL
			 ORDER BY fr.updated_at DESC, fr.id DESC`,
		)
		.bind(Number(userId))
		.all<FriendRequestRow & UserRow>();
	return results.map((row) => ({
		...mapRequest(row),
		user: mapUserSummary({ ...row, id: row.user_id }),
	}));
}

export type RespondFriendRequestResult =
	| { request: FriendRequest }
	| { error: "not_found" | "not_pending" | "forbidden" };

export async function respondFriendRequest(
	db: Database,
	requestId: number,
	userId: number,
	action: "accept" | "reject",
): Promise<RespondFriendRequestResult> {
	const request = await findRequestById(db, Number(requestId));
	if (!request) return { error: "not_found" };
	if (Number(request.targetId) !== Number(userId)) return { error: "forbidden" };
	if (request.status !== "pending") return { error: "not_pending" };
	await db
		.prepare(
			`UPDATE friend_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
		)
		.bind(action === "accept" ? "accepted" : "rejected", request.id)
		.run();
	const updated = await findRequestById(db, request.id);
	return { request: updated as FriendRequest };
}

export type WithdrawFriendRequestResult = { ok: true } | { error: "not_found" | "not_pending" | "forbidden" };

export async function withdrawFriendRequest(
	db: Database,
	requestId: number,
	userId: number,
): Promise<WithdrawFriendRequestResult> {
	const request = await findRequestById(db, Number(requestId));
	if (!request) return { error: "not_found" };
	if (Number(request.requesterId) !== Number(userId)) return { error: "forbidden" };
	if (request.status !== "pending") return { error: "not_pending" };
	await db
		.prepare(`DELETE FROM friend_requests WHERE id = ?`)
		.bind(request.id)
		.run();
	return { ok: true };
}
