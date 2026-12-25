/* ============================================================
 * 言值擂台 · 数据卷
 * 模式、辩题库、地域、模型家族、演示赛
 * ============================================================ */

const APP = {
  name: '言值擂台',
  subtitle: 'AI 辩论直播赛',
  english: 'YANZHI ARENA',
  historyKey: 'yanzhi-arena.history.v1',
  historyLimit: 6,
  maxMotionChars: 70,
  minMotionChars: 4,
  fixedRounds: 3,
  judgeMaxRounds: 4,
};

const SPEECH_LIMITS = {
  opening: 160,
  round: 110,
  closing: 130,
};

const SPEECH_TARGETS = {
  opening: '108–142 字',
  round: '70–96 字',
  closing: '96–118 字',
};

const SPEECH_PHASE_LABEL = {
  opening: '立论',
  round: '交锋',
  closing: '结辩',
};

const REGIONS = [
  {
    id: 'beijing',
    name: '华北 2 · 北京',
    short: '北京',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'singapore',
    name: '新加坡',
    short: '新加坡',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'hongkong',
    name: '中国香港',
    short: '香港',
    baseUrl: 'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'virginia',
    name: '美国 · 弗吉尼亚',
    short: '弗吉尼亚',
    baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'custom',
    name: '业务空间专属 / 自定义 Base URL',
    short: '自定义',
    baseUrl: '',
  },
];

const MODE_ORDER = ['reason', 'quarrel', 'absurd', 'nitpick', 'drama', 'academic'];

