const ZOBRIST_PIECES = [W_MAN, W_KING, B_MAN, B_KING];
const ZOBRIST_TABLE = {};
let ZOBRIST_TURN = 0n;

(function initZobrist() {
    let seed = 1070372;
    function rand32() {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return seed >>> 0;
    }
    function rand64() {
        return (BigInt(rand32()) << 32n) | BigInt(rand32());
    }
    for (const p of ZOBRIST_PIECES) {
        ZOBRIST_TABLE[p] = [];
        for (let r = 0; r < 8; r++) {
            ZOBRIST_TABLE[p][r] = [];
            for (let c = 0; c < 8; c++) {
                ZOBRIST_TABLE[p][r][c] = rand64();
            }
        }
    }
    ZOBRIST_TURN = rand64();
})();

function computeZobristHash(b, color) {
    let h = color === 1 ? ZOBRIST_TURN : 0n;
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = b[r][c];
            if (p !== EMPTY) {
                h ^= ZOBRIST_TABLE[p][r][c];
            }
        }
    }
    return h;
}

const TT_EXACT = 0;
const TT_ALPHA = 1;
const TT_BETA = 2;
const transpositionTable = new Map();
const TT_MAX_SIZE = 180000;

const MATE_SCORE = 15000;
const MATE_THRESHOLD = 14000;
const MAX_PLY = 32;

const killerMoves = Array.from({ length: MAX_PLY }, () => [null, null]);
const historyTable = Array.from({ length: 64 }, () => new Int32Array(64));

let searchDeadline = 0;
let searchAborted = false;
let searchNodes = 0;
const searchPathHashes = new Set();

function isPromotionMove(b, m) {
    if (m.promoted) return true;
    const piece = b[m.from[0]][m.from[1]];
    if (piece === W_MAN && m.to[0] === 0) return true;
    if (piece === B_MAN && m.to[0] === 7) return true;
    return false;
}

function evaluateBoard(b) {
    let score = 0;
    let wMen = 0, bMen = 0, wKings = 0, bKings = 0;
    const wKingCoords = [];
    const bKingCoords = [];

    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const p = b[r][c];
            if (p === EMPTY) continue;

            const isMainDiag = (r + c === 7);
            const isDoubleDiag = (Math.abs(r + c - 7) === 2);
            const isTripleDiag = (Math.abs(r + c - 7) === 4);
            const isCenter = (c >= 2 && c <= 5 && r >= 2 && r <= 5);
            const isEdge = (c === 0 || c === 7);

            if (p === W_MAN) {
                wMen++;
                const advance = 7 - r;
                let val = 100 + advance * 7;
                if (isCenter) val += 14;
                if (isEdge && advance < 5) val -= 8;
                if (r === 7) {
                    if (c === 4) val += 18;
                    else if (c === 2 || c === 6) val += 12;
                }
                let support = 0;
                if (r < 7) {
                    if (c > 0 && b[r + 1][c - 1] === W_MAN) support++;
                    if (c < 7 && b[r + 1][c + 1] === W_MAN) support++;
                }
                if (support > 0) {
                    val += support * 7;
                } else if (r < 6 && isCenter) {
                    val -= 14;
                }
                if (advance >= 5) val += (advance - 4) * 18;
                score += val;
            } else if (p === W_KING) {
                wKings++;
                wKingCoords.push([r, c]);
                let val = 370;
                if (isMainDiag) val += 32;
                else if (isDoubleDiag) val += 18;
                else if (isTripleDiag) val += 8;
                if (isCenter) val += 12;
                score += val;
            } else if (p === B_MAN) {
                bMen++;
                const advance = r;
                let val = 100 + advance * 7;
                if (isCenter) val += 14;
                if (isEdge && advance < 5) val -= 8;
                if (r === 0) {
                    if (c === 3) val += 18;
                    else if (c === 1 || c === 5) val += 12;
                }
                let support = 0;
                if (r > 0) {
                    if (c > 0 && b[r - 1][c - 1] === B_MAN) support++;
                    if (c < 7 && b[r - 1][c + 1] === B_MAN) support++;
                }
                if (support > 0) {
                    val += support * 7;
                } else if (r > 1 && isCenter) {
                    val -= 14;
                }
                if (advance >= 5) val += (advance - 4) * 18;
                score -= val;
            } else if (p === B_KING) {
                bKings++;
                bKingCoords.push([r, c]);
                let val = 370;
                if (isMainDiag) val += 32;
                else if (isDoubleDiag) val += 18;
                else if (isTripleDiag) val += 8;
                if (isCenter) val += 12;
                score -= val;
            }
        }
    }

    const wTotal = wMen + wKings;
    const bTotal = bMen + bKings;
    const totalPieces = wTotal + bTotal;

    if (totalPieces <= 8) {
        score += (wKings - bKings) * 45;

        if (wTotal >= 3 && wKings >= 1 && bTotal === 1 && bKings === 1) {
            const [br, bc] = bKingCoords[0];
            if (br + bc !== 7) score += 90;
            for (const [wr, wc] of wKingCoords) {
                const dist = Math.abs(wr - br) + Math.abs(wc - bc);
                score += (14 - dist) * 5;
            }
        }

        if (bTotal >= 3 && bKings >= 1 && wTotal === 1 && wKings === 1) {
            const [wr, wc] = wKingCoords[0];
            if (wr + wc !== 7) score -= 90;
            for (const [br, bc] of bKingCoords) {
                const dist = Math.abs(br - wr) + Math.abs(bc - wc);
                score -= (14 - dist) * 5;
            }
        }
    }

    return score;
}

