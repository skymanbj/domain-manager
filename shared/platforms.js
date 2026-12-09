// 免费域名平台适配配置 + 预置域名清单 + 常用名称服务器模板

export const PLATFORMS = [
  {
    id: 'digitalplat',
    name: 'DigitalPlat (dpdns/xx.kg/qzz.io/de5.net)',
    shortName: 'DigitalPlat',
    loginUrl: 'https://dashboard.digitalplat.org/',
    dashboardUrl: 'https://dashboard.digitalplat.org/',
    nsManageUrl: 'https://dashboard.digitalplat.org/',
    hosts: ['dashboard.digitalplat.org', 'dash.domain.digitalplat.org', 'register.us.kg', 'nic.us.kg'],
    supportsNs: true,
    hasCaptchaHint: true,
    loginNote: '常见账号密码或第三方登录，可能触发 Cloudflare 人机验证',
    selectors: {
      username: 'input[type="email"], input[name="email"], input[name="username"], input[autocomplete="username"]',
      password: 'input[type="password"], input[name="password"]',
      submit: 'button[type="submit"], input[type="submit"]',
      renewKeywords: ['renew', 'extend', '续期', '续费', '延长'],
      nsInputs: 'input[name*="ns" i], input[placeholder*="nameserver" i], input[placeholder*="ns1" i], input[placeholder*="ns2" i], textarea[name*="ns" i]',
      nsSaveKeywords: ['save', 'update', 'submit', '保存', '更新', '确定']
    }
  },
  {
    id: 'publiczone',
    name: 'PublicZone (nyc.mn)',
    shortName: 'PublicZone',
    loginUrl: 'https://dash.publiczone.org/login',
    dashboardUrl: 'https://dash.publiczone.org/',
    nsManageUrl: 'https://dash.publiczone.org/',
    hosts: ['publiczone.org', 'dash.publiczone.org'],
    supportsNs: true,
    hasCaptchaHint: true,
    loginNote: '常用 GitHub 一键登录，登录后可抓到期日和改 NS',
    selectors: {
      username: 'input[type="email"], input[name="email"], input[name="username"]',
      password: 'input[type="password"]',
      submit: 'button[type="submit"], input[type="submit"]',
      renewKeywords: ['renew', '续期', '续费', 'extend'],
      nsInputs: 'input[name*="ns" i], input[name*="nameserver" i], input[placeholder*="nameserver" i]',
      nsSaveKeywords: ['save', 'update', '保存', '提交']
    }
  },
  {
    id: 'gname',
    name: 'GNAME (eu.cc)',
    shortName: 'GNAME',
    loginUrl: 'https://www.gname.com/login?refer=https%3A%2F%2Fwww.gname.com%2Fuser',
    dashboardUrl: 'https://www.gname.com/user#/admin_ym',
    nsManageUrl: 'https://www.gname.com/user#/admin_ym',
    hosts: ['www.gname.com', 'gname.com', 'gname.vip', 'www.gname.vip'],
    supportsNs: true,
    hasCaptchaHint: true,
    loginNote: '国内域名平台，登录常有滑块或图形验证码',
    selectors: {
      username: 'input[name="username"], input[name="email"], input[placeholder*="账号"], input[placeholder*="邮箱"], input[placeholder*="手机"]',
      password: 'input[type="password"]',
      submit: 'button[type="submit"], .login-btn, button.el-button--primary',
      renewKeywords: ['续费', '续期', 'renew'],
      nsInputs: 'input[placeholder*="DNS" i], input[placeholder*="ns" i], input[name*="dns" i]',
      nsSaveKeywords: ['保存', '确认', '提交', '修改']
    }
  },
  {
    id: 'dnshe',
    name: 'DNSHE.COM',
    shortName: 'DNSHE',
    loginUrl: 'https://api005.dnshe.com/login.php',
    dashboardUrl: 'https://api005.dnshe.com/index.php?m=domain_hub',
    nsManageUrl: 'https://api005.dnshe.com/index.php?m=domain_hub',
    hosts: ['api005.dnshe.com', 'my.dnshe.com', 'dnshe.com'],
    supportsNs: true,
    hasCaptchaHint: true,
    loginNote: 'WHMCS 后台，进入 Domain Hub 管理域名与 NS',
    selectors: {
      username: 'input[name="username"], input[type="email"], #inputEmail',
      password: 'input[name="password"], input[type="password"], #inputPassword',
      submit: 'button[type="submit"], #login',
      renewKeywords: ['renew', '续期', '续费'],
      nsInputs: 'input[name*="ns" i], input[id*="ns" i]',
      nsSaveKeywords: ['save', 'change nameservers', '保存', '更新']
    }
  },
  {
    id: 'desec',
    name: 'deSEC (dedyn.io)',
    shortName: 'deSEC',
    loginUrl: 'https://desec.io/login',
    dashboardUrl: 'https://desec.io/domains/skyman.dedyn.io',
    nsManageUrl: 'https://desec.io/domains/skyman.dedyn.io',
    hosts: ['desec.io'],
    supportsNs: true,
    hasCaptchaHint: false,
    loginNote: '免费安全 DNS，支持查看/配置 NS 记录',
    selectors: {
      username: 'input[type="email"], input[name="email"]',
      password: 'input[type="password"]',
      submit: 'button[type="submit"]',
      renewKeywords: ['renew', 'extend', 'keep'],
      nsInputs: 'input[name*="ns" i], textarea[name*="ns" i]',
      nsSaveKeywords: ['save', 'update']
    }
  },
  {
    id: 'cloudns',
    name: 'ClouDNS (cloudns.* / ip-ddns.com)',
    shortName: 'ClouDNS',
    loginUrl: 'https://www.cloudns.net/',
    dashboardUrl: 'https://www.cloudns.net/records/domain/9503230/',
    nsManageUrl: 'https://www.cloudns.net/records/domain/9503230/',
    hosts: ['www.cloudns.net'],
    supportsNs: true,
    hasCaptchaHint: true,
    loginNote: '支持免费 DNS 区域与 NS 记录管理',
    selectors: {
      username: 'input[name="mail"], input[type="email"], #login2',
      password: 'input[name="password"], input[type="password"], #password2',
      submit: 'button[type="submit"], input[type="submit"]',
      renewKeywords: ['renew', 'extend', '续期'],
      nsInputs: 'input[name*="ns" i], input[name*="record" i]',
      nsSaveKeywords: ['save', 'update', '保存']
    }
  },
  {
    id: 'dynv6',
    name: 'dynv6 (DDNS，无独立 NS)',
    shortName: 'dynv6',
    loginUrl: 'https://dynv6.com/users/sign_in',
    dashboardUrl: 'https://dynv6.com/zones',
    nsManageUrl: 'https://dynv6.com/zones',
    hosts: ['dynv6.com'],
    supportsNs: false,
    hasCaptchaHint: false,
    loginNote: '仅 DDNS 解析（您备注：无 NS）',
    selectors: {
      username: 'input[type="email"], #user_email',
      password: 'input[type="password"], #user_password',
      submit: 'input[type="submit"], button[type="submit"]',
      renewKeywords: ['renew', 'extend'],
      nsInputs: 'input[name*="ns" i]',
      nsSaveKeywords: ['save', 'update']
    }
  }
];