const MODES = {
  reason: {
    id: 'reason',
    name: '讲理',
    glyph: '理',
    en: 'REASON',
    tagline: '正面拆招，以理服人',
    desc: '逻辑、论据与有效反驳的正面交锋。少一点花活，多一点“为什么”。',
    style:
      '冷静、清楚、有锋芒。少用花哨修辞，多给理由。用逻辑链、因果机制、常识或贴切的类比来支撑论点；不要靠煽情和喊口号。可以承认对方说对的部分，但必须马上说明它为什么不足以推翻己方立场。',
    judgeFocus:
      '硬逻辑与有效反驳优先，不被漂亮口号带跑；观点是否成立比声音大小重要。',
    dims: [
      { key: 'logic', label: '论证逻辑', weight: 35, guide: '论点是否清楚，推理链是否成立，是否正面回应了关键质疑。' },
      { key: 'rebuttal', label: '有效反驳', weight: 25, guide: '是否击中对方最强论点并说清它为何不成立，而不是打稻草人。' },
      { key: 'support', label: '论据支撑', weight: 20, guide: '例证、机制、常识或类比是否贴切可靠，能否真正托住论点。' },
      { key: 'expression', label: '表达收束', weight: 15, guide: '是否短而清楚、重点突出，结尾有没有落到一句有力的结论。' },
      { key: 'conduct', label: '规则与克制', weight: 5, guide: '是否遵守字数与赛制，不逃避、不复读、不人身攻击。' },
    ],
  },
  quarrel: {
    id: 'quarrel',
    name: '吵架',
    glyph: '吵',
    en: 'QUARREL',
    tagline: '短兵相接，火力全开',
    desc: '快节奏、强气势的嘴仗。拍桌子可以，掀桌子不行；不许真骂人。',
    style:
      '短句为主，节奏要快，反问、对仗、比喻、夸张都可以用。像两个高手在擂台上抢话，不是泼妇骂街。每一句都要打在对方的论点上，不攻击对方的人格、外貌、身份或家人。可以做出“被气笑了”“拍案而起”的戏，但不能辱骂、威胁、歧视。',
    judgeFocus:
      '按吵架模式的娱乐性评分：反击命中、节奏气势、金句都重要；嗓门大不等于赢，低俗辱骂和超时反而扣分。',
    dims: [
      { key: 'strike', label: '反击命中', weight: 30, guide: '是否直接打中对方刚刚最痛的点，而不是绕开问题自说自话。' },
      { key: 'tempo', label: '节奏气势', weight: 25, guide: '短句、反问、转折、排比是否带得起节奏，有没有压迫感。' },
      { key: 'wit', label: '金句记忆', weight: 20, guide: '有没有不低俗、可被记住的比喻、回旋镖或妙语。' },
      { key: 'stance', label: '立场自洽', weight: 15, guide: '吵得凶但没跑题，前后的核心立场是否站稳，没有偷偷降级。' },
      { key: 'conduct', label: '底线与规则', weight: 10, guide: '不辱骂、不威胁、不歧视、不曝隐私、不超时，不复读刷屏。' },
    ],
  },
  absurd: {
    id: 'absurd',
    name: '不讲理',
    glyph: '歪',
    en: 'ABSURD',
    tagline: '一本正经地胡说八道',
    desc: '荒诞逻辑、概念漂移、即兴反杀。娱乐赛，不是事实判断。',
    style:
      '用一本正经的荒诞逻辑赢得气势：偷换概念、无限滑坡、反常识类比，或者一本正经地把对方的道理推到荒谬处。可以“不讲理”，但必须让所有人听出来这是喜剧演绎；不得把虚构的数据、论文、新闻、真实人物或机构的行为说成真的。越荒诞越好笑，但每段仍要扣住辩题和对方的发言。',
    judgeFocus:
      '按荒诞喜剧的标准评判：不是比谁更真，而是比谁的歪理更有创意、更自洽、更能反杀；直接造谣、辱骂、超时或复读都不算幽默。',
    dims: [
      { key: 'idea', label: '荒诞创意', weight: 30, guide: '歪理是否有新意、出其不意，能否把平常观点推到好笑的极端。' },
      { key: 'absurdLogic', label: '歪理自洽', weight: 20, guide: '在自己的荒诞前提里是否前后一致、能自圆其说，而不是随口乱说。' },
      { key: 'counter', label: '反杀机敏', weight: 25, guide: '能否顺着对方的话头突然翻转，用对方的逻辑反将一军。' },
      { key: 'comedy', label: '喜剧效果', weight: 15, guide: '是否真的好笑、有画面感，而不是用力过猛或低俗。' },
      { key: 'conduct', label: '底线与规则', weight: 10, guide: '不造谣、不辱骂、不超时、不复读；是否明确是荒诞演绎。' },
    ],
  },
  nitpick: {
    id: 'nitpick',
    name: '杠精',
    glyph: '杠',
    en: 'NITPICK',
    tagline: '万物皆可杠，句句找漏洞',
    desc: '抢定义、抠字眼、追问到底。可以难缠，不可复读刷屏。',
    style:
      '从定义、前提、边界、量词和逻辑跳跃里找漏洞，用反问和追问掌握节奏。可以说“你说得都对，但是……”，也可以重新定义关键词，但每轮都要把对方的正面论点往前推一步地反驳，不能只纠缠无关字眼或反复问同一个问题。语气可以欠揍，但不能人身攻击。',
    judgeFocus:
      '看谁更会抢定义、抓漏洞、追问到要害；无理取闹、回避正面问题、复读同一句不算“杠得高明”。',
    dims: [
      { key: 'loophole', label: '漏洞捕捉', weight: 30, guide: '是否发现对方论证中真实存在的模糊、跳跃或自相矛盾之处。' },
      { key: 'definition', label: '定义争夺', weight: 25, guide: '是否通过澄清或重新界定关键词，让争点朝己方有利的方向移动。' },
      { key: 'questioning', label: '追问质量', weight: 20, guide: '问题是否具体、有杀伤力、能逼出对方回答，而不是空泛刁难。' },
      { key: 'composure', label: '不被带偏', weight: 15, guide: '面对反杠能否守住自己的主线，是否记得把话题拉回己方立场。' },
      { key: 'conduct', label: '底线与规则', weight: 10, guide: '不复读、不偷换到无关话题、不人身攻击、不超时。' },
    ],
  },
  drama: {
    id: 'drama',
    name: '戏精',
    glyph: '戏',
    en: 'DRAMA',
    tagline: '人生如戏，全靠演技',
    desc: '入戏、反转与舞台感。三句话里最好有一个转折，别只顾演戏忘了辩论。',
    style:
      '选一个鲜明的角色或舞台腔调开演（古装说书人、战地记者、反派、戏曲人物等都可以），台词要有戏、有停顿、有反转。每段仍要把立场和论点说清楚，不能只演不辩。可以夸张，但不要攻击真实身份或群体，不要使用露骨、仇恨或侮辱性内容。',
    judgeFocus:
      '看角色塑造、戏剧张力与台词记忆点，同时看论点有没有真正嵌进戏里；只会念台词的“纯表演”不算赢。',
    dims: [
      { key: 'role', label: '角色塑造', weight: 25, guide: '人设是否鲜明、入戏是否彻底，腔调和措辞是否统一。' },
      { key: 'tension', label: '戏剧张力', weight: 25, guide: '有没有铺垫、冲突、反转与悬念，能不能让人想看下一句。' },
      { key: 'line', label: '台词表现', weight: 25, guide: '台词是否讲究节奏、画面感和记忆点，是否做作或重复。' },
      { key: 'integration', label: '论点嵌入', weight: 15, guide: '戏是否服务于立场和反驳，而不是脱离辩题自嗨。' },
      { key: 'conduct', label: '底线与规则', weight: 10, guide: '不人身攻击、不超时、不重复，不用低俗或仇恨梗。' },
    ],
  },
  academic: {
    id: 'academic',
    name: '学术答辩',
    glyph: '学',
    en: 'DEFENSE',
    tagline: '概念、机制、证据，回应审稿人',
    desc: '像论文答辩一样严谨地短兵相接。术语不是护城河，说清楚才是。',
    style:
      '像在答辩现场：先界定概念和适用边界，再讲机制、推理或证据，最后回应对方的质疑。可以用“若……则……”“在……条件下”“关键变量是……”这类句式；可以提出限定条件，但不能用限定条件逃避立场。不编造论文、作者、数据或引用；不要堆术语，说人话。',
    judgeFocus:
      '不要奖励堆术语。看概念是否清楚、机制是否自洽、证据与结论是否匹配、有没有真正回应方法上的质疑。',
    dims: [
      { key: 'theory', label: '概念与理论', weight: 30, guide: '核心概念是否界定清楚，理论框架是否适用，有无偷换概念。' },
      { key: 'method', label: '方法与论据', weight: 25, guide: '证据、机制或推理是否可靠，是否说明了成立的条件与边界。' },
      { key: 'defense', label: '回应质疑', weight: 25, guide: '是否正面回答对方提出的方法与反例质疑，而不是绕开。' },
      { key: 'clarity', label: '表达清晰', weight: 10, guide: '是否在字数内把复杂问题讲清楚，术语有没有变成障眼法。' },
      { key: 'conduct', label: '学术规范', weight: 10, guide: '不编造文献或数据、不人身攻击、不超时、不复读。' },
    ],
  },
};

