/** Mỗi lượt gửi tối đa chừng này câu: đủ lớn để ít lượt và thấy trọn cảnh, đủ nhỏ để AI không bỏ sót. */
export const CHUNK = 120;
/**
 * Chia n câu thành ít nhóm nhất có thể, cắt ở chỗ lặng dài nhất gần điểm chia đều (thường là lúc chuyển cảnh).
 * gaps[i]: số giây lặng ngay trước câu i. Trả về vị trí kết thúc của từng nhóm.
 */
export function chunkEnds(n: number, gaps: number[] = [], max = CHUNK): number[] {
  const ends: number[] = [];
  let i = 0;
  while (n - i > max) {
    const left = n - i, k = Math.ceil(left / max), ideal = Math.round(left / k);
    const lo = Math.max(1, left - (k - 1) * max, Math.floor(ideal * 0.65)), hi = Math.min(max, Math.ceil(ideal * 1.35));
    let best = Math.min(hi, Math.max(lo, ideal));
    for (let c = lo; c <= hi; c++) {
      const g = gaps[i + c] ?? 0, b = gaps[i + best] ?? 0;
      if (g > b || (g === b && Math.abs(c - ideal) < Math.abs(best - ideal))) best = c;
    }
    ends.push(i += best);
  }
  if (n > i) ends.push(n);
  return ends;
}
