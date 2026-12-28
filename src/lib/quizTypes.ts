import { useEffect, useMemo, useRef, useState } from "react";
import { AppData, AnswerEvent, Book, Direction, StoredSession } from "../lib/types";
import { buildChoices, SetSession, ServedProblem } from "../engine/session";

export interface QuizRecord {
  itemId: string;
  no: number;
  prompt: string;
  answer: string;
  mode: "choice" | "typed" | "writing";
  retry: boolean;
  correct: boolean;
  ms: number;
  reading?: string;
  /** 1.2秒未満の連打。記録に含めない（5.7） */
  tooFast?: boolean;
}

export interface QuizState {
  book: Book;
  setId: string;
  size: number;
  /** 範囲・苦手で絞ったときの対象（もう1セットにも引き継ぐ） */
  itemIds?: string[];
  dir: Direction;
  typedEnabled: boolean;
  /** 選択式の選択肢の数 */
  choiceCount: number;
  /** 無限モード */
  endless?: boolean;
  session: SetSession;
  current: ServedProblem | null;
  startedAt: number;
  records: QuizRecord[];
  servedIds: string[];
  timer?: {
    workMin: number;
    breakMin: number;
    longBreakMin: number;
  };
}
