export type GameMode = "p21";
export type BoardPresetKey = "4x5" | "5x6" | "6x6" | "8x8" | "10x10";
export type BotDifficulty = "easy" | "normal" | "master" | "grandmaster";
export type Direction = "H" | "V" | "S";
export type MatchStatus = "waiting" | "active" | "completed";
export type MatchVisibility = "public" | "private";
export type TileStyleKey = "rounded" | "sharp" | "tactile" | "hud";

export interface BoardPreset {
  key: BoardPresetKey;
  rows: number;
  cols: number;
  label: string;
}

export const BOARD_PRESETS: BoardPreset[] = [
  { key: "4x5", rows: 4, cols: 5, label: "Quick Blitz" },
  { key: "5x6", rows: 5, cols: 6, label: "Compact" },
  { key: "6x6", rows: 6, cols: 6, label: "Standard P-21" },
  { key: "8x8", rows: 8, cols: 8, label: "Tactical" },
  { key: "10x10", rows: 10, cols: 10, label: "Grand Board" },
];

export const BOT_DIFFICULTIES: { key: BotDifficulty; label: string; tagline: string }[] = [
  { key: "easy", label: "Easy", tagline: "Casual placements & short words" },
  { key: "normal", label: "Normal", tagline: "Balanced 2–5 letter strategy" },
  { key: "master", label: "Master", tagline: "Optimal intersections & extensions" },
  { key: "grandmaster", label: "Grandmaster", tagline: "High-value blocking & lookahead" },
];

export interface CellCoord {
  row: number;
  col: number;
  letter: string;
}

export interface EngineMove {
  moveNumber: number;
  playerId: string;
  word: string;
  startRow: number;
  startCol: number;
  direction: Direction;
  pointsEarned: number;
  basePoints: number;
  intersectionBonus: number;
  lengthBonus: number;
  formationBonus: number;
  formedWords: string[];
  newlyPlacedCells: CellCoord[];
  intersectingCells: CellCoord[];
  clientMoveId?: string;
  createdAt: string;
}

export interface MatchState {
  id: string;
  roomCode: string;
  mode: GameMode;
  visibility: MatchVisibility;
  allowSpectators: boolean;
  spectatorTokenHash?: string | null;
  rows: number;
  cols: number;
  turnTimerSeconds: number;
  turnDeadlineAt: string | null;
  board: string[][];
  playerIds: string[];
  playerNames: Record<string, string>;
  scores: Record<string, number>;
  currentTurnPlayerId: string | null;
  spectatorIds: string[];
  status: MatchStatus;
  winnerId: string | null;
  isDraw: boolean;
  endReason: string | null;
  endOfferBy: string | null;
  usedWords: string[];
  moves: EngineMove[];
  processedMoveIds: string[];
  consecutiveTimeouts: Record<string, number>;
  eloApplied: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerProfile {
  id: string;
  username: string;
  avatar: string;
  role: "player" | "admin";
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  gamesPlayed: number;
  isGuest: boolean;
  themeId: string;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  severity: "info" | "event" | "maintenance";
  createdAt: string;
}
