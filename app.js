const APPWRITE_ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
const APPWRITE_PROJECT_ID = '6b26c064001b5d7e40ed';
const DB_ID = '6b26c24f0026608e135c';
const COL_USERS = '6b26c26400370f22402c';
const COL_QUEUE = '6b26c285001781294967';
const COL_ROOMS = '6b26c290002a5267f3eb';

const { Client, Databases, Account, Functions, ID, Query, Permission, Role } = Appwrite;
const awClient = new Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID);
const databases = new Databases(awClient);
const account = new Account(awClient);
const functions = new Functions(awClient);

let board = [];
let turn = 1;
let mode = 'bot';
let playerColor = 1;
let flipped = false;
let selected = null;
let legalMoves = [];
let gameOver = false;
let moveHistory = [];
let lastMoveCells = [];
let isAnimating = false;
let showMustMoveHighlight = true;

let positionCounts = new Map();
let kingOnlyQuietMoves = 0;

let baseTimeSec = 180;
let incTimeSec = 2;
let whiteTime = 180;
let blackTime = 180;
let clockInterval = null;

let myUserId = null;
let myLogin = null;
let myUserData = null;
let opponentName = null;
let opponentElo = 1200;
let onlineColor = 1;
let onlineActive = false;
let currentRoomCode = null;
let myRoomState = null;
let roomUnsubscribe = null;
let roomPollTimer = null;
let queueTimer = null;
let queueJoinedAt = 0;
let lastProcessedMoveNum = 0;
let resultReported = false;
let pendingAvatarData = undefined;

function safeParseJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

async function callServer(payload) {
  try {
    const exec = await functions.createExecution('shashki-server', JSON.stringify(payload));
    return safeParseJson(exec.responseBody, { ok: false });
  } catch {
    return { ok: false };
  }
}

function getUserStats(userDoc) {
  const def = {
    elo_bullet: 1200,
    elo_blitz: 1200,
    elo_rapid: 1200,
    games: 0,
    wins: 0,
    losses: 0,
    bio: ''
  };
  if (!userDoc || !userDoc.stats) return def;
  return { ...def, ...safeParseJson(userDoc.stats, {}) };
}

function getRoomState(roomDoc) {
  const def = {
    mode: '180|2',
    status: 'waiting',
    winner: 0,
    reason: '',
    draw_offer: '',
    move_num: 0,
    last_move: null,
    updated_at: 0
  };
  if (!roomDoc || !roomDoc.state) return def;
  return { ...def, ...safeParseJson(roomDoc.state, {}) };
}

function getRatingCategory(baseSec, incSec) {
  if (baseSec <= 0) return null;
  const total = baseSec + incSec * 40;
  if (total < 180) return 'bullet';
  if (total < 600) return 'blitz';
  return 'rapid';
}

function getCategoryField(cat) {
  if (cat === 'bullet') return 'elo_bullet';
  if (cat === 'blitz') return 'elo_blitz';
  if (cat === 'rapid') return 'elo_rapid';
  return 'elo_blitz';
}

function getCategoryTitle(cat) {
  if (cat === 'bullet') return 'Пуля';
  if (cat === 'blitz') return 'Блиц';
  if (cat === 'rapid') return 'Рапид';
  return 'Блиц';
}

function getActiveElo(userObj) {
  if (!userObj) return 1200;
  const st = getUserStats(userObj);
  const tc = parseTimeControl();
  const cat = getRatingCategory(tc.baseSec, tc.incSec);
  const field = getCategoryField(cat);
  return st[field] || 1200;
}

function isOnlineRecent(lastSeen) {
  return Date.now() - (lastSeen || 0) < 45000;
}

async function getUserDoc(login) {
  try {
    return await databases.getDocument(DB_ID, COL_USERS, login);
  } catch {
    return null;
  }
}

async function applySavedSettings() {
  const savedTheme = localStorage.getItem('checkers_theme') || 'light';
  document.body.classList.toggle('dark-theme', savedTheme === 'dark');
  document.getElementById('theme-select').value = savedTheme;

  const savedHighlight = localStorage.getItem('checkers_highlight');
  if (savedHighlight !== null) showMustMoveHighlight = savedHighlight === '1';
  document.getElementById('must-highlight-btn').textContent = showMustMoveHighlight ? 'Подсветка: Вкл' : 'Подсветка: Выкл';

  try {
    const acc = await account.get();
    if (acc && acc.name) {
      let doc = await getUserDoc(acc.name);
      if (!doc) {
        const res = await callServer({ action: 'init_profile', login: acc.name });
        if (res.ok) doc = res.user;
      }
      if (doc) {
        await completeAuth(doc, acc.$id);
      }
    }
  } catch {}
}

function getPositionKey(b, nextTurn) {
  return `${nextTurn}:` + b.map(row => row.join(',')).join(';');
}

function hasOnlyKings(b) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (Math.abs(b[r][c]) === 1) return false;
    }
  }
  return true;
}

function getCapturedSummary() {
  let wCount = 0;
  let bCount = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] > 0) wCount++;
      else if (board[r][c] < 0) bCount++;
    }
  }
  return {
    capturedByWhite: Math.max(0, 12 - bCount),
    capturedByBlack: Math.max(0, 12 - wCount),
    diff: wCount - bCount
  };
}

function parseTimeControl(rawMode) {
  const val = rawMode || document.getElementById('time-control').value;
  const parts = val.split('|');
  return {
    raw: val,
    baseSec: parseInt(parts[0], 10) || 0,
    incSec: parseInt(parts[1], 10) || 0
  };
}

