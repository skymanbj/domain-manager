// 官方 API 直连适配层：支持 deSEC、ClouDNS、Dynu、dynv6、ZoneABC 及 Cloudflare

export const API_PROVIDERS = [
  {
    id: 'digitalplat',
    name: 'DigitalPlat (dpdns.org / xx.kg / qzz.io / de5.net)',
    shortName: 'DigitalPlat',
    tokenUrl: 'https://dashboard.digitalplat.org/',
    fields: [
      { key: 'token', label: 'API Token (Bearer)', type: 'password', placeholder: '粘贴 dp_live_xxxxx 格式的 API Token' },
      { key: 'baseUrl', label: 'API 基础地址（默认已设好，一般无需修改）', type: 'text', placeholder: 'https://domain-api.digitalplat.org/api/v1' }
    ],
    supportsApiSetNs: true,
    tip: '支持通过 Bearer Token 同步您的 DigitalPlat 域名、到期日与名称服务器 (NS)，点「改NS」自动优先走 API。'
  },
  {
    id: 'dnshe',
    name: 'DNSHE.COM (Free Domain API v2.0)',
    shortName: 'DNSHE',
    tokenUrl: 'https://api005.dnshe.com/index.php?m=domain_hub',
    fields: [
      { key: 'token', label: 'API Key (X-API-Key，如 cfsd_xxx)', type: 'password', placeholder: '粘贴 DNSHE API Key' },
      { key: 'secret', label: 'API Secret (X-API-Secret)', type: 'password', placeholder: '粘贴 DNSHE API Secret' },
      { key: 'baseUrl', label: 'API 入口地址（默认已设好）', type: 'text', placeholder: 'https://api005.dnshe.com/index.php?m=domain_hub' }
    ],
    supportsApiSetNs: true,
    supportsApiRenew: true,
    tip: '支持通过 API 直接同步域名与到期日、直接 API 一键续期（免开网页）及写入 NS 记录。'
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare（强烈推荐：一键拉取您的专属 NS）',
    shortName: 'Cloudflare',
    tokenUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    fields: [
      { key: 'token', label: 'API Token（需 Zone:Read 权限）', type: 'password', placeholder: '粘贴 Cloudflare API Token' }
    ],
    supportsApiSetNs: false,
    tip: '填入后点「测试并同步」，自动读取您 Cloudflare 分配的两条专属 NS 并生成模板，省去手抄。'
  },
  {
    id: 'desec',
    name: 'deSEC (skyman.dedyn.io)',
    shortName: 'deSEC',
    tokenUrl: 'https://desec.io/tokens',
    fields: [
      { key: 'token', label: 'API Token', type: 'password', placeholder: '粘贴 deSEC Token' }
    ],
    supportsApiSetNs: true,
    tip: '支持通过 API 直接查询域名列表、直接修改 NS 记录，完全不用开网页。'
  },
  {
    id: 'cloudns',
    name: 'ClouDNS (cloudns.* / ip-ddns.com)',
    shortName: 'ClouDNS',
    tokenUrl: 'https://www.cloudns.net/api-settings/',
    fields: [
      { key: 'authId', label: 'Auth ID / Sub Auth ID', type: 'text', placeholder: '数字 ID' },
      { key: 'token', label: 'Auth Password', type: 'password', placeholder: 'API 密码' }
    ],
    supportsApiSetNs: true,
    tip: '使用 ClouDNS API 查询域名与添加/修改 NS 记录（免费版部分接口可能受官方配额限制）。'
  },
  {
    id: 'dynv6',
    name: 'dynv6 (liuboo.dynv6.net)',
    shortName: 'dynv6',
    tokenUrl: 'https://dynv6.com/keys',
    fields: [
      { key: 'token', label: 'HTTP Token', type: 'password', placeholder: '粘贴 dynv6 HTTP Token' }
    ],
    supportsApiSetNs: false,
    tip: '支持通过 API 一键拉取您在 dynv6 下的全部域名区域。'
  }
];

function normalizeNs(list) {
  return [...new Set(
    (list || [])
      .map((s) => String(s || '').trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean)
  )];
}

