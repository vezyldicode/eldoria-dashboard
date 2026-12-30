# Eldoria Dashboard

Trang số liệu nội bộ của Eldoria RPG: https://vezyldicode.github.io/eldoria-dashboard/

- **Số tổng hợp** (người chơi, giữ chân, thời gian chơi, doanh thu, nguồn người chơi, lỗi) lấy từ [Analytics Query API](https://create.roblox.com/docs/cloud/guides/analytics) chính thức của Roblox, mỗi giờ một lần.
- **Số theo map và theo người chơi** thì Roblox không có. Script [`game/Telemetry.server.luau`](game/Telemetry.server.luau) ghi chúng trong DataStore của chính game.
- Kho mã và trang web này là công khai, **dữ liệu thì không**: nó được mã hóa AES-256 trước khi đăng, chỉ mở được bằng mật khẩu, và không bao giờ được commit.

## Cài đặt

### 1. Tạo khóa API của Roblox

Đăng nhập Roblox bằng tài khoản có quyền **View analytics** của nhóm, rồi mở
[trang tạo khóa đã điền sẵn quyền](https://create.roblox.com/dashboard/credentials?prefill=1&scope=universe.analytics%3A10793965798%3Aread&scope=universe-datastores.objects%3A10793965798%3Aread%2Clist&scope=universe.ordered-data-store.scope.entry%3A10793965798%3Aread).
Đặt tên, kiểm tra chỉ có quyền **đọc**, bấm *Save & Generate key*, chép khóa.

| Quyền | Để làm gì |
|---|---|
| `universe.analytics:read` | mọi số tổng hợp |
| `universe-datastores.objects:read, list` | số theo map và người chơi (cần từ bước 4) |
| `universe.ordered-data-store.scope.entry:read` | danh sách người vừa chơi (cần từ bước 4) |

Đọc DataStore của game thuộc nhóm có thể cần thêm quyền chỉnh sửa game trong nhóm. Thiếu quyền này thì các trang khác vẫn chạy; trang *Nguồn dữ liệu* sẽ báo lỗi ở dòng “Player records”.

### 2. Đặt hai bí mật trong GitHub

*Settings → Secrets and variables → Actions → New repository secret*:

- `ROBLOX_API_KEY`: khóa vừa tạo
- `DASH_PASSPHRASE`: mật khẩu mở trang, **ít nhất 16 ký tự**. File mã hóa ai cũng tải về được, nên mật khẩu ngắn có thể bị dò ra. Tốt nhất là để trình quản lý mật khẩu tạo. Mật khẩu mới chỉ có hiệu lực từ lượt đồng bộ kế tiếp; trước đó trang vẫn mở bằng mật khẩu cũ.

### 3. Chạy lần đầu

*Actions → Dashboard → Run workflow*. Sau đó trang tự cập nhật mỗi giờ.

### 4. Đưa script vào game chính

1. Mở game chính trong Studio, tạo một **Script** tên `Telemetry` trong `ServerScriptService`.
2. Dán toàn bộ [`game/Telemetry.server.luau`](game/Telemetry.server.luau) vào, rồi publish.

Không cần sửa script nào khác. Nó chỉ chạy ở game chính; ở Dev Server và trong Studio nó tự tắt.

### 5. Bật xóa dữ liệu theo yêu cầu của người chơi

Bắt buộc theo [quy định của Roblox](https://create.roblox.com/docs/production/publishing/RTBF-and-creators). Trong Creator Hub, chọn game → *Configurations → Data stores manager → RTBF Deletion*, tạo hai mẫu:

| Type | Data store | Key pattern | Scope |
|---|---|---|---|
| Standard Key | `Telemetry_v1` | `User_{UserId}` | `global` |
| Ordered Key | `TelemetrySeen_v1` | `User_{UserId}` | `global` |

Người bị Roblox xóa sẽ biến mất khỏi trang này ở lần đồng bộ kế tiếp.

### 6. Bật phần từng người chơi

Mặc định tắt: khi đó chỉ có số cộng gộp rời khỏi Roblox, không có tên hay ID nào. Để xem từng người, vào *Settings → Secrets and variables → Actions → Variables*, tạo `INCLUDE_PLAYERS` = `true`.

Trước khi bật, hãy đọc [nhắc nhở của Roblox về dữ liệu người chơi](https://devforum.roblox.com/t/a-reminder-about-user-privacy-and-third-party-integrations/4665118). Công cụ nội bộ để vận hành game thì được phép; để lộ dữ liệu của một người cho người khác thì không. Roblox không nói rõ về một trang mã hóa như thế này. Chỉ đưa mật khẩu cho người trong đội, không chụp màn hình đăng ra ngoài.

## Giá Robux chính xác của từng người

Mặc định script ghi giá niêm yết. Muốn ghi đúng số đã trả: đặt attribute `ExactPurchases = true` trên script `Telemetry`, rồi trong `ProcessReceipt`, ngay trước mỗi `return granted`, thêm:

```lua
game.ServerStorage.TelemetryPurchase:Fire(receipt.PlayerId, receipt.CurrencySpent, receipt.ProductId, tostring(receipt.PurchaseId))
```

## Chạy trên máy

```
npm test          # kiểm thử
npm run demo      # tạo dữ liệu mẫu
npm run serve     # http://localhost:4173
```

## Giới hạn cần biết

- Roblox tính ngày theo UTC và xong sau khoảng một ngày, nên không có số “hôm nay”.
- Số theo giờ và số hiệu năng Roblox chỉ giữ 28 ngày. Trang này cộng dồn thêm từ ngày đầu đồng bộ; đổi mật khẩu thì phần cộng dồn đó bắt đầu lại.
- Trong một bộ lọc chọn được nhiều mục. Kết hợp nhiều bộ lọc với nhau (ví dụ “Việt Nam” và “điện thoại”) chỉ có cho thiết bị, quốc gia, độ tuổi, giới tính, người mới hoặc cũ, và chỉ trong 90 ngày gần nhất.
- Mỗi lần đồng bộ đọc tối đa 1.500 hồ sơ, 100 hồ sơ một phút, vì giới hạn này dùng chung với việc lưu tiến trình của người chơi.