export const DEFAULT_NS_TEMPLATES = [
  {
    id: 'tpl-cf-default',
    name: 'Cloudflare 常用 NS（请按您账号实际 NS 修改）',
    provider: 'Cloudflare',
    nameservers: ['ns1.cloudflare.com', 'ns2.cloudflare.com'],
    note: '请在「名称服务器」页改成您 Cloudflare 后台分配的两条专属 NS（例如 xxx.ns.cloudflare.com）'
  },
  {
    id: 'tpl-cloudns',
    name: 'ClouDNS 免费 DNS',
    provider: 'ClouDNS',
    nameservers: ['ns1.cloudns.net', 'ns2.cloudns.net', 'ns3.cloudns.net', 'ns4.cloudns.net'],
    note: 'ClouDNS 免费名称服务器（以控制台实际分配为准）'
  },
  {
    id: 'tpl-desec',
    name: 'deSEC 安全 DNS',
    provider: 'deSEC',
    nameservers: ['ns1.desec.io', 'ns2.desec.org'],
    note: 'deSEC 官方 DNSSEC 名称服务器'
  },
  {
    id: 'tpl-he',
    name: 'Hurricane Electric (HE.net)',
    provider: 'HE.net',
    nameservers: ['ns1.he.net', 'ns2.he.net', 'ns3.he.net', 'ns4.he.net', 'ns5.he.net'],
    note: '老牌稳定免费 DNS'
  }
];

