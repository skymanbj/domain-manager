// 通过多通道 DNS-over-HTTPS (DoH) 并行竞速实时查询域名的名称服务器 (NS)
// 同时兼容国内直连（阿里 AliDNS / 腾讯 DNSPod）与海外通道（Cloudflare / Google）

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseNsAnswers(json) {
  const answers = Array.isArray(json?.Answer) ? json.Answer : [];
  const authority = Array.isArray(json?.Authority) ? json.Authority : [];
  const nsList = answers
    .filter((a) => a.type === 2 && a.data)
    .map((a) => String(a.data).replace(/\.$/, '').toLowerCase());

  if (nsList.length > 0) {
    return { ns: [...new Set(nsList)].sort(), hasExplicitNs: true };
  }

  // 如果子域名没有独立 NS，检查 Authority 里的 SOA 以说明归属上级解析
  const soa = authority.find((a) => a.type === 6 && a.data);
  if (soa) {
    const primary = String(soa.data).split(/\s+/)[0]?.replace(/\.$/, '').toLowerCase();
    if (primary) return { ns: [`(平台默认解析) ${primary}`], hasExplicitNs: false };
  }
  return { ns: [], hasExplicitNs: false };
}

export async function lookupNameservers(domain) {
  const cleanDomain = String(domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!cleanDomain) return { ok: false, ns: [], error: '域名为空' };

  const enc = encodeURIComponent(cleanDomain);
  const providers = [
    {
      name: 'AliDNS',
      run: () => fetchWithTimeout(`https://dns.alidns.com/resolve?name=${enc}&type=NS`)
    },
    {
      name: 'DNSPod',
      run: () => fetchWithTimeout(`https://doh.pub/resolve?name=${enc}&type=NS`)
    },
    {
      name: 'Cloudflare DoH',
      run: () =>
        fetchWithTimeout(`https://cloudflare-dns.com/dns-query?name=${enc}&type=NS`, {
          headers: { Accept: 'application/dns-json' }
        })
    },
    {
      name: 'Google DoH',
      run: () => fetchWithTimeout(`https://dns.google/resolve?name=${enc}&type=NS`)
    }
  ];

  // 并发请求全部 4 个 DoH 通道，优先采用第一个返回有效 NS 的结果
  const results = await Promise.allSettled(
    providers.map(async (p) => {
      const json = await p.run();
      const parsed = parseNsAnswers(json);
      return { source: p.name, status: json?.Status, ...parsed };
    })
  );

  const fulfilled = results
    .filter((r) => r.status === 'fulfilled')
    .map((r) => r.value);

  if (fulfilled.length === 0) {
    return { ok: false, ns: [], error: '所有 DoH 通道均无法连接，请检查网络或代理设置' };
  }

  // 1. 优先返回查到真正 NS 记录的通道
  const withExplicit = fulfilled.find((x) => x.hasExplicitNs && x.ns.length > 0);
  if (withExplicit) {
    return { ok: true, ns: withExplicit.ns, source: withExplicit.source };
  }

  // 2. 其次返回查到 SOA 上级解析的通道
  const withSoa = fulfilled.find((x) => x.ns.length > 0);
  if (withSoa) {
    return { ok: true, ns: withSoa.ns, source: withSoa.source };
  }

  // 3. 均已连通但该域名确实无 NS/SOA 记录
  return {
    ok: true,
    ns: ['(未设置独立 NS / 暂无解析记录)'],
    source: fulfilled[0].source
  };
}

export function detectNsProvider(nsList = []) {
  const joined = nsList.join(' ').toLowerCase();
  if (!joined) return '未检测到 NS';
  if (joined.includes('未设置独立 ns')) return '未配置 NS';
  if (joined.includes('cloudflare.com')) return 'Cloudflare';
  if (joined.includes('hostry.com')) return 'Hostry';
  if (joined.includes('cloudns.net')) return 'ClouDNS';
  if (joined.includes('desec.')) return 'deSEC';
  if (joined.includes('he.net')) return 'HE.net';
  if (joined.includes('dynu.com')) return 'Dynu';
  if (joined.includes('dynv6.')) return 'dynv6';
  if (joined.includes('digitalplat.org') || joined.includes('us.kg')) return 'DigitalPlat';
  if (joined.includes('dnspod') || joined.includes('alidns')) return '国内 DNS';
  return '自定义 NS';
}