function moveKey(m) {
    return `${m.from[0]}${m.from[1]}>${m.to[0]}${m.to[1]}:${m.captured.length}`;
}

function scoreMove(b, m, ttBestKey, ply) {
    const key = moveKey(m);
    if (ttBestKey && key === ttBestKey) return 1000000;
    if (m.captured.length > 0) return 100000 + m.captured.length * 1000;
    if (isPromotionMove(b, m)) return 90000;
    if (ply < MAX_PLY) {
        if (killerMoves[ply][0] === key) return 80000;
        if (killerMoves[ply][1] === key) return 75000;
    }
    const fromIdx = m.from[0] * 8 + m.from[1];
    const toIdx = m.to[0] * 8 + m.to[1];
    return historyTable[fromIdx][toIdx];
}

function orderMoves(b, moves, ttBestKey, ply = 0) {
    if (moves.length <= 1) return moves;
    const scored = moves.map(m => ({ m, s: scoreMove(b, m, ttBestKey, ply) }));
    scored.sort((a, bItem) => bItem.s - a.s);
    return scored.map(item => item.m);
}

function scoreToTT(score, ply) {
    if (score > MATE_THRESHOLD) return score + ply;
    if (score < -MATE_THRESHOLD) return score - ply;
    return score;
}

function scoreFromTT(score, ply) {
    if (score > MATE_THRESHOLD) return score - ply;
    if (score < -MATE_THRESHOLD) return score + ply;
    return score;
}

function quiescence(b, alpha, beta, color, qDepth) {
    searchNodes++;
    if ((searchNodes & 1023) === 0 && performance.now() > searchDeadline) {
        searchAborted = true;
        return 0;
    }

    const moves = getAllLegalMoves(b, color);
    if (moves.length === 0) {
        return -MATE_SCORE + qDepth * 10;
    }

    const isCaptureTurn = moves[0].captured.length > 0;
    if (!isCaptureTurn || qDepth >= 10) {
        return color * evaluateBoard(b);
    }

    const ordered = orderMoves(b, moves, null, MAX_PLY);
    let best = -Infinity;
    for (const m of ordered) {
        const val = -quiescence(applyMove(b, m), -beta, -alpha, -color, qDepth + 1);
        if (searchAborted) return 0;
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (alpha >= beta) break;
    }
    return best;
}

