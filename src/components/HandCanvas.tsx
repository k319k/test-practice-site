import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";

export interface HandCanvasHandle {
  clear: () => void;
}

interface Props {
  /** true の間は書けない（採点後など） */
  disabled?: boolean;
  className?: string;
  ariaLabel: string;
  /** 値が変わると自動で消す（次の問題へ進んだとき） */
  resetKey?: string | number;
  /** guide: 漢字は中央の縦線、計算メモは薄い罫線 */
  variant?: "kanji" | "memo";
}

const INK = "#17242b";
const PAPER = "#fffdf8";

type Stroke = Array<[number, number]>;

/**
 * 手書きキャンバス（指・ペン・マウス）。
 * - 親の大きさが 0 のうちに初期化して空になる不具合を避けるため、ResizeObserver で大きさが確定してから
 *   内部の解像度を決める（Gemini 改善点1）。
 * - 線は 0〜1 の相対座標で持つので、画面の回転・サイズ変更でも消えずに引き直せる。
 * - 採点はしない。計算メモ・書き取りの下書きだけ（設計書 5.8 / 6.4）。
 */
export const HandCanvas = forwardRef<HandCanvasHandle, Props>(function HandCanvas({ disabled, className, ariaLabel, resetKey, variant = "kanji" }, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokes = useRef<Stroke[]>([]);
  const drawingId = useRef<number | null>(null);

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c || c.width === 0 || c.height === 0) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 紙の色は CSS の background が持つ。キャンバスは透明に戻し、
    // 中央のガイド線・罫線がビットマップに覆われないようにする
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = INK;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2.4, c.width / 190);
    for (const s of strokes.current) {
      if (s.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(s[0][0] * c.width, s[0][1] * c.height);
      if (s.length === 1) ctx.lineTo(s[0][0] * c.width + 0.01, s[0][1] * c.height);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0] * c.width, s[i][1] * c.height);
      ctx.stroke();
    }
  }, []);

  // 大きさが決まった・変わったときに、内部の解像度を合わせて引き直す
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return; // まだ配置されていない（0px）。次の通知を待つ
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const w = Math.round(r.width * dpr);
      const h = Math.round(r.height * dpr);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      redraw();
    };
    fit();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", fit);
      return () => window.removeEventListener("resize", fit);
    }
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [redraw]);

  const clear = useCallback(() => {
    strokes.current = [];
    drawingId.current = null;
    redraw();
  }, [redraw]);

  useImperativeHandle(ref, () => ({ clear }), [clear]);

  // 次の問題へ進んだら白紙に戻す
  useEffect(() => {
    clear();
  }, [resetKey, clear]);

  const pos = (e: React.PointerEvent): [number, number] => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  const lineTo = (s: Stroke, p: [number, number]) => {
    const c = canvasRef.current!;
    const ctx = c.getContext("2d");
    const last = s[s.length - 1];
    s.push(p);
    if (!ctx || !last) return;
    ctx.strokeStyle = INK;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2.4, c.width / 190);
    ctx.beginPath();
    ctx.moveTo(last[0] * c.width, last[1] * c.height);
    ctx.lineTo(p[0] * c.width, p[1] * c.height);
    ctx.stroke();
  };

  const bg =
    variant === "kanji"
      ? "linear-gradient(to right, transparent calc(50% - 0.5px), rgba(194,64,42,.25) 50%, transparent calc(50% + 0.5px)), " + PAPER
      : "repeating-linear-gradient(to bottom, transparent 0, transparent 31px, rgba(23,36,43,.10) 31px, rgba(23,36,43,.10) 32px), " + PAPER;

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-label={ariaLabel}
      role="img"
      draggable={false}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        width: "100%",
        aspectRatio: variant === "kanji" ? "4 / 3" : "16 / 10",
        border: "1px solid var(--rule-strong)",
        borderRadius: 3,
        background: bg,
        touchAction: "none",
        cursor: disabled ? "default" : "crosshair",
        margin: "0 auto",
        display: "block",
      }}
      onPointerDown={(e) => {
        if (disabled || drawingId.current !== null) return;
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 一部の環境では使えない */
        }
        drawingId.current = e.pointerId;
        const s: Stroke = [pos(e)];
        strokes.current.push(s);
        lineTo(s, s[0]);
      }}
      onPointerMove={(e) => {
        if (disabled || drawingId.current !== e.pointerId) return;
        const s = strokes.current[strokes.current.length - 1];
        if (s) lineTo(s, pos(e));
      }}
      onPointerUp={(e) => {
        if (drawingId.current === e.pointerId) drawingId.current = null;
      }}
      onPointerCancel={() => (drawingId.current = null)}
      onLostPointerCapture={(e) => {
        if (drawingId.current === e.pointerId) drawingId.current = null;
      }}
    />
  );
});
