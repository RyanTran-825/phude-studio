/** Một video trong thư mục và những gì đã có cạnh nó. */
export interface Found { path: string; rel: string; size: number; project: boolean; done: string | null; srt: string | null }

const CODES: Record<string, string[]> = {
  English: ['en', 'eng'], Vietnamese: ['vi', 'vie'], Chinese: ['zh', 'chi', 'zho', 'cmn'], Cantonese: ['yue', 'zh', 'chi', 'zho'], Japanese: ['ja', 'jpn'], Korean: ['ko', 'kor'], Thai: ['th', 'tha'], Indonesian: ['id', 'ind'],
  French: ['fr', 'fre', 'fra'], German: ['de', 'ger', 'deu'], Spanish: ['es', 'spa'], Italian: ['it', 'ita'], Portuguese: ['pt', 'por'], Russian: ['ru', 'rus'], Dutch: ['nl', 'dut', 'nld'], Polish: ['pl', 'pol'], Swedish: ['sv', 'swe'], Ukrainian: ['uk', 'ukr'], Turkish: ['tr', 'tur'], Hindi: ['hi', 'hin'], Arabic: ['ar', 'ara'],
};
export const codesOf = (langName: string) => CODES[langName] ?? [];

/** Ghép video với file .srt cùng tên. files: đường dẫn tương đối của mọi file, dùng dấu /. */
export function matchFolder(files: { rel: string; size: number }[], langName: string, to: string): Omit<Found, 'path'>[] {
  const low = new Map(files.map((f) => [f.rel.toLowerCase(), f.rel]));
  return files
    .filter((f) => /\.(mp4|mkv|mov|webm|avi|m4v|ts|m2ts|flv|wmv|mpg|mpeg)$/i.test(f.rel) && !/\.(phu-de|thuyet-minh|dang-xuat|part)\.\w+$/i.test(f.rel) && f.size > 0)
    .map((f) => {
      const stem = f.rel.replace(/\.\w+$/, '').toLowerCase(), has = (ext: string) => low.get(stem + ext) ?? null;
      return {
        rel: f.rel, size: f.size, project: !!has('.phude'), done: has(`.${to.toLowerCase()}.srt`),
        srt: codesOf(langName).map((c) => has(`.${c}.srt`)).find(Boolean) ?? has('.srt'),
      };
    })
    .sort((a, b) => a.rel.localeCompare(b.rel, 'vi', { numeric: true }));
}

/** Phụ đề chữ bên trong video đúng thứ tiếng cần; bỏ loại chỉ dịch biển hiệu hoặc bài hát. */
export function pickInner<T extends { text: boolean; lang?: string; title?: string }>(subs: T[], langName: string): T | null {
  const text = subs.filter((s) => s.text), codes = codesOf(langName);
  const full = (s: T) => !/sign|song|forced|commentary/i.test(s.title ?? '');
  const mine = text.filter((s) => codes.includes((s.lang ?? '').toLowerCase().split('-')[0]));
  const blank = text.filter((s) => !s.lang || s.lang === 'und');
  return mine.find(full) ?? (text.length === 1 && blank.length === 1 && full(blank[0]) ? blank[0] : null);
}

/** File .srt không ghi tiếng gì có thể chính là bản tiếng Việt sẵn có. */
export const looksVietnamese = (text: string) => (text.match(/[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi)?.length ?? 0) > text.length * 0.04;
