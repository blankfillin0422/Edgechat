import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { createSession, hashPassword } from '../worker/src/auth.js';
import worker from '../worker/src/index.js';
import { createUnreadProjection, projectUnreadMessage } from '../worker/src/unread-projection.js';
import { createD1Adapter, createKvAdapter } from './support/d1.js';
import {
	decryptAesCbcBase64,
	encryptAesCbcBase64,
	isValidAesKey,
	randomAsciiIv,
} from '../worker/src/integrations/notification-channels/crypto.js';
import {
	BARK_SOUNDS,
	DEFAULT_BARK_SOUND,
	maskConfig,
	normalizeBarkSound,
	unmaskConfig,
	validateChannelConfig,
} from '../worker/src/integrations/notification-channels/channels.js';
import {
	buildNotificationContent,
	sendBark,
	sendNtfy,
	sendNotifyMe,
	sendWebhook,
} from '../worker/src/integrations/notification-channels/send.js';

const SQL = await initSqlJs();
const schema = readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8');
const password = await hashPassword('password');

function mockFetch(t, handler) {
	const requests = [];
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		requests.push({ url: String(url), init });
		return handler(requests.length, { url: String(url), init });
	};
	t.after(() => { globalThis.fetch = originalFetch; });
	return requests;
}

async function harness() {
	const database = new SQL.Database();
	database.exec(schema);
	for (const name of ['admin', 'alice', 'bob']) {
		database.run(
			'INSERT INTO users (username, display_name, password_hash, password_salt) VALUES (?, ?, ?, ?)',
			[name, name, password.hash, password.salt],
		);
	}
	database.run('UPDATE users SET is_super_admin = 1 WHERE id = 1');
	const env = { DB: createD1Adapter(database), SESSIONS: createKvAdapter() };
	const admin = await createSession(env, {
		id: 1, username: 'admin', display_name: 'admin', is_super_admin: 1, session_version: 0,
	});
	const alice = await createSession(env, {
		id: 2, username: 'alice', display_name: 'alice', is_super_admin: 0, session_version: 0,
	});
	async function request(path, { token = alice.token, method = 'GET', body } = {}) {
		const response = await worker.fetch(new Request(`https://edgechat.test/api${path}`, {
			method,
			headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		}), env, {});
		return { status: response.status, payload: await response.json() };
	}
	return { database, env, admin, alice, request };
}

test('加密：AES-CBC 密钥长度与随机 IV 往返', async () => {
	assert.equal(isValidAesKey('1234567890123456'), true);
	assert.equal(isValidAesKey('123456789012345678901234'), true);
	assert.equal(isValidAesKey('12345678901234567890123456789012'), true);
	assert.equal(isValidAesKey('short'), false);
	assert.equal(isValidAesKey(''), false);
	const iv = randomAsciiIv();
	assert.equal(iv.length, 16);
	assert.match(iv, /^[A-Za-z0-9]{16}$/);
	assert.notEqual(randomAsciiIv(), randomAsciiIv());
	const key = '1234567890123456';
	const ciphertext = await encryptAesCbcBase64(key, iv, '{"title":"你好","body":"世界"}');
	assert.equal(await decryptAesCbcBase64(key, iv, ciphertext), '{"title":"你好","body":"世界"}');
});

test('声音：Bark 声音列表与默认声音', () => {
	assert.equal(BARK_SOUNDS.length, 32);
	assert.ok(BARK_SOUNDS.includes('minuet'));
	assert.ok(BARK_SOUNDS.includes('newsflash'));
	assert.equal(new Set(BARK_SOUNDS).size, BARK_SOUNDS.length);
	assert.equal(DEFAULT_BARK_SOUND, 'minuet');
	assert.equal(normalizeBarkSound('newsflash'), 'newsflash');
	assert.equal(normalizeBarkSound('不存在的声音'), 'minuet');
	assert.equal(normalizeBarkSound(''), 'minuet');
});

