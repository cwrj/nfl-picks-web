'use strict';

const $ = (id) => document.getElementById(id);

const API_BASE = String((window.NFL_CONFIG && window.NFL_CONFIG.apiBaseUrl) || '').replace(/\/+$/, '');
function apiUrl(path) {
  const p = String(path || '');
  if (!API_BASE) return p;
  if (/^https?:\/\//i.test(p)) return p;
  return `${API_BASE}${p.startsWith('/') ? p : `/${p}`}`;
}

function normalizeBasePath(value) {
  let base = String(value || '').trim();
  if (!base || base === '/') return '';
  if (!base.startsWith('/')) base = `/${base}`;
  return base.replace(/\/+$/, '');
}

function detectBasePath() {
  const configured = normalizeBasePath(window.NFL_CONFIG && window.NFL_CONFIG.basePath);
  if (configured) return configured;
  // GitHub project pages: https://<user>.github.io/<repo>/...
  if (/\.github\.io$/i.test(location.hostname)) {
    const first = location.pathname.split('/').filter(Boolean)[0];
    return first ? `/${first}` : '';
  }
  return '';
}

const APP_BASE_PATH = detectBasePath();

function appPath(path = '/') {
  const p = String(path || '/');
  const normalized = p.startsWith('/') ? p : `/${p}`;
  if (!APP_BASE_PATH) return normalized;
  if (normalized === '/') return `${APP_BASE_PATH}/`;
  return `${APP_BASE_PATH}${normalized}`;
}

function routePathFromLocation() {
  const path = location.pathname || '/';
  if (APP_BASE_PATH && path.startsWith(APP_BASE_PATH)) {
    const rest = path.slice(APP_BASE_PATH.length) || '/';
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return path || '/';
}

const logoUrlById = new Map();

const LOGO_TEAMS = [
  { fullName: 'Arizona Cardinals', abbreviation: 'ARI' },
  { fullName: 'Atlanta Falcons', abbreviation: 'ATL' },
  { fullName: 'Baltimore Ravens', abbreviation: 'BAL' },
  { fullName: 'Buffalo Bills', abbreviation: 'BUF' },
  { fullName: 'Carolina Panthers', abbreviation: 'CAR' },
  { fullName: 'Chicago Bears', abbreviation: 'CHI' },
  { fullName: 'Cincinnati Bengals', abbreviation: 'CIN' },
  { fullName: 'Cleveland Browns', abbreviation: 'CLE' },
  { fullName: 'Dallas Cowboys', abbreviation: 'DAL' },
  { fullName: 'Denver Broncos', abbreviation: 'DEN' },
  { fullName: 'Detroit Lions', abbreviation: 'DET' },
  { fullName: 'Green Bay Packers', abbreviation: 'GB' },
  { fullName: 'Houston Texans', abbreviation: 'HOU' },
  { fullName: 'Indianapolis Colts', abbreviation: 'IND' },
  { fullName: 'Jacksonville Jaguars', abbreviation: 'JAX' },
  { fullName: 'Kansas City Chiefs', abbreviation: 'KC' },
  { fullName: 'Las Vegas Raiders', abbreviation: 'LV' },
  { fullName: 'Los Angeles Chargers', abbreviation: 'LAC' },
  { fullName: 'Los Angeles Rams', abbreviation: 'LAR' },
  { fullName: 'Miami Dolphins', abbreviation: 'MIA' },
  { fullName: 'Minnesota Vikings', abbreviation: 'MIN' },
  { fullName: 'New England Patriots', abbreviation: 'NE' },
  { fullName: 'New Orleans Saints', abbreviation: 'NO' },
  { fullName: 'New York Giants', abbreviation: 'NYG' },
  { fullName: 'New York Jets', abbreviation: 'NYJ' },
  { fullName: 'Philadelphia Eagles', abbreviation: 'PHI' },
  { fullName: 'Pittsburgh Steelers', abbreviation: 'PIT' },
  { fullName: 'San Francisco 49ers', abbreviation: 'SF' },
  { fullName: 'Seattle Seahawks', abbreviation: 'SEA' },
  { fullName: 'Tampa Bay Buccaneers', abbreviation: 'TB' },
  { fullName: 'Tennessee Titans', abbreviation: 'TEN' },
  { fullName: 'Washington Commanders', abbreviation: 'WAS' },
];

const LAST_LOGIN_KEY = 'nfl_last_login_identifier';
const WELCOME_CLAIMED_KEY = 'nfl_welcome_claimed';

function readStoredLoginIdentifier() {
  try {
    return localStorage.getItem(LAST_LOGIN_KEY) || '';
  } catch (_) {
    return '';
  }
}

function rememberLoginIdentifier(value) {
  const identifier = String(value || '').trim();
  try {
    if (identifier) localStorage.setItem(LAST_LOGIN_KEY, identifier);
    else localStorage.removeItem(LAST_LOGIN_KEY);
  } catch (_) {
    // storage can be unavailable in private modes
  }
}

function resolveLoginIdentifier(users) {
  if (!looksLikePhone(lastLoginIdentifier)) return lastLoginIdentifier;
  const digits = String(lastLoginIdentifier).replace(/\D/g, '');
  const match = (users || []).find(
    (user) => String(user.phoneNumber || '').replace(/\D/g, '') === digits
  );
  lastLoginIdentifier = match ? (match.displayName || '') : '';
  rememberLoginIdentifier(lastLoginIdentifier);
  return lastLoginIdentifier;
}

function resetLoginTimings() {
  window.__loginTimings = [];
  window.__loginTimingsStartedAt = performance.now();
}

function logLoginTiming(label, extra = {}) {
  const started = window.__loginTimingsStartedAt || performance.now();
  if (!window.__loginTimings) window.__loginTimings = [];
  window.__loginTimings.push({
    label,
    elapsedMs: Math.round(performance.now() - started),
    ...extra,
  });
}

let currentUserId = null;
let lastLoginIdentifier = readStoredLoginIdentifier();
let selectedGameId = '';
let selectedWeekKey = '';
let currentCache = null;
const preferredStakeByMarket = { spread: '100', total: '100', moneyline: '100' };
let backgroundSyncTimer = null;

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
let idleTimer = null;
let lastActivityAt = Date.now();
let idleLogoutInFlight = false;

let queuedPicksByGame = new Map();
let flushInFlight = null;
let backgroundRefreshInFlight = false;
let queuedFlushRetryTimer = null;

function setStatus(message, isError = false) {
  const node = $('status');
  node.textContent = message;
  node.className = isError ? 'status error' : 'status';
}

function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== '') element.textContent = text;
  return element;
}

const TASK_PANEL_OPEN_KEY = 'nfl_task_panel_open';
const TASK_MARKERS = { pending: '○', active: '◐', done: '✓', error: '!', skipped: '–' };
let taskRunSequence = 0;
let activeTaskRun = null;

function taskPanelOpenPreference() {
  try {
    const saved = localStorage.getItem(TASK_PANEL_OPEN_KEY);
    return saved === null ? true : saved === '1';
  } catch (_) {
    return true;
  }
}

function installTaskPanel() {
  const panel = $('taskPanel');
  if (!panel) return;
  panel.open = taskPanelOpenPreference();
  panel.addEventListener('toggle', () => {
    try {
      localStorage.setItem(TASK_PANEL_OPEN_KEY, panel.open ? '1' : '0');
    } catch (_) {
      // storage can be unavailable in private modes
    }
  });
}

function renderTaskRun() {
  const titleNode = $('taskTitle');
  const summaryNode = $('taskSummary');
  const bodyNode = $('taskBody');
  const panel = $('taskPanel');
  if (!titleNode || !summaryNode || !bodyNode) return;

  const run = activeTaskRun;
  if (!run) {
    if (panel) panel.dataset.state = 'idle';
    titleNode.textContent = 'Activity';
    summaryNode.textContent = 'Idle · Nothing in progress';
    bodyNode.replaceChildren(emptyMessage('App activity will appear here.'));
    return;
  }

  const tasks = run.groups.flatMap((group) => group.tasks);
  const failed = tasks.find((task) => task.state === 'error');
  const active = [...tasks].reverse().find((task) => task.state === 'active');
  const idle = !active && !failed && run.finished;
  if (panel) panel.dataset.state = active || !run.finished ? 'running' : failed ? 'error' : 'idle';

  titleNode.textContent = run.title;
  if (active) summaryNode.textContent = `Processing · ${active.label}`;
  else if (failed) summaryNode.textContent = `Needs attention · ${failed.label}`;
  else if (idle) summaryNode.textContent = `Idle · ${run.summary || 'All processing finished'}`;
  else summaryNode.textContent = 'Processing · Finishing up';

  bodyNode.replaceChildren();
  for (const group of run.groups) {
    const section = node('section', 'task-group');
    section.append(node('h3', 'task-group-title', group.label));
    const list = node('ul', 'task-list');
    for (const task of group.tasks) {
      const item = node('li', `task-item task-${task.state}`);
      const marker = node('span', 'task-marker', TASK_MARKERS[task.state] || '•');
      marker.setAttribute('aria-hidden', 'true');
      const copy = node('span', 'task-copy');
      copy.append(node('span', 'task-label', task.label));
      if (task.detail) copy.append(node('span', 'task-detail', task.detail));
      item.append(marker, copy);
      list.append(item);
    }
    section.append(list);
    bodyNode.append(section);
  }
  if (!run.groups.length) bodyNode.append(emptyMessage('Preparing…'));
  if (failed && panel && !panel.open) panel.open = true;
}

function beginTaskRun(title) {
  const run = {
    id: ++taskRunSequence,
    title: title || 'Activity',
    groups: [],
    finished: false,
    summary: '',
  };
  activeTaskRun = run;

  const api = {
    id: run.id,
    isCurrent: () => activeTaskRun === run,
    group(groupId, label) {
      if (!api.isCurrent()) return api;
      let group = run.groups.find((entry) => entry.id === groupId);
      if (!group) {
        group = { id: groupId, label: label || groupId, tasks: [] };
        run.groups.push(group);
      } else if (label) {
        group.label = label;
      }
      renderTaskRun();
      return api;
    },
    task(groupId, taskId, label, state = 'active', detail = '') {
      if (!api.isCurrent()) return api;
      let group = run.groups.find((entry) => entry.id === groupId);
      if (!group) {
        group = { id: groupId, label: groupId, tasks: [] };
        run.groups.push(group);
      }
      let task = group.tasks.find((entry) => entry.id === taskId);
      if (!task) {
        task = { id: taskId, label, state, detail };
        group.tasks.push(task);
      } else {
        if (label) task.label = label;
        task.state = state;
        task.detail = detail;
      }
      renderTaskRun();
      return api;
    },
    detail(groupId, taskId, detail) {
      if (!api.isCurrent()) return api;
      const group = run.groups.find((entry) => entry.id === groupId);
      const task = group && group.tasks.find((entry) => entry.id === taskId);
      if (task) {
        task.detail = detail;
        renderTaskRun();
      }
      return api;
    },
    failActive(detail) {
      if (!api.isCurrent()) return api;
      for (const group of run.groups) {
        for (const task of group.tasks) {
          if (task.state === 'active') {
            task.state = 'error';
            if (detail) task.detail = detail;
          }
        }
      }
      renderTaskRun();
      return api;
    },
    finish(summary) {
      if (!api.isCurrent()) return api;
      run.finished = true;
      run.summary = summary || 'Done.';
      renderTaskRun();
      return api;
    },
    fail(summary) {
      if (!api.isCurrent()) return api;
      run.finished = true;
      run.summary = summary || 'Something went wrong.';
      renderTaskRun();
      return api;
    },
  };

  renderTaskRun();
  return api;
}

function money(value) {
  return Number(value || 0).toFixed(2);
}

function formatPhone(value) {
  const digits = String(value === null || value === undefined ? '' : value).replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length !== 10) return digits;
  return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}

function formatPhoneInput(value) {
  let digits = String(value === null || value === undefined ? '' : value).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  digits = digits.slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function looksLikePhone(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\D/g, '').length >= 7;
}

function calcProfit(americanOdds, wager) {
  const odds = Number(americanOdds);
  const stake = Number(wager);
  if (!Number.isFinite(odds) || !Number.isFinite(stake) || odds === 0 || stake <= 0) return null;
  if (Math.abs(odds) < 100) return null;
  if (odds > 0) return stake * (odds / 100);
  return stake * (100 / Math.abs(odds));
}