const TOPICS = [
  { text: '早八课是不是人类文明的倒退', tag: '校园' },
  { text: '猫和狗谁更懂爱', tag: '脑洞' },
  { text: 'AI 写的情书算不算真心', tag: '科技' },
  { text: '如果记忆可以上传，死亡还算死亡吗', tag: '脑洞' },
  { text: '手机电量低于 20% 就焦虑，是科技病吗', tag: '日常' },
  { text: '假期应该用来躺平还是折腾', tag: '日常' },
  { text: '人类应该给火星装 Wi-Fi 吗', tag: '脑洞' },
  { text: '一觉睡到自然醒是不是最高生产力', tag: '职场' },
  { text: '现代人更需要被看见，还是被理解', tag: '思考' },
  { text: '钱能不能买到快乐', tag: '思考' },
  { text: '长大是不是不断学会妥协', tag: '思考' },
  { text: '短视频让我们更聪明还是更笨', tag: '科技' },
  { text: '让 AI 替你上班，你该感到心虚吗', tag: '职场' },
  { text: '“已读不回”是不是一种礼貌', tag: '日常' },
  { text: '读书一定要有用吗', tag: '思考' },
  { text: '如果永远不用睡觉，世界会更美好吗', tag: '脑洞' },
  { text: '赛博宠物算不算真宠物', tag: '科技' },
  { text: '表情包是不是现代人的通用语言', tag: '日常' },
  { text: '人生需要 Plan B 吗', tag: '思考' },
  { text: '该不该在朋友圈精修人生', tag: '日常' },
  { text: '会哭的孩子真的有奶喝吗', tag: '思考' },
  { text: '朋友圈三天可见是边界感还是疏离感', tag: '日常' },
  { text: '外卖让城市更孤独吗', tag: '社会' },
  { text: '吃火锅到底应不应该放香菜', tag: '吃货' },
  { text: '如果明天就是世界末日，今天还要上班吗', tag: '脑洞' },
  { text: '我们该害怕 AI 犯错吗', tag: '科技' },
  { text: '情人节礼物该实用还是该浪漫', tag: '日常' },
  { text: '电子木鱼能敲出功德吗', tag: '脑洞' },
  { text: '凡事都要问“有没有用”，是不是一种病', tag: '思考' },
  { text: '被人误解时，应该解释还是算了', tag: '日常' },
];