test('配置：脱敏只露前 4 位，合并时留空或掩码保留旧值', () => {
	assert.deepEqual(
		maskConfig('bark', { key: 'abcdef123456', encryptKey: '1234567890123456', sound: 'minuet' }),
		{ key: 'abcd******', encryptKey: '1234******', sound: 'minuet' },
	);
	assert.deepEqual(
		maskConfig('ntfy', { server: 'https://ntfy.sh', topic: 'mytopic', token: 'tokentoken' }),
		{ server: 'https://ntfy.sh', topic: 'mytopic', token: 'toke******' },
	);
	const stored = { key: 'original-key-123', encryptKey: '1234567890123456', sound: 'bell' };
	assert.deepEqual(
		unmaskConfig('bark', { key: 'orig******', encryptKey: '', sound: 'newsflash' }, stored),
		{ key: 'original-key-123', encryptKey: '1234567890123456', sound: 'newsflash' },
	);
	assert.deepEqual(
		unmaskConfig('bark', { key: 'brand-new-key-9' }, stored),
		{ key: 'brand-new-key-9', encryptKey: '1234567890123456', sound: 'bell' },
	);
	assert.deepEqual(unmaskConfig('bark', { key: '' }, {}), {});
});

test('配置：各通道校验与归一化', () => {
	assert.throws(() => validateChannelConfig('bark', { key: 'short' }, true), /Bark key 不正确/);
	assert.deepEqual(validateChannelConfig('bark', { key: 'short' }, false), { key: 'short', encryptKey: '', sound: 'minuet' });
	assert.throws(() => validateChannelConfig('bark', { key: 'validkey123', encryptKey: 'bad' }, true), /加密密钥长度不对/);
	assert.equal(validateChannelConfig('bark', { key: 'validkey123', sound: 'nope' }, true).sound, 'minuet');
	assert.deepEqual(validateChannelConfig('notifyme', { uuid: 'uuid-1234', server: 'https://self.example.test/' }, true), {
		server: 'https://self.example.test', uuid: 'uuid-1234', group: '', encryptKey: '',
	});
	assert.equal(validateChannelConfig('notifyme', { uuid: 'uuid-1234' }, true).server, '');
	assert.throws(() => validateChannelConfig('notifyme', { uuid: 'x' }, true), /NotifyMe UUID 不正确/);
	assert.throws(() => validateChannelConfig('notifyme', { uuid: 'uuid-1234', server: 'ftp://x' }, true), /服务器地址不正确/);
	assert.equal(validateChannelConfig('ntfy', { topic: 'abc', priority: 'bogus' }, true).priority, 'default');
	assert.throws(() => validateChannelConfig('ntfy', { topic: 'bad topic!' }, true), /ntfy topic 不正确/);
	assert.equal(validateChannelConfig('webhook', { url: 'https://example.com/hook', retry: 9 }, true).retry, 0);
	assert.equal(validateChannelConfig('webhook', { url: 'https://example.com/hook', retry: 3 }, true).retry, 3);
	assert.throws(() => validateChannelConfig('webhook', { url: 'http://192.168.1.1/hook' }, true), /不能使用 IP 地址/);
	assert.throws(() => validateChannelConfig('webhook', { url: '' }, true), /Webhook 地址不正确/);
	assert.throws(() => validateChannelConfig('unknown', {}, true), /未知的提醒通道/);
});

test('内容：标题 + 8 字符预览 + 站内链接，Webhook 只含最小字段', () => {
	const content = buildNotificationContent({
		kind: 'dm',
		room: { id: 10, kind: 'dm', name: '' },
		message: {
			content: '你好世界这是一条很长的测试消息内容',
			sender: { displayName: 'Alice' },
			attachment: { key: 'file/1' },
		},
		link: 'https://chat.example.test/?notificationRoomKind=dm&notificationRoomId=10',
	});
	assert.equal(content.title, 'Alice');
	assert.equal(content.preview, '你好世界这是一条…');
	assert.equal(content.body, '你好世界这是一条…\n[有附件，请在站内查看]\n打开 EdgeChat 查看：https://chat.example.test/?notificationRoomKind=dm&notificationRoomId=10');
	assert.deepEqual(content.webhook, {
		sender: 'Alice',
		room: 'Alice',
		preview: '你好世界这是一条…',
		link: 'https://chat.example.test/?notificationRoomKind=dm&notificationRoomId=10',
	});
	const mention = buildNotificationContent({
		kind: 'mention',
		room: { id: 11, kind: 'public', name: 'Team' },
		message: { content: 'hi', sender: { displayName: 'Bob' }, attachment: null },
		link: '',
	});
	assert.equal(mention.title, 'Team · Bob');
	assert.equal(mention.body, 'hi');
});