function parseDateValue(val) {
  if (val === null || val === undefined || val === '') return '';
  // 数字时间戳（秒或毫秒）
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val > 1e12 ? val : val > 1e9 ? val * 1000 : 0;
    if (ms > 0) {
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 2020 && d.getFullYear() <= 2100) {
        return d.toISOString().slice(0, 10);
      }
    }
    return '';
  }
  const str = String(val).trim();
  if (/^(permanent|never|lifetime|forever|永久|永久有效|永不过期)$/i.test(str)) {
    return 'PERMANENT';
  }
  // 纯数字字符串时间戳
  if (/^\d{10,13}$/.test(str)) {
    return parseDateValue(Number(str));
  }
  const isoMatch = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${String(isoMatch[2]).padStart(2, '0')}-${String(isoMatch[3]).padStart(2, '0')}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2020 && parsed.getFullYear() <= 2100) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

// 递归提取对象中所有可能表示到期日的字段（兼容下划线/驼峰/时间戳/永久有效标志）
function extractExpiryFromObject(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return '';

  // 1. 优先识别“永久有效”布尔/数字标志（例如 DNSHE 的 never_expires: 1）
  const permanentFlags = ['never_expires', 'neverExpires', 'is_permanent', 'isPermanent', 'permanent', 'lifetime'];
  for (const fk of permanentFlags) {
    if (fk in obj && (obj[fk] === true || obj[fk] === 1 || obj[fk] === '1' || obj[fk] === 'true')) {
      return 'PERMANENT';
    }
  }

  const priorityKeys = [
    'expires_at', 'expiresAt', 'expiry_date', 'expiryDate', 'expiration_date', 'expirationDate',
    'expire_at', 'expireAt', 'expired_at', 'expiredAt', 'expire_time', 'expireTime',
    'valid_until', 'validUntil', 'renew_before', 'renewBefore', 'next_due_date', 'nextDueDate',
    'due_date', 'dueDate', 'renewal_date', 'renewalDate', 'end_date', 'endDate'
  ];
  let hasExplicitNullExpiry = false;
  for (const k of priorityKeys) {
    if (k in obj) {
      if (obj[k] === null || obj[k] === '' || obj[k] === '0000-00-00' || obj[k] === 0) {
        hasExplicitNullExpiry = true;
        continue;
      }
      const parsed = parseDateValue(obj[k]);
      if (parsed) return parsed;
    }
  }
  // 如果接口明确给了 expires_at: null（且没有其他到期日），视为永久有效
  if (hasExplicitNullExpiry) return 'PERMANENT';

  for (const [k, v] of Object.entries(obj)) {
    if (/created|register|updated|added/i.test(k)) continue;
    if (/expir|renew|due|valid.?until/i.test(k)) {
      const parsed = parseDateValue(v);
      if (parsed) return parsed;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = extractExpiryFromObject(v, depth + 1);
      if (nested) return nested;
    }
  }
  return '';
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    const text = await resp.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 300) };
    }
    return { ok: resp.ok, status: resp.status, json };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, status: 0, json: { message: '连接超时（15秒未响应，请检查网络或开启代理）' } };
    }
    return { ok: false, status: 0, json: { message: `网络错误：${err?.message || err}` } };
  } finally {
    clearTimeout(timer);
  }
}

