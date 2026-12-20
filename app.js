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
let captureStepPath = [];
let legalMoves = [];
let gameOver = false;
let moveHistory = [];
let boardSnapshots = [];
let viewStep = null;
let lastMoveCells = [];
let isAnimating = false;
let showMustMoveHighlight = true;
let showMovableHighlight = false;
let soundEnabled = true;

let positionCounts = new Map();
let drawTracker = createDrawTracker();

let baseTimeSec = 180;
let incTimeSec = 2;
let whiteTime = 180;
let blackTime = 180;
let clockInterval = null;

let seriesTargetWins = 1;
let seriesMaxGames = 1;
let seriesScoreA = 0;
let seriesScoreB = 0;
let seriesGameNum = 1;
let seriesSideA = 1;
let seriesNextTimer = null;
let seriesCountdownInterval = null;
let seriesPauseSec = 3;
let lastMatchSummary = null;

let p2pPc = null;
let p2pDc = null;
let p2pSignalUnsub = null;
let p2pPollTimer = null;
let p2pActive = false;
let p2pIsHost = false;
let p2pColor = 1;
let p2pRoomId = null;

let myUserId = null;
let myLogin = null;
let myUserData = null;
let viewedProfileLogin = null;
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
let lastProcessedChatId = 0;
let resultReported = false;
let pendingAvatarData = undefined;
let activeInvitePopup = null;
let dismissedInviteCodes = new Set();
let otherPlayersOnline = false;

const SITE_COLORS = ['green', 'red', 'blue', 'cyan', 'purple', 'gray'];
const BOARD_THEMES = ['auto', 'classic-green', 'wood', 'tournament-blue', 'graphite'];

function applySiteTheme(colorName, modeName) {
    const color = SITE_COLORS.includes(colorName) ? colorName : (localStorage.getItem('checkers_theme_color') || 'green');
    const modeVal = (modeName === 'dark' || modeName === 'light') ? modeName : (localStorage.getItem('checkers_theme_mode') || 'light');

    document.body.classList.remove('dark-theme', ...SITE_COLORS.map(c => `color-${c}`));
    if (modeVal === 'dark') document.body.classList.add('dark-theme');
    if (color !== 'green') document.body.classList.add(`color-${color}`);

    localStorage.setItem('checkers_theme_color', color);
    localStorage.setItem('checkers_theme_mode', modeVal);

    const colorSel = document.getElementById('theme-color-select');
    const modeSel = document.getElementById('theme-mode-select');
    if (colorSel) colorSel.value = color;
    if (modeSel) modeSel.value = modeVal;
}

function applyBoardTheme(boardName) {
    const val = BOARD_THEMES.includes(boardName) ? boardName : 'auto';
    document.body.classList.remove(...BOARD_THEMES.map(b => `board-${b}`));
    if (val !== 'auto') {
        document.body.classList.add(`board-${val}`);
    }
    localStorage.setItem('checkers_board_theme', val);
    const sel = document.getElementById('board-theme-select');
    if (sel) sel.value = val;
}

function playGameSound(type) {
    if (!soundEnabled) return;
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        const now = ctx.currentTime;
        if (type === 'move') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(175, now);
            osc.frequency.exponentialRampToValueAtTime(95, now + 0.065);
            gain.gain.setValueAtTime(0.06, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
            osc.start(now);
            osc.stop(now + 0.065);
        } else if (type === 'capture') {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(210, now);
            osc.frequency.exponentialRampToValueAtTime(80, now + 0.1);
            gain.gain.setValueAtTime(0.08, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
            osc.start(now);
            osc.stop(now + 0.1);
        } else if (type === 'king') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(330, now);
            osc.frequency.setValueAtTime(440, now + 0.08);
            gain.gain.setValueAtTime(0.06, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
            osc.start(now);
            osc.stop(now + 0.2);
        } else if (type === 'notify') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(392, now);
            osc.frequency.setValueAtTime(494, now + 0.09);
            gain.gain.setValueAtTime(0.05, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
            osc.start(now);
            osc.stop(now + 0.22);
        }
    } catch {}
}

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
        bio: '',
        display_name: ''
    };
    if (!userDoc || !userDoc.stats) return def;
    return { ...def, ...safeParseJson(userDoc.stats, {}) };
}

function getDisplayName() {
    if (myUserData) {
        const st = getUserStats(myUserData);
        if (st.display_name && st.display_name.trim()) return st.display_name.trim().slice(0, 16);
    }
    const savedGuest = (localStorage.getItem('checkers_display_name') || '').trim().slice(0, 16);
    if (savedGuest) return savedGuest;
    return myLogin || 'Гость';
}

function getRoomState(roomDoc) {
    const def = {
        mode: '180|2',
        rated: true,
        invite: false,
        bo: 1,
        status: 'waiting',
        winner: 0,
        reason: '',
        draw_offer: '',
        move_num: 0,
        last_move: null,
        chat_id: 0,
        chat_sender: '',
        chat_text: '',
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
    return Date.now() - (lastSeen || 0) < 300000;
}

async function getUserDoc(login) {
    try {
        const res = await databases.listDocuments(DB_ID, COL_USERS, [
            Query.equal('$id', login),
            Query.limit(1)
        ]);
        return res.documents[0] || null;
    } catch {
        return null;
    }
}

function pluralizeRu(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const n1 = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (n1 > 1 && n1 < 5) return few;
    if (n1 === 1) return one;
    return many;
}

function formatCustomPauseUnit(sec) {
    return 'сек.';
}

function formatCountdownTimer(sec) {
    if (sec < 60) return `${sec} сек.`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseSeriesFormat(rawVal) {
    const sel = document.getElementById('series-format');
    let val = rawVal || (sel ? sel.value : '1|1');
    if (val === 'custom') {
        const wins = Math.max(1, Math.min(100, parseInt(document.getElementById('custom-series-wins').value, 10) || 4));
        const defaultMax = Math.min(100, wins * 2 - 1);
        const maxG = Math.max(wins, Math.min(100, parseInt(document.getElementById('custom-series-max').value, 10) || defaultMax));
        return { raw: `${wins}|${maxG}`, targetWins: wins, maxGames: maxG };
    }
    const parts = String(val).split('|');
    const wins = parseInt(parts[0], 10) || 1;
    const maxG = Math.min(100, parseInt(parts[1], 10) || (wins * 2 - 1));
    return { raw: `${wins}|${maxG}`, targetWins: wins, maxGames: maxG };
}

function applySeriesFormatRaw(rawVal) {
    const sel = document.getElementById('series-format');
    const customBox = document.getElementById('custom-series-box');
    const normalized = String(rawVal || '1|1').includes('|') ? String(rawVal) : `${rawVal}|${Number(rawVal) * 2 - 1}`;
    const hasOpt = Array.from(sel.options).some(o => o.value === normalized);
    if (hasOpt) {
        sel.value = normalized;
        customBox.classList.add('hidden');
    } else {
        const parts = normalized.split('|');
        const w = Math.max(1, parseInt(parts[0], 10) || 4);
        const m = Math.max(w, parseInt(parts[1], 10) || (w * 2 - 1));
        sel.value = 'custom';
        document.getElementById('custom-series-wins').value = w;
        document.getElementById('custom-series-max').value = m;
        customBox.classList.remove('hidden');
    }
}

function getSeriesFormatLabel(targetWins, maxGames) {
    if (targetWins <= 1 && maxGames <= 1) return 'Обычная партия (Bo1)';
    return `До ${targetWins} ${pluralizeRu(targetWins, 'победы', 'побед', 'побед')} (макс. ${maxGames})`;
}

function getSeriesPlayerNames() {
    const myShownName = getDisplayName();
    if (mode === 'bot') {
        return { nameA: myShownName === 'Гость' ? 'Вы' : myShownName, nameB: 'Компьютер' };
    }
    if (mode === 'local') {
        return { nameA: 'Игрок 1', nameB: 'Игрок 2' };
    }
    if (mode === 'online' && p2pActive) {
        return p2pIsHost
            ? { nameA: myShownName === 'Гость' ? 'Хост' : myShownName, nameB: opponentName || 'Соперник (P2P)' }
            : { nameA: opponentName || 'Хост (P2P)', nameB: myShownName === 'Гость' ? 'Гость' : myShownName };
    }
    if (mode === 'online' && onlineActive) {
        const isFirstWhite = (seriesGameNum % 2 === 1) ? (onlineColor === 1) : (onlineColor === -1);
        return isFirstWhite
            ? { nameA: myShownName, nameB: opponentName || 'Соперник' }
            : { nameA: opponentName || 'Соперник', nameB: myShownName };
    }
    return { nameA: 'Игрок 1', nameB: 'Игрок 2' };
}

function updateSeriesUI() {
    const isSeries = seriesTargetWins > 1 || seriesMaxGames > 1;
    const pauseWrap = document.getElementById('series-pause-wrap');
    if (pauseWrap) {
        pauseWrap.classList.toggle('hidden', !isSeries);
    }
    const bar = document.getElementById('series-bar');
    if (!bar) return;
    if (!isSeries) {
        bar.classList.add('hidden');
        return;
    }
    bar.classList.remove('hidden');
    const resetBtn = document.getElementById('reset-series-btn');
    if (resetBtn) {
        resetBtn.classList.toggle('hidden', mode === 'online');
    }
    const { nameA, nameB } = getSeriesPlayerNames();
    document.getElementById('series-title').textContent = `${getSeriesFormatLabel(seriesTargetWins, seriesMaxGames)} • Партия №${seriesGameNum}`;
    document.getElementById('series-score').textContent = `${nameA} ${seriesScoreA} : ${seriesScoreB} ${nameB}`;
}

function clearSeriesTimers() {
    if (seriesNextTimer) {
        clearTimeout(seriesNextTimer);
        seriesNextTimer = null;
    }
    if (seriesCountdownInterval) {
        clearInterval(seriesCountdownInterval);
        seriesCountdownInterval = null;
    }
    const startBtn = document.getElementById('start-now-btn');
    const acceptBtn = document.getElementById('accept-start-now-btn');
    if (startBtn) {
        startBtn.classList.add('hidden');
        startBtn.disabled = false;
        startBtn.textContent = 'Предложить начать сейчас';
    }
    if (acceptBtn) {
        acceptBtn.classList.add('hidden');
        acceptBtn.disabled = false;
    }
}

function resetSeriesState(newTargetWins = null, newMaxGames = null) {
    clearSeriesTimers();
    if (newTargetWins !== null) {
        seriesTargetWins = newTargetWins;
        seriesMaxGames = newMaxGames !== null ? newMaxGames : (newTargetWins * 2 - 1);
    } else {
        const parsed = parseSeriesFormat();
        seriesTargetWins = parsed.targetWins;
        seriesMaxGames = parsed.maxGames;
    }
    seriesScoreA = 0;
    seriesScoreB = 0;
    seriesGameNum = 1;

    if (mode === 'bot') {
        seriesSideA = parseInt(document.getElementById('player-color').value, 10) || 1;
        playerColor = seriesSideA;
        flipped = playerColor === -1;
    } else if (mode === 'local') {
        seriesSideA = 1;
        flipped = false;
    } else if (mode === 'online' && p2pActive) {
        seriesSideA = 1;
        p2pColor = p2pIsHost ? 1 : -1;
        flipped = p2pColor === -1;
    }
    updateSeriesUI();
}
function startNextSeriesGame() {
    clearSeriesTimers();
    seriesGameNum++;
    seriesSideA = -seriesSideA;

    if (mode === 'bot') {
        playerColor = seriesSideA;
        flipped = playerColor === -1;
        updateSeriesUI();
        initBoard();
    } else if (mode === 'local') {
        flipped = seriesSideA === -1;
        updateSeriesUI();
        initBoard();
    } else if (mode === 'online' && p2pActive) {
        p2pColor = p2pIsHost ? seriesSideA : -seriesSideA;
        flipped = p2pColor === -1;
        updateSeriesUI();
        initBoard();
    } else if (mode === 'online' && onlineActive) {
        onlineColor = -onlineColor;
        flipped = onlineColor === -1;
        resultReported = false;
        lastProcessedMoveNum = 0;
        updateSeriesUI();
        initBoard();
    }
}

function triggerSeriesNextGame() {
    clearSeriesTimers();
    if (mode === 'online' && p2pActive) {
        sendP2PMessage({ type: 'next_game' });
    } else if (mode === 'online' && onlineActive && currentRoomCode) {
        const nextCode = Math.random().toString(36).substring(2, 7).toUpperCase();
        sendP2POrServerNextSeries(nextCode);
    }
    startNextSeriesGame();
}

function processSeriesAfterGame(winnerColor, reasonText) {
    const isSeries = seriesTargetWins > 1 || seriesMaxGames > 1;
    if (isSeries) {
        if (winnerColor !== 0) {
            if (winnerColor === seriesSideA) seriesScoreA++;
            else seriesScoreB++;
        }
        updateSeriesUI();
    }

    const { nameA, nameB } = getSeriesPlayerNames();
    const decisivePlayed = seriesScoreA + seriesScoreB;
    const seriesFinished = !isSeries
        || seriesScoreA >= seriesTargetWins
        || seriesScoreB >= seriesTargetWins
        || decisivePlayed >= seriesMaxGames;

    lastMatchSummary = {
        mode,
        reason: reasonText,
        winnerColor,
        seriesTargetWins,
        seriesMaxGames,
        seriesScoreA,
        seriesScoreB,
        seriesFinished,
        nameA,
        nameB,
        movesCount: Math.ceil(moveHistory.length / 2),
        board: cloneBoardState(board),
        flipped
    };

    const shareBtn = document.getElementById('share-btn');
    if (shareBtn) shareBtn.classList.remove('hidden');

    if (!isSeries) return;

    const statusEl = document.getElementById('status');
    if (seriesFinished) {
        if (seriesScoreA === seriesScoreB) {
            statusEl.textContent = `Серия завершена вничью! (${seriesScoreA}:${seriesScoreB})`;
        } else {
            const seriesChampion = seriesScoreA > seriesScoreB ? nameA : nameB;
            statusEl.textContent = `Серия завершена! Победил ${seriesChampion} (${seriesScoreA}:${seriesScoreB})`;
        }
        return;
    }

    clearSeriesTimers();

    const startBtn = document.getElementById('start-now-btn');
    if (startBtn) {
        startBtn.classList.remove('hidden');
        startBtn.disabled = false;
        startBtn.textContent = (mode === 'online' && (p2pActive || onlineActive)) ? 'Предложить начать сейчас' : 'Начать сейчас';
    }

    let secLeft = seriesPauseSec || 3;
    const baseStatus = `${statusEl.textContent} | Счёт ${seriesScoreA}:${seriesScoreB}`;
    statusEl.textContent = `${baseStatus}. Следующая партия через ${formatCountdownTimer(secLeft)}`;

    seriesCountdownInterval = setInterval(() => {
        secLeft -= 1;
        if (secLeft > 0) {
            statusEl.textContent = `${baseStatus}. Следующая партия через ${formatCountdownTimer(secLeft)}`;
        } else {
            clearInterval(seriesCountdownInterval);
            seriesCountdownInterval = null;
        }
    }, 1000);

    if (mode !== 'online' || p2pIsHost || onlineColor === 1) {
        seriesNextTimer = setTimeout(triggerSeriesNextGame, secLeft * 1000);
    }
}

async function sendP2POrServerNextSeries(nextCode) {
    if (!myLogin || !myUserId || !opponentName) return;
    const tc = parseTimeControl();
    const nextColor = -onlineColor;
    const wName = nextColor === 1 ? myLogin : opponentName;
    const bName = nextColor === 1 ? opponentName : myLogin;

    await updateMyRoomState({ next_series_code: nextCode, next_series_color: -nextColor });

    if (nextColor === 1) {
        const wState = { mode: tc.raw, rated: true, invite: true, bo: seriesTargetWins, status: 'waiting', winner: 0, reason: '', draw_offer: '', move_num: 0, last_move: null, chat_id: 0, chat_sender: '', chat_text: '', updated_at: Date.now() };
        await databases.createDocument(DB_ID, COL_ROOMS, `${nextCode}_W`, {
            white: wName, black: bName, state: JSON.stringify(wState), moves: ''
        }, [Permission.read(Role.users()), Permission.update(Role.user(myUserId))]);
        await subscribeToRoom(nextCode, 1);
    } else {
        setTimeout(async () => {
            await acceptInviteCode(nextCode, wName, tc.raw, true, seriesTargetWins);
        }, 700);
    }
}

function cancelSeriesMatch(fromNetwork = false) {
    clearSeriesTimers();
    seriesTargetWins = 1;
    seriesMaxGames = 1;
    seriesScoreA = 0;
    seriesScoreB = 0;
    seriesGameNum = 1;

    const sel = document.getElementById('series-format');
    const customBox = document.getElementById('custom-series-box');
    if (sel) sel.value = '1|1';
    if (customBox) customBox.classList.add('hidden');

    updateSeriesUI();

    if (!fromNetwork) {
        if (mode === 'online' && p2pActive) {
            sendP2PMessage({ type: 'cancel_series' });
        } else if (mode === 'online' && onlineActive && currentRoomCode) {
            updateMyRoomState({ cancel_series: myLogin });
        }
    }

    const statusEl = document.getElementById('status');
    if (statusEl) {
        statusEl.textContent = fromNetwork
            ? 'Соперник отменил серию матчей'
            : 'Серия матчей отменена';
    }
}

function stopP2PSignaling() {
    if (p2pSignalUnsub) {
        const unsub = p2pSignalUnsub;
        p2pSignalUnsub = null;
        try {
            if (typeof unsub === 'function') unsub();
            else if (unsub && typeof unsub.unsubscribe === 'function') unsub.unsubscribe();
        } catch {}
    }
    if (p2pPollTimer) {
        clearInterval(p2pPollTimer);
        p2pPollTimer = null;
    }
}

function cleanupP2P(silent = false) {
    stopP2PSignaling();
    const roomToClean = p2pRoomId;
    const wasHost = p2pIsHost;

    if (p2pDc) {
        try { p2pDc.close(); } catch {}
        p2pDc = null;
    }
    if (p2pPc) {
        try { p2pPc.close(); } catch {}
        p2pPc = null;
    }
    if (roomToClean) {
        const docId = `P2P_${roomToClean}_${wasHost ? 'W' : 'B'}`;
        databases.deleteDocument(DB_ID, COL_ROOMS, docId).catch(() => {});
    }

    p2pActive = false;
    p2pIsHost = false;
    p2pRoomId = null;

    const linkBox = document.getElementById('p2p-link-box');
    const discBtn = document.getElementById('disconnect-p2p-btn');
    const createBtn = document.getElementById('create-p2p-btn');
    if (linkBox) linkBox.classList.add('hidden');
    if (discBtn) discBtn.classList.add('hidden');
    if (createBtn) createBtn.classList.remove('hidden');

    if (!silent) {
        const msg = document.getElementById('p2p-msg');
        if (msg) msg.textContent = 'P2P-соединение закрыто';
    }
}

function sendP2PMessage(payload) {
    if (p2pDc && p2pDc.readyState === 'open') {
        try {
            p2pDc.send(JSON.stringify(payload));
        } catch {}
    }
}

function waitIceGatheringComplete(pc, timeoutMs = 4500) {
    return new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') {
            resolve();
            return;
        }
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            pc.removeEventListener('icegatheringstatechange', onState);
            resolve();
        };
        const onState = () => {
            if (pc.iceGatheringState === 'complete') finish();
        };
        pc.addEventListener('icegatheringstatechange', onState);
        setTimeout(finish, timeoutMs);
    });
}