test('发送：Bark 明文与加密请求体', async (t) => {
	const requests = mockFetch(t, () => Response.json({}));
	await sendBark({ key: 'testkey123', sound: 'newsflash' }, 'Alice', '你好世界这是一条…', '', 'https://api.day.app');
	assert.equal(requests[0].url, 'https://api.day.app/push');
	assert.deepEqual(JSON.parse(requests[0].init.body), {
		device_key: 'testkey123', title: 'Alice', body: '你好世界这是一条…', sound: 'newsflash',
	});
	await sendBark(
		{ key: 'testkey123', encryptKey: '1234567890123456', sound: 'minuet' },
		'Alice', 'hello', 'https://chat.example.test/', 'https://bark.example.test',
	);
	const encrypted = JSON.parse(requests[1].init.body);
	assert.equal(encrypted.device_key, 'testkey123');
	assert.equal(encrypted.title, undefined);
	assert.match(encrypted.iv, /^[A-Za-z0-9]{16}$/);
	assert.equal(
		await decryptAesCbcBase64('1234567890123456', encrypted.iv, encrypted.ciphertext),
		JSON.stringify({ title: 'Alice', body: 'hello', sound: 'minuet', url: 'https://chat.example.test/' }),
	);
});

test('发送：NotifyMe 请求体与加密共用一个 IV', async (t) => {
	const requests = mockFetch(t, () => Response.json({ isSuccess: true }));
	await sendNotifyMe({ uuid: 'uuid-1234', group: 'edgechat' }, 'Alice', 'hello', '', 'https://notifyme-server.wzn556.top');
	const payload = JSON.parse(requests[0].init.body);
	assert.equal(payload.data.uuid, 'uuid-1234');
	assert.equal(payload.data.ttl, 86400);
	assert.equal(payload.data.priority, 'high');
	assert.equal(payload.data.data.title, 'Alice');
	assert.equal(payload.data.data.body, 'hello');
	assert.equal(payload.data.data.group, 'edgechat');
	assert.equal(payload.data.data.encryption, false);
	assert.equal(payload.data.data.actionType, '0');
	assert.equal(payload.data.data.action, '');
	await sendNotifyMe(
		{ uuid: 'uuid-1234', encryptKey: '1234567890123456' },
		'Alice', 'hello', 'https://chat.example.test/', 'https://notifyme.example.test',
	);
	const encrypted = JSON.parse(requests[1].init.body);
	assert.equal(encrypted.data.data.encryption, true);
	assert.equal(encrypted.data.data.actionType, '1');
	assert.equal(encrypted.data.data.action, 'https://chat.example.test/');
	assert.ok(encrypted.data.data.iv);
	assert.equal(await decryptAesCbcBase64('1234567890123456', encrypted.data.data.iv, encrypted.data.data.title), 'Alice');
	assert.equal(await decryptAesCbcBase64('1234567890123456', encrypted.data.data.iv, encrypted.data.data.body), 'hello');
});

test('发送：NotifyMe 明确返回失败时报错', async (t) => {
	mockFetch(t, () => Response.json({ isSuccess: false, message: 'bad uuid' }));
	await assert.rejects(
		sendNotifyMe({ uuid: 'uuid-1234' }, 't', 'b', '', 'https://notifyme-server.wzn556.top'),
		/NotifyMe 返回失败/,
	);
});

test('发送：ntfy 请求体与 Bearer token，不加密', async (t) => {
	const requests = mockFetch(t, () => Response.json({}));
	await sendNtfy(
		{ topic: 'mytopic', token: 'tokentoken', priority: 'high' },
		'Alice', 'hello', 'https://chat.example.test/', 'https://ntfy.example.test',
	);
	assert.equal(requests[0].url, 'https://ntfy.example.test');
	assert.equal(requests[0].init.headers.Authorization, 'Bearer tokentoken');
	assert.deepEqual(JSON.parse(requests[0].init.body), {
		topic: 'mytopic', title: 'Alice', message: 'hello', priority: 'high',
		tags: ['edgechat'], click: 'https://chat.example.test/',
	});
});

test('发送：Webhook 按重试次数重发，耗尽后抛错', async (t) => {
	let attempts = 0;
	let failAlways = false;
	const requests = mockFetch(t, () => {
		attempts++;
		return !failAlways && attempts >= 3 ? Response.json({ ok: true }) : new Response('boom', { status: 500 });
	});
	await sendWebhook({ url: 'https://hooks.example.test/x', secret: 's3cret', retry: 2 }, { sender: 'Alice', room: 'r', preview: 'hi', link: '' });
	assert.equal(requests.length, 3);
	assert.equal(requests[0].init.headers.Authorization, 's3cret');
	assert.deepEqual(JSON.parse(requests[0].init.body), { sender: 'Alice', room: 'r', preview: 'hi', link: '' });

	failAlways = true;
	const before = attempts;
	await assert.rejects(
		sendWebhook({ url: 'https://hooks.example.test/x', retry: 1 }, { sender: 'Alice', room: 'r', preview: 'hi', link: '' }),
		/Webhook 推送失败/,
	);
	assert.equal(attempts - before, 2);
});

