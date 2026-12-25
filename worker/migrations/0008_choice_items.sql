-- 選択肢を明示的に持つ問題（学校のテストと同じ4択など）。
-- choices は選択肢のJSON配列（並び順を保持）、explanation は解答後に見せる意味・説明。
ALTER TABLE items ADD COLUMN choices TEXT;
ALTER TABLE items ADD COLUMN explanation TEXT;
