// 后台 Service Worker：定时到期巡检、桌面提醒、任务队列与 DoH 查询调度

import { getPlatformById, matchPlatformByUrl, PLATFORMS } from './shared/platforms.js';
import { apiGetNameservers, apiRenewDomain, apiSetNameservers, apiTestAndFetch } from './shared/api_clients.js';
import { lookupNameservers } from './shared/doh.js';
import {
  appendLog,
  ensureInitialized,
  getAllData,
  getExpiryStatus,
  saveDomains,
  saveNsTemplates,
  saveSessionStatus,
  saveSettings
} from './shared/storage.js';

const ALARM_NAME = 'domain-expiry-scan';
const ALARM_KEEP_ALIVE = 'domain-session-keepalive';
const TASK_TTL_MS = 15 * 60 * 1000;

async function setupAlarm() {
  const { settings } = await getAllData();
  const hours = Math.max(1, Number(settings.checkIntervalHours || 12));
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: 2,
    periodInMinutes: hours * 60
  });

  await chrome.alarms.clear(ALARM_KEEP_ALIVE);
  if (settings.enableKeepAlive !== false) {
    const kaHours = Math.max(1, Number(settings.keepAliveIntervalHours || 6));
    await chrome.alarms.create(ALARM_KEEP_ALIVE, {
      delayInMinutes: 5,
      periodInMinutes: kaHours * 60
    });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureInitialized();
  await setupAlarm();
  await appendLog('info', '扩展已就绪', '定时到期巡检已启动。');
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureInitialized();
  await setupAlarm();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await runExpiryScan({ autoTriggerRenew: true, source: '定时巡检' });
  } else if (alarm.name === ALARM_KEEP_ALIVE) {
    await runKeepAliveAll({ source: '后台定时保活' });
  }
});

// 维护每个标签页的自动化任务（持久化到 storage.local 防止 SW 休眠丢失）
async function getActiveTasks() {
  const { activeTabTasks = {} } = await chrome.storage.local.get(['activeTabTasks']);
  const now = Date.now();
  let changed = false;
  for (const key of Object.keys(activeTabTasks)) {
    if (!activeTabTasks[key] || now - activeTabTasks[key].createdAt > TASK_TTL_MS) {
      delete activeTabTasks[key];
      changed = true;
    }
  }
  if (changed) {
    await chrome.storage.local.set({ activeTabTasks });
  }
  return activeTabTasks;
}

async function setTabTask(tabId, task) {
  const tasks = await getActiveTasks();
  if (task) {
    tasks[String(tabId)] = task;
  } else {
    delete tasks[String(tabId)];
  }
  await chrome.storage.local.set({ activeTabTasks: tasks });
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await setTabTask(tabId, null);
});

async function notifyUser(title, message) {
  const { settings } = await getAllData();
  if (!settings.enableNotifications) return;
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `免费域名管家 - ${title}`,
      message
    });
  } catch {
    // 忽略通知权限异常
  }
}

async function startAutomationTask({ action, platformId, domainId, nameservers = [], backgroundTab = false }) {
  const { domains, nsTemplates, apiProfiles } = await getAllData();
  const domainObj = domainId ? domains.find((d) => d.id === domainId) : null;
  const resolvedPlatformId = platformId || domainObj?.platformId || 'digitalplat';
  const platform = getPlatformById(resolvedPlatformId);

  let resolvedNs = nameservers;
  if (action === 'set_ns' && (!resolvedNs || resolvedNs.length === 0) && domainObj) {
    if (Array.isArray(domainObj.customNs) && domainObj.customNs.length > 0) {
      resolvedNs = domainObj.customNs;
    } else if (domainObj.targetNsTemplateId) {
      const tpl = nsTemplates.find((t) => t.id === domainObj.targetNsTemplateId);
      if (tpl) resolvedNs = tpl.nameservers;
    }
  }

  // 优先匹配该域名绑定的多账号 API Profile；未绑定则匹配同平台第一个有效 Token
  const matchedProfile = domainObj
    ? (apiProfiles.find((p) => p.id === domainObj.apiProfileId && p.token) ||
       apiProfiles.find((p) => p.providerId === resolvedPlatformId && p.token))
    : null;

  if (action === 'renew' && domainObj && matchedProfile) {
    const renewRes = await apiRenewDomain(resolvedPlatformId, domainObj, matchedProfile);
    if (renewRes.ok) {
      if (renewRes.expiryDate) domainObj.expiryDate = renewRes.expiryDate;
      await saveDomains(domains);
      await appendLog('info', `⚡ API 自动续期成功（${matchedProfile.label}）`, renewRes.message);
      await notifyUser('API 自动续期成功', renewRes.message);
      return { ok: true, viaApi: true, message: renewRes.message };
    }
    if (!renewRes.fallbackToWeb) {
      await appendLog('warn', `API 续期失败（${matchedProfile.label}），改用网页模式`, renewRes.error);
    }
  }

  if (action === 'set_ns' && domainObj && matchedProfile) {
    const apiRes = await apiSetNameservers(
      resolvedPlatformId,
      domainObj.domain,
      resolvedNs,
      matchedProfile,
      domainObj
    );
    if (apiRes.ok) {
      domainObj.liveNs = apiRes.liveNs || resolvedNs;
      domainObj.lastCheckedAt = new Date().toISOString();
      await saveDomains(domains);
      await appendLog('info', `⚡ API 修改 NS 成功（${matchedProfile.label}）`, apiRes.message);
      return { ok: true, viaApi: true, message: `${apiRes.message}（账号：${matchedProfile.label}）` };
    }
    if (!apiRes.fallbackToWeb) {
      await appendLog('warn', `API 修改 NS 失败（${matchedProfile.label}），改用网页模式`, apiRes.error);
    }
  }

  let targetUrl = platform.dashboardUrl;
  if (action === 'login') {
    targetUrl = platform.loginUrl || platform.dashboardUrl;
  } else if (domainObj?.manageUrl) {
    targetUrl = domainObj.manageUrl;
  } else if (action === 'set_ns') {
    targetUrl = platform.nsManageUrl || platform.dashboardUrl;
  }

  const tab = await chrome.tabs.create({
    url: targetUrl,
    active: !backgroundTab
  });

  const task = {
    tabId: tab.id,
    action,
    platformId: platform.id,
    domainId: domainObj?.id || '',
    domainName: domainObj?.domain || '',
    targetUrl,
    nameservers: resolvedNs || [],
    stage: 'init',
    createdAt: Date.now()
  };

  await setTabTask(tab.id, task);

  const actionNames = {
    login: '自动登录',
    renew: '自动续期',
    set_ns: '配置名称服务器 (NS)',
    sync_expiry: '同步到期日'
  };
  await appendLog(
    'info',
    `启动任务：${actionNames[action] || action}`,
    `${platform.shortName}${domainObj ? ` / ${domainObj.domain}` : ''}`
  );

  return { ok: true, tabId: tab.id, task };
}