function formatClock(sec) {
  if (baseTimeSec <= 0) return '--:--';
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function updateClockUI() {
  const topColor = flipped ? 1 : -1;
  const bottomColor = flipped ? -1 : 1;

  const topNameEl = document.getElementById('top-player-name');
  const bottomNameEl = document.getElementById('bottom-player-name');
  const topCapEl = document.getElementById('top-captured');
  const bottomCapEl = document.getElementById('bottom-captured');
  const topClockEl = document.getElementById('top-clock');
  const bottomClockEl = document.getElementById('bottom-clock');

  const cat = getRatingCategory(baseTimeSec, incTimeSec);
  const field = getCategoryField(cat);
  const mySt = getUserStats(myUserData);
  const myCurrentElo = myUserData ? (mySt[field] || 1200) : 1200;

  const setPlayerLabel = (el, color) => {
    el.innerHTML = '';
    if (mode === 'online' && onlineActive) {
      const targetName = color === onlineColor ? myLogin : opponentName;
      const targetElo = color === onlineColor ? myCurrentElo : opponentElo;
      const link = document.createElement('span');
      link.className = 'user-link';
      link.textContent = targetName || 'Игрок';
      link.onclick = () => { if (targetName) openProfile(targetName); };
      el.appendChild(link);
      el.appendChild(document.createTextNode(` (${targetElo})`));
      return;
    }
    if (mode === 'bot') {
      const side = color === 1 ? 'Белые' : 'Чёрные';
      el.textContent = color === playerColor ? `${side} (Вы)` : `${side} (Бот)`;
      return;
    }
    el.textContent = color === 1 ? 'Белые' : 'Чёрные';
  };

  setPlayerLabel(topNameEl, topColor);
  setPlayerLabel(bottomNameEl, bottomColor);

  const { capturedByWhite, capturedByBlack, diff } = getCapturedSummary();
  const formatCap = (color) => {
    const cap = color === 1 ? capturedByWhite : capturedByBlack;
    const adv = color === 1 ? diff : -diff;
    const advText = adv > 0 ? ` | +${adv}` : '';
    return cap > 0 || adv > 0 ? `Сбито: ${cap}${advText}` : '';
  };

  topCapEl.textContent = formatCap(topColor);
  bottomCapEl.textContent = formatCap(bottomColor);

  const topTimeVal = topColor === 1 ? whiteTime : blackTime;
  const bottomTimeVal = bottomColor === 1 ? whiteTime : blackTime;

  topClockEl.textContent = formatClock(topTimeVal);
  bottomClockEl.textContent = formatClock(bottomTimeVal);

  topClockEl.classList.toggle('low-time', baseTimeSec > 0 && topTimeVal <= 15);
  bottomClockEl.classList.toggle('low-time', baseTimeSec > 0 && bottomTimeVal <= 15);

  document.getElementById('top-player-box').classList.toggle('active-turn', !gameOver && turn === topColor);
  document.getElementById('bottom-player-box').classList.toggle('active-turn', !gameOver && turn === bottomColor);
}

function stopClock() {
  if (clockInterval) {
    clearInterval(clockInterval);
    clockInterval = null;
  }
}

function startClock() {
  stopClock();
  updateClockUI();
  if (baseTimeSec <= 0 || gameOver) return;
  if (mode === 'online' && !onlineActive) return;

  clockInterval = setInterval(() => {
    if (gameOver) {
      stopClock();
      return;
    }
    if (turn === 1) {
      whiteTime -= 1;
      if (whiteTime <= 0) {
        whiteTime = 0;
        handleTimeout(1);
      }
    } else {
      blackTime -= 1;
      if (blackTime <= 0) {
        blackTime = 0;
        handleTimeout(-1);
      }
    }
    updateClockUI();
  }, 1000);
}

function getMyRoomDocId() {
  if (!currentRoomCode) return null;
  return `${currentRoomCode}_${onlineColor === 1 ? 'W' : 'B'}`;
}

async function updateMyRoomState(patch, extraFields = {}) {
  const docId = getMyRoomDocId();
  if (!docId) return;
  myRoomState = { ...(myRoomState || getRoomState(null)), ...patch, updated_at: Date.now() };
  try {
    await databases.updateDocument(DB_ID, COL_ROOMS, docId, {
      state: JSON.stringify(myRoomState),
      ...extraFields
    });
  } catch {}
}

async function handleTimeout(loserColor) {
  const winnerColor = -loserColor;
  if (mode === 'online' && onlineActive) {
    if (onlineColor === winnerColor && currentRoomCode) {
      await updateMyRoomState({
        status: 'finished',
        winner: winnerColor,
        reason: 'Время вышло'
      });
    }
    await finishOnlineGame(winnerColor, 'Время вышло');
  } else {
    finishLocalGame(winnerColor, 'Время вышло');
  }
}

function finishLocalGame(winnerColor, reasonText) {
  if (gameOver) return;
  gameOver = true;
  stopClock();
  if (winnerColor === 0) {
    document.getElementById('status').textContent = `Ничья! (${reasonText})`;
  } else {
    const winnerName = winnerColor === 1 ? 'Белые' : 'Чёрные';
    document.getElementById('status').textContent = `${reasonText}. Победили: ${winnerName}`;
  }
  updateClockUI();
  render();
}

async function finishOnlineGame(winnerColor, reasonText) {
  localStorage.removeItem('checkers_active_room');
  if (resultReported) return;
  resultReported = true;
  gameOver = true;
  stopClock();

  if (myLogin && myUserData && opponentName && currentRoomCode) {
    const cat = getRatingCategory(baseTimeSec, incTimeSec);
    const field = getCategoryField(cat);
    const catTitle = getCategoryTitle(cat);
    const dateStr = new Date().toLocaleDateString('ru-RU');
    const tcLabel = baseTimeSec > 0 ? `${Math.floor(baseTimeSec / 60)}+${incTimeSec}` : 'Без часов';

    const historyEntry = {
      date: dateStr,
      opponent: opponentName,
      color: onlineColor === 1 ? 'Белые' : 'Чёрные',
      result: winnerColor === onlineColor ? 'Победа' : (winnerColor === 0 ? 'Ничья' : 'Поражение'),
      delta: catTitle,
      tc: tcLabel
    };

    const res = await callServer({
      action: 'finish_match',
      login: myLogin,
      roomCode: currentRoomCode,
      historyEntry
    });

    let deltaStr = '0';
    let newCatElo = getUserStats(myUserData)[field] || 1200;

    if (res.ok && res.user) {
      myUserData = res.user;
      updateUserBadge();
      const delta = res.delta || 0;
      deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
      newCatElo = getUserStats(myUserData)[field] || 1200;
    }

    const suffix = cat ? ` (Эло ${catTitle}: ${deltaStr})` : '';
    if (winnerColor === 0) {
      document.getElementById('status').textContent = `${reasonText}. Ничья${suffix}`;
    } else {
      const winnerName = winnerColor === 1 ? 'Белые' : 'Чёрные';
      document.getElementById('status').textContent = `${reasonText}. Победили: ${winnerName}${suffix}`;
    }
    document.getElementById('net-msg').textContent = cat ? `Текущий рейтинг (${catTitle}): ${newCatElo}` : 'Партия завершена';
    refreshGlobalLists();
  }

  updateClockUI();
  render();
}

async function completeAuth(userDoc, uid) {
  myUserId = uid;
  myLogin = userDoc.login;
  myUserData = userDoc;

  await callServer({ action: 'update_profile', login: myLogin, ping: true });

  updateUserBadge();
  document.getElementById('auth-box').classList.add('hidden');
  document.getElementById('lobby-box').classList.remove('hidden');
  document.getElementById('panel-friends').classList.remove('hidden');
  document.getElementById('account-settings-box').classList.remove('hidden');
  refreshGlobalLists();
}

async function logoutCleanup(msgText) {
  localStorage.removeItem('checkers_active_room');
  await cancelSearchQueue();
  leaveRoomSubscription();
  if (myLogin) {
    await callServer({ action: 'update_profile', login: myLogin, ping: true, offline: true });
  }
  try {
    await account.deleteSession('current');
  } catch {}
  myUserId = null;
  myLogin = null;
  myUserData = null;
  onlineActive = false;
  currentRoomCode = null;
  myRoomState = null;
  stopClock();

  const badge = document.getElementById('nav-user-status');
  badge.textContent = 'Гость';
  badge.classList.remove('clickable');
  badge.onclick = null;

  document.getElementById('auth-login').value = '';
  document.getElementById('auth-pass').value = '';
  document.getElementById('auth-msg').textContent = msgText || '';
  document.getElementById('room-info').classList.add('hidden');
  document.getElementById('auth-box').classList.remove('hidden');
  document.getElementById('lobby-box').classList.add('hidden');
  document.getElementById('panel-friends').classList.add('hidden');
  document.getElementById('account-settings-box').classList.add('hidden');
  document.getElementById('settings-modal').classList.add('hidden');
  document.getElementById('profile-modal').classList.add('hidden');
  updateStatus();
  updateClockUI();
}
function updateUserBadge() {
  if (myLogin && myUserData) {
    const tc = parseTimeControl();
    const cat = getRatingCategory(tc.baseSec, tc.incSec);
    const title = getCategoryTitle(cat);
    const eloVal = getActiveElo(myUserData);
    const badge = document.getElementById('nav-user-status');
    badge.textContent = `${myLogin} [${title}: ${eloVal}]`;
    badge.classList.add('clickable');
    badge.onclick = () => openProfile(myLogin);
  }
}

async function openProfile(username) {
  if (!username) return;
  const data = await getUserDoc(username);
  if (!data) {
    document.getElementById('search-profile-msg').textContent = `Игрок "${username}" не найден`;
    return;
  }
  document.getElementById('search-profile-msg').textContent = '';

  const st = getUserStats(data);

  document.getElementById('modal-title').textContent = `Профиль: ${data.login}`;
  document.getElementById('profile-username').textContent = data.login;

  const isOn = isOnlineRecent(data.last_seen);
  const badge = document.getElementById('profile-online-badge');
  badge.textContent = isOn ? 'В сети' : 'Не в сети';
  badge.className = isOn ? 'badge-on' : 'badge-off';

  document.getElementById('elo-bullet-val').textContent = st.elo_bullet || 1200;
  document.getElementById('elo-blitz-val').textContent = st.elo_blitz || 1200;
  document.getElementById('elo-rapid-val').textContent = st.elo_rapid || 1200;
  document.getElementById('profile-stats').textContent = `Партий: ${st.games || 0} | Побед: ${st.wins || 0} | Поражений: ${st.losses || 0}`;
  document.getElementById('profile-bio-view').textContent = st.bio || 'Описание не заполнено.';

  const img = document.getElementById('profile-avatar-img');
  const placeholder = document.getElementById('profile-avatar-placeholder');
  if (data.avatar) {
    img.src = data.avatar;
    img.classList.remove('hidden');
    placeholder.classList.add('hidden');
  } else {
    img.src = '';
    img.classList.add('hidden');
    placeholder.classList.remove('hidden');
  }

  const editBox = document.getElementById('profile-edit-box');
  if (data.login === myLogin) {
    editBox.classList.remove('hidden');
    document.getElementById('profile-bio-input').value = st.bio || '';
    document.getElementById('avatar-file-input').value = '';
    pendingAvatarData = undefined;
    document.getElementById('profile-save-msg').textContent = '';
  } else {
    editBox.classList.add('hidden');
  }

  const historyEl = document.getElementById('profile-history');
  historyEl.innerHTML = '';
  const hist = safeParseJson(data.history, []);
  if (hist.length === 0) {
    historyEl.innerHTML = '<div class="history-row">Сетевых партий пока нет</div>';
  } else {
    for (const h of hist) {
      const row = document.createElement('div');
      row.className = 'history-row';
      const resClass = h.result === 'Победа' ? 'res-win' : (h.result === 'Поражение' ? 'res-loss' : 'res-draw');

      const leftSpan = document.createElement('span');
      leftSpan.textContent = `${h.date} | ${h.color} против `;
      const oppLink = document.createElement('span');
      oppLink.className = 'user-link';
      oppLink.textContent = h.opponent;
      oppLink.onclick = () => openProfile(h.opponent);
      leftSpan.appendChild(oppLink);
      leftSpan.appendChild(document.createTextNode(` (${h.tc})`));

      const rightSpan = document.createElement('span');
      rightSpan.className = resClass;
      rightSpan.textContent = `${h.result} [${h.delta}]`;

      row.appendChild(leftSpan);
      row.appendChild(rightSpan);
      historyEl.appendChild(row);
    }
  }

  document.getElementById('profile-modal').classList.remove('hidden');
}

function cropImageToSquare(file, callback) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const size = Math.min(img.width, img.height);
      const sx = (img.width - size) / 2;
      const sy = (img.height - size) / 2;
      const canvas = document.createElement('canvas');
      canvas.width = 168;
      canvas.height = 168;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, size, size, 0, 0, 168, 168);
      callback(canvas.toDataURL('image/webp', 0.8));
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

