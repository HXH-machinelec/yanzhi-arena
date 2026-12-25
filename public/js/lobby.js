/* 大厅：登录 / 注册 / 用户信息 */
(function () {
  const $ = (s) => document.querySelector(s);
  const modal = $('#authModal');
  const loginForm = $('#loginForm');
  const registerForm = $('#registerForm');

  function renderTop() {
    const box = $('#topActions');
    const u = DQ.user;
    if (!u) {
      box.innerHTML = `<button class="btn btn-ghost btn-small" id="openAuthBtn">登录 / 注册</button>`;
      $('#openAuthBtn').onclick = () => openAuth('login');
      return;
    }
    const initial = DQ.escapeHtml((u.nickname || u.username || '?').trim()[0].toUpperCase());
    box.innerHTML = `
      <span class="user-chip">
        <span class="dot">${initial}</span>
        <span>${DQ.escapeHtml(u.nickname || u.username)}</span>
        ${u.isAdmin ? '<span class="tag">管理员</span>' : ''}
        ${u.allowBuiltin ? '<span class="tag api">内置API</span>' : ''}
      </span>
      ${u.isAdmin ? '<a class="btn btn-ghost btn-small" href="/admin.html">管理后台</a>' : ''}
      <button class="btn btn-ghost btn-small" id="logoutBtn">退出</button>`;
    $('#logoutBtn').onclick = () => {
      DQ.setToken('');
      DQ.user = null;
      renderTop();
      DQ.toast('已退出登录');
    };
  }

  function openAuth(tab) {
    modal.classList.remove('hidden');
    switchTab(tab || 'login');
    $('#loginError').textContent = '';
    $('#regError').textContent = '';
    $('#regOk').textContent = '';
  }
  function closeAuth() { modal.classList.add('hidden'); }

  function switchTab(tab) {
    document.querySelectorAll('[data-auth-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.authTab === tab);
    });
    loginForm.classList.toggle('hidden', tab !== 'login');
    registerForm.classList.toggle('hidden', tab !== 'register');
  }

  document.querySelectorAll('[data-auth-tab]').forEach((b) => {
    b.onclick = () => switchTab(b.dataset.authTab);
  });
  $('#authClose').onclick = closeAuth;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeAuth(); });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.textContent = '';
    const btn = $('#loginSubmit');
    btn.disabled = true;
    try {
      const data = await DQ.api('/api/auth/login', {
        method: 'POST',
        body: { account: $('#loginAccount').value.trim(), password: $('#loginPassword').value },
        auth: false,
      });
      DQ.setToken(data.token);
      DQ.user = data.user;
      renderTop();
      closeAuth();
      DQ.toast(`欢迎回来，${data.user.nickname || data.user.username}`);
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#regError');
    const okEl = $('#regOk');
    errEl.textContent = '';
    okEl.textContent = '';
    const btn = $('#regSubmit');
    btn.disabled = true;
    try {
      const data = await DQ.api('/api/auth/register', {
        method: 'POST',
        auth: false,
        body: {
          account: $('#regAccount').value.trim(),
          password: $('#regPassword').value,
          inviteCode: $('#regInvite').value.trim().toUpperCase(),
          nickname: $('#regNickname').value.trim(),
        },
      });
      DQ.setToken(data.token);
      DQ.user = data.user;
      renderTop();
      closeAuth();
      DQ.toast('注册成功，已自动登录');
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  renderTop();
  DQ.refreshMe().then(renderTop).catch(() => {});
})();