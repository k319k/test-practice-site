/**
 * 読み上げる文字と音声の言語を決める。
 * 英単語は向き（英→日 / 日→英）に関係なく、見出しの英単語を英語音声で読む。
 * 答え（日本語訳）を en-US で渡すと読めないことがあるため。
 */
export function speechTarget(
  subject: string,
  prompt: string,
  answer: string,
): { text: string; lang: string } {
  if (subject === "english") {
    const word = prompt.trim();
    return { text: word || answer, lang: "en-US" };
  }
  const text = answer;
  return { text, lang: "ja-JP" };
}
