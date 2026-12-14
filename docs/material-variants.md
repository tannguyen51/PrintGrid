# Quản lý nhóm nhựa, dòng nhựa và màu

Nguyên vật liệu được chọn theo **nhóm nhựa → dòng nhựa → màu**. Ví dụ:

| Nhóm | Dòng | Mã vật liệu | Màu |
| --- | --- | --- | --- |
| PLA | Tiêu chuẩn | `PLA` | `BLACK` |
| PLA | Silk | `PLA-SILK` | `GOLD` |
| PLA | Matte | `PLA-MATTE` | `WHITE` |
| PETG | High Flow | `PETG-HF` | `BLACK` |

Mã vật liệu đầy đủ là định danh cho giá bán, khối lượng riêng, profile in, báo giá và tồn kho. Nhóm nhựa chỉ phục vụ phân loại. Không dùng tồn kho hoặc profile PLA thường để thay cho PLA Silk.

## Thêm một dòng nhựa

Trang **Admin → Vật liệu & giá** (`/admin/materials`) cho phép thêm vật liệu, sửa thông tin và chỉnh đơn giá trên cùng một màn hình. Đơn giá được nhập theo **đồng/gram**, kèm quy đổi sang đồng/kg. Dùng nút **Chỉnh giá** để thay đổi nhanh đơn giá của một dòng nhựa.

Giá vật liệu có hiệu lực với báo giá mới ngay sau khi lưu. Mỗi lần lưu tạo một revision trong danh mục vật liệu; không tạo phiên bản cấu hình thương mại. Báo giá cũ giữ nguyên giá đã chốt. Chọn **Giá theo màu** trên từng dòng vật liệu để đặt giá riêng theo đồng/kg; ô màu để trống dùng giá cơ bản của dòng vật liệu. Ví dụ `PLA-SILK:GOLD` có thể khác `PLA-SILK:BLACK` và `PLA:GOLD`.

Trang **Cấu hình thương mại** chỉ dùng để thay đổi phí giờ máy, phí Hub và các hệ số khác. Luồng báo giá kết hợp các thông số đó với giá và khối lượng riêng từ revision vật liệu hiện hành. Dữ liệu giá nằm trong phiên bản cấu hình cũ chỉ làm dự phòng cho mã vật liệu chưa có dữ liệu đầy đủ trong danh mục, để giữ tương thích với dữ liệu cũ.

1. Trong **Admin → Vật liệu & giá**, chọn **Thêm vật liệu** rồi nhập mã và tên dòng nhựa. Có thể dùng “Điền nhanh dòng nhựa”, hoặc tự khai báo nhóm, dòng và hãng. Nhập đơn giá mỗi gram và khối lượng riêng của chính dòng đó.
2. Bấm **Lưu vật liệu**. Dòng chưa có đơn giá và khối lượng riêng hợp lệ chưa được chọn để lấy báo giá mới.
3. Lab khai báo đúng mã dòng nhựa trong danh sách vật liệu hỗ trợ của máy; gửi cấu hình JSON theo đúng mã đó để Admin duyệt. Dòng cùng nhóm vẫn cần cấu hình đã duyệt riêng.
4. Nhập tồn kho theo đúng mã dòng và màu. Ví dụ `PLA:GOLD` và `PLA-SILK:GOLD` là hai tồn kho độc lập.
5. Khách chọn nhóm, dòng và màu khi đặt in. Hệ thống kiểm tra máy, profile và tồn kho theo mã dòng đã chọn.

Nếu cần quản lý riêng theo hãng, dùng mã riêng như `ESUN-PLA-PLUS`, chọn nhóm `PLA`, dòng `Plus`, hãng `eSUN`.

Giá theo màu được lưu theo từng dòng vật liệu, ví dụ `PLA-SILK` màu `GOLD` giá 450.000 đồng/kg. Profile tham chiếu dùng khóa như `"PLA-SILK:0.2"`.

Màu mới khai báo ở **Danh mục dùng chung → Màu sắc**, kèm mã màu HEX, sẽ xuất hiện trong kho và màn hình đặt in. Màu mẫu cơ bản tiếp tục được hỗ trợ. Sắc màu hiển thị chỉ dùng để xem trước.

Các dòng mẫu không tự tạo giá hoặc mở bán. Các mã vật liệu cũ và báo giá đã lưu tiếp tục giữ định danh hiện tại. Không cần migration cơ sở dữ liệu: thông tin nhóm/dòng/hãng dùng thuộc tính có phiên bản của danh mục hiện có.
