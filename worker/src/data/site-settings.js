import { normalizeSiteFileForStorage, siteFileUrlFromStored } from "../site-icon.js";
import { normalizeSiteColorTheme } from "../../../shared/site-theme.ts";

function upsertSetting(db, key, value) {
	return db
		.prepare(
			`INSERT INTO site_settings (setting_key, setting_value, updated_at)
			 VALUES (?, ?, CURRENT_TIMESTAMP)
			 ON CONFLICT(setting_key) DO UPDATE
			 SET setting_value = excluded.setting_value,
			     updated_at = CURRENT_TIMESTAMP`,
		)
		.bind(key, value);
}

// 外部链接只接受完整 URL：管理员手填裸域名时补 https://，避免前端解析成站内相对地址。
export function normalizeSiteExternalUrl(value) {
	const raw = String(value || "").trim();
	if (!raw) return "";
	try {
		const url = new URL(raw);
		return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
	} catch {
		try {
			return new URL(`https://${raw}`).href;
		} catch {
			return "";
		}
	}
}

export async function getSiteSettings(db) {
	const { results } = await db
		.prepare("SELECT setting_key, setting_value FROM site_settings")
		.all();
	const map = Object.fromEntries(
		results.map((row) => [row.setting_key, row.setting_value]),
	);
	return {
		siteName: String(map.site_name || "Edgechat"),
		siteIconUrl: siteFileUrlFromStored(map.site_icon_url),
		loginBgUrl: siteFileUrlFromStored(map.site_login_bg_url),
		newsUrl: String(map.site_news_url || "").trim(),
		mailUrl: String(map.site_mail_url || "").trim(),
		colorTheme: normalizeSiteColorTheme(map.site_color_theme),
	};
}

export async function updateSiteSettings(
	db,
	{ siteName, siteIconUrl, loginBgUrl, newsUrl, mailUrl, colorTheme, siteOrigin = "" },
) {	const statements = [];
	if (siteName !== undefined) {
		statements.push(
			upsertSetting(db, "site_name", String(siteName || "Edgechat").trim() || "Edgechat"),
		);
	}
	if (siteIconUrl !== undefined) {
		statements.push(
			upsertSetting(db, "site_icon_url", normalizeSiteFileForStorage(siteIconUrl, [siteOrigin])),
		);
	}
	if (loginBgUrl !== undefined) {
		statements.push(
			upsertSetting(
				db,
				"site_login_bg_url",
				normalizeSiteFileForStorage(loginBgUrl, [siteOrigin]),
			),
		);
	}
	if (newsUrl !== undefined) {
		statements.push(upsertSetting(db, "site_news_url", normalizeSiteExternalUrl(newsUrl)));
	}
	if (mailUrl !== undefined) {
		statements.push(upsertSetting(db, "site_mail_url", normalizeSiteExternalUrl(mailUrl)));
	}
	if (colorTheme !== undefined) {
		statements.push(upsertSetting(db, "site_color_theme", colorTheme));
	}
	if (statements.length) {
		await db.batch(statements);
	}
	return getSiteSettings(db);
}

// 个人推送通知的全局服务器地址（Bark / NotifyMe / ntfy）：管理员在后台配，
// 存在 site_settings 里。注意 getSiteSettings() 的公开返回对象里不加这三个字段，
// 它们只走管理员接口读；用户在个人配置里填了自部署地址时优先用个人的。
export const NOTIFY_SERVER_DEFAULTS = {
	barkServer: "https://api.day.app",
	notifymeServer: "https://notifyme-server.wzn556.top",
	ntfyServer: "https://ntfy.sh",
};

const NOTIFY_SERVER_KEYS = {
	barkServer: "notify_bark_server",
	notifymeServer: "notify_notifyme_server",
	ntfyServer: "notify_ntfy_server",
};

export async function getNotificationServers(db) {
	const { results } = await db
		.prepare(
			"SELECT setting_key, setting_value FROM site_settings WHERE setting_key IN ('notify_bark_server', 'notify_notifyme_server', 'notify_ntfy_server')",
		)
		.all();
	const map = Object.fromEntries(
		results.map((row) => [row.setting_key, row.setting_value]),
	);
	return {
		barkServer:
			String(map.notify_bark_server || "").trim() || NOTIFY_SERVER_DEFAULTS.barkServer,
		notifymeServer:
			String(map.notify_notifyme_server || "").trim() ||
			NOTIFY_SERVER_DEFAULTS.notifymeServer,
		ntfyServer:
			String(map.notify_ntfy_server || "").trim() || NOTIFY_SERVER_DEFAULTS.ntfyServer,
	};
}

// 只接受完整 http(s) URL；空字符串表示恢复默认（不校验失败）。
export function normalizeNotificationServerUrl(value) {
	const raw = String(value || "").trim();
	if (!raw) return "";
	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:") return "";
		return url.href.replace(/\/$/, "");
	} catch {
		try {
			return new URL(`https://${raw}`).href.replace(/\/$/, "");
		} catch {
			return "";
		}
	}
}

export async function updateNotificationServers(
	db,
	{ barkServer, notifymeServer, ntfyServer },
) {
	const statements = [];
	if (barkServer !== undefined) {
		statements.push(
			upsertSetting(db, NOTIFY_SERVER_KEYS.barkServer, normalizeNotificationServerUrl(barkServer)),
		);
	}
	if (notifymeServer !== undefined) {
		statements.push(
			upsertSetting(db, NOTIFY_SERVER_KEYS.notifymeServer, normalizeNotificationServerUrl(notifymeServer)),
		);
	}
	if (ntfyServer !== undefined) {
		statements.push(
			upsertSetting(db, NOTIFY_SERVER_KEYS.ntfyServer, normalizeNotificationServerUrl(ntfyServer)),
		);
	}
	if (statements.length) {
		await db.batch(statements);
	}
	return getNotificationServers(db);
}
