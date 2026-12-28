import { IconArrowRight } from "./Icons";

/** 「英 → 日」のような向きの表記。矢印は文字ではなくアイコンで描く */
export function DirLabel({ text }: { text: string }) {
  const parts = text.split(/\s*[→]\s*/);
  if (parts.length < 2) return <>{text}</>;
  return (
    <span className="dir-label">
      {parts.map((part, i) => (
        <span key={i} className="dir-label-part">
          {i > 0 && <IconArrowRight size={12} className="dir-arrow" />}
          {part}
        </span>
      ))}
    </span>
  );
}