export async function apiTestAndFetch(providerId, creds = {}) {
  const token = (creds.token || '').trim();
  if (!token) return { ok: false, error: '请先填写 API Token / Key' };

  switch (providerId) {
    case 'digitalplat': {
      let base = (creds.baseUrl || '').trim().replace(/\/+$/, '');
      if (!base || base.includes('dashboard.digitalplat.org')) {
        base = 'https://domain-api.digitalplat.org/api/v1';
      }
      const res = await fetchJson(`${base}/domains`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        }
      });

      if (!res.ok || res.json?.success === false) {
        const errMsg = res.json?.error?.message || res.json?.message || `HTTP ${res.status}`;
        return {
          ok: false,
          error: `DigitalPlat API 失败：${errMsg}`
        };
      }

      const matchedJson = res.json || {};
      const rawList = Array.isArray(matchedJson)
        ? matchedJson
        : (matchedJson.data?.domains || matchedJson.data || matchedJson.domains || matchedJson.items || matchedJson.result || []);

      const domains = [];
      let sampleKeys = '';

      if (Array.isArray(rawList)) {
        if (rawList[0] && typeof rawList[0] === 'object') {
          sampleKeys = Object.keys(rawList[0]).join(', ');
        }

        for (const item of rawList) {
          const name = String(item.domain || item.fqdn || item.name || '').toLowerCase();
          if (!name) continue;
          let expiryDate = extractExpiryFromObject(item);
          let nsRaw = item.nameservers || item.name_servers || item.ns || item.dns_servers || [];

          // 如果列表接口没返回到期日，尝试请求单个域名详情接口
          if (!expiryDate && (item.id || name)) {
            const detailId = encodeURIComponent(item.id || name);
            const detailRes = await fetchJson(`${base}/domains/${detailId}`, {
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json'
              }
            });
            if (detailRes.ok && detailRes.json) {
              const detailObj = detailRes.json.data || detailRes.json.domain || detailRes.json;
              expiryDate = extractExpiryFromObject(detailObj);
              if (!nsRaw.length) {
                nsRaw = detailObj.nameservers || detailObj.name_servers || detailObj.ns || [];
              }
            }
          }

          domains.push({
            domain: name,
            remoteId: item.id ?? '',
            platformId: 'digitalplat',
            expiryDate,
            liveNs: normalizeNs(Array.isArray(nsRaw) ? nsRaw : [])
          });
        }
      }

      const withExpiry = domains.filter((d) => d.expiryDate).length;
      const hint = withExpiry === 0 && sampleKeys ? `（接口返回字段：${sampleKeys}）` : '';

      return {
        ok: true,
        message: `DigitalPlat API 连接成功！共同步 ${domains.length} 个域名，识别到到期日 ${withExpiry} 个${hint}。`,
        domains
      };
    }

    case 'dnshe': {
      const secret = (creds.secret || '').trim();
      if (!secret) return { ok: false, error: '请填写 DNSHE 的 API Secret (X-API-Secret)' };
      const base = (creds.baseUrl || 'https://api005.dnshe.com/index.php?m=domain_hub').trim();
      const sep = base.includes('?') ? '&' : '?';
      const url = `${base}${sep}endpoint=subdomains&action=list`;

      const res = await fetchJson(url, {
        headers: {
          'X-API-Key': token,
          'X-API-Secret': secret,
          Accept: 'application/json'
        }
      });

      if (!res.ok || res.json?.success === false || res.json?.error) {
        const errMsg = res.json?.error?.message || res.json?.message || res.json?.error || `HTTP ${res.status}`;
        return { ok: false, error: `DNSHE API 失败：${errMsg}` };
      }

      const rawList = Array.isArray(res.json)
        ? res.json
        : (res.json?.data?.subdomains || res.json?.data || res.json?.subdomains || res.json?.domains || []);

      const domains = Array.isArray(rawList)
        ? rawList
            .map((item) => {
              const name = String(
                item.full_domain || item.subdomain || item.domain || item.fqdn || item.name || ''
              ).toLowerCase();
              const expiryDate = extractExpiryFromObject(item);
              const nsRaw = item.nameservers || item.name_servers || item.ns || item.ns_servers || item.dns_servers || [];
              return {
                domain: name,
                remoteId: item.id ?? item.subdomain_id ?? '',
                platformId: 'dnshe',
                expiryDate,
                liveNs: normalizeNs(Array.isArray(nsRaw) ? nsRaw : [])
              };
            })
            .filter((x) => x.domain)
        : [];

      const withExpiry = domains.filter((d) => d.expiryDate).length;
      return {
        ok: true,
        message: `DNSHE API 连接成功！共同步 ${domains.length} 个域名，识别到到期日 ${withExpiry} 个。`,
        domains
      };
    }

    case 'cloudflare': {
      const res = await fetchJson('https://api.cloudflare.com/client/v4/zones?per_page=50', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok || !res.json?.success) {
        const msg = res.json?.errors?.[0]?.message || `HTTP ${res.status}`;
        return { ok: false, error: `Cloudflare 验证失败：${msg}` };
      }
      const zones = Array.isArray(res.json.result) ? res.json.result : [];
      const domains = zones.map((z) => ({
        domain: String(z.name || '').toLowerCase(),
        liveNs: normalizeNs(z.name_servers || []),
        status: z.status || ''
      }));
      // 收集 Cloudflare 分配的专属 NS 组合
      const cfNsGroups = [];
      const seen = new Set();
      for (const d of domains) {
        if (d.liveNs.length >= 2) {
          const key = d.liveNs.slice(0, 2).sort().join(',');
          if (!seen.has(key)) {
            seen.add(key);
            cfNsGroups.push(d.liveNs.slice(0, 2));
          }
        }
      }
      return {
        ok: true,
        message: `连接成功！已读取 ${domains.length} 个 Cloudflare 托管域名，提取到 ${cfNsGroups.length} 组专属 NS。`,
        domains,
        cfNsGroups
      };
    }

    case 'desec': {
      const res = await fetchJson('https://desec.io/api/v1/domains/', {
        headers: { Authorization: `Token ${token}` }
      });
      if (!res.ok || !Array.isArray(res.json)) {
        return { ok: false, error: `deSEC 验证失败：HTTP ${res.status}` };
      }
      const domains = res.json.map((d) => ({
        domain: String(d.name || '').toLowerCase(),
        platformId: 'desec',
        liveNs: ['ns1.desec.io', 'ns2.desec.org']
      }));
      return {
        ok: true,
        message: `deSEC 连接成功！共读取到 ${domains.length} 个域名。`,
        domains
      };
    }

    case 'cloudns': {
      const authId = (creds.authId || '').trim();
      if (!authId) return { ok: false, error: '请填写 ClouDNS 的 Auth ID' };
      const idParamNames = ['auth-id', 'sub-auth-id'];
      let lastErr = '';
      for (const paramName of idParamNames) {
        const url = `https://api.cloudns.net/dns/list-zones.json?${paramName}=${encodeURIComponent(authId)}&auth-password=${encodeURIComponent(token)}&page=1&rows-per-page=50`;
        const res = await fetchJson(url);
        if (res.ok && res.json?.status !== 'Failed' && Array.isArray(res.json)) {
          const domains = res.json.map((z) => ({
            domain: String(z.name || '').toLowerCase(),
            platformId: 'cloudns'
          }));
          return {
            ok: true,
            message: `ClouDNS 连接成功（${paramName}）！共读取到 ${domains.length} 个域名。`,
            domains
          };
        }
        lastErr = res.json?.statusDescription || res.json?.raw || `HTTP ${res.status}`;
      }
      return {
        ok: false,
        error: `ClouDNS 验证失败：${lastErr}`
      };
    }

    case 'dynv6': {
      const res = await fetchJson('https://dynv6.com/api/v2/zones', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      if (!res.ok || !Array.isArray(res.json)) {
        return { ok: false, error: `dynv6 验证失败：HTTP ${res.status}` };
      }
      const domains = res.json.map((z) => ({
        domain: String(z.name || '').toLowerCase(),
        platformId: 'dynv6'
      }));
      return {
        ok: true,
        message: `dynv6 连接成功！共读取到 ${domains.length} 个域名。`,
        domains
      };
    }

    default:
      return { ok: false, error: '暂不支持该平台 API' };
  }
}