async function runExpiryScan({ autoTriggerRenew = false, source = '手动巡检' } = {}) {
  const { domains, settings } = await getAllData();
  const urgentList = [];
  const expiredList = [];

  for (const d of domains) {
    const status = getExpiryStatus(d);
    if (status.code === 'expired') {
      expiredList.push({ domain: d, status });
    } else if (status.code === 'urgent') {
      urgentList.push({ domain: d, status });
    }
  }

  await saveSettings({ ...settings, lastScanAt: new Date().toISOString() });

  const summary = `共 ${domains.length} 个域名，即将到期需续期 ${urgentList.length} 个，已过期 ${expiredList.length} 个。`;
  await appendLog(
    urgentList.length > 0 || expiredList.length > 0 ? 'warn' : 'info',
    `${source}完成`,
    summary
  );

  if (urgentList.length > 0 || expiredList.length > 0) {
    const names = [...urgentList, ...expiredList]
      .slice(0, 4)
      .map((x) => `${x.domain.domain}(${x.status.label})`)
      .join('、');
    await notifyUser('域名到期提醒', `${summary}\n${names}`);
  }

  let triggered = 0;
  if (autoTriggerRenew && urgentList.length > 0) {
    // 每次定时巡检最多自动打开 3 个待续期页面，避免瞬间弹出过多标签页
    const candidates = urgentList.filter((x) => x.domain.autoRenew).slice(0, 3);
    for (const item of candidates) {
      await startAutomationTask({
        action: 'renew',
        platformId: item.domain.platformId,
        domainId: item.domain.id,
        backgroundTab: true
      });
      triggered += 1;
    }
  }

  return {
    ok: true,
    total: domains.length,
    urgentCount: urgentList.length,
    expiredCount: expiredList.length,
    triggered
  };
}

async function resolveDomainNs(domainObj, apiProfiles = []) {
  // 1. 优先尝试通过已绑定的平台官方 API 读取后台真实配置的 NS
  const matchedProfile =
    apiProfiles.find((p) => p.id === domainObj.apiProfileId && p.token) ||
    apiProfiles.find((p) => p.providerId === domainObj.platformId && p.token);

  if (matchedProfile) {
    const apiRes = await apiGetNameservers(domainObj.platformId, domainObj, matchedProfile);
    if (apiRes.ok && apiRes.ns.length > 0) {
      return apiRes;
    }
  }

  // 2. 兜底使用多通道 DoH 实时查询
  return lookupNameservers(domainObj.domain);
}

async function checkSingleDomainNs(domainId) {
  const { domains, apiProfiles } = await getAllData();
  const idx = domains.findIndex((d) => d.id === domainId);
  if (idx === -1) return { ok: false, error: '未找到该域名' };

  const res = await resolveDomainNs(domains[idx], apiProfiles);
  if (res.ok) {
    domains[idx].liveNs = res.ns;
    domains[idx].lastCheckedAt = new Date().toISOString();
    await saveDomains(domains);
  }
  return { ...res, domain: domains[idx] };
}

async function checkAllDomainsNs() {
  const { domains, apiProfiles } = await getAllData();
  let success = 0;
  let checkedTotal = 0;
  for (let i = 0; i < domains.length; i += 1) {
    const plat = getPlatformById(domains[i].platformId);
    if (!plat.supportsNs) continue;
    checkedTotal += 1;
    const res = await resolveDomainNs(domains[i], apiProfiles);
    if (res.ok) {
      domains[i].liveNs = res.ns;
      domains[i].lastCheckedAt = new Date().toISOString();
      success += 1;
    }
  }
  await saveDomains(domains);
  await appendLog('info', '批量检测名称服务器完成', `成功检测 ${success} / ${checkedTotal} 个支持 NS 的域名。`);
  return { ok: true, success, total: checkedTotal, domains };
}

