// 本地存储封装 (chrome.storage.local) — 所有账号与配置仅保存在本机浏览器

import { DEFAULT_NS_TEMPLATES, INITIAL_DOMAINS, PLATFORMS } from './platforms.js';

export const DEFAULT_SETTINGS = {
  checkIntervalHours: 12,
  defaultRenewDaysBefore: 7,
  enableNotifications: true,
  autoSubmitLogin: true,
  autoClickRenew: true,
  autoSubmitNs: false, // 修改 NS 默认先自动填好并高亮保存按钮，防止误操作；可在设置里开启自动点击保存
  enableKeepAlive: true,
  keepAliveIntervalHours: 6,
  lastScanAt: '',
  lastKeepAliveAt: ''
};

// 按域名自动去重并智能合并字段（保留更完整的到期日、NS、API 账号与备注）
function deduplicateDomains(list) {
  if (!Array.isArray(list)) return { list: [], changed: false };
  const map = new Map();
  let changed = false;

  for (const raw of list) {
    const key = String(raw?.domain || '').trim().toLowerCase();
    if (!key) {
      changed = true;
      continue;
    }
    const item = { ...raw, domain: key };
    if (!map.has(key)) {
      map.set(key, item);
    } else {
      changed = true;
      const prev = map.get(key);
      // 合并策略：谁有有效值就保留谁，优先保留带 apiProfileId / 非空到期日 / 非空 NS 的数据
      const merged = {
        ...prev,
        platformId: item.apiProfileId ? item.platformId : (prev.apiProfileId ? prev.platformId : (item.platformId || prev.platformId)),
        apiProfileId: prev.apiProfileId || item.apiProfileId || '',
        remoteId: prev.remoteId || item.remoteId || '',
        expiryDate:
          prev.expiryDate === 'PERMANENT' || item.expiryDate === 'PERMANENT'
            ? 'PERMANENT'
            : (prev.expiryDate || item.expiryDate || ''),
        liveNs: (prev.liveNs?.length && !prev.liveNs[0]?.startsWith('(未设置'))
          ? prev.liveNs
          : (item.liveNs?.length ? item.liveNs : prev.liveNs || []),
        lastCheckedAt: prev.lastCheckedAt || item.lastCheckedAt || '',
        manageUrl: prev.manageUrl || item.manageUrl || '',
        note: prev.note || item.note || '',
        targetNsTemplateId: prev.targetNsTemplateId || item.targetNsTemplateId || '',
        customNs: prev.customNs?.length ? prev.customNs : (item.customNs || []),
        autoRenew: prev.expiryDate === 'PERMANENT' || item.expiryDate === 'PERMANENT' ? false : Boolean(prev.autoRenew || item.autoRenew)
      };
      map.set(key, merged);
    }
  }

  return { list: Array.from(map.values()), changed };
}

