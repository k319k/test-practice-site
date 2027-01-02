import { useMemo, useState } from "react";
import { Book, Subject } from "../lib/types";
import { bookCount, subjectLabel } from "../lib/books";
import { IconChevron, IconX } from "../components/Icons";

const TAGS_KEY = "tps:book-tags:v1";

type TagMap = Record<string, string[]>;

function loadTags(): TagMap {
  try {
    const raw = localStorage.getItem(TAGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: TagMap = {};
    for (const [bookId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const tags = value.filter((t): t is string => typeof t === "string" && t.trim() !== "").slice(0, 20);
      if (tags.length > 0) out[bookId] = tags;
    }
    return out;
  } catch {
    return {};
  }
}

/** タグの表記ゆれをそろえる（前後の空白・先頭の#を除く） */
export function normalizeTag(raw: string): string {
  return raw.normalize("NFKC").trim().replace(/^#+/, "").trim().slice(0, 20);
}

interface Props {
  books: Book[];
  onOpenBook: (id: string) => void;
}

export function BooksView({ books, onOpenBook }: Props) {
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState<"all" | Subject>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tags, setTags] = useState<TagMap>(() => loadTags());
  const [tagOpen, setTagOpen] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  const updateTags = (bookId: string, next: string[]) => {
    setTags((prev) => {
      const copy = { ...prev };
      if (next.length === 0) delete copy[bookId];
      else copy[bookId] = next;
      try {
        localStorage.setItem(TAGS_KEY, JSON.stringify(copy));
      } catch {
        /* 保存できなくてもその場の表示は変わる */
      }
      return copy;
    });
  };

  const addTag = (bookId: string) => {
    const tag = normalizeTag(tagDraft);
    if (!tag) return;
    const current = tags[bookId] ?? [];
    if (!current.includes(tag)) updateTags(bookId, [...current, tag].slice(0, 20));
    setTagDraft("");
    setTagOpen(null);
  };

  const removeTag = (bookId: string, tag: string) => {
    const next = (tags[bookId] ?? []).filter((t) => t !== tag);
    updateTags(bookId, next);
    if (tagFilter === tag && next.length === 0) setTagFilter(null);
  };

  // 教材一覧に自作テストは含めない（/my で扱う）
  const materials = useMemo(() => books.filter((b) => b.kind !== "my"), [books]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const list of Object.values(tags)) for (const t of list) set.add(t);
    return [...set].sort((a, b) => a.localeCompare(b, "ja"));
  }, [tags]);

  const subjects = useMemo(() => {
    const set = new Set<Subject>();
    for (const b of materials) set.add(b.subject);
    return [...set];
  }, [materials]);

  const filtered = useMemo(() => {
    const q = query.normalize("NFKC").trim().toLowerCase();
    return materials.filter((b) => {
      if (subject !== "all" && b.subject !== subject) return false;
      const bookTags = tags[b.id] ?? [];
      if (tagFilter && !bookTags.includes(tagFilter)) return false;
      if (!q) return true;
      const haystack = [b.title, subjectLabel(b.subject), b.note ?? "", ...bookTags].join(" ").normalize("NFKC").toLowerCase();
      if (haystack.includes(q)) return true;
      return b.items.some(
        (it) =>
          it.prompt.normalize("NFKC").toLowerCase().includes(q) ||
          it.answer.normalize("NFKC").toLowerCase().includes(q) ||
          (it.reading ?? "").normalize("NFKC").toLowerCase().includes(q),
      );
    });
  }, [materials, subject, tagFilter, query, tags]);

  return (
    <div className="page books-page">
      <div className="rule-head">
        <h2>教材一覧</h2>
        <span className="tiny muted">{filtered.length} / {materials.length}冊</span>
      </div>

      <div className="books-search">
        <input
          className="input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="教材名・タグ・問題文で検索"
          aria-label="教材を検索"
        />
        <div className="seg mini books-filter" role="group" aria-label="教科で絞り込む">
          <button aria-pressed={subject === "all"} onClick={() => setSubject("all")}>すべて</button>
          {subjects.map((s) => (
            <button key={s} aria-pressed={subject === s} onClick={() => setSubject(s)}>
              {subjectLabel(s)}
            </button>
          ))}
        </div>
        {allTags.length > 0 && (
          <div className="books-tag-filter" aria-label="タグで絞り込む">
            <span className="tiny muted">タグ:</span>
            {allTags.map((t) => (
              <button
                key={t}
                className={`books-tag-chip${tagFilter === t ? " active" : ""}`}
                aria-pressed={tagFilter === t}
                onClick={() => setTagFilter(tagFilter === t ? null : t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="empty">条件に合う教材がありません。</div>
      ) : (
        <div className="books-list">
          {filtered.map((b) => {
            const bookTags = tags[b.id] ?? [];
            return (
              <div className="books-card" key={b.id}>
                <button className="books-open" onClick={() => onOpenBook(b.id)}>
                  <span className="books-main">
                    <span className="name">{b.title}</span>
                    <span className="sub">
                      {subjectLabel(b.subject)}・{bookCount(b)}項目
                    </span>
                  </span>
                  <IconChevron className="row-go" />
                </button>
                <div className="books-tags">
                  {bookTags.map((t) => (
                    <span className="books-tag" key={t}>
                      {t}
                      <button
                        className="books-tag-x"
                        aria-label={`タグ「${t}」を外す`}
                        onClick={() => removeTag(b.id, t)}
                      >
                        <IconX size={12} />
                      </button>
                    </span>
                  ))}
                  {tagOpen === b.id ? (
                    <form
                      className="books-tag-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addTag(b.id);
                      }}
                    >
                      <input
                        className="input"
                        autoFocus
                        value={tagDraft}
                        maxLength={20}
                        onChange={(e) => setTagDraft(e.target.value)}
                        placeholder="タグ名"
                        aria-label={`${b.title}にタグを付ける`}
                      />
                      <button className="btn" type="submit">追加</button>
                      <button
                        className="btn-link small"
                        type="button"
                        onClick={() => {
                          setTagOpen(null);
                          setTagDraft("");
                        }}
                      >
                        やめる
                      </button>
                    </form>
                  ) : (
                    <button
                      className="books-tag-add"
                      onClick={() => {
                        setTagOpen(b.id);
                        setTagDraft("");
                      }}
                    >
                      ＋タグ
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
