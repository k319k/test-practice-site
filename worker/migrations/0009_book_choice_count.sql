-- 教材ごとの選択肢の数（4択・6択など）。未設定は既定値を使う。
ALTER TABLE books ADD COLUMN choice_count INTEGER;