// 带浏览器 Cookie 静默访问平台控制台页，既延长免登录有效期，又检测当前是否在线
async function keepAliveSinglePlatform(platformId) {
  const platform = getPlatformById(platformId);
  const now = new Date().toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(platform.dashboardUrl, {
      method: 'GET',
      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal
    });
    clearTimeout(timer);

    const finalUrl = (resp.url || '').toLowerCase();
    const text = await resp.text();
    const lowerText = text.slice(0, 12000).toLowerCase();

    if (
      resp.status === 403 ||
      resp.status === 503 ||
      lowerText.includes('cf-browser-verification') ||
      lowerText.includes('just a moment...') ||
      lowerText.includes('challenges.cloudflare.com')
    ) {
      return { loggedIn: null, checkedAt: now, note: '受人机盾保护，需浏览器打开确认' };
    }

    const redirectedToLogin =
      /\/(login|signin|sign_in|auth\/login|account\/login)\b/.test(finalUrl) ||
      finalUrl.includes('login.php');
    const hasPasswordForm =
      lowerText.includes('type="password"') || lowerText.includes("type='password'");

    if (resp.status === 401 || redirectedToLogin || hasPasswordForm) {
      return { loggedIn: false, checkedAt: now, note: '未登录或登录已过期' };
    }

    if (resp.ok) {
      return { loggedIn: true, checkedAt: now, note: '在线（已静默保活）' };
    }

    return { loggedIn: null, checkedAt: now, note: `HTTP ${resp.status}` };
  } catch (err) {
    return { loggedIn: null, checkedAt: now, note: `无法访问：${err?.name === 'AbortError' ? '超时' : '网络错误'}` };
  }
}

async function runKeepAliveAll({ source = '手动保活' } = {}) {
  const { sessionStatus, settings } = await getAllData();
  const nextStatus = { ...sessionStatus };
  let onlineCount = 0;

  for (const p of PLATFORMS) {
    const res = await keepAliveSinglePlatform(p.id);
    nextStatus[p.id] = res;
    if (res.loggedIn === true) onlineCount += 1;
  }

  await saveSessionStatus(nextStatus);
  await saveSettings({ ...settings, lastKeepAliveAt: new Date().toISOString() });
  await appendLog(
    'info',
    `${source}完成`,
    `当前检测到 ${onlineCount} / ${PLATFORMS.length} 个平台保持免登录在线状态。`
  );
  return { ok: true, onlineCount, total: PLATFORMS.length, sessionStatus: nextStatus };
}