function setupP2PDataChannel(dc) {
    p2pDc = dc;

    dc.onopen = () => {
        stopP2PSignaling();
        p2pActive = true;
        document.getElementById('disconnect-p2p-btn').classList.remove('hidden');
        document.getElementById('chat-messages').innerHTML = '';
        document.getElementById('chat-box').classList.remove('hidden');

        if (p2pIsHost) {
            const tc = parseTimeControl();
            const sf = parseSeriesFormat();
            resetSeriesState(sf.targetWins, sf.maxGames);
            p2pColor = 1;
            flipped = false;
            document.getElementById('p2p-msg').textContent = 'Соперник подключился по P2P! Игра началась.';
            sendP2PMessage({
                type: 'init',
                tc: tc.raw,
                boRaw: sf.raw,
                pause: seriesPauseSec,
                senderName: getDisplayName()
            });
            playGameSound('notify');
            initBoard();
            databases.deleteDocument(DB_ID, COL_ROOMS, `P2P_${p2pRoomId}_W`).catch(() => {});
        } else {
            document.getElementById('p2p-msg').textContent = 'Подключено к хосту по P2P!';
            sendP2PMessage({
                type: 'hello',
                senderName: getDisplayName()
            });
            databases.deleteDocument(DB_ID, COL_ROOMS, `P2P_${p2pRoomId}_B`).catch(() => {});
        }
    };

    dc.onmessage = (event) => {
        const data = safeParseJson(event.data, null);
        if (!data || typeof data !== 'object') return;

        if (data.type === 'init') {
            if (data.senderName) opponentName = String(data.senderName).slice(0, 16);
            if (data.tc) {
                applyTimeControlRaw(data.tc);
            }
            if (data.pause) {
                seriesPauseSec = parseInt(data.pause, 10) || 3;
            }
            if (data.boRaw) {
                applySeriesFormatRaw(data.boRaw);
                const parsed = parseSeriesFormat(data.boRaw);
                resetSeriesState(parsed.targetWins, parsed.maxGames);
            } else {
                resetSeriesState(1, 1);
            }
            p2pColor = -1;
            flipped = true;
            playGameSound('notify');
            initBoard();
        } else if (data.type === 'hello') {
            if (data.senderName) {
                opponentName = String(data.senderName).slice(0, 16);
                updateClockUI();
                updateSeriesUI();
            }
        } else if (data.type === 'move' && data.move) {
            viewStep = null;
            executeTurn(data.move, true);
        } else if (data.type === 'chat' && data.text) {
            appendChatMessage(data.sender || opponentName || 'Соперник', data.text);
            playGameSound('notify');
        } else if (data.type === 'draw_offer') {
            if (!gameOver && confirm('Соперник (P2P) предлагает ничью. Согласиться?')) {
                sendP2PMessage({ type: 'draw_accept' });
                finishLocalGame(0, 'Ничья по соглашению (P2P)');
            }
        } else if (data.type === 'draw_accept') {
            if (!gameOver) {
                finishLocalGame(0, 'Ничья по соглашению (P2P)');
            }
        } else if (data.type === 'resign') {
            if (!gameOver) {
                finishLocalGame(p2pColor, 'Соперник сдался (P2P)');
            }
        } else if (data.type === 'timeout') {
            if (!gameOver) {
                finishLocalGame(data.winnerColor, 'Время вышло (P2P)');
            }
        } else if (data.type === 'start_now_offer') {
            if (gameOver) {
                const startBtn = document.getElementById('start-now-btn');
                const acceptBtn = document.getElementById('accept-start-now-btn');
                if (startBtn) startBtn.classList.add('hidden');
                if (acceptBtn) acceptBtn.classList.remove('hidden');
                playGameSound('notify');
            }
        } else if (data.type === 'start_now_accept') {
            if (gameOver) {
                triggerSeriesNextGame();
            }
        } else if (data.type === 'cancel_series') {
            cancelSeriesMatch(true);
        } else if (data.type === 'next_game') {
            startNextSeriesGame();
        } else if (data.type === 'reset_series') {
            const parsed = parseSeriesFormat(data.boRaw || '1|1');
            resetSeriesState(parsed.targetWins, parsed.maxGames);
            initBoard();
        }
    };

    dc.onclose = () => {
        if (p2pActive) {
            document.getElementById('p2p-msg').textContent = 'Соперник отключился от P2P-комнаты';
            p2pActive = false;
            stopClock();
            updateStatus();
        }
    };

    dc.onerror = () => {
        document.getElementById('p2p-msg').textContent = 'Ошибка P2P-канала';
    };
}

