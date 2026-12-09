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
}

export interface QuizState {
  book: Book;
  size: number;
  dir: Direction;
  typedEnabled: boolean;
  session: SetSession;
  current: ServedProblem | null;
  startedAt: number;
  records: QuizRecord[];
  servedIds: string[];
}