async function refreshGlobalLists() {
  const tc = parseTimeControl();
  const cat = getRatingCategory(tc.baseSec, tc.incSec);
  const field = getCategoryField(cat);

  let users = [];
  try {
    const res = await databases.listDocuments(DB_ID, COL_USERS, [Query.limit(100)]);
    users = res.documents || [];
  } catch {
    return;
  }

  const onlineCount = users.filter(u => isOnlineRecent(u.last_seen)).length;
  document.getElementById('online-counter').textContent = onlineCount;

  const sorted = users.slice().sort((a, b) => {
    const sa = getUserStats(a);
    const sb = getUserStats(b);
    return (sb[field] || 1200) - (sa[field] || 1200);
  }).slice(0, 10);

  const lbList = document.getElementById('leaderboard-list');
  lbList.innerHTML = '';
  if (sorted.length === 0) {
    lbList.innerHTML = '<li>Игроков пока нет</li>';
  } else {
    sorted.forEach((p, idx) => {
      const st = getUserStats(p);
      const li = document.createElement('li');
      const left = document.createElement('span');
      const isOn = isOnlineRecent(p.last_seen);
      left.innerHTML = `${idx + 1}. <span class="${isOn ? 'dot-on' : 'dot-off'}">•</span> `;
      const link = document.createElement('span');
      link.className = 'user-link';
      link.textContent = p.login;
      link.onclick = () => openProfile(p.login);
      left.appendChild(link);

      const right = document.createElement('span');
      right.textContent = `${st[field] || 1200} (${st.wins || 0}/${st.games || 0})`;
      li.appendChild(left);
      li.appendChild(right);
      lbList.appendChild(li);
    });
  }

  if (myLogin && myUserData) {
    const friendsArr = safeParseJson(myUserData.friends, []);
    const fList = document.getElementById('friends-list');
    fList.innerHTML = '';
    for (const fname of friendsArr) {
      const fRow = users.find(u => u.login === fname);
      const fSt = getUserStats(fRow);
      const isOn = fRow ? isOnlineRecent(fRow.last_seen) : false;
      const fElo = fRow ? (fSt[field] || 1200) : 1200;

      const li = document.createElement('li');
      const left = document.createElement('span');
      left.innerHTML = `<span class="${isOn ? 'dot-on' : 'dot-off'}">•</span> `;
      const link = document.createElement('span');
      link.className = 'user-link';
      link.textContent = fname;
      link.onclick = () => openProfile(fname);
      left.appendChild(link);
      left.appendChild(document.createTextNode(` (${fElo})`));
      li.appendChild(left);

      const delBtn = document.createElement('button');
      delBtn.className = 'classic-btn';
      delBtn.textContent = 'Убрать';
      delBtn.onclick = async () => {
        const nextFriends = friendsArr.filter(x => x !== fname);
        const res = await callServer({ action: 'update_profile', login: myLogin, friends: nextFriends });
        if (res.ok && res.user) {
          myUserData = res.user;
          refreshGlobalLists();
        }
      };
      li.appendChild(delBtn);
      fList.appendChild(li);
    }
  }
}

