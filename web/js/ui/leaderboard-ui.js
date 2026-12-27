/**
 * Bloodbath — Hidden Top-10 Speedrun Leaderboard & First-Time Name Modal
 * Pure ES module, zero external dependencies.
 * Includes client-side name appropriateness filter mirroring server/name-filter.ts.
 */

const STORAGE_KEY = 'pocket_blood_player_v1';
const PENDING_RUN_KEY = 'bloodbath_pending_run_v1';

const LEET_MAP = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's',
  '6': 'g', '7': 't', '8': 'b', '9': 'g',
  '@': 'a', '$': 's', '!': 'i', '+': 't',
};

const BLOCKED_SUBSTRINGS = [
  'fuck', 'fuk', 'fck', 'phuck', 'shit', 'shyt', 'bitch', 'biatch', 'cunt',
  'nigger', 'nigga', 'nigr', 'faggot', 'fagot', 'dyke', 'tranny', 'retard',
  'chink', 'spic', 'kike', 'wetback', 'beaner', 'gook', 'coon', 'raghead',
  'towelhead', 'zipperhead', 'cracker', 'honky', 'nazi', 'hitler', 'holocaust',
  'swastika', 'heilhitler', 'whitepower', 'whitemaster', 'klux',
  'whore', 'slut', 'skank', 'twat', 'wanker', 'wank', 'bollocks', 'bellend',
  'dickhead', 'cocksuck', 'motherfuck', 'bullshit', 'horseshit', 'dipshit',
  'asshole', 'arsehole', 'jackass', 'dumbass', 'bastard', 'pussy', 'dildo',
  'vibrator', 'penis', 'vagina', 'clitoris', 'clit', 'scrotum', 'testicle',
  'blowjob', 'handjob', 'rimjob', 'footjob', 'cumshot', 'creampie', 'bukkake',
  'gangbang', 'threesome', 'orgasm', 'ejaculat', 'masturbat', 'jackoff',
  'jerkoff', 'pornhub', 'xvideos', 'xhamster', 'onlyfans', 'hentai', 'porn',
  'titties', 'boobies', 'boobs', 'nipple', 'jizz', 'semen', 'sperm', 'erection',
  'boner', 'fellatio', 'cunnilingus', 'bdsm', 'fetish', 'sodomy', 'anal',
  'rape', 'rapist', 'molest', 'pedophil', 'pedo', 'incest', 'bestiality',
  'zoophil', 'necrophil', 'suicide', 'killurself', 'killyourself', 'hangyourself',
  'slityour', 'schoolshoot', 'terrorist', 'jihad', 'alqaeda',
];

const BLOCKED_WORDS = new Set([
  'ass', 'arse', 'cum', 'tit', 'tits', 'fag', 'fags', 'hoe', 'hoes',
  'sex', 'sexy', 'xxx', 'kys', 'kkk', 'isis', 'meth', 'coke', 'heroin',
  'cocaine', 'weed', 'piss', 'turd', 'crap', 'cock', 'cocks', 'dick', 'dicks',
  'milf', 'dilf', 'thot', 'nude', 'nudes', 'boob', 'horny', 'prick', 'schlong',
  'anus', 'pube', 'pubes', 'smut', 'stfu', 'gtfo', 'lmao',
  'admin', 'administrator', 'moderator', 'mod', 'system', 'official', 'staff',
]);