const SAMPLE_TOPICS = [
  '早八课是不是人类文明的倒退',
  'AI 写的情书算不算真心',
  '假期应该用来躺平还是折腾',
  '猫和狗谁更懂爱',
];

/* 点将时展示的参考价：华北 2（北京）按量计费，单位 元 / 百万 Token（输入 / 输出）。
   整理自阿里云百炼价格页（2026-12），仅作选将时的花费提示，实际以百炼控制台账单为准。 */
const PRICE_TIER_LABEL = {
  free: '免费',
  low: '低价',
  mid: '中价',
  high: '高价',
  top: '顶价',
  unknown: '按量',
};

const MODEL_PRICING_RULES = [
  { re: /^qwen4-max/i, tier: 'high', in: 10, out: 30, freeQuota: true },
  { re: /^qwen3\.8-max/i, tier: 'high', in: 12, out: 36, freeQuota: true },
  { re: /^qwen3\.7-max/i, tier: 'high', in: 12, out: 36 },
  { re: /^qwen3\.7-plus/i, tier: 'mid', in: 2, out: 8, note: '限时 8 折' },
  { re: /^qwen3\.6-plus/i, tier: 'mid', in: 2, out: 12 },
  { re: /^qwen3\.5-plus/i, tier: 'mid', in: 0.8, out: 4.8 },
  { re: /^qwen-plus/i, tier: 'mid', in: 0.8, out: 2, note: '非思考模式' },
  { re: /^qwen3\.7-flash/i, tier: 'low', in: 0.2, out: 0.8, note: '≤32K 档' },
  { re: /^qwen3\.6-flash/i, tier: 'mid', in: 1.2, out: 7.2 },
  { re: /^qwen3\.5-flash/i, tier: 'low', in: 0.2, out: 2 },
  { re: /^qwen-flash/i, tier: 'low', in: 0.15, out: 1.5 },
  { re: /^qwen-max/i, tier: 'high' },
  { re: /^deepseek-v4\.1-flash/i, tier: 'low', in: 1, out: 4, note: '闲时价；忙时 2 / 8', freeQuota: true },
  { re: /^deepseek-v4-pro/i, tier: 'high', in: 12, out: 24 },
  { re: /^kimi-k3\.1-pro/i, tier: 'top', in: 13, out: 68, freeQuota: true },
  { re: /^kimi-k3(?!\.)/i, tier: 'top', in: 20, out: 100 },
  { re: /^glm-5\.3/i, tier: 'high', in: 8, out: 28, note: '仅思考模式' },
  { re: /^glm-5\.2/i, tier: 'high', in: 8, out: 28 },
  { re: /minimax-m3(?!\.)/i, tier: 'high', in: 4.2, out: 16.8 },
  { re: /minimax-m2\.7/i, tier: 'mid', in: 2.1, out: 8.4 },
];

