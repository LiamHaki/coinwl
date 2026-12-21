# Coinwatch

Watchlist crypto công khai để bạn bè xem, chỉ tài khoản chủ sở hữu mới có quyền thêm/xóa coin. Giá và biến động 24 giờ lấy từ Binance Spot, làm mới mỗi 30 giây. Giao diện có chế độ sáng/tối và lưu lựa chọn trên trình duyệt.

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

## Deploy miễn phí

Đưa mã nguồn lên GitHub, sau đó tạo project Cloudflare Pages kết nối repository. Chọn lệnh build `corepack pnpm build`, thư mục output `dist`, và khai báo hai biến `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` trong cài đặt build. Sau deploy, mọi người có thể xem watchlist bằng link Pages; thao tác ghi vẫn được bảo vệ bởi RLS.

## Danh sách seed và nguồn giá

Watchlist khởi tạo gồm 50 coin có vốn hóa lớn nhất trong các tài sản có cặp USDT Spot đang giao dịch trên Binance, dựa trên snapshot CoinPaprika và trạng thái cặp Spot Binance ngày 20/12/2026. Hạng vốn hóa là snapshot ban đầu; giá, biên độ và khối lượng được lấy trực tiếp từ Binance.

Tab **Watchlist** riêng theo dõi các thị trường NMRUSDT, LIT-USDT, ENAUSDT, TAOUSDT, VVV-USD, GRAMUSDT, XTEN-USD và USELESSUSDT. Giá được làm mới mỗi 30 giây từ Binance Spot/Futures, OKX, Coinbase và Hyperliquid theo sàn của từng thị trường. Danh sách này được cấu hình trong ứng dụng và không thay đổi dữ liệu watchlist Binance trên Supabase.

Các bảng watchlist có cột **Kijun signal (1D)** và thẻ tổng quan đếm số tín hiệu `YES` của watchlist đang chọn. Ứng dụng lấy tối đa 35 nến ngày từ sàn tương ứng, bỏ nến chưa đóng và tính Kijun trên 26 nến đã đóng gần nhất: `(đỉnh cao nhất + đáy thấp nhất) / 2`. Đánh dấu `YES` khi đáy nến mới nhất thấp hơn Kijun, giá đóng cửa cao hơn Kijun và nến tăng (`close > open`), theo công thức trong [techical_alert](https://github.com/LiamHaki/techical_alert) cùng điều kiện nến xanh được bổ sung. Tín hiệu được làm mới mỗi 15 phút, không lưu vào Supabase; dấu `!` nghĩa là API sàn lỗi hoặc chưa đủ dữ liệu nến.

Logo coin được tải theo nhu cầu từ CDN bên ngoài, không lưu vào Supabase. Với coin có logo đã xác minh trên Hyperliquid, giao diện ưu tiên SVG từ Hyperliquid rồi dùng CoinCap làm dự phòng; các coin khác dùng CoinCap. Nếu các nguồn đều thiếu logo, giao diện hiển thị chữ cái đầu.