async function scrapeActiveTabExpiries() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab?.id || !activeTab.url || !activeTab.url.startsWith('http')) {
    return { ok: false, error: '当前标签页不是普通网页，请先切到域名平台列表页再点此按钮。' };
  }

  const { domains } = await getAllData();
  const domainList = domains.map((d) => ({ id: d.id, domain: d.domain, expiryDate: d.expiryDate || '' }));

  let execResults;
  try {
    execResults = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id, allFrames: true },
      args: [domainList],
      func: (knownDomains) => {
        const monthMap = {
          jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
          apr: 4, april: 4, may: 5, jun: 6, june: 6,
          jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
          oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
        };

        function extractBestDate(text) {
          if (!text) return null;
          if (/到期(?:时间|日期)?[：:\s]*(?:永久有效|永久|永不过期|never|permanent|lifetime)/i.test(text) ||
              /剩余时间[：:\s]*(?:永久有效|永久)/i.test(text)) {
            return 'PERMANENT';
          }
          const candidates = [];
          const ymd = /(?<!\d)(20\d{2}|21\d{2})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})日?(?!\d)/g;
          let m;
          while ((m = ymd.exec(text)) !== null) {
            const mo = Number(m[2]);
            const d = Number(m[3]);
            if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
              candidates.push(`${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
            }
          }
          const eng1 = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2}|21\d{2})\b/gi;
          while ((m = eng1.exec(text)) !== null) {
            const mo = monthMap[m[1].toLowerCase()];
            const d = Number(m[2]);
            if (mo && d >= 1 && d <= 31) {
              candidates.push(`${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
            }
          }
          const eng2 = /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2}|21\d{2})\b/gi;
          while ((m = eng2.exec(text)) !== null) {
            const d = Number(m[1]);
            const mo = monthMap[m[2].toLowerCase()];
            if (mo && d >= 1 && d <= 31) {
              candidates.push(`${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
            }
          }
          if (!candidates.length) return null;
          candidates.sort();
          return candidates[candidates.length - 1];
        }

        const allNames = knownDomains.map((x) => x.domain.toLowerCase());
        const bodyText = document.body?.innerText || '';
        const lowerBody = bodyText.toLowerCase();
        const links = Array.from(document.querySelectorAll('a[href]'));
        const found = [];

        for (const item of knownDomains) {
          const lowerDomain = item.domain.toLowerCase();
          let detected = null;

          // 1. 优先从链接卡片找
          for (const a of links) {
            const t = (a.innerText || '').trim().toLowerCase();
            const h = (a.getAttribute('href') || '').toLowerCase();
            if (t === lowerDomain || h.endsWith('/' + lowerDomain) || h.includes(lowerDomain)) {
              let container = a.parentElement;
              for (let depth = 0; depth < 6 && container && container !== document.body; depth += 1) {
                const cText = container.innerText || '';
                if (cText.length > 500) break;
                const otherCount = allNames.filter((o) => o !== lowerDomain && cText.toLowerCase().includes(o)).length;
                if (otherCount > 0) break;
                const d = extractBestDate(cText);
                if (d) { detected = d; break; }
                container = container.parentElement;
              }
              if (detected) break;
            }
          }

          // 2. 全文所有位置兜底
          if (!detected) {
            let from = 0;
            while (from < lowerBody.length) {
              const pos = lowerBody.indexOf(lowerDomain, from);
              if (pos === -1) break;
              let endPos = Math.min(bodyText.length, pos + 260);
              for (const other of allNames) {
                if (other === lowerDomain) continue;
                const nextIdx = lowerBody.indexOf(other, pos + lowerDomain.length);
                if (nextIdx !== -1 && nextIdx < endPos) endPos = nextIdx;
              }
              const d = extractBestDate(bodyText.slice(pos, endPos));
              if (d) { detected = d; break; }
              from = pos + lowerDomain.length;
            }
          }

          if (detected) {
            found.push({ domainId: item.id, domain: item.domain, expiryDate: detected });
          }
        }

        // 3. 自动发现页面上所有免费域名（含 ClouDNS /main/ 专属区域链接识别）
        const suffixes = [
          '.dpdns.org', '.xx.kg', '.us.kg', '.qzz.io', '.de5.net',
          '.ggff.net', '.filegear-sg.me', '.nyc.mn', '.eu.cc', '.com.mp',
          '.dev.tc', '.app.tc', '.dedyn.io', '.ip-ddns.com', '.free-ddns.com',
          '.ddns-ip.net', '.dynv6.net', '.us.ci', '.l.cd', '.zone.id', '.zabc.net'
        ];
        const isCloudnsSuffix = (host) => /\.cloudns\.[a-z]{2,5}$/i.test(host);
        const foundSet = new Set(found.map((x) => x.domain.toLowerCase()));
        const knownSet = new Set(knownDomains.map((x) => x.domain.toLowerCase()));
        const pageDiscovered = new Map(); // domain -> manageUrl

        // 3a. 优先识别 ClouDNS 等后台指向域名记录页的链接（例如 /records/domain/9503230/）
        for (const a of links) {
          const href = a.href || a.getAttribute('href') || '';
          const text = (a.innerText || '').trim().toLowerCase();
          if (/\/records\/domain\/\d+/i.test(href) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(text)) {
            if (!foundSet.has(text)) {
              pageDiscovered.set(text, href);
            }
          }
        }

        // 3b. 全文正则扫描常见免费后缀
        const domainRegex = /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)+)\b/gi;
        let dm;
        while ((dm = domainRegex.exec(lowerBody)) !== null) {
          const raw = dm[1].toLowerCase();
          if (suffixes.some((s) => raw.endsWith(s) && raw.length > s.length + 1) || isCloudnsSuffix(raw)) {
            if (raw.startsWith('www.') || raw.startsWith('dash.') || raw.startsWith('api.') || raw.startsWith('ns')) continue;
            if (!foundSet.has(raw) && !pageDiscovered.has(raw)) {
              pageDiscovered.set(raw, '');
            }
          }
        }

        const isCloudnsPage = location.hostname.toLowerCase().includes('cloudns.net');
        const wholePageDate = isCloudnsPage ? 'PERMANENT' : (pageDiscovered.size === 1 ? extractBestDate(bodyText) : null);
        for (const [newDomain, manageUrl] of pageDiscovered.entries()) {
          let detected = wholePageDate;
          if (!detected) {
            const pos = lowerBody.indexOf(newDomain);
            if (pos !== -1) {
              detected = extractBestDate(bodyText.slice(pos, Math.min(bodyText.length, pos + 400)));
            }
          }
          // 新域名、有到期日、或带专属管理链接（如 ClouDNS）都返回拉取
          if (detected || !knownSet.has(newDomain) || manageUrl) {
            found.push({
              domainId: '',
              domain: newDomain,
              expiryDate: detected || '',
              manageUrl: manageUrl || '',
              isNew: !knownSet.has(newDomain)
            });
          }
        }

        return found;
      }
    });
  } catch (err) {
    return { ok: false, error: `无法读取当前页面：${err?.message || err}` };
  }

  // 合并主页面与所有 iframe 子框架的抓取结果并去重
  const foundMap = new Map();
  for (const frameRes of execResults || []) {
    for (const item of frameRes?.result || []) {
      const key = String(item.domain || '').toLowerCase();
      if (!key) continue;
      if (!foundMap.has(key) || item.expiryDate === 'PERMANENT') {
        foundMap.set(key, item);
      }
    }
  }
  const foundList = Array.from(foundMap.values());
  if (foundList.length === 0) {
    return { ok: false, error: '当前页面未识别到域名到期日（请确认页面已加载出域名或详情信息）。' };
  }

  const activePlatform = matchPlatformByUrl(activeTab.url || '');
  let updated = 0;
  let added = 0;
  const needNsCheck = [];

  for (const f of foundList) {
    let target = f.domainId
      ? domains.find((d) => d.id === f.domainId)
      : domains.find((d) => d.domain.toLowerCase() === f.domain.toLowerCase());

    if (!target) {
      target = {
        id: `dom-page-${Date.now()}-${added}`,
        domain: f.domain.toLowerCase(),
        platformId: activePlatform?.id || 'digitalplat',
        expiryDate: f.expiryDate || '',
        renewDaysBefore: 14,
        autoRenew: f.expiryDate !== 'PERMANENT',
        targetNsTemplateId: 'tpl-cf-default',
        customNs: [],
        liveNs: [],
        lastCheckedAt: '',
        manageUrl: f.manageUrl || activeTab.url || '',
        note: '从当前网页自动拉取收录'
      };
      domains.unshift(target);
      added += 1;
      needNsCheck.push(target);
    } else {
      if (f.manageUrl && !target.manageUrl) {
        target.manageUrl = f.manageUrl;
        updated += 1;
      }
      if (f.expiryDate && target.expiryDate !== f.expiryDate) {
        target.expiryDate = f.expiryDate;
        if (f.expiryDate === 'PERMANENT') target.autoRenew = false;
        updated += 1;
      }
      if (!target.liveNs || target.liveNs.length === 0) needNsCheck.push(target);
    }
  }

  // 自动通过 DoH 补齐本次抓到域名的实时 DNS 服务器 (NS)
  for (const item of needNsCheck.slice(0, 10)) {
    const nsRes = await lookupNameservers(item.domain);
    if (nsRes.ok && nsRes.ns.length > 0) {
      item.liveNs = nsRes.ns;
      item.lastCheckedAt = new Date().toISOString();
    }
  }

  if (updated > 0 || added > 0 || needNsCheck.length > 0) {
    await saveDomains(domains);
  }
  const detail = foundList
    .map((f) => `${f.domain}(${f.expiryDate === 'PERMANENT' ? '永久有效' : f.expiryDate || '已拉取'})`)
    .join('、');
  await appendLog(
    'info',
    `手动抓取当前页（识别 ${foundList.length} 个，新增 ${added} 个，更新 ${updated} 个）`,
    detail
  );

  return {
    ok: true,
    foundCount: foundList.length,
    updatedCount: updated + added,
    detail
  };
}

async function scrapeActiveTabDns() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab?.id || !activeTab.url || !activeTab.url.startsWith('http')) {
    return { ok: false, error: '当前标签页不是普通网页，请先切到域名管理/DNS设置页再点此按钮。' };
  }

  const { domains } = await getAllData();
  const domainList = domains.map((d) => ({ id: d.id, domain: d.domain }));

  let execResults;
  try {
    execResults = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id, allFrames: true },
      args: [domainList],
      func: (knownDomains) => {
        const suffixes = [
          '.dpdns.org', '.xx.kg', '.us.kg', '.qzz.io', '.de5.net',
          '.ggff.net', '.filegear-sg.me', '.nyc.mn', '.eu.cc', '.com.mp',
          '.dev.tc', '.app.tc', '.dedyn.io', '.ip-ddns.com', '.dynv6.net',
          '.us.ci', '.l.cd'
        ];

        const hostPattern = /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})+\.[a-z]{2,})\b/gi;

        function isLikelyNameserver(host, excludeSet) {
          const h = host.toLowerCase().replace(/\.$/, '');
          if (excludeSet.has(h)) return false;
          if (/^[a-z0-9-]+\.ns\.cloudflare\.com$/.test(h)) return true;
          if (/^(?:ns|dns|nameserver|pdns|f1g1ns|vip\d|ns\d)[a-z0-9-]*\.[a-z0-9-]+(?:\.[a-z]{2,})+$/.test(h)) return true;
          if (/\.(?:cloudflare\.com|hostry\.com|cloudns\.net|desec\.io|desec\.org|he\.net|dnspod\.net|alidns\.com|registrar-servers\.com|gname\.net|dynu\.com|digitalplat\.org|us\.kg|nsone\.net|awsdns-\d+\.[a-z]+)$/.test(h)) {
            if (h.includes('ns') || h.includes('dns')) return true;
          }
          return false;
        }

        function extractNsFromText(text, excludeSet) {
          const out = new Set();
          if (!text) return [];
          let m;
          const re = new RegExp(hostPattern.source, 'gi');
          while ((m = re.exec(text)) !== null) {
            const candidate = m[1].toLowerCase();
            if (isLikelyNameserver(candidate, excludeSet)) {
              out.add(candidate);
            }
          }
          return Array.from(out).sort();
        }

        // 0. 优先检测是否有可见的「修改DNS / NS」弹窗（如 GNAME 的弹窗），避免与背景列表里的其他域名串台
        const dialogNodes = Array.from(
          document.querySelectorAll('.el-dialog, .ant-modal, .modal.show, .modal-dialog, [role="dialog"], .layui-layer')
        ).filter((el) => {
          const st = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && rect.width > 120 && rect.height > 80;
        });

        for (const dlg of dialogNodes) {
          const dlgInputs = Array.from(dlg.querySelectorAll('input, textarea'))
            .map((el) => String(el.value || '').trim())
            .filter(Boolean);
          const dlgText = `${dlg.innerText || ''}\n${dlgInputs.join('\n')}`;
          const dlgLower = dlgText.toLowerCase();

          const dlgDomains = [];
          const dlgDomainSet = new Set();
          for (const item of knownDomains) {
            const d = item.domain.toLowerCase();
            if (dlgLower.includes(d)) {
              dlgDomains.push({ domainId: item.id, domain: d });
              dlgDomainSet.add(d);
            }
          }
          let dgm;
          const dgRe = new RegExp(hostPattern.source, 'gi');
          while ((dgm = dgRe.exec(dlgLower)) !== null) {
            const raw = dgm[1].toLowerCase();
            if (!dlgDomainSet.has(raw) && suffixes.some((s) => raw.endsWith(s) && raw.length > s.length + 1)) {
              dlgDomains.push({ domainId: '', domain: raw });
              dlgDomainSet.add(raw);
            }
          }

          const dlgNs = extractNsFromText(dlgText, dlgDomainSet);
          if (dlgDomains.length >= 1 && dlgNs.length > 0) {
            return {
              ok: true,
              items: [{ domainId: dlgDomains[0].domainId, domain: dlgDomains[0].domain, ns: dlgNs }]
            };
          }
        }

        // 1. 收集页面正文 + 所有输入框的值（包括只读/禁用框里的域名和 NS）
        const bodyText = document.body?.innerText || '';
        const inputValues = Array.from(document.querySelectorAll('input, textarea'))
          .map((el) => ({
            val: String(el.value || '').trim(),
            meta: `${el.name || ''} ${el.id || ''} ${el.placeholder || ''}`.toLowerCase()
          }))
          .filter((x) => x.val);

        const combinedText = `${location.href}\n${inputValues.map((x) => x.val).join('\n')}\n${bodyText}`;
        const lowerCombined = combinedText.toLowerCase();

        // 2. 找出页面上出现的域名（已知域名 + 自动发现的免费域名）
        const matchedDomains = [];
        const matchedSet = new Set();
        for (const item of knownDomains) {
          const d = item.domain.toLowerCase();
          if (lowerCombined.includes(d)) {
            matchedDomains.push({ domainId: item.id, domain: d });
            matchedSet.add(d);
          }
        }

        let dm;
        const dRe = new RegExp(hostPattern.source, 'gi');
        while ((dm = dRe.exec(lowerCombined)) !== null) {
          const raw = dm[1].toLowerCase();
          if (!matchedSet.has(raw) && suffixes.some((s) => raw.endsWith(s) && raw.length > s.length + 1)) {
            matchedDomains.push({ domainId: '', domain: raw });
            matchedSet.add(raw);
          }
        }

        // 3. 提取页面里的全部 NS（先从输入框抓，再从正文抓）
        const nsFromInputs = new Set();
        for (const item of inputValues) {
          const foundInVal = extractNsFromText(item.val, matchedSet);
          foundInVal.forEach((ns) => nsFromInputs.add(ns));
          // 如果输入框明确标注了 ns / dns，里面填的合法主机名也直接收录
          if (/ns|dns|nameserver/.test(item.meta)) {
            const re = new RegExp(hostPattern.source, 'gi');
            let im;
            while ((im = re.exec(item.val)) !== null) {
              const h = im[1].toLowerCase();
              if (!matchedSet.has(h)) nsFromInputs.add(h);
            }
          }
        }

        const pageAllNs = Array.from(
          new Set([...nsFromInputs, ...extractNsFromText(bodyText, matchedSet)])
        ).sort();

        if (pageAllNs.length === 0) {
          return { ok: false, reason: '当前页面未找到名称服务器 (NS) 地址（请先点进域名的 DNS 服务器/NS 设置页）。' };
        }

        if (matchedDomains.length === 0) {
          return { ok: false, reason: `页面抓到了 NS（${pageAllNs.join(', ')}），但未识别出对应的域名。` };
        }

        // 如果页面上只有 1 个目标域名（典型详情页/弹窗），直接全量绑定给它
        if (matchedDomains.length === 1) {
          return {
            ok: true,
            items: [{ domainId: matchedDomains[0].domainId, domain: matchedDomains[0].domain, ns: pageAllNs }]
          };
        }

        // 多个域名（列表页）：先尝试按行/卡片分别匹配；如果某域名在只读/顶部输入框中唯一出现则优先绑给它
        const items = [];
        const allNames = matchedDomains.map((x) => x.domain);
        const lowerBody = bodyText.toLowerCase();

        for (const md of matchedDomains) {
          const pos = lowerBody.indexOf(md.domain);
          if (pos === -1) continue;
          let endPos = Math.min(bodyText.length, pos + 300);
          for (const other of allNames) {
            if (other === md.domain) continue;
            const nextIdx = lowerBody.indexOf(other, pos + md.domain.length);
            if (nextIdx !== -1 && nextIdx < endPos) endPos = nextIdx;
          }
          const localNs = extractNsFromText(bodyText.slice(pos, endPos), matchedSet);
          if (localNs.length > 0) {
            items.push({ domainId: md.domainId, domain: md.domain, ns: localNs });
          }
        }

        // 兜底：如果是详情页但侧边栏带出了其他域名，优先取 URL 或输入框里出现的那个主域名
        if (items.length === 0) {
          const urlLower = location.href.toLowerCase();
          const inputTextLower = inputValues.map((x) => x.val.toLowerCase()).join('\n');
          const primary =
            matchedDomains.find((m) => urlLower.includes(m.domain)) ||
            matchedDomains.find((m) => inputTextLower.includes(m.domain)) ||
            matchedDomains[0];
          items.push({ domainId: primary.domainId, domain: primary.domain, ns: pageAllNs });
        }

        return { ok: true, items };
      }
    });
  } catch (err) {
    return { ok: false, error: `无法读取当前页面：${err?.message || err}` };
  }

  // 合并主页面与所有 iframe 子框架的 DNS/NS 抓取结果
  const mergedItems = new Map();
  let lastReason = '';
  for (const frameRes of execResults || []) {
    const r = frameRes?.result;
    if (r?.ok && Array.isArray(r.items)) {
      for (const entry of r.items) {
        const key = String(entry.domain || '').toLowerCase();
        if (!key || !entry.ns?.length) continue;
        const prev = mergedItems.get(key);
        if (prev) {
          prev.ns = [...new Set([...prev.ns, ...entry.ns])].sort();
        } else {
          mergedItems.set(key, { ...entry, domain: key });
        }
      }
    } else if (r?.reason && !lastReason) {
      lastReason = r.reason;
    }
  }

  const itemsList = Array.from(mergedItems.values());
  if (itemsList.length === 0) {
    return { ok: false, error: lastReason || '当前页面未识别到 DNS 服务器信息。' };
  }

  const activePlatform = matchPlatformByUrl(activeTab.url || '');
  let updated = 0;
  let added = 0;

  for (const entry of itemsList) {
    let target = entry.domainId
      ? domains.find((d) => d.id === entry.domainId)
      : domains.find((d) => d.domain.toLowerCase() === entry.domain.toLowerCase());

    if (!target) {
      target = {
        id: `dom-dns-${Date.now()}-${added}`,
        domain: entry.domain.toLowerCase(),
        platformId: activePlatform?.id || 'digitalplat',
        expiryDate: '',
        renewDaysBefore: 14,
        autoRenew: true,
        targetNsTemplateId: 'tpl-cf-default',
        customNs: [],
        liveNs: entry.ns,
        lastCheckedAt: new Date().toISOString(),
        manageUrl: activeTab.url || '',
        note: '从当前网页 DNS 抓取自动收录'
      };
      domains.unshift(target);
      added += 1;
    } else {
      target.liveNs = entry.ns;
      target.lastCheckedAt = new Date().toISOString();
      updated += 1;
    }
  }

  await saveDomains(domains);
  const detail = itemsList.map((x) => `${x.domain} -> ${x.ns.join(', ')}`).join('；');
  await appendLog('info', `抓取当前页 DNS/NS（更新 ${updated + added} 个）`, detail);

  return {
    ok: true,
    count: itemsList.length,
    detail
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'START_ACTION': {
          const result = await startAutomationTask(msg.payload || {});
          sendResponse(result);
          break;
        }
        case 'GET_TAB_TASK': {
          const tabId = sender.tab?.id;
          if (!tabId) {
            sendResponse({ task: null });
            return;
          }
          const tasks = await getActiveTasks();
          const task = tasks[String(tabId)] || null;
          if (!task) {
            sendResponse({ task: null });
            return;
          }
          const { accounts, settings } = await getAllData();
          const platform = getPlatformById(task.platformId);
          sendResponse({
            task,
            platform,
            account: accounts[task.platformId] || null,
            settings
          });
          break;
        }
        case 'UPDATE_TAB_TASK': {
          const tabId = sender.tab?.id;
          if (tabId) {
            if (msg.done) {
              await setTabTask(tabId, null);
            } else {
              const tasks = await getActiveTasks();
              const prev = tasks[String(tabId)];
              if (prev) {
                await setTabTask(tabId, { ...prev, ...(msg.patch || {}) });
              }
            }
          }
          sendResponse({ ok: true });
          break;
        }
        case 'REPORT_EXPIRY': {
          const { domainId, expiryDate } = msg;
          if (domainId && expiryDate) {
            const { domains } = await getAllData();
            const item = domains.find((d) => d.id === domainId);
            if (item && item.expiryDate !== expiryDate) {
              item.expiryDate = expiryDate;
              await saveDomains(domains);
              await appendLog('info', '自动同步到期日', `${item.domain} 到期日已更新为 ${expiryDate}`);
            }
          }
          sendResponse({ ok: true });
          break;
        }
        case 'REPORT_SESSION_ONLINE': {
          const platform = matchPlatformByUrl(sender.tab?.url || '');
          if (platform) {
            const { sessionStatus } = await getAllData();
            sessionStatus[platform.id] = {
              loggedIn: true,
              checkedAt: new Date().toISOString(),
              note: '浏览器已登录在线（已记录）'
            };
            await saveSessionStatus(sessionStatus);
          }
          sendResponse({ ok: true });
          break;
        }
        case 'GET_PLATFORM_DOMAINS': {
          const platform = matchPlatformByUrl(sender.tab?.url || '');
          if (!platform) {
            sendResponse({ ok: false, domains: [] });
            return;
          }
          const { domains } = await getAllData();
          const list = domains
            .filter((d) => d.platformId === platform.id)
            .map((d) => ({ id: d.id, domain: d.domain, expiryDate: d.expiryDate || '' }));
          sendResponse({ ok: true, platformId: platform.id, platformName: platform.shortName, domains: list });
          break;
        }
        case 'REPORT_BATCH_EXPIRIES': {
          const updates = Array.isArray(msg.updates) ? msg.updates : [];
          if (updates.length === 0) {
            sendResponse({ ok: true, updatedCount: 0 });
            return;
          }
          const { domains } = await getAllData();
          const changedNames = [];
          for (const u of updates) {
            const item = domains.find((d) => d.id === u.domainId || d.domain.toLowerCase() === String(u.domain || '').toLowerCase());
            if (item && u.expiryDate && item.expiryDate !== u.expiryDate) {
              item.expiryDate = u.expiryDate;
              changedNames.push(`${item.domain}(${u.expiryDate})`);
            }
          }
          if (changedNames.length > 0) {
            await saveDomains(domains);
            await appendLog(
              'info',
              `自动抓取整页到期日（更新 ${changedNames.length} 个）`,
              changedNames.slice(0, 6).join('、') + (changedNames.length > 6 ? ' 等' : '')
            );
          }
          sendResponse({ ok: true, updatedCount: changedNames.length });
          break;
        }
        case 'REPORT_LOG': {
          await appendLog(msg.level || 'info', msg.title || '自动化消息', msg.detail || '');
          if (msg.notify) {
            await notifyUser(msg.title || '需要您的操作', msg.detail || '');
          }
          sendResponse({ ok: true });
          break;
        }
        case 'RUN_SCAN': {
          const res = await runExpiryScan({
            autoTriggerRenew: Boolean(msg.autoTriggerRenew),
            source: '手动巡检'
          });
          sendResponse(res);
          break;
        }
        case 'SCRAPE_ACTIVE_TAB': {
          const res = await scrapeActiveTabExpiries();
          sendResponse(res);
          break;
        }
        case 'SCRAPE_ACTIVE_TAB_DNS': {
          const res = await scrapeActiveTabDns();
          sendResponse(res);
          break;
        }
        case 'CHECK_NS': {
          const res = await checkSingleDomainNs(msg.domainId);
          sendResponse(res);
          break;
        }
        case 'CHECK_ALL_NS': {
          const res = await checkAllDomainsNs();
          sendResponse(res);
          break;
        }
        case 'KEEP_ALIVE_ONE': {
          const { sessionStatus } = await getAllData();
          const res = await keepAliveSinglePlatform(msg.platformId);
          sessionStatus[msg.platformId] = res;
          await saveSessionStatus(sessionStatus);
          sendResponse({ ok: true, status: res });
          break;
        }
        case 'KEEP_ALIVE_ALL': {
          const res = await runKeepAliveAll({ source: '手动保活检测' });
          sendResponse(res);
          break;
        }
        case 'API_TEST_AND_SYNC': {
          const { providerId, creds, profileId, profileLabel } = msg;
          const res = await apiTestAndFetch(providerId, creds);
          if (res.ok) {
            const { domains, nsTemplates } = await getAllData();
            let updatedDomains = 0;
            let addedDomains = 0;

            if (Array.isArray(res.domains)) {
              for (const item of res.domains) {
                const existing = domains.find((d) => d.domain.toLowerCase() === item.domain.toLowerCase());
                if (existing) {
                  let touched = false;
                  if (profileId && existing.apiProfileId !== profileId && providerId !== 'cloudflare') {
                    existing.apiProfileId = profileId;
                    touched = true;
                  }
                  if (item.platformId && existing.platformId !== item.platformId) {
                    existing.platformId = item.platformId;
                    touched = true;
                  }
                  if (item.liveNs?.length) {
                    existing.liveNs = item.liveNs;
                    existing.lastCheckedAt = new Date().toISOString();
                    touched = true;
                  }
                  if (item.remoteId !== undefined && item.remoteId !== '' && existing.remoteId !== item.remoteId) {
                    existing.remoteId = item.remoteId;
                    touched = true;
                  }
                  if (item.expiryDate) {
                    existing.expiryDate = item.expiryDate;
                    if (item.expiryDate === 'PERMANENT') existing.autoRenew = false;
                    touched = true;
                  }
                  if (touched) updatedDomains += 1;
                } else if (item.platformId) {
                  domains.push({
                    id: `dom-api-${Date.now()}-${addedDomains}`,
                    domain: item.domain,
                    remoteId: item.remoteId ?? '',
                    platformId: item.platformId,
                    apiProfileId: profileId || '',
                    expiryDate: item.expiryDate || '',
                    renewDaysBefore: 14,
                    autoRenew: item.expiryDate !== 'PERMANENT',
                    targetNsTemplateId: 'tpl-cf-default',
                    customNs: [],
                    liveNs: item.liveNs || [],
                    lastCheckedAt: item.liveNs?.length ? new Date().toISOString() : '',
                    manageUrl: '',
                    note: `来自 API 账号：${profileLabel || providerId}`
                  });
                  addedDomains += 1;
                }
              }
              if (updatedDomains > 0 || addedDomains > 0) {
                const { apiProfiles } = await getAllData();
                // 对本次同步后仍缺少 NS 的域名，优先走官方 API + DoH 补齐名称服务器
                const missingNs = domains.filter(
                  (d) =>
                    res.domains.some((r) => r.domain.toLowerCase() === d.domain.toLowerCase()) &&
                    (!d.liveNs || d.liveNs.length === 0 || d.liveNs[0]?.startsWith('(未设置'))
                );
                for (const item of missingNs.slice(0, 15)) {
                  const nsRes = await resolveDomainNs(item, apiProfiles);
                  if (nsRes.ok && nsRes.ns.length > 0) {
                    item.liveNs = nsRes.ns;
                    item.lastCheckedAt = new Date().toISOString();
                  }
                }
                await saveDomains(domains);
              }
            }

            // 如果是 Cloudflare，自动把专属 NS 更新到模板（支持多 Cloudflare 账号）
            if (providerId === 'cloudflare' && Array.isArray(res.cfNsGroups) && res.cfNsGroups.length > 0) {
              const labelPrefix = profileLabel || '我的 Cloudflare';
              for (let i = 0; i < res.cfNsGroups.length; i += 1) {
                const grp = res.cfNsGroups[i];
                const exists = nsTemplates.some((t) => t.nameservers.join(',') === grp.join(','));
                if (!exists) {
                  const defaultTpl = i === 0 ? nsTemplates.find((t) => t.id === 'tpl-cf-default' && t.nameservers[0] === 'ns1.cloudflare.com') : null;
                  if (defaultTpl) {
                    defaultTpl.name = `${labelPrefix} 专属 NS`;
                    defaultTpl.nameservers = grp;
                    defaultTpl.note = `已通过 API 自动获取：${grp.join(' / ')}`;
                  } else {
                    nsTemplates.push({
                      id: `tpl-cf-${Date.now()}-${i}`,
                      name: `${labelPrefix} 专属 NS${i > 0 ? ` #${i + 1}` : ''}`,
                      provider: 'Cloudflare',
                      nameservers: grp,
                      note: `已通过 API 自动获取：${grp.join(' / ')}`
                    });
                  }
                }
              }
              await saveNsTemplates(nsTemplates);
            }

            await appendLog(
              'info',
              `⚡ API 同步成功（${profileLabel || providerId}）`,
              `${res.message}${addedDomains ? ` 新增 ${addedDomains} 个域名` : ''}${updatedDomains ? ` 更新 ${updatedDomains} 个域名` : ''}`
            );
          }
          sendResponse(res);
          break;
        }
        case 'UPDATE_ALARM': {
          await setupAlarm();
          sendResponse({ ok: true });
          break;
        }
        default:
          sendResponse({ ok: false, error: '未知消息类型' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();
  return true;
});