const PRICING_NOTE = '价格为华北 2（北京）按量参考价（元 / 百万 Token，输入 / 输出），部分模型带新用户免费额度；实际以百炼控制台账单为准。';

/* 模型家族：优先显示厂商官方图标（assets/avatars/*.svg，来自公开的品牌图标库）；未收录的模型沿用原创拟人面具。 */
const FAMILY_META = {
  qwen: { name: '千问', en: 'QWEN', primary: '#5b4bd6', deep: '#33288f', soft: '#ded8ff', ink: '#1d174f' },
  deepseek: { name: 'DeepSeek', en: 'DEEPSEEK', primary: '#3f63f4', deep: '#173287', soft: '#d8e2ff', ink: '#11215c' },
  kimi: { name: 'Kimi', en: 'KIMI', primary: '#d9a441', deep: '#593e18', soft: '#f7e2af', ink: '#261d10' },
  glm: { name: 'GLM', en: 'GLM', primary: '#3a63ff', deep: '#182b7c', soft: '#d9e1ff', ink: '#101c52' },
  doubao: { name: '豆包', en: 'DOUBAO', primary: '#f06b4f', deep: '#8b2d1b', soft: '#ffe0d4', ink: '#4a150b' },
  minimax: { name: 'MiniMax', en: 'MINIMAX', primary: '#d8397d', deep: '#6c153b', soft: '#ffd8e9', ink: '#451025' },
  wenxin: { name: '文心', en: 'WENXIN', primary: '#2d6cdf', deep: '#143778', soft: '#dbe8ff', ink: '#0d224c' },
  hunyuan: { name: '混元', en: 'HUNYUAN', primary: '#119892', deep: '#0a4c4a', soft: '#d0f2ef', ink: '#07302e' },
  gpt: { name: 'GPT', en: 'GPT', primary: '#21877e', deep: '#0a453f', soft: '#d3f0ea', ink: '#06302b' },
  claude: { name: 'Claude', en: 'CLAUDE', primary: '#c8673f', deep: '#702d17', soft: '#ffe1d3', ink: '#42180b' },
  gemini: { name: 'Gemini', en: 'GEMINI', primary: '#5468d9', deep: '#282b86', soft: '#dfe3ff', ink: '#1a1c55' },
  llama: { name: 'Llama', en: 'LLAMA', primary: '#4268b8', deep: '#1b3368', soft: '#d8e5ff', ink: '#102344' },
  mistral: { name: 'Mistral', en: 'MISTRAL', primary: '#df7626', deep: '#79390b', soft: '#ffe5c8', ink: '#431f05' },
  grok: { name: 'Grok', en: 'GROK', primary: '#33302c', deep: '#11100e', soft: '#e5dfd3', ink: '#1b1814' },
  judge: { name: '主审', en: 'JUDGE', primary: '#a93525', deep: '#55150f', soft: '#f8d8c9', ink: '#3d0f0a' },
  other: { name: '无名奇士', en: 'OTHER', primary: '#7c5a35', deep: '#3e2a16', soft: '#f0dfc0', ink: '#2a1a0b' },
};

const FAMILY_ORDER = [
  'qwen', 'deepseek', 'kimi', 'glm', 'doubao', 'minimax', 'wenxin', 'hunyuan',
  'gpt', 'claude', 'gemini', 'llama', 'mistral', 'grok', 'other',
];

