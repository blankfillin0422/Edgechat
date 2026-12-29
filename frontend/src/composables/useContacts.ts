import { computed, ref } from "vue";
import type { UserSummary } from "../../../shared/user-profile.ts";
import api from "../api.js";

export type FriendRequestItem = {
	id: number;
	requesterId: number;
	targetId: number;
	status: "pending" | "accepted" | "rejected";
	createdAt: string;
	updatedAt: string;
	user: UserSummary;
};

type ContactsApi = {
	getContacts: (options?: { signal?: AbortSignal }) => Promise<{ users: UserSummary[] }>;
	getBlockedUsers: (options?: { signal?: AbortSignal }) => Promise<{ users: UserSummary[] }>;
	unblockUser: (userId: number) => Promise<{ blockedByMe: boolean }>;
	searchUsers: (query: string) => Promise<{ users: UserSummary[] }>;
	sendFriendRequest: (userId: number) => Promise<{ request: FriendRequestItem; created: boolean }>;
	listIncomingFriendRequests: () => Promise<{ requests: FriendRequestItem[] }>;
	listOutgoingFriendRequests: () => Promise<{ requests: FriendRequestItem[] }>;
	respondFriendRequest: (requestId: number, action: "accept" | "reject") => Promise<{ request: FriendRequestItem }>;
	withdrawFriendRequest: (requestId: number) => Promise<{ ok: boolean }>;
};

function sortUsers(list: UserSummary[], collator: Intl.Collator) {
	return [...list].sort((left, right) => {
		const leftName = left.displayName || left.username;
		const rightName = right.displayName || right.username;
		return collator.compare(leftName, rightName)
			|| collator.compare(left.username, right.username)
			|| left.id - right.id;
	});
}