export function validatePlayerNameClient(raw) {
  if (typeof raw !== 'string') return { ok: false, name: '', error: 'Please enter a name.' };
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 2) return { ok: false, name: '', error: 'Name must be at least 2 characters.' };
  if (cleaned.length > 16) return { ok: false, name: '', error: 'Max 16 characters.' };
  if (!/^[A-Za-z0-9 _-]+$/.test(cleaned)) return { ok: false, name: '', error: 'Letters, numbers, spaces, - or _ only.' };
  if ((cleaned.match(/[A-Za-z0-9]/g) || []).length < 2) return { ok: false, name: '', error: 'Include at least 2 letters or numbers.' };

  const ascii = cleaned.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let leet = '';
  for (const ch of ascii) leet += LEET_MAP[ch] ?? ch;
  const words = leet.split(/[^a-z]+/).filter(Boolean).map((w) => w.replace(/(.)\1{2,}/g, '$1'));
  const compact = leet.replace(/[^a-z]/g, '');
  const collapsed = compact.replace(/(.)\1+/g, '$1');

  for (const w of words) {
    if (BLOCKED_WORDS.has(w) || BLOCKED_WORDS.has(w.replace(/(.)\1+/g, '$1'))) {
      return { ok: false, name: '', error: 'Please choose a different name.' };
    }
  }
  for (const bad of BLOCKED_SUBSTRINGS) {
    const badSingle = bad.replace(/(.)\1+/g, '$1');
    if (compact.includes(bad) || collapsed.includes(badSingle)) {
      return { ok: false, name: '', error: 'Please choose a different name.' };
    }
  }
  return { ok: true, name: cleaned };
}

export function formatRunTime(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const totalSec = safe / 1000;
  if (totalSec >= 60) {
    const mins = Math.floor(totalSec / 60);
    const rem = (totalSec - mins * 60).toFixed(2).padStart(5, '0');
    return `${mins}:${rem}`;
  }
  return `${totalSec.toFixed(2)}s`;
}

function makePlayerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'pb_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    return 'pb_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return 'pb_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.playerId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(parsed.playerId)) {
        return {
          playerId: parsed.playerId,
          name: typeof parsed.name === 'string' ? parsed.name : '',
          bestMs: Number.isFinite(parsed.bestMs) ? parsed.bestMs : null,
        };
      }
    }
  } catch {}
  const fresh = { playerId: makePlayerId(), name: '', bestMs: null };
  saveProfile(fresh);
  return fresh;
}

