import { getPlatformById } from './shared/platforms.js';
import { getAllData, getExpiryStatus } from './shared/storage.js';

function openDashboard(tab = 'domains') {
  const url = chrome.runtime.getURL(`dashboard.html#${tab}`);
  chrome.tabs.create({ url });
}

function formatTime(iso) {
  if (!iso) return '尚未巡检';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '尚未巡检';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function render() {
  const { domains, settings } = await getAllData();
  const listEl = document.getElementById('urgent-list');
  const enriched = domains.map((d) => ({
    ...d,
    platform: getPlatformById(d.platformId),
    status: getExpiryStatus(d)
  }));

  const urgentCount = enriched.filter((x) => x.status.code === 'urgent').length;
  const expiredCount = enriched.filter((x) => x.status.code === 'expired').length;

  document.getElementById('stat-total').textContent = String(domains.length);
  document.getElementById('stat-urgent').textContent = String(urgentCount);
  document.getElementById('stat-expired').textContent = String(expiredCount);
  document.getElementById('last-scan-text').textContent = `上次巡检：${formatTime(settings.lastScanAt)}`;

  const priority = enriched
    .filter((x) => x.status.code === 'expired' || x.status.code === 'urgent' || x.status.code === 'soon')
    .sort((a, b) => (a.status.daysLeft ?? 9999) - (b.status.daysLeft ?? 9999));

  const displayList = priority.length > 0 ? priority.slice(0, 8) : enriched.slice(0, 6);

  listEl.innerHTML = '';
  if (displayList.length === 0) {
    listEl.innerHTML = '<div class="empty">暂无域名记录，请点击右上角打开总控台添加。</div>';
    return;
  }

  for (const item of displayList) {
    const row = document.createElement('div');
    row.className = 'item';

    const badgeClass =
      item.status.code === 'expired'
        ? 'badge-danger'
        : item.status.code === 'urgent'
          ? 'badge-warn'
          : item.status.code === 'ok' || item.status.code === 'permanent'
            ? 'badge-ok'
            : 'badge-muted';

    row.innerHTML = `
      <div>
        <div class="item-domain">${item.domain}</div>
        <div class="item-meta">
          <span class="badge ${badgeClass}">${item.status.label}</span>
          <span>${item.platform.shortName}</span>
        </div>
      </div>
      <div class="item-actions">
        <button class="btn btn-sm" data-act="renew">续期</button>
        <button class="btn btn-ghost" data-act="login">登录</button>
      </div>
    `;

    row.querySelector('[data-act="renew"]').onclick = async () => {
      await chrome.runtime.sendMessage({
        type: 'START_ACTION',
        payload: { action: 'renew', platformId: item.platformId, domainId: item.id }
      });
    };

    row.querySelector('[data-act="login"]').onclick = async () => {
      await chrome.runtime.sendMessage({
        type: 'START_ACTION',
        payload: { action: 'login', platformId: item.platformId, domainId: item.id }
      });
    };

    listEl.appendChild(row);
  }
}

document.getElementById('btn-open-dashboard').onclick = () => openDashboard('domains');
document.getElementById('btn-go-ns').onclick = () => openDashboard('ns');

document.getElementById('btn-scrape-tab').onclick = async (e) => {
  const btn = e.currentTarget;
  const box = document.getElementById('scrape-result');
  btn.disabled = true;
  btn.textContent = '⏳ 正在抓取当前网页到期日...';
  const res = await chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB' });
  box.style.display = 'block';
  if (res?.ok) {
    box.style.background = '#dcfce7';
    box.style.color = '#14532d';
    box.textContent = `✅ 识别到 ${res.foundCount} 个到期日（新更新 ${res.updatedCount} 个）：${res.detail}`;
    await render();
  } else {
    box.style.background = '#fee2e2';
    box.style.color = '#991b1b';
    box.textContent = `❌ ${res?.error || '抓取失败'}`;
  }
  btn.disabled = false;
  btn.textContent = '📥 一键拉取当前网页的域名与到期日';
};

document.getElementById('btn-scrape-dns').onclick = async (e) => {
  const btn = e.currentTarget;
  const box = document.getElementById('scrape-result');
  btn.disabled = true;
  btn.textContent = '⏳ 正在抓取当前网页 DNS / NS...';
  const res = await chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB_DNS' });
  box.style.display = 'block';
  if (res?.ok) {
    box.style.background = '#dbeafe';
    box.style.color = '#1e3a8a';
    box.textContent = `✅ 已同步 ${res.count} 个域名的 DNS/NS：${res.detail}`;
    await render();
  } else {
    box.style.background = '#fee2e2';
    box.style.color = '#991b1b';
    box.textContent = `❌ ${res?.error || '抓取失败'}`;
  }
  btn.disabled = false;
  btn.textContent = '🧭 一键抓取当前网页里的 DNS / NS 服务器';
};

document.getElementById('btn-scan-now').onclick = async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '巡检中...';
  await chrome.runtime.sendMessage({ type: 'RUN_SCAN', autoTriggerRenew: false });
  await render();
  btn.disabled = false;
  btn.textContent = '立即巡检';
};

render();
