# Coinwatch

Watchlist crypto công khai để bạn bè xem, chỉ tài khoản chủ sở hữu mới có quyền thêm/xóa coin. Tab **Thị trường** tải danh mục Binance Spot USDT và Hyperliquid Perpetual trực tiếp từ metadata của các sàn; các watchlist đã lưu vẫn độc lập. Giá và biến động 24 giờ làm mới mỗi 30 giây. Giao diện có chế độ sáng/tối và lưu lựa chọn trên trình duyệt.

## Chạy giao diện mẫu

```powershell
corepack pnpm install
corepack pnpm dev
```

Khi chưa cấu hình Supabase, trang chạy ở chế độ xem mẫu với danh sách seed. Chế độ này không lưu thay đổi và không bật thao tác quản lý.

## Bật watchlist chia sẻ có quyền chủ sở hữu

1. Tạo project Supabase miễn phí và một user chủ sở hữu trong **Authentication → Users**. Tắt public sign-up nếu chỉ bạn được phép có tài khoản.
2. Trong **SQL Editor**, lần lượt chạy các migration trong `supabase/migrations` theo thứ tự tên file:
   - `20261220000000_create_watchlist.sql`
   - `20261221000000_add_multiple_watchlists.sql`
   - `20261221000001_support_multi_exchange_watchlists.sql`
   - `20261221000002_create_kijun_signal_snapshots.sql`

   Các migration tạo danh sách Binance mặc định, sao chép coin hiện tại và tạo watchlist đa sàn ban đầu.
3. Lấy UUID của user chủ sở hữu trong Authentication → Users, rồi chạy SQL sau với UUID của bạn:

   ```sql
   update public.watchlist_settings
   set owner_id = 'UUID-TAI-KHOAN-CUA-BAN'
   where id = 1;
   ```

