function evaluateBoard(b) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (p === EMPTY) continue;
      const centerBonus = (c >= 2 && c <= 5 && r >= 2 && r <= 5) ? 12 : 0;
      const diagBonus = (r === c || r + c === 7) ? 8 : 0;
      if (p === W_MAN) score += 100 + (7 - r) * 6 + centerBonus;
      else if (p === W_KING) score += 350 + centerBonus + diagBonus;
      else if (p === B_MAN) score -= 100 + r * 6 + centerBonus;
      else if (p === B_KING) score -= 350 + centerBonus + diagBonus;
    }
  }
  return score;
}

function minimax(b, depth, alpha, beta, maximizing) {
  const color = maximizing ? 1 : -1;
  const moves = getAllLegalMoves(b, color);
  if (moves.length === 0) {
    return maximizing ? -10000 - depth * 10 : 10000 + depth * 10;
  }
  if (depth === 0) {
    return evaluateBoard(b);
  }

  moves.sort((a, bMove) => bMove.captured.length - a.captured.length);

  if (maximizing) {
    let maxEval = -Infinity;
    for (const m of moves) {
      const ev = minimax(applyMove(b, m), depth - 1, alpha, beta, false);
      if (ev > maxEval) maxEval = ev;
      if (ev > alpha) alpha = ev;
      if (beta <= alpha) break;
    }
    return maxEval;
  } else {
    let minEval = Infinity;
    for (const m of moves) {
      const ev = minimax(applyMove(b, m), depth - 1, alpha, beta, true);
      if (ev < minEval) minEval = ev;
      if (ev < beta) beta = ev;
      if (beta <= alpha) break;
    }
    return minEval;
  }
}

function getBestBotMove(board, turn, legalMoves, depth) {
  const maximizing = turn === 1;
  let bestMoves = [];
  let bestScore = maximizing ? -Infinity : Infinity;

  for (const m of legalMoves) {
    const score = minimax(applyMove(board, m), depth - 1, -Infinity, Infinity, !maximizing);
    if (maximizing) {
      if (score > bestScore) { bestScore = score; bestMoves = [m]; }
      else if (score === bestScore) bestMoves.push(m);
    } else {
      if (score < bestScore) { bestScore = score; bestMoves = [m]; }
      else if (score === bestScore) bestMoves.push(m);
    }
  }

  if (bestMoves.length === 0) return null;
  return bestMoves[Math.floor(Math.random() * bestMoves.length)];
}