function replayMovesFromStrings(wMovesStr, bMovesStr) {
  const wList = (wMovesStr || '').trim().split(/\s+/).filter(Boolean);
  const bList = (bMovesStr || '').trim().split(/\s+/).filter(Boolean);
  const fullList = wList.length >= bList.length ? wList : bList;

  board = Array.from({ length: 8 }, () => Array(8).fill(EMPTY));
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) {
        if (r < 3) board[r][c] = B_MAN;
        else if (r > 4) board[r][c] = W_MAN;
      }
    }
  }
  turn = 1;
  moveHistory = [];
  lastMoveCells = [];
  kingOnlyQuietMoves = 0;
  positionCounts = new Map();
  positionCounts.set(getPositionKey(board, turn), 1);

  for (const notation of fullList) {
    const moves = getAllLegalMoves(board, turn);
    const found = moves.find(m => formatMoveNotation(m) === notation);
    if (!found) break;
    const movingPiece = board[found.from[0]][found.from[1]];
    const wasManMove = !isKing(movingPiece);
    const wasCapture = found.captured.length > 0;
    moveHistory.push(notation);
    lastMoveCells = [`${found.from[0]},${found.from[1]}`, `${found.to[0]},${found.to[1]}`];
    board = applyMove(board, found);
    turn = -turn;
    if (wasCapture || wasManMove || !hasOnlyKings(board)) kingOnlyQuietMoves = 0;
    else kingOnlyQuietMoves++;
    const pk = getPositionKey(board, turn);
    positionCounts.set(pk, (positionCounts.get(pk) || 0) + 1);
  }
  legalMoves = getAllLegalMoves(board, turn);
  lastProcessedMoveNum = moveHistory.length;
  updateMoveLog();
}

function leaveRoomSubscription() {
  if (roomUnsubscribe) {
    roomUnsubscribe();
    roomUnsubscribe = null;
  }
  if (roomPollTimer) {
    clearInterval(roomPollTimer);
    roomPollTimer = null;
  }
}

async function cancelSearchQueue() {
  if (queueTimer) {
    clearInterval(queueTimer);
    queueTimer = null;
  }
  if (myLogin) {
    try {
      await databases.deleteDocument(DB_ID, COL_QUEUE, myLogin);
    } catch {}
  }
  document.getElementById('quick-match-btn').classList.remove('hidden');
  document.getElementById('cancel-queue-btn').classList.add('hidden');
}

async function subscribeToRoom(roomCode, sideColor, isReconnect = false) {
  leaveRoomSubscription();
  currentRoomCode = roomCode;
  onlineColor = sideColor;
  if (!isReconnect) {
    lastProcessedMoveNum = 0;
    resultReported = false;
  }
  localStorage.setItem('checkers_active_room', JSON.stringify({ code: roomCode, color: sideColor }));

  const wDocId = `${roomCode}_W`;
  const bDocId = `${roomCode}_B`;
  const oppDocId = sideColor === 1 ? bDocId : wDocId;

  const syncOnce = async () => {
    try {
      const myDoc = await databases.getDocument(DB_ID, COL_ROOMS, sideColor === 1 ? wDocId : bDocId);
      myRoomState = getRoomState(myDoc);
    } catch {}
    try {
      const oppDoc = await databases.getDocument(DB_ID, COL_ROOMS, oppDocId);
      await handleOpponentRoomSnapshot(oppDoc, isReconnect);
    } catch {}
  };

  await syncOnce();

  roomUnsubscribe = awClient.subscribe(`databases.${DB_ID}.collections.${COL_ROOMS}.documents`, async (response) => {
    if (response.payload && response.payload.$id === oppDocId) {
      await handleOpponentRoomSnapshot(response.payload, false);
    }
  });

  roomPollTimer = setInterval(syncOnce, 2000);
}

async function handleOpponentRoomSnapshot(oppDoc, isReconnect = false) {
  const oppState = getRoomState(oppDoc);

  if (oppState.status === 'playing' && !onlineActive && oppDoc.white && oppDoc.black) {
    opponentName = onlineColor === 1 ? oppDoc.black : oppDoc.white;
    const tc = parseTimeControl(oppState.mode);
    baseTimeSec = tc.baseSec;
    incTimeSec = tc.incSec;
    document.getElementById('time-control').value = tc.raw;
    updateUserBadge();

    const cat = getRatingCategory(baseTimeSec, incTimeSec);
    const field = getCategoryField(cat);
    const oppData = await getUserDoc(opponentName);
    const oppSt = getUserStats(oppData);
    opponentElo = oppData ? (oppSt[field] || 1200) : 1200;

    if (onlineColor === 1) {
      await updateMyRoomState({ status: 'playing', mode: tc.raw }, { black: opponentName });
    }

    onlineActive = true;
    flipped = onlineColor === -1;
    document.getElementById('quick-match-btn').classList.remove('hidden');
    document.getElementById('cancel-queue-btn').classList.add('hidden');
    document.getElementById('room-info').classList.add('hidden');
    document.getElementById('net-msg').textContent = `Партия: ${myLogin} против ${opponentName}`;
    if (isReconnect) {
      let wDoc = null;
      let bDoc = null;
      try { wDoc = await databases.getDocument(DB_ID, COL_ROOMS, `${currentRoomCode}_W`); } catch {}
      try { bDoc = await databases.getDocument(DB_ID, COL_ROOMS, `${currentRoomCode}_B`); } catch {}
      replayMovesFromStrings(wDoc ? wDoc.moves : '', bDoc ? bDoc.moves : '');
      whiteTime = baseTimeSec;
      blackTime = baseTimeSec;
      updateStatus();
      render();
      startClock();
    } else {
      initBoard();
    }
    return;
  }

  if (oppState.move_num > lastProcessedMoveNum && oppState.last_move) {
    lastProcessedMoveNum = oppState.move_num;
    const isOpponentMove = (onlineColor === 1 && turn === -1) || (onlineColor === -1 && turn === 1);
    if (isOpponentMove) {
      executeTurn(oppState.last_move, true);
    }
  }

  if (oppState.draw_offer && oppState.draw_offer !== myLogin && !gameOver) {
    if (confirm(`Игрок ${oppState.draw_offer} предлагает ничью. Согласиться?`)) {
      await updateMyRoomState({
        status: 'finished',
        winner: 0,
        reason: 'Ничья по соглашению'
      });
      await finishOnlineGame(0, 'Ничья по соглашению');
    }
  }

  if (oppState.status === 'finished' && !resultReported) {
    await updateMyRoomState({
      status: 'finished',
      winner: oppState.winner,
      reason: oppState.reason || 'Партия завершена'
    });
    await finishOnlineGame(oppState.winner, oppState.reason || 'Партия завершена');
  }
}