test('API：读取默认全关，保存后密钥脱敏，掩码提交保留旧值', async (t) => {
	const { request } = await harness();
	const empty = await request('/me/notifications');
	assert.equal(empty.status, 200);
	assert.deepEqual(empty.payload.channels.map((c) => c.channel), ['bark', 'notifyme', 'ntfy', 'webhook']);
	assert.ok(empty.payload.channels.every((c) => c.status === 0));
	assert.deepEqual(empty.payload.channels[0].config, { key: '', encryptKey: '', sound: 'minuet' });

	const saved = await request('/me/notifications', {
		method: 'PUT',
		body: { channels: [{ channel: 'bark', status: 1, config: { key: 'testkey123', encryptKey: '', sound: 'newsflash' } }] },
	});
	assert.equal(saved.status, 200);
	assert.equal(saved.payload.channels[0].status, 1);
	assert.equal(saved.payload.channels[0].config.key, 'test******');
	assert.equal(saved.payload.channels[0].config.sound, 'newsflash');

	const masked = saved.payload.channels[0].config;
	const resaved = await request('/me/notifications', {
		method: 'PUT',
		body: { channels: [{ channel: 'bark', status: 1, config: { ...masked, sound: 'bell' } }] },
	});
	assert.equal(resaved.status, 200);
	assert.equal(resaved.payload.channels[0].config.key, 'test******');

	// 脱敏值提交后，库里仍是原始 key：测试接口发出的 device_key 必须是原值。
	const requests = mockFetch(t, () => Response.json({}));
	const tested = await request('/me/notifications/test', { method: 'POST', body: { channel: 'bark' } });
	assert.deepEqual(tested.payload, { ok: true });
	assert.equal(JSON.parse(requests[0].init.body).device_key, 'testkey123');
});

test('API：校验失败返回 400，测试接口失败返回 ok:false 不抛错', async (t) => {
	const { request } = await harness();
	const bad = await request('/me/notifications', {
		method: 'PUT',
		body: { channels: [{ channel: 'bark', status: 1, config: { key: 'short' } }] },
	});
	assert.equal(bad.status, 400);
	assert.match(bad.payload.error, /Bark key 不正确/);

	const unknown = await request('/me/notifications', {
		method: 'PUT',
		body: { channels: [{ channel: 'telegram', status: 1, config: {} }] },
	});
	assert.equal(unknown.status, 400);
	assert.match(unknown.payload.error, /未知的提醒通道/);

	mockFetch(t, () => new Response('bad gateway', { status: 502 }));
	const failed = await request('/me/notifications/test', {
		method: 'POST',
		body: { channel: 'webhook', config: { url: 'https://hooks.example.test/x', retry: 0 } },
	});
	assert.deepEqual(failed.payload.ok, false);
	assert.match(failed.payload.error, /Webhook 推送失败/);

	const noChannel = await request('/me/notifications/test', { method: 'POST', body: { channel: 'telegram' } });
	assert.deepEqual(noChannel.payload, { ok: false, error: '未知的提醒通道' });

	// 未配必填项时测试接口同样返回 ok:false。
	const missing = await request('/me/notifications/test', { method: 'POST', body: { channel: 'ntfy' } });
	assert.equal(missing.payload.ok, false);
	assert.match(missing.payload.error, /ntfy topic 不正确/);
});

test('API：管理员通知服务器读写走 RBAC，空值恢复默认', async () => {
	const { request, admin } = await harness();
	const defaults = await request('/admin/notification-servers', { token: admin.token });
	assert.equal(defaults.status, 200);
	assert.deepEqual(defaults.payload, {
		barkServer: 'https://api.day.app',
		notifymeServer: 'https://notifyme-server.wzn556.top',
		ntfyServer: 'https://ntfy.sh',
	});

	const forbidden = await request('/admin/notification-servers');
	assert.equal(forbidden.status, 403);

	const saved = await request('/admin/notification-servers', {
		token: admin.token, method: 'PUT',
		body: { barkServer: 'https://bark.example.test/', notifymeServer: 'https://notifyme.example.test' },
	});
	assert.equal(saved.status, 200);
	assert.equal(saved.payload.barkServer, 'https://bark.example.test');
	assert.equal(saved.payload.notifymeServer, 'https://notifyme.example.test');
	assert.equal(saved.payload.ntfyServer, 'https://ntfy.sh');

	const invalid = await request('/admin/notification-servers', {
		token: admin.token, method: 'PUT',
		body: { ntfyServer: 'not a url with spaces' },
	});
	assert.equal(invalid.status, 400);

	const reset = await request('/admin/notification-servers', {
		token: admin.token, method: 'PUT',
		body: { barkServer: '' },
	});
	assert.equal(reset.payload.barkServer, 'https://api.day.app');
});