export async function ensureInitialized() {
  const data = await chrome.storage.local.get([
    'initialized',
    'domains',
    'accounts',
    'nsTemplates',
    'settings',
    'logs',
    'sessionStatus',
    'apiKeys',
    'apiProfiles'
  ]);

  const updates = {};
  if (!data.initialized) {
    updates.initialized = true;
    updates.domains = INITIAL_DOMAINS;
    updates.nsTemplates = DEFAULT_NS_TEMPLATES;
    updates.accounts = {};
    updates.sessionStatus = {};
    updates.apiKeys = {};
    updates.apiProfiles = [];
    updates.settings = DEFAULT_SETTINGS;
    updates.logs = [
      {
        id: 'log-init',
        time: new Date().toISOString(),
        level: 'info',
        title: '初始化完成',
        detail: `已从您的书签预置 ${INITIAL_DOMAINS.length} 个域名和 ${PLATFORMS.length} 个免费域名平台。`
      }
    ];
  } else {
    if (!Array.isArray(data.domains)) updates.domains = INITIAL_DOMAINS;
    if (!Array.isArray(data.nsTemplates)) updates.nsTemplates = DEFAULT_NS_TEMPLATES;
    if (!data.accounts || typeof data.accounts !== 'object') updates.accounts = {};
    if (!data.sessionStatus || typeof data.sessionStatus !== 'object') updates.sessionStatus = {};
    if (!data.apiKeys || typeof data.apiKeys !== 'object') updates.apiKeys = {};
    if (!Array.isArray(data.apiProfiles)) {
      // 将旧版单账号 apiKeys 平滑迁移到多账号 apiProfiles
      const migrated = [];
      const oldKeys = data.apiKeys || {};
      for (const [providerId, creds] of Object.entries(oldKeys)) {
        if (creds && creds.token) {
          migrated.push({
            id: `ap-mig-${providerId}`,
            providerId,
            label: `${providerId} 账号 1`,
            token: creds.token || '',
            authId: creds.authId || '',
            baseUrl: creds.baseUrl || ''
          });
        }
      }
      updates.apiProfiles = migrated;
    }
    if (!data.settings || typeof data.settings !== 'object') {
      updates.settings = DEFAULT_SETTINGS;
    } else {
      updates.settings = { ...DEFAULT_SETTINGS, ...data.settings };
    }
    if (!Array.isArray(data.logs)) updates.logs = [];

    // 清理已移除的平台（site.ac / zoneabc / zone.id / com.mp / dynu / hostry / l53）的本地残留数据
    const removedPlatforms = new Set(['site_ac', 'zoneabc', 'zoneid', 'com_mp', 'dynu', 'hostry', 'l53']);
    const curDomains = updates.domains || data.domains || [];
    let domainsModified = false;
    const cleanedDomains = curDomains
      .filter((d) => {
        if (removedPlatforms.has(d.platformId)) {
          domainsModified = true;
          return false;
        }
        return true;
      })
      .map((d) => {
        // ClouDNS 免费子域名无到期日，自动修正历史误抓的“上次更新”日期为永久有效
        if (d.platformId === 'cloudns' && d.expiryDate && d.expiryDate !== 'PERMANENT') {
          const days = calcDaysLeft(d.expiryDate);
          if (days !== null && days < 0) {
            domainsModified = true;
            return { ...d, expiryDate: 'PERMANENT', autoRenew: false };
          }
        }
        return d;
      });
    const dedup = deduplicateDomains(cleanedDomains);
    if (domainsModified || dedup.changed) {
      updates.domains = dedup.list;
    }
    const curProfiles = updates.apiProfiles || data.apiProfiles || [];
    const cleanedProfiles = curProfiles.filter((p) => !removedPlatforms.has(p.providerId));
    if (cleanedProfiles.length !== curProfiles.length) {
      updates.apiProfiles = cleanedProfiles;
    }
    const curAccounts = { ...(updates.accounts || data.accounts || {}) };
    let accChanged = false;
    for (const rid of removedPlatforms) {
      if (rid in curAccounts) {
        delete curAccounts[rid];
        accChanged = true;
      }
    }
    if (accChanged) updates.accounts = curAccounts;
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
}

export async function getAllData() {
  await ensureInitialized();
  const data = await chrome.storage.local.get([
    'domains',
    'accounts',
    'nsTemplates',
    'settings',
    'logs',
    'sessionStatus',
    'apiKeys',
    'apiProfiles'
  ]);
  return {
    domains: data.domains || [],
    accounts: data.accounts || {},
    nsTemplates: data.nsTemplates || DEFAULT_NS_TEMPLATES,
    settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
    logs: data.logs || [],
    sessionStatus: data.sessionStatus || {},
    apiKeys: data.apiKeys || {},
    apiProfiles: Array.isArray(data.apiProfiles) ? data.apiProfiles : []
  };
}

export async function saveSessionStatus(sessionStatus) {
  await chrome.storage.local.set({ sessionStatus });
}

export async function saveApiKeys(apiKeys) {
  await chrome.storage.local.set({ apiKeys });
}

export async function saveApiProfiles(apiProfiles) {
  await chrome.storage.local.set({ apiProfiles });
}

export async function saveDomains(domains) {
  const { list } = deduplicateDomains(domains);
  await chrome.storage.local.set({ domains: list });
}

export async function saveAccounts(accounts) {
  await chrome.storage.local.set({ accounts });
}

export async function saveNsTemplates(nsTemplates) {
  await chrome.storage.local.set({ nsTemplates });
}

export async function saveSettings(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  await chrome.storage.local.set({ settings: merged });
  return merged;
}

export async function appendLog(level, title, detail = '') {
  const { logs = [] } = await chrome.storage.local.get(['logs']);
  const entry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: new Date().toISOString(),
    level,
    title,
    detail
  };
  const next = [entry, ...logs].slice(0, 200);
  await chrome.storage.local.set({ logs: next });
  return entry;
}