// 从您提供的书签自动整理的初始域名清单
export const INITIAL_DOMAINS = [
  { id: 'dom-1', domain: 'lbo.dpdns.org', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'DigitalPlat 书签整理' },
  { id: 'dom-2', domain: 'liu-bo.dpdns.org', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'BPB Panel 使用中' },
  { id: 'dom-3', domain: 'skymanbj.dpdns.org', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'DigitalPlat 书签整理' },
  { id: 'dom-4', domain: 'lbvpn.dpdns.org', platformId: 'digitalplat', expiryDate: '2025-09-30', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '书签备注：202509失效（请核对最新到期日）' },
  { id: 'dom-5', domain: 'lbmail.dpdns.org', platformId: 'digitalplat', expiryDate: '2025-09-30', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '书签备注：202509失效' },
  { id: 'dom-6', domain: 'lbcloud.dpdns.org', platformId: 'digitalplat', expiryDate: '2025-09-30', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '书签备注：202509失效' },
  { id: 'dom-7', domain: 'liubo.xx.kg', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'CFNext / 云便签使用中' },
  { id: 'dom-8', domain: 'chatgpt66.xx.kg', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://register.us.kg/panel/overview', note: 'DigitalPlat / us.kg' },
  { id: 'dom-9', domain: '2024925.xx.kg', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://register.us.kg/panel/overview', note: 'DigitalPlat / us.kg' },
  { id: 'dom-10', domain: '6912.qzz.io', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '订阅/微信推送使用中' },
  { id: 'dom-11', domain: '6969.qzz.io', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'Dnsflare / ComfyUI 使用中' },
  { id: 'dom-12', domain: 'schpics.qzz.io', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: 'CF-Workers-SUB 使用中' },
  { id: 'dom-13', domain: 'amcf.de5.net', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '订阅器使用中' },
  { id: 'dom-14', domain: 'lbylylzy.de5.net', platformId: 'digitalplat', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.domain.digitalplat.org/panel/domains', note: '面板使用中' },
  { id: 'dom-17', domain: 'liubo.nyc.mn', platformId: 'publiczone', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.publiczone.org/', note: 'Blog / MoonTV 使用中' },
  { id: 'dom-18', domain: 'lbmail.nyc.mn', platformId: 'publiczone', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dash.publiczone.org/order/service/manage/1046', note: '书签备注：打不开（可核对状态）' },
  { id: 'dom-19', domain: 'liubo.eu.cc', platformId: 'gname', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://www.gname.com/user#/admin_ym', note: 'GNAME 托管' },
  { id: 'dom-20', domain: 'akpl.eu.cc', platformId: 'gname', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://www.gname.com/user#/admin_ym', note: 'GNAME 托管' },
  { id: 'dom-21', domain: 'lbhn.eu.cc', platformId: 'gname', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cf-default', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://www.gname.com/user#/admin_ym', note: 'GNAME 托管' },
  { id: 'dom-25', domain: 'skyman.dedyn.io', platformId: 'desec', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-desec', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://desec.io/domains/skyman.dedyn.io', note: 'deSEC 免费域名' },
  { id: 'dom-26', domain: 'liubo.ip-ddns.com', platformId: 'cloudns', expiryDate: '', renewDaysBefore: 14, autoRenew: true, targetNsTemplateId: 'tpl-cloudns', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://www.cloudns.net/records/domain/9503230/', note: 'ClouDNS 免费域名' },
  { id: 'dom-27', domain: 'liuboo.dynv6.net', platformId: 'dynv6', expiryDate: '', renewDaysBefore: 14, autoRenew: false, targetNsTemplateId: '', customNs: [], liveNs: [], lastCheckedAt: '', manageUrl: 'https://dynv6.com/zones', note: '无 NS，DDNS 域名' }
];

export function getPlatformById(platformId) {
  return PLATFORMS.find((p) => p.id === platformId) || PLATFORMS[0];
}

export function matchPlatformByUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PLATFORMS.find((p) => p.hosts.some((h) => host === h || host.endsWith('.' + h))) || null;
  } catch {
    return null;
  }
}