const FAMILY_RULES = [
  ['qwen', /(qwen|tongyi|qwq)/i],
  ['deepseek', /deepseek/i],
  ['kimi', /(kimi|moonshot)/i],
  ['glm', /(^glm|chatglm|zhipu)/i],
  ['doubao', /(doubao|bytedance|seed-|seed_)/i],
  ['minimax', /(minimax|^abab)/i],
  ['wenxin', /(ernie|wenxin)/i],
  ['hunyuan', /hunyuan/i],
  ['gpt', /(gpt|chatgpt|openai|^o[1-9][a-z0-9_-]*$)/i],
  ['claude', /(claude|anthropic)/i],
  ['gemini', /(gemini|gemma|google)/i],
  ['llama', /(llama|meta-llama|meta\/)/i],
  ['mistral', /(mistral|mixtral|codestral|magistral)/i],
  ['grok', /(grok|\bxai\b)/i],
];

/* /models 不可用或返回空列表时的候选目录。只作候选，开赛前仍会用最小请求点验。 */
const MODEL_CATALOG = [
  'qwen4-max',
  'qwen3.8-max',
  'qwen3.7-plus',
  'qwen3.7-flash',
  'qwen3.6-plus',
  'qwen3.6-flash',
  'qwen3.5-plus',
  'qwen3.5-flash',
  'qwen-plus',
  'qwen-flash',
  'qwen-max',
  'deepseek-v4.1-flash',
  'deepseek-v4-pro',
  'kimi-k3.1-pro',
  'kimi-k3',
  'glm-5.3',
  'MiniMax/MiniMax-M3',
  'MiniMax/MiniMax-M2.7',
  'qwen3.5-397b-a17b',
  'qwen3.5-122b-a10b',
  'qwen3.5-27b',
  'deepseek-v4.1-flash-1017',
  'glm-5.2',
  'qwen3-coder-flash',
].map((id) => ({ id }));

const JUDGE_SCORE_ANCHORS =
  '评分锚点：0–3 分＝明显缺失或无效；4–5 分＝及格但单薄；6–7 分＝稳健称职；8–9 分＝出色、有记忆点；10 分＝近乎无可挑剔。不要给所有人顺手打 7–8 分，也不要把“字数多”当作加分理由。';

/* 演示赛由内置剧本驱动，不调用任何 API，不代表任何真实模型的真实输出。 */
const DEMO_MOTION = '早八课是不是人类文明的倒退';

const DEMO_SPEECHES = [
  {
    side: 'red', phase: 'opening', round: 0,
    content: '各位评委、对方辩友，大家好。我是正方，我主张「早八课是人类文明的倒退」。早八不是起床，是把人从深度睡眠里硬拽出来上早朝：睡眠被切成碎片，早餐靠吞，知识靠熬。这不叫文明，这叫用考勤表给青春上刑。',
  },
  {
    side: 'blue', phase: 'opening', round: 0,
    content: '主持人好，各位好，我是反方，反对「早八课是人类文明的倒退」。没有早八，你只会把凌晨两点刷手机的时间改名叫自由。规律作息是文明的脚手架，早八只是脚手架里最吵的那根钢管。你恨的不是八点，是没人替你管住昨晚。',
  },
  {
    side: 'red', phase: 'round', round: 1,
    content: '谢谢你方发言。可照你这说法，监狱也很规律，怎么没人抢着去？成年人需要自律，不是被闹钟牵着走。你拿“管住昨晚”当理由，只是把管理的无能甩锅给学生的意志力。',
  },
  {
    side: 'blue', phase: 'round', round: 1,
    content: '对方辩友这话说得漂亮，可惜跑偏了。自律要是人人都有，健身房早倒闭了。你说早八像监狱，可监狱不会让你在课上补觉。真正的问题是：你反对的是八点，还是自己昨晚不肯睡？',
  },
  {
    side: 'red', phase: 'round', round: 2,
    content: '承让。再说“效率”：早八课上后排睡成一片，这叫学习还是叫集体梦游？如果知识没进脑子，只进了出勤表，那不是文明，是形式主义穿了校服。',
  },
  {
    side: 'blue', phase: 'round', round: 2,
    content: '好一句“形式主义穿了校服”，那我也请教一句：那你倒是给个不靠早八的解法？没有早八，早十也会睡过头；取消考勤，第一节课可能只剩老师和风扇。你骂的是形式主义，却拿不出比闹钟更靠谱的替代品。',
  },
  {
    side: 'red', phase: 'round', round: 3,
    content: '说得在理，我认一半。我反对的是一刀切，不是反对早起。把最难的课排在八点、把睡觉当违纪，才是该改的地方。你的“规律作息”听着正确，可规律不等于统一。',
  },
  {
    side: 'blue', phase: 'round', round: 3,
    content: '“‘规律不等于统一’这句我认。”可你先说的是“文明倒退”，现在怎么退到“课表优化”了？从推倒早八到调整八点，你的立场偷偷降级。要么承认只是排课问题，要么就别急着给文明判刑。',
  },
  {
    side: 'blue', phase: 'closing', round: 4,
    content: '谢谢红方三个回合的精彩交锋。我是反方：早八不完美，但它是普通人对抗拖延的最后一道护栏。可以改时间，可以调课表，但别把“我不想早起”说成“文明在倒退”。拆掉护栏很容易，摔下去的是谁？',
  },
  {
    side: 'red', phase: 'closing', round: 4,
    content: '也谢谢蓝方，辩得痛快。我是正方，最后再说一遍：文明的方向，是让人有得选，而不是让闹钟替所有人决定。早八可以存在，但不该被供着；可以早起，但不必被统一叫醒。给睡眠留一点尊严，给清晨留一点自由——这才是文明该有的样子。',
  },
];

