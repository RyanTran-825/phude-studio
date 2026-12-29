# PhuDe Studio

App desktop Windows để chèn, dịch, căn giờ phụ đề và thêm thuyết minh AI cho video. Xuất video ngay trên máy bằng ffmpeg, không tải video lên đâu cả.

## Cài và chạy

- **Dùng luôn:** mở `release/PhuDe-Studio-Setup-1.2.0.exe`. File chưa có chữ ký số nên Windows SmartScreen có thể hỏi; chọn *More info*, rồi *Run anyway*.
- **Chạy từ mã nguồn** (cần Node.js 22 trở lên):

  ```bash
  npm install
  npm run dev     # chạy khi đang sửa code, giao diện tự tải lại
  npm start       # build rồi chạy
  npm run dist    # tạo bộ cài trong release/
  ```

## Làm một video

1. **Mở video**, rồi mở **Phụ đề gốc** (SRT, VTT, ASS; kéo thả cũng được).
2. Phụ đề lệch: thẻ **Căn giờ**, bấm *Tìm độ lệch*, hoặc dời tay, hoặc kéo giãn theo hai mốc.
3. Bản dịch: thẻ **Dịch** để dịch tự động, hoặc bấm **Bản dịch** để mở file dịch sẵn. App ghép các dòng gốc thành câu trọn vẹn, dịch cả câu, rồi ngắt lại ở chỗ nghỉ tự nhiên, mỗi lần hiện tối đa hai dòng.
4. Muốn tự ngắt: chọn câu, đặt con trỏ tại chỗ muốn ngắt, bấm *Ngắt câu* (`Ctrl + Enter`), rồi kéo ranh giới giữa các phần.
5. Thẻ **Kiểu chữ** để chỉnh phông, màu, viền, nền, khoảng cách, vị trí. Có thể kéo thẳng phụ đề trên hình.
6. Thẻ **Thuyết minh** để tạo giọng đọc.
7. **Xuất video.**

### Hai cách xuất

| | In lên hình | Bật tắt được |
|---|---|---|
| Hình | Nén lại một lần, mức "Ngang bản gốc" là CRF 16; giữ độ phân giải, fps, 10 bit, thông tin màu | Giữ nguyên từng bit |
| Kiểu chữ | Đúng như khung xem trước | Do trình phát quyết định |
| Thời gian | Tùy độ dài video và máy | Rất nhanh |

### Phím tắt

| Phím | Việc |
|---|---|
| `Space` | Phát / dừng |
| `←` `→` | Lùi / tới 1 giây (giữ `Shift`: 5 giây) |
| `,` `.` | Lùi / tới 1 khung hình |
| `↑` `↓` | Câu trước / câu sau |
| `[` `]` | Đặt giờ bắt đầu / kết thúc câu tại vị trí phát |
| `S` | Ngắt câu dịch đang chọn |
| `Delete` | Xóa câu |
| `Ctrl + Z`, `Ctrl + Y` | Hoàn tác, làm lại |
| `Ctrl + S`, `Ctrl + O`, `Ctrl + E` | Lưu dự án, mở dự án, xuất video |

## Dịch vụ mạng

| Việc | Dịch vụ | Ghi chú |
|---|---|---|
| Dịch | Google Dịch | Endpoint web không chính thức, miễn phí, có thể bị giới hạn khi dịch quá nhiều |
| Dịch | Gemini API | Cần API key riêng; key được mã hóa bằng tài khoản Windows |
| Giọng đọc | Microsoft Edge Read Aloud | Không chính thức; Microsoft có thể thay đổi bất cứ lúc nào. Chưa có quy định rõ về dùng thương mại |
| Giọng đọc | Google TTS | Dự phòng, giọng máy hơn |

Chỉ chữ phụ đề được gửi đi. Video và âm thanh luôn ở trên máy.

## Cấu trúc

```
src/core/     Logic thuần, có test: đọc SRT, căn giờ, ngắt câu, ghép bản dịch, đoán độ lệch, xếp giọng đọc, vẽ chữ
src/ui/       Giao diện React
electron/     Phần nền: ffmpeg, dịch, giọng đọc, xuất video
tests/        core.test.ts (npm test); e2e.mjs và formats.mjs chạy app thật
```

`src/core/draw.ts` là hàm vẽ phụ đề duy nhất, dùng chung cho xem trước và xuất, nên hai bên luôn giống nhau.

## Dino

Linh vật của app, cùng hình với Dino ở portfolio. Dino chạy theo vạch phát và thanh xuất video, đeo tai nghe khi bật thuyết minh, ngủ khi app để yên 90 giây. Hình nằm trong `src/ui/Dino.tsx` và `src/ui/dinoHead.ts`. Dino chỉ có trong giao diện, không in lên video xuất ra.

## Giấy phép

Mã nguồn: MIT. Bộ cài kèm `ffmpeg.exe` và `ffprobe.exe` (GPL), chạy như chương trình riêng.
