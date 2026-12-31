/** Mọi mốc thời gian trong dự án đều tính bằng mili giây. */
export interface Cue {
  id: string;
  start: number;
  end: number;
  text: string;
  /** Thuộc file phụ đề thứ mấy khi một video dùng nhiều file (0, 1, 2...) */
  part?: number;
  /** Những từ máy nghe chưa chắc khi tạo phụ đề từ âm thanh */
  unsure?: string[];
  /** Người nói và người nghe (mã nhân vật). '?' là chưa rõ, 'all' là nhiều người. */
  who?: string; to?: string;
  /** Người dùng tự chọn người nói: AI không sửa nữa */
  whoSet?: boolean;
  /** Cách xưng hô đã dùng ở lần dịch gần nhất */
  said?: string;
  /** Ghi chú của AI: vì sao câu này là trò đùa */
  joke?: string;
}

/** Một file phụ đề trong bộ nhiều phần; how: vì sao app đặt nó ở vị trí hiện tại */
export interface Part { name: string; how: 'keep' | 'sound' | 'guess' | 'user' }

/** Câu dịch. srcIds trỏ về (các) câu gốc mà nó dịch; một câu gốc có thể có nhiều câu dịch khi bị ngắt. */
export interface DstCue extends Cue {
  srcIds: string[];
  /** Người dùng đã tự chỉnh giờ: các lệnh căn tự động sẽ không đụng vào. */
  locked?: boolean;
  /** Người dùng đã tự ngắt/gộp: lệnh ngắt tự động giữ nguyên cách chia này. */
  manual?: boolean;
  /** Giọng đọc riêng cho câu này (để trống = giọng chung). */
  voice?: string;
  /** Người dùng đã tự sửa chữ */
  mine?: boolean;
  /** Mới là bản nháp: lượt trau chuốt bị lỗi nên câu này còn nợ một lượt */
  rough?: boolean;
}

export type Track = 'src' | 'dst';
export type ShowMode = 'dst' | 'src' | 'both';

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // theo khung hình có cạnh ngắn 1080
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  color: string;
  outlineColor: string;
  outlineWidth: number;
  shadowColor: string;
  shadowSize: number;
  bgMode: 'none' | 'line' | 'box';
  bgColor: string;
  bgOpacity: number; // 0..1
  bgPadX: number;
  bgPadY: number;
  bgRadius: number;
  letterSpacing: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
}

export interface StyleSet {
  show: ShowMode;
  dst: TextStyle;
  src: TextStyle;
  /** Tâm khối phụ đề theo chiều ngang, 0..1 */
  x: number;
  /** Mép dưới khối phụ đề, 0..1 */
  y: number;
  /** Bề ngang tối đa, 0..1 */
  maxWidth: number;
  /** Khi hiện song ngữ: câu gốc nằm trên hay dưới câu dịch */
  srcPosition: 'above' | 'below';
  gap: number;
}

export interface FitOptions {
  /** Số ký tự tối đa trên một dòng */
  maxLine: number;
  /** Số dòng tối đa mỗi lần hiện: 1 hoặc 2 */
  maxLines: number;
  /** Tốc độ đọc tối đa (ký tự/giây); nhanh hơn thì kéo dài câu vào khoảng trống phía sau */
  maxCps: number;
  /** Được lấn vào khoảng trống sau câu gốc tối đa bao nhiêu ms */
  maxExtend: number;
  /** Khoảng hở tối thiểu giữa hai câu, ms */
  minGap: number;
}

export interface DubSettings {
  enabled: boolean;
  track: Track;
  voice: string;
  rate: number; // % so với tốc độ thường
  pitch: number; // Hz
  volume: number; // 0..2
  originalVolume: number; // 0..1, khi không có thuyết minh
  duckVolume: number; // 0..1, khi đang đọc
  maxSpeed: number; // tăng tốc tối đa để kịp giờ
  joinSplit: boolean; // đọc liền các câu bị ngắt từ cùng một câu gốc
}

export interface DubClip {
  key: string;
  file: string;
  duration: number;
}

export interface VideoInfo {
  path: string;
  name: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  /** Điểm ảnh không vuông (DVD, một số bản TV): phải kéo về đúng tỉ lệ trước khi in chữ */
  anamorphic: boolean;
  fps: number;
  vcodec: string;
  acodec: string | null;
  pixFmt: string;
  bitDepth: number;
  bitrate: number;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  colorRange?: string;
  subs: { index: number; codec: string; lang?: string; title?: string; text: boolean }[];
}

export interface Project {
  version: 1;
  videoPath: string | null;
  src: Cue[];
  dst: DstCue[];
  style: StyleSet;
  dub: DubSettings;
  fit: FitOptions;
  parts: Part[];
  /** Bảng nhân vật của phim (lưu riêng, dùng chung nhiều tập) */
  series?: string | null;
  /** AI tóm tắt tập phim cho lượt dịch */
  brief?: string;
}

let counter = 0;
export const newId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

export const defaultText: TextStyle = {
  fontFamily: 'Be Vietnam Pro', fontSize: 52, bold: true, italic: false, uppercase: false,
  color: '#FFFFFF', outlineColor: '#000000', outlineWidth: 5, shadowColor: '#000000', shadowSize: 4,
  bgMode: 'none', bgColor: '#000000', bgOpacity: 0.6, bgPadX: 18, bgPadY: 6, bgRadius: 8,
  letterSpacing: 0, lineHeight: 1.25, align: 'center',
};

export const defaultStyle = (): StyleSet => ({
  show: 'dst',
  dst: { ...defaultText },
  src: { ...defaultText, fontSize: 36, bold: false, color: '#FFE27A', outlineWidth: 4 },
  x: 0.5, y: 0.94, maxWidth: 0.82, srcPosition: 'above', gap: 8,
});

export const defaultFit = (): FitOptions => ({ maxLine: 38, maxLines: 2, maxCps: 18, maxExtend: 1500, minGap: 40 });

export const defaultDub = (): DubSettings => ({
  enabled: false, track: 'dst', voice: 'vi-VN-HoaiMyNeural', rate: 0, pitch: 0, volume: 1,
  originalVolume: 1, duckVolume: 0.2, maxSpeed: 1.6, joinSplit: true,
});

export const emptyProject = (): Project => ({
  version: 1, videoPath: null, src: [], dst: [], style: defaultStyle(), dub: defaultDub(), fit: defaultFit(), parts: [],
});
