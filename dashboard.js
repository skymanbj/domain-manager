import { API_PROVIDERS } from './shared/api_clients.js';
import { detectNsProvider } from './shared/doh.js';
import { getPlatformById, PLATFORMS } from './shared/platforms.js';
import {
  appendLog,
  clearLogs,
  extractDomainsFromBookmarksHtml,
  getAllData,
  getExpiryStatus,
  saveAccounts,
  saveApiProfiles,
  saveDomains,
  saveNsTemplates,
  saveSettings
} from './shared/storage.js';

let state = {
  domains: [],
  accounts: {},
  nsTemplates: [],
  settings: {},
  logs: [],
  sessionStatus: {},
  apiProfiles: []
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__dmToastTimer);
  window.__dmToastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function formatDateTime(iso) {
  if (!iso) return '未检测';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '未检测';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getExpectedNs(domain) {
  if (Array.isArray(domain.customNs) && domain.customNs.length > 0) {
    return domain.customNs.map((s) => s.trim().toLowerCase()).filter(Boolean);
  }
  if (domain.targetNsTemplateId) {
    const tpl = state.nsTemplates.find((t) => t.id === domain.targetNsTemplateId);
    if (tpl) return tpl.nameservers.map((s) => s.trim().toLowerCase()).filter(Boolean);
  }
  return [];
}

function compareNs(expected, live) {
  if (!live || live.length === 0) return { code: 'unchecked', label: '未检测' };
  if (!expected || expected.length === 0) return { code: 'notarget', label: '未设目标' };
  const expSet = [...new Set(expected)].sort();
  const liveClean = [...new Set(live.map((s) => s.toLowerCase()))].sort();
  const match =
    expSet.length === liveClean.length && expSet.every((v, i) => v === liveClean[i]);
  if (match) return { code: 'match', label: '✅ 一致' };
  // 如果实际 NS 至少包含目标 NS 里的前 2 条也认为基本一致
  const partial = expSet.slice(0, 2).every((v) => liveClean.includes(v));
  if (partial) return { code: 'match', label: '✅ 已生效' };
  return { code: 'diff', label: '⚠️ 不一致' };
}

function switchTab(tabName) {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  location.hash = tabName;
}

function populatePlatformSelects() {
  const filterSel = document.getElementById('filter-platform');
  const formSel = document.getElementById('dom-platform');
  filterSel.innerHTML = '<option value="">全部平台</option>';
  formSel.innerHTML = '';

  for (const p of PLATFORMS) {
    const opt1 = document.createElement('option');
    opt1.value = p.id;
    opt1.textContent = p.shortName;
    filterSel.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = p.id;
    opt2.textContent = p.name;
    formSel.appendChild(opt2);
  }
}

function populateNsTemplateSelect(selectedId = '') {
  const sel = document.getElementById('dom-ns-tpl');
  sel.innerHTML = '<option value="">不绑定模板</option>';
  for (const tpl of state.nsTemplates) {
    const opt = document.createElement('option');
    opt.value = tpl.id;
    opt.textContent = `${tpl.name} (${tpl.nameservers.slice(0, 2).join(', ')})`;
    if (tpl.id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  }
}

function populateApiProfileSelect(selectedId = '') {
  const sel = document.getElementById('dom-api-profile');
  if (!sel) return;
  sel.innerHTML = '<option value="">自动匹配（或未绑定）</option>';
  for (const ap of state.apiProfiles) {
    const prov = API_PROVIDERS.find((p) => p.id === ap.providerId);
    const opt = document.createElement('option');
    opt.value = ap.id;
    opt.textContent = `${ap.label} (${prov?.shortName || ap.providerId})`;
    if (ap.id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  }
}

function renderKpis() {
  let urgent = 0;
  let expired = 0;
  for (const d of state.domains) {
    const st = getExpiryStatus(d);
    if (st.code === 'urgent') urgent += 1;
    if (st.code === 'expired') expired += 1;
  }
  const connectedNames = [];
  const unconnectedNames = [];
  for (const p of PLATFORMS) {
    const acc = state.accounts[p.id];
    const hasLogin = Boolean(acc && ((acc.username && acc.password) || (acc.method && acc.method !== 'password')));
    const hasApi = state.apiProfiles.some((ap) => ap.providerId === p.id && ap.token);
    const isOnline = state.sessionStatus?.[p.id]?.loggedIn === true;
    if (hasLogin || hasApi || isOnline) {
      const mode = hasApi && hasLogin ? 'API+登录' : hasApi ? 'API' : hasLogin ? '登录' : '在线免登';
      connectedNames.push(`${p.shortName}(${mode})`);
    } else {
      unconnectedNames.push(p.shortName);
    }
  }
  const configuredAccounts = Object.values(state.accounts).filter(
    (a) => a && ((a.username && a.password) || (a.method && a.method !== 'password'))
  ).length;

  document.getElementById('kpi-total').textContent = String(state.domains.length);
  document.getElementById('kpi-urgent').textContent = String(urgent);
  document.getElementById('kpi-expired').textContent = String(expired);
  document.getElementById('kpi-accounts').textContent = `${connectedNames.length} / ${PLATFORMS.length}`;

  // 即将到期 / 已过期平时为 0 时自动隐藏，有警报时自动显示且支持点击筛选
  const urgentCard = document.getElementById('kpi-urgent-card');
  if (urgentCard) {
    urgentCard.classList.toggle('hidden', urgent === 0);
    urgentCard.onclick = () => {
      document.getElementById('filter-status').value = 'urgent';
      renderDomainsTable();
    };
  }
  const expiredCard = document.getElementById('kpi-expired-card');
  if (expiredCard) {
    expiredCard.classList.toggle('hidden', expired === 0);
    expiredCard.onclick = () => {
      document.getElementById('filter-status').value = 'expired';
      renderDomainsTable();
    };
  }
  const accCard = document.getElementById('kpi-accounts-card');
  if (accCard) {
    accCard.title = `已接入：${connectedNames.join('、') || '无'}\n未接入：${unconnectedNames.join('、') || '无'}（点击查看）`;
    accCard.onclick = () => switchTab('accounts');
  }

  const bakDomains = document.getElementById('bak-domains');
  if (bakDomains) bakDomains.textContent = String(state.domains.length);
  const bakApis = document.getElementById('bak-apis');
  if (bakApis) bakApis.textContent = String(state.apiProfiles.filter((p) => p.token).length);
  const bakAccounts = document.getElementById('bak-accounts');
  if (bakAccounts) bakAccounts.textContent = String(configuredAccounts);
  const bakTemplates = document.getElementById('bak-templates');
  if (bakTemplates) bakTemplates.textContent = String(state.nsTemplates.length);
}

function renderDomainsTable() {
  const keyword = document.getElementById('filter-search').value.trim().toLowerCase();
  const platformFilter = document.getElementById('filter-platform').value;
  const statusFilter = document.getElementById('filter-status').value;
  const sortMode = document.getElementById('filter-sort')?.value || 'expiry_asc';

  const isFiltering = Boolean(keyword || platformFilter || statusFilter);
  const clearSearchBtn = document.getElementById('btn-clear-search');
  if (clearSearchBtn) clearSearchBtn.classList.toggle('hidden', !keyword);
  const resetBtn = document.getElementById('btn-reset-filters');
  if (resetBtn) resetBtn.classList.toggle('hidden', !isFiltering);

  const filtered = state.domains.filter((d) => {
    if (platformFilter && d.platformId !== platformFilter) return false;
    if (keyword) {
      const hit =
        d.domain.toLowerCase().includes(keyword) ||
        (d.note || '').toLowerCase().includes(keyword);
      if (!hit) return false;
    }
    if (statusFilter) {
      const st = getExpiryStatus(d);
      if (statusFilter === 'ok' && st.code !== 'ok' && st.code !== 'soon' && st.code !== 'permanent') return false;
      if (statusFilter !== 'ok' && st.code !== statusFilter) return false;
    }
    return true;
  });

  // 有筛选时动态显示「当前筛选数 / 总数」，无筛选时显示总数
  const totalEl = document.getElementById('kpi-total');
  if (totalEl) {
    totalEl.textContent = isFiltering ? `${filtered.length} / ${state.domains.length}` : String(state.domains.length);
  }

  // 排序逻辑
  const expiryScore = (d) => {
    const st = getExpiryStatus(d);
    if (st.code === 'permanent') return 9999999;
    if (st.daysLeft === null) return 8888888;
    return st.daysLeft;
  };
  if (sortMode === 'expiry_asc') {
    filtered.sort((a, b) => expiryScore(a) - expiryScore(b) || a.domain.localeCompare(b.domain));
  } else if (sortMode === 'expiry_desc') {
    filtered.sort((a, b) => expiryScore(b) - expiryScore(a) || a.domain.localeCompare(b.domain));
  } else if (sortMode === 'domain_asc') {
    filtered.sort((a, b) => a.domain.localeCompare(b.domain));
  } else if (sortMode === 'domain_desc') {
    filtered.sort((a, b) => b.domain.localeCompare(a.domain));
  } else if (sortMode === 'platform_asc') {
    filtered.sort((a, b) => {
      const pa = getPlatformById(a.platformId).shortName;
      const pb = getPlatformById(b.platformId).shortName;
      return pa.localeCompare(pb) || a.domain.localeCompare(b.domain);
    });
  }

  const tbody = document.getElementById('domains-tbody');
  tbody.innerHTML = '';

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#64748b;padding:28px;">没有匹配的域名</td></tr>';
    return;
  }

  for (const d of filtered) {
    const platform = getPlatformById(d.platformId);
    const status = getExpiryStatus(d);
    const badgeClass =
      status.code === 'expired'
        ? 'badge-danger'
        : status.code === 'urgent'
          ? 'badge-warn'
          : status.code === 'ok' || status.code === 'soon' || status.code === 'permanent'
            ? 'badge-ok'
            : 'badge-muted';

    const liveNsHtml = !platform.supportsNs
      ? `<span class="badge badge-muted">无独立 NS（纯 DDNS）</span>`
      : d.liveNs && d.liveNs.length > 0
        ? `<div class="ns-list">${d.liveNs.map((ns) => escapeHtml(ns)).join('<br/>')}</div>
           <div class="domain-note">${escapeHtml(detectNsProvider(d.liveNs))} · ${formatDateTime(d.lastCheckedAt)}</div>`
        : `<span class="badge badge-muted">未检测</span>`;

    const boundApi = d.apiProfileId
      ? state.apiProfiles.find((ap) => ap.id === d.apiProfileId)
      : null;
    const apiTagText = boundApi
      ? (boundApi.label.trim().toLowerCase() === platform.shortName.trim().toLowerCase()
          ? '⚡ API'
          : `⚡ ${boundApi.label}`)
      : '';

    const hasNote = Boolean((d.note || '').trim());
    const tr = document.createElement('tr');
    tr.className = `plat-${d.platformId}`;
    tr.innerHTML = `
      <td>
        <div class="domain-name-row">
          <span class="domain-name">${escapeHtml(d.domain)}</span>
          <button type="button" class="note-btn ${hasNote ? 'has-note' : 'empty'}" title="${hasNote ? `备注：${escapeHtml(d.note)}（点击编辑或删除）` : '点击添加备注'}">📝</button>
        </div>
      </td>
      <td>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong>${escapeHtml(platform.shortName)}</strong>
          ${apiTagText ? `<span class="badge badge-info">${escapeHtml(apiTagText)}</span>` : ''}
        </div>
      </td>
      <td>
        <div><span class="badge ${badgeClass}">${escapeHtml(status.label)}</span></div>
        <div>
          <button type="button" class="date-trigger-btn" title="点击打开日期窗口（可选日期或设为永久有效）">
            <span>${d.expiryDate === 'PERMANENT' ? '永久有效' : d.expiryDate ? escapeHtml(d.expiryDate) : '设置到期日'}</span>
            <span>📅</span>
          </button>
        </div>
      </td>
      <td>${liveNsHtml}</td>
      <td>
        <input type="checkbox" class="toggle-autorenew" data-id="${escapeHtml(d.id)}" ${d.autoRenew ? 'checked' : ''} />
      </td>
      <td>
        <div class="act-group">
          <button class="btn btn-primary btn-xs" data-act="login">登录</button>
          <button class="btn btn-warn btn-xs" data-act="renew">续期</button>
          ${platform.supportsNs ? '<button class="btn btn-success btn-xs" data-act="set_ns">改NS</button>' : ''}
          ${platform.supportsNs ? '<button class="btn btn-outline btn-xs" data-act="check_ns">查NS</button>' : ''}
          <button class="btn btn-ghost btn-xs" data-act="edit">编辑</button>
          <button class="btn btn-danger-ghost btn-xs" data-act="delete">删</button>
        </div>
      </td>
    `;

    tr.querySelector('.note-btn').onclick = (e) => {
      e.stopPropagation();
      openNotePopover(d, e.currentTarget);
    };

    tr.querySelector('.date-trigger-btn').onclick = (e) => {
      e.stopPropagation();
      openDatePopover(d, e.currentTarget);
    };

    tr.querySelector('.toggle-autorenew').onchange = async (e) => {
      d.autoRenew = e.target.checked;
      await saveDomains(state.domains);
      showToast(`${d.domain} 自动续期已${d.autoRenew ? '开启' : '关闭'}`);
    };

    tr.querySelector('[data-act="login"]').onclick = () =>
      startAction('login', d.platformId, d.id);
    tr.querySelector('[data-act="renew"]').onclick = () =>
      startAction('renew', d.platformId, d.id);

    const setNsBtn = tr.querySelector('[data-act="set_ns"]');
    if (setNsBtn) {
      setNsBtn.onclick = () => {
        const expected = getExpectedNs(d);
        if (expected.length === 0) {
          showToast('请先给该域名选一个目标 NS 模板，或在「名称服务器」页设置');
          openDomainModal(d);
          return;
        }
        startAction('set_ns', d.platformId, d.id, expected);
      };
    }

    const checkNsBtn = tr.querySelector('[data-act="check_ns"]');
    if (checkNsBtn) {
      checkNsBtn.onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = '查询中';
        const res = await chrome.runtime.sendMessage({ type: 'CHECK_NS', domainId: d.id });
        await reloadAndRender();
        showToast(res?.ok ? `${d.domain} NS 已刷新` : `查询失败：${res?.error || ''}`);
      };
    }

    tr.querySelector('[data-act="edit"]').onclick = () => openDomainModal(d);

    tr.querySelector('[data-act="delete"]').onclick = async () => {
      if (!confirm(`确定删除域名 ${d.domain} 吗？（只从本地列表移除，不会删除网站上的域名）`)) return;
      state.domains = state.domains.filter((x) => x.id !== d.id);
      await saveDomains(state.domains);
      await reloadAndRender();
      showToast(`已移除 ${d.domain}`);
    };

    tbody.appendChild(tr);
  }
}

function renderNsTab() {
  // 1. 模板卡片
  const grid = document.getElementById('ns-templates-grid');
  grid.innerHTML = '';

  for (const tpl of state.nsTemplates) {
    const card = document.createElement('div');
    card.className = 'tpl-card';
    card.innerHTML = `
      <div class="tpl-card-head">
        <div>
          <div class="tpl-name">${escapeHtml(tpl.name)}</div>
          <span class="badge badge-info">${escapeHtml(tpl.provider || '自定义')}</span>
        </div>
        <div class="act-group">
          <button class="btn btn-outline btn-xs" data-act="edit">编辑</button>
          <button class="btn btn-danger-ghost btn-xs" data-act="del">删</button>
        </div>
      </div>
      <div class="ns-list">${tpl.nameservers.map((ns) => escapeHtml(ns)).join('<br/>')}</div>
      <div class="domain-note">${escapeHtml(tpl.note || '')}</div>
    `;

    card.querySelector('[data-act="edit"]').onclick = () => openNsTplModal(tpl);
    card.querySelector('[data-act="del"]').onclick = async () => {
      if (!confirm(`确定删除名称服务器模板「${tpl.name}」吗？`)) return;
      state.nsTemplates = state.nsTemplates.filter((t) => t.id !== tpl.id);
      await saveNsTemplates(state.nsTemplates);
      await reloadAndRender();
      showToast('已删除模板');
    };
    grid.appendChild(card);
  }

  // 2. 域名 NS 核对表
  const tbody = document.getElementById('ns-domains-tbody');
  tbody.innerHTML = '';

  const nsDomains = state.domains.filter((d) => getPlatformById(d.platformId).supportsNs);
  for (const d of nsDomains) {
    const platform = getPlatformById(d.platformId);
    const expected = getExpectedNs(d);
    const cmp = compareNs(expected, d.liveNs);
    const cmpBadge =
      cmp.code === 'match'
        ? 'badge-ok'
        : cmp.code === 'diff'
          ? 'badge-warn'
          : 'badge-muted';

    const tr = document.createElement('tr');
    tr.className = `plat-${d.platformId}`;
    const tplOptions = [
      `<option value="">未选模板</option>`,
      ...state.nsTemplates.map(
        (t) =>
          `<option value="${escapeHtml(t.id)}" ${d.targetNsTemplateId === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
      )
    ].join('');

    tr.innerHTML = `
      <td><strong>${escapeHtml(d.domain)}</strong></td>
      <td>${escapeHtml(platform.shortName)}</td>
      <td>
        <select class="select ns-tpl-picker" style="max-width:220px;padding:6px 8px;">${tplOptions}</select>
        ${d.customNs?.length ? `<div class="domain-note">已设专属 NS：${escapeHtml(d.customNs.join(', '))}</div>` : ''}
      </td>
      <td>
        <div class="ns-list">${d.liveNs?.length ? d.liveNs.map((n) => escapeHtml(n)).join('<br/>') : '未检测'}</div>
      </td>
      <td><span class="badge ${cmpBadge}">${escapeHtml(cmp.label)}</span></td>
      <td>
        <div class="act-group">
          <button class="btn btn-success btn-xs" data-act="apply">一键填入平台</button>
          <button class="btn btn-outline btn-xs" data-act="check">查实时NS</button>
        </div>
      </td>
    `;

    tr.querySelector('.ns-tpl-picker').onchange = async (e) => {
      d.targetNsTemplateId = e.target.value;
      await saveDomains(state.domains);
      renderNsTab();
      showToast(`已更新 ${d.domain} 目标 NS 模板`);
    };

    tr.querySelector('[data-act="apply"]').onclick = () => {
      const targetNs = getExpectedNs(d);
      if (targetNs.length === 0) {
        showToast('请先在左侧下拉框选择一个目标 NS 模板');
        return;
      }
      startAction('set_ns', d.platformId, d.id, targetNs);
    };

    tr.querySelector('[data-act="check"]').onclick = async (e) => {
      e.currentTarget.disabled = true;
      await chrome.runtime.sendMessage({ type: 'CHECK_NS', domainId: d.id });
      await reloadAndRender();
      showToast(`${d.domain} 实时 NS 已更新`);
    };

    tbody.appendChild(tr);
  }
}

async function addApiProfile(providerId) {
  const prov = API_PROVIDERS.find((p) => p.id === providerId) || API_PROVIDERS[0];
  const sameCount = state.apiProfiles.filter((x) => x.providerId === prov.id).length + 1;
  state.apiProfiles.unshift({
    id: `ap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    providerId: prov.id,
    label: `${prov.shortName} 账号 ${sameCount}`,
    token: '',
    authId: '',
    secret: '',
    baseUrl:
      prov.id === 'digitalplat'
        ? 'https://domain-api.digitalplat.org/api/v1'
        : prov.id === 'dnshe'
          ? 'https://api005.dnshe.com/index.php?m=domain_hub'
          : ''
  });
  await saveApiProfiles(state.apiProfiles);
  renderApiTab();
  showToast(`已新增「${prov.shortName} 账号 ${sameCount}」，请填入 Token 并保存`);
}

function renderApiTab() {
  const quickBar = document.getElementById('api-quick-add-bar');
  if (quickBar) {
    quickBar.innerHTML = '';
    for (const prov of API_PROVIDERS) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-outline btn-xs';
      btn.textContent = `➕ ${prov.shortName} 账号`;
      btn.onclick = () => addApiProfile(prov.id);
      quickBar.appendChild(btn);
    }
  }

  const grid = document.getElementById('api-providers-grid');
  if (!grid) return;
  grid.innerHTML = '';

  if (state.apiProfiles.length === 0) {
    grid.innerHTML = `
      <div class="card" style="grid-column:1/-1;text-align:center;padding:28px;">
        <div style="font-size:16px;font-weight:700;margin-bottom:8px;">还没有添加 API 账号</div>
        <p class="card-desc">点右上角「➕ 添加 DigitalPlat 账号」或上方任意平台按钮即可添加；同一平台可以添加多个账号（如主号、副号1、副号2）。</p>
      </div>
    `;
    return;
  }

  for (const profile of state.apiProfiles) {
    const prov = API_PROVIDERS.find((p) => p.id === profile.providerId) || API_PROVIDERS[0];
    const configured = Boolean(profile.token);
    const boundDomains = state.domains.filter((d) => d.apiProfileId === profile.id);
    const boundCount = boundDomains.length;
    const boundTip = boundDomains.map((d) => d.domain).join('\n');

    const card = document.createElement('div');
    card.className = `account-card plat-${profile.providerId}`;

    const fieldsHtml = prov.fields
      .map(
        (f) => `
        <label class="field" style="font-size:13px;">
          <span>${escapeHtml(f.label)}</span>
          <input type="${escapeHtml(f.type)}" class="input api-field" data-key="${escapeHtml(f.key)}" placeholder="${escapeHtml(f.placeholder)}" value="${escapeHtml(profile[f.key] || '')}" />
        </label>`
      )
      .join('');

    card.innerHTML = `
      <div class="account-head">
        <div class="account-title-wrap">
          <div class="account-title">${escapeHtml(prov.shortName)}</div>
          <div class="account-subtitle">${escapeHtml(profile.label || prov.shortName)}</div>
        </div>
        <div class="account-badges">
          ${boundCount > 0 ? `<span class="badge badge-info api-bound-badge" style="cursor:pointer;" title="已绑定的域名（点击查看）：\n${escapeHtml(boundTip)}">已绑 ${boundCount} 个</span>` : ''}
          ${prov.supportsApiSetNs ? '<span class="badge badge-ok">API改NS</span>' : ''}
          <span class="badge ${configured ? 'badge-ok' : 'badge-muted'}">${configured ? '已配置' : '未填Token'}</span>
        </div>
      </div>
      <label class="field" style="font-size:13px;">
        <span>账号名称（如：DigitalPlat 主号 / 副号1）</span>
        <input type="text" class="input api-label" value="${escapeHtml(profile.label || '')}" placeholder="例如：DigitalPlat 账号1" />
      </label>
      ${fieldsHtml}
      <div class="domain-note">${escapeHtml(prov.tip)}</div>
      <div class="card-footer-actions">
        <button class="btn btn-primary btn-xs" data-act="save">💾 保存</button>
        <button class="btn btn-success btn-xs" data-act="sync">⚡ 测试同步</button>
        <a class="btn btn-outline btn-xs" href="${escapeHtml(prov.tokenUrl)}" target="_blank" rel="noreferrer">🔑 Token</a>
        <button class="btn btn-danger-ghost btn-xs" style="flex:0 0 auto;" data-act="del">删</button>
      </div>
    `;

    const applyInputsToProfile = () => {
      profile.label = card.querySelector('.api-label').value.trim() || `${prov.shortName} 账号`;
      card.querySelectorAll('.api-field').forEach((inp) => {
        profile[inp.dataset.key] = inp.value.trim();
      });
    };

    const boundBadge = card.querySelector('.api-bound-badge');
    if (boundBadge) {
      boundBadge.onclick = () => {
        document.getElementById('filter-search').value = '';
        document.getElementById('filter-status').value = '';
        document.getElementById('filter-platform').value = profile.providerId;
        switchTab('domains');
        renderDomainsTable();
        showToast(`${profile.label} 已绑定：${boundDomains.map((d) => d.domain).join('、')}`);
      };
    }

    card.querySelector('[data-act="save"]').onclick = async () => {
      applyInputsToProfile();
      await saveApiProfiles(state.apiProfiles);
      renderApiTab();
      renderDomainsTable();
      showToast(`已保存「${profile.label}」`);
    };

    card.querySelector('[data-act="sync"]').onclick = async (e) => {
      const btn = e.currentTarget;
      applyInputsToProfile();
      await saveApiProfiles(state.apiProfiles);

      btn.disabled = true;
      btn.textContent = '⏳ 同步中...';
      const res = await chrome.runtime.sendMessage({
        type: 'API_TEST_AND_SYNC',
        providerId: profile.providerId,
        profileId: profile.id,
        profileLabel: profile.label,
        creds: profile
      });
      await reloadAndRender();
      showToast(res?.ok ? `✅ ${profile.label}：${res.message}` : `❌ ${res?.error || '连接失败'}`);
    };

    card.querySelector('[data-act="del"]').onclick = async () => {
      if (!confirm(`确定删除 API 账号「${profile.label}」吗？`)) return;
      state.apiProfiles = state.apiProfiles.filter((x) => x.id !== profile.id);
      await saveApiProfiles(state.apiProfiles);
      await reloadAndRender();
      showToast(`已删除「${profile.label}」`);
    };

    grid.appendChild(card);
  }
}

function renderAccountsTab() {
  const grid = document.getElementById('accounts-grid');
  grid.innerHTML = '';

  for (const p of PLATFORMS) {
    const acc = state.accounts[p.id] || { method: 'password', username: '', password: '', note: '' };
    const method = acc.method || 'password';
    const hasLogin = method !== 'password' || Boolean(acc.username && acc.password);
    const hasApi = state.apiProfiles.some((ap) => ap.providerId === p.id && ap.token);
    const configured = hasLogin || hasApi;
    const methodLabel =
      method === 'github'
        ? 'GitHub 登录'
        : method === 'google'
          ? 'Google 登录'
          : method === 'cookie'
            ? 'Cookie 免登'
            : hasLogin
              ? '已存账密'
              : hasApi
                ? '⚡ 已接 API'
                : '未填账密';
    const sess = state.sessionStatus?.[p.id];
    const sessBadge =
      sess?.loggedIn === true
        ? '<span class="badge badge-ok">🟢 在线（免登录）</span>'
        : sess?.loggedIn === false
          ? '<span class="badge badge-danger">⚪ 未登录/已掉线</span>'
          : sess
            ? '<span class="badge badge-warn">🟡 需打开确认</span>'
            : '<span class="badge badge-muted">未检测</span>';

    const card = document.createElement('div');
    card.className = `account-card plat-${p.id}`;
    const hidePwdFields = method !== 'password' ? 'display:none;' : '';
    const subMatch = p.name.match(/\((.+)\)/);
    const subtitle = subMatch ? subMatch[1] : p.dashboardUrl.replace(/^https?:\/\//, '');
    card.innerHTML = `
      <div class="account-head">
        <div class="account-title-wrap">
          <div class="account-title">${escapeHtml(p.shortName)}</div>
          <div class="account-subtitle" title="${escapeHtml(p.name)}">${escapeHtml(subtitle)}</div>
        </div>
        <div class="account-badges">
          ${sessBadge}
          <span class="badge ${configured ? 'badge-info' : 'badge-muted'}">${methodLabel}</span>
        </div>
      </div>
      <div class="domain-note">${escapeHtml(p.loginNote || '')}${p.hasCaptchaHint ? ' · ⚠️ 可能有验证码' : ''}${sess?.note ? ` · ${escapeHtml(sess.note)}` : ''}</div>
      <label class="field" style="font-size:13px;">
        <span>登录方式</span>
        <select class="select acc-method">
          <option value="password" ${method === 'password' ? 'selected' : ''}>账号密码登录</option>
          <option value="github" ${method === 'github' ? 'selected' : ''}>GitHub 一键登录（无需填密码）</option>
          <option value="google" ${method === 'google' ? 'selected' : ''}>Google 一键登录（无需填密码）</option>
          <option value="cookie" ${method === 'cookie' ? 'selected' : ''}>仅用浏览器已登录状态（免填密码）</option>
        </select>
      </label>
      <input type="text" class="input acc-user" style="${hidePwdFields}" placeholder="登录邮箱 / 账号" value="${escapeHtml(acc.username || '')}" />
      <input type="password" class="input acc-pass" style="${hidePwdFields}" placeholder="登录密码（仅存本机浏览器）" value="${escapeHtml(acc.password || '')}" />
      <input type="text" class="input acc-note" placeholder="备注（如：绑定的 GitHub 账号名）" value="${escapeHtml(acc.note || '')}" />
      <div class="card-footer-actions">
        <button class="btn btn-primary btn-xs" data-act="save">💾 保存</button>
        <button class="btn btn-outline btn-xs" data-act="test">🚀 登录</button>
        <button class="btn btn-success btn-xs" data-act="ping">💓 保活</button>
        <a class="btn btn-ghost btn-xs" href="${escapeHtml(p.dashboardUrl)}" target="_blank" rel="noreferrer">🌐 官网</a>
      </div>
    `;

    const methodSel = card.querySelector('.acc-method');
    methodSel.onchange = () => {
      const showPwd = methodSel.value === 'password';
      card.querySelector('.acc-user').style.display = showPwd ? '' : 'none';
      card.querySelector('.acc-pass').style.display = showPwd ? '' : 'none';
    };

    card.querySelector('[data-act="save"]').onclick = async () => {
      const selectedMethod = methodSel.value;
      const username = card.querySelector('.acc-user').value.trim();
      const password = card.querySelector('.acc-pass').value;
      const note = card.querySelector('.acc-note').value.trim();
      state.accounts[p.id] = { method: selectedMethod, username, password, note };
      await saveAccounts(state.accounts);
      renderKpis();
      renderAccountsTab();
      showToast(`已保存 ${p.shortName} 登录配置`);
    };

    card.querySelector('[data-act="test"]').onclick = () => startAction('login', p.id, '');
    card.querySelector('[data-act="ping"]').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '检测中...';
      const res = await chrome.runtime.sendMessage({ type: 'KEEP_ALIVE_ONE', platformId: p.id });
      await reloadAndRender();
      showToast(`${p.shortName}：${res?.status?.note || '检测完成'}`);
    };
    grid.appendChild(card);
  }
}

function renderSettingsAndLogs() {
  const s = state.settings;
  document.getElementById('set-interval').value = s.checkIntervalHours ?? 12;
  document.getElementById('set-days').value = s.defaultRenewDaysBefore ?? 7;
  document.getElementById('set-keepalive-interval').value = s.keepAliveIntervalHours ?? 6;
  document.getElementById('set-keepalive').checked = s.enableKeepAlive !== false;
  document.getElementById('set-notify').checked = Boolean(s.enableNotifications);
  document.getElementById('set-auto-login').checked = Boolean(s.autoSubmitLogin);
  document.getElementById('set-auto-renew').checked = Boolean(s.autoClickRenew);
  document.getElementById('set-auto-ns').checked = Boolean(s.autoSubmitNs);

  const logsEl = document.getElementById('logs-list');
  logsEl.innerHTML = '';
  if (!state.logs || state.logs.length === 0) {
    logsEl.innerHTML = '<div style="color:#64748b;padding:12px;">暂无日志记录</div>';
    return;
  }

  for (const log of state.logs) {
    const item = document.createElement('div');
    item.className = `log-item ${log.level || 'info'}`;
    item.innerHTML = `
      <div>
        <strong>${escapeHtml(log.title)}</strong>
        <div class="domain-note">${escapeHtml(log.detail || '')}</div>
      </div>
      <div class="log-time">${formatDateTime(log.time)}</div>
    `;
    logsEl.appendChild(item);
  }
}

async function startAction(action, platformId, domainId, nameservers = []) {
  const res = await chrome.runtime.sendMessage({
    type: 'START_ACTION',
    payload: { action, platformId, domainId, nameservers }
  });
  if (res?.ok && res?.viaApi) {
    await reloadAndRender();
    showToast(`⚡ ${res.message || '已通过 API 直接完成！'}`);
  } else if (res?.ok) {
    showToast('已打开目标平台页面，插件正在自动执行...');
  } else {
    showToast(`启动失败：${res?.error || '未知错误'}`);
  }
}

let activeNoteDomain = null;

function closeNotePopover() {
  const pop = document.getElementById('note-popover');
  if (pop) pop.classList.add('hidden');
  activeNoteDomain = null;
}

function openNotePopover(domainObj, anchorEl) {
  closeDatePopover();
  const pop = document.getElementById('note-popover');
  if (!pop) return;
  activeNoteDomain = domainObj;
  document.getElementById('note-popover-domain').textContent = `📝 ${domainObj.domain} 备注`;
  const inp = document.getElementById('note-popover-input');
  inp.value = domainObj.note || '';

  const rect = anchorEl.getBoundingClientRect();
  const popHeight = 180;
  const top =
    rect.bottom + popHeight > window.innerHeight
      ? Math.max(12, rect.top - popHeight - 6)
      : rect.bottom + 6;
  const left = Math.min(window.innerWidth - 292, Math.max(12, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
  pop.classList.remove('hidden');
  inp.focus();
}

let activeDateDomain = null;
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth(); // 0-11

function closeDatePopover() {
  const pop = document.getElementById('date-popover');
  if (pop) pop.classList.add('hidden');
  activeDateDomain = null;
}

async function applyActiveDate(nextVal, msg) {
  if (!activeDateDomain) return;
  activeDateDomain.expiryDate = nextVal;
  if (nextVal === 'PERMANENT') activeDateDomain.autoRenew = false;
  await saveDomains(state.domains);
  closeDatePopover();
  renderKpis();
  renderDomainsTable();
  showToast(msg);
}

function renderCalendarGrid() {
  const titleEl = document.getElementById('cal-title');
  const daysEl = document.getElementById('cal-days');
  if (!titleEl || !daysEl) return;

  titleEl.textContent = `${calYear}年 ${calMonth + 1}月`;
  daysEl.innerHTML = '';

  const firstDay = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const todayStr = new Date().toISOString().slice(0, 10);
  const selectedStr =
    activeDateDomain?.expiryDate && activeDateDomain.expiryDate !== 'PERMANENT'
      ? activeDateDomain.expiryDate
      : '';

  for (let i = 0; i < firstDay; i += 1) {
    const empty = document.createElement('span');
    daysEl.appendChild(empty);
  }

  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cal-day';
    if (dateStr === selectedStr) btn.classList.add('selected');
    if (dateStr === todayStr) btn.classList.add('today');
    btn.textContent = String(d);
    btn.onclick = () =>
      applyActiveDate(dateStr, `${activeDateDomain.domain} 到期日已设为 ${dateStr}`);
    daysEl.appendChild(btn);
  }
}

function openDatePopover(domainObj, anchorEl) {
  closeNotePopover();
  const pop = document.getElementById('date-popover');
  if (!pop) return;
  activeDateDomain = domainObj;

  if (domainObj.expiryDate && domainObj.expiryDate !== 'PERMANENT') {
    const parts = domainObj.expiryDate.split('-').map(Number);
    if (parts.length === 3 && !Number.isNaN(parts[0])) {
      calYear = parts[0];
      calMonth = parts[1] - 1;
    }
  } else {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth();
  }

  renderCalendarGrid();

  const rect = anchorEl.getBoundingClientRect();
  const popHeight = 290;
  const top =
    rect.bottom + popHeight > window.innerHeight
      ? Math.max(12, rect.top - popHeight - 6)
      : rect.bottom + 6;
  const left = Math.min(window.innerWidth - 276, Math.max(12, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
  pop.classList.remove('hidden');
}

function openDomainModal(domainObj = null) {
  document.getElementById('modal-domain-title').textContent = domainObj ? '编辑域名' : '添加域名';
  document.getElementById('dom-id').value = domainObj?.id || '';
  document.getElementById('dom-name').value = domainObj?.domain || '';
  document.getElementById('dom-platform').value = domainObj?.platformId || PLATFORMS[0].id;
  populateApiProfileSelect(domainObj?.apiProfileId || '');
  const isPerm = domainObj?.expiryDate === 'PERMANENT';
  document.getElementById('dom-expiry').value = isPerm ? '' : (domainObj?.expiryDate || '');
  const permCheck = document.getElementById('dom-permanent');
  if (permCheck) permCheck.checked = isPerm;
  document.getElementById('dom-renew-days').value =
    domainObj?.renewDaysBefore ?? state.settings.defaultRenewDaysBefore ?? 14;
  populateNsTemplateSelect(domainObj?.targetNsTemplateId || '');
  document.getElementById('dom-custom-ns').value = (domainObj?.customNs || []).join('\n');
  document.getElementById('dom-manage-url').value = domainObj?.manageUrl || '';
  document.getElementById('dom-note').value = domainObj?.note || '';
  document.getElementById('dom-auto-renew').checked = domainObj ? Boolean(domainObj.autoRenew) : true;
  document.getElementById('modal-domain').classList.remove('hidden');
}

function openNsTplModal(tpl = null) {
  document.getElementById('modal-tpl-title').textContent = tpl ? '编辑名称服务器模板' : '新建名称服务器模板';
  document.getElementById('tpl-id').value = tpl?.id || '';
  document.getElementById('tpl-name').value = tpl?.name || '';
  document.getElementById('tpl-provider').value = tpl?.provider || '';
  document.getElementById('tpl-ns-list').value = (tpl?.nameservers || []).join('\n');
  document.getElementById('tpl-note').value = tpl?.note || '';
  document.getElementById('modal-ns-tpl').classList.remove('hidden');
}

async function reloadAndRender() {
  state = await getAllData();
  renderKpis();
  renderDomainsTable();
  renderNsTab();
  renderApiTab();
  renderAccountsTab();
  renderSettingsAndLogs();
}

function bindEvents() {
  const appRoot = document.getElementById('app-root');
  const setSidebarCollapsed = (collapsed) => {
    if (!appRoot) return;
    appRoot.classList.toggle('sidebar-collapsed', collapsed);
    localStorage.setItem('dm_sidebar_collapsed', collapsed ? '1' : '0');
  };
  if (localStorage.getItem('dm_sidebar_collapsed') === '1') {
    setSidebarCollapsed(true);
  }
  const hideBtn = document.getElementById('btn-hide-sidebar');
  if (hideBtn) hideBtn.onclick = () => setSidebarCollapsed(true);
  document.querySelectorAll('.page-header h1').forEach((h1) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-show-sidebar-inline';
    btn.title = '展开左侧菜单';
    btn.textContent = '☰';
    btn.onclick = () => setSidebarCollapsed(false);
    h1.prepend(btn);
  });

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.onclick = () => document.getElementById(btn.dataset.close).classList.add('hidden');
  });

  document.getElementById('filter-search').oninput = renderDomainsTable;
  document.getElementById('filter-platform').onchange = renderDomainsTable;
  document.getElementById('filter-status').onchange = renderDomainsTable;

  const clearSearchBtn = document.getElementById('btn-clear-search');
  if (clearSearchBtn) {
    clearSearchBtn.onclick = () => {
      document.getElementById('filter-search').value = '';
      renderDomainsTable();
    };
  }
  const resetBtn = document.getElementById('btn-reset-filters');
  if (resetBtn) {
    resetBtn.onclick = () => {
      document.getElementById('filter-search').value = '';
      document.getElementById('filter-platform').value = '';
      document.getElementById('filter-status').value = '';
      renderDomainsTable();
    };
  }

  const sortSelect = document.getElementById('filter-sort');
  if (sortSelect) {
    const savedSort = localStorage.getItem('dm_sort_mode');
    if (savedSort) sortSelect.value = savedSort;
    sortSelect.onchange = () => {
      localStorage.setItem('dm_sort_mode', sortSelect.value);
      renderDomainsTable();
    };
  }

  document.querySelectorAll('.sortable-th').forEach((th) => {
    th.onclick = () => {
      if (!sortSelect) return;
      const key = th.dataset.sort;
      if (key === 'domain') {
        sortSelect.value = sortSelect.value === 'domain_asc' ? 'domain_desc' : 'domain_asc';
      } else if (key === 'expiry') {
        sortSelect.value = sortSelect.value === 'expiry_asc' ? 'expiry_desc' : 'expiry_asc';
      } else if (key === 'platform') {
        sortSelect.value = 'platform_asc';
      }
      localStorage.setItem('dm_sort_mode', sortSelect.value);
      renderDomainsTable();
    };
  });

  document.getElementById('btn-add-domain').onclick = () => openDomainModal(null);

  const notePop = document.getElementById('note-popover');
  if (notePop) {
    notePop.onclick = (e) => e.stopPropagation();
    document.addEventListener('click', closeNotePopover);

    document.getElementById('note-popover-save').onclick = async () => {
      if (!activeNoteDomain) return;
      activeNoteDomain.note = document.getElementById('note-popover-input').value.trim();
      await saveDomains(state.domains);
      const name = activeNoteDomain.domain;
      closeNotePopover();
      renderDomainsTable();
      showToast(`已保存 ${name} 的备注`);
    };

    document.getElementById('note-popover-del').onclick = async () => {
      if (!activeNoteDomain) return;
      activeNoteDomain.note = '';
      await saveDomains(state.domains);
      const name = activeNoteDomain.domain;
      closeNotePopover();
      renderDomainsTable();
      showToast(`已删除 ${name} 的备注`);
    };
  }

  const datePop = document.getElementById('date-popover');
  if (datePop) {
    datePop.onclick = (e) => e.stopPropagation();
    document.addEventListener('click', closeDatePopover);

    document.getElementById('cal-prev-year').onclick = () => {
      calYear -= 1;
      renderCalendarGrid();
    };
    document.getElementById('cal-next-year').onclick = () => {
      calYear += 1;
      renderCalendarGrid();
    };
    document.getElementById('cal-prev-month').onclick = () => {
      calMonth -= 1;
      if (calMonth < 0) { calMonth = 11; calYear -= 1; }
      renderCalendarGrid();
    };
    document.getElementById('cal-next-month').onclick = () => {
      calMonth += 1;
      if (calMonth > 11) { calMonth = 0; calYear += 1; }
      renderCalendarGrid();
    };

    document.getElementById('date-popover-perm').onclick = () => {
      applyActiveDate('PERMANENT', `${activeDateDomain.domain} 已设为永久有效`);
    };
    document.getElementById('date-popover-clear').onclick = () => {
      applyActiveDate('', `${activeDateDomain.domain} 已清空到期日`);
    };
    document.getElementById('date-popover-today').onclick = () => {
      const today = new Date().toISOString().slice(0, 10);
      applyActiveDate(today, `${activeDateDomain.domain} 到期日已设为 ${today}`);
    };
  }
  document.getElementById('btn-add-ns-tpl').onclick = () => openNsTplModal(null);
  document.getElementById('btn-api-add-dp').onclick = () => addApiProfile('digitalplat');
  document.getElementById('btn-api-sync-all').onclick = async (e) => {
    const valid = state.apiProfiles.filter((p) => p.token);
    if (valid.length === 0) {
      showToast('请先至少添加一个已填写 Token 的 API 账号');
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = `⏳ 正在同步 ${valid.length} 个账号...`;
    let okCount = 0;
    for (const profile of valid) {
      const res = await chrome.runtime.sendMessage({
        type: 'API_TEST_AND_SYNC',
        providerId: profile.providerId,
        profileId: profile.id,
        profileLabel: profile.label,
        creds: profile
      });
      if (res?.ok) okCount += 1;
    }
    await reloadAndRender();
    btn.disabled = false;
    btn.textContent = oldText;
    showToast(`全部同步完成：成功 ${okCount} / ${valid.length} 个 API 账号`);
  };

  document.getElementById('form-domain').onsubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('dom-id').value;
    const domain = document.getElementById('dom-name').value.trim().toLowerCase();
    if (!domain) return;

    const customNs = document
      .getElementById('dom-custom-ns')
      .value.split(/\r?\n/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const record = {
      id: id || `dom-${Date.now()}`,
      domain,
      platformId: document.getElementById('dom-platform').value,
      apiProfileId: document.getElementById('dom-api-profile')?.value || '',
      expiryDate: document.getElementById('dom-permanent')?.checked ? 'PERMANENT' : document.getElementById('dom-expiry').value,
      renewDaysBefore: Number(document.getElementById('dom-renew-days').value || 14),
      targetNsTemplateId: document.getElementById('dom-ns-tpl').value,
      customNs,
      manageUrl: document.getElementById('dom-manage-url').value.trim(),
      note: document.getElementById('dom-note').value.trim(),
      autoRenew: document.getElementById('dom-auto-renew').checked,
      liveNs: [],
      lastCheckedAt: ''
    };

    if (id) {
      const idx = state.domains.findIndex((x) => x.id === id);
      if (idx !== -1) {
        record.liveNs = state.domains[idx].liveNs || [];
        record.lastCheckedAt = state.domains[idx].lastCheckedAt || '';
        state.domains[idx] = record;
      }
    } else {
      state.domains.unshift(record);
    }

    await saveDomains(state.domains);
    document.getElementById('modal-domain').classList.add('hidden');
    await reloadAndRender();
    showToast(`已保存域名 ${domain}`);
  };

  document.getElementById('form-ns-tpl').onsubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('tpl-id').value;
    const nameservers = document
      .getElementById('tpl-ns-list')
      .value.split(/\r?\n/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (nameservers.length === 0) return;

    const tpl = {
      id: id || `tpl-${Date.now()}`,
      name: document.getElementById('tpl-name').value.trim(),
      provider: document.getElementById('tpl-provider').value.trim() || '自定义',
      nameservers,
      note: document.getElementById('tpl-note').value.trim()
    };

    if (id) {
      const idx = state.nsTemplates.findIndex((t) => t.id === id);
      if (idx !== -1) state.nsTemplates[idx] = tpl;
    } else {
      state.nsTemplates.push(tpl);
    }

    await saveNsTemplates(state.nsTemplates);
    document.getElementById('modal-ns-tpl').classList.add('hidden');
    await reloadAndRender();
    showToast(`已保存 NS 模板「${tpl.name}」`);
  };

  const runBatchNsCheck = async (btn) => {
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = '⏳ 正在检测全部 NS...';
    const res = await chrome.runtime.sendMessage({ type: 'CHECK_ALL_NS' });
    await reloadAndRender();
    btn.disabled = false;
    btn.textContent = oldText;
    showToast(`检测完成：成功获取 ${res?.success ?? 0} / ${res?.total ?? 0} 个域名的实时 NS`);
  };

  document.getElementById('btn-check-all-ns').onclick = (e) => runBatchNsCheck(e.currentTarget);
  document.getElementById('btn-ns-refresh-all').onclick = (e) => runBatchNsCheck(e.currentTarget);

  document.getElementById('btn-scan-renew').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const res = await chrome.runtime.sendMessage({ type: 'RUN_SCAN', autoTriggerRenew: true });
    await reloadAndRender();
    btn.disabled = false;
    showToast(`巡检完成：即将到期 ${res?.urgentCount ?? 0} 个，已自动触发续期 ${res?.triggered ?? 0} 个`);
  };

  document.getElementById('btn-keepalive-all').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = '⏳ 正在静默保活检测...';
    const res = await chrome.runtime.sendMessage({ type: 'KEEP_ALIVE_ALL' });
    await reloadAndRender();
    btn.disabled = false;
    btn.textContent = oldText;
    showToast(`保活完成：当前 ${res?.onlineCount ?? 0} / ${res?.total ?? 0} 个平台保持免登录在线`);
  };

  document.getElementById('settings-form').onsubmit = async (e) => {
    e.preventDefault();
    const next = {
      ...state.settings,
      checkIntervalHours: Number(document.getElementById('set-interval').value || 12),
      defaultRenewDaysBefore: Number(document.getElementById('set-days').value || 7),
      keepAliveIntervalHours: Number(document.getElementById('set-keepalive-interval').value || 6),
      enableKeepAlive: document.getElementById('set-keepalive').checked,
      enableNotifications: document.getElementById('set-notify').checked,
      autoSubmitLogin: document.getElementById('set-auto-login').checked,
      autoClickRenew: document.getElementById('set-auto-renew').checked,
      autoSubmitNs: document.getElementById('set-auto-ns').checked
    };
    await saveSettings(next);
    await chrome.runtime.sendMessage({ type: 'UPDATE_ALARM' });
    await reloadAndRender();
    showToast('设置已保存并生效');
  };

  document.getElementById('btn-clear-logs').onclick = async () => {
    await clearLogs();
    await reloadAndRender();
    showToast('日志已清空');
  };

  const downloadJson = (payload, filename) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  document.getElementById('btn-export-full').onclick = () => {
    const payload = {
      version: '1.0-full',
      exportedAt: new Date().toISOString(),
      domains: state.domains,
      nsTemplates: state.nsTemplates,
      apiProfiles: state.apiProfiles,
      accounts: state.accounts,
      settings: state.settings
    };
    downloadJson(payload, `domain-manager-FULL-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('✅ 已导出完整备份（含全部域名、NS模板、API Token 与平台账号，请妥善保管）');
  };

  document.getElementById('btn-export-json').onclick = () => {
    const payload = {
      version: '1.0-safe',
      exportedAt: new Date().toISOString(),
      domains: state.domains,
      nsTemplates: state.nsTemplates,
      settings: state.settings
    };
    downloadJson(payload, `domain-manager-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('已导出脱敏备份文件（不含账号密码和 Token）');
  };

  document.getElementById('input-import-json').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (Array.isArray(parsed.domains)) await saveDomains(parsed.domains);
      if (Array.isArray(parsed.nsTemplates)) await saveNsTemplates(parsed.nsTemplates);
      if (Array.isArray(parsed.apiProfiles)) await saveApiProfiles(parsed.apiProfiles);
      if (parsed.accounts && typeof parsed.accounts === 'object') await saveAccounts(parsed.accounts);
      if (parsed.settings) await saveSettings(parsed.settings);
      await appendLog('info', '导入配置备份', `成功恢复 ${file.name}`);
      await reloadAndRender();
      showToast('✅ 备份已完整恢复！');
    } catch (err) {
      showToast(`导入失败：${err.message}`);
    }
    e.target.value = '';
  };

  document.getElementById('input-import-bookmarks').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const html = await file.text();
      const extracted = extractDomainsFromBookmarksHtml(html);
      const existingSet = new Set(state.domains.map((d) => d.domain.toLowerCase()));
      let added = 0;
      for (const item of extracted) {
        if (existingSet.has(item.domain.toLowerCase())) continue;
        state.domains.push({
          id: `dom-${Date.now()}-${added}`,
          domain: item.domain,
          platformId: item.platformId,
          expiryDate: '',
          renewDaysBefore: state.settings.defaultRenewDaysBefore || 14,
          autoRenew: true,
          targetNsTemplateId: 'tpl-cf-default',
          customNs: [],
          liveNs: [],
          lastCheckedAt: '',
          manageUrl: '',
          note: '从书签自动导入'
        });
        existingSet.add(item.domain.toLowerCase());
        added += 1;
      }
      if (added > 0) {
        await saveDomains(state.domains);
        await appendLog('info', '书签导入完成', `新识别并添加 ${added} 个免费域名`);
        await reloadAndRender();
      }
      showToast(added > 0 ? `成功导入 ${added} 个新域名！` : '书签中没有发现未收录的新域名');
    } catch (err) {
      showToast(`书签解析失败：${err.message}`);
    }
    e.target.value = '';
  };
}

async function init() {
  populatePlatformSelects();
  bindEvents();
  await reloadAndRender();
  const hash = location.hash.replace('#', '');
  if (['domains', 'ns', 'api', 'accounts', 'backup', 'settings'].includes(hash)) {
    switchTab(hash);
  }

  // 监听后台数据变化，总控台实时自动刷新（无需手动按 F5）
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && (changes.domains || changes.nsTemplates || changes.logs || changes.sessionStatus)) {
      reloadAndRender();
    }
  });
}

init();
