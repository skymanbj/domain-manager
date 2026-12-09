// 页面自动化引擎：注入到免费域名平台，负责自动填表登录、人机验证提醒、自动续期与名称服务器 (NS) 填充

(() => {
  if (window.__domainManagerInjected) return;
  window.__domainManagerInjected = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // 兼容 React / Vue / 原生表单的值写入
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // 检测页面是否存在人机验证 / 图形验证码（严禁绕过，仅提醒用户手动点一下）
  function hasCaptchaChallenge() {
    const selectors = [
      'iframe[src*="challenges.cloudflare.com"]',
      'iframe[src*="turnstile"]',
      '.cf-turnstile',
      'iframe[src*="recaptcha"]',
      '.g-recaptcha',
      'iframe[src*="hcaptcha"]',
      '.h-captcha',
      'input[name*="captcha" i]',
      'input[placeholder*="验证码"]'
    ];
    return selectors.some((sel) => {
      const nodes = document.querySelectorAll(sel);
      return Array.from(nodes).some((n) => isVisible(n) || sel.includes('iframe'));
    });
  }

  function highlightElement(el, color = '#16a34a') {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.style.outline = `3px solid ${color}`;
    el.style.outlineOffset = '2px';
    el.style.boxShadow = `0 0 12px ${color}88`;
  }

  // 页面右上角中文状态浮窗
  let bannerEl = null;
  function showBanner(text, tone = 'info', actions = []) {
    if (!bannerEl) {
      bannerEl = document.createElement('div');
      bannerEl.id = 'dm-floating-banner';
      Object.assign(bannerEl.style, {
        position: 'fixed',
        top: '16px',
        right: '16px',
        zIndex: '2147483647',
        maxWidth: '360px',
        padding: '14px 16px',
        borderRadius: '12px',
        fontFamily: 'system-ui, -apple-system, "Microsoft YaHei", sans-serif',
        fontSize: '14px',
        lineHeight: '1.5',
        color: '#ffffff',
        boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
        transition: 'all 0.2s ease'
      });
      document.body.appendChild(bannerEl);
    }

    const bgMap = {
      info: '#1d4ed8',
      success: '#15803d',
      warn: '#b45309',
      error: '#b91c1c'
    };
    bannerEl.style.background = bgMap[tone] || bgMap.info;
    bannerEl.innerHTML = '';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.marginBottom = '4px';
    title.textContent = '🌐 免费域名管家';
    bannerEl.appendChild(title);

    const body = document.createElement('div');
    body.textContent = text;
    bannerEl.appendChild(body);

    const btnRow = document.createElement('div');
    btnRow.style.marginTop = '10px';
    btnRow.style.display = 'flex';
    btnRow.style.gap = '8px';
    btnRow.style.flexWrap = 'wrap';

    for (const act of actions) {
      const btn = document.createElement('button');
      btn.textContent = act.label;
      Object.assign(btn.style, {
        padding: '5px 10px',
        borderRadius: '6px',
        border: '1px solid rgba(255,255,255,0.4)',
        background: 'rgba(255,255,255,0.18)',
        color: '#fff',
        cursor: 'pointer',
        fontSize: '13px',
        fontWeight: '600'
      });
      btn.onclick = act.onClick;
      btnRow.appendChild(btn);
    }

    const stopBtn = document.createElement('button');
    stopBtn.textContent = '关闭提示';
    Object.assign(stopBtn.style, {
      padding: '5px 10px',
      borderRadius: '6px',
      border: '1px solid rgba(255,255,255,0.35)',
      background: 'transparent',
      color: '#fff',
      cursor: 'pointer',
      fontSize: '13px'
    });
    stopBtn.onclick = async () => {
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', done: true });
      bannerEl.remove();
      bannerEl = null;
    };
    btnRow.appendChild(stopBtn);
    bannerEl.appendChild(btnRow);
  }

  function findFirstVisible(selectorList) {
    if (!selectorList) return null;
    const nodes = document.querySelectorAll(selectorList);
    for (const n of nodes) {
      if (isVisible(n) && !n.disabled && !n.readOnly) return n;
    }
    return null;
  }

  function findButtonByKeywords(keywords = [], root = document) {
    const lowerKeys = keywords.map((k) => k.toLowerCase());
    const candidates = root.querySelectorAll('button, a, input[type="submit"], input[type="button"], [role="button"]');
    for (const el of candidates) {
      if (!isVisible(el) || el.disabled) continue;
      const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().toLowerCase();
      if (!text || text.length > 40) continue;
      if (lowerKeys.some((k) => text.includes(k))) {
        return el;
      }
    }
    return null;
  }

  // 解析文本中的所有合理日期，也支持识别「永久有效」
  function extractBestExpiryDateFromText(text) {
    if (!text) return null;
    if (/到期(?:时间|日期)?[：:\s]*(?:永久有效|永久|永不过期|never|permanent|lifetime)/i.test(text) ||
        /剩余时间[：:\s]*(?:永久有效|永久)/i.test(text)) {
      return 'PERMANENT';
    }
    const candidates = [];

    // 1. YYYY-M-D 或 YYYY/M/D 或 YYYY年M月D日
    const ymdRegex = /(?<!\d)(20\d{2}|21\d{2})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})日?(?!\d)/g;
    let m;
    while ((m = ymdRegex.exec(text)) !== null) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        candidates.push(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
      }
    }

    // 2. 英文月份：Sep 14, 2027 或 14 Sep 2027
    const monthMap = {
      jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
      apr: 4, april: 4, may: 5, jun: 6, june: 6,
      jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
      oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
    };
    const eng1 = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2}|21\d{2})\b/gi;
    while ((m = eng1.exec(text)) !== null) {
      const mo = monthMap[m[1].toLowerCase()];
      const d = Number(m[2]);
      const y = Number(m[3]);
      if (mo && d >= 1 && d <= 31) {
        candidates.push(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
      }
    }
    const eng2 = /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2}|21\d{2})\b/gi;
    while ((m = eng2.exec(text)) !== null) {
      const d = Number(m[1]);
      const mo = monthMap[m[2].toLowerCase()];
      const y = Number(m[3]);
      if (mo && d >= 1 && d <= 31) {
        candidates.push(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
      }
    }

    if (candidates.length === 0) return null;
    // 取最晚日期作为到期日
    candidates.sort();
    return candidates[candidates.length - 1];
  }

  // 从页面文本自动尝试提取目标域名的到期日期 (YYYY-MM-DD)
  function tryExtractExpiryDate(domainName) {
    const bodyText = document.body?.innerText || '';
    if (!bodyText) return null;

    let searchScope = bodyText;
    if (domainName) {
      const idx = bodyText.toLowerCase().indexOf(domainName.toLowerCase());
      if (idx !== -1) {
        searchScope = bodyText.slice(idx, idx + 260);
      }
    }
    return extractBestExpiryDateFromText(searchScope);
  }

  // 精准查找某域名在页面上对应的到期日：优先从链接卡片找，再遍历全文所有出现位置
  function findDomainExpiryInPage(domainName, allDomainNames) {
    const lowerDomain = domainName.toLowerCase();

    // 策略 1：优先找指向该域名的链接（例如 DigitalPlat 的 <a href="/domains/6912.qzz.io">）
    const links = document.querySelectorAll('a[href]');
    for (const a of links) {
      const text = (a.innerText || '').trim().toLowerCase();
      const href = (a.getAttribute('href') || '').toLowerCase();
      if (text === lowerDomain || href.endsWith('/' + lowerDomain) || href.includes(lowerDomain)) {
        let container = a.parentElement;
        for (let depth = 0; depth < 6 && container && container !== document.body; depth += 1) {
          const cText = container.innerText || '';
          if (cText.length > 500) break;
          // 确认当前容器只包含当前这一个域名（避免把整张大表当成卡片）
          const otherCount = allDomainNames.filter(
            (other) => other !== lowerDomain && cText.toLowerCase().includes(other)
          ).length;
          if (otherCount > 0) break;
          const date = extractBestExpiryDateFromText(cText);
          if (date) return date;
          container = container.parentElement;
        }
      }
    }

    // 策略 2：遍历全文中该域名出现的每一处位置，取其后到下一个域名之前（最多 240 字）的日期
    const bodyText = document.body?.innerText || '';
    const lowerBody = bodyText.toLowerCase();
    let searchFrom = 0;
    while (searchFrom < lowerBody.length) {
      const pos = lowerBody.indexOf(lowerDomain, searchFrom);
      if (pos === -1) break;
      let endPos = Math.min(bodyText.length, pos + 240);
      for (const other of allDomainNames) {
        if (other === lowerDomain) continue;
        const nextIdx = lowerBody.indexOf(other, pos + lowerDomain.length);
        if (nextIdx !== -1 && nextIdx < endPos) {
          endPos = nextIdx;
        }
      }
      const date = extractBestExpiryDateFromText(bodyText.slice(pos, endPos));
      if (date) return date;
      searchFrom = pos + lowerDomain.length;
    }
    return null;
  }

  // 被动整页扫描：支持 SPA 切页/翻页/切账号自动重扫，批量同步整页可见域名的到期日
  async function passiveScanPageExpiries() {
    let scanning = false;

    const doScan = async () => {
      if (scanning) return 0;
      scanning = true;
      try {
        const info = await chrome.runtime.sendMessage({ type: 'GET_PLATFORM_DOMAINS' });
        if (!info?.ok || !Array.isArray(info.domains) || info.domains.length === 0) return 0;

        const allNames = info.domains.map((d) => d.domain.toLowerCase());
        const updates = [];

        for (const item of info.domains) {
          const detected = findDomainExpiryInPage(item.domain, allNames);
          if (detected && detected !== item.expiryDate) {
            updates.push({ domainId: item.id, domain: item.domain, expiryDate: detected });
          }
        }

        if (updates.length > 0) {
          const res = await chrome.runtime.sendMessage({
            type: 'REPORT_BATCH_EXPIRIES',
            updates
          });
          if (res?.updatedCount > 0 && !bannerEl) {
            showBanner(`✅ 已自动从本页同步 ${res.updatedCount} 个域名的到期日！`, 'success');
            setTimeout(() => {
              if (bannerEl) {
                bannerEl.remove();
                bannerEl = null;
              }
            }, 5000);
          }
          return res?.updatedCount || 0;
        }
        return 0;
      } catch {
        return 0;
      } finally {
        scanning = false;
      }
    };

    // 初次加载扫两次（兼顾慢加载的 SPA）
    setTimeout(doScan, 1200);
    setTimeout(doScan, 3500);

    // 监听 DOM 变化（防抖 1.5 秒），适配切账号、翻页、切换 SPA 菜单
    let debounceTimer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(doScan, 1500);
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    // 监听 SPA URL 变化
    let lastHref = location.href;
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        setTimeout(doScan, 1200);
      }
    }, 2000);
  }

  // 自动勾选「记住我 / Remember me」复选框，延长免登录有效期
  function tryCheckRememberMe(formRoot) {
    const root = formRoot || document;
    const boxes = root.querySelectorAll('input[type="checkbox"]');
    const keywords = ['remember', 'keep', 'stay', 'auto', '记住', '保持登录', '自动登录', '免登录'];
    for (const box of boxes) {
      if (!isVisible(box) || box.disabled || box.checked) continue;
      const attrText = `${box.name || ''} ${box.id || ''} ${box.getAttribute('aria-label') || ''}`.toLowerCase();
      const labelEl = box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : box.closest('label');
      const labelText = (labelEl?.innerText || box.parentElement?.innerText || '').toLowerCase();
      const combined = `${attrText} ${labelText}`;
      if (keywords.some((k) => combined.includes(k))) {
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        box.dispatchEvent(new Event('click', { bubbles: true }));
        return true;
      }
    }
    return false;
  }

  async function handleLoginStep(ctx) {
    const { platform, account, settings } = ctx;
    const loginMethod = account?.method || 'password';

    // 情况 1：第三方 OAuth 一键登录（GitHub / Google）
    if (loginMethod === 'github' || loginMethod === 'google') {
      const oauthKeywords =
        loginMethod === 'github'
          ? ['github', 'sign in with github', 'continue with github', 'github 登录', 'github登录']
          : ['google', 'sign in with google', 'continue with google', 'google 登录', 'google登录'];

      const oauthBtn =
        findButtonByKeywords(oauthKeywords) ||
        Array.from(document.querySelectorAll('a[href], button')).find((el) => {
          if (!isVisible(el)) return false;
          const href = (el.getAttribute('href') || '').toLowerCase();
          return href.includes(loginMethod);
        });

      const isLoginLikeUrl = /login|signin|sign_in|auth/i.test(location.href);
      const hasPwdField = Boolean(findFirstVisible(platform.selectors?.password || 'input[type="password"]'));

      if (oauthBtn && (isLoginLikeUrl || hasPwdField)) {
        highlightElement(oauthBtn, '#16a34a');
        if (hasCaptchaChallenge() || !settings.autoSubmitLogin) {
          showBanner(
            `已找到 ${loginMethod.toUpperCase()} 登录按钮并高亮，请点击完成登录！`,
            'warn'
          );
          return true;
        }
        showBanner(`正在自动点击 ${loginMethod.toUpperCase()} 一键登录...`, 'info');
        await chrome.runtime.sendMessage({
          type: 'UPDATE_TAB_TASK',
          patch: { stage: 'login_submitted' }
        });
        await sleep(500);
        oauthBtn.click();
        return true;
      }
      return false;
    }

    // 情况 2：仅靠浏览器已登录 Cookie，不填密码
    if (loginMethod === 'cookie') {
      const hasPwd = Boolean(findFirstVisible(platform.selectors?.password || 'input[type="password"]'));
      if (hasPwd) {
        showBanner(`当前在 ${platform.shortName} 登录页，请先手动完成一次登录，之后浏览器会自动记住状态。`, 'warn');
        return true;
      }
      return false;
    }

    // 情况 3：标准账号密码登录
    const pwdInput = findFirstVisible(platform.selectors?.password || 'input[type="password"]');
    if (!pwdInput) return false; // 当前不在登录页

    if (!account || !account.username || !account.password) {
      tryCheckRememberMe(pwdInput.form);
      showBanner(
        `当前在 ${platform.shortName} 登录页，但尚未在扩展中保存账号密码。请手动登录，或前往扩展「平台账号」页填写。`,
        'warn'
      );
      return true;
    }

    const userInput = findFirstVisible(
      platform.selectors?.username || 'input[type="email"], input[name="username"], input[type="text"]'
    );

    if (userInput) {
      setNativeValue(userInput, account.username);
      highlightElement(userInput, '#2563eb');
    }
    setNativeValue(pwdInput, account.password);
    highlightElement(pwdInput, '#2563eb');
    tryCheckRememberMe(pwdInput.form);

    const captcha = hasCaptchaChallenge();
    const submitBtn =
      findFirstVisible(platform.selectors?.submit) ||
      findButtonByKeywords(['sign in', 'log in', 'login', '登录', '登 录']);

    if (captcha || !settings.autoSubmitLogin) {
      if (submitBtn) highlightElement(submitBtn, '#f59e0b');
      showBanner(
        captcha
          ? '已自动填好账号密码！检测到人机验证/验证码，请您手动完成验证并点击登录，登录后会自动继续。'
          : '已自动填好账号密码，请点击高亮的登录按钮。',
        'warn'
      );
      await chrome.runtime.sendMessage({
        type: 'REPORT_LOG',
        level: 'warn',
        title: `${platform.shortName} 等待人工验证`,
        detail: '已自动填入账号密码，等待完成验证码并登录。',
        notify: true
      });
      return true;
    }

    showBanner(`已自动填入 ${platform.shortName} 账号密码，正在提交登录...`, 'info');
    await chrome.runtime.sendMessage({
      type: 'UPDATE_TAB_TASK',
      patch: { stage: 'login_submitted' }
    });
    await sleep(600);
    if (submitBtn) {
      submitBtn.click();
    } else if (pwdInput.form) {
      pwdInput.form.submit();
    }
    return true;
  }

  async function handleRenewStep(ctx) {
    const { task, platform, settings } = ctx;
    // 若配置了目标管理页且当前在登录后的首页，尝试跳转过去
    if (task.stage === 'login_submitted' && task.targetUrl && location.href !== task.targetUrl) {
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', patch: { stage: 'on_target' } });
      location.href = task.targetUrl;
      return;
    }

    // 先尝试在包含目标域名的卡片/表格行里找续期按钮
    let scope = document;
    if (task.domainName) {
      const rows = document.querySelectorAll('tr, .card, .domain-item, li, section, div');
      for (const r of rows) {
        const txt = r.innerText || '';
        if (txt.toLowerCase().includes(task.domainName.toLowerCase()) && txt.length < 600) {
          const btnInRow = findButtonByKeywords(platform.selectors?.renewKeywords || ['renew', '续期', '续费'], r);
          if (btnInRow) {
            scope = r;
            break;
          }
        }
      }
    }

    const renewBtn = findButtonByKeywords(
      platform.selectors?.renewKeywords || ['renew', 'extend', '续期', '续费'],
      scope
    );

    if (!renewBtn) {
      // 如果在总表里看到了域名链接，高亮提醒点击进入详情
      const domainLink = task.domainName
        ? Array.from(document.querySelectorAll('a, button')).find((el) =>
            isVisible(el) && (el.innerText || '').toLowerCase().includes(task.domainName.toLowerCase())
          )
        : null;
      if (domainLink) {
        highlightElement(domainLink, '#16a34a');
        showBanner(
          `已在页面找到 ${task.domainName}，但当前页未出现续期按钮。请点击高亮的域名进入管理页，插件会继续查找续期按钮。`,
          'info',
          [{ label: '重新查找续期按钮', onClick: () => handleRenewStep(ctx) }]
        );
      } else {
        showBanner(
          `当前页面暂未找到「续期 / Renew」按钮（可能尚未到期开放续期，或需先点进对应域名详情页）。`,
          'warn',
          [{ label: '重新检测', onClick: () => handleRenewStep(ctx) }]
        );
      }
      return;
    }

    highlightElement(renewBtn, '#16a34a');
    const captcha = hasCaptchaChallenge();
    if (captcha || !settings.autoClickRenew) {
      showBanner(
        captcha
          ? `已找到续期按钮并高亮！页面存在人机验证，请先完成验证再点击高亮按钮。`
          : `已找到「续期」按钮并高亮，请点击确认续期。`,
        'warn'
      );
      return;
    }

    showBanner(`正在为 ${task.domainName || platform.shortName} 自动点击续期按钮...`, 'info');
    await sleep(500);
    renewBtn.click();
    await chrome.runtime.sendMessage({
      type: 'REPORT_LOG',
      level: 'info',
      title: `已触发续期点击`,
      detail: `${platform.shortName} / ${task.domainName || location.hostname}`,
      notify: true
    });
    await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', done: true });
    showBanner('✅ 已自动点击续期按钮！请核对页面是否提示续期成功（若有二次确认弹窗请点确认）。', 'success');
  }

  async function handleSetNsStep(ctx) {
    const { task, platform, settings } = ctx;
    const nsList = Array.isArray(task.nameservers) ? task.nameservers.filter(Boolean) : [];
    if (nsList.length === 0) {
      showBanner('未指定要写入的名称服务器 (NS) 列表，请在扩展中先选择 NS 模板。', 'warn');
      return;
    }

    if (task.stage === 'login_submitted' && task.targetUrl && location.href !== task.targetUrl) {
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', patch: { stage: 'on_target' } });
      location.href = task.targetUrl;
      return;
    }

    const collectNsInputs = () => {
      const sel = platform.selectors?.nsInputs ||
        'input[name*="ns" i], input[name*="nameserver" i], input[placeholder*="nameserver" i], input[placeholder*="ns" i], textarea[name*="ns" i]';
      return Array.from(document.querySelectorAll(sel)).filter((el) => isVisible(el) && !el.disabled && !el.readOnly);
    };

    let inputs = collectNsInputs();
    if (inputs.length === 0) {
      // 尝试点击页面上的 NS / Nameserver / DNS 选项卡
      const nsTab = findButtonByKeywords(['nameserver', 'name server', 'dns服务器', '名称服务器', '修改dns', '修改ns', 'ns设置']);
      if (nsTab) {
        highlightElement(nsTab, '#2563eb');
        nsTab.click();
        await sleep(900);
        inputs = collectNsInputs();
      }
    }

    if (inputs.length === 0) {
      showBanner(
        `请先点进 ${task.domainName || '目标域名'} 的「名称服务器 / Nameservers」设置页，然后点下方按钮自动填入：\n${nsList.join(' / ')}`,
        'info',
        [{ label: '立即自动填入 NS', onClick: () => handleSetNsStep(ctx) }]
      );
      return;
    }

    if (inputs.length === 1 && inputs[0].tagName === 'TEXTAREA') {
      setNativeValue(inputs[0], nsList.join('\n'));
      highlightElement(inputs[0], '#16a34a');
    } else {
      inputs.forEach((input, idx) => {
        setNativeValue(input, nsList[idx] || '');
        highlightElement(input, '#16a34a');
      });
    }

    const saveBtn = findButtonByKeywords(
      platform.selectors?.nsSaveKeywords || ['save', 'update', 'submit', '保存', '确定', '更新']
    );
    if (saveBtn) highlightElement(saveBtn, '#16a34a');

    const captcha = hasCaptchaChallenge();
    if (settings.autoSubmitNs && !captcha && saveBtn) {
      showBanner(`已自动填入 ${nsList.length} 条名称服务器，正在保存...`, 'info');
      await sleep(600);
      saveBtn.click();
      await chrome.runtime.sendMessage({
        type: 'REPORT_LOG',
        level: 'info',
        title: `已提交名称服务器修改`,
        detail: `${task.domainName || platform.shortName} -> ${nsList.join(', ')}`
      });
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', done: true });
      showBanner(`✅ 已自动填入并点击保存：${nsList.join(' / ')}`, 'success');
    } else {
      showBanner(
        `✅ 已自动填入名称服务器（${nsList.join(' / ')}），请核对无误后点击高亮的保存按钮！`,
        'success',
        [{ label: '重新填入', onClick: () => handleSetNsStep(ctx) }]
      );
      await chrome.runtime.sendMessage({
        type: 'REPORT_LOG',
        level: 'info',
        title: `已自动填充名称服务器`,
        detail: `${task.domainName || platform.shortName} -> ${nsList.join(', ')}（等待您点保存）`
      });
    }
  }

  // 如果当前真实浏览器页面已进入平台控制台（非登录页、非人机盾页），自动汇报给总控台标绿在线
  function reportRealPageOnlineIfLoggedIn() {
    setTimeout(() => {
      const url = location.href.toLowerCase();
      const title = (document.title || '').toLowerCase();
      const isLoginUrl = /\/(login|signin|sign_in|auth\/login|register|signup)\b/.test(url) || url.includes('login.php');
      const isChallenge = title.includes('just a moment') || title.includes('challenge') || hasCaptchaChallenge();
      const hasPwdInput = Boolean(findFirstVisible('input[type="password"]'));
      if (!isLoginUrl && !isChallenge && !hasPwdInput) {
        chrome.runtime.sendMessage({ type: 'REPORT_SESSION_ONLINE' }).catch(() => {});
      }
    }, 1500);
  }

  async function run() {
    // 无论有没有主动任务，都启动整页到期日自动扫描与在线态同步
    reportRealPageOnlineIfLoggedIn();
    passiveScanPageExpiries();

    let ctx;
    try {
      ctx = await chrome.runtime.sendMessage({ type: 'GET_TAB_TASK' });
    } catch {
      return;
    }
    if (!ctx || !ctx.task) return;

    await sleep(800);

    // 1. 先检查是否在登录页，若是则自动登录
    const wasLoginPage = await handleLoginStep(ctx);
    if (wasLoginPage) return;

    // 2. 已在登录后的页面：尝试抓取到期日同步回扩展
    if (ctx.task.domainId) {
      const detectedDate = tryExtractExpiryDate(ctx.task.domainName);
      if (detectedDate) {
        await chrome.runtime.sendMessage({
          type: 'REPORT_EXPIRY',
          domainId: ctx.task.domainId,
          expiryDate: detectedDate
        });
      }
    }

    // 3. 按任务类型执行
    if (ctx.task.action === 'login') {
      await chrome.runtime.sendMessage({
        type: 'REPORT_LOG',
        level: 'info',
        title: `${ctx.platform.shortName} 登录完成`,
        detail: `已进入 ${location.hostname}`
      });
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', done: true });
      showBanner(`✅ 已成功进入 ${ctx.platform.shortName} 控制台！`, 'success');
    } else if (ctx.task.action === 'renew') {
      await handleRenewStep(ctx);
    } else if (ctx.task.action === 'set_ns') {
      await handleSetNsStep(ctx);
    } else if (ctx.task.action === 'sync_expiry') {
      await chrome.runtime.sendMessage({ type: 'UPDATE_TAB_TASK', done: true });
      showBanner('✅ 已完成页面到期日检查。', 'success');
    }
  }

  run();
})();