// 通过平台官方 API 直接读取该域名在后台配置的 NS 记录（不受公网 DoH SERVFAIL 影响）
export async function apiGetNameservers(platformId, domainObj, creds = {}) {
  const token = (creds.token || '').trim();
  if (!token) return { ok: false, ns: [] };

  if (platformId === 'dnshe') {
    const secret = (creds.secret || '').trim();
    if (!secret) return { ok: false, ns: [] };
    const base = (creds.baseUrl || 'https://api005.dnshe.com/index.php?m=domain_hub').trim();
    const sep = base.includes('?') ? '&' : '?';
    const headers = {
      'X-API-Key': token,
      'X-API-Secret': secret,
      Accept: 'application/json'
    };

    const queryUrls = [];
    if (domainObj.remoteId !== undefined && domainObj.remoteId !== '') {
      queryUrls.push(`${base}${sep}endpoint=dns_records&action=list&subdomain_id=${encodeURIComponent(domainObj.remoteId)}`);
      queryUrls.push(`${base}${sep}endpoint=subdomains&action=get&subdomain_id=${encodeURIComponent(domainObj.remoteId)}`);
    }
    queryUrls.push(`${base}${sep}endpoint=dns_records&action=list&subdomain=${encodeURIComponent(domainObj.domain)}`);

    for (const url of queryUrls) {
      const res = await fetchJson(url, { headers });
      if (!res.ok || !res.json) continue;
      const root = res.json.data || res.json;

      // 情况 1：对象里直接带 nameservers / ns_servers 数组或逗号字符串
      const directNs = root.nameservers || root.name_servers || root.ns_servers || root.ns;
      if (Array.isArray(directNs) && directNs.length > 0) {
        return { ok: true, ns: normalizeNs(directNs), source: 'DNSHE API' };
      }
      if (typeof directNs === 'string' && directNs.trim()) {
        return { ok: true, ns: normalizeNs(directNs.split(/[\s,;]+/)), source: 'DNSHE API' };
      }

      // 情况 2：返回 DNS 记录列表，从中筛选 type === 'NS'
      const records = Array.isArray(root) ? root : (root.records || root.dns_records || root.items || []);
      if (Array.isArray(records) && records.length > 0) {
        const nsRecs = records
          .filter((r) => String(r.type || r.record_type || '').toUpperCase() === 'NS')
          .map((r) => r.content || r.value || r.target || r.record || '');
        const clean = normalizeNs(nsRecs);
        if (clean.length > 0) {
          return { ok: true, ns: clean, source: 'DNSHE API' };
        }
      }
    }
    return { ok: false, ns: [] };
  }

  if (platformId === 'desec') {
    const res = await fetchJson(
      `https://desec.io/api/v1/domains/${encodeURIComponent(domainObj.domain)}/rrsets/@/NS/`,
      { headers: { Authorization: `Token ${token}`, Accept: 'application/json' } }
    );
    if (res.ok && Array.isArray(res.json?.records) && res.json.records.length > 0) {
      return { ok: true, ns: normalizeNs(res.json.records), source: 'deSEC API' };
    }
    return { ok: false, ns: [] };
  }

  if (platformId === 'digitalplat') {
    let base = (creds.baseUrl || '').trim().replace(/\/+$/, '');
    if (!base || base.includes('dashboard.digitalplat.org')) {
      base = 'https://domain-api.digitalplat.org/api/v1';
    }
    const detailId = encodeURIComponent(domainObj.remoteId || domainObj.domain);
    const res = await fetchJson(`${base}/domains/${detailId}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (res.ok && res.json) {
      const obj = res.json.data || res.json.domain || res.json;
      const nsRaw = obj.nameservers || obj.name_servers || obj.ns || [];
      if (Array.isArray(nsRaw) && nsRaw.length > 0) {
        return { ok: true, ns: normalizeNs(nsRaw), source: 'DigitalPlat API' };
      }
    }
    return { ok: false, ns: [] };
  }

  return { ok: false, ns: [] };
}

// 通过 API 直接续期（目前支持 DNSHE v2.0）
export async function apiRenewDomain(platformId, domainObj, creds = {}) {
  const token = (creds.token || '').trim();
  if (!token) return { ok: false, fallbackToWeb: true, error: '未配置 API Token' };

  if (platformId === 'dnshe') {
    const secret = (creds.secret || '').trim();
    if (!secret) return { ok: false, fallbackToWeb: true, error: '缺少 DNSHE API Secret' };
    const base = (creds.baseUrl || 'https://api005.dnshe.com/index.php?m=domain_hub').trim();
    const sep = base.includes('?') ? '&' : '?';
    const url = `${base}${sep}endpoint=subdomains&action=renew`;

    const payload = {};
    if (domainObj.remoteId !== undefined && domainObj.remoteId !== '') {
      payload.subdomain_id = domainObj.remoteId;
      payload.id = domainObj.remoteId;
    }
    payload.subdomain = domainObj.domain;
    payload.domain = domainObj.domain;

    const res = await fetchJson(url, {
      method: 'POST',
      headers: {
        'X-API-Key': token,
        'X-API-Secret': secret,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok || res.json?.success === false || res.json?.error) {
      const msg = res.json?.error?.message || res.json?.message || res.json?.error || `HTTP ${res.status}`;
      return { ok: false, fallbackToWeb: true, error: `DNSHE API 续期返回：${msg}` };
    }

    const newExpiry = extractExpiryFromObject(res.json?.data || res.json);
    return {
      ok: true,
      expiryDate: newExpiry,
      message: `已通过 DNSHE API 直接续期 ${domainObj.domain}${newExpiry ? `（新到期日：${newExpiry}）` : ''}！`
    };
  }

  return { ok: false, fallbackToWeb: true, error: '该平台不支持 API 续期，将使用网页模式' };
}

// 通过 API 直接修改名称服务器 (NS)，无需打开网页
export async function apiSetNameservers(platformId, domainName, nameservers, creds = {}, domainObj = null) {
  const token = (creds.token || '').trim();
  const cleanNs = normalizeNs(nameservers);
  if (!token) return { ok: false, fallbackToWeb: true, error: '未配置 API Token' };
  if (cleanNs.length === 0) return { ok: false, error: '名称服务器列表为空' };

  if (platformId === 'dnshe') {
    const secret = (creds.secret || '').trim();
    if (!secret) return { ok: false, fallbackToWeb: true, error: '缺少 DNSHE API Secret' };
    const base = (creds.baseUrl || 'https://api005.dnshe.com/index.php?m=domain_hub').trim();
    const sep = base.includes('?') ? '&' : '?';
    const url = `${base}${sep}endpoint=dns_records&action=create`;
    let added = 0;
    for (const ns of cleanNs) {
      const body = {
        subdomain_id: domainObj?.remoteId || undefined,
        subdomain: domainName,
        type: 'NS',
        name: '@',
        content: ns,
        ttl: 3600
      };
      const res = await fetchJson(url, {
        method: 'POST',
        headers: {
          'X-API-Key': token,
          'X-API-Secret': secret,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(body)
      });
      if (res.ok && res.json?.success !== false && !res.json?.error) added += 1;
    }
    if (added === 0) {
      return { ok: false, fallbackToWeb: true, error: 'DNSHE API 写入 NS 未成功，已改用网页模式' };
    }
    return { ok: true, message: `已通过 DNSHE API 写入 ${added} 条 NS 记录！`, liveNs: cleanNs };
  }

  if (platformId === 'digitalplat') {
    let base = (creds.baseUrl || '').trim().replace(/\/+$/, '');
    if (!base || base.includes('dashboard.digitalplat.org')) {
      base = 'https://domain-api.digitalplat.org/api/v1';
    }
    const endpoints = [
      { method: 'PUT', url: `${base}/domains/${encodeURIComponent(domainName)}/nameservers`, body: { nameservers: cleanNs } },
      { method: 'PATCH', url: `${base}/domains/${encodeURIComponent(domainName)}`, body: { nameservers: cleanNs } }
    ];
    let lastStatus = 0;
    for (const ep of endpoints) {
      const res = await fetchJson(ep.url, {
        method: ep.method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(ep.body)
      });
      lastStatus = res.status;
      if (res.ok) {
        return { ok: true, message: `已通过 DigitalPlat API 直接更新 ${domainName} 的 NS！`, liveNs: cleanNs };
      }
    }
    return {
      ok: false,
      fallbackToWeb: true,
      error: `DigitalPlat API 修改 NS 返回 HTTP ${lastStatus}，已自动改用网页模式填入`
    };
  }

  if (platformId === 'desec') {
    const fqdnRecords = cleanNs.map((ns) => (ns.endsWith('.') ? ns : `${ns}.`));
    const res = await fetchJson(
      `https://desec.io/api/v1/domains/${encodeURIComponent(domainName)}/rrsets/@/NS/`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Token ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subname: '',
          type: 'NS',
          ttl: 3600,
          records: fqdnRecords
        })
      }
    );
    if (!res.ok) {
      return { ok: false, error: `deSEC API 修改失败：HTTP ${res.status}` };
    }
    return { ok: true, message: `已通过 deSEC API 直接更新 ${domainName} 的 NS！`, liveNs: cleanNs };
  }

  if (platformId === 'cloudns') {
    const authId = (creds.authId || '').trim();
    if (!authId) return { ok: false, fallbackToWeb: true, error: '缺少 ClouDNS Auth ID' };
    let added = 0;
    for (const ns of cleanNs) {
      const params = new URLSearchParams({
        'auth-id': authId,
        'auth-password': token,
        'domain-name': domainName,
        'record-type': 'NS',
        host: '',
        record: ns,
        ttl: '3600'
      });
      const res = await fetchJson(`https://api.cloudns.net/dns/add-record.json?${params.toString()}`, {
        method: 'POST'
      });
      if (res.ok && res.json?.status === 'Success') added += 1;
    }
    if (added === 0) {
      return { ok: false, error: 'ClouDNS API 未能写入 NS（可能已存在或免费账户受限）' };
    }
    return { ok: true, message: `已通过 ClouDNS API 写入 ${added} 条 NS 记录！`, liveNs: cleanNs };
  }

  return { ok: false, fallbackToWeb: true, error: '该平台不支持 API 直接改 NS，将使用网页自动填入' };
}
