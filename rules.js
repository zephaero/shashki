const EMPTY = 0, W_MAN = 1, W_KING = 2, B_MAN = -1, B_KING = -2;
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

function cloneBoard(b) {
  return b.map(row => row.slice());
}

function isInside(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function pieceOwner(p) {
  if (p > 0) return 1;
  if (p < 0) return -1;
  return 0;
}

function isKing(p) {
  return Math.abs(p) === 2;
}

function promotes(p, r) {
  return (p === W_MAN && r === 0) || (p === B_MAN && r === 7);
}

function getAllLegalMoves(b, color) {
  let captures = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (pieceOwner(b[r][c]) === color) {
        captures.push(...getCaptureSequences(b, r, c));
      }
    }
  }
  if (captures.length > 0) return captures;

  let quiet = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (pieceOwner(b[r][c]) === color) {
        quiet.push(...getQuietMoves(b, r, c));
      }
    }
  }
  return quiet;
}

function getQuietMoves(b, r, c) {
  const p = b[r][c];
  const color = pieceOwner(p);
  const moves = [];

  if (!isKing(p)) {
    const forward = color === 1 ? -1 : 1;
    for (const dc of [-1, 1]) {
      const nr = r + forward, nc = c + dc;
      if (isInside(nr, nc) && b[nr][nc] === EMPTY) {
        moves.push({
          from: [r, c],
          to: [nr, nc],
          path: [[nr, nc]],
          captured: [],
          promoted: promotes(p, nr)
        });
      }
    }
  } else {
    for (const [dr, dc] of DIRS) {
      let nr = r + dr, nc = c + dc;
      while (isInside(nr, nc) && b[nr][nc] === EMPTY) {
        moves.push({
          from: [r, c],
          to: [nr, nc],
          path: [[nr, nc]],
          captured: [],
          promoted: false
        });
        nr += dr;
        nc += dc;
      }
    }
  }
  return moves;
}

function getCaptureSequences(b, startR, startC) {
  const results = [];
  const startPiece = b[startR][startC];

  function dfs(currBoard, r, c, piece, path, captured, wasPromoted) {
    let foundNext = false;
    const color = pieceOwner(piece);

    if (!isKing(piece)) {
      for (const [dr, dc] of DIRS) {
        const mr = r + dr, mc = c + dc;
        const lr = r + 2 * dr, lc = c + 2 * dc;
        if (isInside(lr, lc) && pieceOwner(currBoard[mr][mc]) === -color && currBoard[lr][lc] === EMPTY) {
          if (captured.some(([cr, cc]) => cr === mr && cc === mc)) continue;
          foundNext = true;
          const nextBoard = cloneBoard(currBoard);
          nextBoard[r][c] = EMPTY;
          let nextPiece = piece;
          let promotedNow = wasPromoted;
          if (promotes(piece, lr)) {
            nextPiece = color === 1 ? W_KING : B_KING;
            promotedNow = true;
          }
          nextBoard[lr][lc] = nextPiece;
          dfs(nextBoard, lr, lc, nextPiece, [...path, [lr, lc]], [...captured, [mr, mc]], promotedNow);
        }
      }
    } else {
      for (const [dr, dc] of DIRS) {
        let nr = r + dr, nc = c + dc;
        while (isInside(nr, nc) && currBoard[nr][nc] === EMPTY && !captured.some(([cr, cc]) => cr === nr && cc === nc)) {
          nr += dr;
          nc += dc;
        }
        if (!isInside(nr, nc)) continue;
        if (captured.some(([cr, cc]) => cr === nr && cc === nc)) continue;
        if (pieceOwner(currBoard[nr][nc]) === -color) {
          const capR = nr, capC = nc;
          let lr = capR + dr, lc = capC + dc;
          const landingSquares = [];
          while (isInside(lr, lc) && currBoard[lr][lc] === EMPTY && !captured.some(([cr, cc]) => cr === lr && cc === lc)) {
            landingSquares.push([lr, lc]);
            lr += dr;
            lc += dc;
          }
          if (landingSquares.length > 0) {
            foundNext = true;
            const subResults = [];

            for (const [landR, landC] of landingSquares) {
              const nextBoard = cloneBoard(currBoard);
              nextBoard[r][c] = EMPTY;
              nextBoard[landR][landC] = piece;

              const beforeLen = results.length;
              dfs(nextBoard, landR, landC, piece, [...path, [landR, landC]], [...captured, [capR, capC]], wasPromoted);

              const added = results.slice(beforeLen);
              const hasContinuation = added.some(m => m.captured.length > captured.length + 1);
              subResults.push({ added, hasContinuation });
            }

            if (subResults.some(s => s.hasContinuation)) {
              results.length -= subResults.reduce((acc, s) => acc + s.added.length, 0);
              for (const s of subResults) {
                if (s.hasContinuation) {
                  results.push(...s.added);
                }
              }
            }
          }
        }
      }
    }

    if (!foundNext && captured.length > 0) {
      results.push({
        from: [startR, startC],
        to: path[path.length - 1],
        path,
        captured,
        promoted: wasPromoted
      });
    }
  }

  dfs(b, startR, startC, startPiece, [], [], false);
  return results;
}