export async function clearLogs() {
  await chrome.storage.local.set({ logs: [] });
}

export function calcDaysLeft(expiryDateStr) {
  if (!expiryDateStr) return null;
  const target = new Date(`${expiryDateStr}T23:59:59`);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function getExpiryStatus(domain) {
  if (domain.expiryDate === 'PERMANENT') {
    return { code: 'permanent', label: '♾️ 永久有效', daysLeft: 99999 };
  }
  const daysLeft = calcDaysLeft(domain.expiryDate);
  const threshold = Number(domain.renewDaysBefore || 7);
  if (daysLeft === null) {
    return { code: 'unknown', label: '未设置到期日', daysLeft: null };
  }
  if (daysLeft < 0) {
    return { code: 'expired', label: `已过期 ${Math.abs(daysLeft)} 天`, daysLeft };
  }
  if (daysLeft <= threshold) {
    return { code: 'urgent', label: `剩 ${daysLeft} 天（需续期）`, daysLeft };
  }
  if (daysLeft <= 30) {
    return { code: 'soon', label: `剩 ${daysLeft} 天`, daysLeft };
  }
  return { code: 'ok', label: `剩 ${daysLeft} 天`, daysLeft };
}

// 解析 Chrome 导出的书签 HTML，提取新的域名条目
export function extractDomainsFromBookmarksHtml(htmlText) {
  const found = new Map();
  const knownSuffixes = [
    '.dpdns.org', '.xx.kg', '.us.kg', '.qzz.io', '.de5.net',
    '.ggff.net', '.filegear-sg.me', '.nyc.mn', '.eu.cc', '.com.mp',
    '.dev.tc', '.app.tc', '.dedyn.io', '.ip-ddns.com', '.dynv6.net'
  ];

  const regex = /([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)+)/gi;
  let match;
  while ((match = regex.exec(htmlText)) !== null) {
    const raw = match[1].toLowerCase();
    const matchedSuffix = knownSuffixes.find((s) => raw.endsWith(s) && raw.length > s.length + 1);
    if (!matchedSuffix) continue;

    // 归一化为注册级域名（去掉最前面一层子域如 blog.liubo.nyc.mn -> liubo.nyc.mn）
    const suffixParts = matchedSuffix.slice(1).split('.');
    const parts = raw.split('.');
    const rootDomain = parts.slice(-(suffixParts.length + 1)).join('.');
    if (found.has(rootDomain)) continue;

    let platformId = 'digitalplat';
    if (matchedSuffix === '.ggff.net' || matchedSuffix === '.filegear-sg.me') platformId = 'l53';
    else if (matchedSuffix === '.nyc.mn') platformId = 'publiczone';
    else if (matchedSuffix === '.eu.cc') platformId = 'gname';
    else if (matchedSuffix === '.com.mp') platformId = 'com_mp';
    else if (matchedSuffix === '.dev.tc' || matchedSuffix === '.app.tc') platformId = 'site_ac';
    else if (matchedSuffix === '.dedyn.io') platformId = 'desec';
    else if (matchedSuffix === '.ip-ddns.com') platformId = 'cloudns';
    else if (matchedSuffix === '.dynv6.net') platformId = 'dynv6';

    found.set(rootDomain, { domain: rootDomain, platformId });
  }

  return Array.from(found.values());
}
