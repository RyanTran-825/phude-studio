<div align="center">

<img src="build/icon.png" width="96" alt="Biểu tượng PhuDe Studio">

# PhuDe Studio

**App Windows để dịch, căn giờ và xuất phụ đề phim, với AI nhớ được nhân vật.**

[![Bản mới nhất](https://img.shields.io/github/v/release/RyanTran-825/phude-studio)](https://github.com/RyanTran-825/phude-studio/releases/latest)
![Nền tảng](https://img.shields.io/badge/Windows-10%2B%20x64-blue)
[![Giấy phép: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[English](README.md) | Tiếng Việt

[Tải về](https://github.com/RyanTran-825/phude-studio/releases/latest) | [Hướng dẫn chi tiết](docs/guide.vi.md)

</div>

![Khung chỉnh phụ đề](docs/editor.vi.png)

## Vì sao có app này

Tiếng Việt không có "I" và "you" trung tính. Xưng hô tùy vào ai đang nói với ai, nên dịch máy từng câu làm nhân vật đổi giọng từ cảnh này sang cảnh khác. PhuDe Studio giữ một bảng nhân vật và cách từng cặp xưng hô, tìm ra ai nói câu nào, rồi chỉ gửi phần cần thiết cho bên dịch.

## Tính năng

| | |
|---|---|
| **Phụ đề** | Đọc SRT, VTT, ASS hoặc phụ đề bên trong MKV. Nối nhiều file, sửa lệch giờ và trôi giờ. |
| **Nghe ra chữ** | Tạo phụ đề từ âm thanh ngay trên máy. Tiếng Anh được nghe lại bằng một mô hình thứ hai, chỗ hai bên khác nhau được đánh dấu để xem lại. |
| **Dịch** | Google Dịch, Gemini API, hoặc app AI bạn đang dùng qua MCP. Văn phong sát nghĩa, tự nhiên hoặc hài, kèm lượt trau chuốt tự động. |
| **Nhớ nhân vật** | Tên, xưng hô, từ riêng, câu bạn tự sửa và ghi chú được dùng lại ở mọi tập của phim. |
| **Nhiều tập** | Làm cả loạt theo từng bước, dừng lại để bạn duyệt rồi tự chạy tiếp. |
| **Thuyết minh** | Giọng AI khớp theo giờ, tự hạ tiếng gốc bên dưới. |
| **Xuất video** | In chữ lên hình đúng như khung xem trước, hoặc phụ đề bật tắt được với hình giữ nguyên. |

Giao diện có tiếng Việt và tiếng Anh.

## Bắt đầu

1. Tải `PhuDe-Studio-Setup-x.y.z.exe` ở [trang Releases](https://github.com/RyanTran-825/phude-studio/releases/latest) rồi mở để cài. Bộ cài chưa có chữ ký số nên Windows SmartScreen có thể hỏi: chọn **More info**, rồi **Run anyway**.
2. **Mở › Video**, rồi nạp phụ đề gốc hoặc tạo từ âm thanh.
3. Vào thẻ **Dịch**, chọn cách dịch rồi bấm dịch.
4. Xem lại, chỉnh kiểu chữ, rồi **Xuất video**.

App tự báo khi có bản mới trên GitHub và tự cập nhật.

## Làm nhiều tập

![Danh sách tập](docs/episodes.vi.png)

**Mở › Nhiều tập** đưa cả loạt đi qua các bước sau:

```mermaid
flowchart LR
  A[Lấy phụ đề<br/>gốc] --> B{{Duyệt}} --> C[Nhận diện<br/>người nói] --> D{{Duyệt<br/>xưng hô}} --> E[Dịch] --> F{{Duyệt}} --> G[Xuất video]
```

Tới lượt bạn, app kêu chuông và hiện thông báo. Duyệt xong tập cuối thì bước kế tự chạy. Bước duyệt nào không cần thì tắt được. File dự án và video xuất nằm ở thư mục bạn chọn, đóng app mở lại vẫn làm tiếp.

## Dịch bằng app AI của bạn

PhuDe Studio là một [MCP](https://modelcontextprotocol.io) server. Antigravity, Claude, ChatGPT, Cursor hay bất kỳ app nào hỗ trợ MCP đều có thể lấy câu từ dự án đang mở, dịch rồi ghi lại. Không cần API key; lượt dùng tính vào gói của app đó.

```mermaid
flowchart LR
  A["App AI"] -- "MCP qua stdio" --> B["Cầu nối"]
  B -- "ống nội bộ + mã bí mật" --> C["Electron main"]
  C -- IPC --> D["Dự án đang mở"]
  D --> E["Ngắt câu, căn giờ"]
  D --> F["Bảng nhân vật, từ riêng,<br/>câu đã sửa, ghi nhớ"]
  F -. "gửi kèm từng nhóm câu" .-> A
```

- **Ít lượt gọi.** Lưu xong một nhóm câu là nhận luôn nhóm kế tiếp.
- **Không trôi lời dặn.** Nhóm nào cũng kèm văn phong, xưng hô và từ riêng cần dùng; cứ sáu nhóm nhắc lại toàn bộ.
- **Máy soi trước khi trau chuốt.** Bắt câu còn mùi dịch, sai xưng hô, sai từ riêng và câu quá dài.
- **Câu bạn sửa luôn được giữ.** AI không ghi đè.
- **Có giới hạn.** Không mở cổng mạng, không chạm tài khoản AI. Công cụ chỉ tới được phụ đề đang mở, bảng nhân vật và hình trong video.

Nối app ở **Dịch › App AI của bạn**. [Skill](skills/phude-studio/SKILL.md) đi kèm được cài cho các app có hỗ trợ.

## Quyền riêng tư

Nghe ra chữ, chỉnh sửa và xuất video chạy trên máy bạn. Chữ chỉ được gửi tới dịch vụ dịch hoặc giọng đọc bạn chọn. Nếu cho Gemini xem hình và nghe tiếng để nhận diện người nói, app gửi bản video thu nhỏ (tối đa 360p, 2 hình/giây, kèm tiếng) cùng ảnh và giọng mẫu nhân vật bằng API key của bạn. Tắt được.

Google Dịch và giọng đọc Microsoft Edge dùng qua đường không chính thức, có thể thay đổi hoặc bị giới hạn bất cứ lúc nào.

## Phát triển

Cần Node.js 22 trở lên.

```bash
npm install
npm run dev     # chạy khi đang sửa code
npm start       # build rồi chạy
npm test        # test logic
npm run dist    # tạo bộ cài trong release/
```

```
src/core/     Logic thuần, có test: đọc phụ đề, căn giờ, ngắt câu, ghép bản dịch,
              bảng nhân vật, máy soi bản dịch, giao tiếp với app AI, quy trình nhiều tập
src/ui/       Giao diện React
electron/     ffmpeg, dịch, nghe tiếng nói, giọng đọc, cầu nối MCP, cập nhật
skills/       Skill cho app AI bên ngoài
tests/        *.test.ts (logic) và *.mjs (chạy app thật bằng Playwright)
```

Làm bằng Electron, React, TypeScript, Vite, ffmpeg, sherpa-onnx và MCP SDK chính thức. Xem trước và xuất video dùng chung một hàm vẽ (`src/core/draw.ts`), nên thấy sao thì in ra vậy. Cách ra bản mới nằm ở [hướng dẫn chi tiết](docs/guide.vi.md#ra-bản-mới).

## Giấy phép

Mã nguồn: [MIT](LICENSE). Bộ cài kèm ffmpeg và ffprobe (GPL) chạy như chương trình riêng, cùng sherpa-onnx (Apache 2.0), ONNX Runtime và Silero VAD (MIT). Mô hình nghe tải khi cần: NVIDIA Parakeet TDT 0.6B v3 (CC BY 4.0), Cohere Transcribe, Zipformer tiếng Việt và Qwen3-ASR (Apache 2.0).

Làm bởi [Trần Nhã Phương](https://github.com/RyanTran-825), cùng Dino.