test('触发：DM 全推、群聊仅 @ 推、普通群聊不推', async (t) => {
	const database = new SQL.Database();
	t.after(() => database.close());
	database.exec(schema);
	for (const [id, name] of [[1, 'alice'], [2, 'bob']]) {
		database.run(
			'INSERT INTO users (id, username, display_name, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)',
			[id, name, name, 'hash', 'salt'],
		);
	}
	database.run("INSERT INTO channels (id, kind, name) VALUES (10, 'dm', ''), (11, 'public', 'Team')");
	database.run('INSERT INTO channel_members (channel_id, user_id) VALUES (10, 1), (10, 2), (11, 1), (11, 2)');
	database.run(`INSERT INTO user_notification_channels (user_id, channel, status, config) VALUES
		(2, 'bark', 1, '{"key":"testkey123","sound":"minuet"}'),
		(2, 'webhook', 1, '{"url":"https://hooks.example.test/x","retry":0}')`);
	const env = { DB: createD1Adapter(database), SESSIONS: createKvAdapter() };
	const requests = mockFetch(t, () => Response.json({}));
	const message = (mentionUserIds = []) => ({
		id: 5,
		content: '你好世界这是一条很长的测试消息内容',
		mentionUserIds,
		sender: { displayName: 'Alice' },
		attachment: null,
		createdAt: '2026-12-29 00:00:00',
	});

	await projectUnreadMessage(env, { room: { id: 10, kind: 'dm', name: '' }, senderId: 1, message: message() });
	assert.equal(requests.length, 2);
	assert.equal(requests[0].url, 'https://api.day.app/push');
	assert.equal(JSON.parse(requests[0].init.body).title, 'Alice');
	assert.equal(JSON.parse(requests[0].init.body).body, '你好世界这是一条…');
	assert.equal(requests[1].url, 'https://hooks.example.test/x');
	assert.deepEqual(JSON.parse(requests[1].init.body), { sender: 'Alice', room: 'Alice', preview: '你好世界这是一条…', link: '' });

	// 1 分钟内同一收件人同一通道只打扰一次：第二条私信不再外发。
	await projectUnreadMessage(env, { room: { id: 10, kind: 'dm', name: '' }, senderId: 1, message: message() });
	assert.equal(requests.length, 2);

	// 群聊无 @ 不推；@ 到才推。
	await projectUnreadMessage(env, { room: { id: 11, kind: 'public', name: 'Team' }, senderId: 1, message: message() });
	assert.equal(requests.length, 2);
	database.run("UPDATE user_notification_channels SET last_notified_at = '1970-01-01 00:00:00'");
	await projectUnreadMessage(env, { room: { id: 11, kind: 'public', name: 'Team' }, senderId: 1, message: message([2]) });
	assert.equal(requests.length, 4);
	assert.equal(JSON.parse(requests[2].init.body).title, 'Team · Alice');

	// 拉黑后 DM 不推。
	database.run("UPDATE user_notification_channels SET last_notified_at = '1970-01-01 00:00:00'");
	database.run('INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (2, 1)');
	await projectUnreadMessage(env, { room: { id: 10, kind: 'dm', name: '' }, senderId: 1, message: message() });
	assert.equal(requests.length, 4);
});

test('触发：投影注入可替换通知渠道，条件不变', async () => {
	const calls = [];
	const project = createUnreadProjection({
		async countUnread() { return 0; },
		async countMentions() { return 0; },
		async listMemberIds() { return [1, 2]; },
		async notifyInbox() {},
		async enqueueNotification() {},
		async notifyChannels(_env, args) { calls.push(args); },
	});
	await project({ DB: {} }, {
		room: { id: 4, kind: 'public', name: 'Team' },
		senderId: 1,
		message: { id: 8, content: '@bob hello', mentionUserIds: [2], sender: { displayName: 'Alice' } },
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0].kind, 'mention');
	assert.equal(calls[0].userId, 2);
});