async function startQuickMatch() {
  if (!myLogin || !myUserData || !myUserId) return;
  await cancelSearchQueue();
  leaveRoomSubscription();
  onlineActive = false;

  const tc = parseTimeControl();
  const cat = getRatingCategory(tc.baseSec, tc.incSec);
  const field = getCategoryField(cat);
  const st = getUserStats(myUserData);
  const myElo = st[field] || 1200;

  document.getElementById('quick-match-btn').classList.add('hidden');
  document.getElementById('cancel-queue-btn').classList.remove('hidden');
  document.getElementById('room-info').classList.add('hidden');
  queueJoinedAt = Date.now();

  try {
    await databases.deleteDocument(DB_ID, COL_QUEUE, myLogin);
  } catch {}

  await databases.createDocument(DB_ID, COL_QUEUE, myLogin, {
    user_id: myUserId,
    login: myLogin,
    elo: myElo,
    mode: tc.raw,
    created_at: queueJoinedAt
  }, [
    Permission.read(Role.users()),
    Permission.update(Role.user(myUserId)),
    Permission.delete(Role.user(myUserId))
  ]);

  queueTimer = setInterval(async () => {
    const waitSec = Math.floor((Date.now() - queueJoinedAt) / 1000);
    const range = Math.min(600, 100 + Math.floor(waitSec / 3) * 75);
    document.getElementById('net-msg').textContent = `Поиск соперника: диапазон ±${range} Эло (${waitSec}с)...`;

    try {
      const roomsRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.limit(30)]);
      const invitedDoc = (roomsRes.documents || []).find(r => {
        if (!r.$id.endsWith('_W')) return false;
        if (r.black !== myLogin) return false;
        const s = getRoomState(r);
        return s.status === 'playing' && s.updated_at >= queueJoinedAt - 2000;
      });

      if (invitedDoc) {
        const code = invitedDoc.$id.slice(0, -2);
        await cancelSearchQueue();
        const bState = {
          mode: tc.raw,
          status: 'playing',
          winner: 0,
          reason: '',
          draw_offer: '',
          move_num: 0,
          last_move: null,
          updated_at: Date.now()
        };
        await databases.createDocument(DB_ID, COL_ROOMS, `${code}_B`, {
          white: invitedDoc.white,
          black: myLogin,
          state: JSON.stringify(bState),
          moves: ''
        }, [
          Permission.read(Role.users()),
          Permission.update(Role.user(myUserId))
        ]);
        await subscribeToRoom(code, -1);
        return;
      }

      const qRes = await databases.listDocuments(DB_ID, COL_QUEUE, [
        Query.equal('mode', tc.raw),
        Query.limit(20)
      ]);
      const candidates = (qRes.documents || []).filter(c => {
        if (c.login === myLogin) return false;
        const cWait = Math.floor((Date.now() - c.created_at) / 1000);
        const cRange = Math.min(600, 100 + Math.floor(cWait / 3) * 75);
        const diff = Math.abs(c.elo - myElo);
        return diff <= range && diff <= cRange && cWait < 120;
      });

      if (candidates.length > 0) {
        const opp = candidates[0];
        if (myLogin > opp.login) return;

        await cancelSearchQueue();
        const code = Math.random().toString(36).substring(2, 7).toUpperCase();
        const wState = {
          mode: tc.raw,
          status: 'playing',
          winner: 0,
          reason: '',
          draw_offer: '',
          move_num: 0,
          last_move: null,
          updated_at: Date.now()
        };
        await databases.createDocument(DB_ID, COL_ROOMS, `${code}_W`, {
          white: myLogin,
          black: opp.login,
          state: JSON.stringify(wState),
          moves: ''
        }, [
          Permission.read(Role.users()),
          Permission.update(Role.user(myUserId))
        ]);
        await subscribeToRoom(code, 1);
      }
    } catch {}
  }, 1500);
}

async function joinRoomByCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || !myLogin || !myUserId) return;

  let wDoc = null;
  try {
    wDoc = await databases.getDocument(DB_ID, COL_ROOMS, `${code}_W`);
  } catch {
    document.getElementById('net-msg').textContent = 'Стол не найден';
    return;
  }

  const wState = getRoomState(wDoc);

  if (wDoc.white === myLogin || wDoc.black === myLogin) {
    document.getElementById('net-msg').textContent = 'Нельзя войти в собственную партию';
    return;
  }
  if (wState.status !== 'waiting' || wDoc.black) {
    document.getElementById('net-msg').textContent = 'Стол уже занят';
    return;
  }

  await cancelSearchQueue();
  const bState = {
    mode: wState.mode,
    status: 'playing',
    winner: 0,
    reason: '',
    draw_offer: '',
    move_num: 0,
    last_move: null,
    updated_at: Date.now()
  };
  await databases.createDocument(DB_ID, COL_ROOMS, `${code}_B`, {
    white: wDoc.white,
    black: myLogin,
    state: JSON.stringify(bState),
    moves: ''
  }, [
    Permission.read(Role.users()),
    Permission.update(Role.user(myUserId))
  ]);

  await subscribeToRoom(code, -1);
}

function initBoard() {
  board = Array.from({ length: 8 }, () => Array(8).fill(EMPTY));
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) {
        if (r < 3) board[r][c] = B_MAN;
        else if (r > 4) board[r][c] = W_MAN;
      }
    }
  }
  turn = 1;
  selected = null;
  gameOver = false;
  isAnimating = false;
  moveHistory = [];
  lastMoveCells = [];
  kingOnlyQuietMoves = 0;
  positionCounts = new Map();
  positionCounts.set(getPositionKey(board, turn), 1);

  document.getElementById('move-log').innerHTML = '';

  if (mode !== 'online' || !onlineActive) {
    const tc = parseTimeControl();
    baseTimeSec = tc.baseSec;
    incTimeSec = tc.incSec;
  }
  whiteTime = baseTimeSec;
  blackTime = baseTimeSec;

  legalMoves = getAllLegalMoves(board, turn);
  updateStatus();
  render();
  startClock();

  if (mode === 'bot' && turn !== playerColor) {
    setTimeout(makeBotMove, 300);
  }
}

function makeBotMove() {
  if (gameOver || mode !== 'bot' || turn === playerColor || isAnimating) return;
  const depth = parseInt(document.getElementById('bot-depth').value, 10);
  const chosen = getBestBotMove(board, turn, legalMoves, depth);
  if (chosen) executeTurn(chosen);
}

function getVisualCoords(r, c) {
  return {
    vr: flipped ? 7 - r : r,
    vc: flipped ? 7 - c : c
  };
}