async function createP2PRoom() {
    if (typeof RTCPeerConnection === 'undefined') {
        document.getElementById('p2p-msg').textContent = 'Ошибка: браузер не поддерживает WebRTC';
        return;
    }
    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;
    opponentName = null;

    const shortCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    p2pIsHost = true;
    p2pRoomId = shortCode;

    document.getElementById('p2p-msg').textContent = 'Создание P2P-комнаты...';
    document.getElementById('create-p2p-btn').classList.add('hidden');

    try {
        p2pPc = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });

        p2pPc.onconnectionstatechange = () => {
            if (p2pPc && (p2pPc.connectionState === 'failed' || p2pPc.connectionState === 'disconnected')) {
                if (p2pActive) {
                    document.getElementById('p2p-msg').textContent = 'P2P-соединение прервано';
                    p2pActive = false;
                    stopClock();
                    updateStatus();
                }
            }
        };

        const dc = p2pPc.createDataChannel('shashki-p2p', { ordered: true });
        setupP2PDataChannel(dc);

        const offer = await p2pPc.createOffer();
        await p2pPc.setLocalDescription(offer);
        await waitIceGatheringComplete(p2pPc);

        const wDocId = `P2P_${shortCode}_W`;
        const bDocId = `P2P_${shortCode}_B`;
        const signalPayload = {
            p2p: true,
            sdp: p2pPc.localDescription.sdp,
            type: p2pPc.localDescription.type,
            created_at: Date.now()
        };

        await databases.createDocument(DB_ID, COL_ROOMS, wDocId, {
            white: 'p2p_host',
            black: '',
            state: JSON.stringify(signalPayload),
            moves: ''
        }, [
            Permission.read(Role.any()),
            Permission.delete(Role.any())
        ]);

        const shareUrl = `${location.origin}${location.pathname}?p2p=${shortCode}`;
        document.getElementById('p2p-share-url').value = shareUrl;
        document.getElementById('p2p-link-box').classList.remove('hidden');
        document.getElementById('disconnect-p2p-btn').classList.remove('hidden');
        document.getElementById('p2p-msg').textContent = 'Комната готова! Отправьте ссылку другу (регистрация не нужна).';
        updateStatus();

        let answerApplied = false;
        const applyGuestAnswer = async (doc) => {
            if (answerApplied || !p2pPc || !doc || !doc.state) return;
            const ans = safeParseJson(doc.state, null);
            if (ans && ans.sdp && ans.type === 'answer') {
                answerApplied = true;
                stopP2PSignaling();
                await p2pPc.setRemoteDescription(new RTCSessionDescription({ type: ans.type, sdp: ans.sdp }));
            }
        };

        p2pSignalUnsub = awClient.subscribe(`databases.${DB_ID}.collections.${COL_ROOMS}.documents`, async (res) => {
            if (res.payload && res.payload.$id === bDocId) {
                await applyGuestAnswer(res.payload);
            }
        });

        p2pPollTimer = setInterval(async () => {
            if (answerApplied || !p2pPc) return;
            try {
                const list = await databases.listDocuments(DB_ID, COL_ROOMS, [
                    Query.equal('$id', bDocId),
                    Query.limit(1)
                ]);
                if (list.documents[0]) {
                    await applyGuestAnswer(list.documents[0]);
                }
            } catch {}
        }, 2000);
    } catch {
        document.getElementById('p2p-msg').textContent = 'Ошибка создания P2P-комнаты';
        cleanupP2P(true);
    }
}

async function joinP2PRoom(rawCode) {
    if (typeof RTCPeerConnection === 'undefined') {
        document.getElementById('p2p-msg').textContent = 'Ошибка: браузер не поддерживает WebRTC';
        return;
    }
    let clean = String(rawCode || '').trim();
    if (clean.includes('p2p=')) {
        try {
            const u = new URL(clean);
            clean = u.searchParams.get('p2p') || clean;
        } catch {}
    }
    clean = clean.replace(/^shashki-p2p-/i, '').toUpperCase();
    if (!clean) return;

    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;
    opponentName = null;
    p2pIsHost = false;
    p2pRoomId = clean;

    document.getElementById('p2p-msg').textContent = `Подключение к P2P-комнате ${clean}...`;
    document.getElementById('create-p2p-btn').classList.add('hidden');

    try {
        const wDocId = `P2P_${clean}_W`;
        const bDocId = `P2P_${clean}_B`;
        const wList = await databases.listDocuments(DB_ID, COL_ROOMS, [
            Query.equal('$id', wDocId),
            Query.limit(1)
        ]);
        const wDoc = wList.documents[0];
        if (!wDoc) {
            document.getElementById('p2p-msg').textContent = `Комната ${clean} не найдена`;
            cleanupP2P(true);
            return;
        }

        const offerData = safeParseJson(wDoc.state, null);
        if (!offerData || !offerData.sdp) {
            document.getElementById('p2p-msg').textContent = `Комната ${clean} повреждена`;
            cleanupP2P(true);
            return;
        }

        p2pPc = new RTCPeerConnection({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        });

        p2pPc.ondatachannel = (event) => {
            setupP2PDataChannel(event.channel);
        };

        p2pPc.onconnectionstatechange = () => {
            if (p2pPc && (p2pPc.connectionState === 'failed' || p2pPc.connectionState === 'disconnected')) {
                if (p2pActive) {
                    document.getElementById('p2p-msg').textContent = 'P2P-соединение прервано';
                    p2pActive = false;
                    stopClock();
                    updateStatus();
                }
            }
        };

        await p2pPc.setRemoteDescription(new RTCSessionDescription({ type: offerData.type || 'offer', sdp: offerData.sdp }));
        const answer = await p2pPc.createAnswer();
        await p2pPc.setLocalDescription(answer);
        await waitIceGatheringComplete(p2pPc);

        const ansPayload = {
            p2p: true,
            sdp: p2pPc.localDescription.sdp,
            type: p2pPc.localDescription.type,
            created_at: Date.now()
        };

        try {
            await databases.deleteDocument(DB_ID, COL_ROOMS, bDocId);
        } catch {}

        await databases.createDocument(DB_ID, COL_ROOMS, bDocId, {
            white: 'p2p_host',
            black: 'p2p_guest',
            state: JSON.stringify(ansPayload),
            moves: ''
        }, [
            Permission.read(Role.any()),
            Permission.delete(Role.any())
        ]);

        document.getElementById('disconnect-p2p-btn').classList.remove('hidden');
    } catch {
        document.getElementById('p2p-msg').textContent = `Не удалось подключиться к комнате ${clean}`;
        cleanupP2P(true);
    }
}
async function applySavedSettings() {
    const savedColor = localStorage.getItem('checkers_theme_color') || 'green';
    const savedMode = localStorage.getItem('checkers_theme_mode') || 'light';
    applySiteTheme(savedColor, savedMode);

    const savedBoardTheme = localStorage.getItem('checkers_board_theme') || 'auto';
    applyBoardTheme(savedBoardTheme);

    const savedHighlight = localStorage.getItem('checkers_highlight');
    if (savedHighlight !== null) showMustMoveHighlight = savedHighlight === '1';
    document.getElementById('must-highlight-btn').textContent = showMustMoveHighlight ? 'Подсветка: Вкл' : 'Подсветка: Выкл';

    const savedMovable = localStorage.getItem('checkers_movable');
    if (savedMovable !== null) showMovableHighlight = savedMovable === '1';
    document.getElementById('movable-highlight-btn').textContent = showMovableHighlight ? 'Доступные: Вкл' : 'Доступные: Выкл';

    const savedSound = localStorage.getItem('checkers_sound');
    if (savedSound !== null) soundEnabled = savedSound === '1';
    document.getElementById('sound-toggle-btn').textContent = soundEnabled ? 'Звук: Вкл' : 'Звук: Выкл';

    const savedPause = localStorage.getItem('checkers_series_pause');
    if (savedPause !== null) {
        const parsedPause = parseInt(savedPause, 10);
        if (!isNaN(parsedPause) && parsedPause >= 1) {
            seriesPauseSec = parsedPause;
        }
    }
    const pauseSel = document.getElementById('series-pause-select');
    if (pauseSel) {
        const presetValues = ['3', '15', '60', '180', '300', '900'];
        if (presetValues.includes(String(seriesPauseSec))) {
            pauseSel.value = String(seriesPauseSec);
            document.getElementById('custom-pause-box').classList.add('hidden');
        } else {
            pauseSel.value = 'custom';
            document.getElementById('custom-pause-box').classList.remove('hidden');
            document.getElementById('custom-pause-input').value = seriesPauseSec;
            const unitEl = document.getElementById('custom-pause-unit');
            if (unitEl) unitEl.textContent = formatCustomPauseUnit(seriesPauseSec);
        }
    }

    const savedCustomTc = localStorage.getItem('checkers_custom_tc');
    if (savedCustomTc) {
        applyTimeControlRaw(savedCustomTc);
    }

    const guestNickEl = document.getElementById('guest-nick-input');
    if (guestNickEl) {
        const savedNick = (localStorage.getItem('checkers_display_name') || '').slice(0, 16);
        guestNickEl.value = savedNick;
        if (savedNick) {
            document.getElementById('nav-user-status').textContent = savedNick;
        }
    }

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

function cloneBoardState(b) {
    return b.map(row => row.slice());
}

function hasOnlyKings(b) {
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            if (Math.abs(b[r][c]) === 1) return false;
        }
    }
    return true;
}

function getCapturedSummary(targetBoard) {
    const b = targetBoard || board;
    let wCount = 0;
    let bCount = 0;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            if (b[r][c] > 0) wCount++;
            else if (b[r][c] < 0) bCount++;
        }
    }
    return {
        capturedByWhite: Math.max(0, 12 - bCount),
        capturedByBlack: Math.max(0, 12 - wCount),
        diff: wCount - bCount
    };
}

function parseTimeControl(rawMode) {
    const sel = document.getElementById('time-control');
    let val = rawMode || (sel ? sel.value : '180|2');
    if (val === 'custom') {
        const mins = Math.max(1, Math.min(180, parseInt(document.getElementById('custom-min-input').value, 10) || 7));
        const inc = Math.max(0, Math.min(60, parseInt(document.getElementById('custom-inc-input').value, 10) || 0));
        val = `${mins * 60}|${inc}`;
    }
    const parts = val.split('|');
    return {
        raw: val,
        baseSec: parseInt(parts[0], 10) || 0,
        incSec: parseInt(parts[1], 10) || 0
    };
}

function applyTimeControlRaw(rawVal) {
    const sel = document.getElementById('time-control');
    const customBox = document.getElementById('custom-time-box');
    const hasOption = Array.from(sel.options).some(o => o.value === rawVal);
    if (hasOption) {
        sel.value = rawVal;
        customBox.classList.add('hidden');
    } else {
        const parts = String(rawVal || '180|2').split('|');
        const bSec = parseInt(parts[0], 10) || 180;
        const iSec = parseInt(parts[1], 10) || 0;
        sel.value = 'custom';
        document.getElementById('custom-min-input').value = Math.max(1, Math.round(bSec / 60));
        document.getElementById('custom-inc-input').value = Math.max(0, iSec);
        customBox.classList.remove('hidden');
    }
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
    const myShownName = getDisplayName();

    const setPlayerLabel = (el, color) => {
        el.innerHTML = '';
        if (mode === 'online' && onlineActive) {
            const targetLogin = color === onlineColor ? myLogin : opponentName;
            const targetShown = color === onlineColor ? myShownName : (opponentName || 'Игрок');
            const targetElo = color === onlineColor ? myCurrentElo : opponentElo;
            const link = document.createElement('span');
            link.className = 'user-link';
            link.textContent = targetShown;
            link.onclick = () => { if (targetLogin) openProfile(targetLogin); };
            el.appendChild(link);
            el.appendChild(document.createTextNode(` (${targetElo})`));
            return;
        }
        if (mode === 'online' && p2pActive) {
            const side = color === 1 ? 'Белые' : 'Чёрные';
            const oppLabel = opponentName || 'Соперник';
            const meLabel = myShownName === 'Гость' ? 'Вы' : myShownName;
            el.textContent = color === p2pColor ? `${side} (${meLabel} • P2P)` : `${side} (${oppLabel} • P2P)`;
            return;
        }
        if (mode === 'bot') {
            const side = color === 1 ? 'Белые' : 'Чёрные';
            const meLabel = myShownName === 'Гость' ? 'Вы' : myShownName;
            el.textContent = color === playerColor ? `${side} (${meLabel})` : `${side} (Бот)`;
            return;
        }
        el.textContent = color === 1 ? 'Белые' : 'Чёрные';
    };

    setPlayerLabel(topNameEl, topColor);
    setPlayerLabel(bottomNameEl, bottomColor);

    const activeBoard = viewStep !== null && boardSnapshots[viewStep] ? boardSnapshots[viewStep].board : board;
    const { capturedByWhite, capturedByBlack, diff } = getCapturedSummary(activeBoard);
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
    if (mode === 'online' && !onlineActive && !p2pActive) return;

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
    } else if (mode === 'online' && p2pActive) {
        if (p2pColor === winnerColor) {
            sendP2PMessage({ type: 'timeout', winnerColor });
        }
        finishLocalGame(winnerColor, 'Время вышло (P2P)');
    } else {
        finishLocalGame(winnerColor, 'Время вышло');
    }
}

function finishLocalGame(winnerColor, reasonText) {
    if (gameOver) return;
    gameOver = true;
    stopClock();
    playGameSound('notify');
    if (winnerColor === 0) {
        document.getElementById('status').textContent = `Ничья! (${reasonText})`;
    } else {
        const winnerName = winnerColor === 1 ? 'Белые' : 'Чёрные';
        document.getElementById('status').textContent = `${reasonText}. Победили: ${winnerName}`;
    }
    processSeriesAfterGame(winnerColor, reasonText);
    updateClockUI();
    render();
}