function applyMove(b, move) {
  const nb = cloneBoard(b);
  let p = nb[move.from[0]][move.from[1]];
  nb[move.from[0]][move.from[1]] = EMPTY;

  for (const [cr, cc] of move.captured) {
    nb[cr][cc] = EMPTY;
  }
  for (const [pr, pc] of move.path) {
    if (promotes(p, pr)) {
      p = pieceOwner(p) === 1 ? W_KING : B_KING;
    }
  }
  nb[move.to[0]][move.to[1]] = p;
  return nb;
}

function formatMoveNotation(move) {
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const sq = ([r, c]) => `${files[c]}${8 - r}`;
  const sep = move.captured.length > 0 ? ':' : '-';
  const suffix = move.promoted ? 'д' : '';
  return `${sq(move.from)}${sep}${move.path.map(sq).join(sep)}${suffix}`;
}

function createDrawTracker() {
  return {
    kingOnlyPlies: 0,
    noProgressPlies: 0,
    endgamePlies: 0,
    endgameSignature: ''
  };
}

function analyzeEndgame(b) {
  let wMen = 0, wKings = 0, bMen = 0, bKings = 0;
  let singleKingPos = null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (p === W_MAN) wMen++;
      else if (p === W_KING) { wKings++; singleKingPos = [r, c]; }
      else if (p === B_MAN) bMen++;
      else if (p === B_KING) { bKings++; singleKingPos = [r, c]; }
    }
  }

  const wTotal = wMen + wKings;
  const bTotal = bMen + bKings;
  const total = wTotal + bTotal;
  const bothHaveKings = wKings > 0 && bKings > 0;
  const isSingleKingOnMainDiag = (wKings + bKings === 1) && singleKingPos && (singleKingPos[0] + singleKingPos[1] === 7);

  return { wMen, wKings, bMen, bKings, wTotal, bTotal, total, bothHaveKings, isSingleKingOnMainDiag };
}

function updateDrawTracker(tracker, prevBoard, nextBoard, move) {
  const movingPiece = prevBoard[move.from[0]][move.from[1]];
  const wasCapture = move.captured.length > 0;
  const wasManMove = !isKing(movingPiece);
  const wasPromotion = Boolean(move.promoted) || (!wasManMove && isKing(nextBoard[move.to[0]][move.to[1]]));

  const info = analyzeEndgame(nextBoard);
  const onlyKingsOnBoard = info.wMen === 0 && info.bMen === 0;

  if (wasCapture || wasManMove || !onlyKingsOnBoard) {
    tracker.kingOnlyPlies = 0;
  } else {
    tracker.kingOnlyPlies++;
  }

  if (wasCapture || wasPromotion) {
    tracker.noProgressPlies = 0;
  } else {
    tracker.noProgressPlies++;
  }

  const sig = `${info.wMen}-${info.wKings}-${info.bMen}-${info.bKings}`;
  if (wasCapture || wasPromotion || sig !== tracker.endgameSignature) {
    tracker.endgameSignature = sig;
    tracker.endgamePlies = 0;
  } else {
    tracker.endgamePlies++;
  }

  if (tracker.kingOnlyPlies >= 30) {
    return 'Ничья: 15 ходов только дамками';
  }

  const isThreeVsOneKingMainDiag =
    ((info.wTotal === 3 && info.wKings >= 1 && info.bTotal === 1 && info.bKings === 1) ||
     (info.bTotal === 3 && info.bKings >= 1 && info.wTotal === 1 && info.wKings === 1)) &&
    info.isSingleKingOnMainDiag;

  if (isThreeVsOneKingMainDiag && tracker.endgamePlies >= 10) {
    return 'Ничья: 5 ходов (3 шашки против дамки на большой дороге)';
  }

  const isThreePlusVsOneKing =
    (info.wTotal >= 3 && info.wKings >= 1 && info.bTotal === 1 && info.bKings === 1) ||
    (info.bTotal >= 3 && info.bKings >= 1 && info.wTotal === 1 && info.wKings === 1);

  if (isThreePlusVsOneKing && tracker.endgamePlies >= 30) {
    return 'Ничья: 15 ходов (3 и более против 1 дамки)';
  }

  if (info.bothHaveKings) {
    if ((info.total === 2 || info.total === 3) && tracker.noProgressPlies >= 10) {
      return 'Ничья: 5 ходов в 2- или 3-фигурном окончании';
    }
    if ((info.total === 4 || info.total === 5) && tracker.noProgressPlies >= 60) {
      return 'Ничья: 30 ходов в 4- или 5-фигурном окончании';
    }
    if ((info.total === 6 || info.total === 7) && tracker.noProgressPlies >= 120) {
      return 'Ничья: 60 ходов в 6- или 7-фигурном окончании';
    }
  }

  return null;
}