function animateMoveSequence(move, pieceVal, callback) {
  const boardEl = document.getElementById('board');
  const startVis = getVisualCoords(move.from[0], move.from[1]);
  const startCell = boardEl.children[startVis.vr * 8 + startVis.vc];
  const origPiece = startCell ? startCell.querySelector('.piece') : null;

  if (!startCell || !origPiece) {
    callback();
    return;
  }

  for (const [cr, cc] of move.captured) {
    const capVis = getVisualCoords(cr, cc);
    const capCell = boardEl.children[capVis.vr * 8 + capVis.vc];
    if (capCell) capCell.classList.add('captured-flash');
  }

  const boardRect = boardEl.getBoundingClientRect();
  const startRect = origPiece.getBoundingClientRect();

  origPiece.style.visibility = 'hidden';

  const animPiece = document.createElement('div');
  animPiece.className = `piece anim-piece ${pieceVal > 0 ? 'white' : 'black'} ${isKing(pieceVal) ? 'king' : ''}`;
  animPiece.style.width = `${startRect.width}px`;
  animPiece.style.height = `${startRect.height}px`;
  animPiece.style.left = `${startRect.left - boardRect.left - boardEl.clientLeft}px`;
  animPiece.style.top = `${startRect.top - boardRect.top - boardEl.clientTop}px`;
  boardEl.appendChild(animPiece);

  const steps = move.path;
  let stepIdx = 0;
  let currentPiece = pieceVal;

  function runNextStep() {
    if (stepIdx >= steps.length) {
      animPiece.remove();
      callback();
      return;
    }

    const [tr, tc] = steps[stepIdx];
    const targetVis = getVisualCoords(tr, tc);
    const targetCell = boardEl.children[targetVis.vr * 8 + targetVis.vc];
    const targetRect = targetCell.getBoundingClientRect();

    const targetLeft = (targetRect.left - boardRect.left - boardEl.clientLeft) + (targetRect.width - startRect.width) / 2;
    const targetTop = (targetRect.top - boardRect.top - boardEl.clientTop) + (targetRect.height - startRect.height) / 2;

    requestAnimationFrame(() => {
      animPiece.style.transition = 'left 0.17s ease-in-out, top 0.17s ease-in-out';
      animPiece.style.left = `${targetLeft}px`;
      animPiece.style.top = `${targetTop}px`;
    });

    setTimeout(() => {
      if (promotes(currentPiece, tr)) {
        currentPiece = pieceOwner(currentPiece) === 1 ? W_KING : B_KING;
        animPiece.classList.add('king');
      }
      stepIdx++;
      runNextStep();
    }, 175);
  }

  runNextStep();
}

function executeTurn(move, fromNetwork = false) {
  if (isAnimating) return;
  isAnimating = true;

  const notation = formatMoveNotation(move);

  if (mode === 'online' && !fromNetwork && currentRoomCode) {
    lastProcessedMoveNum++;
    const nextMoves = [...moveHistory, notation].join(' ');
    updateMyRoomState(
      { move_num: lastProcessedMoveNum, last_move: move },
      { moves: nextMoves }
    );
  }

  const movingPiece = board[move.from[0]][move.from[1]];
  selected = null;

  animateMoveSequence(move, movingPiece, async () => {
    isAnimating = false;
    moveHistory.push(notation);
    updateMoveLog();

    if (baseTimeSec > 0 && incTimeSec > 0 && moveHistory.length > 1) {
      if (turn === 1) whiteTime += incTimeSec;
      else blackTime += incTimeSec;
    }

    lastMoveCells = [
      `${move.from[0]},${move.from[1]}`,
      `${move.to[0]},${move.to[1]}`
    ];

    const wasManMove = !isKing(movingPiece);
    const wasCapture = move.captured.length > 0;

    board = applyMove(board, move);
    turn = -turn;
    legalMoves = getAllLegalMoves(board, turn);

    if (wasCapture || wasManMove || !hasOnlyKings(board)) {
      kingOnlyQuietMoves = 0;
    } else {
      kingOnlyQuietMoves++;
    }

    const posKey = getPositionKey(board, turn);
    const repCount = (positionCounts.get(posKey) || 0) + 1;
    positionCounts.set(posKey, repCount);

    if (legalMoves.length === 0) {
      const winnerColor = -turn;
      if (mode === 'online' && onlineActive) {
        if (!fromNetwork && currentRoomCode) {
          await updateMyRoomState({
            status: 'finished',
            winner: winnerColor,
            reason: 'Партия завершена'
          });
        }
        await finishOnlineGame(winnerColor, 'Партия завершена');
      } else {
        finishLocalGame(winnerColor, 'Партия завершена');
      }
      return;
    }

    if (repCount >= 3) {
      if (mode === 'online' && onlineActive) {
        if (!fromNetwork && currentRoomCode) {
          await updateMyRoomState({
            status: 'finished',
            winner: 0,
            reason: 'Троекратное повторение позиции'
          });
        }
        await finishOnlineGame(0, 'Троекратное повторение позиции');
      } else {
        finishLocalGame(0, 'Троекратное повторение позиции');
      }
      return;
    }

    if (kingOnlyQuietMoves >= 30) {
      if (mode === 'online' && onlineActive) {
        if (!fromNetwork && currentRoomCode) {
          await updateMyRoomState({
            status: 'finished',
            winner: 0,
            reason: 'Правило 15 ходов'
          });
        }
        await finishOnlineGame(0, 'Правило 15 ходов');
      } else {
        finishLocalGame(0, 'Правило 15 ходов');
      }
      return;
    }

    updateStatus();
    updateClockUI();
    render();

    if (!gameOver && mode === 'bot' && turn !== playerColor) {
      setTimeout(makeBotMove, 220);
    }
  });
}

function updateMoveLog() {
  const logEl = document.getElementById('move-log');
  let html = '';
  for (let i = 0; i < moveHistory.length; i += 2) {
    const num = Math.floor(i / 2) + 1;
    const w = moveHistory[i] || '';
    const b = moveHistory[i + 1] || '';
    html += `<div>${num}. ${w} ${b}</div>`;
  }
  logEl.innerHTML = html;
  logEl.scrollTop = logEl.scrollHeight;
}

function handleCellClick(r, c) {
  if (gameOver || isAnimating) return;
  if (mode === 'bot' && turn !== playerColor) return;
  if (mode === 'online') {
    if (!onlineActive || turn !== onlineColor) return;
  }

  if (selected) {
    const matching = legalMoves.filter(
      m => m.from[0] === selected[0] && m.from[1] === selected[1] && m.to[0] === r && m.to[1] === c
    );
    if (matching.length > 0) {
      matching.sort((a, b) => b.captured.length - a.captured.length);
      executeTurn(matching[0]);
      return;
    }
  }

  if (pieceOwner(board[r][c]) === turn) {
    const hasMoves = legalMoves.some(m => m.from[0] === r && m.from[1] === c);
    if (hasMoves) {
      selected = [r, c];
      render();
    }
  }
}

function updateStatus() {
  const el = document.getElementById('status');
  if (gameOver) return;
  const mustCapture = legalMoves.some(m => m.captured.length > 0);
  let text = turn === 1 ? 'Ход белых' : 'Ход чёрных';
  if (mustCapture) text += ' [Обязательный бой]';
  if (mode === 'bot' && turn !== playerColor) text = 'Компьютер думает...';
  if (mode === 'online') {
    if (!onlineActive) text = 'Ожидание подключения соперника...';
    else text += turn === onlineColor ? ' (Ваш ход)' : ' (Ход соперника)';
  }
  el.textContent = text;
}