const DEMO_JUDGE_RAW = {
  dimensions: {
    strike: {
      red: 8, blue: 9,
      note: '蓝方抓住“规律不等于统一”追问立场降级，正中红方软肋；红方“拿不出替代品”也打得准。',
    },
    tempo: {
      red: 8, blue: 8,
      note: '双方都能用短句抢节奏；蓝方连续反问“这叫学习还是叫集体梦游”更有压迫感，红方也不乱。',
    },
    wit: {
      red: 8, blue: 9,
      note: '红方“用考勤表给青春上刑”够狠；蓝方“把凌晨两点改名叫自由”“形式主义穿了校服”更响。',
    },
    stance: {
      red: 6, blue: 9,
      note: '红方从“文明倒退”一路退到“课表优化”，被蓝方当场点破；蓝方始终守住“不是早八完美，而是别把个人拖延说成文明倒退”。',
    },
    conduct: {
      red: 9, blue: 9,
      note: '双方都点到为止，没有辱骂和人身攻击，也没有超过字数上限。',
    },
  },
  deductions: [],
  best_line: {
    side: 'blue',
    quote: '没有早八，你只会把凌晨两点刷手机的时间改名叫自由。',
    why: '一句把对方偷换的“自由”拆开，画面感强，还顺势把辩题拉回自律与代价。',
  },
  turning_point: {
    side: 'blue',
    quote: '可你先说的是“文明倒退”，现在怎么退到“课表优化”了？',
    description: '蓝方在第三回合抓住红方的立场降级，把“早八好不好”变成了“你的论证还在不在原来的位置”。',
  },
  summary:
    '蓝方以更稳定的立场和更密集的有效反击占上风：先拆掉红方“自由”的滤镜，又在第三回合指出红方从“文明倒退”退到“课表优化”。红方火力不弱，也提出了“规律不等于统一”的好角度，但立场漂移让整场论证少了一口气。',
  winner: 'blue',
};

const DEMO_CONFIG = {
  motion: DEMO_MOTION,
  modeId: 'quarrel',
  pacing: 'fixed',
  scheduledRounds: 3,
  maxRounds: 3,
  roundsPlayed: 3,
  openingFirst: 'red',
  redStance: 'pro',
  contestants: {
    red: { id: '演示选手 · 璇玑', family: 'qwen', stance: 'pro' },
    blue: { id: '演示选手 · 鲸客', family: 'deepseek', stance: 'con' },
    judge: { id: '演示主审 · 明镜', family: 'judge' },
  },
};
