import crypto from 'node:crypto';
import { AppError } from '../../utils/errors.js';

export type GameCode =
  | 'truth_or_dare'
  | 'ludo'
  | 'dominoes'
  | 'carrom'
  | 'snakes_and_ladders';

export interface GameMoveInput {
  action: string;
  tokenIndex?: number;
  tileIndex?: number;
  side?: 'left' | 'right';
  choice?: 'truth' | 'dare';
  pocket?: 'tl' | 'tr' | 'bl' | 'br';
  aimAngle?: number;
  power?: number;
}

export interface EngineMoveOutcome {
  nextState: Record<string, unknown>;
  nextTurnUserId: string | null;
  scoreDeltas: Record<string, number>;
  roundsIncrement: number;
  finished: boolean;
  winnerUserId: string | null;
  summaryText: string;
}

const TRUTH_PROMPTS = [
  'What song do you secretly sing at full volume when nobody is listening?',
  'Who was the last friend you texted, and what was it about?',
  'What is the funniest misheard lyric you actually believed?',
  'Which voice room topic could you talk about for 2 hours straight?',
  'What small habit instantly brightens your whole day?',
  'What is the bravest spontaneous thing you have ever done?',
];

const DARE_PROMPTS = [
  'Give a 10-second live radio intro for the current voice room!',
  'Describe your favorite snack using only three dramatic adjectives.',
  'Send an encouraging compliment to the player after you in turn order.',
  'Hype up the lobby with your best game-show host announcement.',
  'Speak your next sentence like a mysterious movie narrator.',
  'Pick a fun emoji theme that matches your mood and explain why.',
];

const LUDO_SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const SNAKES_AND_LADDERS_JUMPS: Record<number, number> = {
  3: 22,
  8: 26,
  20: 41,
  28: 76,
  50: 67,
  71: 92,
  80: 99,
  97: 78,
  95: 56,
  88: 24,
  62: 18,
  48: 26,
  36: 6,
  32: 10,
};

function nextPlayerInOrder(playerIds: string[], currentUserId: string): string {
  const idx = playerIds.indexOf(currentUserId);
  if (idx === -1 || playerIds.length === 0) return playerIds[0]!;
  return playerIds[(idx + 1) % playerIds.length]!;
}

export function createInitialGameState(
  gameCode: GameCode,
  playerIds: string[],
  targetRounds: number,
): { state: Record<string, unknown>; firstTurnUserId: string } {
  const firstTurnUserId = playerIds[0]!;

  switch (gameCode) {
    case 'truth_or_dare':
      return {
        firstTurnUserId,
        state: {
          phase: 'awaiting_spin',
          selectedPlayerId: firstTurnUserId,
          choice: null,
          prompt: null,
          history: [],
          targetRounds,
        },
      };

    case 'ludo': {
      const tokens: Record<string, number[]> = {};
      playerIds.forEach((uid) => {
        // 4 tokens per player; -1 = base yard, 0..55 = track, 56 = finished home
        tokens[uid] = [0, -1, -1, -1];
      });
      return {
        firstTurnUserId,
        state: {
          tokens,
          lastDice: null,
          awaitingMove: false,
          lastEvent: 'Roll the dice to start the Ludo race!',
          targetRounds,
        },
      };
    }

    case 'dominoes': {
      const allTiles: Array<[number, number]> = [];
      for (let i = 0; i <= 6; i += 1) {
        for (let j = i; j <= 6; j += 1) {
          allTiles.push([i, j]);
        }
      }
      for (let i = allTiles.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        const tmp = allTiles[i]!;
        allTiles[i] = allTiles[j]!;
        allTiles[j] = tmp;
      }
      const hands: Record<string, Array<[number, number]>> = {};
      const handSize = Math.min(7, Math.floor(20 / playerIds.length));
      let offset = 0;
      for (const uid of playerIds) {
        hands[uid] = allTiles.slice(offset, offset + handSize);
        offset += handSize;
      }
      const boneyard = allTiles.slice(offset);
      return {
        firstTurnUserId,
        state: {
          hands,
          boneyard,
          chain: [] as Array<[number, number]>,
          leftEnd: null as number | null,
          rightEnd: null as number | null,
          consecutivePasses: 0,
          lastEvent: 'Play any domino tile to open the board.',
          targetRounds,
        },
      };
    }

    case 'carrom':
      return {
        firstTurnUserId,
        state: {
          whiteCoinsRemaining: 9,
          blackCoinsRemaining: 9,
          queenAvailable: true,
          queenHolderId: null,
          queenPendingCoverBy: null,
          lastShot: null,
          lastEvent: 'Line up the striker and sink coins!',
          targetRounds,
        },
      };

    case 'snakes_and_ladders': {
      const positions: Record<string, number> = {};
      for (const uid of playerIds) positions[uid] = 1;
      return {
        firstTurnUserId,
        state: {
          positions,
          lastDice: null,
          lastJump: null,
          lastEvent: 'All players start on square 1!',
          targetRounds,
        },
      };
    }
  }
}

