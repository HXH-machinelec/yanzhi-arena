/* 管理员后台：查看 / 编辑所有账号 */
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = DQ.escapeHtml;
  let users = [];
  let me = null;

  function fmtTime(t) {
    if (!t) return '—';
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderStats() {
    const total = users.length;
    const online = users.filter((u) => u.online).length;
    const disabled = users.filter((u) => u.status !== 'active').length;
    const api = users.filter((u) => u.allowBuiltin).length;
    $('#adminStats').innerHTML = `
      <div class="stat"><b>${total}</b><span>注册账号</span></div>
      <div class="stat"><b>${online}</b><span>当前在线</span></div>
      <div class="stat"><b>${api}</b><span>有内置 API 权限</span></div>
      <div class="stat"><b>${disabled}</b><span>已禁用</span></div>`;
  }

  function rowHtml(u) {
    const isMe = me && u.id === me.id;
    const active = u.status === 'active';
    return `<tr data-id="${u.id}">
      <td>${u.id}</td>
      <td>${u.email ? `<div class="u-email">${esc(u.email)}</div>` : ''}${u.username && u.username !== u.email ? `<div class="u-email">${esc(u.username)}</div>` : ''}</td>
      <td>${esc(u.nickname || '—')} ${u.online ? '<span class="badge ok">在线</span>' : ''}</td>
      <td><label class="switch" title="启用 / 禁用"><input type="checkbox" data-act="status" ${active ? 'checked' : ''} ${isMe ? 'disabled' : ''}><span></span></label>
        <span class="badge ${active ? 'ok' : 'off'}">${active ? '正常' : '已禁用'}</span></td>
      <td><label class="switch" title="是否允许使用内置 API"><input type="checkbox" data-act="builtin" ${u.allowBuiltin ? 'checked' : ''}><span></span></label></td>
      <td><label class="switch" title="是否管理员"><input type="checkbox" data-act="admin" ${u.isAdmin ? 'checked' : ''} ${isMe ? 'disabled' : ''}><span></span></label>
        ${u.isAdmin ? '<span class="badge admin">管理员</span>' : ''}</td>
      <td>${fmtTime(u.createdAt)}</td>
      <td>${fmtTime(u.lastLoginAt)}</td>
      <td>
        <button class="btn btn-ghost btn-small" data-act="nickname">改昵称</button>
        <button class="btn btn-ghost btn-small" data-act="password">重置密码</button>
      </td>
    </tr>`;
  }

  function renderTable() {
    const q = ($('#searchInput').value || '').trim().toLowerCase();
    const list = users.filter((u) => !q || `${u.username} ${u.email || ''} ${u.nickname || ''}`.toLowerCase().includes(q));
    $('#usersBody').innerHTML = list.map(rowHtml).join('') || '<tr><td colspan="9" style="text-align:center;color:#6e5c47;padding:20px">没有找到账号</td></tr>';
    renderStats();
  }

  async function loadUsers() {
    try {
      const d = await DQ.api('/api/admin/users');
      users = d.users;
      renderTable();
    } catch (e) {
      if (e.status === 401 || e.status === 403) { $('#adminApp').classList.add('hidden'); $('#adminGate').classList.remove('hidden'); }
      DQ.toast(e.message, 3200);
    }
  }

  async function patch(id, body) {
    try {
      const d = await DQ.api(`/api/admin/users/${id}`, { method: 'PATCH', body });
      const idx = users.findIndex((u) => u.id === id);
      if (idx >= 0) users[idx] = { ...users[idx], ...d.user };
      renderTable();
      return true;
    } catch (e) {
      DQ.toast(e.message, 3600);
      renderTable();
      return false;
    }
  }

  function bind() {
    $('#refreshBtn').onclick = loadUsers;
    $('#searchInput').addEventListener('input', renderTable);

    $('#usersBody').addEventListener('change', async (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const id = Number(tr.dataset.id);
      const act = e.target.dataset.act;
      if (act === 'status') {
        const ok = await patch(id, { status: e.target.checked ? 'active' : 'disabled' });
        if (ok) DQ.toast(e.target.checked ? '账号已启用' : '账号已禁用');
      } else if (act === 'builtin') {
        const ok = await patch(id, { allow_builtin: e.target.checked });
        if (ok) DQ.toast(e.target.checked ? '已开通内置 API 权限' : '已关闭内置 API 权限');
      } else if (act === 'admin') {
        const ok = await patch(id, { is_admin: e.target.checked });
        if (ok) DQ.toast(e.target.checked ? '已设为管理员' : '已取消管理员');
      }
    });

    $('#usersBody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const tr = btn.closest('tr[data-id]');
      const id = Number(tr.dataset.id);
      const act = btn.dataset.act;
      if (act === 'nickname') {
        const u = users.find((x) => x.id === id);
        const v = window.prompt('新的昵称（最多 20 字）：', u?.nickname || '');
        if (v === null) return;
        if (await patch(id, { nickname: v.trim() })) DQ.toast('昵称已修改');
      } else if (act === 'password') {
        const v = window.prompt('输入新密码（6–64 位），确认后立即生效：', '');
        if (v === null) return;
        if (v.length < 6) { DQ.toast('密码至少 6 位'); return; }
        if (await patch(id, { password: v })) DQ.toast('密码已重置');
      }
    });

    $('#mailTestBtn').onclick = async () => {
      const to = $('#mailTestTo').value.trim();
      const btn = $('#mailTestBtn');
      btn.disabled = true;
      try {
        const d = await DQ.api('/api/admin/mail-test', { method: 'POST', body: { to } });
        DQ.toast(d.message || '已发送');
      } catch (err) {
        DQ.toast(err.message, 5000);
      } finally {
        btn.disabled = false;
      }
    };
  }

  async function init() {
    bind();
    try { me = await DQ.refreshMe(); } catch { me = null; }
    if (!me || !me.isAdmin) {
      $('#adminGate').classList.remove('hidden');
      return;
    }
    $('#adminApp').classList.remove('hidden');
    loadUsers();
    setInterval(loadUsers, 15000); // 定时刷新在线状态
  }

  init();
})();