function render() {
  const boardEl = document.getElementById('board');
  boardEl.innerHTML = '';
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  const activeMoves = selected
    ? legalMoves.filter(m => m.from[0] === selected[0] && m.from[1] === selected[1])
    : [];
  const mustCapturePieces = showMustMoveHighlight
    ? legalMoves.filter(m => m.captured.length > 0).map(m => `${m.from[0]},${m.from[1]}`)
    : [];

  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const r = flipped ? 7 - i : i;
      const c = flipped ? 7 - j : j;
      const cell = document.createElement('div');
      const isDark = (r + c) % 2 === 1;
      cell.className = `cell ${isDark ? 'dark' : 'light'}`;

      if (lastMoveCells.includes(`${r},${c}`)) {
        cell.classList.add('last-move');
      }

      if (j === 0) {
        const rank = document.createElement('span');
        rank.className = 'coord rank';
        rank.textContent = 8 - r;
        cell.appendChild(rank);
      }
      if (i === 7) {
        const file = document.createElement('span');
        file.className = 'coord file';
        file.textContent = files[c];
        cell.appendChild(file);
      }

      if (selected && selected[0] === r && selected[1] === c) {
        cell.classList.add('selected');
      } else if (mustCapturePieces.includes(`${r},${c}`) && !gameOver) {
        cell.classList.add('must-move');
      }

      const hintMove = activeMoves.find(m => m.to[0] === r && m.to[1] === c);
      if (hintMove) {
        cell.classList.add(hintMove.captured.length > 0 ? 'hint-capture' : 'hint');
      }

      const p = board[r][c];
      if (p !== EMPTY) {
        const pieceEl = document.createElement('div');
        pieceEl.className = `piece ${p > 0 ? 'white' : 'black'} ${isKing(p) ? 'king' : ''}`;
        cell.appendChild(pieceEl);
      }

      cell.addEventListener('click', () => handleCellClick(r, c));
      boardEl.appendChild(cell);
    }
  }
}

function switchMode(newMode, resetBoard = true) {
  document.querySelectorAll('.nav-btn[data-mode]').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === newMode);
  });
  mode = newMode;
  document.getElementById('panel-bot').classList.toggle('hidden', mode !== 'bot');
  document.getElementById('panel-local').classList.toggle('hidden', mode !== 'local');
  document.getElementById('panel-online').classList.toggle('hidden', mode !== 'online');

  if (mode === 'bot') {
    playerColor = parseInt(document.getElementById('player-color').value, 10);
    flipped = playerColor === -1;
  } else if (mode === 'local') {
    flipped = false;
  }
  if (resetBoard) initBoard();
}

document.querySelectorAll('.nav-btn[data-mode]').forEach(btn => {
  btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

document.getElementById('open-settings-btn').addEventListener('click', () => {
  document.getElementById('settings-modal').classList.remove('hidden');
});

document.getElementById('close-settings-btn').addEventListener('click', () => {
  document.getElementById('settings-modal').classList.add('hidden');
});

document.getElementById('settings-modal').addEventListener('click', (e) => {
  if (e.target.id === 'settings-modal') {
    document.getElementById('settings-modal').classList.add('hidden');
  }
});

document.getElementById('theme-select').addEventListener('change', (e) => {
  const val = e.target.value;
  document.body.classList.toggle('dark-theme', val === 'dark');
  localStorage.setItem('checkers_theme', val);
});

document.getElementById('must-highlight-btn').addEventListener('click', (e) => {
  showMustMoveHighlight = !showMustMoveHighlight;
  localStorage.setItem('checkers_highlight', showMustMoveHighlight ? '1' : '0');
  e.target.textContent = showMustMoveHighlight ? 'Подсветка: Вкл' : 'Подсветка: Выкл';
  render();
});

document.getElementById('logout-btn').addEventListener('click', () => {
  logoutCleanup('Вы вышли из аккаунта');
});

document.getElementById('delete-account-btn').addEventListener('click', async () => {
  if (!myLogin) return;
  if (!confirm(`Безвозвратно удалить аккаунт "${myLogin}" из базы?`)) return;
  const target = myLogin;
  try {
    await databases.deleteDocument(DB_ID, COL_QUEUE, target);
  } catch {}
  await callServer({ action: 'delete_account', login: target });
  await logoutCleanup('Аккаунт удалён');
  refreshGlobalLists();
});

document.getElementById('reg-btn').addEventListener('click', async () => {
  const login = document.getElementById('auth-login').value.trim();
  const password = document.getElementById('auth-pass').value;
  if (!/^[a-zA-Z0-9_-]{3,16}$/.test(login) || password.length < 8) {
    document.getElementById('auth-msg').textContent = 'Логин 3-16 символов (латиница/цифры), пароль от 8';
    return;
  }
  const existing = await getUserDoc(login);
  if (existing) {
    document.getElementById('auth-msg').textContent = 'Этот логин уже занят';
    return;
  }

  const techEmail = `${login.toLowerCase()}@shashki.app`;
  try {
    try { await account.deleteSession('current'); } catch {}
    const acc = await account.create(ID.unique(), techEmail, password, login);
    await account.createEmailPasswordSession(techEmail, password);

    const res = await callServer({ action: 'init_profile', login });
    if (!res.ok || !res.user) {
      document.getElementById('auth-msg').textContent = res.error || 'Ошибка создания профиля';
      return;
    }
    await completeAuth(res.user, acc.$id);
  } catch (e) {
    document.getElementById('auth-msg').textContent = e && e.message ? e.message : 'Ошибка регистрации';
  }
});

document.getElementById('login-btn').addEventListener('click', async () => {
  const login = document.getElementById('auth-login').value.trim();
  const password = document.getElementById('auth-pass').value;
  if (!login || !password) return;

  const techEmail = `${login.toLowerCase()}@shashki.app`;
  try {
    try { await account.deleteSession('current'); } catch {}
    await account.createEmailPasswordSession(techEmail, password);
    const acc = await account.get();
    let user = await getUserDoc(acc.name || login);
    if (!user) {
      const res = await callServer({ action: 'init_profile', login: acc.name || login });
      if (res.ok) user = res.user;
    }
    if (!user) {
      document.getElementById('auth-msg').textContent = 'Профиль не найден';
      return;
    }
    await completeAuth(user, acc.$id);
  } catch {
    document.getElementById('auth-msg').textContent = 'Неверный логин или пароль';
  }
});

document.getElementById('search-profile-btn').addEventListener('click', () => {
  const target = document.getElementById('search-profile-input').value.trim();
  if (!target) return;
  openProfile(target);
});

document.getElementById('add-friend-btn').addEventListener('click', async () => {
  const target = document.getElementById('friend-input').value.trim();
  if (!target || !myLogin || !myUserData || target === myLogin) return;
  const targetRow = await getUserDoc(target);
  if (!targetRow) {
    document.getElementById('net-msg').textContent = 'Пользователь не найден';
    return;
  }
  const friendsArr = safeParseJson(myUserData.friends, []);
  if (!friendsArr.includes(target)) {
    friendsArr.push(target);
    const res = await callServer({ action: 'update_profile', login: myLogin, friends: friendsArr });
    if (res.ok && res.user) {
      myUserData = res.user;
      refreshGlobalLists();
    }
  }
  document.getElementById('friend-input').value = '';
});

document.getElementById('quick-match-btn').addEventListener('click', () => {
  startQuickMatch();
});

document.getElementById('cancel-queue-btn').addEventListener('click', async () => {
  await cancelSearchQueue();
  document.getElementById('net-msg').textContent = 'Поиск отменён';
});

document.getElementById('create-room-btn').addEventListener('click', async () => {
  if (!myLogin || !myUserId) return;
  await cancelSearchQueue();
  leaveRoomSubscription();
  onlineActive = false;

  const tc = parseTimeControl();
  const code = Math.random().toString(36).substring(2, 7).toUpperCase();
  const wState = {
    mode: tc.raw,
    status: 'waiting',
    winner: 0,
    reason: '',
    draw_offer: '',
    move_num: 0,
    last_move: null,
    updated_at: Date.now()
  };

  await databases.createDocument(DB_ID, COL_ROOMS, `${code}_W`, {
    white: myLogin,
    black: '',
    state: JSON.stringify(wState),
    moves: ''
  }, [
    Permission.read(Role.users()),
    Permission.update(Role.user(myUserId))
  ]);

  document.getElementById('room-code').textContent = code;
  document.getElementById('room-info').classList.remove('hidden');
  document.getElementById('net-msg').textContent = 'Ожидание соперника...';
  await subscribeToRoom(code, 1);
  updateStatus();
});

document.getElementById('copy-link-btn').addEventListener('click', () => {
  if (!currentRoomCode) return;
  const url = `${location.origin}${location.pathname}?room=${currentRoomCode}`;
  navigator.clipboard.writeText(url);
  document.getElementById('net-msg').textContent = 'Ссылка скопирована';
});

document.getElementById('join-room-btn').addEventListener('click', () => {
  joinRoomByCode(document.getElementById('join-code-input').value);
});

document.getElementById('time-control').addEventListener('change', () => {
  updateUserBadge();
  refreshGlobalLists();
  if (mode !== 'online' || !onlineActive) {
    initBoard();
  }
});

document.getElementById('player-color').addEventListener('change', (e) => {
  playerColor = parseInt(e.target.value, 10);
  flipped = playerColor === -1;
  initBoard();
});

document.getElementById('flip-btn').addEventListener('click', () => {
  flipped = !flipped;
  updateClockUI();
  render();
});

document.getElementById('restart-btn').addEventListener('click', () => {
  if (mode === 'online' && onlineActive) return;
  initBoard();
});

document.getElementById('draw-btn').addEventListener('click', async () => {
  if (gameOver) return;
  if (mode === 'online') {
    if (!onlineActive || !currentRoomCode || !myLogin) return;
    await updateMyRoomState({ draw_offer: myLogin });
    document.getElementById('net-msg').textContent = 'Предложение ничьей отправлено';
  } else if (mode === 'local') {
    if (confirm('Зафиксировать ничью по соглашению сторон?')) {
      finishLocalGame(0, 'Ничья по соглашению');
    }
  } else if (mode === 'bot') {
    const score = evaluateBoard(board);
    if (Math.abs(score) <= 45 && moveHistory.length >= 16) {
      finishLocalGame(0, 'Бот принял ничью');
    } else {
      alert('Компьютер отклоняет предложение ничьей.');
    }
  }
});

document.getElementById('resign-btn').addEventListener('click', async () => {
  if (gameOver) return;
  if (!confirm('Вы действительно хотите сдаться?')) return;
  if (mode === 'online') {
    if (!onlineActive || !currentRoomCode) return;
    const winnerColor = -onlineColor;
    await updateMyRoomState({
      status: 'finished',
      winner: winnerColor,
      reason: 'Соперник сдался'
    });
    await finishOnlineGame(winnerColor, 'Вы сдались');
  } else if (mode === 'bot') {
    finishLocalGame(-playerColor, 'Вы сдались');
  } else {
    finishLocalGame(-turn, 'Сдача партии');
  }
});

document.getElementById('my-profile-btn').addEventListener('click', () => {
  if (myLogin) openProfile(myLogin);
});

document.getElementById('close-profile-btn').addEventListener('click', () => {
  document.getElementById('profile-modal').classList.add('hidden');
});

document.getElementById('profile-modal').addEventListener('click', (e) => {
  if (e.target.id === 'profile-modal') {
    document.getElementById('profile-modal').classList.add('hidden');
  }
});

document.getElementById('avatar-file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  cropImageToSquare(file, (dataUrl) => {
    pendingAvatarData = dataUrl;
    const img = document.getElementById('profile-avatar-img');
    img.src = dataUrl;
    img.classList.remove('hidden');
    document.getElementById('profile-avatar-placeholder').classList.add('hidden');
  });
});

