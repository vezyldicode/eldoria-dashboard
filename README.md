# Studio Dashboard

Trang số liệu nội bộ của studio, dùng chung cho nhiều game. Game đầu tiên: Eldoria RPG.

- **Số tổng hợp** (người chơi, giữ chân, thời gian chơi, doanh thu, nguồn người chơi, lỗi) lấy mỗi giờ từ [Analytics Query API](https://create.roblox.com/docs/cloud/guides/analytics) chính thức của Roblox.
- **Số theo map, theo người chơi và sự kiện trong game** Roblox không có. Script [`game/Telemetry.server.luau`](game/Telemetry.server.luau) ghi chúng trong DataStore của chính game.
- **Tài khoản và dữ liệu** nằm trên Cloudflare của chủ studio. Mỗi người chỉ nhận đúng phần dữ liệu được cấp. Kho mã này công khai, nhưng không chứa số liệu hay khóa nào.

## Cài đặt

### 1. Khóa API của Roblox

Đăng nhập Roblox bằng tài khoản có quyền **View analytics** của nhóm, mở
[trang tạo khóa đã điền sẵn quyền](https://create.roblox.com/dashboard/credentials?prefill=1&scope=universe.analytics%3A10793965798%3Aread&scope=universe-datastores.objects%3A10793965798%3Aread%2Clist&scope=universe.ordered-data-store.scope.entry%3A10793965798%3Aread),
kiểm tra chỉ có quyền **đọc**, rồi tạo khóa. Đặt vào *Settings → Secrets and variables → Actions* của kho này với tên `ROBLOX_API_KEY`.

### 2. Máy chủ

Trên máy của chủ studio, trong thư mục này:

```powershell
npm install
npm run setup
```

Trình duyệt mở ra để đăng nhập Cloudflare (tạo tài khoản miễn phí nếu chưa có) và GitHub. Lệnh này tự tạo mọi thứ, đăng trang, và in ra **địa chỉ** cùng **mã thiết lập**. Chạy lại bao nhiêu lần cũng được.

### 3. Tài khoản quản trị

Mở địa chỉ vừa in ra **ngay**, nhập mã thiết lập, chọn tên và mật khẩu. Chỉ có một quản trị. Cất mã thiết lập cùng chỗ với mật khẩu: bạn cần nó khi đổi sang máy khác.

### 4. Đưa script vào game chính

1. Mở game chính trong Studio, tạo một **Script** tên `Telemetry` trong `ServerScriptService`.
2. Dán toàn bộ [`game/Telemetry.server.luau`](game/Telemetry.server.luau) vào, rồi publish.

Cách nhanh: kéo file [`game/Telemetry.rbxmx`](game/Telemetry.rbxmx) thả vào `ServerScriptService`. Script chỉ ghi trên server thật của các game trong bảng `GAMES` ở đầu file (game chính và Dev Server, mỗi game một kho riêng); trong Studio nó tự tắt.
2. chạy đồng bộ ngay: `gh workflow run deploy.yml -R vezyldicode/eldoria-dashboard`

### 5. Xóa dữ liệu theo yêu cầu của người chơi

Bắt buộc theo [quy định của Roblox](https://create.roblox.com/docs/production/publishing/RTBF-and-creators). Trong Creator Hub, chọn game → *Configurations → Data stores manager → RTBF Deletion*, tạo hai mẫu:

| Type | Data store | Key pattern | Scope |
|---|---|---|---|
| Standard Key | `Telemetry_v1` | `User_{UserId}` | `global` |
| Ordered Key | `TelemetrySeen_v1` | `User_{UserId}` | `global` |

Người bị Roblox xóa biến mất khỏi dashboard ở lần đồng bộ kế tiếp. Tổng số mỗi ngày không chứa tên hay ID nên được giữ lại. Bản sao lưu hàng tháng có thể còn hồ sơ cũ tối đa 400 ngày; cần xóa sớm hơn thì xóa các khóa `b:*:play`, `b:*:people`, `b:*:buys`, `b:*:ids` trong kho KV.

### 6. Tên và ID của người chơi

Mặc định tắt. Đặt biến `INCLUDE_PLAYERS` = `true` trong GitHub để bật. Đọc trước [nhắc nhở của Roblox về dữ liệu người chơi](https://devforum.roblox.com/t/a-reminder-about-user-privacy-and-third-party-integrations/4665118): công cụ nội bộ để vận hành game thì được phép, để lộ dữ liệu của một người cho người khác thì không.

### 7. Lấy số mới khi tải lại trang (F5)

Tải lại trang thì máy chủ gọi một lượt đồng bộ **nhanh**: chỉ số do game ghi (người chơi, map, sự kiện), thường khoảng một phút, rồi trang tự đổi sang số mới. Số của Roblox vẫn theo lượt đầy đủ mỗi giờ. Mỗi game cách nhau ít nhất 3 phút, tối đa 50 lượt mỗi ngày, và không chạy khi một lượt khác đang chạy.

1. Trên GitHub, tạo một [fine-grained token](https://github.com/settings/personal-access-tokens/new): *Only select repositories* → kho này, *Permissions* → **Actions: Read and write**, ngoài ra không chọn gì.
2. Trong thư mục này chạy `npx wrangler secret put GH_TOKEN` và dán mã vào. Mã hết hạn thì F5 chỉ tải lại số đang có.

## Thành viên và quyền

Người mới bấm *Xin quyền vào*, chọn tên và mật khẩu, rồi chờ. Quản trị duyệt trong trang **Thành viên**: chọn một vai trò có sẵn, bật tắt từng phần, chọn game. Thay đổi có tác dụng ngay.

- Mỗi tài khoản gắn với **một máy, một trình duyệt**. Trang web không đọc được số sê-ri phần cứng; thay vào đó trình duyệt giữ một khóa không thể sao chép ra ngoài. Đổi máy, đổi trình duyệt hoặc xóa dữ liệu trình duyệt thì quản trị phải bấm *Cho đổi máy*.
- Mật khẩu không bao giờ rời khỏi trình duyệt ở dạng đọc được.
- Quên mật khẩu: quản trị xóa tài khoản, người đó đăng ký lại.
- Ai xem được số thì cũng chép ra được. Tắt *Xuất Excel* chỉ là bỏ nút.

## Excel và game khác

*Xuất* tạo một file `.xlsx` với mọi số bạn được xem. Bất kỳ game nào có file cùng cấu trúc đều mở lại được ở đây (bấm tên game → *Mở file Excel*). *Tải file mẫu* cho cấu trúc trống, sheet `HuongDan` giải thích từng cột. Quản trị có thể *Lưu cho cả đội*. Lọc kết hợp nhiều bộ lọc không nằm trong file.

Đồng bộ tự động thêm một game: thêm một mục vào [`games.json`](games.json) (`since` là ngày tạo game, để lần đầu không hỏi thừa), cho khóa API quyền đọc game đó, và thêm mã universe vào `GAMES` trong script. Game thử nghiệm không cần số của Roblox thì thêm `"gameOnly": true`: dashboard chỉ đọc số do script ghi, và bỏ qua game đó nếu khóa chưa có quyền.

## Khi game có thêm nội dung

| Thêm | Cần làm |
|---|---|
| Map mới | Không gì. Map có tag `MapZone`, `MapId`, `MapName` tự hiện với tên và cấp mở. Đừng dùng lại `MapId` cũ cho map khác |
| Loại tiền mới | Không gì, nếu là một số trong `leaderstats` |
| Thứ khác đáng đếm (hạ boss, chế tạo, chế độ mới) | Một dòng ở server, xem đầu file script. Tên mới tự hiện ở trang *Sự kiện trong game* |
| Boss mới | Không gì, nếu boss có trong `DropTables.bosses`: tên và cấp mở map tự tới dashboard |

## Biểu đồ tiến độ

Trang *Người chơi* → *Biểu đồ tiến độ*: cấp theo giờ chơi, phút mỗi cấp, số lần chết để hạ boss, rebirth, Mythic, Secret và Gold. Thuật toán nằm trong [`site/progress.js`](site/progress.js).

- **Đường khả quan** (nét đứt) là trung bình của 30% người giỏi nhất. Mỗi người được xếp hạng trên cả biểu đồ, không phải riêng từng điểm. Mỗi điểm cần ít nhất 3 người.
- Chỉ tính người được ghi từ cấp 1. Riêng phút mỗi cấp tính được cả người vào sau.
- Mythic, Secret do `InventoryService.AddItem` báo. Đồ thêm với `silentGrant` (mua bằng Gems, quà, admin) không tính.

## Lưu bao lâu

| Số liệu | Trên dashboard |
|---|---|
| Tổng mỗi ngày: người chơi, doanh thu, giữ chân, hiệu năng, thời gian từng map, sự kiện | Vĩnh viễn |
| Người chơi cùng lúc và Robux theo giờ | Vĩnh viễn, từ lần đồng bộ đầu tiên có số |
| Tách theo quốc gia, thiết bị, độ tuổi, món hàng | 4 năm |
| Từng ngày của từng người chơi | 4 năm, sau đó chỉ còn tổng thời gian và thời gian mỗi map |
| Lọc kết hợp nhiều bộ lọc | 90 ngày |

Lần đồng bộ không đọc được dữ liệu cũ thì dừng lại, không ghi đè. Mỗi tháng máy chủ giữ thêm một bản sao, trong 400 ngày.

## Chạy trên máy

```
npm test          # kiểm thử
npm run demo      # tạo game mẫu
npm run serve     # http://localhost:4173, mã thiết lập: local
npm run deploy    # đăng bản mới của trang và máy chủ
```

Phông chữ IBM Plex (SIL OFL 1.1), biểu tượng Lucide (ISC). Giao diện làm theo skill unslop của Damir Sokolovsky (CC BY 4.0).
