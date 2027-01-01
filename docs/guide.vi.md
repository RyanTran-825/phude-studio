# PhuDe Studio: hướng dẫn chi tiết

[Trang chính](../README.vi.md)

App desktop Windows để chèn, dịch, căn giờ phụ đề và thêm thuyết minh AI cho video. Xuất video ngay trên máy bằng ffmpeg, không tải video lên đâu cả.

## Cài và chạy

- **Dùng luôn (Windows 64 bit):** vào [trang Releases](https://github.com/RyanTran-825/phude-studio/releases/latest), tải file `PhuDe-Studio-Setup-....exe` rồi mở để cài. File chưa có chữ ký số nên Windows SmartScreen có thể hỏi; chọn *More info*, rồi *Run anyway*.
- **Cập nhật:** từ bản 1.9.0, app tự báo khi GitHub có bản mới; bấm để tải và cài, app tự mở lại. Bản cũ hơn thì tải bộ cài mới và cài đè, không cần gỡ. Bảng nhân vật, cài đặt và mô hình nằm ở `%APPDATA%\PhuDe Studio` nên không mất.
- **Chạy từ mã nguồn** (cần Node.js 22 trở lên):

  ```bash
  npm install
  npm run dev     # chạy khi đang sửa code, giao diện tự tải lại
  npm start       # build rồi chạy
  npm run dist    # tạo bộ cài trong release/
  ```

## Làm một video

1. Bấm **Mở**, chọn **Video**, rồi **Phụ đề gốc** (SRT, VTT, ASS; kéo thả cũng được).
   Video dùng nhiều file phụ đề (CD1, CD2...): chọn hết các file cùng lúc, hoặc mở thêm rồi chọn *Nối tiếp phía sau*. App xếp theo số trong tên file và dò tiếng nói để đặt từng phần; chỉnh lại ở thẻ **Căn giờ**.
   Video không có file phụ đề: thẻ **Dịch**, mục *Tạo phụ đề gốc từ âm thanh*, chọn tiếng nói trong video rồi bấm nghe. Câu nào có từ nghe chưa rõ sẽ mang nhãn "nghe lại" trong danh sách.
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
| `Delete` | Xóa câu, hoặc mọi câu đang chọn |
| `Ctrl` / `Shift` + bấm | Chọn nhiều câu trong danh sách |
| `Ctrl + Z`, `Ctrl + Y` | Hoàn tác, làm lại |
| `Ctrl + S`, `Ctrl + O`, `Ctrl + E` | Lưu dự án, mở dự án, xuất video |

## Dịch vụ mạng

| Việc | Dịch vụ | Ghi chú |
|---|---|---|
| Dịch | Google Dịch | Endpoint web không chính thức, miễn phí, có thể bị giới hạn khi dịch quá nhiều |
| Dịch | Gemini API | Cần API key riêng; key được mã hóa bằng tài khoản Windows |
| Dịch | App AI của bạn qua MCP | Antigravity, Claude, ChatGPT, Cursor...; không cần API key, tính vào gói của app đó |
| Giọng đọc | Microsoft Edge Read Aloud | Không chính thức; Microsoft có thể thay đổi bất cứ lúc nào. Chưa có quy định rõ về dùng thương mại |
| Giọng đọc | Google TTS | Dự phòng, giọng máy hơn |

### Dịch bằng app AI của bạn (MCP)

PhuDe Studio là một **MCP server**: app AI bạn đang dùng tự lấy câu từ app, dịch, rồi ghi thẳng vào dự án. Hợp với phim dài, khi lượt API miễn phí không đủ.

1. Thẻ **Dịch**, chọn *App AI của bạn*, bấm *Nối* cạnh tên app.
2. Bấm *Chép câu lệnh dịch*, dán vào app AI. Câu dịch hiện dần trong danh sách; sửa câu nào lúc đó cũng được, AI không đè lên.

| App | Cách nối |
|---|---|
| Antigravity, Cursor, ChatGPT và Codex | App thêm một mục vào file cài đặt MCP của app đó (giữ bản gốc `.phude-goc` bên cạnh) và cài skill vào `~/.agents/skills` |
| Claude | App tạo gói `.mcpb`, Claude hiện hộp cài |
| Claude Code, app khác | Mục *App khác*: chép lệnh hoặc cấu hình |
| Khung chat trên web | Chép từng nhóm 100 câu, dán câu trả lời về |

```mermaid
flowchart LR
  A["App AI<br/>(gói của người dùng)"] -- "MCP, stdio" --> B["phude-mcp.cjs<br/>cầu nối"]
  B -- "ống nội bộ + mã bí mật" --> C["Electron main"]
  C -- IPC --> D["Dự án đang mở"]
  D --> E["ngắt câu, căn giờ"]
  D --> F["bảng nhân vật, từ riêng,<br/>câu đã sửa, ghi nhớ"]
  F -. "đọc lại ở tập sau" .-> A
```

- **Ít lượt gọi:** `phude_save` trả luôn nhóm câu kế tiếp, nên 60 câu chỉ tốn một lượt công cụ.
- **Tự trau chuốt:** dịch hết câu, app giao luôn lượt rà lại; AI chỉ gửi lại câu viết hay hơn được. Tắt bằng *Tiết kiệm lượt*.
- **Không trôi lời dặn:** mỗi nhóm câu kèm lại văn phong, xưng hô của người có mặt và từ riêng có trong nhóm; cứ 6 nhóm nhắc lại toàn bộ.
- **Máy tự soi** (`src/core/lint.ts`): mùi dịch, sai đại từ so với bảng, sai từ riêng, câu quá dài, thán từ lặp. Lượt trau chuốt của Gemini cũng dùng.
- **Có kiểm tra:** dòng sai số, còn nguyên tiếng gốc, quá dài so với thời gian hiện đều được báo lại để AI tự sửa (`src/core/agent.ts`).
- **Có bộ nhớ:** nhân vật, xưng hô, từ riêng và ghi nhớ về phim nằm trong bảng của phim, tập sau đọc lại thay vì tìm hiểu từ đầu. Xem và sửa trong nút **Nhân vật**.
- **An toàn:** không mở cổng mạng, không chạm tài khoản AI. App AI chỉ đọc và sửa được phụ đề đang mở, bảng nhân vật và hình trong video. Tắt bằng ô *Cho app AI kết nối*.
- Skill nằm ở `skills/phude-studio/SKILL.md`.

### Bảng nhân vật và xưng hô

Dành cho phim nhiều tập, dịch bằng Gemini. Mỗi phim có một bảng dùng chung cho mọi tập: nhân vật (tên, ảnh, giới tính, mô tả) và cách xưng hô của từng cặp, theo từng chiều. App nhận ra tập khác của cùng phim qua tên file.

- *Nhận diện nhân vật* (hoặc bấm *Dịch*, app tự làm trước): AI xác định từng câu ai nói với ai, thêm nhân vật và cặp còn thiếu kèm ảnh cắt từ phim. AI chỉ thêm, không sửa thứ đã có trong bảng.
- Sửa ngay tại câu đang chọn (ai nói, nói với ai, xưng gì, gọi gì) hoặc trong nút **Nhân vật**. Hai chiều của một cặp sửa riêng, có nút gợi ý điền chiều đáp.
- Đổi xưng hô xong, bấm *Dịch lại n câu* để chỉ dịch lại những câu bị ảnh hưởng. Câu đã tự sửa chữ được giữ nguyên.

- **Giọng mẫu:** app cắt vài giây tiếng của mỗi nhân vật (từ câu AI chắc chắn hoặc câu bạn đã xác nhận) và gửi kèm ở các tập sau. Nghe thử trong bảng, sai người thì lấy lại hoặc chọn đúng câu rồi bấm *Dùng câu này làm giọng mẫu*.
- **Từ riêng:** tên món, địa danh, câu cửa miệng được ghi lại để dịch giống nhau ở mọi tập.

Bảng lưu trong thư mục dữ liệu của app (`series/`). Nút *Xuất*, *Nhập* chuyển bảng sang máy khác hoặc chia sẻ (file `.bangnv`, có cả ảnh, giọng mẫu và những câu bạn tự sửa).

### Văn phong bản dịch (Gemini)

Chọn *Sát nghĩa*, *Tự nhiên* hoặc *Hài, lầy*, và giọng Bắc, Nam hay trung tính. Cách dịch *Kỹ nhất* gửi bản nháp đi biên tập thêm một lượt; *Tiết kiệm lượt* cho AI vừa nháp vừa tự sửa trong một lượt, tốn một nửa. Câu bạn tự sửa được nhớ làm mẫu văn phong cho cả phim. Câu nào chưa ưng thì chọn nó và bấm *Gợi ý cách nói khác*. Lời dặn cho AI nằm ở `src/core/style.ts`.

Mỗi lượt gửi tối đa 120 câu, cắt ở chỗ lặng dài để không đứt cảnh (`src/core/chunk.ts`): tập 400 câu tốn khoảng 8 lượt, hoặc 4 lượt ở chế độ tiết kiệm. Khi model đã chọn bận, app chờ một chút rồi mới sang model ngang cỡ; hết lượt miễn phí trong ngày cũng vậy. Mọi model đều hết lượt thì app chờ tới giờ Google cấp lượt mới (nửa đêm giờ Thái Bình Dương, 14:00 hoặc 15:00 giờ Việt Nam) rồi tự dịch tiếp. Câu nào AI trả lại nguyên tiếng gốc thì app hỏi lại; vẫn không được thì tính là câu còn thiếu.

Câu nào chưa qua được lượt trau chuốt (Gemini bận, hoặc trả thiếu) được ghi nợ (`rough`). Dịch xong app tự làm bù một lần, chỉ gửi đúng những câu đó kèm vài câu quanh nó. Còn sót thì hiện nút *Trau chuốt N câu còn nợ*, và lọc được trong danh sách câu.

Câu dịch hiện dần ngay khi AI viết ra (Gemini trả theo dòng chảy), chấm tròn rỗng là bản nháp đang chờ trau chuốt. Câu bạn sửa trong lúc chờ được giữ nguyên.

### Tiếng Anh

Bấm *English* / *Tiếng Việt* ở thanh dưới cùng để đổi, việc đang làm được mở lại đúng chỗ. Máy mới cài tự theo ngôn ngữ của Windows. Trong code, chữ giao diện viết bằng tiếng Việt qua `tx('...')`; bản tiếng Anh nằm ở `src/core/en.ts`. Thêm chữ mới mà quên dịch thì `npm test` báo ngay.

### Xem video

Thanh tua dưới video: bấm hoặc kéo, rê chuột để xem giờ và câu thoại ở đó. `F` hoặc bấm đúp để xem toàn màn hình, `T` để phóng to khung video và tạm ẩn hai bên, `Shift` + mũi tên để tua 5 giây. Đủ phím tắt nằm ở góc dưới bên trái.

### Nhiều tập, có bước duyệt

**Mở › Nhiều tập** đưa cả loạt đi qua từng bước, và dừng lại ở chỗ cần bạn xem:

1. *Lấy phụ đề gốc:* ưu tiên phụ đề bên trong video (MKV), rồi file .srt cùng tên, không có mới nghe từ âm thanh.
2. *Duyệt phụ đề gốc:* mở từng tập để sửa. Có nút xóa tiếng động ở mọi tập.
3. *Nhận diện* người nói bằng Gemini.
4. *Duyệt xưng hô* trong bảng nhân vật và trong từng tập.
5. *Dịch* hết các tập. Dịch bằng app AI của bạn thì chỉ dán câu lệnh một lần: xong một tập, app lưu lại và giao tập kế.
6. *Duyệt bản dịch.*
7. *Xuất video* vào thư mục riêng. Mặc định in chữ lên hình, file MKV; đổi sang MP4 hoặc phụ đề bật tắt được trong Cài đặt.

Duyệt hết một bước thì bước sau tự chạy. Bước duyệt nào không cần thì bỏ chọn trong Cài đặt. File `.phude` và video xuất nằm ở hai thư mục bạn chọn. Danh sách được nhớ, đóng app mở lại vẫn làm tiếp được. Tập lỗi được thử lại một lần và không chặn các tập khác.

### Dòng tiếng động và xóa hàng loạt

Dòng chỉ tả tiếng động như `[pops]`, `(door creaks)` không được gửi cho AI, nên đỡ tốn lượt; trong bản dịch chúng để trống, hoặc giữ nguyên nếu bạn chọn vậy ở thẻ Dịch. Để xóa: lọc *Tiếng động* trong danh sách câu, bấm nút chọn nhiều, *Chọn cả ... dòng đang lọc*, rồi *Xóa*. Cũng chọn được bằng `Ctrl` hoặc `Shift` + bấm. Hoàn tác được.

### Chuông báo

App kêu chuông khi xong việc, khi tới lượt bạn duyệt, và khi có lỗi (ba tiếng khác nhau). Bật tắt bằng biểu tượng chuông ở góc trên.

### Cả thư mục

**Mở › Cả thư mục** làm lần lượt mọi video trong một thư mục (kể cả thư mục con): lấy file .srt cùng tên hoặc phụ đề trong video, không có thì nghe từ âm thanh, rồi dịch và lưu. Cạnh mỗi video có `.vi.srt` để xem ngay và `.phude` để mở lại sửa. Dừng giữa chừng thì lần sau chọn lại thư mục để làm tiếp. Mức *Vừa làm vừa dùng máy* chạy ở ưu tiên thấp nhất và ít luồng hơn.

Bình thường chỉ chữ phụ đề được gửi đi; tạo phụ đề từ âm thanh chạy hẳn trên máy. Ngoại lệ duy nhất: khi dịch bằng Gemini có dùng bảng nhân vật và bật *Cho AI xem hình và nghe tiếng*, app gửi bản video thu nhỏ (360p, 2 hình/giây) kèm tiếng, ảnh và giọng mẫu nhân vật tới Gemini bằng API key của bạn. Tắt ô đó thì chỉ gửi lời thoại.

### Mô hình nghe

Tải một lần trong app, sau đó dùng không cần mạng.

| Tiếng | Mô hình | Tải về | Trên ổ đĩa |
|---|---|---|---|
| Anh và các tiếng châu Âu | NVIDIA Parakeet TDT 0.6B v3 | 488 MB | 672 MB |
| Anh, nghe kỹ (lượt hai) | Cohere Transcribe 2B | 1,7 GB | 2,9 GB |
| Việt | Zipformer tiếng Việt | 60 MB | 77 MB |
| Trung, Nhật, Hàn, Thái và một số tiếng khác | Qwen3-ASR 0.6B | 879 MB | 990 MB |

Tiếng Anh mặc định nghe hai lượt: Parakeet cho giờ từng từ và bản nháp, Cohere nghe lại cho chuẩn chữ, rồi `src/core/merge.ts` ghép hai bản. Chỗ hai bản khác nhau mang nhãn "nghe lại". Lượt hai cần khoảng 4 GB RAM trống.

Mô hình tiếng Việt không nghe ra dấu câu và tên riêng: app tự chấm câu ở chỗ nghỉ dài, tên riêng cần viết hoa lại. Qwen không cho biết giờ từng từ và độ chắc chắn, nên giờ câu là ước lượng theo khoảng lặng và không có nhãn "nghe lại".

## Cấu trúc

```
src/core/     Logic thuần, có test: đọc SRT, căn giờ, ngắt câu, ghép bản dịch, đoán độ lệch, xếp giọng đọc, vẽ chữ
src/ui/       Giao diện React
electron/     Phần nền: ffmpeg, dịch, giọng đọc, nghe tiếng nói (asr.ts, asr-worker.ts), nối app AI (agent.ts, mcp.ts), xuất video
skills/       Skill cho app AI bên ngoài
tests/        *.test.ts (npm test); e2e.mjs, agent.mjs, formats.mjs, asr.mjs, batch.mjs, cast.mjs, ui.mjs và english.mjs, flow.mjs chạy app thật
```

`src/core/draw.ts` là hàm vẽ phụ đề duy nhất, dùng chung cho xem trước và xuất, nên hai bên luôn giống nhau.

## Dino

Linh vật của app, cùng hình với Dino ở portfolio. Dino chạy theo vạch phát và thanh xuất video, đeo tai nghe khi bật thuyết minh, ngủ khi app để yên 90 giây. Hình nằm trong `src/ui/Dino.tsx` và `src/ui/dinoHead.ts`. Dino chỉ có trong giao diện, không in lên video xuất ra.

## Giấy phép

Mã nguồn: MIT. Bộ cài kèm `ffmpeg.exe` và `ffprobe.exe` (GPL), chạy như chương trình riêng, cùng sherpa-onnx (Apache 2.0), ONNX Runtime và Silero VAD (MIT). Mô hình tải thêm: Parakeet TDT 0.6B v3 của NVIDIA (CC BY 4.0), Cohere Transcribe (Apache 2.0), Zipformer tiếng Việt của zzasdf và Qwen3-ASR của Alibaba (Apache 2.0).

## Ra bản mới

1. Tăng `version` trong `package.json`, chạy `npm run dist`.
2. Tạo release trên GitHub với tag `v` + số phiên bản (ví dụ `v1.9.0`), không để nháp hay pre-release.
3. Đính kèm **cả hai** file trong `release/`: `PhuDe-Studio-Setup-<phiên bản>.exe` và `latest.yml`. Thiếu `latest.yml` thì app không thấy bản mới. Có thể kèm thêm `.exe.blockmap` để lần cập nhật sau chỉ tải phần thay đổi.

`build/installer.nsh` là phần thêm vào bộ cài: tắt hẳn tiến trình còn sót trước khi cài đè, và vẫn cài tiếp khi có file của bản cũ bị giữ. Đừng xóa file này.

`latest.yml` chứa mã kiểm tra của đúng file `.exe` đi cùng, nên không dùng lẫn giữa các bản hay các lần đóng gói.
