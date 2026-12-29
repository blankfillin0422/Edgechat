// 字体独立请求，避免 Google Fonts 不可达时阻断页面 CSS 预加载和登录/注册。
// 中文用 Noto Sans SC（人文黑体风格），英文用 Inter；加载失败时系统字体栈兜底。
export function loadAuthFonts() {
  if (document.getElementById('edgechat-auth-fonts')) return;
  const link = document.createElement('link');
  link.id = 'edgechat-auth-fonts';
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Sans+SC:wght@400;500;700&display=swap';
  document.head.appendChild(link);
}