function saveProfile(profile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {}
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const BLOOD_DROP_SVG = `<svg class="pb-blood-drop" viewBox="354 297.48 316 450.54" fill="currentColor" aria-hidden="true"><path d="M 494.75 307.36 A 20 20 0 0 1 529.25 307.36 L 648.24 510 A 158 158 0 1 1 375.76 510 Z"></path></svg>`;
const X_LOGO_SVG = `<svg class="pb-x-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`;
const VERIFIED_CHECK_SVG = `<svg class="pb-x-badge" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36-6.2 6.77z"/></svg>`;

const BLOOD_BRAND_BAR = `
  <div class="pb-blood-brand">
    <span class="pb-blood-lockup">${BLOOD_DROP_SVG}<span class="pb-blood-word">BLOODBATH</span></span>
    <span class="pb-hatched-bar" aria-hidden="true"></span>
  </div>
`;

function medalForRank(rank) {
  return `#${rank}`;
}

export function createLeaderboardUI({ onPlayAgain, onTop10Celebrate, onWatchReplay } = {}) {
  const profile = loadProfile();
  let cachedBoard = { top10: [], totalPlayers: 0, tenthMs: null };
  let xAuth = { enabled: false, username: null };

  async function fetchAuthState() {
    try {
      const resp = await fetch('/api/auth/me', { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        xAuth = {
          enabled: Boolean(data?.xEnabled),
          username: typeof data?.xUser?.username === 'string' ? data.xUser.username : null,
        };
        if (xAuth.username) {
          profile.name = `@${xAuth.username}`;
          saveProfile(profile);
        } else if (profile.name.startsWith('@')) {
          profile.name = '';
          saveProfile(profile);
        }
      }
    } catch {}
    return xAuth;
  }

  function startXSignIn(pendingRun = null) {
    try {
      if (pendingRun) {
        sessionStorage.setItem(PENDING_RUN_KEY, JSON.stringify({ ...pendingRun, savedAt: Date.now() }));
      } else {
        sessionStorage.setItem(PENDING_RUN_KEY, JSON.stringify({ linkOnly: true, savedAt: Date.now() }));
      }
    } catch {}
    window.location.href = '/api/auth/x/start';
  }

  async function signOutX() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    xAuth.username = null;
    if (profile.name.startsWith('@')) {
      profile.name = '';
      saveProfile(profile);
    }
  }

  // Build hidden modal backdrop + card container once
  const overlay = document.createElement('div');
  overlay.className = 'pb-modal-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `<div class="pb-modal-card" role="dialog" aria-modal="true"></div>`;
  document.body.appendChild(overlay);
  const card = overlay.querySelector('.pb-modal-card');

  let openMode = null; // null | 'board' | 'complete'
  let replayFetchSeq = 0;

  function close() {
    replayFetchSeq += 1;
    openMode = null;
    overlay.classList.remove('is-open', 'is-top10');
    overlay.setAttribute('aria-hidden', 'true');
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && openMode === 'board') close();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openMode === 'board') close();
  });

  // Delegated click handler for Replay buttons on any rendered Top-10 list
  card.addEventListener('click', async (e) => {
    const btn = e.target.closest('button.pb-lb-replay[data-replay-id]');
    if (!btn || btn.disabled) return;
    const replayId = btn.dataset.replayId;
    if (!replayId || typeof onWatchReplay !== 'function') return;
    const seq = ++replayFetchSeq;
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '…';
    try {
      const resp = await fetch(`/api/replay?id=${encodeURIComponent(replayId)}`, { cache: 'no-store' });
      const data = await resp.json();
      if (seq !== replayFetchSeq || openMode === null) return;
      if (resp.ok && data?.ok && data.replay) {
        close();
        onWatchReplay(data.entry, data.replay);
        return;
      }
    } catch {}
    if (seq === replayFetchSeq && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  async function fetchLeaderboard() {
    try {
      const resp = await fetch('/api/leaderboard', {
        cache: 'no-store',
        headers: { 'X-Player-Id': profile.playerId },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && Array.isArray(data.top10)) {
          cachedBoard = {
            top10: data.top10,
            totalPlayers: Number(data.totalPlayers || data.top10.length),
            tenthMs: data.tenthMs ?? (data.top10.length >= 10 ? data.top10[9].timeMs : null),
          };
        }
      }
    } catch {}
    return cachedBoard;
  }

  function estimateProjectedRank(timeMs) {
    const top10 = cachedBoard.top10 || [];
    let rank = 1;
    for (const row of top10) {
      if (row.isMe) continue;
      if (row.timeMs <= timeMs) rank += 1;
    }
    return rank;
  }

  async function submitScore(name, timeMs, powersUsed, replay = null, runToken = null) {
    const payload = {
      playerId: profile.playerId,
      name: xAuth.username ? `@${xAuth.username}` : name,
      timeMs: Math.round(timeMs),
      powersUsed: Math.round(powersUsed || 0),
    };
    if (replay) payload.replay = replay;
    if (runToken) payload.runToken = runToken;
    const resp = await fetch('/api/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data?.error || 'Could not save score.' };
    }
    profile.name = data.name;
    if (typeof data.xUsername === 'string' && data.xUsername) {
      xAuth.username = data.xUsername;
    }
    if (profile.bestMs == null || data.bestMs < profile.bestMs) {
      profile.bestMs = data.bestMs;
    }
    saveProfile(profile);
    cachedBoard = {
      top10: Array.isArray(data.top10) ? data.top10 : cachedBoard.top10,
      totalPlayers: Number(data.totalPlayers || 0),
      tenthMs: Array.isArray(data.top10) && data.top10.length >= 10 ? data.top10[9].timeMs : null,
    };
    return data;
  }

  function renderBoardRows(top10) {
    if (!top10 || top10.length === 0) {
      return `<div class="pb-lb-empty">No runs recorded yet. Be the first #1!</div>`;
    }
    return top10.map((row) => {
      const rankNum = Math.max(1, Math.trunc(Number(row.rank) || 1));
      const isMe = Boolean(row.isMe);
      const topClass = rankNum === 1 ? ' is-rank-1' : (rankNum <= 3 ? ' is-podium' : '');
      const xHandle = typeof row.xUsername === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(row.xUsername) ? row.xUsername : '';
      const nameHtml = xHandle
        ? `<a class="pb-lb-x-link" href="https://x.com/${escapeHtml(xHandle)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(xHandle)}${VERIFIED_CHECK_SVG}</a>`
        : escapeHtml(row.name);
      const replayBtn = row.replayId && typeof onWatchReplay === 'function'
        ? `<button class="pb-lb-replay" type="button" data-replay-id="${escapeHtml(row.replayId)}" title="Watch replay" aria-label="Watch #${rankNum} replay">▶</button>`
        : `<span class="pb-lb-replay-gap" aria-hidden="true"></span>`;
      return `
        <div class="pb-lb-row${isMe ? ' is-me' : ''}${topClass}">
          <span class="pb-lb-rank">${medalForRank(rankNum)}</span>
          <span class="pb-lb-name">${nameHtml}${isMe ? ' <em class="pb-you">YOU</em>' : ''}</span>
          <span class="pb-lb-time">${formatRunTime(row.timeMs)}</span>
          ${replayBtn}
        </div>
      `;
    }).join('');
  }

  async function openLeaderboard() {
    replayFetchSeq += 1;
    openMode = 'board';
    overlay.classList.remove('is-top10');
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');

    card.innerHTML = `
      <div class="pb-modal-head">
        <div class="pb-modal-title">${BLOOD_DROP_SVG}<span>TOP 10</span></div>
        <button class="pb-close-btn" type="button" aria-label="Close">✕</button>
      </div>
      <div class="pb-lb-list"><div class="pb-lb-empty">loading records…</div></div>
    `;
    card.querySelector('.pb-close-btn')?.addEventListener('click', close);

    const [data] = await Promise.all([fetchLeaderboard(), fetchAuthState()]);
    if (openMode !== 'board') return;

    const myPbLine = profile.bestMs != null
      ? `best: <strong>${formatRunTime(profile.bestMs)}</strong>${xAuth.username ? ` · @${escapeHtml(xAuth.username)}` : (profile.name ? ` · ${escapeHtml(profile.name)}` : '')}`
      : (xAuth.username ? `verified as <strong>@${escapeHtml(xAuth.username)}</strong>` : 'wipe out the island to claim #1.');

    const footActions = xAuth.username
      ? `<button class="pb-link-btn" id="pb-x-logout" type="button">sign out 𝕏</button>`
      : [
          xAuth.enabled ? `<button class="pb-link-btn pb-link-x" id="pb-x-verify-board" type="button">${X_LOGO_SVG}<span>verify with X</span></button>` : '',
          (profile.name || profile.bestMs != null) ? `<button class="pb-link-btn" id="pb-edit-name" type="button">rename ↗</button>` : '',
        ].filter(Boolean).join('');

    card.innerHTML = `
      <div class="pb-modal-head">
        <div class="pb-modal-title">${BLOOD_DROP_SVG}<span>TOP 10</span></div>
        <button class="pb-close-btn" type="button" aria-label="Close">✕</button>
      </div>
      <div class="pb-lb-sub">fastest island wipeouts${data.totalPlayers > 0 ? ` · ${data.totalPlayers.toLocaleString('en-US')} runners` : ''}</div>
      <div class="pb-lb-list">${renderBoardRows(data.top10)}</div>
      <div class="pb-lb-foot">
        <div class="pb-pb-text">${myPbLine}</div>
        <div class="pb-foot-actions">${footActions}</div>
      </div>
    `;
    card.querySelector('.pb-close-btn')?.addEventListener('click', close);
    card.querySelector('#pb-edit-name')?.addEventListener('click', () => openRenameView());
    card.querySelector('#pb-x-verify-board')?.addEventListener('click', () => startXSignIn(null));
    card.querySelector('#pb-x-logout')?.addEventListener('click', async () => {
      await signOutX();
      openLeaderboard();
    });
  }

  function openRenameView() {
    openMode = 'board';
    card.innerHTML = `
      <div class="pb-modal-head">
        <div class="pb-modal-title">${BLOOD_DROP_SVG}<span>CHANGE NAME</span></div>
        <button class="pb-close-btn" type="button" aria-label="Close">✕</button>
      </div>
      <form class="pb-name-form" id="pb-rename-form" novalidate>
        <input class="pb-name-input" id="pb-rename-input" type="text" maxlength="16" autocomplete="off"
               data-1p-ignore="true" data-lpignore="true"
               spellcheck="false" value="${escapeHtml(profile.name)}" placeholder="Enter your name" />
        <div class="pb-name-err" id="pb-rename-err"></div>
        <div class="pb-btn-row">
          <button class="pb-btn pb-btn-ghost" type="button" id="pb-rename-back">Back</button>
          <button class="pb-btn pb-btn-gold" type="submit" id="pb-rename-save">Save Name</button>
        </div>
      </form>
    `;
    card.querySelector('.pb-close-btn')?.addEventListener('click', close);
    card.querySelector('#pb-rename-back')?.addEventListener('click', openLeaderboard);
    const input = card.querySelector('#pb-rename-input');
    const errEl = card.querySelector('#pb-rename-err');
    const saveBtn = card.querySelector('#pb-rename-save');
    input?.focus();
    input?.select();

    card.querySelector('#pb-rename-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const check = validatePlayerNameClient(input.value);
      if (!check.ok) {
        errEl.textContent = check.error;
        return;
      }
      errEl.textContent = '';
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const resp = await fetch('/api/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: profile.playerId, name: check.name }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          errEl.textContent = data?.error || 'Could not update name.';
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save Name';
          return;
        }
        profile.name = data.name;
        saveProfile(profile);
        openLeaderboard();
      } catch {
        errEl.textContent = 'Connection error. Try again.';
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Name';
      }
    });
  }

  /**
   * Phase 1 (runs silently during the slow-mo finale):
   * - Returning / X-verified players submit directly in 1 round-trip (zero pre-fetch!).
   * - First-time anonymous or expired-@X players warm the Top-10 & auth state in parallel.
   */
  async function prepareRunComplete(timeMs, powersUsed, replay = null, runToken = null) {
    replayFetchSeq += 1;

    const needsAuthCheck = (!profile.name && !xAuth.username)
      || (profile.name.startsWith('@') && !xAuth.username);

    if (needsAuthCheck) {
      await Promise.all([fetchLeaderboard(), fetchAuthState()]);
      // If still unnamed (or expired @handle was cleared by fetchAuthState), show name / X prompt!
      if (!profile.name && !xAuth.username) {
        const projectedRank = estimateProjectedRank(timeMs);
        const projectedTop10 = cachedBoard.top10.length > 0 ? projectedRank <= 10 : true;
        return {
          mode: 'first_time',
          timeMs,
          finalTimeMs: timeMs,
          powersUsed,
          replay,
          runToken,
          projectedRank,
          projectedTop10,
        };
      }
    }

    const activeDisplayName = xAuth.username ? `@${xAuth.username}` : profile.name;
    try {
      const [res] = await Promise.all([
        submitScore(activeDisplayName, timeMs, powersUsed, replay, runToken),
        fetchAuthState(),
      ]);
      if (res.ok) {
        return {
          mode: 'done',
          res,
          finalTimeMs: res.timeMs || timeMs,
          powersUsed,
          projectedTop10: Boolean(res.isTop10),
          projectedRank: Math.max(1, Math.trunc(Number(res.runRank || res.rank || 1))),
        };
      }
      // If X session expired mid-run, fall back cleanly to the name/X prompt (runToken is still valid!)
      if (!profile.name && !xAuth.username) {
        const projectedRank = cachedBoard.top10.length > 0 ? estimateProjectedRank(timeMs) : null;
        return {
          mode: 'first_time',
          timeMs,
          finalTimeMs: timeMs,
          powersUsed,
          replay,
          runToken,
          projectedRank,
          projectedTop10: false,
        };
      }
      return {
        mode: 'done',
        res: {
          isTop10: false,
          runRank: null,
          isNewBest: false,
          error: res.error,
          top10: cachedBoard.top10,
        },
        finalTimeMs: timeMs,
        powersUsed,
        projectedTop10: false,
        projectedRank: null,
      };
    } catch {
      return {
        mode: 'done',
        res: {
          isTop10: false,
          runRank: null,
          isNewBest: false,
          error: 'Could not reach leaderboard.',
          top10: cachedBoard.top10,
        },
        finalTimeMs: timeMs,
        powersUsed,
        projectedTop10: false,
        projectedRank: null,
      };
    }
  }

  /**
   * Safe fallback when slow-mo hits maxWaitMs on a stalled network before prepareRunComplete settles.
   */
  function buildTimeoutFallback(timeMs, powersUsed, replay = null, runToken = null) {
    if (!profile.name && !xAuth.username) {
      const hasBoard = cachedBoard.top10.length > 0;
      const projectedRank = hasBoard ? estimateProjectedRank(timeMs) : null;
      return {
        mode: 'first_time',
        timeMs,
        finalTimeMs: timeMs,
        powersUsed,
        replay,
        runToken,
        projectedRank,
        projectedTop10: false,
      };
    }
    return {
      mode: 'done',
      res: {
        isTop10: false,
        runRank: null,
        isNewBest: false,
        error: 'Still verifying run…',
        top10: cachedBoard.top10,
      },
      finalTimeMs: timeMs,
      powersUsed,
      projectedTop10: false,
      projectedRank: null,
    };
  }

  /**
   * Phase 2 (called as the slow-mo finale ends):
   * Opens the modal directly into the finished/ready state with zero loading flash.
   */
  function presentPreparedRunComplete(prepared) {
    if (!prepared) return { projectedTop10: false, projectedRank: 1 };
    const { projectedTop10, projectedRank } = prepared;

    if (projectedTop10 && typeof onTop10Celebrate === 'function') {
      onTop10Celebrate(projectedRank);
    }

    openMode = 'complete';
    overlay.classList.toggle('is-top10', projectedTop10);
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');

    if (prepared.mode === 'first_time') {
      const { timeMs, powersUsed, replay, runToken } = prepared;
      const badgeHtml = projectedTop10 && projectedRank != null
        ? `<div class="pb-top10-banner">${projectedRank === 1 ? 'NEW #1 WORLD RECORD' : `TOP 10 · RANK #${projectedRank}`}</div>`
        : (projectedRank != null
          ? `<div class="pb-rank-hero"><span class="pb-rank-label">rank</span><span class="pb-rank-num">#${projectedRank}</span></div>`
          : `<div class="pb-rank-hero"><span class="pb-rank-label">island cleared</span></div>`);

      const xSignInBlock = xAuth.enabled ? `
        <button class="pb-btn pb-btn-x" type="button" id="pb-first-x-btn">${X_LOGO_SVG}<span>Verify with X</span></button>
        <div class="pb-divider"><span>or enter a display name</span></div>
      ` : '';

      card.innerHTML = `
        ${BLOOD_BRAND_BAR}
        ${badgeHtml}
        <div class="pb-hero-time">${formatRunTime(timeMs)}</div>
        <div class="pb-hero-meta"><span>${powersUsed} power${powersUsed === 1 ? '' : 's'} used</span></div>
        ${xSignInBlock}
        <form class="pb-name-form" id="pb-first-form" novalidate>
          ${xAuth.enabled ? '' : '<label class="pb-name-label" for="pb-name-input">enter your name for the global leaderboard</label>'}
          <input class="pb-name-input" id="pb-name-input" type="text" maxlength="16"
                 autocomplete="off" data-1p-ignore="true" data-lpignore="true"
                 spellcheck="false" placeholder="your name (2–16 chars)" />
          <div class="pb-name-err" id="pb-name-err"></div>
          <div class="pb-btn-row">
            <button class="pb-btn pb-btn-gold" type="submit" id="pb-submit-btn">Save Score ↗</button>
          </div>
        </form>
      `;

      const input = card.querySelector('#pb-name-input');
      const errEl = card.querySelector('#pb-name-err');
      const submitBtn = card.querySelector('#pb-submit-btn');
      card.querySelector('#pb-first-x-btn')?.addEventListener('click', () => {
        startXSignIn({ timeMs, powersUsed, replay, runToken });
      });
      setTimeout(() => input?.focus(), 60);

      input?.addEventListener('input', () => {
        if (errEl.textContent) {
          const check = validatePlayerNameClient(input.value);
          if (check.ok) errEl.textContent = '';
        }
      });

      card.querySelector('#pb-first-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const check = validatePlayerNameClient(input.value);
        if (!check.ok) {
          errEl.textContent = check.error;
          input.classList.remove('is-shake');
          void input.offsetWidth;
          input.classList.add('is-shake');
          return;
        }
        errEl.textContent = '';
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying…';
        try {
          const res = await submitScore(check.name, timeMs, powersUsed, replay, runToken);
          if (!res.ok) {
            errEl.textContent = res.error;
            submitBtn.disabled = false;
            submitBtn.textContent = 'Save Score ↗';
            return;
          }
          if (res.isTop10 && !projectedTop10 && typeof onTop10Celebrate === 'function') {
            onTop10Celebrate(res.runRank);
          }
          renderCompletedCard(res, res.timeMs || timeMs, powersUsed);
        } catch {
          errEl.textContent = 'Could not reach leaderboard. Try again.';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Save Score ↗';
        }
      });
      return { projectedTop10, projectedRank };
    }

    renderCompletedCard(prepared.res, prepared.finalTimeMs, prepared.powersUsed);
    return { projectedTop10, projectedRank };
  }

  /**
   * Direct open fallback (used for OAuth callback resume or slow-network fallback).
   */
  async function handleRunComplete(timeMs, powersUsed, replay = null, runToken = null) {
    const prepared = await prepareRunComplete(timeMs, powersUsed, replay, runToken);
    return presentPreparedRunComplete(prepared);
  }

  function renderCompletedCard(res, timeMs, powersUsed) {
    const isTop10 = Boolean(res.isTop10);
    const rawRank = res.runRank ?? res.rank;
    const rank = rawRank != null && Number.isFinite(Number(rawRank)) ? Math.max(1, Math.trunc(Number(rawRank))) : null;
    overlay.classList.toggle('is-top10', isTop10);

    const banner = isTop10 && rank != null
      ? `<div class="pb-top10-banner">${rank === 1 ? '#1 WORLD RECORD' : `TOP 10 · RANK #${rank}`}</div>`
      : (rank != null
        ? `<div class="pb-rank-hero"><span class="pb-rank-label">rank</span><span class="pb-rank-num">#${rank}</span></div>`
        : `<div class="pb-rank-hero"><span class="pb-rank-label">island cleared</span></div>`);

    const bestMs = Number.isFinite(res.bestMs) ? res.bestMs : profile.bestMs;
    const pbTag = res.isNewBest
      ? `<span class="pb-hl-tag">NEW BEST</span>`
      : (bestMs != null ? `<span>· best ${formatRunTime(bestMs)}</span>` : '');
    const errNote = res.error ? `<div class="pb-name-err">${escapeHtml(res.error)}</div>` : '';
    const xVerifyCta = (!xAuth.username && xAuth.enabled && !res.error)
      ? `<button class="pb-btn pb-btn-x pb-btn-x-sm" type="button" id="pb-complete-x-btn">${X_LOGO_SVG}<span>Verify with X</span></button>`
      : '';

    card.innerHTML = `
      ${BLOOD_BRAND_BAR}
      ${banner}
      <div class="pb-hero-time">${formatRunTime(timeMs)}</div>
      <div class="pb-hero-meta"><span>${escapeHtml(xAuth.username ? `@${xAuth.username}` : profile.name)} · ${powersUsed} power${powersUsed === 1 ? '' : 's'}</span>${pbTag}</div>
      ${errNote}
      <div class="pb-lb-list pb-lb-compact">${renderBoardRows(res.top10 || cachedBoard.top10)}</div>
      <div class="pb-btn-row">
        ${xVerifyCta}
        <button class="pb-btn pb-btn-gold" type="button" id="pb-play-again">Play Again ↻</button>
      </div>
    `;
    const listEl = card.querySelector('.pb-lb-compact');
    if (listEl) listEl.scrollTop = 0;

    card.querySelector('#pb-complete-x-btn')?.addEventListener('click', () => startXSignIn(null));
    card.querySelector('#pb-play-again')?.addEventListener('click', () => {
      close();
      if (typeof onPlayAgain === 'function') onPlayAgain();
    });
  }

  // Resume seamlessly if returning from X OAuth redirect
  async function handleOAuthReturn() {
    const params = new URLSearchParams(window.location.search);
    const xStatus = params.get('x_auth');
    if (!xStatus) return;

    // Immediately block clicks on the island while OAuth return resolves
    openMode = 'complete';
    overlay.classList.remove('is-top10');
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    card.innerHTML = `
      ${BLOOD_BRAND_BAR}
      <div class="pb-lb-empty">completing X verification…</div>
    `;

    try {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, '', cleanUrl);
    } catch {}
    await fetchAuthState();

    let pending = null;
    try {
      const raw = sessionStorage.getItem(PENDING_RUN_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Date.now() - Number(parsed.savedAt || 0) < 15 * 60_000) pending = parsed;
      }
    } catch {}

    if (xStatus === 'ok' && xAuth.username) {
      if (pending && pending.runToken && pending.replay) {
        await handleRunComplete(pending.timeMs, pending.powersUsed, pending.replay, pending.runToken);
        try { sessionStorage.removeItem(PENDING_RUN_KEY); } catch {}
      } else {
        try { sessionStorage.removeItem(PENDING_RUN_KEY); } catch {}
        try {
          await fetch('/api/auth/link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ playerId: profile.playerId }),
          });
        } catch {}
        openLeaderboard();
      }
    } else if (pending && pending.runToken && pending.replay) {
      await handleRunComplete(pending.timeMs, pending.powersUsed, pending.replay, pending.runToken);
      try { sessionStorage.removeItem(PENDING_RUN_KEY); } catch {}
    } else {
      try { sessionStorage.removeItem(PENDING_RUN_KEY); } catch {}
      await openLeaderboard();
      if (xStatus !== 'cancelled') {
        const sub = card.querySelector('.pb-lb-sub');
        if (sub) sub.textContent = 'X verification could not be completed — try again anytime.';
      }
    }
  }

  // Warm the leaderboard & auth state silently on load, or immediately handle OAuth callback
  fetchLeaderboard();
  if (new URLSearchParams(window.location.search).has('x_auth')) {
    handleOAuthReturn();
  } else {
    fetchAuthState();
  }

  return {
    openLeaderboard,
    close,
    prepareRunComplete,
    presentPreparedRunComplete,
    buildTimeoutFallback,
    handleRunComplete,
    getProfile: () => ({ ...profile }),
    isOpen: () => openMode !== null,
  };
}