4. Sao chép Project URL và anon/public key trong **Project Settings → API** vào file `.env`:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```

5. Khởi động lại ứng dụng. Người xem không cần đăng nhập; chủ sở hữu đăng nhập bằng email và mật khẩu tài khoản Supabase để tạo, đổi tên, xóa watchlist và thêm/xóa coin. Row Level Security trong migration chặn ghi dữ liệu ở database đối với tất cả user khác. Các watchlist được công khai để xem; nút chia sẻ tạo link riêng mở đúng watchlist đang chọn.

Không đưa `service_role` key vào `.env` frontend hoặc mã nguồn. Chỉ cấu hình URL và anon/public key.
Không lưu mật khẩu đăng nhập trong mã nguồn. Tắt public sign-up và dùng mật khẩu mạnh cho tài khoản chủ sở hữu.

## Snapshot tín hiệu Kijun hằng ngày

Tác vụ Windows trên máy cá nhân kết hợp danh mục Binance Spot USDT + các hợp đồng Perpetual độc quyền trên Hyperliquid với những thị trường đang có trong mọi watchlist. Thị trường trùng trong danh mục được ưu tiên là Binance Spot; các watchlist hiện có vẫn được quét theo sàn và instrument đã lưu. Scanner lấy nến 1D đã đóng và ghi snapshot vào Supabase. Task Scheduler chạy khi bạn đăng nhập và lúc 07:05 theo giờ máy; nếu bật máy sau 07:05, tác vụ sẽ chạy khi đăng nhập. Scanner bỏ qua ngày đã có snapshot hoàn chỉnh, nên đăng nhập/bật máy nhiều lần không quét lặp. Nếu máy tắt cả ngày, snapshot chỉ cập nhật khi máy hoạt động trở lại.

1. Tạo `.kijun-secrets.json` ở thư mục gốc từ mẫu và mở để điền Project URL cùng service-role key của Supabase. File này đã được thêm vào `.gitignore`:

   ```powershell
   Copy-Item .kijun-secrets.example.json .kijun-secrets.json
   notepad .kijun-secrets.json
   ```

   Nội dung file JSON:

   ```json
   {
     "SUPABASE_URL": "https://your-project.supabase.co",
     "SUPABASE_SERVICE_ROLE_KEY": "your-service-role-key"
   }
   ```

2. Trong PowerShell ở thư mục dự án, cài tác vụ:

   ```powershell
   .\scripts\install-kijun-task.ps1
   ```

3. Nếu muốn chạy ngay hoặc thử lại snapshot bị lỗi trong ngày:

   ```powershell
   node .\scripts\refresh-kijun-signals.mjs --force
   ```

Không gửi hoặc commit service-role key; không đặt nó trong `.env` frontend hay biến `VITE_*`. Máy phải có Node.js, Internet và được đặt đúng múi giờ Việt Nam. Tác vụ chạy dưới tài khoản Windows hiện tại; log nằm trong `%LOCALAPPDATA%\Coinwatch\logs`. Trình duyệt chỉ đọc snapshot bằng anon key; RLS không cấp quyền ghi cho người xem. Coin lỗi dữ liệu được đánh dấu `!`; snapshot cũ hơn 14 ngày được dọn sau lần quét thành công.

## Deploy miễn phí

Đưa mã nguồn lên GitHub, sau đó tạo project Cloudflare Pages kết nối repository. Chọn lệnh build `corepack pnpm build`, thư mục output `dist`, và khai báo hai biến `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` trong cài đặt build. Sau deploy, mọi người có thể xem watchlist bằng link Pages; thao tác ghi vẫn được bảo vệ bởi RLS.

## Danh sách seed và nguồn giá

Watchlist Binance khởi tạo vẫn giữ 50 coin có vốn hóa lớn nhất trong các tài sản có cặp USDT Spot đang giao dịch trên Binance, dựa trên snapshot CoinPaprika và trạng thái cặp Spot Binance ngày 20/12/2026. Hạng vốn hóa là snapshot ban đầu; giá, biên độ và khối lượng được lấy trực tiếp từ Binance. Riêng tab **Thị trường** hiển thị danh mục động: toàn bộ cặp Binance Spot USDT đang giao dịch trước, sau đó là các symbol Hyperliquid Perpetual không trùng với Binance. Danh mục này được tải từ metadata công khai, không được ghi thành hàng trong `watchlist_coins`, và phân trang 100 tài sản để tránh dựng hàng trăm dòng cùng lúc. Binance Spot được lấy ticker theo lô tối đa 100 symbol; Hyperliquid lấy metadata/ticker một lần cho cả nhóm mỗi lần cập nhật. Danh mục tải lại khi mở trang và định kỳ mỗi 6 giờ.

**KJ today** là danh sách hệ thống được tạo động từ các thị trường trong toàn danh mục và các watchlist đã lưu có trạng thái `YES` ở snapshot Kijun mới nhất; nó không ghi thêm watchlist rows vào Supabase và tự đổi khi snapshot mới được tải (tối đa mỗi 15 phút). Cần áp dụng migration Kijun và có scanner tạo snapshot thì danh sách mới có dữ liệu. Mục **Danh sách mặc định** được ẩn khỏi thanh điều hướng nhưng vẫn giữ nguyên dữ liệu; các watchlist người dùng khác vẫn có mục riêng và link chia sẻ.

Watchlist đa sàn mặc định theo dõi các thị trường NMRUSDT, LIT-USDT, ENAUSDT, TAOUSDT, VVV-USD, GRAMUSDT, XTEN-USD và USELESSUSDT. Giá được làm mới mỗi 30 giây từ Binance Spot/Futures, OKX, Coinbase và Hyperliquid theo sàn của từng thị trường. Danh sách này được cấu hình trong ứng dụng và không thay đổi dữ liệu watchlist Binance trên Supabase.

Các bảng watchlist có cột **Kijun signal (1D)**; thẻ tổng quan đếm số tín hiệu `YES` trong danh mục hoặc watchlist đang chọn. Tác vụ hằng ngày lấy tối đa 35 nến ngày từ sàn tương ứng, bỏ nến chưa đóng và tính Kijun trên 26 nến đã đóng gần nhất: `(đỉnh cao nhất + đáy thấp nhất) / 2`. Đánh dấu `YES` khi đáy nến mới nhất thấp hơn Kijun, giá đóng cửa cao hơn Kijun và nến tăng (`close > open`), theo công thức trong [techical_alert](https://github.com/LiamHaki/techical_alert) cùng điều kiện nến xanh được bổ sung. Giao diện đọc snapshot Supabase theo trang và làm mới dữ liệu snapshot mỗi 15 phút; trình duyệt không gọi API nến của các sàn. Dấu `!` nghĩa là API sàn lỗi hoặc chưa đủ dữ liệu nến.

Logo coin được tải theo nhu cầu từ CDN bên ngoài, không lưu vào Supabase. Với coin có logo đã xác minh trên Hyperliquid, giao diện ưu tiên SVG từ Hyperliquid rồi dùng CoinCap làm dự phòng; các coin khác dùng CoinCap. Nếu các nguồn đều thiếu logo, giao diện hiển thị chữ cái đầu.
