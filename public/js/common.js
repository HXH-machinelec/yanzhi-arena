/* 斗蛐蛐大厅 · 前端公共工具（令牌、请求、提示、模型头像） */
(function () {
  const TOKEN_KEY = 'dqq_token';

  const FAMILY_RULES = [
    [/qwen|通义|qwq|qvq/i, 'qwen'],
    [/deepseek|深度求索/i, 'deepseek'],
    [/kimi|moonshot|月之暗面/i, 'kimi'],
    [/glm|chatglm|智谱|zhipu/i, 'glm'],
    [/doubao|豆包|seed(?!ance)/i, 'doubao'],
    [/minimax|abab/i, 'minimax'],
    [/wenxin|ernie|文心/i, 'wenxin'],
    [/hunyuan|混元/i, 'hunyuan'],
    [/gpt|openai|chatgpt|o1|o3|o4/i, 'gpt'],
    [/claude|anthropic/i, 'claude'],
    [/gemini|gemma|google/i, 'gemini'],
    [/llama/i, 'llama'],
    [/mistral|mixtral|codestral/i, 'mistral'],
    [/grok|xai/i, 'grok'],
  ];

  const FAMILY_NAME = {
    qwen: '通义千问', deepseek: 'DeepSeek', kimi: 'Kimi', glm: '智谱 GLM', doubao: '豆包',
    minimax: 'MiniMax', wenxin: '文心一言', hunyuan: '腾讯混元', gpt: 'OpenAI GPT',
    claude: 'Claude', gemini: 'Gemini', llama: 'Llama', mistral: 'Mistral', grok: 'Grok',
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }
  function setToken(t) {
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch {}
  }

  async function api(path, opts = {}) {
    const { method = 'GET', body, auth = true } = opts;
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const t = token();
    if (auth && t) headers.Authorization = `Bearer ${t}`;
    let res;
    try {
      res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch (e) {
      const err = new Error('网络连不上服务器，检查一下网络再试');
      err.network = true;
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok || (data && data.ok === false)) {
      const err = new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
      err.status = res.status;
      if (res.status === 401 && auth) setToken('');
      throw err;
    }
    return data;
  }

  let toastTimer = null;
  function toast(msg, ms = 2600) {
    let el = document.getElementById('dqToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dqToast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function familyOf(modelId) {
    const s = String(modelId || '');
    for (const [re, fam] of FAMILY_RULES) if (re.test(s)) return fam;
    return '';
  }

  /** 模型头像：认识的就用官网图标，不认识的首字母方块 */
  function avatarHtml(modelId, extraClass = '') {
    const fam = familyOf(modelId);
    if (fam) {
      return `<span class="avatar ${extraClass}" title="${escapeHtml(FAMILY_NAME[fam] || fam)}"><img src="/assets/avatars/${fam}.svg" alt="" draggable="false"></span>`;
    }
    const letter = (String(modelId || '?').trim()[0] || '?').toUpperCase();
    return `<span class="avatar letter ${extraClass}">${escapeHtml(letter)}</span>`;
  }

  const store = {
    get(key, fallback = '') {
      try { return localStorage.getItem('dqq_' + key) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('dqq_' + key, value); } catch {}
    },
  };

  window.DQ = {
    token, setToken, api, toast, escapeHtml, avatarHtml, familyOf, store,
    user: null,
    /** 刷新登录态；未登录返回 null */
    async refreshMe() {
      if (!token()) { DQ.user = null; return null; }
      try {
        const data = await api('/api/me');
        DQ.user = data.user;
        return data.user;
      } catch (e) {
        if (e.status === 401 || e.status === 403) { setToken(''); DQ.user = null; return null; }
        throw e;
      }
    },
  };
})();