export function useContacts(contactsApi: ContactsApi = api) {
	const friends = ref<UserSummary[]>([]);
	const blockedUsers = ref<UserSummary[]>([]);
	const incoming = ref<FriendRequestItem[]>([]);
	const outgoing = ref<FriendRequestItem[]>([]);
	const query = ref("");
	const searchResults = ref<UserSummary[]>([]);
	const searchState = ref<"idle" | "loading" | "done" | "notFound">("idle");
	const searchError = ref("");
	const view = ref<"all" | "blocked">("all");
	const loading = ref(false);
	const error = ref("");
	const actionError = ref("");
	const savingUserId = ref<number | null>(null);
	const savingRequestId = ref<number | null>(null);
	let loaded = false;
	let blockedLoaded = false;
	let generation = 0;
	let controller: AbortController | null = null;
	const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

	const sortedFriends = computed(() => sortUsers(friends.value, collator));
	const sortedBlockedUsers = computed(() => sortUsers(blockedUsers.value, collator));
	const friendIds = computed(() => new Set(friends.value.map((user) => Number(user.id))));

	function isFriend(userId: number) {
		return friendIds.value.has(Number(userId));
	}

	async function load(force = false) {
		if (savingUserId.value !== null) return;
		if (!force && (loading.value || loaded)) return;
		controller?.abort();
		controller = new AbortController();
		const request = ++generation;
		loading.value = true;
		error.value = "";
		try {
			const [friendsPayload, incomingPayload, outgoingPayload] = await Promise.all([
				contactsApi.getContacts({ signal: controller.signal }),
				contactsApi.listIncomingFriendRequests(),
				contactsApi.listOutgoingFriendRequests(),
			]);
			if (request !== generation) return;
			friends.value = friendsPayload.users;
			incoming.value = incomingPayload.requests;
			outgoing.value = outgoingPayload.requests;
			loaded = true;
		} catch (cause) {
			if (request !== generation) return;
			error.value = (cause as Error).message;
		} finally {
			if (request === generation) loading.value = false;
		}
	}

	async function loadBlocked(force = false) {
		if (!force && blockedLoaded) return;
		const payload = await contactsApi.getBlockedUsers();
		blockedUsers.value = payload.users;
		blockedLoaded = true;
	}

	async function selectView(next: "all" | "blocked") {
		if (next === view.value || savingUserId.value !== null) return;
		view.value = next;
		actionError.value = "";
		if (next === "blocked") {
			try {
				await loadBlocked();
			} catch (cause) {
				error.value = (cause as Error).message;
			}
		}
	}

	async function search() {
		const keyword = query.value.trim();
		if (!keyword) {
			searchResults.value = [];
			searchState.value = "idle";
			searchError.value = "";
			return;
		}
		searchState.value = "loading";
		searchError.value = "";
		try {
			const payload = await contactsApi.searchUsers(keyword);
			searchResults.value = payload.users;
			searchState.value = "done";
		} catch (cause) {
			const error = cause as Error & { status?: number };
			const message = error.message || "";
			if (error.status === 404 || message.includes("不存在") || message.includes("does not exist")) {
				searchResults.value = [];
				searchState.value = "notFound";
			} else {
				searchError.value = message;
				searchState.value = "idle";
			}
		}
	}

	function clearSearch() {
		query.value = "";
		searchResults.value = [];
		searchState.value = "idle";
		searchError.value = "";
	}

	async function sendFriendRequest(user: UserSummary) {
		if (savingUserId.value !== null) return false;
		savingUserId.value = Number(user.id);
		actionError.value = "";
		try {
			const payload = await contactsApi.sendFriendRequest(user.id);
			const request = payload.request;
			if (request.status === "accepted") {
				if (!isFriend(user.id)) friends.value = [...friends.value, user];
				incoming.value = incoming.value.filter((item) => item.id !== request.id);
				outgoing.value = outgoing.value.filter((item) => item.id !== request.id);
			} else {
				const item = { ...request, user };
				outgoing.value = [item, ...outgoing.value.filter((existing) => existing.id !== request.id)];
			}
			return true;
		} catch (cause) {
			actionError.value = (cause as Error).message;
			return false;
		} finally {
			savingUserId.value = null;
		}
	}

	async function respondRequest(requestId: number, action: "accept" | "reject") {
		if (savingRequestId.value !== null) return false;
		savingRequestId.value = requestId;
		actionError.value = "";
		try {
			await contactsApi.respondFriendRequest(requestId, action);
			const target = incoming.value.find((item) => item.id === requestId);
			incoming.value = incoming.value.filter((item) => item.id !== requestId);
			if (action === "accept" && target && !isFriend(target.user.id)) {
				friends.value = [...friends.value, target.user];
			}
			return true;
		} catch (cause) {
			actionError.value = (cause as Error).message;
			return false;
		} finally {
			savingRequestId.value = null;
		}
	}

	async function withdrawRequest(requestId: number) {
		if (savingRequestId.value !== null) return false;
		savingRequestId.value = requestId;
		actionError.value = "";
		try {
			await contactsApi.withdrawFriendRequest(requestId);
			outgoing.value = outgoing.value.filter((item) => item.id !== requestId);
			return true;
		} catch (cause) {
			actionError.value = (cause as Error).message;
			return false;
		} finally {
			savingRequestId.value = null;
		}
	}

	async function unblock(userId: number) {
		if (savingUserId.value !== null) return false;
		savingUserId.value = userId;
		actionError.value = "";
		try {
			await contactsApi.unblockUser(userId);
			blockedUsers.value = blockedUsers.value.filter((user) => user.id !== userId);
			return true;
		} catch (cause) {
			actionError.value = (cause as Error).message;
			return false;
		} finally {
			savingUserId.value = null;
		}
	}

	function dispose() {
		generation += 1;
		controller?.abort();
		controller = null;
	}

	return {
		friends: sortedFriends,
		blockedUsers: sortedBlockedUsers,
		incoming,
		outgoing,
		query,
		searchResults,
		searchState,
		searchError,
		view,
		loading,
		error,
		actionError,
		savingUserId,
		savingRequestId,
		isFriend,
		load,
		selectView,
		search,
		clearSearch,
		sendFriendRequest,
		respondRequest,
		withdrawRequest,
		unblock,
		dispose,
	};
}