async function finishOnlineGame(winnerColor, reasonText) {
    localStorage.removeItem('checkers_active_room');
    if (resultReported) return;
    resultReported = true;
    gameOver = true;
    stopClock();
    playGameSound('notify');
    document.getElementById('rematch-btn').classList.remove('hidden');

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
        const wasRated = res.rated !== false && cat !== null;

        if (res.ok && res.user) {
            myUserData = res.user;
            updateUserBadge();
            const delta = res.delta || 0;
            deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
            newCatElo = getUserStats(myUserData)[field] || 1200;
        }

        const suffix = wasRated ? ` (Эло ${catTitle}: ${deltaStr})` : ' (Товарищеская)';
        if (winnerColor === 0) {
            document.getElementById('status').textContent = `${reasonText}. Ничья${suffix}`;
        } else {
            const winnerName = winnerColor === 1 ? 'Белые' : 'Чёрные';
            document.getElementById('status').textContent = `${reasonText}. Победили: ${winnerName}${suffix}`;
        }
        document.getElementById('net-msg').textContent = wasRated ? `Текущий рейтинг (${catTitle}): ${newCatElo}` : 'Партия завершена';
        refreshGlobalLists();
    }

    processSeriesAfterGame(winnerColor, reasonText);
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
    document.getElementById('panel-invites').classList.remove('hidden');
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
    const savedNick = (localStorage.getItem('checkers_display_name') || '').trim().slice(0, 16);
    badge.textContent = savedNick || 'Гость';
    badge.classList.remove('clickable');
    badge.onclick = null;

    document.getElementById('auth-login').value = '';
    document.getElementById('auth-pass').value = '';
    document.getElementById('auth-msg').textContent = msgText || '';
    document.getElementById('room-info').classList.add('hidden');
    if (!p2pActive) document.getElementById('chat-box').classList.add('hidden');
    document.getElementById('rematch-btn').classList.add('hidden');
    document.getElementById('auth-box').classList.remove('hidden');
    document.getElementById('lobby-box').classList.add('hidden');
    document.getElementById('panel-invites').classList.add('hidden');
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
        const shown = getDisplayName();
        badge.textContent = `${shown} [${title}: ${eloVal}]`;
        badge.classList.add('clickable');
        badge.onclick = () => openProfile(myLogin);
    }
}

async function toggleFriend(targetLogin) {
    if (!myLogin || !myUserData || !targetLogin || targetLogin === myLogin) return;
    const friendsArr = safeParseJson(myUserData.friends, []);
    const exists = friendsArr.includes(targetLogin);
    const nextFriends = exists ? friendsArr.filter(x => x !== targetLogin) : [...friendsArr, targetLogin];
    const res = await callServer({ action: 'update_profile', login: myLogin, friends: nextFriends });
    if (res.ok && res.user) {
        myUserData = res.user;
        refreshGlobalLists();
        if (viewedProfileLogin === targetLogin) {
            const btn = document.getElementById('profile-friend-toggle-btn');
            btn.textContent = nextFriends.includes(targetLogin) ? 'Удалить из друзей' : 'Добавить в друзья';
        }
    }
}

async function sendDirectInvite(targetLogin) {
    if (!myLogin || !myUserId || !targetLogin || targetLogin === myLogin) return;
    await cancelSearchQueue();
    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;

    const tc = parseTimeControl();
    const sf = parseSeriesFormat();
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    const wState = {
        mode: tc.raw,
        rated: true,
        invite: true,
        bo: sf.targetWins,
        boRaw: sf.raw,
        status: 'waiting',
        winner: 0,
        reason: '',
        draw_offer: '',
        move_num: 0,
        last_move: null,
        chat_id: 0,
        chat_sender: '',
        chat_text: '',
        updated_at: Date.now()
    };

    await databases.createDocument(DB_ID, COL_ROOMS, `${code}_W`, {
        white: myLogin,
        black: targetLogin,
        state: JSON.stringify(wState),
        moves: ''
    }, [
        Permission.read(Role.users()),
        Permission.update(Role.user(myUserId))
    ]);

    resetSeriesState(sf.targetWins, sf.maxGames);
    document.getElementById('profile-modal').classList.add('hidden');
    switchMode('online', false);
    document.getElementById('room-code').textContent = code;
    document.getElementById('room-info').classList.remove('hidden');
    document.getElementById('net-msg').textContent = `Рейтинговое приглашение отправлено игроку ${targetLogin}...`;
    await subscribeToRoom(code, 1);
    updateStatus();
}

async function acceptInviteCode(code, whiteName, rawMode, isRated, boVal = 1) {
    if (!myLogin || !myUserId || !code) return;
    await cancelSearchQueue();
    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;

    const bState = {
        mode: rawMode || '180|2',
        rated: true,
        invite: true,
        bo: boVal || 1,
        status: 'playing',
        winner: 0,
        reason: '',
        draw_offer: '',
        move_num: 0,
        last_move: null,
        chat_id: 0,
        chat_sender: '',
        chat_text: '',
        updated_at: Date.now()
    };

    try {
        await databases.createDocument(DB_ID, COL_ROOMS, `${code}_B`, {
            white: whiteName,
            black: myLogin,
            state: JSON.stringify(bState),
            moves: ''
        }, [
            Permission.read(Role.users()),
            Permission.update(Role.user(myUserId))
        ]);
        document.getElementById('invite-popup-modal').classList.add('hidden');
        activeInvitePopup = null;
        applySeriesFormatRaw(`${boVal || 1}|${(boVal || 1) * 2 - 1}`);
        resetSeriesState(boVal || 1, (boVal || 1) * 2 - 1);
        switchMode('online', false);
        await subscribeToRoom(code, -1);
    } catch {
        document.getElementById('net-msg').textContent = 'Приглашение уже неактивно';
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
    viewedProfileLogin = data.login;

    const st = getUserStats(data);
    const gamesCount = st.games || 0;
    const winsCount = st.wins || 0;
    const winrate = gamesCount > 0 ? Math.round((winsCount / gamesCount) * 100) : 0;
    const shownTitle = st.display_name && st.display_name.trim() ? `${st.display_name.trim().slice(0, 16)} (@${data.login})` : data.login;

    document.getElementById('modal-title').textContent = `Профиль: ${data.login}`;
    document.getElementById('profile-username').textContent = shownTitle;

    const isOn = isOnlineRecent(data.last_seen);
    const badge = document.getElementById('profile-online-badge');
    badge.textContent = isOn ? 'В сети' : 'Не в сети';
    badge.className = isOn ? 'badge-on' : 'badge-off';

    document.getElementById('elo-bullet-val').textContent = st.elo_bullet || 1200;
    document.getElementById('elo-blitz-val').textContent = st.elo_blitz || 1200;
    document.getElementById('elo-rapid-val').textContent = st.elo_rapid || 1200;
    document.getElementById('profile-stats').textContent = `Партий: ${gamesCount} | Побед: ${winsCount} | Поражений: ${st.losses || 0} | Винрейт: ${winrate}%`;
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

    const socialBox = document.getElementById('profile-social-actions');
    const editBox = document.getElementById('profile-edit-box');
    if (data.login === myLogin) {
        socialBox.classList.add('hidden');
        editBox.classList.remove('hidden');
        document.getElementById('profile-bio-input').value = st.bio || '';
        const dispInp = document.getElementById('profile-display-name-input');
        if (dispInp) dispInp.value = (st.display_name || '').slice(0, 16);
        document.getElementById('avatar-file-input').value = '';
        pendingAvatarData = undefined;
        document.getElementById('profile-save-msg').textContent = '';
    } else {
        editBox.classList.add('hidden');
        if (myLogin && myUserData) {
            socialBox.classList.remove('hidden');
            const friendsArr = safeParseJson(myUserData.friends, []);
            document.getElementById('profile-friend-toggle-btn').textContent = friendsArr.includes(data.login) ? 'Удалить из друзей' : 'Добавить в друзья';
        } else {
            socialBox.classList.add('hidden');
        }
    }

    const historyEl = document.getElementById('profile-history');
    historyEl.innerHTML = '';
    const hist = safeParseJson(data.history, []);
    if (hist.length === 0) {
        historyEl.innerHTML = '<div class="history-row">Рейтинговых партий пока нет</div>';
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
    document.getElementById('lb-category-title').textContent = getCategoryTitle(cat);

    let users = [];
    try {
        const res = await databases.listDocuments(DB_ID, COL_USERS, [Query.limit(100)]);
        users = res.documents || [];
    } catch {
        return;
    }

    const onlineUsers = users.filter(u => isOnlineRecent(u.last_seen));
    document.getElementById('online-counter').textContent = onlineUsers.length;
    otherPlayersOnline = onlineUsers.some(u => u.login !== myLogin);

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
            link.textContent = (st.display_name && st.display_name.trim()) ? st.display_name.trim().slice(0, 16) : p.login;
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
        if (friendsArr.length === 0) {
            fList.innerHTML = '<li>Список друзей пуст</li>';
        }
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
            link.textContent = (fSt.display_name && fSt.display_name.trim()) ? fSt.display_name.trim().slice(0, 16) : fname;
            link.onclick = () => openProfile(fname);
            left.appendChild(link);
            left.appendChild(document.createTextNode(` (${fElo})`));
            li.appendChild(left);

            const btns = document.createElement('span');
            btns.style.display = 'flex';
            btns.style.gap = '4px';

            if (isOn) {
                const invBtn = document.createElement('button');
                invBtn.className = 'classic-btn';
                invBtn.textContent = 'Вызвать';
                invBtn.onclick = () => sendDirectInvite(fname);
                btns.appendChild(invBtn);
            }

            const delBtn = document.createElement('button');
            delBtn.className = 'classic-btn';
            delBtn.textContent = 'x';
            delBtn.title = 'Удалить из друзей';
            delBtn.onclick = () => toggleFriend(fname);
            btns.appendChild(delBtn);

            li.appendChild(btns);
            fList.appendChild(li);
        }
    }
}

async function checkIncomingInvites() {
    if (!myLogin) return;
    try {
        const res = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.limit(40)]);
        const now = Date.now();
        const invites = (res.documents || []).filter(r => {
            if (!r.$id.endsWith('_W')) return false;
            if (r.black !== myLogin) return false;
            const st = getRoomState(r);
            return st.status === 'waiting' && st.invite === true && (now - st.updated_at) < 180000;
        });

        document.getElementById('invites-counter').textContent = invites.length;
        const invList = document.getElementById('invites-list');
        invList.innerHTML = '';

        if (invites.length === 0) {
            invList.innerHTML = '<li>Нет активных вызовов</li>';
            return;
        }

        for (const doc of invites) {
            const code = doc.$id.slice(0, -2);
            const st = getRoomState(doc);
            const tc = parseTimeControl(st.mode);
            const tcLabel = tc.baseSec > 0 ? `${Math.floor(tc.baseSec / 60)}+${tc.incSec}` : 'Без часов';
            const boLabel = st.bo > 1 ? `, Bo${st.bo * 2 - 1}` : '';

            const li = document.createElement('li');
            const left = document.createElement('span');
            const link = document.createElement('span');
            link.className = 'user-link';
            link.textContent = doc.white;
            link.onclick = () => openProfile(doc.white);
            left.appendChild(link);
            left.appendChild(document.createTextNode(` [${tcLabel}${boLabel}, Рейтинг]`));
            li.appendChild(left);

            const joinBtn = document.createElement('button');
            joinBtn.className = 'classic-btn primary-btn';
            joinBtn.style.width = 'auto';
            joinBtn.textContent = 'Принять';
            joinBtn.onclick = () => acceptInviteCode(code, doc.white, st.mode, true, st.bo || 1);
            li.appendChild(joinBtn);
            invList.appendChild(li);

            if (!onlineActive && !p2pActive && !dismissedInviteCodes.has(code) && !activeInvitePopup) {
                activeInvitePopup = { code, white: doc.white, mode: st.mode, rated: true, bo: st.bo || 1 };
                document.getElementById('invite-popup-text').textContent = `Игрок ${doc.white} вызывает вас на рейтинговую игру (${tcLabel}${boLabel})!`;
                document.getElementById('invite-popup-modal').classList.remove('hidden');
                playGameSound('notify');
            }
        }
    } catch {}
}

function appendChatMessage(sender, text) {
    const box = document.getElementById('chat-messages');
    const line = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `${sender}: `;
    line.appendChild(strong);
    line.appendChild(document.createTextNode(text));
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
}

async function sendChatMessage(rawText) {
    const text = String(rawText || '').trim().slice(0, 100);
    if (!text) return;

    if (p2pActive) {
        const senderName = getDisplayName();
        appendChatMessage(senderName, text);
        sendP2PMessage({ type: 'chat', sender: senderName, text });
        return;
    }

    if (!onlineActive || !currentRoomCode || !myLogin) return;
    const nextId = (myRoomState && myRoomState.chat_id ? myRoomState.chat_id : 0) + 1;
    const senderName = getDisplayName();
    appendChatMessage(senderName, text);
    await updateMyRoomState({
        chat_id: nextId,
        chat_sender: senderName,
        chat_text: text
    });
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
    boardSnapshots = [{ board: cloneBoardState(board), lastMoveCells: [] }];
    viewStep = null;
    lastMoveCells = [];
    drawTracker = createDrawTracker();
    positionCounts = new Map();
    positionCounts.set(getPositionKey(board, turn), 1);

    for (const notation of fullList) {
        const moves = getAllLegalMoves(board, turn);
        const found = moves.find(m => formatMoveNotation(m) === notation);
        if (!found) break;
        const prevBoard = cloneBoardState(board);
        moveHistory.push(notation);
        lastMoveCells = [`${found.from[0]},${found.from[1]}`, `${found.to[0]},${found.to[1]}`];
        board = applyMove(board, found);
        updateDrawTracker(drawTracker, prevBoard, board, found);
        boardSnapshots.push({ board: cloneBoardState(board), lastMoveCells: lastMoveCells.slice() });
        turn = -turn;
        const pk = getPositionKey(board, turn);
        positionCounts.set(pk, (positionCounts.get(pk) || 0) + 1);
    }
    legalMoves = getAllLegalMoves(board, turn);
    lastProcessedMoveNum = moveHistory.length;
    updateMoveLog();
}