export function sanitizeGameStateForViewer(
  gameCode: GameCode,
  rawState: Record<string, unknown>,
  viewerUserId: string,
): Record<string, unknown> {
  if (gameCode !== 'dominoes') {
    return rawState;
  }
  const hands = (rawState.hands as Record<string, Array<[number, number]>> | undefined) ?? {};
  const handCounts: Record<string, number> = {};
  for (const [uid, tiles] of Object.entries(hands)) {
    handCounts[uid] = tiles.length;
  }
  const boneyard = Array.isArray(rawState.boneyard) ? rawState.boneyard : [];
  return {
    chain: rawState.chain ?? [],
    leftEnd: rawState.leftEnd ?? null,
    rightEnd: rawState.rightEnd ?? null,
    myHand: hands[viewerUserId] ?? [],
    handCounts,
    boneyardCount: boneyard.length,
    consecutivePasses: rawState.consecutivePasses ?? 0,
    lastEvent: rawState.lastEvent ?? '',
    targetRounds: rawState.targetRounds ?? 5,
  };
}

export function applyAuthoritativeGameMove(input: {
  gameCode: GameCode;
  state: Record<string, unknown>;
  playerIds: string[];
  scores: Record<string, number>;
  currentTurnUserId: string;
  actorUserId: string;
  roundNumber: number;
  targetRounds: number;
  move: GameMoveInput;
}): EngineMoveOutcome {
  if (!input.playerIds.includes(input.actorUserId)) {
    throw new AppError(403, 'NOT_GAME_PLAYER', 'Join the game session before making a move.');
  }
  if (input.currentTurnUserId !== input.actorUserId) {
    throw new AppError(409, 'NOT_YOUR_TURN', 'Wait for your turn before moving.');
  }

  const nextState = structuredClone(input.state);
  const scoreDeltas: Record<string, number> = {};

  switch (input.gameCode) {
    case 'truth_or_dare': {
      const phase = String(nextState.phase ?? 'awaiting_spin');
      if (input.move.action === 'choose') {
        if (phase !== 'awaiting_spin' && phase !== 'awaiting_choice') {
          throw new AppError(409, 'INVALID_GAME_ACTION', 'Complete the current prompt before choosing again.');
        }
        const choice = input.move.choice;
        if (choice !== 'truth' && choice !== 'dare') {
          throw new AppError(400, 'INVALID_CHOICE', 'Choose either truth or dare.');
        }
        const pool = choice === 'truth' ? TRUTH_PROMPTS : DARE_PROMPTS;
        const prompt = pool[crypto.randomInt(pool.length)]!;
        nextState.phase = 'awaiting_complete';
        nextState.selectedPlayerId = input.actorUserId;
        nextState.choice = choice;
        nextState.prompt = prompt;
        return {
          nextState,
          nextTurnUserId: input.actorUserId,
          scoreDeltas,
          roundsIncrement: 0,
          finished: false,
          winnerUserId: null,
          summaryText: `${choice.toUpperCase()} prompt drawn.`,
        };
      }
      if (input.move.action === 'complete_round') {
        if (phase !== 'awaiting_complete') {
          throw new AppError(409, 'INVALID_GAME_ACTION', 'Choose Truth or Dare before completing the round.');
        }
        const nextRound = input.roundNumber + 1;
        const history = Array.isArray(nextState.history) ? nextState.history : [];
        history.unshift({
          round: nextRound,
          playerId: input.actorUserId,
          choice: nextState.choice,
          prompt: nextState.prompt,
        });
        nextState.history = history.slice(0, 12);
        nextState.phase = 'awaiting_spin';
        nextState.choice = null;
        nextState.prompt = null;
        scoreDeltas[input.actorUserId] = 10;

        const finished = nextRound >= input.targetRounds;
        const nextTurn = finished ? null : nextPlayerInOrder(input.playerIds, input.actorUserId);
        nextState.selectedPlayerId = nextTurn;

        const winnerUserId = finished ? resolveLeader(input.playerIds, input.scores, scoreDeltas) : null;
        return {
          nextState,
          nextTurnUserId: nextTurn,
          scoreDeltas,
          roundsIncrement: 1,
          finished,
          winnerUserId,
          summaryText: `Round ${nextRound} completed! +10 pts.`,
        };
      }
      throw new AppError(400, 'INVALID_GAME_ACTION', 'Unsupported Truth or Dare action.');
    }

    case 'ludo': {
      const tokensMap = (nextState.tokens as Record<string, number[]>) ?? {};
      const myTokens = [...(tokensMap[input.actorUserId] ?? [0, -1, -1, -1])];
      const awaitingMove = Boolean(nextState.awaitingMove);

      if (input.move.action === 'roll') {
        if (awaitingMove) {
          throw new AppError(409, 'MOVE_REQUIRED', 'Select a token for your rolled dice value first.');
        }
        const dice = crypto.randomInt(1, 7);
        const movableIndices = myTokens
          .map((pos, idx) => ({ pos, idx }))
          .filter(({ pos }) => (pos === -1 ? dice === 6 : pos < 56 && pos + dice <= 56))
          .map(({ idx }) => idx);

        if (movableIndices.length === 0) {
          const nextRound = input.roundNumber + 1;
          const finished = nextRound >= input.targetRounds;
          nextState.lastDice = dice;
          nextState.awaitingMove = false;
          nextState.lastEvent = `Rolled ${dice} with no legal token moves — turn passed.`;
          return {
            nextState,
            nextTurnUserId: finished ? null : nextPlayerInOrder(input.playerIds, input.actorUserId),
            scoreDeltas,
            roundsIncrement: 1,
            finished,
            winnerUserId: finished ? resolveLeader(input.playerIds, input.scores, scoreDeltas) : null,
            summaryText: String(nextState.lastEvent),
          };
        }

        nextState.lastDice = dice;
        nextState.awaitingMove = true;
        nextState.movableIndices = movableIndices;
        nextState.lastEvent = `Rolled ${dice}! Pick one highlighted token.`;
        return {
          nextState,
          nextTurnUserId: input.actorUserId,
          scoreDeltas,
          roundsIncrement: 0,
          finished: false,
          winnerUserId: null,
          summaryText: String(nextState.lastEvent),
        };
      }

      if (input.move.action === 'move_token') {
        if (!awaitingMove || typeof nextState.lastDice !== 'number') {
          throw new AppError(409, 'ROLL_REQUIRED', 'Roll the dice before moving a token.');
        }
        const dice = nextState.lastDice as number;
        const idx = input.move.tokenIndex ?? -1;
        if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
          throw new AppError(400, 'INVALID_TOKEN', 'Select token 0..3.');
        }
        const currentPos = myTokens[idx]!;
        let nextPos: number;
        if (currentPos === -1) {
          if (dice !== 6) throw new AppError(409, 'ILLEGAL_MOVE', 'Need a 6 to deploy a token from yard.');
          nextPos = 0;
        } else {
          if (currentPos >= 56 || currentPos + dice > 56) {
            throw new AppError(409, 'ILLEGAL_MOVE', 'Dice roll overshoots home target.');
          }
          nextPos = currentPos + dice;
        }

        myTokens[idx] = nextPos;
        tokensMap[input.actorUserId] = myTokens;

        let points = nextPos === 56 ? 25 : Math.max(1, dice);
        let captureNote = '';
        if (nextPos >= 0 && nextPos < 52 && !LUDO_SAFE_SQUARES.has(nextPos)) {
          for (const otherUid of input.playerIds) {
            if (otherUid === input.actorUserId) continue;
            const otherTokens = tokensMap[otherUid] ?? [];
            for (let t = 0; t < otherTokens.length; t += 1) {
              if (otherTokens[t] === nextPos) {
                otherTokens[t] = -1;
                points += 15;
                captureNote = ' Captured opponent token!';
              }
            }
            tokensMap[otherUid] = otherTokens;
          }
        }

        scoreDeltas[input.actorUserId] = points;
        nextState.tokens = tokensMap;
        nextState.awaitingMove = false;
        delete nextState.movableIndices;

        const allHome = myTokens.every((p) => p === 56);
        const nextRound = input.roundNumber + 1;
        const finished = allHome || nextRound >= input.targetRounds;
        const nextTurn = finished
          ? null
          : dice === 6
            ? input.actorUserId
            : nextPlayerInOrder(input.playerIds, input.actorUserId);

        nextState.lastEvent = `Moved token #${idx + 1} (+${dice}) -> tile ${nextPos}.${captureNote}`;
        return {
          nextState,
          nextTurnUserId: nextTurn,
          scoreDeltas,
          roundsIncrement: 1,
          finished,
          winnerUserId: finished
            ? (allHome ? input.actorUserId : resolveLeader(input.playerIds, input.scores, scoreDeltas))
            : null,
          summaryText: String(nextState.lastEvent),
        };
      }

      throw new AppError(400, 'INVALID_GAME_ACTION', 'Use roll or move_token in Ludo.');
    }

    case 'dominoes': {
      const hands = (nextState.hands as Record<string, Array<[number, number]>>) ?? {};
      const myHand = [...(hands[input.actorUserId] ?? [])];
      const chain = [...((nextState.chain as Array<[number, number]>) ?? [])];
      let leftEnd = nextState.leftEnd as number | null;
      let rightEnd = nextState.rightEnd as number | null;
      const boneyard = [...((nextState.boneyard as Array<[number, number]>) ?? [])];

      if (input.move.action === 'draw') {
        if (boneyard.length === 0) {
          const passes = Number(nextState.consecutivePasses ?? 0) + 1;
          nextState.consecutivePasses = passes;
          const nextRound = input.roundNumber + 1;
          const finished = passes >= input.playerIds.length || nextRound >= input.targetRounds;
          nextState.lastEvent = 'Boneyard empty — passed turn.';
          return {
            nextState,
            nextTurnUserId: finished ? null : nextPlayerInOrder(input.playerIds, input.actorUserId),
            scoreDeltas,
            roundsIncrement: 1,
            finished,
            winnerUserId: finished ? resolveLeader(input.playerIds, input.scores, scoreDeltas) : null,
            summaryText: String(nextState.lastEvent),
          };
        }
        const drawn = boneyard.shift()!;
        myHand.push(drawn);
        hands[input.actorUserId] = myHand;
        nextState.hands = hands;
        nextState.boneyard = boneyard;
        nextState.lastEvent = 'Drew a domino tile from boneyard.';
        return {
          nextState,
          nextTurnUserId: input.actorUserId,
          scoreDeltas,
          roundsIncrement: 0,
          finished: false,
          winnerUserId: null,
          summaryText: String(nextState.lastEvent),
        };
      }

      if (input.move.action === 'play_tile') {
        const tileIndex = input.move.tileIndex ?? -1;
        if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= myHand.length) {
          throw new AppError(400, 'INVALID_TILE', 'Selected tile is out of bounds.');
        }
        const tile = myHand[tileIndex]!;
        const [a, b] = tile;

        if (chain.length === 0) {
          chain.push([a, b]);
          leftEnd = a;
          rightEnd = b;
        } else {
          const preferSide = input.move.side;
          const fitsRight = a === rightEnd || b === rightEnd;
          const fitsLeft = a === leftEnd || b === leftEnd;
          if (!fitsLeft && !fitsRight) {
            throw new AppError(409, 'ILLEGAL_MOVE', `Tile [${a}|${b}] does not match open ends ${leftEnd} or ${rightEnd}.`);
          }
          const placeRight = preferSide === 'right' ? fitsRight : preferSide === 'left' ? !fitsLeft : fitsRight;
          if (placeRight && fitsRight) {
            const oriented: [number, number] = a === rightEnd ? [a, b] : [b, a];
            chain.push(oriented);
            rightEnd = oriented[1];
          } else {
            const oriented: [number, number] = b === leftEnd ? [a, b] : [b, a];
            chain.unshift(oriented);
            leftEnd = oriented[0];
          }
        }

        myHand.splice(tileIndex, 1);
        hands[input.actorUserId] = myHand;
        nextState.hands = hands;
        nextState.chain = chain;
        nextState.leftEnd = leftEnd;
        nextState.rightEnd = rightEnd;
        nextState.consecutivePasses = 0;

        const pts = Math.max(2, a + b);
        scoreDeltas[input.actorUserId] = pts;

        const nextRound = input.roundNumber + 1;
        const emptied = myHand.length === 0;
        const finished = emptied || nextRound >= input.targetRounds;
        nextState.lastEvent = `Played [${a}|${b}] for +${pts} pts.`;

        return {
          nextState,
          nextTurnUserId: finished ? null : nextPlayerInOrder(input.playerIds, input.actorUserId),
          scoreDeltas,
          roundsIncrement: 1,
          finished,
          winnerUserId: finished
            ? (emptied ? input.actorUserId : resolveLeader(input.playerIds, input.scores, scoreDeltas))
            : null,
          summaryText: String(nextState.lastEvent),
        };
      }

      throw new AppError(400, 'INVALID_GAME_ACTION', 'Use play_tile or draw in Dominoes.');
    }

    case 'carrom': {
      if (input.move.action !== 'strike') {
        throw new AppError(400, 'INVALID_GAME_ACTION', 'Use strike action in Carrom.');
      }
      const power = Number(input.move.power ?? 65);
      if (!Number.isFinite(power) || power < 10 || power > 100) {
        throw new AppError(400, 'INVALID_STRIKE', 'Strike power must be between 10 and 100.');
      }

      let white = Number(nextState.whiteCoinsRemaining ?? 9);
      let black = Number(nextState.blackCoinsRemaining ?? 9);
      let queenAvailable = Boolean(nextState.queenAvailable);
      const queenPendingBy = nextState.queenPendingCoverBy as string | null;

      // Authoritative deterministic-weighted pocket probability derived on backend
      const roll = crypto.randomInt(100);
      const successThreshold = power >= 45 && power <= 88 ? 78 : 56;
      const pocket = input.move.pocket ?? 'tr';

      let points = 0;
      let summary = '';
      if (roll < successThreshold && (white > 0 || black > 0 || queenAvailable)) {
        if (queenPendingBy === input.actorUserId && (white > 0 || black > 0)) {
          if (white > 0) white -= 1;
          else black -= 1;
          nextState.queenHolderId = input.actorUserId;
          nextState.queenPendingCoverBy = null;
          points = 5;
          summary = `Covered the Queen in ${pocket.toUpperCase()} pocket! (+5 pts)`;
        } else if (queenAvailable && roll % 5 === 0) {
          queenAvailable = false;
          nextState.queenPendingCoverBy = input.actorUserId;
          points = 3;
          summary = `Pocketed the Red Queen! Sink another coin to cover.`;
        } else if (white > 0 && (black === 0 || roll % 2 === 0)) {
          white -= 1;
          points = 2;
          summary = `Crisp strike into ${pocket.toUpperCase()} pocket — White coin sunk (+2 pts).`;
        } else if (black > 0) {
          black -= 1;
          points = 1;
          summary = `Pocketed Black coin in ${pocket.toUpperCase()} (+1 pt).`;
        }
      } else {
        if (queenPendingBy === input.actorUserId) {
          queenAvailable = true;
          nextState.queenPendingCoverBy = null;
          summary = 'Strike missed and Queen returned to center.';
        } else {
          summary = 'Striker clipped cleanly off the rail — no coin pocketed.';
        }
      }

      if (points > 0) {
        scoreDeltas[input.actorUserId] = points;
      }
      nextState.whiteCoinsRemaining = white;
      nextState.blackCoinsRemaining = black;
      nextState.queenAvailable = queenAvailable;
      nextState.lastShot = {
        playerId: input.actorUserId,
        pocket,
        power,
        points,
      };
      nextState.lastEvent = summary;

      const nextRound = input.roundNumber + 1;
      const cleared = white === 0 && black === 0 && !queenAvailable;
      const finished = cleared || nextRound >= input.targetRounds;

      return {
        nextState,
        nextTurnUserId: finished
          ? null
          : points > 0
            ? input.actorUserId
            : nextPlayerInOrder(input.playerIds, input.actorUserId),
        scoreDeltas,
        roundsIncrement: 1,
        finished,
        winnerUserId: finished ? resolveLeader(input.playerIds, input.scores, scoreDeltas) : null,
        summaryText: summary,
      };
    }

    case 'snakes_and_ladders': {
      if (input.move.action !== 'roll') {
        throw new AppError(400, 'INVALID_GAME_ACTION', 'Use roll action in Snakes and Ladders.');
      }
      const positions = { ...((nextState.positions as Record<string, number>) ?? {}) };
      const current = positions[input.actorUserId] ?? 1;
      const dice = crypto.randomInt(1, 7);
      let landing = current + dice > 100 ? current : current + dice;
      let jumpInfo: { from: number; to: number; kind: 'ladder' | 'snake' } | null = null;

      if (SNAKES_AND_LADDERS_JUMPS[landing] !== undefined) {
        const target = SNAKES_AND_LADDERS_JUMPS[landing]!;
        jumpInfo = { from: landing, to: target, kind: target > landing ? 'ladder' : 'snake' };
        landing = target;
      }

      positions[input.actorUserId] = landing;
      nextState.positions = positions;
      nextState.lastDice = dice;
      nextState.lastJump = jumpInfo;

      const progressGain = Math.max(1, landing - current);
      scoreDeltas[input.actorUserId] = jumpInfo?.kind === 'ladder' ? progressGain + 8 : Math.max(1, dice);

      const nextRound = input.roundNumber + 1;
      const reachedGoal = landing === 100;
      const finished = reachedGoal || nextRound >= input.targetRounds;

      const jumpText = jumpInfo
        ? jumpInfo.kind === 'ladder'
          ? ` Climbed ladder ${jumpInfo.from} -> ${jumpInfo.to}!`
          : ` Slid down snake ${jumpInfo.from} -> ${jumpInfo.to}!`
        : '';
      nextState.lastEvent = `Rolled ${dice} -> square ${landing}.${jumpText}`;

      return {
        nextState,
        nextTurnUserId: finished
          ? null
          : dice === 6
            ? input.actorUserId
            : nextPlayerInOrder(input.playerIds, input.actorUserId),
        scoreDeltas,
        roundsIncrement: 1,
        finished,
        winnerUserId: finished
          ? (reachedGoal ? input.actorUserId : resolveLeader(input.playerIds, input.scores, scoreDeltas))
          : null,
        summaryText: String(nextState.lastEvent),
      };
    }
  }
}

function resolveLeader(
  playerIds: string[],
  scores: Record<string, number>,
  deltas: Record<string, number>,
): string {
  let bestId = playerIds[0]!;
  let bestScore = -1;
  for (const uid of playerIds) {
    const total = (scores[uid] ?? 0) + (deltas[uid] ?? 0);
    if (total > bestScore) {
      bestScore = total;
      bestId = uid;
    }
  }
  return bestId;
}