function negamax(b, depth, alpha, beta, color, ply, useQuiescence) {
    searchNodes++;
    if ((searchNodes & 1023) === 0 && performance.now() > searchDeadline) {
        searchAborted = true;
        return 0;
    }

    const hash = computeZobristHash(b, color);

    if (ply > 0) {
        if (searchPathHashes.has(hash)) {
            return 0;
        }
        if (typeof positionCounts !== 'undefined' && typeof getPositionKey === 'function') {
            const pk = getPositionKey(b, color);
            if ((positionCounts.get(pk) || 0) >= 2) {
                return 0;
            }
        }
    }

    const origAlpha = alpha;
    const ttEntry = transpositionTable.get(hash);
    let ttBestKey = null;

    if (ttEntry) {
        ttBestKey = ttEntry.bestKey;
        if (ttEntry.depth >= depth && ply > 0) {
            const ttScore = scoreFromTT(ttEntry.score, ply);
            if (ttEntry.flag === TT_EXACT) return ttScore;
            if (ttEntry.flag === TT_ALPHA && ttScore <= alpha) return ttScore;
            if (ttEntry.flag === TT_BETA && ttScore >= beta) return ttScore;
        }
    }

    const moves = getAllLegalMoves(b, color);
    if (moves.length === 0) {
        return -MATE_SCORE + ply * 25;
    }

    let ext = 0;
    if (moves.length === 1 && ply < 16) ext = 1;

    if (depth + ext <= 0) {
        if (useQuiescence) {
            return quiescence(b, alpha, beta, color, 0);
        }
        return color * evaluateBoard(b) + Math.min(moves.length, 10) * 2;
    }

    searchPathHashes.add(hash);

    const ordered = orderMoves(b, moves, ttBestKey, ply);
    let bestScore = -Infinity;
    let bestMoveKey = null;

    for (let i = 0; i < ordered.length; i++) {
        const m = ordered[i];
        const nextB = applyMove(b, m);
        let score;

        if (i === 0) {
            score = -negamax(nextB, depth - 1 + ext, -beta, -alpha, -color, ply + 1, useQuiescence);
        } else {
            score = -negamax(nextB, depth - 1 + ext, -alpha - 1, -alpha, -color, ply + 1, useQuiescence);
            if (!searchAborted && score > alpha && score < beta) {
                score = -negamax(nextB, depth - 1 + ext, -beta, -alpha, -color, ply + 1, useQuiescence);
            }
        }

        if (searchAborted) {
            searchPathHashes.delete(hash);
            return 0;
        }

        if (typeof drawTracker !== 'undefined' && drawTracker.noProgressPlies >= 16) {
            if (m.captured.length > 0 || isPromotionMove(b, m)) {
                score += 35;
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestMoveKey = moveKey(m);
        }
        if (score > alpha) {
            alpha = score;
        }
        if (alpha >= beta) {
            if (m.captured.length === 0 && !isPromotionMove(b, m)) {
                const k = moveKey(m);
                if (ply < MAX_PLY && killerMoves[ply][0] !== k) {
                    killerMoves[ply][1] = killerMoves[ply][0];
                    killerMoves[ply][0] = k;
                }
                const fromIdx = m.from[0] * 8 + m.from[1];
                const toIdx = m.to[0] * 8 + m.to[1];
                historyTable[fromIdx][toIdx] += depth * depth;
            }
            break;
        }
    }

    searchPathHashes.delete(hash);

    if (transpositionTable.size >= TT_MAX_SIZE) {
        let toDelete = Math.floor(TT_MAX_SIZE * 0.25);
        for (const key of transpositionTable.keys()) {
            transpositionTable.delete(key);
            if (--toDelete <= 0) break;
        }
    }

    let flag = TT_EXACT;
    if (bestScore <= origAlpha) flag = TT_ALPHA;
    else if (bestScore >= beta) flag = TT_BETA;

    transpositionTable.set(hash, {
        depth: depth + ext,
        score: scoreToTT(bestScore, ply),
        flag,
        bestKey: bestMoveKey
    });

    return bestScore;
}

function getBestBotMove(board, turn, legalMoves, levelDepth) {
    if (!legalMoves || legalMoves.length === 0) return null;
    if (legalMoves.length === 1) return legalMoves[0];

    let maxDepth = 4;
    let timeLimitMs = 350;
    let useQuiescence = true;
    let noiseRange = 0;
    let blunderChance = 0;

    if (levelDepth <= 2) {
        maxDepth = 1;
        timeLimitMs = 60;
        useQuiescence = false;
        noiseRange = 110;
        blunderChance = 0.22;
    } else if (levelDepth <= 4) {
        maxDepth = 2;
        timeLimitMs = 180;
        useQuiescence = false;
        noiseRange = 45;
        blunderChance = 0.06;
    } else if (levelDepth <= 6) {
        maxDepth = 6;
        timeLimitMs = 800;
        useQuiescence = true;
        noiseRange = 6;
        blunderChance = 0;
    } else {
        maxDepth = 18;
        timeLimitMs = 2500;
        useQuiescence = true;
        noiseRange = 0;
        blunderChance = 0;
    }

    if (blunderChance > 0 && Math.random() < blunderChance) {
        return legalMoves[Math.floor(Math.random() * legalMoves.length)];
    }

    for (let i = 0; i < MAX_PLY; i++) {
        killerMoves[i][0] = null;
        killerMoves[i][1] = null;
    }
    for (let i = 0; i < 64; i++) {
        for (let j = 0; j < 64; j++) {
            historyTable[i][j] >>= 2;
        }
    }

    searchDeadline = performance.now() + timeLimitMs;
    searchAborted = false;
    searchNodes = 0;
    searchPathHashes.clear();

    const rootHash = computeZobristHash(board, turn);
    searchPathHashes.add(rootHash);

    let bestMoves = [legalMoves[0]];
    let currentMoves = orderMoves(board, legalMoves, null, 0);

    for (let d = 1; d <= maxDepth; d++) {
        let iterBestScore = -Infinity;
        let iterBestMoves = [];
        let alpha = -Infinity;
        const beta = Infinity;

        for (const m of currentMoves) {
            const nextB = applyMove(board, m);
            let score = -negamax(nextB, d - 1, -beta, -alpha, -turn, 1, useQuiescence);

            if (searchAborted) break;

            if (noiseRange > 0 && d === maxDepth) {
                score += Math.floor((Math.random() - 0.5) * noiseRange);
            }

            if (score > iterBestScore) {
                iterBestScore = score;
                iterBestMoves = [m];
            } else if (score === iterBestScore) {
                iterBestMoves.push(m);
            }

            if (score > alpha) {
                alpha = score;
            }
        }

        if (searchAborted) {
            break;
        }

        if (iterBestMoves.length > 0) {
            bestMoves = iterBestMoves;
            const topKey = moveKey(iterBestMoves[0]);
            currentMoves = orderMoves(board, currentMoves, topKey, 0);
        }

        if (iterBestScore > 12000) break;
    }

    searchPathHashes.clear();
    return bestMoves[Math.floor(Math.random() * bestMoves.length)];
}
