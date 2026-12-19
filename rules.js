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
        moves.push({ from: [r, c], to: [nr, nc], path: [[nr, nc]], captured: [] });
      }
    }
  } else {
    for (const [dr, dc] of DIRS) {
      let nr = r + dr, nc = c + dc;
      while (isInside(nr, nc) && b[nr][nc] === EMPTY) {
        moves.push({ from: [r, c], to: [nr, nc], path: [[nr, nc]], captured: [] });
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

  function dfs(currBoard, r, c, piece, path, captured) {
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
          if (promotes(piece, lr)) {
            nextPiece = color === 1 ? W_KING : B_KING;
          }
          nextBoard[lr][lc] = nextPiece;
          dfs(nextBoard, lr, lc, nextPiece, [...path, [lr, lc]], [...captured, [mr, mc]]);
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
            for (const [landR, landC] of landingSquares) {
              const nextBoard = cloneBoard(currBoard);
              nextBoard[r][c] = EMPTY;
              nextBoard[landR][landC] = piece;
              dfs(nextBoard, landR, landC, piece, [...path, [landR, landC]], [...captured, [capR, capC]]);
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
        captured
      });
    }
  }

  dfs(b, startR, startC, startPiece, [], []);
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
  return `${sq(move.from)}${sep}${move.path.map(sq).join(sep)}`;
}