function leaveRoomSubscription() {
    if (roomUnsubscribe) {
        const unsub = roomUnsubscribe;
        roomUnsubscribe = null;
        try {
            if (typeof unsub === 'function') unsub();
            else if (unsub && typeof unsub.unsubscribe === 'function') unsub.unsubscribe();
        } catch {}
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
        lastProcessedChatId = 0;
        resultReported = false;
    }
    localStorage.setItem('checkers_active_room', JSON.stringify({ code: roomCode, color: sideColor }));

    const wDocId = `${roomCode}_W`;
    const bDocId = `${roomCode}_B`;
    const myDocId = sideColor === 1 ? wDocId : bDocId;
    const oppDocId = sideColor === 1 ? bDocId : wDocId;

    const syncOnce = async () => {
        try {
            const myRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.equal('$id', myDocId), Query.limit(1)]);
            if (myRes.documents[0]) myRoomState = getRoomState(myRes.documents[0]);
        } catch {}
        try {
            const oppRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.equal('$id', oppDocId), Query.limit(1)]);
            if (oppRes.documents[0]) await handleOpponentRoomSnapshot(oppRes.documents[0], isReconnect);
        } catch {}
    };

    await syncOnce();

    roomUnsubscribe = awClient.subscribe(`databases.${DB_ID}.collections.${COL_ROOMS}.documents`, async (response) => {
        if (response.payload && response.payload.$id === oppDocId) {
            await handleOpponentRoomSnapshot(response.payload, false);
        }
    });

    roomPollTimer = setInterval(syncOnce, 10000);
}