function balanceMoney(value) {
  const n = Number(value || 0);
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function overallRowForUser(cache, userId) {
  return (cache.board || []).find(
    (row) => row.scope === 'all_time' && Number(row.userId) === Number(userId)
  ) || null;
}

function currentUserOverall(cache) {
  if (!cache?.user) return null;
  return overallRowForUser(cache, cache.user.id);
}

function currentUserBalance(cache) {
  const row = currentUserOverall(cache);
  if (row && row.currentBalance !== null && row.currentBalance !== undefined) return Number(row.currentBalance);
  return 100000;
}

function userBalanceLabel(cache) {
  return `Current balance: ${balanceMoney(currentUserBalance(cache))}`;
}

function signedMoney(value) {
  const n = Number(value || 0);
  return `${n > 0 ? '+' : n < 0 ? '-' : ''}${money(Math.abs(n))}`;
}

function profitClass(value) {
  const n = Number(value || 0);
  return n > 0 ? 'positive' : n < 0 ? 'negative' : '';
}

function label(value) {
  return Number(value) === 0 || value === null || value === undefined
    ? '—'
    : String(value);
}

function record(row) {
  return `${row.wins}–${row.losses}`;
}

function cell(value, className = '') {
  return { value, className };
}

function makeTable(headers, rows) {
  const table = node('table');
  const thead = node('thead');
  const headRow = node('tr');
  for (const header of headers) headRow.append(node('th', '', header));
  thead.append(headRow);

  const tbody = node('tbody');
  for (const row of rows) {
    const tr = node('tr');
    for (const item of row) {
      const value = item && typeof item === 'object' && 'value' in item ? item.value : item;
      const className = item && typeof item === 'object' && 'className' in item ? item.className : '';
      const td = node('td', className);
      if (value instanceof Node) td.append(value);
      else td.textContent = value === null || value === undefined ? '' : String(value);
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

function emptyMessage(text) {
  return node('div', 'empty', text);
}

async function readErrorPayload(response) {
  let payload = null;
  let text = '';
  try {
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      payload = await response.json();
      text = (payload && (payload.error || payload.message)) || '';
    } else {
      text = (await response.text()).slice(0, 200).trim();
      if (/^<!doctype|^<html/i.test(text)) text = '';
    }
  } catch (_) {
    // ignore parse errors
  }
  const message = String(text || response.statusText || `HTTP ${response.status}`).trim();
  return { message, payload };
}

async function errorText(response) {
  const { message } = await readErrorPayload(response);
  return message;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryFetchError(error) {
  const msg = String((error && error.message) || error || '');
  return (
    msg === 'Load failed' ||
    msg === 'Failed to fetch' ||
    /NetworkError|network|waking up|Server unavailable|Unexpected response from API|timed out|abort/i.test(msg)
  );
}

async function fetchJsonWithWake(url, options = {}, config = {}) {
  const retries = Number(config.retries ?? 8);
  const delayMs = Number(config.delayMs ?? 2500);
  const timeoutMs = Number(config.timeoutMs ?? 15000);
  const label = config.label || 'API request';
  const onStatus = typeof config.onStatus === 'function' ? config.onStatus : null;
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      // Bonto sleeping apps can return an HTML "Starting..." wake page (200) or
      // transient gateway HTML errors. Retry instead of failing JSON parsing.
      if (contentType.includes('text/html')) {
        const snippet = (await response.text().catch(() => '')).slice(0, 300).toLowerCase();
        const waking = snippet.includes('starting') || snippet.includes('bonto') || snippet.includes('waking') || snippet.includes('spinner');
        const msg = waking
          ? `${label}: API is waking up (attempt ${attempt}/${retries})…`
          : `${label}: unexpected server response (attempt ${attempt}/${retries})…`;
        lastError = new Error(waking ? 'API is waking up. Please try again in a moment.' : 'Unexpected server response. Please try again.');
        if (onStatus) onStatus(msg);
        if (attempt < retries) {
          await sleep(delayMs);
          continue;
        }
        throw lastError;
      }

      if ([502, 503, 504].includes(response.status)) {
        const msg = `${label}: server unavailable (${response.status}, attempt ${attempt}/${retries})…`;
        lastError = new Error(`Server unavailable (${response.status})`);
        if (onStatus) onStatus(msg);
        if (attempt < retries) {
          await sleep(delayMs);
          continue;
        }
      }

      if (!response.ok) {
        const { message, payload } = await readErrorPayload(response);
        const err = new Error(message);
        err.status = response.status;
        err.payload = payload;
        throw err;
      }

      try {
        return await response.json();
      } catch (_) {
        lastError = new Error('Unexpected response from API. Please try again.');
        if (onStatus) onStatus(`${label}: unexpected API response (attempt ${attempt}/${retries})…`);
        if (attempt < retries) {
          await sleep(delayMs);
          continue;
        }
        throw lastError;
      }
    } catch (error) {
      const isAbort = error && (error.name === 'AbortError' || /aborted|timeout/i.test(String(error.message || '')));
      lastError = isAbort
        ? new Error(`${label} timed out. Please try again.`)
        : (error instanceof Error ? error : new Error(String(error || 'Request failed')));
      if (onStatus && (isAbort || shouldRetryFetchError(lastError))) {
        onStatus(`${label}: ${isAbort ? 'request timed out' : lastError.message} (attempt ${attempt}/${retries})…`);
      }
      if ((isAbort || shouldRetryFetchError(lastError)) && attempt < retries) {
        await sleep(delayMs);
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Request failed');
}

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function setLogoUrlMap(logos) {
  for (const url of logoUrlById.values()) {
    try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
  }
  logoUrlById.clear();
  for (const logo of logos || []) {
    if (!logo || !logo.blob) continue;
    const url = URL.createObjectURL(logo.blob);
    if (logo.espnId) logoUrlById.set(String(logo.espnId), url);
    if (logo.abbreviation) logoUrlById.set(`abbr:${String(logo.abbreviation).toUpperCase()}`, url);
    if (logo.fullName) logoUrlById.set(`slug:${slugify(logo.fullName)}`, url);
  }
}

function logoUrlFor(team) {
  if (!team) return '';
  return (
    logoUrlById.get(String(team.espnId || '')) ||
    logoUrlById.get(`abbr:${String(team.abbreviation || '').toUpperCase()}`) ||
    logoUrlById.get(`slug:${slugify(team.fullName)}`) ||
    ''
  );
}

function logoImg(team, variant = 'small') {
  if (!team) return node('span', `logo-fallback logo-fallback--${variant}`, '—');
  const src = logoUrlFor(team);
  if (!src) return node('span', `logo-fallback logo-fallback--${variant}`, team.abbreviation || '—');
  const img = node('img', `team-logo team-logo--${variant}`);
  img.src = src;
  img.alt = `${team.fullName} logo`;
  img.loading = 'lazy';
  img.onerror = () => {
    const chip = node('span', `logo-fallback logo-fallback--${variant}`, team.abbreviation);
    img.replaceWith(chip);
  };
  return img;
}

function matchupNode(game, teamMap, variant = 'small') {
  const wrap = node('div', `matchup matchup--${variant}`);
  const away = teamMap.get(String(game.awayTeamId));
  const home = teamMap.get(String(game.homeTeamId));

  const side = (team, sideName, record) => {
    const part = node('div', `matchup-side matchup-side--${sideName}`);
    part.append(logoImg(team, variant));
    part.append(node('span', 'matchup-abbr', team ? team.abbreviation : '—'));
    part.append(node('span', 'matchup-record', String(record || '—')));
    return part;
  };

  wrap.append(side(away, 'away', game.awayRecord), node('span', 'matchup-at', '@'), side(home, 'home', game.homeRecord));
  return wrap;
}

function pickQueueKey(userId, gameId) {
  return `${String(userId)}:${String(gameId)}`;
}

function queuedCountForUser(userId) {
  if (userId === undefined || userId === null) return 0;
  let count = 0;
  for (const row of queuedPicksByGame.values()) {
    if (Number(row.userId) === Number(userId)) count += 1;
  }
  return count;
}

function queuedRowsForUser(userId) {
  if (userId === undefined || userId === null) return [];
  return [...queuedPicksByGame.values()].filter((row) => Number(row.userId) === Number(userId));
}

function weekKeyFromParts(seasonYear, seasonTypeCode, week) {
  return `${seasonYear}:${seasonTypeCode}:${week}`;
}

function weekKeyFromGame(game) {
  return weekKeyFromParts(game.seasonYear, game.seasonTypeCode, game.week);
}

async function loadQueuedPicksForUser(userId) {
  if (userId === undefined || userId === null) {
    queuedPicksByGame = new Map();
    return queuedPicksByGame;
  }
  const rows = await window.NFL_IDB.getQueuedPicks(userId);
  queuedPicksByGame = new Map((rows || []).map((row) => [String(row.key), row]));
  return queuedPicksByGame;
}

async function loadCache() {
  const [sessionUsers, users, picks, games, teams, quotes, board, meta, logos] = await Promise.all([
    window.NFL_IDB.getAll('currentUser'),
    window.NFL_IDB.getAll('users'),
    window.NFL_IDB.getAll('picks'),
    window.NFL_IDB.getAll('games'),
    window.NFL_IDB.getAll('teams'),
    window.NFL_IDB.getAll('oddsQuotes'),
    window.NFL_IDB.getAll('leaderboard'),
    window.NFL_IDB.getAll('syncMeta'),
    window.NFL_IDB.getTeamLogos(),
  ]);
  setLogoUrlMap(logos);
  const cache = {
    user: sessionUsers[0] || null,
    users,
    userMap: new Map(users.map((user) => [Number(user.id), user])),
    picks,
    games,
    teams,
    quotes,
    board,
    meta: meta[0] || null,
    teamMap: new Map(teams.map((team) => [String(team.espnId), team])),
    logos,
  };
  if (cache.user && !currentUserId) currentUserId = Number(cache.user.id);
  await loadQueuedPicksForUser(cache.user ? cache.user.id : null);
  currentCache = cache;
  return cache;
}

function headerLink(path, text, currentPath) {
  const link = node('a', `nav-link${path === currentPath ? ' active' : ''}`, text);
  link.href = appPath(path);
  link.dataset.route = path;
  return link;
}

function headerButton(action, text, className = 'btn') {
  const button = node('button', className, text);
  button.type = 'button';
  button.dataset.action = action;
  return button;
}

function userInitial(user) {
  const name = String(user?.displayName || '').trim();
  return (name ? name[0] : '?').toUpperCase();
}

function renderUserMenu(cache) {
  const user = cache.user;
  const wrap = node('div', 'user-menu-wrap');
  const button = headerButton('toggle-user-menu', userInitial(user), 'btn user-avatar');
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'userMenu');
  button.setAttribute('aria-label', 'Account menu');

  const menu = node('div', 'user-menu');
  menu.id = 'userMenu';
  menu.hidden = true;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Account settings');

  const buildFieldForm = (formName, fieldLabel, inputId, inputType, inputValue, buttonLabel, messageId) => {
    const form = node('form', 'user-menu-form');
    form.dataset.form = formName;
    const field = node('label', 'user-menu-field');
    field.append(node('span', '', fieldLabel));
    const input = node('input');
    input.id = inputId;
    input.type = inputType;
    input.autocomplete = inputType === 'tel' ? 'tel' : 'name';
    if (inputType === 'tel') {
      input.inputMode = 'numeric';
      input.pattern = '[0-9()\\-\\s]*';
      input.placeholder = '(555) 123-4567';
    }
    input.value = inputValue || '';
    field.append(input);
    const actions = node('div', 'user-menu-actions');
    const save = node('button', 'btn primary', buttonLabel);
    save.type = 'submit';
    actions.append(save);
    const message = node('p', 'user-menu-message');
    message.id = messageId;
    form.append(field, actions, message);
    return form;
  };

  const nameForm = buildFieldForm('profile-name', 'Display name', 'profileNameInput', 'text', user.displayName, 'Save name', 'profileNameMessage');
  const phoneForm = buildFieldForm('profile-phone', 'Phone number', 'profilePhoneInput', 'tel', formatPhone(user.phoneNumber), 'Save phone', 'profilePhoneMessage');

  const smsLabel = node('label', 'user-menu-check');
  const smsInput = node('input');
  smsInput.type = 'checkbox';
  smsInput.id = 'smsReminderInput';
  smsInput.checked = Boolean(user.smsReminders);
  const smsCopy = node('span', 'user-menu-check-text', "Text me a reminder to make my picks 24 hours before the week's first game if I haven't made picks yet ");
  smsCopy.append(node('span', 'beta-tag', '(beta)'));
  smsLabel.append(smsInput, smsCopy);
  const smsMessage = node('p', 'user-menu-message');
  smsMessage.id = 'smsReminderMessage';

  menu.append(nameForm, phoneForm, smsLabel, smsMessage);
  wrap.append(button, menu);
  return wrap;
}

function closeUserMenu(restoreFocus = false) {
  const menu = $('userMenu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  const button = document.querySelector('button[data-action="toggle-user-menu"]');
  if (button) {
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({ preventScroll: true });
  }
}

function refreshHeaderUser(user) {
  const avatar = document.querySelector('button[data-action="toggle-user-menu"]');
  if (avatar) avatar.textContent = userInitial(user);
  const chip = document.querySelector('.user-chip');
  if (chip) chip.textContent = formatPhone(user.phoneNumber) || user.displayName || '';
}

async function patchCurrentUser(fields) {
  const cache = currentCache || await loadCache();
  const user = cache.user;
  if (!user) throw new Error('Sign in first.');
  const updated = await fetchJsonWithWake(
    apiUrl(`/api/users/${encodeURIComponent(user.id)}`),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    },
    { retries: 3, delayMs: 1500, timeoutMs: 15000, label: 'Saving profile' }
  );
  await window.NFL_IDB.setCurrentUser(updated);
  await window.NFL_IDB.applyChanges({ changes: [{ store: 'users', row: updated }] });
  lastLoginIdentifier = updated.displayName || updated.phoneNumber || lastLoginIdentifier;
  rememberLoginIdentifier(lastLoginIdentifier);
  await loadCache();
  refreshHeaderUser(updated);
  return updated;
}

async function saveProfileField(field, value, messageId, pendingText) {
  const message = $(messageId);
  if (message) {
    message.textContent = pendingText || 'Saving…';
    message.className = 'user-menu-message';
  }
  try {
    const updated = await patchCurrentUser({ [field]: value });
    if (message) {
      message.textContent = 'Saved.';
      message.className = 'user-menu-message success';
    }
    if (field === 'displayName' && $('profileNameInput')) $('profileNameInput').value = updated.displayName || '';
    if (field === 'phoneNumber' && $('profilePhoneInput')) $('profilePhoneInput').value = formatPhone(updated.phoneNumber);
  } catch (error) {
    if (message) {
      message.textContent = error.message;
      message.className = 'user-menu-message error';
    }
  }
}

function renderHeader(cache, path) {
  const bar = $('topbar');
  bar.replaceChildren();

  if (path === '/login') {
    bar.classList.add('topbar--welcome');
    bar.append(node('div', 'welcome-banner', 'Welcome to NFL Picks !!!'));
    return;
  }
  bar.classList.remove('topbar--welcome');

  const brand = node('div', 'brand');
  const copy = node('div', 'brand-copy');
  copy.append(node('strong', '', 'PICKS / 2026'), node('small', '', 'Every game, every week'));
  brand.append(node('span', 'brand-mark', 'P'), copy);
  bar.append(brand);

  const actions = node('div', 'header-actions');
  const nav = node('nav', 'nav');
  nav.setAttribute('aria-label', 'Pages');
  if (!cache.user) nav.append(headerLink('/login', 'Login', path));
  if (cache.user) nav.append(headerLink('/picks', 'Picks', path));
  nav.append(headerLink('/leaderboard', 'Leaderboard', path));
  nav.append(headerButton('calculator', 'Odds Calculator', 'nav-link'));
  actions.append(nav);

  if (cache.user) {
    actions.append(node('span', 'user-chip', formatPhone(cache.user.phoneNumber) || cache.user.displayName || ''));
    actions.append(headerButton('refresh', 'Refresh', 'btn subtle'));
    actions.append(headerButton('logout', 'Log out', 'btn quiet'));
    actions.append(renderUserMenu(cache));
    actions.append(headerButton('open-help', 'Help', 'btn help-btn'));
  }
  bar.append(actions);
}

function welcomeClaimed() {
  try {
    return localStorage.getItem(WELCOME_CLAIMED_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function claimWelcome() {
  try {
    localStorage.setItem(WELCOME_CLAIMED_KEY, '1');
  } catch (_) {
    // storage can be unavailable in private modes
  }
  const gate = $('welcomeGate');
  if (gate) gate.remove();
}

function renderWelcomeGate() {
  const gate = node('div', 'welcome-gate');
  gate.id = 'welcomeGate';
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-modal', 'true');
  gate.setAttribute('aria-labelledby', 'welcomeAmount');

  const card = node('div', 'welcome-gate-card');
  const amount = node('div', 'welcome-amount', '$100,000');
  amount.id = 'welcomeAmount';
  const intro = node(
    'p',
    'welcome-intro',
    'NFL Picks is a season-long picks game: choose a spread, total, and moneyline for each NFL game, watch your balance move as games settle, and compare your run with everyone else on the leaderboard.'
  );
  const claim = node('button', 'btn welcome-claim', 'Claim my $$$$$');
  claim.type = 'button';
  claim.dataset.action = 'claim-welcome';
  const fine = node(
    'p',
    'welcome-fine',
    'This is for entertainment only. It is not real gambling, and no real money is wagered or paid out. The app runs on free public cloud infrastructure, so it may occasionally be slow, time out, or need a retry.'
  );
  card.append(amount, intro, claim, fine);
  gate.append(card);
  requestAnimationFrame(() => claim.focus());
  return gate;
}

function renderLogin(cache) {
  const page = node('section', 'login-page');
  const card = node('div', 'login-card');

  const form = node('div', 'login-form');
  const field = node('label', 'login-field');
  field.append(node('span', '', 'Phone number or display name'));
  const input = node('input');
  input.id = 'loginInput';
  input.type = 'text';
  input.autocomplete = 'username';
  input.placeholder = '(555) 123-4567 or Ava Pickens';
  input.value = resolveLoginIdentifier(cache.users);
  field.append(input);
  form.append(field);
  form.append(headerButton('login', 'Login', 'btn primary'));

  const signupLink = node('a', 'signup-link', 'Signup');
  signupLink.href = '#signup';
  signupLink.dataset.action = 'show-signup';
  form.append(signupLink);
  card.append(form);

  const panel = node('div', 'signup-panel');
  panel.id = 'signupPanel';
  panel.hidden = true;

  const signupForm = node('form', 'signup-form');
  signupForm.id = 'signupForm';
  const phoneField = node('label', 'login-field');
  phoneField.append(node('span', '', 'Phone number'));
  const signupPhone = node('input');
  signupPhone.id = 'signupPhone';
  signupPhone.type = 'tel';
  signupPhone.autocomplete = 'tel';
  signupPhone.placeholder = '(555) 123-4567';
  phoneField.append(signupPhone);
  signupForm.append(phoneField);

  const nameField = node('label', 'login-field');
  nameField.append(node('span', '', 'Display name'));
  const signupName = node('input');
  signupName.id = 'signupName';
  signupName.type = 'text';
  signupName.autocomplete = 'name';
  signupName.placeholder = 'Your name';
  nameField.append(signupName);
  signupForm.append(nameField);

  const signupActions = node('div', 'signup-actions');
  const submit = node('button', 'btn primary', 'Create user');
  submit.type = 'submit';
  signupActions.append(submit);
  const cancel = node('a', 'signup-link', 'Cancel');
  cancel.href = '#login';
  cancel.dataset.action = 'hide-signup';
  signupActions.append(cancel);
  signupForm.append(signupActions);

  const signupNote = node('p', 'signup-note', 'Phone number and display name must both be unique. Your phone number doesn’t need to be a real, working number unless you want to receive text notifications, and you can change it later.');
  signupNote.id = 'signupNote';
  panel.append(signupNote);
  panel.append(signupForm);
  card.append(panel);
  page.append(card);

  const rail = node('div', 'logo-rail');
  rail.setAttribute('aria-label', 'All 32 NFL teams');
  const railTeams = cache.teams.length ? cache.teams : LOGO_TEAMS;
  for (const team of railTeams) rail.append(logoImg(team, 'rail'));
  page.append(rail);
  if (!welcomeClaimed()) page.append(renderWelcomeGate());
  return page;
}

function renderPicks(cache) {
  const page = node('section', 'picks-page');
  const heading = node('div', 'page-heading');
  heading.append(node('h1', '', 'Make picks'));
  const queuedCount = cache && cache.user ? queuedCountForUser(cache.user.id) : 0;
  const queuedNote = queuedCount ? ` ${queuedCount} pending game${queuedCount === 1 ? '' : 's'} will upload on timeout, week change, refresh, or when the week is fully picked.` : '';
  heading.append(
    node(
      'p',
      '',
      `Every game by week. Select a game to make picks. ${userBalanceLabel(cache)}${queuedNote}`
    )
  );
  page.append(heading);

  const main = node('div', 'picks-main');
  const browserHead = node('div', 'side-head');
  browserHead.append(node('h2', '', 'Games by week'));
  browserHead.append(node('span', 'hint', `${cache.games.length} games cached`));
  main.append(browserHead);

  const browser = node('div', 'panel game-browser');
  browser.id = 'gameBrowser';
  main.append(browser);
  page.append(main);
  return page;
}

function allGames(cache) {
  return cache.games
    .slice()
    .sort(
      (a, b) =>
        b.seasonYear - a.seasonYear ||
        b.seasonTypeCode - a.seasonTypeCode ||
        b.week - a.week ||
        String(a.kickoffAt || '').localeCompare(String(b.kickoffAt || '')) ||
        String(a.shortName).localeCompare(String(b.shortName))
    );
}

function weekKey(game) {
  return weekKeyFromGame(game);
}

function weekGroups(games) {
  const groups = new Map();
  for (const game of games) {
    const key = weekKey(game);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        seasonYear: game.seasonYear,
        seasonTypeCode: game.seasonTypeCode,
        week: game.week,
        games: [],
      });
    }
    groups.get(key).games.push(game);
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.seasonYear - b.seasonYear ||
      a.seasonTypeCode - b.seasonTypeCode ||
      a.week - b.week
  );
}

function weekChipLabel(group) {
  const type = Number(group.seasonTypeCode) || 2;
  if (type === 1) return `Pre ${label(group.week)}`;
  if (type === 3) return `Playoffs ${label(group.week)}`;
  return `Week ${label(group.week)}`;
}

const WEEK_POST_GAME_MS = 6 * 60 * 60 * 1000;

function weekFinalGame(group) {
  return group.games.reduce((latest, game) => {
    const time = Date.parse(game.kickoffAt);
    if (!Number.isFinite(time)) return latest;
    if (!latest || time > latest.time) return { game, time };
    return latest;
  }, null);
}

function weekIsOver(group, now = Date.now()) {
  const final = weekFinalGame(group);
  if (!final) return true;
  if (final.game.completed) return true;
  const status = `${final.game.statusName || ''} ${final.game.statusDescription || ''}`;
  if (/postpon|cancel|suspend/i.test(status)) return true;
  return now - final.time > WEEK_POST_GAME_MS;
}

function currentWeekKey(groups) {
  if (!groups.length) return '';
  const now = Date.now();
  let lastOverIndex = -1;
  groups.forEach((group, index) => {
    if (weekIsOver(group, now)) lastOverIndex = index;
  });
  return (groups[lastOverIndex + 1] || groups[groups.length - 1]).key;
}

function gameScoreText(game, teamMap) {
  if (!game.completed) return game.statusDescription || game.statusName || 'Scheduled';
  const away = teamMap.get(String(game.awayTeamId))?.abbreviation || 'AWAY';
  const home = teamMap.get(String(game.homeTeamId))?.abbreviation || 'HOME';
  return `${away} ${game.awayScore ?? '—'} · ${home} ${game.homeScore ?? '—'}`;
}

function lineText(value) {
  return value === null || value === undefined
    ? '—'
    : `${value > 0 ? '+' : ''}${value}`;
}

function centerActiveWeekChip() {
  const strip = document.querySelector('.week-strip');
  const activeChip = strip?.querySelector('.week-chip.selected');
  if (!strip || !activeChip) return;
  const left = activeChip.offsetLeft - (strip.clientWidth - activeChip.offsetWidth) / 2;
  strip.scrollLeft = Math.max(0, left);
}

function renderWeekStrip(groups, activeKey) {
  const strip = node('div', 'week-strip');
  strip.setAttribute('aria-label', 'Weeks');
  for (const group of groups) {
    const button = node('button', `week-chip${group.key === activeKey ? ' selected' : ''}`, weekChipLabel(group));
    button.type = 'button';
    button.dataset.action = 'select-week';
    button.dataset.weekKey = group.key;
    button.setAttribute('aria-pressed', String(group.key === activeKey));
    strip.append(button);
  }
  return strip;
}

function renderGameBrowser(cache, games) {
  const container = $('gameBrowser');
  if (!container) return;
  if (!games.length) {
    container.replaceChildren(emptyMessage('No games cached yet.'));
    delete container.dataset.weekKey;
    return;
  }

  const groups = weekGroups(games);
  const activeKey = groups.some((group) => group.key === selectedWeekKey)
    ? selectedWeekKey
    : currentWeekKey(groups);
  selectedWeekKey = activeKey;
  const activeGroup = groups.find((group) => group.key === activeKey) || groups[groups.length - 1];

  container.replaceChildren();
  container.dataset.weekKey = activeKey;

  container.append(renderWeekStrip(groups, activeKey));
  requestAnimationFrame(centerActiveWeekChip);

  const list = node('div', 'week-game-list');
  for (const game of activeGroup.games) {
    const selected = String(game.espnId) === selectedGameId;
    const button = node('button', `game-row${selected ? ' selected' : ''}`);
    button.type = 'button';
    button.dataset.action = 'select-game';
    button.dataset.gameId = String(game.espnId);
    button.setAttribute('aria-expanded', String(selected));
    button.setAttribute('aria-controls', 'pickForm');
    button.append(matchupNode(game, cache.teamMap, 'tiny'));
    button.append(node('span', 'game-row-result', gameScoreText(game, cache.teamMap)));
    list.append(button);
  }
  container.append(list);
}

function renderPickForm(cache, game, gameQuotes, previousStakes, previousSides) {
  const form = $('pickForm');
  if (!form) return;
  form.replaceChildren();

  const head = node('div', 'form-head');
  head.append(node('h2', '', 'Three picks for this game'));
  head.append(node('span', 'hint', 'One spread, one total, one moneyline'));
  form.append(head);

  if (!cache.user) {
    form.append(emptyMessage('Sign in to save picks for this game.'));
    return;
  }

  const mine = cache.picks
    .filter(
      (pick) =>
        String(pick.gameId) === String(game.espnId) && Number(pick.userId) === Number(cache.user.id)
    )
    .sort(
      (a, b) =>
        (a.pickNo - b.pickNo) || String(a.placedAt).localeCompare(String(b.placedAt))
    );
  const queued = queuedPicksByGame.get(pickQueueKey(cache.user.id, game.espnId));
  const hasQueued = Boolean(queued && Array.isArray(queued.picks) && queued.picks.length);

  if (mine.length) {
    form.append(node('p', 'hint', 'Your saved picks for this game.'));
    const wrap = node('div', 'table-wrap');
    wrap.append(
      makeTable(
        ['Market', 'Side', 'Stake', 'Odds', 'Line', 'Status', 'Profit'],
        mine.map((pick) => [
          pick.marketType,
          pick.side,
          money(pick.stakeAmount),
          pick.americanOddsAtPick,
          label(pick.lineValueAtPick),
          pick.status,
          cell(signedMoney(pick.profitAmount), profitClass(pick.profitAmount)),
        ])
      )
    );
    form.append(wrap);
  } else if (hasQueued) {
    const order = { spread: 1, total: 2, moneyline: 3 };
    const rows = queued.picks
      .slice()
      .sort((a, b) => (order[a.marketType] || 99) - (order[b.marketType] || 99))
      .map((pick) => [
        pick.marketType,
        pick.side,
        money(pick.stakeAmount),
        pick.americanOddsAtPick,
        label(pick.lineValueAtPick),
        'pending',
        '—',
      ]);
    form.append(node('p', 'hint', `Pending upload for Week ${game.week} (saved locally, not in Postgres yet).`));
    const wrap = node('div', 'table-wrap');
    wrap.append(makeTable(['Market', 'Side', 'Stake', 'Odds', 'Line', 'Status', 'Profit'], rows));
    form.append(wrap);
  }

  if (game.completed) {
    form.append(emptyMessage('This game is final. Picks are closed.'));
    return;
  }
  if (mine.length) return;

  if (hasQueued) {
    form.append(node('p', 'hint', 'These picks are pending upload. You cannot make or save new picks for this game until they finish uploading.'));
    return;
  }

  if (!gameQuotes.length) {
    form.append(emptyMessage('Odds are not available for this game yet.'));
    return;
  }

  for (const market of ['spread', 'total', 'moneyline']) {
    const row = node('div', 'pick-market');
    row.append(node('span', 'pick-market-label', market));
    const select = node('select');
    select.dataset.market = market;
    const choices = gameQuotes.filter((q) => q.marketType === market);
    for (const quote of choices) {
      const option = node(
        'option',
        '',
        `${quote.side}${quote.lineValue === null ? '' : ` ${lineText(quote.lineValue)}`} (${quote.americanOdds})`
      );
      option.value = String(quote.id);
      select.append(option);
    }
    const preferredSide = previousSides[market];
    const preferred = choices.find((q) => q.side === preferredSide);
    if (preferred) select.value = String(preferred.id);
    row.append(select);

    const stakeSelect = node('select');
    stakeSelect.dataset.stakeMarket = market;
    stakeSelect.setAttribute('aria-label', `${market} wager`);
    for (let amount = 5; amount <= 200; amount += 5) {
      const option = node('option', '', `$${amount}`);
      option.value = String(amount);
      stakeSelect.append(option);
    }
    stakeSelect.value = previousStakes[market] || preferredStakeByMarket[market] || '100';
    row.append(stakeSelect);
    form.append(row);
  }

  const actions = node('div', 'form-actions');
  actions.append(headerButton('save-picks', 'Save picks', 'btn primary'));
  form.append(actions);
}

function renderGameArea(cache) {
  const browser = $('gameBrowser');
  const previousWeekKey = browser?.dataset.weekKey || '';
  const browserScrollTop = browser?.querySelector('.week-game-list')?.scrollTop || 0;

  const previousStakes = {};
  const previousSides = {};
  const existingForm = $('pickForm');
  if (existingForm) {
    for (const select of existingForm.querySelectorAll('select[data-stake-market]')) {
      previousStakes[select.dataset.stakeMarket] = select.value;
      preferredStakeByMarket[select.dataset.stakeMarket] = select.value;
    }
    for (const select of existingForm.querySelectorAll('select[data-market]')) {
      const quote = cache.quotes.find((q) => String(q.id) === select.value);
      if (quote) previousSides[quote.marketType] = quote.side;
    }
  }

  const games = allGames(cache);
  if (!games.length) {
    renderGameBrowser(cache, games);
    return;
  }

  const groups = weekGroups(games);
  const selectedGame = games.find((g) => String(g.espnId) === selectedGameId) || null;
  if (selectedGame) selectedWeekKey = weekKey(selectedGame);

  if (!selectedWeekKey || !groups.some((group) => group.key === selectedWeekKey)) {
    selectedWeekKey = currentWeekKey(groups);
  }
  const activeGroup = groups.find((group) => group.key === selectedWeekKey) || groups[groups.length - 1];
  selectedWeekKey = activeGroup.key;

  if (selectedGame && weekKey(selectedGame) !== activeGroup.key) {
    selectedGameId = '';
  }

  renderGameBrowser(cache, games);
  const gameList = $('gameBrowser')?.querySelector('.week-game-list');
  if (gameList && previousWeekKey && previousWeekKey === selectedWeekKey) {
    gameList.scrollTop = browserScrollTop;
  }

  const game = selectedGameId
    ? games.find((g) => String(g.espnId) === selectedGameId && weekKey(g) === activeGroup.key)
    : null;
  const selectedRow = $('gameBrowser')?.querySelector('.game-row.selected');
  if (!game || !selectedRow) return;

  const form = node('div', 'pick-dropdown');
  form.id = 'pickForm';
  selectedRow.after(form);
  selectedRow.setAttribute('aria-expanded', 'true');

  const gameQuotes = cache.quotes.filter((q) => String(q.gameId) === String(game.espnId));
  renderPickForm(cache, game, gameQuotes, previousStakes, previousSides);
  requestAnimationFrame(() => {
    if (form.isConnected) form.scrollIntoView({ block: 'nearest' });
  });
}

function withCurrentUser(rows, cache, scope, weekContext = null) {
  const out = rows.slice(0, 3);
  const current = cache?.user;
  if (!current) return out;
  const hasCurrent = out.some((row) => Number(row.userId) === Number(current.id));
  if (hasCurrent) return out;
  const currentRow = (cache.board || []).find((row) => {
    if (Number(row.userId) !== Number(current.id) || row.scope !== scope) return false;
    if (scope !== 'week') return true;
    if (!weekContext) return false;
    return (
      Number(row.week) === Number(weekContext.week) &&
      Number(row.seasonYear) === Number(weekContext.seasonYear) &&
      Number(row.seasonTypeCode) === Number(weekContext.seasonTypeCode)
    );
  });
  if (currentRow) out.push(currentRow);
  return out;
}

function leaderboardCells(row, cache, overall) {
  const isCurrent = cache?.user && Number(row.userId) === Number(cache.user.id);
  const name = isCurrent ? `${row.displayName} (You)` : row.displayName;
  return [
    isCurrent ? cell(name, 'current-user-row') : name,
    record(row),
    money(row.avgBetSize),
    overall
      ? cell(balanceMoney(row.currentBalance), (Number(row.currentBalance) || 0) >= (Number(row.startingBalance) || 100000) ? 'positive' : 'negative')
      : cell(signedMoney(row.profit), profitClass(row.profit)),
  ];
}

function renderOverallStandings(cache) {
  const rows = withCurrentUser(
    (cache.board || [])
      .filter((row) => row.scope === 'all_time')
      .sort((a, b) => (Number(b.currentBalance) || 0) - (Number(a.currentBalance) || 0) || (Number(b.profit) || 0) - (Number(a.profit) || 0)),
    cache,
    'all_time'
  );
  const card = node('div', 'highlight-card');
  card.append(node('h3', '', 'Overall'));
  if (!rows.length) {
    card.append(emptyMessage('No standings cached yet.'));
    return card;
  }
  card.append(
    makeTable(
      ['User', 'Wins–Losses', 'Avg Bet', 'Balance'],
      rows.map((row) => leaderboardCells(row, cache, true))
    )
  );
  return card;
}

function renderLeaderboard(cache) {
  const page = node('section', 'leaderboard-page');
  const heading = node('div', 'page-heading');
  heading.append(node('h1', '', 'Leaderboard'));
  const message = cache.user
    ? `Weekly and overall standings from the server snapshot. ${userBalanceLabel(cache)}`
    : 'Cached standings. Sign in to refresh them.';
  heading.append(node('p', '', message));
  page.append(heading);

  const games = allGames(cache);
  const groups = weekGroups(games);
  if (groups.length) {
    if (!selectedWeekKey || !groups.some((group) => group.key === selectedWeekKey)) {
      selectedWeekKey = currentWeekKey(groups);
    }
    const activeGroup = groups.find((group) => group.key === selectedWeekKey) || groups[groups.length - 1];
    selectedWeekKey = activeGroup.key;

    const weekPanel = node('div', 'panel leaderboard-week');
    weekPanel.append(renderWeekStrip(groups, activeGroup.key));
    requestAnimationFrame(centerActiveWeekChip);

    const weekRows = (cache.board || [])
      .filter(
        (row) =>
          row.scope === 'week' &&
          Number(row.seasonYear) === Number(activeGroup.seasonYear) &&
          Number(row.seasonTypeCode) === Number(activeGroup.seasonTypeCode) &&
          Number(row.week) === Number(activeGroup.week)
      )
      .sort((a, b) => b.profit - a.profit);
    const shown = withCurrentUser(weekRows, cache, 'week', activeGroup);
    if (shown.length) {
      weekPanel.append(
        makeTable(
          ['User', 'Wins–Losses', 'Avg Bet', 'Profit'],
          shown.map((row) => leaderboardCells(row, cache, false))
        )
      );
    } else {
      weekPanel.append(emptyMessage('No standings for this week yet.'));
    }
    page.append(weekPanel);
  }

  const overall = node('div', 'panel');
  overall.append(renderOverallStandings(cache));
  page.append(overall);

  return page;
}

let calculatorDialog = null;
let calculatorReturnFocus = null;

function renderOddsCalculator() {
  const wrapper = node('div', 'odds-calculator');

  const calc = node('div', 'odds-calc');
  const oddsField = node('div', 'login-field odds-calc-field');
  oddsField.append(node('span', '', 'Odds'));
  const oddsRow = node('div', 'odds-sign-row');
  const signBtn = node('button', 'btn secondary odds-sign-btn', '+');
  signBtn.type = 'button';
  signBtn.id = 'oddsCalcSign';
  signBtn.setAttribute('aria-label', 'Toggle odds sign');
  signBtn.title = 'Toggle plus/minus';
  const oddsInput = node('input');
  oddsInput.type = 'number';
  oddsInput.min = '100';
  oddsInput.step = '1';
  oddsInput.value = '150';
  oddsInput.placeholder = '150';
  oddsInput.id = 'oddsCalcOdds';
  oddsInput.inputMode = 'numeric';
  oddsRow.append(signBtn, oddsInput);
  oddsField.append(oddsRow);

  const wagerField = node('label', 'login-field odds-calc-field');
  wagerField.append(node('span', '', 'Wager amount ($)'));
  const wagerInput = node('input');
  wagerInput.type = 'number';
  wagerInput.min = '0';
  wagerInput.step = 'any';
  wagerInput.value = '100';
  wagerInput.placeholder = '100';
  wagerInput.id = 'oddsCalcWager';
  wagerInput.inputMode = 'decimal';
  wagerField.append(wagerInput);
  calc.append(oddsField, wagerField);

  const results = node('div', 'odds-calc-results');
  const makeResult = (label, valueText, valueClass = '') => {
    const box = node('div', 'odds-calc-result');
    box.append(node('span', 'label', label));
    box.append(node('div', `value ${valueClass}`.trim(), valueText));
    return box;
  };
  const profitBox = makeResult('Profit if win', '$ 150.00', 'positive');
  const payoutBox = makeResult('Total payout if win', '$ 250.00');
  const loseBox = makeResult('If pick loses', '-$ 100.00 (stake lost)', 'negative');
  const pushBox = makeResult('If push', '$ 100.00 returned');
  results.append(profitBox, payoutBox, loseBox, pushBox);

  const note = node('p', 'odds-calc-note', 'Positive odds show profit on a $100 wager; negative odds show the wager needed to profit $100.');

  const update = () => {
    const sign = signBtn.textContent.trim() === '-' ? -1 : 1;
    const magnitude = Math.abs(Number(oddsInput.value));
    const odds = sign * magnitude;
    const wager = Number(wagerInput.value);
    const profit = calcProfit(odds, wager);
    const profitValue = profitBox.querySelector('.value');
    const payoutValue = payoutBox.querySelector('.value');
    const loseValue = loseBox.querySelector('.value');
    const pushValue = pushBox.querySelector('.value');

    if (profit === null) {
      profitValue.textContent = '—';
      profitValue.className = 'value';
      payoutValue.textContent = '—';
      loseValue.textContent = '—';
      loseValue.className = 'value';
      pushValue.textContent = '—';
      return;
    }

    profitValue.textContent = `$ ${money(profit)}`;
    profitValue.className = 'value positive';
    payoutValue.textContent = `$ ${money(wager + profit)}`;
    loseValue.textContent = `-$ ${money(wager)} (stake lost)`;
    loseValue.className = 'value negative';
    pushValue.textContent = `$ ${money(wager)} returned`;
  };

  const blockBadKeys = (event) => {
    if (['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault();
  };

  signBtn.addEventListener('click', () => {
    signBtn.textContent = signBtn.textContent.trim() === '+' ? '-' : '+';
    update();
  });
  oddsInput.addEventListener('keydown', blockBadKeys);
  oddsInput.addEventListener('input', () => {
    oddsInput.value = oddsInput.value.replace(/[^0-9]/g, '');
    update();
  });
  wagerInput.addEventListener('keydown', blockBadKeys);
  wagerInput.addEventListener('input', () => {
    wagerInput.value = wagerInput.value.replace(/[^0-9.]/g, '');
    const parts = wagerInput.value.split('.');
    if (parts.length > 2) wagerInput.value = parts[0] + '.' + parts.slice(1).join('');
    if (wagerInput.value.startsWith('.')) wagerInput.value = '0' + wagerInput.value;
    update();
  });
  update();

  wrapper.append(calc, results, note);
  return wrapper;
}

function trapCalculatorFocus(event) {
  if (event.key !== 'Tab' || !calculatorDialog) return;
  const focusables = [...calculatorDialog.querySelectorAll('button, [href], input, select, textarea')]
    .filter((element) => !element.disabled && element.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function ensureCalculatorDialog() {
  if (calculatorDialog) return calculatorDialog;

  const backdrop = node('div', 'modal-backdrop');
  backdrop.hidden = true;

  const dialog = node('div', 'modal');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'calculatorTitle');

  const head = node('div', 'modal-head');
  const title = node('h2', '', 'Odds & payout calculator');
  title.id = 'calculatorTitle';
  const close = headerButton('close-calculator', '\u00d7', 'modal-close');
  close.setAttribute('aria-label', 'Close calculator');
  head.append(title, close);

  const body = node('div', 'modal-body');
  body.append(node('p', 'odds-calc-intro', 'Enter odds and a wager to calculate profit and total payout.'));
  body.append(renderOddsCalculator());

  dialog.append(head, body);
  dialog.addEventListener('keydown', trapCalculatorFocus);
  backdrop.append(dialog);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeCalculator();
  });

  document.body.append(backdrop);
  calculatorDialog = backdrop;
  return backdrop;
}

function openCalculator(trigger = null) {
  closeHelp();
  const modal = ensureCalculatorDialog();
  calculatorReturnFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
  modal.hidden = false;
  document.body.classList.add('modal-open');
  const oddsInput = modal.querySelector('#oddsCalcOdds');
  if (oddsInput) {
    oddsInput.focus();
    if (typeof oddsInput.select === 'function') oddsInput.select();
  }
}

function closeCalculator() {
  if (!calculatorDialog || calculatorDialog.hidden) return;
  calculatorDialog.hidden = true;
  document.body.classList.remove('modal-open');
  const target = calculatorReturnFocus && calculatorReturnFocus.isConnected
    ? calculatorReturnFocus
    : document.querySelector('button[data-action="calculator"]');
  calculatorReturnFocus = null;
  if (target && typeof target.focus === 'function') target.focus();
}

let helpDialog = null;
let helpReturnFocus = null;

function trapHelpFocus(event) {
  if (event.key !== 'Tab' || !helpDialog) return;
  const focusables = [...helpDialog.querySelectorAll('button, [href], input, select, textarea')]
    .filter((element) => !element.disabled && element.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function ensureHelpDialog() {
  if (helpDialog) return helpDialog;

  const backdrop = node('div', 'modal-backdrop');
  backdrop.hidden = true;

  const dialog = node('div', 'modal help-modal');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'helpTitle');

  const head = node('div', 'modal-head');
  const title = node('h2', '', 'How picks work');
  title.id = 'helpTitle';
  const close = headerButton('close-help', '×', 'modal-close');
  close.setAttribute('aria-label', 'Close help');
  head.append(title, close);

  const body = node('div', 'modal-body help-copy');
  body.append(
    node(
      'p',
      '',
      'Each NFL game has three picks. The spread is a point handicap: the favorite has to win by more than the line, or the underdog has to lose by less than it. The total is whether both teams’ combined score will be over or under a number. The moneyline is simply picking the team you think will win outright.'
    )
  );
  body.append(
    node(
      'p',
      '',
      'The odds beside each choice (like -110 or +150) are prices that determine how much a winning pick pays, and they come from ESPN’s public odds feed.'
    )
  );
  body.append(
    node(
      'p',
      '',
      'Start with a week at the top of the picks page and work down its games, choosing a spread, total, and moneyline for each one. Save picks is final: once saved, picks are locked in and cannot be changed later.'
    )
  );
  body.append(
    node(
      'p',
      '',
      'You can switch to any other week at any time, and the leaderboard shows how everyone is doing week by week and overall.'
    )
  );

  dialog.append(head, body);
  dialog.addEventListener('keydown', trapHelpFocus);
  backdrop.append(dialog);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeHelp();
  });

  document.body.append(backdrop);
  helpDialog = backdrop;
  return backdrop;
}

function openHelp(trigger = null) {
  closeCalculator();
  const modal = ensureHelpDialog();
  helpReturnFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
  modal.hidden = false;
  document.body.classList.add('modal-open');
  modal.querySelector('button[data-action="close-help"]')?.focus();
}

function closeHelp() {
  if (!helpDialog || helpDialog.hidden) return;
  helpDialog.hidden = true;
  document.body.classList.remove('modal-open');
  const target = helpReturnFocus && helpReturnFocus.isConnected
    ? helpReturnFocus
    : document.querySelector('button[data-action="open-help"]');
  helpReturnFocus = null;
  if (target && typeof target.focus === 'function') target.focus();
}

function isProtectedPath(path = routePathFromLocation()) {
  return path === '/picks' || path === '/leaderboard';
}

function hasActiveSession() {
  return Boolean(currentUserId || (currentCache && currentCache.user));
}

function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTimer() {
  clearIdleTimer();
  const path = routePathFromLocation();
  if (!isProtectedPath(path) || !hasActiveSession()) return;

  const remaining = IDLE_TIMEOUT_MS - (Date.now() - lastActivityAt);
  if (remaining <= 0) {
    if (!idleLogoutInFlight) {
      idleLogoutInFlight = true;
      void logOut('Signed out after 30 minutes of inactivity.').finally(() => {
        idleLogoutInFlight = false;
      });
    }
    return;
  }

  idleTimer = setTimeout(() => {
    scheduleIdleTimer();
  }, Math.min(remaining, 60 * 1000));
}

function markUserActivity() {
  const now = Date.now();
  if (now - lastActivityAt < 5000) return;
  lastActivityAt = now;
  if (isProtectedPath() && hasActiveSession()) scheduleIdleTimer();
}

function navigate(path, replace = false) {
  const url = appPath(path);
  if (replace) history.replaceState({}, '', url);
  else history.pushState({}, '', url);
  renderRoute().catch((error) => setStatus(error.message, true));
}

async function renderRoute() {
  const path = routePathFromLocation();
  if (!['/login', '/picks', '/leaderboard'].includes(path)) {
    navigate('/login', true);
    return;
  }

  const cache = await loadCache();
  if ((path === '/picks' || path === '/leaderboard') && !cache.user) {
    navigate('/login', true);
    return;
  }

  if (path === '/login' || !cache.user) clearIdleTimer();
  else scheduleIdleTimer();

  renderHeader(cache, path);
  const page = $('page');
  page.replaceChildren();
  if (path === '/login') {
    page.append(renderLogin(cache));
  } else if (path === '/picks') {
    page.append(renderPicks(cache));
    renderGameArea(cache);
  } else {
    page.append(renderLeaderboard(cache));
  }
}

function dataUrlToBlob(base64, mimeType = 'image/png') {
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

async function loadStaticTeamLogos() {
  const manifestUrl = new URL('logos/manifest.json', document.baseURI).href;
  const response = await fetch(manifestUrl, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Logo manifest unavailable (${response.status})`);
  const manifest = await response.json();
  const entries = Array.isArray(manifest.logos) ? manifest.logos : [];
  const results = await Promise.allSettled(
    entries.map(async (entry) => {
      const url = new URL(entry.file, manifestUrl).href;
      const image = await fetch(url);
      if (!image.ok) throw new Error(`${entry.file}: HTTP ${image.status}`);
      const blob = await image.blob();
      return {
        espnId: String(entry.espnId),
        abbreviation: entry.abbreviation || '',
        fullName: entry.fullName || '',
        mimeType: entry.mimeType || blob.type || 'image/png',
        blob,
      };
    })
  );
  return results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value);
}

async function ensureTeamLogosCached(force = false) {
  const existing = await window.NFL_IDB.getTeamLogos();
  if (!force && existing.length >= 32) return existing.length;

  let logos = [];
  try {
    logos = await loadStaticTeamLogos();
  } catch (error) {
    console.warn('Static team logos unavailable; falling back to the API', error);
  }

  if (logos.length < 32) {
    const payload = await fetchJsonWithWake(apiUrl('/api/team-logos'), {}, { retries: 6, delayMs: 2000 });
    const byId = new Map(logos.map((logo) => [String(logo.espnId), logo]));
    for (const logo of payload.logos || []) {
      const id = String(logo.espnId);
      if (byId.has(id)) continue;
      byId.set(id, {
        espnId: logo.espnId,
        abbreviation: logo.abbreviation,
        fullName: logo.fullName,
        mimeType: logo.mimeType || 'image/png',
        blob: dataUrlToBlob(logo.imageBase64, logo.mimeType || 'image/png'),
      });
    }
    logos = [...byId.values()];
  }

  if (logos.length) await window.NFL_IDB.putTeamLogos(logos);
  return logos.length;
}

async function bootstrap(userId = currentUserId) {
  const payload = await fetchJsonWithWake(apiUrl(`/api/me/bootstrap?userId=${encodeURIComponent(userId)}`), {}, { retries: 6, delayMs: 2000 });
  await window.NFL_IDB.replaceAll(payload);
  await loadCache();
  return payload;
}

async function clearStaleUser() {
  const cache = await loadCache();
  const exists = cache.user && cache.users.some((user) => Number(user.id) === Number(cache.user.id));
  if (cache.user && !exists) {
    await window.NFL_IDB.clearUserScope();
    currentUserId = null;
    return loadCache();
  }
  return cache;
}

async function applySnapshot(payload) {
  const sessionRows = await window.NFL_IDB.getAll('currentUser');
  const sessionUser = sessionRows[0] || null;

  await window.NFL_IDB.replaceAll(payload);

  if (sessionUser) {
    const freshUser = (payload.users || []).find(
      (user) => Number(user.id) === Number(sessionUser.id)
    );
    if (freshUser) {
      await window.NFL_IDB.setCurrentUser(freshUser);
      currentUserId = Number(freshUser.id);
    } else {
      await window.NFL_IDB.setCurrentUser(null);
      currentUserId = null;
    }
  }

  await clearStaleUser();
}

async function syncNow(options = {}) {
  const userId = options.userId || currentUserId;
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
  const meta = await window.NFL_IDB.getSyncMeta();
  const cache = await loadCache();
  const needsSnapshot =
    Boolean(options.forceSnapshot) ||
    !meta ||
    Number(meta.schemaVersion || 1) < window.NFL_IDB.DB_VERSION ||
    (cache.games.length > 0 && cache.teams.length === 0);

  if (needsSnapshot) {
    const path = userId
      ? `/api/me/bootstrap?userId=${encodeURIComponent(userId)}`
      : '/api/bootstrap';
    const payload = await fetchJsonWithWake(apiUrl(path), {}, {
      retries: 10,
      delayMs: 2500,
      timeoutMs: 20000,
      label: 'Syncing picks',
      onStatus,
    });
    await applySnapshot(payload);
    return payload;
  }

  let since = Number(meta.revision) || 0;
  let payload = null;
  try {
    for (let page = 0; page < 20; page += 1) {
      const qs = new URLSearchParams({ since: String(since) });
      if (userId) qs.set('userId', String(userId));
      payload = await fetchJsonWithWake(apiUrl(`/api/changes?${qs.toString()}`), {}, {
        retries: 8,
        delayMs: 2500,
        timeoutMs: 20000,
        label: 'Syncing picks',
        onStatus,
      });
      if (payload.forceSnapshot) {
        await applySnapshot(payload);
      } else {
        await window.NFL_IDB.applyChanges(payload);
      }
      since = Number(payload.revision) || since;
      if (payload.forceSnapshot || !payload.hasMore) break;
    }
  } catch (error) {
    if (userId) {
      if (onStatus) onStatus('Sync failed, retrying with a full snapshot…');
      const snapshot = await fetchJsonWithWake(apiUrl(`/api/me/bootstrap?userId=${encodeURIComponent(userId)}`), {}, {
        retries: 10,
        delayMs: 2500,
        timeoutMs: 20000,
        label: 'Loading full picks snapshot',
        onStatus,
      });
      await applySnapshot(snapshot);
      return snapshot;
    }
    throw error;
  }
  await clearStaleUser();
  return payload;
}

function showSignup(prefillIdentifier = '', noteText = '') {
  const panel = $('signupPanel');
  if (!panel) return;
  panel.hidden = false;

  const signupPhone = $('signupPhone');
  const signupName = $('signupName');
  const loginInput = $('loginInput');
  const note = $('signupNote');
  const prefill = String(prefillIdentifier || (loginInput ? loginInput.value : '')).trim();

  if (note) note.textContent = noteText || 'Phone number and display name must both be unique.';
  if (prefill && looksLikePhone(prefill) && signupPhone) signupPhone.value = prefill;
  if (prefill && !looksLikePhone(prefill) && signupName) signupName.value = prefill;
  if (prefill && looksLikePhone(prefill)) {
    if (signupName) signupName.focus();
  } else if (signupPhone) {
    signupPhone.focus();
  }
}

function hideSignup() {
  const panel = $('signupPanel');
  if (panel) panel.hidden = true;
}

async function signUp() {
  const phoneNumber = $('signupPhone') ? $('signupPhone').value.trim() : '';
  const displayName = $('signupName') ? $('signupName').value.trim() : '';
  if (!phoneNumber || !displayName) {
    setStatus('Enter a phone number and display name', true);
    return;
  }
  resetLoginTimings();
  setStatus('Creating account…');
  const run = beginTaskRun('Creating account');
  run.group('account', 'Account');
  run.task('account', 'create', 'Create your account', 'active', displayName);
  try {
    const user = await fetchJsonWithWake(
      apiUrl('/api/users'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber, displayName }),
      },
      {
        retries: 4,
        delayMs: 2000,
        timeoutMs: 15000,
        label: 'Signup',
        onStatus: (msg) => {
          setStatus(msg);
          run.detail('account', 'create', msg);
        },
      }
    );
    if (!user || !user.id) throw new Error('Signup failed: unexpected response from API.');
    logLoginTiming('account-created');
    run.task('account', 'create', 'Create your account', 'done', user.displayName);
    hideSignup();
    lastLoginIdentifier = user.displayName || user.phoneNumber || phoneNumber;
    await beginSession(user, { verifyAccount: true, run });
  } catch (error) {
    const message = (error && error.message) || 'Signup failed';
    run.failActive(message);
    run.fail(message);
    setStatus(message, true);
  }
}

async function verifyAccountUniqueness(user, run = null) {
  return fetchJsonWithWake(
    apiUrl('/api/users/scrub'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user.id }),
    },
    {
      retries: 4,
      delayMs: 2000,
      timeoutMs: 15000,
      label: 'Verifying account',
      onStatus: (msg) => {
        if (currentUserId === Number(user.id)) setStatus(msg);
        if (run) run.detail('account', 'verify', msg);
      },
    }
  );
}

async function revertSignup(user, message) {
  await window.NFL_IDB.clearUserScope();
  if (currentUserId === Number(user.id)) currentUserId = null;
  lastActivityAt = Date.now();
  await loadCache();
  navigate('/login', true);
  setStatus(
    `Signup reverted: ${message} Sign in with your existing phone number or display name, or create an account with a different one.`,
    true
  );
}

async function beginSession(user, options = {}) {
  const run = options.run || beginTaskRun(`Signing in as ${user.displayName}`);
  run.group('account', 'Account');
  run.task('account', 'session', 'Start your session', 'active');
  await window.NFL_IDB.setCurrentUser(user);
  currentUserId = Number(user.id);
  lastLoginIdentifier = user.displayName || user.phoneNumber || lastLoginIdentifier;
  rememberLoginIdentifier(lastLoginIdentifier);
  lastActivityAt = Date.now();
  selectedWeekKey = '';
  selectedGameId = '';
  await loadCache();
  navigate('/picks');
  logLoginTiming('session-started');
  run.task('account', 'session', 'Start your session', 'done');
  setStatus(
    options.verifyAccount
      ? `Signed in as ${user.displayName}. Verifying account…`
      : `Signed in as ${user.displayName}. Syncing your picks…`
  );

  void (async () => {
    const isCurrent = () => currentUserId === Number(user.id);

    // Scrub runs first after signup so a duplicate phone/display can
    // revert the account before any picks are downloaded or refreshed.
    if (options.verifyAccount) {
      run.task('account', 'verify', 'Verify phone and name are unique', 'active');
      try {
        await verifyAccountUniqueness(user, run);
        run.task('account', 'verify', 'Verify phone and name are unique', 'done');
      } catch (error) {
        const message = (error && error.message) || 'Could not verify uniqueness';
        run.task('account', 'verify', 'Verify phone and name are unique', 'error', message);
        if (Number(error && error.status) === 409) {
          run.fail('Signup reverted: phone number or display name already in use.');
          await revertSignup(user, message);
          return;
        }
        console.warn('Account verification failed', error);
        if (isCurrent()) {
          setStatus(`Signed in as ${user.displayName}. Could not verify uniqueness yet (${message}).`);
        }
      }
    }

    if (!isCurrent()) return;
    await runPostLoginWork(user, run);
  })();
}

async function runPostLoginWork(user, run = beginTaskRun(`Signed in as ${user.displayName}`)) {
  const isCurrent = () => currentUserId === Number(user.id);
  run.group('picks', 'Your picks');
  run.group('pending', 'Pending picks');

  try {
    run.task('picks', 'sync', 'Sync your picks', 'active');
    await syncNow({
      userId: user.id,
      forceSnapshot: true,
      onStatus: (msg) => {
        if (isCurrent()) setStatus(msg);
        run.detail('picks', 'sync', msg);
      },
    });
    run.task('picks', 'sync', 'Sync your picks', 'done');
    logLoginTiming('snapshot-synced');
    await loadCache();
    await renderRoute();

    if (isCurrent()) {
      const pendingCount = queuedCountForUser(user.id);
      if (pendingCount > 0) {
        const pendingLabel = `Upload ${pendingCount} pending pick${pendingCount === 1 ? '' : 's'}`;
        run.task('pending', 'upload', pendingLabel, 'active');
        setStatus(`Signed in as ${user.displayName}. ${pendingCount} pending pick${pendingCount === 1 ? '' : 's'} uploading in background…`);
        void flushQueuedPicks({ reason: 'boot-resume' })
          .then((result) => {
            logLoginTiming('pending-upload-done', { uploaded: result?.uploaded || 0 });
            run.task('pending', 'upload', pendingLabel, 'done', result && result.uploaded ? `${result.uploaded} uploaded` : 'Nothing uploaded');
            if (!isCurrent()) return;
            if (result && result.uploaded > 0) setStatus(`Signed in as ${user.displayName}. Uploaded ${result.uploaded} pending picks.`);
          })
          .catch((error) => {
            logLoginTiming('pending-upload-failed', { error: error.message });
            run.task('pending', 'upload', pendingLabel, 'error', error.message);
            if (!isCurrent()) return;
            const retryable = error.retryable !== false;
            setStatus(
              retryable
                ? `Signed in as ${user.displayName}. Pending picks upload failed: ${error.message}. Will retry.`
                : `Signed in as ${user.displayName}. ${error.message}`,
              true
            );
            if (retryable) scheduleQueuedFlushRetry('boot-resume-retry');
          });
      } else {
        run.task('pending', 'upload', 'No pending picks', 'skipped');
        setStatus(`Signed in as ${user.displayName}. Refreshing scores in background…`);
      }
    }

    logLoginTiming('post-login-total');
    run.finish(`Signed in as ${user.displayName}.`);
    if (isCurrent()) void refreshInBackground(user);
  } catch (syncError) {
    run.task('picks', 'sync', 'Sync your picks', 'error', syncError.message);
    run.finish(`Signed in as ${user.displayName}, but syncing picks failed.`);
    console.warn('Post-login sync failed', syncError);
    if (isCurrent()) {
      setStatus(`Signed in as ${user.displayName}, but syncing picks failed: ${syncError.message}. Pull to refresh or try Refresh.`, true);
    }
  }
}

async function refreshInBackground(user) {
  if (backgroundRefreshInFlight) return;
  backgroundRefreshInFlight = true;
  const run = beginTaskRun('Refreshing scores');
  run.group('scores', 'Scores & odds');
  const isCurrent = () => currentUserId === Number(user.id);

  try {
    logLoginTiming('background-refresh-start');
    run.task('scores', 'refresh', 'Refresh scores and odds', 'active');
    const payload = await refreshFromServer('current');
    const skipped = Boolean(payload?.skipped);
    logLoginTiming('background-refresh-done', {
      serverTimings: payload?.timings || null,
      skipped,
    });
    run.task('scores', 'refresh', 'Refresh scores and odds', 'done', skipped ? 'Skipped: refreshed recently' : '');
    if (!isCurrent()) return;

    run.task('scores', 'sync', 'Sync refreshed picks', 'active');
    await syncNow({ userId: user.id });
    logLoginTiming('background-refresh-synced');
    run.task('scores', 'sync', 'Sync refreshed picks', 'done');
    await loadCache();
    if (!isCurrent()) return;
    await renderRoute();

    const queued = skipped ? 0 : Number(payload?.enrichmentQueued || 0);
    if (queued > 0) {
      run.task('scores', 'odds', 'Queue missing odds', 'done', `${queued} game${queued === 1 ? '' : 's'} in background`);
      scheduleBackgroundSync();
    }

    if (!(await window.NFL_IDB.hasTeamLogos())) {
      run.group('logos', 'Team logos');
      run.task('logos', 'cache', 'Cache team logos', 'active');
      try {
        await ensureTeamLogosCached();
        await loadCache();
        run.task('logos', 'cache', 'Cache team logos', 'done');
        if (isCurrent()) await renderRoute();
      } catch (logoError) {
        run.task('logos', 'cache', 'Cache team logos', 'error', logoError.message);
        console.warn('Could not cache team logos after login', logoError);
      }
    }

    const doneMessage = skipped
      ? 'Scores were refreshed recently.'
      : queued
        ? 'Scores updated; filling missing odds in background.'
        : 'Scores are up to date.';
    run.finish(doneMessage);
    if (isCurrent()) setStatus(doneMessage);
  } catch (error) {
    run.failActive(error.message);
    run.fail('Scores refresh failed; it will retry next time.');
    console.warn('Background score refresh failed', error);
    if (isCurrent()) {
      setStatus(`Signed in as ${user.displayName}. Scores refresh failed; you can retry with Refresh.`, true);
    }
  } finally {
    backgroundRefreshInFlight = false;
  }
}

async function signIn(identifier, promptSignupOnMissing = false) {
  const value = String(identifier || '').trim();
  if (!value) {
    setStatus('Enter a phone number or display name', true);
    return;
  }
  lastLoginIdentifier = value;
  resetLoginTimings();
  setStatus('Signing in…');
  const run = beginTaskRun('Signing in');
  run.group('account', 'Account');
  run.task('account', 'find', 'Find your account', 'active', value);
  try {
    const user = await fetchJsonWithWake(
      apiUrl('/api/login'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: value }),
      },
      {
        retries: 6,
        delayMs: 2000,
        timeoutMs: 15000,
        label: 'Login',
        onStatus: (msg) => {
          setStatus(msg);
          run.detail('account', 'find', msg);
        },
      }
    );
    if (!user || !user.id) throw new Error('Login failed: unexpected response from API.');
    logLoginTiming('login-api');
    run.task('account', 'find', 'Find your account', 'done', user.displayName);
    await beginSession(user, { verifyAccount: false, run });
  } catch (error) {
    const message = String((error && error.message) || error || 'Login failed');
    if (promptSignupOnMissing && /No user with that phone number or display name/i.test(message)) {
      run.task('account', 'find', 'Find your account', 'skipped', 'No match; signup opened');
      run.finish('No matching account; signup opened.');
      setStatus('');
      showSignup(value, 'No matching user. Create an account with a phone number and display name.');
      return;
    }
    run.failActive(message);
    run.fail(message);
    setStatus(message, true);
  }
}

function collectPickFormSelections(form, gameId) {
  return ['spread', 'total', 'moneyline'].map((market) => {
    const select = form.querySelector(`select[data-market="${market}"]`);
    const stakeSelect = form.querySelector(`select[data-stake-market="${market}"]`);
    const quoteId = Number(select ? select.value : NaN);
    const quote = currentCache.quotes.find((q) => q.id === quoteId && String(q.gameId) === String(gameId));
    if (!quote) throw new Error(`Missing ${market} quote for this game`);
    const stakeAmount = Number(stakeSelect ? stakeSelect.value : NaN);
    if (!Number.isFinite(stakeAmount) || stakeAmount <= 0 || stakeAmount % 5 !== 0) {
      throw new Error(`Choose a wager in $5 increments for ${market}`);
    }
    return {
      marketType: market,
      side: quote.side,
      oddsQuoteId: quote.id,
      stakeAmount,
      lineValueAtPick: quote.lineValue,
      americanOddsAtPick: quote.americanOdds,
    };
  });
}

function gameHasServerPicks(cache, gameId, userId) {
  return cache.picks.some((pick) => String(pick.gameId) === String(gameId) && Number(pick.userId) === Number(userId));
}

function isGamePickableForWeek(game, now = Date.now()) {
  if (game.completed) return false;
  const kickoff = Date.parse(game.kickoffAt);
  // If kickoff is invalid, keep it pickable unless completed.
  if (Number.isFinite(kickoff) && kickoff <= now) return false;
  return true;
}

function clearQueuedFlushRetry() {
  if (queuedFlushRetryTimer) {
    clearTimeout(queuedFlushRetryTimer);
    queuedFlushRetryTimer = null;
  }
}

function scheduleQueuedFlushRetry(reason = 'retry') {
  if (queuedFlushRetryTimer) return;
  queuedFlushRetryTimer = setTimeout(async () => {
    queuedFlushRetryTimer = null;
    try {
      const cache = currentCache || await loadCache();
      if (!cache.user) return;
      if (queuedCountForUser(cache.user.id) === 0) return;
      const result = await flushQueuedPicks({ reason });
      if (result && result.uploaded > 0) {
        setStatus(`Uploaded ${result.uploaded} pending picks in background.`);
      }
    } catch (error) {
      console.warn('Queued picks retry failed', error);
    }
  }, 15000);
}

async function flushQueuedPicks(options = {}) {
  if (flushInFlight) return flushInFlight;

  const reason = options.reason || 'manual';
  const requestedWeekKey = options.weekKey || null;

  flushInFlight = (async () => {
    const cache = currentCache || await loadCache();
    const user = cache.user;
    if (!user) return { uploaded: 0, skipped: 'no-user' };

    const queuedRows = queuedRowsForUser(user.id);
    if (!queuedRows.length) return { uploaded: 0, skipped: 'empty' };

    const groups = new Map();
    for (const row of queuedRows) {
      if (requestedWeekKey && row.weekKey !== requestedWeekKey) continue;
      const groupKey = row.weekKey || 'unknown';
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(row);
    }

    const groupEntries = [...groups.entries()];
    if (!groupEntries.length) return { uploaded: 0, skipped: 'no-matching-week' };

    let uploadedGames = 0;
    const uploadedGameIds = [];
    const errors = [];
    let needsConflictSync = false;

    for (const [weekKey, rows] of groupEntries) {
      const items = rows.map((row) => ({
        gameId: row.gameId,
        picks: (row.picks || []).map((pick) => ({
          marketType: pick.marketType,
          side: pick.side,
          oddsQuoteId: pick.oddsQuoteId,
          stakeAmount: pick.stakeAmount,
        })),
      }));

      try {
        const label = weekKey === 'unknown' ? 'Uploading pending picks' : `Uploading pending picks for week ${weekKey.split(':').pop()}`;
        setStatus(`${label}…`);
        const payload = await fetchJsonWithWake(
          apiUrl('/api/picks/batch'),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: user.id, items }),
          },
          {
            retries: 6,
            delayMs: 2500,
            timeoutMs: 20000,
            label,
            onStatus: (msg) => setStatus(msg),
          }
        );

        await window.NFL_IDB.applyChanges({
          changes: (payload.picks || []).map((row) => ({ store: 'picks', row })),
          leaderboard: payload.leaderboard,
          revision: payload.revision,
          syncedAt: new Date().toISOString(),
        });

        const keysToDelete = rows.map((row) => row.key);
        await window.NFL_IDB.deleteQueuedPicks(keysToDelete);
        for (const key of keysToDelete) queuedPicksByGame.delete(key);

        const savedGameIds = Array.isArray(payload.gameIds) && payload.gameIds.length
          ? payload.gameIds.map(String)
          : rows.map((row) => String(row.gameId));
        const savedGames = Number.isFinite(Number(payload.savedGames))
          ? Number(payload.savedGames)
          : savedGameIds.length;
        uploadedGames += savedGames;
        uploadedGameIds.push(...savedGameIds);
      } catch (error) {
        // The server returns 409 only when it already holds genuinely different
        // picks for a game. Matching "already saved" replays now return 200.
        const existingGameIds = error && error.payload && Array.isArray(error.payload.existingGameIds)
          ? error.payload.existingGameIds.map(String)
          : [];
        const conflictingGameIds = error && error.payload && Array.isArray(error.payload.conflictingGameIds)
          ? error.payload.conflictingGameIds.map(String)
          : existingGameIds;
        if (error && Number(error.status) === 409 && existingGameIds.length) {
          const existingKeys = existingGameIds
            .map((gameId) => pickQueueKey(user.id, gameId))
            .filter((key) => queuedPicksByGame.has(key));
          if (existingKeys.length) {
            await window.NFL_IDB.deleteQueuedPicks(existingKeys);
            for (const key of existingKeys) queuedPicksByGame.delete(key);
          }
          needsConflictSync = true;
          errors.push({
            weekKey,
            conflict: true,
            message: `The server already has different picks for ${conflictingGameIds.length} game${conflictingGameIds.length === 1 ? '' : 's'}. Showing the picks saved on the server.`,
          });
          continue;
        }
        errors.push({ weekKey, message: (error && error.message) || String(error) });
      }
    }

    if (needsConflictSync) {
      try {
        await syncNow({ userId: user.id, forceSnapshot: true });
      } catch (syncError) {
        console.warn('Could not sync saved picks after upload conflict', syncError);
      }
    }

    if (uploadedGameIds.length || needsConflictSync) {
      await loadCache();
      await renderRoute();
    }

    if (errors.length) {
      const first = errors[0];
      const suffix = errors.length > 1 ? ` (+${errors.length - 1} more)` : '';
      const err = new Error(`Pending picks upload failed for ${first.weekKey}: ${first.message}${suffix}`);
      err.uploadErrors = errors;
      err.uploaded = uploadedGames;
      err.uploadedGameIds = uploadedGameIds;
      err.conflict = errors.some((item) => item.conflict);
      err.retryable = errors.some((item) => !item.conflict) || queuedCountForUser(user.id) > 0;
      throw err;
    }

    return { uploaded: uploadedGames, gameIds: uploadedGameIds, reason };
  })();

  try {
    return await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}

async function maybeFlushCompletedWeek(game, run = null) {
  if (!game || !currentCache || !currentCache.user) return false;
  const userId = currentCache.user.id;
  const targetWeekKey = weekKeyFromGame(game);
  const queuedRows = queuedRowsForUser(userId).filter((row) => row.weekKey === targetWeekKey);
  if (!queuedRows.length) return false;

  const weekGames = currentCache.games.filter((g) => weekKeyFromGame(g) === targetWeekKey);
  const pickableGames = weekGames.filter((g) => isGamePickableForWeek(g));
  if (!pickableGames.length) return false;

  const allCovered = pickableGames.every((g) => {
    const gameId = String(g.espnId);
    return gameHasServerPicks(currentCache, gameId, userId) || queuedPicksByGame.has(pickQueueKey(userId, gameId));
  });
  if (!allCovered) return false;

  if (run) {
    run.group('upload', 'Upload');
    run.task('upload', 'week', `Upload week ${game.week} picks`, 'active');
  }
  setStatus(`All pickable games for week ${game.week} are selected. Uploading pending picks in background…`);
  void flushQueuedPicks({ reason: 'week-complete', weekKey: targetWeekKey })
    .then((result) => {
      if (run) run.task('upload', 'week', `Upload week ${game.week} picks`, 'done', result && result.uploaded ? `${result.uploaded} uploaded` : 'Nothing uploaded');
      if (result && result.uploaded > 0) {
        setStatus(`Uploaded ${result.uploaded} pending picks for week ${game.week}.`);
        clearQueuedFlushRetry();
      }
    })
    .catch((error) => {
      if (run) run.task('upload', 'week', `Upload week ${game.week} picks`, 'error', error.message);
      if (error.retryable === false) {
        setStatus(`Picks for week ${game.week}: ${error.message}`, true);
        return;
      }
      setStatus(`Background upload failed for week ${game.week}: ${error.message}. Picks are saved locally and will retry.`, true);
      scheduleQueuedFlushRetry('week-complete-retry');
    });
  return true;
}

async function savePicks() {
  const form = $('pickForm');
  if (!form || !selectedGameId) {
    setStatus('Choose a game first', true);
    return;
  }
  const run = beginTaskRun('Saving picks');
  run.group('picks', 'Your picks');
  run.task('picks', 'save', 'Save picks locally', 'active');
  try {
    if (!currentCache || !currentCache.user) throw new Error('Sign in to save picks.');
    const user = currentCache.user;
    const game = currentCache.games.find((g) => String(g.espnId) === String(selectedGameId));
    if (!game) throw new Error('Selected game not found in cache');
    if (game.completed) throw new Error('This game is final. Picks are closed.');
    if (gameHasServerPicks(currentCache, game.espnId, user.id)) {
      throw new Error('Picks already exist for this user and game.');
    }
    const key = pickQueueKey(user.id, game.espnId);
    if (queuedPicksByGame.has(key)) {
      throw new Error('Picks for this game are pending upload. Wait for the upload to finish before making new picks.');
    }

    const picks = collectPickFormSelections(form, selectedGameId);
    const existing = queuedPicksByGame.get(key);
    const record = {
      key,
      userId: Number(user.id),
      phoneNumber: user.phoneNumber,
      gameId: String(game.espnId),
      seasonYear: Number(game.seasonYear),
      seasonTypeCode: Number(game.seasonTypeCode),
      week: Number(game.week),
      weekKey: weekKeyFromGame(game),
      picks,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await window.NFL_IDB.putQueuedPick(record);
    queuedPicksByGame.set(key, record);
    run.task('picks', 'save', 'Save picks locally', 'done', game.shortName || game.name);
    await loadCache();
    await renderRoute();

    const queuedCount = queuedCountForUser(user.id);
    run.task('picks', 'queue', `${queuedCount} pending game${queuedCount === 1 ? '' : 's'} queued`, 'done');
    setStatus(`Saved picks locally for ${game.shortName || game.name}. ${queuedCount} pending game${queuedCount === 1 ? '' : 's'} will upload on timeout, week change, refresh, or when the week is fully picked.`);

    void maybeFlushCompletedWeek(game, run);
    run.finish('Picks saved locally.');
  } catch (error) {
    run.failActive(error.message);
    run.fail(error.message);
    setStatus(error.message, true);
  }
}

async function refreshFromServer(mode = 'current', options = {}) {
  const payload = await fetchJsonWithWake(
    apiUrl('/api/refresh'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, force: options.force === true }),
    },
    { retries: 6, delayMs: 2000 }
  );

  // New async refresh flow (Bonto gateway can 502 long sync requests).
  if (payload && (payload.status === 'running' || payload.status === 'completed' || payload.status === 'failed') && payload.jobId) {
    if (payload.status === 'completed') return payload;
    if (payload.status === 'failed') throw new Error(payload.error || 'Refresh failed');

    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await sleep(2000);
      const status = await fetchJsonWithWake(
        apiUrl(`/api/refresh/status?jobId=${encodeURIComponent(payload.jobId)}`),
        {},
        { retries: 4, delayMs: 1500 }
      );
      if (status.status === 'completed') return status;
      if (status.status === 'failed') throw new Error(status.error || 'Refresh failed');
    }
    throw new Error('Refresh is taking longer than expected. Try again in a moment.');
  }

  return payload;
}

function scheduleBackgroundSync() {
  if (backgroundSyncTimer) return;
  let attempts = 0;
  const run = async () => {
    attempts += 1;
    backgroundSyncTimer = null;
    try {
      await syncNow();
      await renderRoute();
    } catch (error) {
      console.warn('Background sync failed', error);
    }
    if (attempts < 3) {
      backgroundSyncTimer = setTimeout(run, 8000);
    }
  };
  backgroundSyncTimer = setTimeout(run, 5000);
}

async function refreshData() {
  const run = beginTaskRun('Refreshing data');
  run.group('pending', 'Pending picks');
  run.group('scores', 'Scores & odds');
  run.group('standings', 'Standings');
  setStatus('Uploading any queued picks before refresh…');
  try {
    run.task('pending', 'upload', 'Upload queued picks', 'active');
    const flushResult = await flushQueuedPicks({ reason: 'refresh' });
    run.task('pending', 'upload', 'Upload queued picks', 'done', flushResult && flushResult.uploaded ? `${flushResult.uploaded} uploaded` : 'Nothing queued');

    setStatus('Refreshing scores, odds, and standings…');
    run.task('scores', 'refresh', 'Refresh scores and odds', 'active');
    const body = await refreshFromServer('current', { force: true });
    run.task('scores', 'refresh', 'Refresh scores and odds', 'done');

    run.task('standings', 'sync', 'Sync picks and standings', 'active');
    await syncNow();
    run.task('standings', 'sync', 'Sync picks and standings', 'done');
    await renderRoute();

    const pickCount = currentCache ? currentCache.picks.length : 0;
    const boardCount = currentCache ? currentCache.board.length : 0;
    const queued = Number(body.enrichmentQueued || 0);
    const uploadedPrefix = flushResult && flushResult.uploaded ? `Uploaded ${flushResult.uploaded} queued picks. ` : '';
    if (body && body.skipped) {
      run.finish(`${uploadedPrefix}Refresh skipped: ${body.warning || 'No new data from ESPN.'}`);
      setStatus(`${uploadedPrefix}Refresh skipped: ${body.warning || 'No new data from ESPN.'} Synced ${pickCount} picks and ${boardCount} standings rows.`, true);
      return;
    }
    if (queued) {
      run.task('scores', 'odds', 'Queue missing odds', 'done', `${queued} game${queued === 1 ? '' : 's'} in background`);
      scheduleBackgroundSync();
    }
    run.finish(`Updated ${body.updatedGames || 0} games and ${body.updatedQuotes || 0} odds rows.`);
    setStatus(
      `${uploadedPrefix}Updated ${body.updatedGames || 0} games / ${body.updatedQuotes || 0} odds rows, settled ${body.settled || 0} picks. Synced ${pickCount} picks and ${boardCount} standings rows.${queued ? ` Filling missing odds in background (${queued} games)…` : ''}`
    );
  } catch (error) {
    run.failActive(error.message);
    run.fail(error.message);
    setStatus(error.message, true);
  }
}

async function logOut(message = 'Logged out. Cached picks and standings stay in this browser.', options = {}) {
  clearIdleTimer();
  clearQueuedFlushRetry();
  idleLogoutInFlight = false;
  const skipFlush = Boolean(options.skipFlush);
  const run = beginTaskRun('Signing out');
  run.group('session', 'Session');
  let finalMessage = message;

  if (!skipFlush && currentCache && currentCache.user && queuedCountForUser(currentCache.user.id) > 0) {
    run.task('session', 'upload', 'Upload queued picks', 'active');
    try {
      const result = await flushQueuedPicks({ reason: 'logout' });
      run.task('session', 'upload', 'Upload queued picks', 'done', result && result.uploaded ? `${result.uploaded} uploaded` : 'Nothing uploaded');
      if (result && result.uploaded > 0) {
        finalMessage = `${message} Uploaded ${result.uploaded} queued picks before logout.`;
      }
    } catch (error) {
      run.task('session', 'upload', 'Upload queued picks', 'error', error.message);
      finalMessage = error.retryable === false
        ? `${message} ${error.message}`
        : `${message} Queued picks were not uploaded (${error.message}). They are still queued on this device.`;
    }
  } else {
    run.task('session', 'upload', 'No queued picks to upload', 'skipped');
  }

  run.task('session', 'clear', 'Clear this device session', 'active');
  try {
    await window.NFL_IDB.clearUserScope();
    currentUserId = null;
    selectedGameId = '';
    selectedWeekKey = '';
    await loadCache();
    navigate('/login');
    setStatus(finalMessage);
    run.task('session', 'clear', 'Clear this device session', 'done');
    run.finish(finalMessage);
  } catch (error) {
    run.task('session', 'clear', 'Clear this device session', 'error', error.message);
    run.fail(`Could not clear the device session: ${error.message}`);
    throw error;
  }
}

function handleUserActivity() {
  markUserActivity();
}

function installIdleActivityListeners() {
  const events = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'click'];
  for (const name of events) {
    document.addEventListener(name, handleUserActivity, { passive: true, capture: true });
  }

  const recheckIdle = () => {
    if (document.visibilityState === 'hidden') return;
    const path = routePathFromLocation();
    if (!isProtectedPath(path) || !hasActiveSession()) {
      clearIdleTimer();
      return;
    }
    const elapsed = Date.now() - lastActivityAt;
    if (elapsed >= IDLE_TIMEOUT_MS) {
      if (!idleLogoutInFlight) {
        idleLogoutInFlight = true;
        void logOut('Signed out after 30 minutes of inactivity.').finally(() => {
          idleLogoutInFlight = false;
        });
      }
      return;
    }
    scheduleIdleTimer();
  };

  document.addEventListener('visibilitychange', recheckIdle);
  window.addEventListener('focus', recheckIdle);
}

document.addEventListener('click', async (event) => {
  const openUserMenu = document.querySelector('.user-menu:not([hidden])');
  if (openUserMenu && !event.target.closest('.user-menu-wrap')) closeUserMenu();

  const link = event.target.closest('a[data-route]');
  if (link) {
    event.preventDefault();
    navigate(link.dataset.route);
    return;
  }

  const actionLink = event.target.closest('a[data-action]');
  if (actionLink) {
    event.preventDefault();
    if (actionLink.dataset.action === 'show-signup') showSignup();
    else if (actionLink.dataset.action === 'hide-signup') hideSignup();
    return;
  }

  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const action = button.dataset.action;

  if (action === 'open-help') {
    openHelp(button);
    return;
  }
  if (action === 'close-help') {
    closeHelp();
    return;
  }
  if (action === 'claim-welcome') {
    claimWelcome();
    return;
  }
  if (action === 'toggle-user-menu') {
    const menu = $('userMenu');
    if (menu) {
      const open = menu.hidden;
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) menu.querySelector('input')?.focus();
    }
    return;
  }
  if (action === 'calculator') {
    openCalculator(button);
    return;
  }
  if (action === 'close-calculator') {
    closeCalculator();
    return;
  }
  if (action === 'login') {
    await signIn($('loginInput') ? $('loginInput').value.trim() : lastLoginIdentifier, true);
  } else if (action === 'select-week') {
    const nextWeekKey = button.dataset.weekKey || '';
    if (routePathFromLocation() === '/leaderboard') {
      if (nextWeekKey) selectedWeekKey = nextWeekKey;
      await renderRoute();
      return;
    }
    if (nextWeekKey && nextWeekKey !== selectedWeekKey) {
      const pendingCount = currentCache?.user ? queuedCountForUser(currentCache.user.id) : 0;
      if (pendingCount > 0) {
        const run = beginTaskRun('Changing week');
        run.group('upload', 'Pending picks');
        run.task('upload', 'week', 'Upload pending picks', 'active');
        setStatus('Uploading pending picks in background…');
        void flushQueuedPicks({ reason: 'week-change' })
          .then((result) => {
            run.task('upload', 'week', 'Upload pending picks', 'done', result && result.uploaded ? `${result.uploaded} uploaded` : 'Nothing uploaded');
            run.finish('Week changed.');
            if (result && result.uploaded > 0) {
              setStatus(`Uploaded ${result.uploaded} pending picks in background.`);
              clearQueuedFlushRetry();
            } else if (currentCache?.user && queuedCountForUser(currentCache.user.id) === 0) {
              clearQueuedFlushRetry();
            }
          })
          .catch((error) => {
            run.task('upload', 'week', 'Upload pending picks', 'error', error.message);
            if (error.retryable === false) {
              run.finish('Week changed.');
              setStatus(error.message, true);
              return;
            }
            run.finish('Week changed; pending picks will retry.');
            setStatus(`Background upload failed: ${error.message}. Picks are saved locally and will retry.`, true);
            scheduleQueuedFlushRetry('week-change-retry');
          });
      }
    }
    selectedWeekKey = nextWeekKey;
    selectedGameId = '';
    renderGameArea(currentCache);
  } else if (action === 'select-game') {
    const gameId = String(button.dataset.gameId || '');
    selectedGameId = selectedGameId === gameId ? '' : gameId;
    renderGameArea(currentCache);
    requestAnimationFrame(() => {
      document.querySelector('.game-row.selected')?.focus({ preventScroll: true });
    });
  } else if (action === 'save-picks') {
    await savePicks();
  } else if (action === 'refresh') {
    await refreshData();
  } else if (action === 'logout') {
    await logOut();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('userMenu') && !$('userMenu').hidden) {
    event.preventDefault();
    closeUserMenu(true);
    return;
  }
  if (event.key === 'Escape' && helpDialog && !helpDialog.hidden) {
    event.preventDefault();
    closeHelp();
    return;
  }
  if (event.key === 'Escape' && calculatorDialog && !calculatorDialog.hidden) {
    event.preventDefault();
    closeCalculator();
    return;
  }
  if (event.key !== 'Enter' || event.target.id !== 'loginInput') return;
  event.preventDefault();
  signIn(event.target.value.trim(), true);
});

document.addEventListener('submit', async (event) => {
  if (event.target.id === 'signupForm') {
    event.preventDefault();
    await signUp();
    return;
  }
  if (event.target.dataset.form === 'profile-name') {
    event.preventDefault();
    await saveProfileField('displayName', $('profileNameInput')?.value || '', 'profileNameMessage', 'Saving name…');
  } else if (event.target.dataset.form === 'profile-phone') {
    event.preventDefault();
    await saveProfileField('phoneNumber', $('profilePhoneInput')?.value || '', 'profilePhoneMessage', 'Saving phone…');
  }
});

document.addEventListener('input', (event) => {
  if (event.target.id !== 'profilePhoneInput') return;
  const atEnd = event.target.selectionStart === event.target.value.length;
  event.target.value = formatPhoneInput(event.target.value);
  if (atEnd) event.target.setSelectionRange(event.target.value.length, event.target.value.length);
});

document.addEventListener('change', async (event) => {
  if (event.target.id !== 'smsReminderInput') return;
  const input = event.target;
  const message = $('smsReminderMessage');
  if (message) {
    message.textContent = 'Saving…';
    message.className = 'user-menu-message';
  }
  try {
    const updated = await patchCurrentUser({ smsReminders: input.checked });
    if (message) {
      message.textContent = updated.smsReminders ? 'Text reminders turned on.' : 'Text reminders turned off.';
      message.className = 'user-menu-message success';
    }
  } catch (error) {
    input.checked = !input.checked;
    if (message) {
      message.textContent = error.message;
      message.className = 'user-menu-message error';
    }
  }
});

window.addEventListener('popstate', () => {
  renderRoute().catch((error) => setStatus(error.message, true));
});

installIdleActivityListeners();

function warmApi() {
  // Cheap wake-up ping for sleeping Bonto app; no UI blocking.
  return fetch(apiUrl('/api/health'), { method: 'GET', cache: 'no-store' }).catch(() => {});
}

(async () => {
  installTaskPanel();
  const run = beginTaskRun('Starting app');
  run.group('boot', 'Startup');
  run.task('boot', 'wake', 'Wake the API', 'active');
  warmApi().finally(() => run.task('boot', 'wake', 'Wake the API', 'done'));

  let bootPhase = 'cache';
  try {
    run.task('boot', 'cache', 'Load cached data', 'active');
    const cache = await loadCache();
    run.task('boot', 'cache', 'Load cached data', 'done', `${cache.games.length} games cached`);

    bootPhase = 'page';
    run.task('boot', 'page', 'Show cached page', 'active');
    if (routePathFromLocation() === '/') navigate('/login', true);
    else await renderRoute();
    run.task('boot', 'page', 'Show cached page', 'done');

    // Sync in background so cached UI renders immediately.
    (async () => {
      try {
        run.task('boot', 'sync', 'Sync with the server', 'active');
        await syncNow({ userId: (currentCache && currentCache.user && currentCache.user.id) || currentUserId });
        run.task('boot', 'sync', 'Sync with the server', 'done');

        if (!(await window.NFL_IDB.hasTeamLogos())) {
          run.task('boot', 'logos', 'Cache team logos', 'active');
          try {
            await ensureTeamLogosCached();
            await loadCache();
            run.task('boot', 'logos', 'Cache team logos', 'done');
          } catch (logoError) {
            run.task('boot', 'logos', 'Cache team logos', 'error', logoError.message);
            console.warn('Could not cache team logos', logoError);
          }
        }

        run.task('boot', 'show', 'Show the latest data', 'active');
        await renderRoute();
        run.task('boot', 'show', 'Show the latest data', 'done');
        run.finish('App ready.');
      } catch (error) {
        run.task('boot', 'sync', 'Sync with the server', 'error', error.message);
        run.finish('Cached data is available; sync failed.');
        console.warn('Background boot sync failed', error);
      }
    })();
  } catch (error) {
    const msg = String((error && error.message) || error || 'Unknown error');
    const friendly = /Load failed|Failed to fetch|NetworkError|network|waking up|Server unavailable|Unexpected response from API/i.test(msg)
      ? `Could not reach the API right now (${msg}). If the API was sleeping, wait a moment and reload.`
      : `Could not sync the local cache: ${msg}`;
    run.task('boot', bootPhase, bootPhase === 'cache' ? 'Load cached data' : 'Show cached page', 'error', msg);
    run.fail('Could not finish startup.');
    setStatus(friendly, true);
    try {
      await renderRoute();
    } catch (renderError) {
      setStatus(renderError.message, true);
    }
  }
})();

window.addEventListener('resize', () => {
  if (location.pathname === '/picks') centerActiveWeekChip();
});