document.getElementById('remove-avatar-btn').addEventListener('click', () => {
  pendingAvatarData = '';
  document.getElementById('avatar-file-input').value = '';
  const img = document.getElementById('profile-avatar-img');
  img.src = '';
  img.classList.add('hidden');
  document.getElementById('profile-avatar-placeholder').classList.remove('hidden');
});

document.getElementById('save-profile-btn').addEventListener('click', async () => {
  if (!myLogin || !myUserData) return;
  const bio = document.getElementById('profile-bio-input').value.trim().slice(0, 240);
  const payload = { action: 'update_profile', login: myLogin, bio };
  if (pendingAvatarData !== undefined) {
    payload.avatar = pendingAvatarData;
  }
  const res = await callServer(payload);
  if (res.ok && res.user) {
    myUserData = res.user;
    document.getElementById('profile-bio-view').textContent = bio || 'Описание не заполнено.';
    document.getElementById('profile-save-msg').textContent = 'Профиль сохранён';
  }
});

setInterval(async () => {
  if (myLogin) {
    await callServer({ action: 'update_profile', login: myLogin, ping: true });
  }
  refreshGlobalLists();
}, 20000);

(async () => {
  await applySavedSettings();
  initBoard();
  await refreshGlobalLists();

  if (myLogin) {
    const savedRoom = safeParseJson(localStorage.getItem('checkers_active_room'), null);
    if (savedRoom && savedRoom.code) {
      try {
        const wCheck = await databases.getDocument(DB_ID, COL_ROOMS, `${savedRoom.code}_W`);
        const wSt = getRoomState(wCheck);
        if (wSt.status !== 'finished') {
          switchMode('online', false);
          if (wSt.status === 'waiting' && savedRoom.color === 1) {
            document.getElementById('room-code').textContent = savedRoom.code;
            document.getElementById('room-info').classList.remove('hidden');
            document.getElementById('net-msg').textContent = 'Ожидание соперника...';
          }
          await subscribeToRoom(savedRoom.code, savedRoom.color, true);
          return;
        }
      } catch {}
      localStorage.removeItem('checkers_active_room');
    }
  }

  const urlParams = new URLSearchParams(location.search);
  const inviteRoom = urlParams.get('room');
  if (inviteRoom) {
    switchMode('online', false);
    document.getElementById('join-code-input').value = inviteRoom.toUpperCase();
    if (myLogin) {
      await joinRoomByCode(inviteRoom);
    } else {
      document.getElementById('auth-msg').textContent = 'Войдите или зарегистрируйтесь, чтобы войти в стол ' + inviteRoom.toUpperCase();
    }
  }
})();