async function handleOpponentRoomSnapshot(oppDoc, isReconnect = false) {
    const oppState = getRoomState(oppDoc);

    if (oppState.status === 'playing' && !onlineActive && oppDoc.white && oppDoc.black) {
        opponentName = onlineColor === 1 ? oppDoc.black : oppDoc.white;
        const tc = parseTimeControl(oppState.mode);
        baseTimeSec = tc.baseSec;
        incTimeSec = tc.incSec;
        applyTimeControlRaw(tc.raw);
        updateUserBadge();

        if (oppState.boRaw && seriesTargetWins <= 1 && seriesMaxGames <= 1) {
            applySeriesFormatRaw(oppState.boRaw);
            const parsed = parseSeriesFormat(oppState.boRaw);
            resetSeriesState(parsed.targetWins, parsed.maxGames);
        } else if (oppState.bo && oppState.bo > 1 && seriesTargetWins <= 1) {
            applySeriesFormatRaw(`${oppState.bo}|${oppState.bo * 2 - 1}`);
            resetSeriesState(oppState.bo, oppState.bo * 2 - 1);
        }

        const cat = getRatingCategory(baseTimeSec, incTimeSec);
        const field = getCategoryField(cat);
        const oppData = await getUserDoc(opponentName);
        const oppSt = getUserStats(oppData);
        opponentElo = oppData ? (oppSt[field] || 1200) : 1200;

        if (onlineColor === 1) {
            await updateMyRoomState({ status: 'playing', mode: tc.raw, bo: seriesTargetWins, boRaw: `${seriesTargetWins}|${seriesMaxGames}` }, { black: opponentName });
        }

        onlineActive = true;
        flipped = onlineColor === -1;
        document.getElementById('quick-match-btn').classList.remove('hidden');
        document.getElementById('cancel-queue-btn').classList.add('hidden');
        document.getElementById('room-info').classList.add('hidden');
        document.getElementById('rematch-btn').classList.add('hidden');
        document.getElementById('chat-messages').innerHTML = '';
        document.getElementById('chat-box').classList.remove('hidden');
        document.getElementById('net-msg').textContent = `Рейтинговая партия: ${myLogin} против ${opponentName}`;
        playGameSound('notify');
        updateSeriesUI();

        if (isReconnect) {
            let wDoc = null;
            let bDoc = null;
            try {
                const wRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.equal('$id', `${currentRoomCode}_W`), Query.limit(1)]);
                wDoc = wRes.documents[0] || null;
            } catch {}
            try {
                const bRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.equal('$id', `${currentRoomCode}_B`), Query.limit(1)]);
                bDoc = bRes.documents[0] || null;
            } catch {}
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

    if (oppState.chat_id > lastProcessedChatId && oppState.chat_text && oppState.chat_sender !== getDisplayName()) {
        lastProcessedChatId = oppState.chat_id;
        appendChatMessage(oppState.chat_sender, oppState.chat_text);
        playGameSound('notify');
    }

    if (oppState.move_num > lastProcessedMoveNum && oppState.last_move) {
        lastProcessedMoveNum = oppState.move_num;
        const isOpponentMove = (onlineColor === 1 && turn === -1) || (onlineColor === -1 && turn === 1);
        if (isOpponentMove) {
            viewStep = null;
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

    if (oppState.cancel_series && oppState.cancel_series !== myLogin && (seriesTargetWins > 1 || seriesMaxGames > 1)) {
        cancelSeriesMatch(true);
    }

    if (oppState.start_now_offer && oppState.start_now_offer !== myLogin && gameOver) {
        const startBtn = document.getElementById('start-now-btn');
        const acceptBtn = document.getElementById('accept-start-now-btn');
        if (startBtn) startBtn.classList.add('hidden');
        if (acceptBtn && acceptBtn.classList.contains('hidden')) {
            acceptBtn.classList.remove('hidden');
            playGameSound('notify');
        }
    }

    if (oppState.start_now_accept && oppState.start_now_accept !== myLogin && gameOver && onlineColor === 1) {
        triggerSeriesNextGame();
    }

    if (oppState.status === 'finished' && !resultReported) {
        await updateMyRoomState({
            status: 'finished',
            winner: oppState.winner,
            reason: oppState.reason || 'Партия завершена'
        });
        await finishOnlineGame(oppState.winner, oppState.reason || 'Партия завершена');
    }

    if (oppState.next_series_code && oppState.next_series_code !== currentRoomCode && gameOver) {
        const nextCode = oppState.next_series_code;
        const nextSide = oppState.next_series_color || -onlineColor;
        seriesGameNum++;
        seriesSideA = -seriesSideA;
        onlineActive = false;
        resultReported = false;
        if (nextSide === 1) {
            const tc = parseTimeControl();
            const wState = { mode: tc.raw, rated: true, invite: true, bo: seriesTargetWins, boRaw: `${seriesTargetWins}|${seriesMaxGames}`, status: 'waiting', winner: 0, reason: '', draw_offer: '', move_num: 0, last_move: null, chat_id: 0, chat_sender: '', chat_text: '', updated_at: Date.now() };
            await databases.createDocument(DB_ID, COL_ROOMS, `${nextCode}_W`, {
                white: myLogin, black: opponentName, state: JSON.stringify(wState), moves: ''
            }, [Permission.read(Role.users()), Permission.update(Role.user(myUserId))]);
            await subscribeToRoom(nextCode, 1);
        } else {
            await acceptInviteCode(nextCode, opponentName, parseTimeControl().raw, true, seriesTargetWins);
        }
    }
}
async function startQuickMatch() {
    if (!myLogin || !myUserData || !myUserId) return;
    await cancelSearchQueue();
    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;
    resetSeriesState(1, 1);
    document.getElementById('series-format').value = '1|1';

    const tc = parseTimeControl();
    const cat = getRatingCategory(tc.baseSec, tc.incSec);
    const field = getCategoryField(cat);
    const st = getUserStats(myUserData);
    const myElo = st[field] || 1200;

    document.getElementById('quick-match-btn').classList.add('hidden');
    document.getElementById('cancel-queue-btn').classList.remove('hidden');
    document.getElementById('room-info').classList.add('hidden');
    document.getElementById('rematch-btn').classList.add('hidden');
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
        document.getElementById('net-msg').textContent = `Поиск рейтинговой игры: диапазон ±${range} Эло (${waitSec} Сек)...`;

        try {
            const roomsRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.limit(30)]);
            const invitedDoc = (roomsRes.documents || []).find(r => {
                if (!r.$id.endsWith('_W')) return false;
                if (r.black !== myLogin) return false;
                const s = getRoomState(r);
                return s.status === 'playing' && !s.invite && s.updated_at >= queueJoinedAt - 2000;
            });

            if (invitedDoc) {
                const code = invitedDoc.$id.slice(0, -2);
                await cancelSearchQueue();
                const bState = {
                    mode: tc.raw,
                    rated: true,
                    invite: false,
                    bo: 1,
                    status: 'playing',
                    winner: 0,
                    reason: '',
                    draw_offer: '',
                    move_num: 0,
                    last_move: null,
                    chat_id: 0,
                    chat_sender: '',
                    chat_text: '',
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
                    rated: true,
                    invite: false,
                    bo: 1,
                    status: 'playing',
                    winner: 0,
                    reason: '',
                    draw_offer: '',
                    move_num: 0,
                    last_move: null,
                    chat_id: 0,
                    chat_sender: '',
                    chat_text: '',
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
        const wRes = await databases.listDocuments(DB_ID, COL_ROOMS, [Query.equal('$id', `${code}_W`), Query.limit(1)]);
        wDoc = wRes.documents[0] || null;
    } catch {}

    if (!wDoc) {
        document.getElementById('net-msg').textContent = 'Стол не найден';
        return;
    }

    const wState = getRoomState(wDoc);
    if (wDoc.white === myLogin) {
        document.getElementById('net-msg').textContent = 'Нельзя войти в собственную партию';
        return;
    }
    if (wDoc.black && wDoc.black !== myLogin) {
        document.getElementById('net-msg').textContent = 'Стол уже занят';
        return;
    }
    if (wState.status !== 'waiting') {
        document.getElementById('net-msg').textContent = 'Партия уже началась';
        return;
    }

    await cancelSearchQueue();
    cleanupP2P(true);
    const bo = wState.bo || 1;
    const boRaw = wState.boRaw || `${bo}|${bo * 2 - 1}`;
    applySeriesFormatRaw(boRaw);
    const parsed = parseSeriesFormat(boRaw);
    resetSeriesState(parsed.targetWins, parsed.maxGames);

    const bState = {
        mode: wState.mode,
        rated: true,
        invite: Boolean(wState.invite),
        bo: parsed.targetWins,
        boRaw: parsed.raw,
        status: 'playing',
        winner: 0,
        reason: '',
        draw_offer: '',
        move_num: 0,
        last_move: null,
        chat_id: 0,
        chat_sender: '',
        chat_text: '',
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
    captureStepPath = [];
    gameOver = false;
    isAnimating = false;
    moveHistory = [];
    boardSnapshots = [{ board: cloneBoardState(board), lastMoveCells: [] }];
    viewStep = null;
    lastMoveCells = [];
    drawTracker = createDrawTracker();
    positionCounts = new Map();
    positionCounts.set(getPositionKey(board, turn), 1);

    updateMoveLog();

    if (mode !== 'online' || (!onlineActive && !p2pActive)) {
        const tc = parseTimeControl();
        baseTimeSec = tc.baseSec;
        incTimeSec = tc.incSec;
        document.getElementById('chat-box').classList.add('hidden');
        document.getElementById('rematch-btn').classList.add('hidden');
    }
    if (mode === 'online' && p2pActive) {
        const tc = parseTimeControl();
        baseTimeSec = tc.baseSec;
        incTimeSec = tc.incSec;
        document.getElementById('rematch-btn').classList.add('hidden');
    }

    document.getElementById('share-btn').classList.add('hidden');
    whiteTime = baseTimeSec;
    blackTime = baseTimeSec;

    legalMoves = getAllLegalMoves(board, turn);
    updateSeriesUI();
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
    viewStep = null;

    const notation = formatMoveNotation(move);

    if (mode === 'online' && !fromNetwork) {
        if (onlineActive && currentRoomCode) {
            lastProcessedMoveNum++;
            const nextMoves = [...moveHistory, notation].join(' ');
            updateMyRoomState(
                { move_num: lastProcessedMoveNum, last_move: move },
                { moves: nextMoves }
            );
        } else if (p2pActive) {
            sendP2PMessage({ type: 'move', move });
        }
    }

    const movingPiece = board[move.from[0]][move.from[1]];
    const wasKingAlready = isKing(movingPiece);
    selected = null;
    captureStepPath = [];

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

        const wasCapture = move.captured.length > 0;
        const prevBoard = cloneBoardState(board);

        board = applyMove(board, move);
        const becameKing = !wasKingAlready && isKing(board[move.to[0]][move.to[1]]);
        if (becameKing) playGameSound('king');
        else if (wasCapture) playGameSound('capture');
        else playGameSound('move');

        boardSnapshots.push({ board: cloneBoardState(board), lastMoveCells: lastMoveCells.slice() });
        turn = -turn;
        legalMoves = getAllLegalMoves(board, turn);

        const drawReason = updateDrawTracker(drawTracker, prevBoard, board, move);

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

        if (drawReason) {
            if (mode === 'online' && onlineActive) {
                if (!fromNetwork && currentRoomCode) {
                    await updateMyRoomState({
                        status: 'finished',
                        winner: 0,
                        reason: drawReason
                    });
                }
                await finishOnlineGame(0, drawReason);
            } else {
                finishLocalGame(0, drawReason);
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
    const counterEl = document.getElementById('move-counter');
    if (counterEl) {
        const fullMoves = Math.ceil(moveHistory.length / 2);
        counterEl.textContent = `Ходов: ${fullMoves} (${moveHistory.length})`;
    }

    const logEl = document.getElementById('move-log');
    logEl.innerHTML = '';
    const activeStep = viewStep === null ? moveHistory.length : viewStep;
    let activeEl = null;

    for (let i = 0; i < moveHistory.length; i += 2) {
        const num = Math.floor(i / 2) + 1;
        const row = document.createElement('div');
        row.textContent = `${num}. `;

        const wSpan = document.createElement('span');
        wSpan.style.cursor = 'pointer';
        wSpan.textContent = moveHistory[i] || '';
        const wStep = i + 1;
        if (activeStep === wStep) {
            wSpan.className = 'active-move-step';
            activeEl = wSpan;
        }
        wSpan.onclick = () => {
            viewStep = wStep === moveHistory.length ? null : wStep;
            updateMoveLog();
            render();
            updateClockUI();
        };
        row.appendChild(wSpan);

        if (moveHistory[i + 1]) {
            row.appendChild(document.createTextNode(' '));
            const bSpan = document.createElement('span');
            bSpan.style.cursor = 'pointer';
            bSpan.textContent = moveHistory[i + 1];
            const bStep = i + 2;
            if (activeStep === bStep) {
                bSpan.className = 'active-move-step';
                activeEl = bSpan;
            }
            bSpan.onclick = () => {
                viewStep = bStep === moveHistory.length ? null : bStep;
                updateMoveLog();
                render();
                updateClockUI();
            };
            row.appendChild(bSpan);
        }
        logEl.appendChild(row);
    }

    if (activeEl) {
        logEl.scrollTop = activeEl.offsetTop - logEl.offsetTop - logEl.clientHeight / 2 + activeEl.clientHeight / 2;
    } else {
        logEl.scrollTop = logEl.scrollHeight;
    }
}

function handleCellClick(r, c) {
    if (viewStep !== null) {
        viewStep = null;
        updateMoveLog();
        render();
        updateClockUI();
        return;
    }
    if (gameOver || isAnimating) return;
    if (mode === 'bot' && turn !== playerColor) return;
    if (mode === 'online') {
        if (onlineActive) {
            if (turn !== onlineColor) return;
        } else if (p2pActive) {
            if (turn !== p2pColor) return;
        } else {
            return;
        }
    }

    if (selected) {
        const stepIdx = captureStepPath.length;
        const candidateMoves = legalMoves.filter(m =>
            m.from[0] === selected[0] &&
            m.from[1] === selected[1] &&
            m.path.length > stepIdx &&
            captureStepPath.every(([sr, sc], idx) => m.path[idx][0] === sr && m.path[idx][1] === sc)
        );

        const nextStepMoves = candidateMoves.filter(
            m => m.path[stepIdx][0] === r && m.path[stepIdx][1] === c
        );

        if (nextStepMoves.length > 0) {
            if (nextStepMoves.length === 1 && nextStepMoves[0].path.length === stepIdx + 1) {
                executeTurn(nextStepMoves[0]);
            } else {
                captureStepPath.push([r, c]);
                render();
            }
            return;
        }
    }

    if (captureStepPath.length === 0 && pieceOwner(board[r][c]) === turn) {
        const hasMoves = legalMoves.some(m => m.from[0] === r && m.from[1] === c);
        if (hasMoves) {
            selected = [r, c];
            captureStepPath = [];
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
        if (onlineActive) {
            text += turn === onlineColor ? ' (Ваш ход)' : ' (Ход соперника)';
        } else if (p2pActive) {
            text += turn === p2pColor ? ' (Ваш ход • P2P)' : ' (Ход соперника • P2P)';
        } else {
            text = 'Ожидание подключения соперника...';
        }
    }
    el.textContent = text;
}

function render() {
    const boardEl = document.getElementById('board');
    boardEl.innerHTML = '';
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

    const isViewingHistory = viewStep !== null && boardSnapshots[viewStep];
    const displayBoard = isViewingHistory ? boardSnapshots[viewStep].board : board;
    const displayLastMove = isViewingHistory ? boardSnapshots[viewStep].lastMoveCells : lastMoveCells;

    const stepIdx = captureStepPath.length;
    const activeMoves = !isViewingHistory && selected
        ? legalMoves.filter(m =>
            m.from[0] === selected[0] &&
            m.from[1] === selected[1] &&
            m.path.length > stepIdx &&
            captureStepPath.every(([sr, sc], idx) => m.path[idx][0] === sr && m.path[idx][1] === sc)
        )
        : [];
    const mustCapturePieces = !isViewingHistory && showMustMoveHighlight && stepIdx === 0
        ? legalMoves.filter(m => m.captured.length > 0).map(m => `${m.from[0]},${m.from[1]}`)
        : [];
    const movablePieces = !isViewingHistory && showMovableHighlight && !gameOver && stepIdx === 0
        ? legalMoves.map(m => `${m.from[0]},${m.from[1]}`)
        : [];

    const currentSelectedPos = !isViewingHistory && selected
        ? (stepIdx > 0 ? captureStepPath[stepIdx - 1] : selected)
        : null;

    const previewCaptured = !isViewingHistory && selected && stepIdx > 0 && activeMoves.length > 0
        ? activeMoves[0].captured.slice(0, stepIdx)
        : [];

    let previewPiece = EMPTY;
    if (!isViewingHistory && selected && stepIdx > 0) {
        previewPiece = displayBoard[selected[0]][selected[1]];
        for (const [pr, pc] of captureStepPath) {
            if (promotes(previewPiece, pr)) {
                previewPiece = pieceOwner(previewPiece) === 1 ? W_KING : B_KING;
            }
        }
    }

    for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
            const r = flipped ? 7 - i : i;
            const c = flipped ? 7 - j : j;
            const cell = document.createElement('div');
            const isDark = (r + c) % 2 === 1;
            cell.className = `cell ${isDark ? 'dark' : 'light'}`;

            if (displayLastMove.includes(`${r},${c}`)) {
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

            if (!isViewingHistory) {
                if (currentSelectedPos && currentSelectedPos[0] === r && currentSelectedPos[1] === c) {
                    cell.classList.add('selected');
                } else if (mustCapturePieces.includes(`${r},${c}`) && !gameOver) {
                    cell.classList.add('must-move');
                } else if (movablePieces.includes(`${r},${c}`)) {
                    cell.classList.add('can-move');
                }
            }

            const hintMove = activeMoves.find(m => m.path[stepIdx][0] === r && m.path[stepIdx][1] === c);
            if (hintMove) {
                cell.classList.add(hintMove.captured.length > 0 ? 'hint-capture' : 'hint');
            }

            let p = displayBoard[r][c];
            if (!isViewingHistory && selected && stepIdx > 0) {
                if (selected[0] === r && selected[1] === c) {
                    p = EMPTY;
                } else if (currentSelectedPos[0] === r && currentSelectedPos[1] === c) {
                    p = previewPiece;
                }
            }

            if (p !== EMPTY) {
                if (previewCaptured.some(([cr, cc]) => cr === r && cc === c)) {
                    cell.classList.add('captured-flash');
                }
                const pieceEl = document.createElement('div');
                pieceEl.className = `piece ${p > 0 ? 'white' : 'black'} ${isKing(p) ? 'king' : ''}`;
                cell.appendChild(pieceEl);
            }

            cell.addEventListener('click', () => handleCellClick(r, c));
            boardEl.appendChild(cell);
        }
    }
}

let shareFormat = 'square';
let shareCanvasBlob = null;

function generateShareCard(format) {
    shareFormat = format;
    const isStory = format === 'story';
    const W = 1080;
    const H = isStory ? 1920 : 1080;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const cs = getComputedStyle(document.body);
    const bgPage = cs.getPropertyValue('--bg-page').trim() || '#dfe6e1';
    const bgPanel = cs.getPropertyValue('--bg-panel').trim() || '#ffffff';
    const textMain = cs.getPropertyValue('--text-main').trim() || '#243026';
    const textMuted = cs.getPropertyValue('--text-muted').trim() || '#546958';
    const boardFrame = cs.getPropertyValue('--board-frame').trim() || '#4e6352';
    const sqLight = cs.getPropertyValue('--sq-light').trim() || '#ecefe6';
    const sqDark = cs.getPropertyValue('--sq-dark').trim() || '#789678';
    const borderOuter = cs.getPropertyValue('--border-outer').trim() || '#9db2a2';

    ctx.fillStyle = bgPage;
    ctx.fillRect(0, 0, W, H);

    const pad = 54;
    ctx.fillStyle = bgPanel;
    ctx.fillRect(pad, pad, W - pad * 2, H - pad * 2);
    ctx.strokeStyle = borderOuter;
    ctx.lineWidth = 4;
    ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);

    ctx.fillStyle = boardFrame;
    ctx.fillRect(pad, pad, W - pad * 2, isStory ? 150 : 115);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px Tahoma, Verdana, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('РУССКИЕ ШАШКИ 8×8', W / 2, pad + (isStory ? 72 : 56));

    ctx.font = '26px Tahoma, Verdana, sans-serif';
    ctx.fillStyle = '#e6f0e8';
    const subUrl = `${location.host}${location.pathname}`;
    ctx.fillText(subUrl, W / 2, pad + (isStory ? 118 : 94));

    const summary = lastMatchSummary || {
        reason: 'Партия завершена',
        winnerColor: 0,
        seriesTargetWins: 1,
        seriesMaxGames: 1,
        seriesScoreA: 0,
        seriesScoreB: 0,
        seriesFinished: true,
        nameA: 'Белые',
        nameB: 'Чёрные',
        movesCount: Math.ceil(moveHistory.length / 2),
        board: cloneBoardState(board),
        flipped
    };

    const isSeriesCard = summary.seriesTargetWins > 1 || summary.seriesMaxGames > 1;
    let headline = 'НИЧЬЯ';
    if (isSeriesCard && summary.seriesFinished) {
        if (summary.seriesScoreA === summary.seriesScoreB) {
            headline = 'НИЧЬЯ В СЕРИИ';
        } else {
            const champ = summary.seriesScoreA > summary.seriesScoreB ? summary.nameA : summary.nameB;
            headline = `ПОБЕДА В СЕРИИ: ${champ.toUpperCase()}`;
        }
    } else if (summary.winnerColor === 1) {
        headline = 'ПОБЕДА БЕЛЫХ';
    } else if (summary.winnerColor === -1) {
        headline = 'ПОБЕДА ЧЁРНЫХ';
    }

    const titleY = isStory ? 310 : 245;
    ctx.fillStyle = textMain;
    ctx.font = 'bold 50px Tahoma, Verdana, sans-serif';
    ctx.fillText(headline, W / 2, titleY);

    ctx.fillStyle = textMuted;
    ctx.font = '30px Tahoma, Verdana, sans-serif';
    let subLine = `${summary.reason} • Ходов: ${summary.movesCount}`;
    if (isSeriesCard) {
        subLine = `${getSeriesFormatLabel(summary.seriesTargetWins, summary.seriesMaxGames)} • Счёт ${summary.seriesScoreA} : ${summary.seriesScoreB}`;
    }
    ctx.fillText(subLine, W / 2, titleY + 52);

    const boardSize = isStory ? 760 : 520;
    const bx = (W - boardSize) / 2;
    const by = isStory ? 440 : 340;
    const cellSize = boardSize / 8;

    ctx.fillStyle = boardFrame;
    ctx.fillRect(bx - 12, by - 12, boardSize + 24, boardSize + 24);

    for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
            const r = summary.flipped ? 7 - i : i;
            const c = summary.flipped ? 7 - j : j;
            const isDark = (r + c) % 2 === 1;
            ctx.fillStyle = isDark ? sqDark : sqLight;
            ctx.fillRect(bx + j * cellSize, by + i * cellSize, cellSize, cellSize);

            const p = summary.board[r][c];
            if (p !== EMPTY) {
                const cx = bx + (j + 0.5) * cellSize;
                const cy = by + (i + 0.5) * cellSize;
                const rad = cellSize * 0.38;

                ctx.beginPath();
                ctx.arc(cx, cy, rad, 0, Math.PI * 2);
                ctx.fillStyle = p > 0 ? '#f5f7f5' : '#262b27';
                ctx.fill();
                ctx.lineWidth = 3;
                ctx.strokeStyle = p > 0 ? '#758278' : '#111412';
                ctx.stroke();

                if (isKing(p)) {
                    ctx.fillStyle = '#f5cc27';
                    ctx.font = `bold ${Math.floor(cellSize * 0.48)}px Tahoma, sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText('♛', cx, cy + 2);
                    ctx.textBaseline = 'alphabetic';
                }
            }
        }
    }

    const footerY = isStory ? 1360 : 935;
    ctx.fillStyle = textMain;
    ctx.font = 'bold 34px Tahoma, Verdana, sans-serif';
    ctx.fillText(`${summary.nameA}  vs  ${summary.nameB}`, W / 2, footerY);

    if (isStory) {
        ctx.fillStyle = boardFrame;
        ctx.fillRect(pad + 60, 1460, W - (pad + 60) * 2, 96);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 34px Tahoma, Verdana, sans-serif';
        ctx.fillText('СЫГРАТЬ СО МНОЙ ПО ССЫЛКЕ', W / 2, 1520);

        ctx.fillStyle = textMuted;
        ctx.font = '28px Tahoma, Verdana, sans-serif';
        ctx.fillText(`${location.origin}${location.pathname}`, W / 2, 1630);
    } else {
        ctx.fillStyle = textMuted;
        ctx.font = '24px Tahoma, Verdana, sans-serif';
        ctx.fillText(`Вызов на игру: ${location.origin}${location.pathname}`, W / 2, footerY + 46);
    }

    const dataUrl = canvas.toDataURL('image/png');
    document.getElementById('share-preview-img').src = dataUrl;
    canvas.toBlob((blob) => {
        shareCanvasBlob = blob;
    }, 'image/png');

    document.getElementById('share-fmt-square').classList.toggle('primary-btn', !isStory);
    document.getElementById('share-fmt-story').classList.toggle('primary-btn', isStory);
}

function buildShareInviteText() {
    const s = lastMatchSummary;
    const baseUrl = `${location.origin}${location.pathname}`;
    if (!s) return `Сыграем в Русские шашки 8×8? ${baseUrl}`;
    const isSeriesCard = s.seriesTargetWins > 1 || s.seriesMaxGames > 1;
    let resText = 'Ничья в Русских шашках!';
    if (isSeriesCard && s.seriesFinished) {
        if (s.seriesScoreA === s.seriesScoreB) {
            resText = `Ничья в серии (${s.seriesScoreA}:${s.seriesScoreB}) в Русских шашках!`;
        } else {
            const champ = s.seriesScoreA > s.seriesScoreB ? s.nameA : s.nameB;
            resText = `Победа ${champ} в серии (${s.seriesScoreA}:${s.seriesScoreB}) в Русских шашках!`;
        }
    } else if (s.winnerColor === 1) {
        resText = `Белые победили (${s.reason}) в Русских шашках!`;
    } else if (s.winnerColor === -1) {
        resText = `Чёрные победили (${s.reason}) в Русских шашках!`;
    }
    return `${resText} Вызываю тебя на матч: ${baseUrl}`;
}

function toggleZenMode(forceState = null) {
    const isZen = forceState !== null ? forceState : !document.body.classList.contains('zen-mode');
    document.body.classList.toggle('zen-mode', isZen);
    const btn = document.getElementById('zen-mode-btn');
    if (btn) {
        btn.classList.toggle('active', isZen);
        btn.textContent = isZen ? 'Выйти из Дзен' : 'Режим Дзен';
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

    if (mode !== 'online' && p2pActive) {
        cleanupP2P(true);
    }

    if (resetBoard) {
        resetSeriesState();
        initBoard();
    } else {
        if (mode === 'bot') {
            playerColor = parseInt(document.getElementById('player-color').value, 10);
            flipped = playerColor === -1;
        } else if (mode === 'local') {
            flipped = false;
        }
        updateSeriesUI();
    }
}

document.querySelectorAll('.nav-btn[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

document.getElementById('zen-mode-btn').addEventListener('click', () => {
    toggleZenMode();
});

document.getElementById('series-format').addEventListener('change', (e) => {
    const customBox = document.getElementById('custom-series-box');
    if (e.target.value === 'custom') {
        customBox.classList.remove('hidden');
    } else {
        customBox.classList.add('hidden');
    }
    const parsed = parseSeriesFormat();
    resetSeriesState(parsed.targetWins, parsed.maxGames);
    if (mode === 'online' && p2pActive && p2pIsHost) {
        sendP2PMessage({ type: 'reset_series', boRaw: parsed.raw });
    }
    if (mode !== 'online' || !onlineActive) {
        initBoard();
    }
});

document.getElementById('custom-series-wins').addEventListener('input', (e) => {
    const w = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1));
    document.getElementById('custom-series-max').value = Math.min(100, w * 2 - 1);
});

document.getElementById('apply-custom-series-btn').addEventListener('click', () => {
    const parsed = parseSeriesFormat('custom');
    resetSeriesState(parsed.targetWins, parsed.maxGames);
    if (mode === 'online' && p2pActive && p2pIsHost) {
        sendP2PMessage({ type: 'reset_series', boRaw: parsed.raw });
    }
    if (mode !== 'online' || !onlineActive) {
        initBoard();
    }
});

document.getElementById('reset-series-btn').addEventListener('click', () => {
    if (mode === 'online') return;
    resetSeriesState();
    initBoard();
});

document.getElementById('cancel-series-btn').addEventListener('click', () => {
    if (!confirm('Отменить текущую серию матчей?')) return;
    cancelSeriesMatch(false);
});

document.getElementById('start-now-btn').addEventListener('click', async () => {
    const btn = document.getElementById('start-now-btn');
    if (mode === 'online' && p2pActive) {
        btn.disabled = true;
        btn.textContent = 'Ожидание согласия...';
        sendP2PMessage({ type: 'start_now_offer' });
        return;
    }
    if (mode === 'online' && onlineActive && currentRoomCode) {
        btn.disabled = true;
        btn.textContent = 'Ожидание согласия...';
        await updateMyRoomState({ start_now_offer: myLogin });
        return;
    }
    triggerSeriesNextGame();
});

document.getElementById('accept-start-now-btn').addEventListener('click', async () => {
    const acceptBtn = document.getElementById('accept-start-now-btn');
    acceptBtn.disabled = true;
    if (mode === 'online' && p2pActive) {
        if (p2pIsHost) {
            triggerSeriesNextGame();
        } else {
            sendP2PMessage({ type: 'start_now_accept' });
            startNextSeriesGame();
        }
        return;
    }
    if (mode === 'online' && onlineActive && currentRoomCode) {
        if (onlineColor === 1) {
            triggerSeriesNextGame();
        } else {
            await updateMyRoomState({ start_now_accept: myLogin });
        }
    }
});

document.getElementById('series-pause-select').addEventListener('change', (e) => {
    const val = e.target.value;
    const customBox = document.getElementById('custom-pause-box');
    if (val === 'custom') {
        customBox.classList.remove('hidden');
        const customSec = Math.max(1, Math.min(3600, parseInt(document.getElementById('custom-pause-input').value, 10) || 30));
        seriesPauseSec = customSec;
        const unitEl = document.getElementById('custom-pause-unit');
        if (unitEl) unitEl.textContent = formatCustomPauseUnit(customSec);
    } else {
        customBox.classList.add('hidden');
        seriesPauseSec = parseInt(val, 10) || 3;
    }
    localStorage.setItem('checkers_series_pause', String(seriesPauseSec));
});

document.getElementById('custom-pause-input').addEventListener('input', (e) => {
    const val = Math.max(1, Math.min(3600, parseInt(e.target.value, 10) || 1));
    const unitEl = document.getElementById('custom-pause-unit');
    if (unitEl) unitEl.textContent = formatCustomPauseUnit(val);
});

document.getElementById('apply-custom-pause-btn').addEventListener('click', () => {
    const customSec = Math.max(1, Math.min(3600, parseInt(document.getElementById('custom-pause-input').value, 10) || 30));
    document.getElementById('custom-pause-input').value = customSec;
    seriesPauseSec = customSec;
    const unitEl = document.getElementById('custom-pause-unit');
    if (unitEl) unitEl.textContent = formatCustomPauseUnit(customSec);
    localStorage.setItem('checkers_series_pause', String(seriesPauseSec));
});

document.getElementById('guest-nick-input').addEventListener('input', (e) => {
    const val = e.target.value.trim().slice(0, 16);
    if (e.target.value.length > 16) e.target.value = val;
    localStorage.setItem('checkers_display_name', val);
    const badge = document.getElementById('nav-user-status');
    if (!myLogin && badge) badge.textContent = val || 'Гость';
    updateClockUI();
    updateSeriesUI();
});

document.getElementById('create-p2p-btn').addEventListener('click', () => {
    createP2PRoom();
});

document.getElementById('disconnect-p2p-btn').addEventListener('click', () => {
    cleanupP2P(false);
    initBoard();
});

document.getElementById('copy-p2p-btn').addEventListener('click', () => {
    const url = document.getElementById('p2p-share-url').value;
    if (!url) return;
    navigator.clipboard.writeText(url);
    document.getElementById('p2p-msg').textContent = 'P2P-ссылка скопирована в буфер обмена!';
});

document.getElementById('join-p2p-btn').addEventListener('click', () => {
    joinP2PRoom(document.getElementById('join-p2p-input').value);
});

document.getElementById('share-btn').addEventListener('click', () => {
    document.getElementById('share-msg').textContent = '';
    generateShareCard('square');
    document.getElementById('share-modal').classList.remove('hidden');
});

document.getElementById('close-share-btn').addEventListener('click', () => {
    document.getElementById('share-modal').classList.add('hidden');
});

document.getElementById('share-modal').addEventListener('click', (e) => {
    if (e.target.id === 'share-modal') {
        document.getElementById('share-modal').classList.add('hidden');
    }
});

document.getElementById('share-fmt-square').addEventListener('click', () => {
    generateShareCard('square');
});

document.getElementById('share-fmt-story').addEventListener('click', () => {
    generateShareCard('story');
});

document.getElementById('share-download-btn').addEventListener('click', () => {
    const img = document.getElementById('share-preview-img');
    if (!img.src) return;
    const a = document.createElement('a');
    a.href = img.src;
    a.download = `shashki-${shareFormat}-${Date.now()}.png`;
    a.click();
    document.getElementById('share-msg').textContent = 'Картинка сохранена!';
});

document.getElementById('share-copy-text-btn').addEventListener('click', () => {
    navigator.clipboard.writeText(buildShareInviteText());
    document.getElementById('share-msg').textContent = 'Текст и ссылка-вызов скопированы!';
});

document.getElementById('share-native-btn').addEventListener('click', async () => {
    const text = buildShareInviteText();
    const url = `${location.origin}${location.pathname}`;
    if (navigator.share && shareCanvasBlob) {
        const file = new File([shareCanvasBlob], `shashki-${shareFormat}.png`, { type: 'image/png' });
        try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ title: 'Русские шашки', text, files: [file] });
                return;
            }
            await navigator.share({ title: 'Русские шашки', text, url });
            return;
        } catch {}
    }
    navigator.clipboard.writeText(text);
    document.getElementById('share-msg').textContent = 'Ссылка-вызов скопирована! Нажмите «Скачать PNG» для отправки картинки.';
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

document.getElementById('theme-color-select').addEventListener('change', (e) => {
    applySiteTheme(e.target.value, null);
});

document.getElementById('theme-mode-select').addEventListener('change', (e) => {
    applySiteTheme(null, e.target.value);
});

document.getElementById('board-theme-select').addEventListener('change', (e) => {
    applyBoardTheme(e.target.value);
});

document.getElementById('must-highlight-btn').addEventListener('click', (e) => {
    showMustMoveHighlight = !showMustMoveHighlight;
    localStorage.setItem('checkers_highlight', showMustMoveHighlight ? '1' : '0');
    e.target.textContent = showMustMoveHighlight ? 'Подсветка: Вкл' : 'Подсветка: Выкл';
    render();
});

document.getElementById('movable-highlight-btn').addEventListener('click', (e) => {
    showMovableHighlight = !showMovableHighlight;
    localStorage.setItem('checkers_movable', showMovableHighlight ? '1' : '0');
    e.target.textContent = showMovableHighlight ? 'Доступные: Вкл' : 'Доступные: Выкл';
    render();
});

document.getElementById('sound-toggle-btn').addEventListener('click', (e) => {
    soundEnabled = !soundEnabled;
    localStorage.setItem('checkers_sound', soundEnabled ? '1' : '0');
    e.target.textContent = soundEnabled ? 'Звук: Вкл' : 'Звук: Выкл';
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
});

document.getElementById('time-control').addEventListener('change', (e) => {
    const customBox = document.getElementById('custom-time-box');
    if (e.target.value === 'custom') {
        customBox.classList.remove('hidden');
    } else {
        customBox.classList.add('hidden');
        localStorage.removeItem('checkers_custom_tc');
    }
    updateUserBadge();
    refreshGlobalLists();
    if (mode !== 'online' || (!onlineActive && !p2pActive)) {
        initBoard();
    }
});

document.getElementById('apply-custom-time-btn').addEventListener('click', () => {
    const tc = parseTimeControl('custom');
    localStorage.setItem('checkers_custom_tc', tc.raw);
    updateUserBadge();
    refreshGlobalLists();
    if (mode !== 'online' || (!onlineActive && !p2pActive)) {
        initBoard();
    }
});

document.getElementById('player-color').addEventListener('change', () => {
    resetSeriesState();
    initBoard();
});

document.getElementById('bot-depth').addEventListener('change', () => {
    if (mode === 'bot' && !gameOver && turn !== playerColor) {
        makeBotMove();
    }
});

function onId(id, event, handler) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, handler);
}

onId('restart-btn', 'click', () => {
    if (mode === 'online' && (onlineActive || p2pActive)) return;
    resetSeriesState();
    initBoard();
});

onId('flip-btn', 'click', () => {
    flipped = !flipped;
    updateClockUI();
    render();
});

onId('draw-btn', 'click', async () => {
    if (gameOver) return;
    if (mode === 'online') {
        if (onlineActive && currentRoomCode) {
            await updateMyRoomState({ draw_offer: myLogin });
            document.getElementById('net-msg').textContent = 'Предложение ничьей отправлено';
        } else if (p2pActive) {
            sendP2PMessage({ type: 'draw_offer' });
            document.getElementById('p2p-msg').textContent = 'Предложение ничьей отправлено (P2P)';
        }
        return;
    }
    if (confirm('Зафиксировать ничью?')) {
        finishLocalGame(0, 'Ничья по соглашению');
    }
});

onId('resign-btn', 'click', async () => {
    if (gameOver) return;
    if (mode === 'online') {
        if (onlineActive && currentRoomCode) {
            if (!confirm('Сдаться в рейтинговой партии?')) return;
            const winnerColor = -onlineColor;
            await updateMyRoomState({
                status: 'finished',
                winner: winnerColor,
                reason: 'Соперник сдался'
            });
            await finishOnlineGame(winnerColor, 'Вы сдались');
        } else if (p2pActive) {
            if (!confirm('Сдаться в P2P-партии?')) return;
            sendP2PMessage({ type: 'resign' });
            finishLocalGame(-p2pColor, 'Вы сдались (P2P)');
        }
        return;
    }
    const loser = mode === 'bot' ? playerColor : turn;
    finishLocalGame(-loser, 'Сдача партии');
});

onId('rematch-btn', 'click', () => {
    if (opponentName) {
        sendDirectInvite(opponentName);
    }
});

onId('hist-start-btn', 'click', () => {
    if (moveHistory.length === 0) return;
    viewStep = 0;
    updateMoveLog();
    render();
    updateClockUI();
});

onId('hist-prev-btn', 'click', () => {
    if (moveHistory.length === 0) return;
    const cur = viewStep === null ? moveHistory.length : viewStep;
    viewStep = Math.max(0, cur - 1);
    updateMoveLog();
    render();
    updateClockUI();
});

onId('hist-next-btn', 'click', () => {
    if (viewStep === null) return;
    const next = viewStep + 1;
    viewStep = next >= moveHistory.length ? null : next;
    updateMoveLog();
    render();
    updateClockUI();
});

onId('hist-end-btn', 'click', () => {
    if (viewStep === null) return;
    viewStep = null;
    updateMoveLog();
    render();
    updateClockUI();
});

onId('copy-moves-btn', 'click', () => {
    const lines = [];
    for (let i = 0; i < moveHistory.length; i += 2) {
        const num = Math.floor(i / 2) + 1;
        const w = moveHistory[i] || '';
        const b = moveHistory[i + 1] ? ` ${moveHistory[i + 1]}` : '';
        lines.push(`${num}. ${w}${b}`);
    }
    navigator.clipboard.writeText(lines.join('\n'));
});

onId('chat-send-btn', 'click', () => {
    const inp = document.getElementById('chat-input');
    sendChatMessage(inp.value);
    inp.value = '';
});

onId('chat-input', 'keydown', (e) => {
    if (e.key === 'Enter') {
        sendChatMessage(e.target.value);
        e.target.value = '';
    }
});

document.querySelectorAll('.quick-phrase-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        sendChatMessage(btn.dataset.phrase || btn.textContent);
    });
});

onId('login-btn', 'click', async () => {
    const login = document.getElementById('auth-login').value.trim().toLowerCase();
    const pass = document.getElementById('auth-pass').value;
    const msg = document.getElementById('auth-msg');
    if (!login || !pass) {
        msg.textContent = 'Введите логин и пароль';
        return;
    }
    msg.textContent = 'Вход...';
    try {
        try { await account.deleteSession('current'); } catch {}
        await account.createEmailPasswordSession(`${login}@shashki.app`, pass);
        const acc = await account.get();
        let doc = await getUserDoc(login);
        if (!doc) {
            const res = await callServer({ action: 'init_profile', login });
            if (res.ok) doc = res.user;
        }
        if (doc) {
            msg.textContent = '';
            await completeAuth(doc, acc.$id);
        } else {
            msg.textContent = 'Ошибка загрузки профиля';
        }
    } catch {
        msg.textContent = 'Неверный логин или пароль';
    }
});

onId('reg-btn', 'click', async () => {
    const login = document.getElementById('auth-login').value.trim().toLowerCase();
    const pass = document.getElementById('auth-pass').value;
    const msg = document.getElementById('auth-msg');
    if (!/^[a-z0-9_]{3,16}$/.test(login)) {
        msg.textContent = 'Логин: 3–16 символов (a-z, 0-9, _)';
        return;
    }
    if (pass.length < 8) {
        msg.textContent = 'Пароль минимум 8 символов';
        return;
    }
    msg.textContent = 'Создание профиля...';
    try {
        try { await account.deleteSession('current'); } catch {}
        await account.create(ID.unique(), `${login}@shashki.app`, pass, login);
        await account.createEmailPasswordSession(`${login}@shashki.app`, pass);
        const acc = await account.get();
        const res = await callServer({ action: 'init_profile', login });
        if (res.ok && res.user) {
            msg.textContent = '';
            await completeAuth(res.user, acc.$id);
        } else {
            msg.textContent = 'Ошибка создания профиля в базе';
        }
    } catch {
        msg.textContent = 'Этот логин уже занят';
    }
});

onId('quick-match-btn', 'click', () => {
    startQuickMatch();
});

onId('cancel-queue-btn', 'click', () => {
    cancelSearchQueue();
    document.getElementById('net-msg').textContent = 'Поиск отменён';
});

onId('create-room-btn', 'click', async () => {
    if (!myLogin || !myUserId) return;
    await cancelSearchQueue();
    cleanupP2P(true);
    leaveRoomSubscription();
    onlineActive = false;

    const tc = parseTimeControl();
    const sf = parseSeriesFormat();
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();
    const wState = {
        mode: tc.raw,
        rated: true,
        invite: false,
        bo: sf.targetWins,
        boRaw: sf.raw,
        status: 'waiting',
        winner: 0,
        reason: '',
        draw_offer: '',
        move_num: 0,
        last_move: null,
        chat_id: 0,
        chat_sender: '',
        chat_text: '',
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

    resetSeriesState(sf.targetWins, sf.maxGames);
    document.getElementById('room-code').textContent = code;
    document.getElementById('room-info').classList.remove('hidden');
    document.getElementById('net-msg').textContent = 'Рейтинговый стол создан! Передайте код или ссылку сопернику.';
    await subscribeToRoom(code, 1);
    updateStatus();
});

onId('join-room-btn', 'click', () => {
    joinRoomByCode(document.getElementById('join-code-input').value);
});

onId('copy-link-btn', 'click', () => {
    const code = document.getElementById('room-code').textContent;
    if (!code) return;
    navigator.clipboard.writeText(`${location.origin}${location.pathname}?room=${code}`);
    document.getElementById('net-msg').textContent = 'Ссылка на стол скопирована';
});

onId('my-profile-btn', 'click', () => {
    if (myLogin) openProfile(myLogin);
});

onId('search-profile-btn', 'click', () => {
    const q = document.getElementById('search-profile-input').value.trim().toLowerCase();
    if (q) openProfile(q);
});

onId('add-friend-btn', 'click', async () => {
    const inp = document.getElementById('friend-input');
    const target = inp.value.trim().toLowerCase();
    if (!target || !myLogin) return;
    const doc = await getUserDoc(target);
    if (!doc) {
        document.getElementById('net-msg').textContent = `Игрок "${target}" не найден`;
        return;
    }
    await toggleFriend(target);
    inp.value = '';
});

onId('close-profile-btn', 'click', () => {
    document.getElementById('profile-modal').classList.add('hidden');
});

onId('profile-modal', 'click', (e) => {
    if (e.target.id === 'profile-modal') {
        document.getElementById('profile-modal').classList.add('hidden');
    }
});

onId('profile-friend-toggle-btn', 'click', () => {
    if (viewedProfileLogin) toggleFriend(viewedProfileLogin);
});

onId('profile-invite-game-btn', 'click', () => {
    if (viewedProfileLogin) sendDirectInvite(viewedProfileLogin);
});

onId('avatar-file-input', 'change', (e) => {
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

onId('remove-avatar-btn', 'click', () => {
    pendingAvatarData = '';
    const img = document.getElementById('profile-avatar-img');
    img.src = '';
    img.classList.add('hidden');
    document.getElementById('profile-avatar-placeholder').classList.remove('hidden');
});

onId('save-profile-btn', 'click', async () => {
    if (!myLogin) return;
    const msg = document.getElementById('profile-save-msg');
    msg.textContent = 'Сохранение...';
    const bio = document.getElementById('profile-bio-input').value.slice(0, 160);
    const dispInp = document.getElementById('profile-display-name-input');
    const display_name = dispInp ? dispInp.value.trim().slice(0, 16) : '';
    const payload = { action: 'update_profile', login: myLogin, bio, display_name };
    if (pendingAvatarData !== undefined) payload.avatar = pendingAvatarData;
    const res = await callServer(payload);
    if (res.ok && res.user) {
        myUserData = res.user;
        pendingAvatarData = undefined;
        msg.textContent = 'Сохранено!';
        updateUserBadge();
        updateClockUI();
        refreshGlobalLists();
    } else {
        msg.textContent = 'Ошибка сохранения';
    }
});

onId('accept-invite-popup-btn', 'click', () => {
    if (!activeInvitePopup) return;
    const p = activeInvitePopup;
    acceptInviteCode(p.code, p.white, p.mode, p.rated, p.bo);
});

const closeInvitePopup = () => {
    if (activeInvitePopup) {
        dismissedInviteCodes.add(activeInvitePopup.code);
        activeInvitePopup = null;
    }
    document.getElementById('invite-popup-modal').classList.add('hidden');
};

onId('decline-invite-popup-btn', 'click', closeInvitePopup);
onId('close-invite-popup-btn', 'click', closeInvitePopup);

setInterval(() => {
    refreshGlobalLists();
    if (myLogin) {
        checkIncomingInvites();
        callServer({ action: 'update_profile', login: myLogin, ping: true });
    }
}, 25000);

window.addEventListener('beforeunload', () => {
    cleanupP2P(true);
});

(async function boot() {
    initBoard();
    await applySavedSettings();
    refreshGlobalLists();
    if (myLogin) checkIncomingInvites();

    const params = new URLSearchParams(location.search);
    const p2pParam = params.get('p2p');
    const roomParam = params.get('room');

    if (p2pParam) {
        switchMode('online', false);
        joinP2PRoom(p2pParam);
    } else if (roomParam && myLogin) {
        switchMode('online', false);
        joinRoomByCode(roomParam);
    } else if (myLogin) {
        const savedRoom = safeParseJson(localStorage.getItem('checkers_active_room'), null);
        if (savedRoom && savedRoom.code) {
            switchMode('online', false);
            subscribeToRoom(savedRoom.code, savedRoom.color, true);
        }
    }
})();
