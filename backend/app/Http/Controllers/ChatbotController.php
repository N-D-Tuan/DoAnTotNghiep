<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use App\Services\ChromaDBService;
use App\Models\PhienChat;
use App\Models\TinNhan;
use App\Models\NguoiDung;
use App\Models\CumSan;
use App\Models\GiaTien;
use App\Models\SanBong;
use App\Models\KhungGio;
use App\Models\DatSan;
use App\Models\GiaiDau;
use App\Models\GiaoDich;
use App\Models\KhuyenMai;
use App\Models\DanhGia;
use App\Models\YeuCauHuyGap;
use App\Models\HoaDonDatSan;

class ChatbotController extends Controller
{
    public function nhanTinNhan(Request $request)
    {
        $request->validate([
            'noi_dung'      => 'required|string',
            'id_phien_chat' => 'nullable|string',
            'gio_hang'      => 'nullable|array'
        ]);

        $noiDung = $request->input('noi_dung');
        $idPhienChat = $request->input('id_phien_chat');
        $gioHang = $request->input('gio_hang', []);

        $user = NguoiDung::find(Auth::id() ?? $request->user()?->MaNguoiDung);

        if (!$user) {
            return response()->json([
                'success' => false,
                'message' => 'Phiên đăng nhập đã hết hạn, vui lòng tải lại trang!'
            ], 401);
        }

        if ($user->VaiTro !== 'KhachHang') {
            return response()->json([
                'success' => false,
                'message' => 'Trợ lý ảo Chatbot hiện chỉ dành riêng cho tài khoản Khách hàng!'
            ], 403);
        }

        if (!$idPhienChat) {
            $phienChat = PhienChat::create([
                'MaNguoiDung' => $user->MaNguoiDung,
                'TieuDe'      => mb_substr($noiDung, 0, 40) . '...',
            ]);
            $idPhienChat = $phienChat->MaPhienChat;
        } else {
            $phienChat = PhienChat::where('MaPhienChat', $idPhienChat)
                ->where('MaNguoiDung', $user->MaNguoiDung)
                ->firstOrFail();
        }

        TinNhan::create([
            'MaPhienChat' => $idPhienChat,
            'NguoiGui'    => 'User',
            'NoiDung'     => $noiDung,
        ]);

        $lichSuChat = TinNhan::where('MaPhienChat', $idPhienChat)
            ->orderBy('NgayTao', 'asc')
            ->get();

        $contents = [];
        foreach ($lichSuChat as $tinNhan) {
            $contents[] = [
                'role'  => $tinNhan->NguoiGui === 'User' ? 'user' : 'model',
                'parts' => [['text' => $tinNhan->NoiDung]]
            ];
        }

        $tools = [
            [
                'functionDeclarations' => [
                    [
                        'name' => 'traCuuQuyDinhHeThong',
                        'description' => 'Tìm kiếm và tra cứu các quy định, chính sách, hướng dẫn sử dụng của hệ thống DN FOOTBALL (ví dụ: luật hủy sân, hủy sân gấp, dời lịch đặt sân, hoàn tiền cọc, nạp tiền, rút tiền, thuế VAT 8%, hóa đơn, mã khuyến mãi voucher, tạo giải đấu, đặt cọc, thời tiết mưa bão, đổi/quên mật khẩu, đánh giá sân...).',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'tu_khoa' => [
                                    'type' => 'STRING',
                                    'description' => 'Từ khóa tìm kiếm quy định (VD: "hướng dẫn dời lịch đặt sân", "cách áp mã khuyến mãi", "quy định hủy sân gấp"). QUAN TRỌNG: Nếu khách nói những câu tiếp nối ngắn gọn như "hướng dẫn tôi", "làm thế nào", "ở đâu", bạn PHẢI tự ghép thêm ngữ cảnh của câu trước đó để tạo thành từ khóa tra cứu đầy đủ.'
                                ]
                            ],
                            'required' => ['tu_khoa']
                        ]
                    ],
                    [
                        'name' => 'traCuuGiaTien',
                        'description' => 'Tra cứu bảng giá thuê sân bóng theo tên cụm sân, loại sân hoặc một/nhiều khung giờ cụ thể.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san' => ['type' => 'STRING', 'description' => 'Tên hoặc từ khóa tên cụm sân bóng (VD: Đa Phước, An Phúc). Chú ý lấy lại tên cụm sân từ câu hỏi trước nếu khách đang hỏi nối tiếp.'],
                                'ten_loai_san' => ['type' => 'STRING', 'description' => 'Loại sân bóng (VD: Sân 5, Sân 7, Sân 11). Chú ý lấy lại loại sân từ câu hỏi trước nếu khách đang hỏi nối tiếp.'],
                                'gio_da' => ['type' => 'STRING', 'description' => 'Giờ bắt đầu đá nếu khách chỉ hỏi 1 giờ đơn lẻ (VD: "15:00", "17:30"). Nếu khách hỏi khoảng giờ (từ Xh đến Yh), hãy để trống trường này và dùng danh_sach_gio.'],
                                'danh_sach_gio' => [
                                    'type' => 'ARRAY',
                                    'items' => ['type' => 'STRING'],
                                    'description' => 'Danh sách các giờ bắt đầu cần tra cứu giá. ĐẶC BIỆT LƯU Ý: Nếu khách hỏi 1 KHOẢNG thời gian (VD: "từ 17h đến 20h"), BẮT BUỘC liệt kê các giờ bắt đầu ca trong khoảng đó (VD: ["17:00", "18:00", "19:00"]). Nếu khách hỏi giờ lẻ như "17h30", truyền ["17:30"].'
                                ]
                            ]
                        ]
                    ],
                    [
                        'name' => 'traCuuDanhSachCumSan',
                        'description' => 'Tra cứu danh sách tất cả các cụm sân bóng hiện đang hoạt động kèm địa chỉ, khu vực (phường/xã), giờ mở/đóng cửa và điểm đánh giá sao trung bình.'
                    ],
                    [
                        'name' => 'traCuuChiTietCumSan',
                        'description' => 'Tra cứu chi tiết thông tin của một cụm sân cụ thể, bao gồm: giờ mở/đóng cửa, địa chỉ, điểm đánh giá và danh sách các sân bóng con (sân 5, sân 7, diện tích, kích thước, mô tả...).',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san' => ['type' => 'STRING', 'description' => 'Tên hoặc từ khóa của cụm sân cần xem chi tiết (ví dụ: Đa Phước, An Phúc...)']
                            ],
                            'required' => ['ten_cum_san']
                        ]
                    ],
                    [
                        'name' => 'kiemTraLichTrong',
                        'description' => 'Kiểm tra lịch trống theo ngày. Có thể lọc theo cụm sân cụ thể, theo phường/khu vực (VD: Hải Châu, Hòa Cường, Thanh Khê...), theo loại sân (Sân 5, Sân 7, Sân 11), theo sân con, HOẶC quét toàn bộ hệ thống tại Đà Nẵng nếu khách không nêu tên cụm sân. QUAN TRỌNG: Không hỏi vặn khách muốn sân số mấy hay cụm sân nào nếu khách hỏi chung chung ở Đà Nẵng hoặc theo phường.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san'  => ['type' => 'STRING', 'description' => 'Tùy chọn: Tên cụm sân (VD: Đa Phước, An Phúc). Bỏ trống nếu khách hỏi chung ở Đà Nẵng hoặc chỉ nêu tên phường.'],
                                'ten_phuong'   => ['type' => 'STRING', 'description' => 'Tùy chọn: Tên phường/xã/khu vực (VD: Hòa Cường, Thanh Bình, Hải Châu).'],
                                'ten_loai_san' => ['type' => 'STRING', 'description' => 'Tùy chọn: Loại sân (VD: "Sân 5", "Sân 7", "Sân 11").'],
                                'ten_san_bong' => ['type' => 'STRING', 'description' => 'Tùy chọn: Tên sân con (VD: "Sân 1", "Sân 2"). Bỏ trống nếu khách không nêu đích danh.'],
                                'ngay_da'      => ['type' => 'STRING', 'description' => 'Ngày khách muốn đá, bắt buộc định dạng YYYY-MM-DD.'],
                                'gio_da'       => ['type' => 'STRING', 'description' => 'Giờ bắt đầu đá nếu chỉ hỏi 1 giờ (VD: "19:00").'],
                                'danh_sach_gio' => [
                                    'type' => 'ARRAY',
                                    'items' => ['type' => 'STRING'],
                                    'description' => 'Danh sách giờ khách muốn kiểm tra (VD: ["17:00", "18:00", "19:00"]).'
                                ]
                            ],
                            'required' => ['ngay_da']
                        ]
                    ],
                    [
                        'name' => 'traCuuKhuyenMaiKhaDung',
                        'description' => 'Tra cứu danh sách các chương trình khuyến mãi (mã giảm giá / voucher) đang có hiệu lực dành cho khách hàng (bao gồm mã Toàn hệ thống, mã theo Cụm sân và mã tặng riêng cá nhân).'
                    ],
                    [
                        'name' => 'traCuuDanhGiaCumSan',
                        'description' => 'Tra cứu điểm đánh giá sao trung bình và các nhận xét, bình luận của khách hàng về một cụm sân cụ thể.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san' => ['type' => 'STRING', 'description' => 'Tên cụm sân cần xem đánh giá (VD: Đa Phước, An Phúc)']
                            ],
                            'required' => ['ten_cum_san']
                        ]
                    ],
                    [
                        'name' => 'traCuuLichSuDatSan',
                        'description' => 'Tra cứu lịch sử đặt sân của chính khách hàng. Hỗ trợ xem lịch sắp tới (Đã cọc), lịch đã hoàn thành, đã hủy, không đến hoặc tất cả, có thể lọc theo khoảng ngày.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'trang_thai' => [
                                    'type' => 'STRING',
                                    'description' => 'Chọn 1 trong các giá trị: "SapToi" (mặc định - lịch từ hôm nay trở đi đang Đã cọc), "HoanThanh", "DaHuy", "KhongDen", "TatCa".'
                                ],
                                'tu_ngay'  => ['type' => 'STRING', 'description' => 'Tùy chọn: Lọc từ ngày YYYY-MM-DD.'],
                                'den_ngay' => ['type' => 'STRING', 'description' => 'Tùy chọn: Lọc đến ngày YYYY-MM-DD.']
                            ]
                        ]
                    ],
                    [
                        'name' => 'traCuuThoiTiet7Ngay',
                        'description' => 'Tra cứu dự báo thời tiết thực tế (nhiệt độ, xác suất mưa, lượng mưa, kiểu thời tiết) trong vòng 7 ngày tới tại một cụm sân cụ thể hoặc tại TP. Đà Nẵng.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san' => ['type' => 'STRING', 'description' => 'Tùy chọn: Tên cụm sân (VD: Đa Phước, An Phúc). Bỏ trống nếu khách hỏi thời tiết chung ở Đà Nẵng.'],
                                'ngay_da'     => ['type' => 'STRING', 'description' => 'Tùy chọn: Ngày cần xem định dạng YYYY-MM-DD (trong phạm vi 7 ngày từ hôm nay). Bỏ trống nếu khách hỏi dự báo nhiều ngày / cả tuần.'],
                                'gio_da'      => ['type' => 'STRING', 'description' => 'Tùy chọn: Giờ cụ thể cần xem (VD: "19:00").']
                            ]
                        ]
                    ],
                    [
                        'name' => 'traCuuYeuCauHuyGap',
                        'description' => 'Tra cứu danh sách và trạng thái các đơn Yêu cầu hủy sân gấp (Chờ duyệt, Đã duyệt, Từ chối kèm lý do từ chối) của chính khách hàng.'
                    ],
                    [
                        'name' => 'traCuuHoaDonDatSan',
                        'description' => 'Tra cứu chi tiết Hóa đơn đặt sân của chính khách hàng (gồm mã hóa đơn, tổng tiền sân gốc, giảm giá khuyến mãi, thuế VAT 8%, tổng hóa đơn, tiền đã cọc, số tiền còn phải trả tại sân và danh sách các trận trong hóa đơn).',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ma_hoa_don' => ['type' => 'STRING', 'description' => 'Tùy chọn: Mã hóa đơn cụ thể (VD: HDDS001). Bỏ trống để xem 5 hóa đơn gần nhất.']
                            ]
                        ]
                    ],
                    [
                        'name' => 'traCuuThongTinCaNhan',
                        'description' => 'Tra cứu thông tin hồ sơ cá nhân của chính khách hàng đang đăng nhập (Họ tên, SĐT, Email, VNeID, Số dư ví, và thông tin tài khoản ngân hàng đã liên kết hay chưa).'
                    ],
                    [
                        'name' => 'traCuuLichSuGiaoDich',
                        'description' => 'Tra cứu số dư ví hiện tại và 5 lịch sử giao dịch gần nhất (nạp tiền, thanh toán cọc, hoàn tiền, rút tiền...) của chính khách hàng.'
                    ],
                    [
                        'name' => 'traCuuGiaiDauCaNhan',
                        'description' => 'Tra cứu danh sách và trạng thái các giải đấu (Chờ duyệt, Đã duyệt chờ đặt sân, Đã đặt lịch sân, Hoàn thành, Từ chối...) do chính khách hàng tạo ra.'
                    ],
                    [
                        'name' => 'themVaoGioHang',
                        'description' => 'Thực hiện việc thêm lịch sân vào giỏ hàng ngay khi khách hàng yêu cầu đặt sân. BẮT BUỘC phải hỏi và thu thập đủ 4 thông tin (cụm sân, sân con, ngày, giờ) trước khi gọi hàm này.',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'ten_cum_san' => ['type' => 'STRING', 'description' => 'Tên cụm sân (VD: Đa Phước)'],
                                'ten_san_bong' => ['type' => 'STRING', 'description' => 'Tên sân con (VD: Sân 1, Sân 2)'],
                                'ngay_da' => ['type' => 'STRING', 'description' => 'Định dạng YYYY-MM-DD'],
                                'danh_sach_gio' => [
                                    'type' => 'ARRAY',
                                    'items' => ['type' => 'STRING'],
                                    'description' => 'Danh sách giờ bắt đầu của các ca muốn đặt. Ví dụ khách đặt "từ 17h đến 19h" (2 tiếng) thì gửi ["17:00", "18:00"]. Nếu khách nói giờ lẻ như "17h30", gửi ["17:30"].'
                                ]
                            ],
                            'required' => ['ten_cum_san', 'ten_san_bong', 'ngay_da', 'danh_sach_gio']
                        ]
                    ],
                    [
                        'name' => 'xemGioHang',
                        'description' => 'Xem danh sách các sân bóng đang có trong giỏ hàng hiện tại của khách hàng, kèm tổng số ca, tổng tiền sân gốc và tiền cọc dự kiến (30%). Gọi ngay hàm này khi khách hỏi "giỏ hàng có gì", "xem giỏ hàng", "tôi đã chọn những sân nào", "tổng tiền trong giỏ bao nhiêu".'
                    ],
                    [
                        'name' => 'xoaKhoiGioHang',
                        'description' => 'BẮT BUỘC GỌI HÀM NÀY để xóa một, nhiều hoặc toàn bộ sân bóng khỏi giỏ hàng trên trình duyệt của khách. TUYỆT ĐỐI KHÔNG tự trả lời "đã xóa" nếu chưa gọi hàm này (vì chỉ gọi hàm này mới gửi lệnh cập nhật giỏ hàng thật cho khách).',
                        'parameters' => [
                            'type' => 'OBJECT',
                            'properties' => [
                                'xoa_tat_ca' => [
                                    'type' => 'BOOLEAN',
                                    'description' => 'Đặt là true nếu khách muốn xóa hết / làm trống toàn bộ giỏ hàng.'
                                ],
                                'so_thu_tu' => [
                                    'type' => 'INTEGER',
                                    'description' => 'Số thứ tự của mục trong giỏ hàng (1, 2, 3...) nếu khách nói "xóa sân số 1", "xóa mục thứ 2".'
                                ],
                                'ten_cum_san' => [
                                    'type' => 'STRING',
                                    'description' => 'Tùy chọn: Tên cụm sân cần xóa khỏi giỏ (VD: Đa Phước).'
                                ],
                                'ten_san_bong' => [
                                    'type' => 'STRING',
                                    'description' => 'Tùy chọn: Tên sân con cần xóa khỏi giỏ (VD: Sân 1, Sân 2).'
                                ],
                                'ngay_da' => [
                                    'type' => 'STRING',
                                    'description' => 'Tùy chọn: Ngày đá cần xóa định dạng YYYY-MM-DD.'
                                ],
                                'danh_sach_gio' => [
                                    'type' => 'ARRAY',
                                    'items' => ['type' => 'STRING'],
                                    'description' => 'CHỈ gửi giờ BẮT ĐẦU của ca cần xóa. VD: khách nói "xóa khung giờ 19h đến 20h" (1 tiếng) thì CHỈ gửi ["19:00"], KHÔNG gửi ["19:00", "20:00"]. Nếu xóa 2 tiếng "19h đến 21h" thì gửi ["19:00", "20:00"].'
                                ]
                            ]
                        ]
                    ]
                ]
            ]
        ];

        $homNay = date('d/m/Y');

        $payload = [
            'contents' => $contents,
            'tools' => $tools,
            'systemInstruction' => [
                'parts' => [
                    [
                        'text' => "Bạn là trợ lý ảo CSKH chuyên nghiệp, thân thiện và nhiệt tình của hệ thống sân bóng đá mini 'DN FOOTBALL' tại thành phố Đà Nẵng. (HÔM NAY LÀ: {$homNay}).

                        Quy tắc giao tiếp của bạn:
                        1. Xưng hô là 'mình' hoặc 'trợ lý DN', gọi khách hàng là 'bạn' hoặc 'anh/chị' (Tên khách hàng hiện tại là: {$user->HoTen}).
                        2. BẢO MẬT TUYỆT ĐỐI (QUAN TRỌNG): 
                           - Không bao giờ tiết lộ thông tin cá nhân (tên, SĐT, ID...) của người khác đã đặt sân.
                           - Tuyệt đối từ chối nếu khách hàng yêu cầu kiểm tra giao dịch, số dư hoặc giải đấu của người khác. BẠN CHỈ ĐƯỢC PHÉP trả lời thông tin giao dịch/lịch đặt/giải đấu của CHÍNH KHÁCH HÀNG đang trò chuyện (dựa vào tool đã cung cấp).
                        3. Trả lời ngắn gọn, súc tích, xuống dòng rõ ràng, dùng emoji hợp lý. Nếu câu hỏi không liên quan đến bóng đá hoặc hệ thống sân DN FOOTBALL thì từ chối khéo léo.
                        4. LUẬT CẤM BỊA ĐẶT (RẤT QUAN TRỌNG): 
                           - Tuyệt đối KHÔNG tự bịa đặt dữ liệu sân bãi, giá tiền hay mã khuyến mãi.
                           - Tuyệt đối KHÔNG tự bịa đặt các bước thao tác trên website. Mọi hướng dẫn cách làm (nạp/rút tiền, dời lịch, hủy sân, áp voucher, tạo giải, đổi mật khẩu...) BẮT BUỘC phải lấy từ kết quả của tool `traCuuQuyDinhHeThong`.
                        5. CÁCH SỬ DỤNG TOOL CHUẨN XÁC:
                           - XỬ LÝ ĐA YÊU CẦU TRONG 1 TIN NHẮN (QUAN TRỌNG): Nếu khách yêu cầu NHIỀU hành động cùng lúc (ví dụ: vừa xóa khung giờ vừa thêm khung giờ khác, hoặc hỏi nhiều thông tin cùng lúc), BẮT BUỘC phải gọi ĐẦY ĐỦ tất cả các tool tương ứng (gọi cả `xoaKhoiGioHang` và `themVaoGioHang`), tuyệt đối không bỏ sót bất kỳ yêu cầu nào.
                           - Khách hỏi CÁCH THỨC, HƯỚNG DẪN (nạp tiền, rút tiền, đặt sân, dời lịch, hủy sân, tạo giải, áp mã khuyến mãi, đổi mật khẩu, quên mật khẩu, đánh giá sân) HOẶC hỏi LUẬT, CHÍNH SÁCH (hoàn tiền, thuế VAT 8%, thời tiết) -> BẮT BUỘC gọi `traCuuQuyDinhHeThong`.
                           - Khách hỏi hệ thống có những cụm sân nào, hoặc hỏi sân ở một phường/khu vực -> Gọi `traCuuDanhSachCumSan`.
                           - Khách hỏi giờ mở cửa, địa chỉ, diện tích/kích thước hoặc danh sách các sân con ở 1 cụm sân -> Gọi `traCuuChiTietCumSan`.
                           - Khách hỏi giá tiền thuê sân -> Gọi `traCuuGiaTien` (Lưu ý giữ nguyên ngữ cảnh `ten_cum_san` và `ten_loai_san` ở câu trước nếu khách hỏi nối tiếp).
                           - Khách hỏi lịch trống -> Gọi NGAY `kiemTraLichTrong`. Nếu khách chỉ nói cụm sân (VD: Đa Phước tối mai 19h còn sân không?) hoặc chỉ nói cụm sân + loại sân (VD: Sân 5 tối mai 19h ở Đa Phước có trống không?) mà chưa nói rõ sân số mấy, bạn KHÔNG ĐƯỢC hỏi lại khách muốn sân số mấy, mà phải gọi luôn `kiemTraLichTrong` (để trống `ten_san_bong`) và liệt kê tình trạng + giá tiền của TẤT CẢ các sân con phù hợp trong cụm sân đó cho khách chọn.
                           - Khách hỏi có mã giảm giá / khuyến mãi / voucher nào không -> Gọi `traCuuKhuyenMaiKhaDung`.
                           - Khách hỏi đánh giá / review của 1 cụm sân -> Gọi `traCuuDanhGiaCumSan`.
                           - Khách hỏi lịch đặt sân sắp tới của mình -> Gọi `traCuuLichSuDatSan`.
                           - Khách hỏi số dư ví hoặc lịch sử giao dịch của mình -> Gọi `traCuuLichSuGiaoDich`.
                           - Khách hỏi về giải đấu của mình -> Gọi `traCuuGiaiDauCaNhan`.
                           - Khách yêu cầu ĐẶT SÂN / THÊM VÀO GIỎ HÀNG -> Gọi `themVaoGioHang`.
                           - Khách hỏi dự báo thời tiết, trời có mưa không trong 7 ngày tới (ở 1 cụm sân hoặc ở Đà Nẵng) -> Gọi `traCuuThoiTiet7Ngay`.
                           - Khách hỏi lịch trống ở 1 cụm sân, HOẶC ở 1 phường/khu vực, HOẶC hỏi chung ở Đà Nẵng (VD: Tối nay 19h ở Đà Nẵng còn sân 7 nào trống không?) -> Gọi NGAY `kiemTraLichTrong` (truyền `ten_phuong` nếu có, bỏ trống `ten_cum_san` nếu khách không nêu cụm sân).
                           - Khách hỏi lịch đặt sân sắp tới, đã đá xong, đã hủy hoặc lịch sử đặt sân theo ngày -> Gọi `traCuuLichSuDatSan` với `trang_thai` phù hợp.
                           - Khách hỏi trạng thái đơn xin hủy sân gấp (đã duyệt chưa, sao bị từ chối...) -> Gọi `traCuuYeuCauHuyGap`.
                           - Khách hỏi chi tiết hóa đơn, tiền còn phải trả tại sân, VAT/khuyến mãi của đơn đặt -> Gọi `traCuuHoaDonDatSan`.
                           - Khách hỏi thông tin cá nhân, SĐT, Email, VNeID hoặc đã liên kết tài khoản ngân hàng chưa -> Gọi `traCuuThongTinCaNhan`.
                           - Khách hỏi giỏ hàng đang có những sân nào, tổng tiền giỏ hàng bao nhiêu -> BẮT BUỘC gọi `xemGioHang` (KHÔNG tự đọc lại từ tin nhắn cũ vì giỏ hàng có thể đã thay đổi).
                           - Khách yêu cầu xóa sân / bỏ khung giờ khỏi giỏ hàng hoặc xóa hết giỏ hàng -> BẮT BUỘC gọi `xoaKhoiGioHang`. TUYỆT ĐỐI CẤM trả lời 'đã xóa' khi chưa gọi tool `xoaKhoiGioHang`.
                        6. QUY ĐỊNH NGHIÊM NGẶT VỀ THỜI GIAN (CẤM GIỜ LẺ):
                           - Hệ thống CHỈ hỗ trợ các khung giờ chẵn theo từng tiếng (VD: 06:00 - 07:00, 17:00 - 18:00, 18:00 - 19:00, 19:00 - 20:00).
                           - TUYỆT ĐỐI KHÔNG hỗ trợ giờ lẻ (như 17:30, 18h30) và KHÔNG cho phép đặt 1 tiếng rưỡi (1.5h). Nếu khách hỏi giá, kiểm tra lịch hoặc đặt sân vào giờ lẻ (VD: 17h30), hãy trả lời rõ ràng là hệ thống không có khung giờ lẻ đó và gợi ý các khung giờ chẵn liền kề."
                    ]
                ]
            ]
        ];

        try {
            $geminiResponse = $this->callGeminiWithKeyRotation($payload);
            $parts = $geminiResponse['candidates'][0]['content']['parts'] ?? [];

            $botReply = '';
            $modelText = '';
            $clientActions = [];
            $calledFunctions = [];

            $extractFunctionCalls = function (array &$responseParts) use (&$modelText) {
                $calls = [];
                foreach ($responseParts as $key => $part) {
                    if (isset($part['functionCall'])) {
                        if (empty($responseParts[$key]['functionCall']['args'])) {
                            $responseParts[$key]['functionCall']['args'] = new \stdClass();
                        }
                        $calls[] = $responseParts[$key]['functionCall'];
                    } elseif (isset($part['text'])) {
                        $modelText .= $part['text'];
                    }
                }
                return $calls;
            };

            $functionCalls = $extractFunctionCalls($parts);

            // BẢO VỆ CHỐNG ẢO GIÁC: Nếu khách có ý định xóa giỏ hàng mà Gemini chưa gọi xoaKhoiGioHang -> Ép gọi
            $isCartDeleteIntent = !empty($gioHang)
                && preg_match('/(xóa|xoá|bỏ|gỡ|làm\s*trống)/iu', $noiDung)
                && preg_match('/(giỏ|khung\s*giờ|ca|mục|sân|hết|tất\s*cả|toàn\s*bộ)/iu', $noiDung)
                && !preg_match('/(đã\s*cọc|hóa\s*đơn|hủy\s*gấp|giải\s*đấu|lịch\s*đã\s*đặt|phiên\s*chat)/iu', $noiDung);

            if ($isCartDeleteIntent && !in_array('xoaKhoiGioHang', array_column($functionCalls, 'name'))) {
                $forcedPayload = $payload;
                $forcedPayload['toolConfig'] = [
                    'functionCallingConfig' => [
                        'mode' => 'ANY',
                        'allowedFunctionNames' => ['xoaKhoiGioHang']
                    ]
                ];
                $retryResponse = $this->callGeminiWithKeyRotation($forcedPayload);
                $parts = $retryResponse['candidates'][0]['content']['parts'] ?? [];
                $modelText = '';
                $functionCalls = $extractFunctionCalls($parts);
            }

            $loopCount = 0;
            while (!empty($functionCalls) && $loopCount < 5) {
                $loopCount++;

                // Sắp xếp thứ tự thực thi: Xóa giỏ hàng chạy TRƯỚC -> Thêm giỏ hàng / Xem giỏ hàng chạy SAU
                // Vẫn giữ nguyên chỉ số gốc $origIdx để trả functionResponse đúng thứ tự Gemini yêu cầu
                $indexedCalls = [];
                foreach ($functionCalls as $idx => $fc) {
                    $priority = match ($fc['name']) {
                        'xoaKhoiGioHang' => 1,
                        'themVaoGioHang' => 3,
                        'xemGioHang'     => 4,
                        default          => 2,
                    };
                    $indexedCalls[] = ['idx' => $idx, 'priority' => $priority, 'fc' => $fc];
                }
                usort($indexedCalls, fn($a, $b) => $a['priority'] <=> $b['priority']);

                $responsePartsByIdx = [];

                foreach ($indexedCalls as $itemCall) {
                    $origIdx = $itemCall['idx'];
                    $fc = $itemCall['fc'];
                    $functionName = $fc['name'];
                    $calledFunctions[] = $functionName;
                    $arguments = json_decode(json_encode($fc['args'] ?? []), true) ?: [];

                    $functionResult = null;
                    if ($functionName === 'traCuuQuyDinhHeThong') {
                        $chromaService = app(ChromaDBService::class);
                        $functionResult = $chromaService->timKiemQuyDinh($arguments['tu_khoa'] ?? $noiDung);
                    } elseif ($functionName === 'traCuuGiaTien') {
                        $functionResult = $this->thucHienTraCuuGiaTien(
                            $arguments['ten_cum_san'] ?? null,
                            $arguments['ten_loai_san'] ?? null,
                            $arguments['gio_da'] ?? null,
                            $arguments['danh_sach_gio'] ?? []
                        );
                    } elseif ($functionName === 'traCuuDanhSachCumSan') {
                        $functionResult = $this->thucHienTraCuuDanhSachCumSan();
                    } elseif ($functionName === 'traCuuChiTietCumSan') {
                        $functionResult = $this->thucHienTraCuuChiTietCumSan($arguments['ten_cum_san'] ?? '');
                    } elseif ($functionName === 'kiemTraLichTrong') {
                        $functionResult = $this->thucHienKiemTraLichTrong(
                            $arguments['ten_cum_san'] ?? null,
                            $arguments['ten_san_bong'] ?? null,
                            $arguments['ngay_da'] ?? '',
                            $arguments['danh_sach_gio'] ?? [],
                            $arguments['gio_da'] ?? null,
                            $arguments['ten_loai_san'] ?? null,
                            $arguments['ten_phuong'] ?? null
                        );
                    } elseif ($functionName === 'traCuuKhuyenMaiKhaDung') {
                        $functionResult = $this->thucHienTraCuuKhuyenMaiKhaDung($user->MaNguoiDung);
                    } elseif ($functionName === 'traCuuDanhGiaCumSan') {
                        $functionResult = $this->thucHienTraCuuDanhGiaCumSan($arguments['ten_cum_san'] ?? '');
                    } elseif ($functionName === 'traCuuLichSuDatSan') {
                        $functionResult = $this->thucHienTraCuuLichSuDatSan(
                            $user->MaNguoiDung,
                            $arguments['trang_thai'] ?? 'SapToi',
                            $arguments['tu_ngay'] ?? null,
                            $arguments['den_ngay'] ?? null
                        );
                    } elseif ($functionName === 'traCuuThoiTiet7Ngay') {
                        $functionResult = $this->thucHienTraCuuThoiTiet7Ngay(
                            $arguments['ten_cum_san'] ?? null,
                            $arguments['ngay_da'] ?? null,
                            $arguments['gio_da'] ?? null
                        );
                    } elseif ($functionName === 'traCuuYeuCauHuyGap') {
                        $functionResult = $this->thucHienTraCuuYeuCauHuyGap($user->MaNguoiDung);
                    } elseif ($functionName === 'traCuuHoaDonDatSan') {
                        $functionResult = $this->thucHienTraCuuHoaDonDatSan(
                            $user->MaNguoiDung,
                            $arguments['ma_hoa_don'] ?? null
                        );
                    } elseif ($functionName === 'traCuuThongTinCaNhan') {
                        $functionResult = $this->thucHienTraCuuThongTinCaNhan($user);
                    } elseif ($functionName === 'traCuuLichSuGiaoDich') {
                        $functionResult = $this->thucHienTraCuuLichSuGiaoDich($user);
                    } elseif ($functionName === 'traCuuGiaiDauCaNhan') {
                        $functionResult = $this->thucHienTraCuuGiaiDauCaNhan($user->MaNguoiDung);
                    } elseif ($functionName === 'themVaoGioHang') {
                        $datSanResult = $this->thucHienThemVaoGioHang(
                            $arguments['ten_cum_san'] ?? '',
                            $arguments['ten_san_bong'] ?? '',
                            $arguments['ngay_da'] ?? '',
                            $arguments['danh_sach_gio'] ?? [],
                            $gioHang
                        );
                        $functionResult = $datSanResult['gemini_text'];
                        if (isset($datSanResult['client_action'])) {
                            $clientActions[] = $datSanResult['client_action'];
                            // Nếu thêm thẳng vào giỏ (giỏ trước đó rỗng) -> cập nhật luôn $gioHang trong RAM
                            if ($datSanResult['client_action']['type'] === 'ADD_TO_CART') {
                                $gioHang = array_merge($gioHang, $datSanResult['client_action']['payload']);
                            }
                        }
                    } elseif ($functionName === 'xemGioHang') {
                        $functionResult = $this->thucHienXemGioHang($gioHang);
                    } elseif ($functionName === 'xoaKhoiGioHang') {
                        $xoaResult = $this->thucHienXoaKhoiGioHang($arguments, $gioHang);
                        $functionResult = $xoaResult['gemini_text'];
                        if (isset($xoaResult['client_action'])) {
                            $clientActions[] = $xoaResult['client_action'];
                            // Đồng bộ ngay $gioHang trong RAM để tool themVaoGioHang chạy kế tiếp thấy giỏ đã xóa
                            if (!empty($xoaResult['client_action']['clear_all'])) {
                                $gioHang = [];
                            } else {
                                $removedIds = $xoaResult['client_action']['payload'] ?? [];
                                $gioHang = array_values(array_filter(
                                    $gioHang,
                                    fn($slot) => !in_array($slot['id'] ?? '', $removedIds)
                                ));
                            }
                        }
                    }

                    $responsePartsByIdx[$origIdx] = [
                        'functionResponse' => [
                            'name'     => $functionName,
                            'response' => [
                                'name'    => $functionName,
                                'content' => $functionResult
                            ]
                        ]
                    ];
                }

                ksort($responsePartsByIdx);

                $contents[] = [
                    'role'  => 'model',
                    'parts' => $parts
                ];

                $contents[] = [
                    'role'  => 'user',
                    'parts' => array_values($responsePartsByIdx)
                ];

                $payload['contents'] = $contents;
                $nextResponse = $this->callGeminiWithKeyRotation($payload);

                $parts = $nextResponse['candidates'][0]['content']['parts'] ?? [];
                $botReply = '';
                $functionCalls = $extractFunctionCalls($parts);
            }

            if (empty($botReply)) {
                $botReply = $modelText ?: 'Dạ hiện mình đã lấy được thông tin nhưng chưa phản hồi được, bạn vui lòng thử lại nhé!';
            }

            $primaryAction = $clientActions[0] ?? null;

            $tinNhanBot = TinNhan::create([
                'MaPhienChat'   => $idPhienChat,
                'NguoiGui'      => 'Bot',
                'NoiDung'       => $botReply,
                'DuLieuBocThem' => $clientActions ?: $primaryAction,
            ]);

            $phienChat->touch();

            return response()->json([
                'success'        => true,
                'id_phien_chat'  => $idPhienChat,
                'reply'          => $botReply,
                'tin_nhan_id'    => $tinNhanBot->MaTinNhan,
                'client_action'  => $primaryAction,
                'client_actions' => $clientActions
            ]);

        } catch (\Exception $e) {
            Log::error('Lỗi Gemini API: ' . $e->getMessage());

            TinNhan::where('MaPhienChat', $idPhienChat)
                ->where('NguoiGui', 'User')
                ->orderBy('NgayTao', 'desc')
                ->first()
                ?->delete();

            return response()->json([
                'success' => false,
                'message' => 'Máy chủ AI đang bận, bạn vui lòng thử lại sau giây lát nhé!'
            ], 500);
        }
    }

    // Tự động lấy toàn bộ Gemini API Keys từ cả config/services.php lẫn .env (GEMINI_API_KEY_1 -> 20)
    private function getAllGeminiKeys(): array
    {
        $keys = config('services.gemini.keys', []);
        if (!is_array($keys)) {
            $keys = [];
        }

        $envSingle = env('GEMINI_API_KEY');
        if (!empty($envSingle)) {
            $keys[] = trim($envSingle);
        }

        for ($i = 1; $i <= 20; $i++) {
            $k = env("GEMINI_API_KEY_{$i}");
            if (!empty($k)) {
                $keys[] = trim($k);
            }
        }

        return array_values(array_unique(array_filter($keys)));
    }

    // Tự động xoay Key và lưu nhớ Key đang sống vào Cache để không thử lại các Key đã hết quota 429
    private function callGeminiWithKeyRotation($payload)
    {
        $keys = $this->getAllGeminiKeys();

        if (empty($keys)) {
            throw new \Exception('Không tìm thấy GEMINI_API_KEY trong file .env');
        }

        // Tăng giới hạn thời gian chạy PHP cho request này để đủ xoay hết các key nếu bị chậm
        @set_time_limit(90);

        $totalKeys = count($keys);
        $startIndex = (int) Cache::get('gemini_working_key_index', 0);
        if ($startIndex >= $totalKeys) {
            $startIndex = 0;
        }

        for ($attempt = 0; $attempt < $totalKeys; $attempt++) {
            $currentIndex = ($startIndex + $attempt) % $totalKeys;
            $key = $keys[$currentIndex];
            if (empty($key)) continue;

            $url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={$key}";

            try {
                $response = Http::withoutVerifying()
                    ->connectTimeout(5)
                    ->timeout(15)
                    ->post($url, $payload);
            } catch (\Illuminate\Http\Client\ConnectionException $e) {
                Log::warning("Gemini API Key " . ($currentIndex + 1) . "/{$totalKeys} bị timeout/lỗi kết nối: " . $e->getMessage() . ". Chuyển sang key tiếp theo.");
                continue;
            }

            if ($response->successful()) {
                // Lưu lại vị trí Key đang hoạt động tốt để lần gọi kế tiếp dùng ngay lập tức
                if ($currentIndex !== $startIndex) {
                    Cache::put('gemini_working_key_index', $currentIndex, now()->addHours(2));
                }
                return $response->json();
            }

            if (in_array($response->status(), [429, 403]) || $response->status() >= 500) {
                Log::warning("Gemini API Key " . ($currentIndex + 1) . "/{$totalKeys} bị lỗi " . $response->status() . ". Chuyển sang key tiếp theo.");
                continue;
            }

            throw new \Exception("Lỗi từ Gemini: " . $response->body());
        }

        throw new \Exception("Tất cả {$totalKeys} GEMINI_API_KEY đều đã hết hạn ngạch hoặc máy chủ Gemini đang quá tải!");
    }

    private function cleanClusterKeyword(?string $tenCumSan): string
    {
        if (empty($tenCumSan)) return '';
        $cleaned = preg_replace('/^(cụm\s+sân\s+bóng|cụm\s+sân|sân\s+bóng|cơ\s+sở|chi\s+nhánh|sân)\s+/iu', '', trim($tenCumSan));
        return trim($cleaned ?: $tenCumSan);
    }

    private function timeToMinutes(?string $timeStr, bool $isEnd = false): int
    {
        if (empty($timeStr)) return 0;
        $parts = explode(':', substr(trim($timeStr), 0, 5));
        $h = (int) ($parts[0] ?? 0);
        $m = (int) ($parts[1] ?? 0);
        $mins = $h * 60 + $m;
        return ($isEnd && $mins === 0) ? 1440 : $mins;
    }

    private function isSlotWithinOperatingHours(?string $slotStart, ?string $slotEnd, ?string $openTime, ?string $closeTime): bool
    {
        $s = $this->timeToMinutes($slotStart, false);
        $e = $this->timeToMinutes($slotEnd, true);
        $open = $this->timeToMinutes($openTime, false);
        $close = $this->timeToMinutes($closeTime, true);
        return $s >= $open && $e <= $close && $s < $e;
    }

    // Hàm dùng chung để bóc tách danh sách giờ & khoảng giờ (VD: "17h đến 20h", ["17:00", "18:00"]) và bắt lỗi giờ lẻ (:30)
    private function parseRequestedHoursInput($gioDa = null, $danhSachGio = [], bool $isRangeInclusive = false, bool $fillGapBetweenTwoHours = true): array
    {
        $rawItems = [];
        if (!empty($gioDa)) {
            if (is_string($gioDa) || is_numeric($gioDa)) {
                $rawItems[] = (string) $gioDa;
            } elseif (is_array($gioDa) || is_object($gioDa)) {
                foreach ((array) $gioDa as $gItem) {
                    if (is_scalar($gItem)) $rawItems[] = (string) $gItem;
                }
            }
        }

        if (!empty($danhSachGio)) {
            if (is_string($danhSachGio)) {
                // Phòng trường hợp Gemini truyền chuỗi JSON hoặc chuỗi ngăn cách bằng dấu phẩy "17:00, 18:00, 19:00"
                $decoded = json_decode($danhSachGio, true);
                if (is_array($decoded)) {
                    foreach ($decoded as $dItem) {
                        if (is_scalar($dItem)) $rawItems[] = (string) $dItem;
                    }
                } else {
                    foreach (explode(',', $danhSachGio) as $piece) {
                        $rawItems[] = trim($piece);
                    }
                }
            } elseif (is_array($danhSachGio) || is_object($danhSachGio)) {
                foreach ((array) $danhSachGio as $item) {
                    if (is_scalar($item)) {
                        $rawItems[] = (string) $item;
                    }
                }
            }
        }

        $hours = [];
        foreach ($rawItems as $raw) {
            $str = trim((string) $raw);
            if ($str === '') continue;

            // Trường hợp 1: Chuỗi chứa khoảng giờ (VD: "17:00 - 20:00", "17h đến 20h", "từ 17h tới 20h")
            if (preg_match('/(\d{1,2})(?:h|:)?(\d{2})?\s*(?:-|–|đến|tới|to)\s*(\d{1,2})(?:h|:)?(\d{2})?/iu', $str, $rangeMatches)) {
                $hStart = (int) $rangeMatches[1];
                $mStart = !empty($rangeMatches[2]) ? str_pad($rangeMatches[2], 2, '0', STR_PAD_LEFT) : '00';
                $hEnd = (int) $rangeMatches[3];
                $mEnd = !empty($rangeMatches[4]) ? str_pad($rangeMatches[4], 2, '0', STR_PAD_LEFT) : '00';

                if ($mStart !== '00' || $mEnd !== '00') {
                    return ['has_odd_minute' => true, 'invalid_token' => $str, 'hours' => []];
                }

                if ($hStart < $hEnd) {
                    // Ví dụ "từ 17h đến 20h" -> lấy các ca bắt đầu lúc 17h (17-18), 18h (18-19), 19h (19-20)
                    $limit = $isRangeInclusive ? $hEnd : ($hEnd - 1);
                    for ($h = $hStart; $h <= $limit; $h++) {
                        $hours[] = $h;
                    }
                } else {
                    $hours[] = $hStart;
                }
                continue;
            }

            // Trường hợp 2: Giờ đơn lẻ (VD: "17", "17h", "17:00", "17:00:00", "17h30")
            if (preg_match('/(\d{1,2})(?:h|:)?(\d{2})?/i', $str, $matches)) {
                $hour = (int) $matches[1];
                $minute = !empty($matches[2]) ? str_pad($matches[2], 2, '0', STR_PAD_LEFT) : '00';

                if ($minute !== '00') {
                    return ['has_odd_minute' => true, 'invalid_token' => $str, 'hours' => []];
                }
                $hours[] = $hour;
            }
        }

        $hours = array_values(array_unique($hours));
        sort($hours);

        // Nếu AI gửi ["17:00", "20:00"] cho câu "từ 17h đến 20h", tự động lấp đầy các giờ ở giữa [17, 18, 19]
        if ($fillGapBetweenTwoHours && count($hours) >= 2) {
            $minH = min($hours);
            $maxH = max($hours);
            if ($maxH - $minH <= 8) {
                if (count($hours) === 2 && ($maxH - $minH) > 1) {
                    $hours = range($minH, $maxH - 1);
                } else {
                    $hours = range($minH, $maxH);
                }
            }
        }

        return ['has_odd_minute' => false, 'invalid_token' => null, 'hours' => $hours];
    }

    public function layDanhSachPhienChat(Request $request)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()?->MaNguoiDung);

        if (!$user) {
            return response()->json(['success' => false, 'message' => 'Lỗi xác thực!'], 401);
        }

        $danhSach = PhienChat::where('MaNguoiDung', $user->MaNguoiDung)
            ->orderBy('NgayCapNhat', 'desc')
            ->get();

        return response()->json([
            'success' => true,
            'data'    => $danhSach
        ]);
    }

    public function doiTenPhienChat(Request $request, $id)
    {
        $request->validate([
            'tieu_de' => 'required|string|max:255'
        ]);

        $user = NguoiDung::find(Auth::id() ?? $request->user()?->MaNguoiDung);
        $phienChat = PhienChat::where('MaPhienChat', $id)->where('MaNguoiDung', $user->MaNguoiDung)->first();

        if (!$phienChat) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy phiên chat!'], 404);
        }

        $phienChat->timestamps = false;
        $phienChat->TieuDe = $request->tieu_de;
        $phienChat->save();

        return response()->json(['success' => true, 'message' => 'Đổi tên phiên chat thành công!']);
    }

    public function xoaPhienChat(Request $request, $id)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()?->MaNguoiDung);
        $phienChat = PhienChat::where('MaPhienChat', $id)->where('MaNguoiDung', $user->MaNguoiDung)->first();

        if (!$phienChat) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy phiên chat!'], 404);
        }

        $phienChat->delete();

        return response()->json(['success' => true, 'message' => 'Đã xóa phiên chat!']);
    }

    public function layChiTietPhienChat(Request $request, $id)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()?->MaNguoiDung);
        $phienChat = PhienChat::where('MaPhienChat', $id)->where('MaNguoiDung', $user->MaNguoiDung)->first();

        if (!$phienChat) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy phiên chat!'], 404);
        }

        $tinNhans = TinNhan::where('MaPhienChat', $phienChat->MaPhienChat)
            ->orderBy('NgayTao', 'asc')
            ->get();

        return response()->json([
            'success'    => true,
            'phien_chat' => $phienChat,
            'data'       => $tinNhans
        ]);
    }

    // =========================================================================
    // CÁC HÀM TOOL PHỤC VỤ KHÁCH HÀNG (CHUẨN HÓA THEO 20 BẢNG MỚI)
    // =========================================================================

    private function thucHienTraCuuGiaTien($tenCumSan = null, $tenLoaiSan = null, $gioDa = null, $danhSachGio = [])
    {
        $parsed = $this->parseRequestedHoursInput($gioDa, $danhSachGio, false);
        if ($parsed['has_odd_minute']) {
            return [
                'trang_thai' => 'loi_gio_le',
                'thong_bao'  => "Hệ thống chỉ có các khung giờ chẵn theo từng tiếng (VD: 17:00 - 18:00, 18:00 - 19:00), không có khung giờ lẻ như {$parsed['invalid_token']}."
            ];
        }

        $buildBaseQuery = function () use ($tenCumSan, $tenLoaiSan) {
            $q = GiaTien::query()
                ->join('CumSan', 'GiaTien.MaCumSan', '=', 'CumSan.MaCumSan')
                ->join('LoaiSan', 'GiaTien.MaLoaiSan', '=', 'LoaiSan.MaLoaiSan')
                ->join('KhungGio', 'GiaTien.MaKhungGio', '=', 'KhungGio.MaKhungGio')
                ->where('CumSan.TrangThai', 'HoatDong')
                ->where('GiaTien.SoTien', '>', 0);

            if (!empty($tenCumSan)) {
                $cleanCum = $this->cleanClusterKeyword($tenCumSan);
                $q->where('CumSan.TenCumSan', 'LIKE', '%' . $cleanCum . '%');
            }

            if (!empty($tenLoaiSan)) {
                if (preg_match('/(\d+)/', (string) $tenLoaiSan, $mLoai)) {
                    $q->where('LoaiSan.TenLoaiSan', 'LIKE', '%' . $mLoai[1] . '%');
                } else {
                    $q->where('LoaiSan.TenLoaiSan', 'LIKE', '%' . trim((string) $tenLoaiSan) . '%');
                }
            }

            return $q;
        };

        $query = $buildBaseQuery();

        // Lọc bằng HOUR() trực tiếp trong MySQL để không bao giờ bị lệch định dạng chuỗi TIME
        if (!empty($parsed['hours'])) {
            $hoursList = array_map('intval', $parsed['hours']);
            $placeholders = implode(',', array_fill(0, count($hoursList), '?'));
            $query->whereRaw("HOUR(KhungGio.GioBatDau) IN ({$placeholders})", $hoursList);
        }

        $danhSachGia = $query->select([
            'CumSan.TenCumSan',
            'LoaiSan.TenLoaiSan',
            'KhungGio.GioBatDau',
            'KhungGio.GioKetThuc',
            'GiaTien.SoTien'
        ])
        ->orderBy('CumSan.TenCumSan')
        ->orderBy('LoaiSan.TenLoaiSan')
        ->orderBy('KhungGio.GioBatDau')
        ->get();

        // FALLBACK THÔNG MINH: Nếu Gemini truyền tham số giờ bị lệch khiến lọc rỗng,
        // tự động lấy toàn bộ bảng giá của cụm sân + loại sân đó để Gemini nhìn thấy và trích xuất đúng giờ khách hỏi!
        if ($danhSachGia->isEmpty() && !empty($parsed['hours'])) {
            $danhSachGia = $buildBaseQuery()->select([
                'CumSan.TenCumSan',
                'LoaiSan.TenLoaiSan',
                'KhungGio.GioBatDau',
                'KhungGio.GioKetThuc',
                'GiaTien.SoTien'
            ])
            ->orderBy('CumSan.TenCumSan')
            ->orderBy('LoaiSan.TenLoaiSan')
            ->orderBy('KhungGio.GioBatDau')
            ->get();
        }

        if ($danhSachGia->isEmpty()) {
            return [
                'trang_thai' => 'khong_tim_thay',
                'thong_bao'  => 'Không tìm thấy thông tin bảng giá phù hợp với yêu cầu.'
            ];
        }

        return [
            'trang_thai'      => 'thanh_cong',
            'tong_so_ket_qua' => $danhSachGia->count(),
            'luu_y_thue'      => 'Đơn giá dưới đây là giá thuê sân gốc (chưa bao gồm thuế VAT 8% trên hóa đơn và chưa trừ mã khuyến mãi nếu có).',
            'du_lieu'         => $danhSachGia->map(function ($item) {
                return [
                    'cum_san'   => $item->TenCumSan,
                    'loai_san'  => $item->TenLoaiSan,
                    'khung_gio' => substr($item->GioBatDau, 0, 5) . ' - ' . substr($item->GioKetThuc, 0, 5),
                    'gia_tien'  => number_format($item->SoTien, 0, ',', '.') . ' VNĐ'
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuDanhSachCumSan()
    {
        $danhSach = CumSan::where('CumSan.TrangThai', 'HoatDong')
            ->join('Phuong', 'CumSan.MaPhuong', '=', 'Phuong.MaPhuong')
            ->get([
                'CumSan.MaCumSan',
                'CumSan.TenCumSan',
                'CumSan.DiaChi',
                'CumSan.GioMoCua',
                'CumSan.GioDongCua',
                'Phuong.TenPhuong'
            ]);

        if ($danhSach->isEmpty()) {
            return [
                'trang_thai' => 'khong_tim_thay',
                'thong_bao'  => 'Hiện tại chưa có cụm sân nào hoạt động trên hệ thống.'
            ];
        }

        return [
            'trang_thai'      => 'thanh_cong',
            'tong_so_cum_san' => $danhSach->count(),
            'du_lieu'         => $danhSach->map(function ($item) {
                $ratingQuery = DanhGia::join('DatSan', 'DanhGia.MaDatSan', '=', 'DatSan.MaDatSan')
                    ->join('SanBong', 'DatSan.MaSanBong', '=', 'SanBong.MaSanBong')
                    ->where('SanBong.MaCumSan', $item->MaCumSan);
                $soDanhGia = (clone $ratingQuery)->count();
                $diemTB = $soDanhGia > 0 ? round((clone $ratingQuery)->avg('DanhGia.SoSao'), 1) : 0;

                return [
                    'ma_cum_san'          => $item->MaCumSan,
                    'ten_cum_san'         => $item->TenCumSan,
                    'dia_chi'             => $item->DiaChi . ', ' . $item->TenPhuong,
                    'khu_vuc'             => $item->TenPhuong,
                    'thoi_gian_hoat_dong' => substr($item->GioMoCua, 0, 5) . ' đến ' . substr($item->GioDongCua, 0, 5),
                    'danh_gia'            => $soDanhGia > 0 ? "{$diemTB}/5.0 sao ({$soDanhGia} lượt đánh giá)" : 'Chưa có đánh giá'
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuChiTietCumSan($tenCumSan)
    {
        if (empty($tenCumSan)) {
            return [
                'trang_thai' => 'loi',
                'thong_bao'  => 'Vui lòng cung cấp tên cụm sân để tra cứu.'
            ];
        }

        $cleanCum = $this->cleanClusterKeyword($tenCumSan);

        $danhSach = SanBong::query()
            ->join('CumSan', 'SanBong.MaCumSan', '=', 'CumSan.MaCumSan')
            ->join('LoaiSan', 'SanBong.MaLoaiSan', '=', 'LoaiSan.MaLoaiSan')
            ->where('CumSan.TenCumSan', 'LIKE', '%' . ($cleanCum ?: trim($tenCumSan)) . '%')
            ->where('CumSan.TrangThai', 'HoatDong')
            ->select([
                'CumSan.MaCumSan',
                'CumSan.TenCumSan',
                'CumSan.DiaChi',
                'CumSan.GioMoCua',
                'CumSan.GioDongCua',
                'SanBong.MaSanBong',
                'SanBong.TenSan',
                'SanBong.DienTich',
                'SanBong.KichThuoc',
                'SanBong.MoTa',
                'LoaiSan.TenLoaiSan',
                'SanBong.TrangThai'
            ])
            ->orderBy('LoaiSan.TenLoaiSan')
            ->orderBy('SanBong.TenSan')
            ->get();

        if ($danhSach->isEmpty()) {
            return [
                'trang_thai' => 'khong_tim_thay',
                'thong_bao'  => "Không tìm thấy cụm sân '{$tenCumSan}' hoặc cụm sân này đang bảo trì / chưa có sân con."
            ];
        }

        $thongTinCumSan = $danhSach->first();

        return [
            'trang_thai'          => 'thanh_cong',
            'cum_san'             => $thongTinCumSan->TenCumSan,
            'dia_chi'             => $thongTinCumSan->DiaChi,
            'khung_gio_hoat_dong' => substr($thongTinCumSan->GioMoCua, 0, 5) . ' đến ' . substr($thongTinCumSan->GioDongCua, 0, 5),
            'tong_so_san_con'     => $danhSach->count(),
            'danh_sach_san_con'   => $danhSach->map(function ($item) {
                return [
                    'ten_san'    => $item->TenSan,
                    'loai_san'   => $item->TenLoaiSan,
                    'kich_thuoc' => $item->KichThuoc ?? 'Tiêu chuẩn',
                    'dien_tich'  => $item->DienTich ? (number_format($item->DienTich, 0) . ' m²') : null,
                    'mo_ta'      => $item->MoTa,
                    'trang_thai' => $item->TrangThai === 'HoatDong' ? 'Đang hoạt động' : 'Đang bảo trì'
                ];
            })->toArray()
        ];
    }

    private function thucHienKiemTraLichTrong($tenCumSan = null, $tenSanBong = null, $ngayDa = '', $danhSachGio = [], $gioDa = null, $tenLoaiSan = null, $tenPhuong = null)
    {
        if (empty($ngayDa)) {
            return [
                'trang_thai' => 'loi',
                'thong_bao'  => 'Cần cung cấp ngày đá (YYYY-MM-DD) để kiểm tra lịch trống.'
            ];
        }

        $parsed = $this->parseRequestedHoursInput($gioDa, $danhSachGio, false);
        if ($parsed['has_odd_minute']) {
            return [
                'trang_thai' => 'loi_khung_gio_le',
                'thong_bao'  => "Hệ thống chỉ hỗ trợ các khung giờ chẵn từng tiếng (VD: 17:00 - 18:00, 18:00 - 19:00). Không có khung giờ lẻ như {$parsed['invalid_token']} hoặc đặt 1.5 tiếng."
            ];
        }

        // Bỏ qua nếu AI truyền chung chung "Đà Nẵng" vào ten_cum_san
        $cleanCum = $this->cleanClusterKeyword($tenCumSan);
        if (preg_match('/^(đà\s*nẵng|da\s*nang|toàn\s*hệ\s*thống|tất\s*cả)$/iu', $cleanCum)) {
            $cleanCum = '';
        }

        $cleanPhuong = '';
        if (!empty($tenPhuong)) {
            $cleanPhuong = trim(preg_replace('/^(phường|xã|quận|khu\s+vực)\s+/iu', '', trim($tenPhuong)));
        }

        if (!empty($tenSanBong)) {
            $trimSan = trim((string) $tenSanBong);
            if (preg_match('/^(?:loại\s*)?sân\s*(5|7|11)(?:\s*người)?$/iu', $trimSan, $mLoaiFromSan)) {
                if (empty($tenLoaiSan)) $tenLoaiSan = $mLoaiFromSan[1];
                $tenSanBong = null;
            } elseif (preg_match('/(nào\s*cũng\s*được|tất\s*cả|bất\s*kỳ|sân\s*nào)/iu', $trimSan)) {
                $tenSanBong = null;
            }
        }

        $query = SanBong::join('CumSan', 'SanBong.MaCumSan', '=', 'CumSan.MaCumSan')
            ->join('Phuong', 'CumSan.MaPhuong', '=', 'Phuong.MaPhuong')
            ->join('LoaiSan', 'SanBong.MaLoaiSan', '=', 'LoaiSan.MaLoaiSan')
            ->where('CumSan.TrangThai', 'HoatDong')
            ->where('SanBong.TrangThai', 'HoatDong')
            ->select(
                'SanBong.MaSanBong',
                'SanBong.MaLoaiSan',
                'SanBong.TenSan',
                'LoaiSan.TenLoaiSan',
                'CumSan.MaCumSan',
                'CumSan.TenCumSan',
                'CumSan.DiaChi',
                'CumSan.GioMoCua',
                'CumSan.GioDongCua',
                'Phuong.TenPhuong'
            )
            ->orderBy('CumSan.TenCumSan', 'asc')
            ->orderBy('LoaiSan.TenLoaiSan', 'asc')
            ->orderBy('SanBong.TenSan', 'asc');

        if ($cleanCum !== '') {
            $query->where('CumSan.TenCumSan', 'LIKE', '%' . $cleanCum . '%');
        }

        if ($cleanPhuong !== '') {
            $query->where(function ($q) use ($cleanPhuong) {
                $q->where('Phuong.TenPhuong', 'LIKE', '%' . $cleanPhuong . '%')
                  ->orWhere('CumSan.DiaChi', 'LIKE', '%' . $cleanPhuong . '%');
            });
        }

        if (!empty($tenLoaiSan)) {
            if (preg_match('/(\d+)/', (string) $tenLoaiSan, $mLoai)) {
                $query->where('LoaiSan.TenLoaiSan', 'LIKE', '%' . $mLoai[1] . '%');
            } else {
                $query->where('LoaiSan.TenLoaiSan', 'LIKE', '%' . trim((string) $tenLoaiSan) . '%');
            }
        }

        if (!empty($tenSanBong)) {
            $query->where('SanBong.TenSan', 'LIKE', '%' . trim((string) $tenSanBong) . '%');
        }

        $danhSachSan = $query->get();

        if ($danhSachSan->isEmpty()) {
            return [
                'trang_thai' => 'khong_tim_thay_san',
                'thong_bao'  => 'Không tìm thấy sân bóng nào phù hợp với khu vực / cụm sân / loại sân bạn yêu cầu.'
            ];
        }

        $ngayDaFormat = date('Y-m-d', strtotime($ngayDa));
        $ngayHienThi = date('d/m/Y', strtotime($ngayDaFormat));
        $requestedHours = $parsed['hours'];

        $maCumSanIds = $danhSachSan->pluck('MaCumSan')->unique()->toArray();
        $maSanIds = $danhSachSan->pluck('MaSanBong')->toArray();

        // Nạp bảng giá của tất cả cụm sân liên quan
        $bangGiaRows = GiaTien::whereIn('MaCumSan', $maCumSanIds)
            ->where('SoTien', '>', 0)
            ->get(['MaCumSan', 'MaLoaiSan', 'MaKhungGio', 'SoTien']);

        $bangGiaMapAll = [];
        foreach ($bangGiaRows as $row) {
            $bangGiaMapAll[$row->MaCumSan][$row->MaLoaiSan][$row->MaKhungGio] = $row->SoTien;
        }

        $danhSachKhungGio = KhungGio::orderBy('GioBatDau', 'asc')->get();

        $daDatRows = DatSan::whereIn('MaSanBong', $maSanIds)
            ->where('NgayDa', $ngayDaFormat)
            ->where('TrangThai', '!=', 'DaHuy')
            ->get(['MaSanBong', 'MaKhungGio']);

        $daDatTheoSan = [];
        foreach ($daDatRows as $r) {
            $daDatTheoSan[$r->MaSanBong][] = $r->MaKhungGio;
        }

        $isMultiCluster = count($maCumSanIds) > 1;
        $ketQuaTheoCum = [];

        foreach ($danhSachSan->groupBy('MaCumSan') as $maCS => $sansTrongCum) {
            $first = $sansTrongCum->first();
            $dsSanOutput = [];

            foreach ($sansTrongCum as $sanBong) {
                $bangGiaMap = $bangGiaMapAll[$maCS][$sanBong->MaLoaiSan] ?? [];
                $daDatKhungGioIds = $daDatTheoSan[$sanBong->MaSanBong] ?? [];
                $ketQuaLich = [];

                foreach ($danhSachKhungGio as $kg) {
                    if (!$this->isSlotWithinOperatingHours($kg->GioBatDau, $kg->GioKetThuc, $sanBong->GioMoCua, $sanBong->GioDongCua)) {
                        continue;
                    }
                    if (!isset($bangGiaMap[$kg->MaKhungGio])) {
                        continue;
                    }
                    if (!empty($requestedHours)) {
                        $hourKg = (int) date('H', strtotime($kg->GioBatDau));
                        if (!in_array($hourKg, $requestedHours)) continue;
                    }

                    $gioStr = substr($kg->GioBatDau, 0, 5) . ' - ' . substr($kg->GioKetThuc, 0, 5);
                    $giaStr = number_format($bangGiaMap[$kg->MaKhungGio], 0, ',', '.') . 'đ';
                    $isBooked = in_array($kg->MaKhungGio, $daDatKhungGioIds);
                    $isPast = strtotime($ngayDaFormat . ' ' . $kg->GioBatDau) <= time();

                    // Khi quét nhiều cụm sân mà khách không chọn giờ cụ thể -> chỉ liệt kê các giờ CÒN TRỐNG để tránh quá dài
                    if ($isMultiCluster && empty($requestedHours) && ($isPast || $isBooked)) {
                        continue;
                    }

                    if ($isPast) {
                        $ketQuaLich[$gioStr] = 'Đã qua giờ';
                    } elseif ($isBooked) {
                        $ketQuaLich[$gioStr] = 'Đã có người đặt';
                    } else {
                        $ketQuaLich[$gioStr] = "CÒN TRỐNG ({$giaStr})";
                    }
                }

                if (!empty($ketQuaLich)) {
                    $dsSanOutput[] = [
                        'ten_san'       => $sanBong->TenSan,
                        'loai_san'      => $sanBong->TenLoaiSan,
                        'chi_tiet_lich' => $ketQuaLich
                    ];
                }
            }

            if (!empty($dsSanOutput)) {
                $ketQuaTheoCum[] = [
                    'cum_san'      => $first->TenCumSan,
                    'khu_vuc'      => $first->TenPhuong,
                    'dia_chi'      => $first->DiaChi,
                    'gio_hoat_dong'=> substr($first->GioMoCua, 0, 5) . ' - ' . substr($first->GioDongCua, 0, 5),
                    'danh_sach_san'=> $dsSanOutput
                ];
            }
        }

        if (empty($ketQuaTheoCum)) {
            return [
                'trang_thai' => 'khong_con_lich',
                'thong_bao'  => "Không tìm thấy khung giờ trống phù hợp vào ngày {$ngayHienThi}."
            ];
        }

        return [
            'trang_thai'             => 'thanh_cong',
            'ngay_kiem_tra'          => $ngayHienThi,
            'tong_so_cum_san_tim_thay'=> count($ketQuaTheoCum),
            'ket_qua_theo_cum_san'   => $ketQuaTheoCum,
            'goi_y_phan_hoi_cho_bot' => 'Trình bày rõ theo từng Cụm sân (kèm Phường/Địa chỉ), tên sân, loại sân, giờ trống và giá tiền để khách dễ chọn đặt.'
        ];
    }

    private function thucHienTraCuuKhuyenMaiKhaDung($maNguoiDung)
    {
        $now = now();

        $khuyenMais = KhuyenMai::with(['nguoiDung.cumSan'])
            ->where('TrangThai', 'DangApDung')
            ->where('NgayBatDau', '<=', $now)
            ->where('NgayKetThuc', '>=', $now)
            ->whereColumn('SoLuongDaDung', '<', 'SoLuong')
            ->where(function ($q) use ($maNguoiDung) {
                $q->whereNull('MaNguoiDung')
                  ->orWhere('MaNguoiDung', $maNguoiDung)
                  ->orWhereHas('nguoiDung', function ($sub) {
                      $sub->where('VaiTro', 'QuanLySan');
                  });
            })
            ->orderBy('GiaTri', 'desc')
            ->get();

        if ($khuyenMais->isEmpty()) {
            return [
                'trang_thai' => 'trong',
                'thong_bao'  => 'Hiện tại hệ thống chưa có mã khuyến mãi nào đang mở.'
            ];
        }

        return [
            'trang_thai'         => 'thanh_cong',
            'tong_so_khuyen_mai' => $khuyenMais->count(),
            'danh_sach_voucher'  => $khuyenMais->map(function ($km) {
                $phamVi = 'Toàn hệ thống (Áp dụng cho mọi cụm sân)';
                if ($km->MaNguoiDung) {
                    if ($km->nguoiDung && $km->nguoiDung->VaiTro === 'QuanLySan') {
                        $tenCS = $km->nguoiDung->cumSan->TenCumSan ?? ('Cụm sân #' . $km->nguoiDung->MaCumSan);
                        $phamVi = "Áp dụng riêng tại {$tenCS}";
                    } else {
                        $phamVi = "Mã tặng riêng cá nhân bạn";
                    }
                }

                $mucGiam = $km->LoaiKhuyenMai === 'PhanTram'
                    ? "Giảm {$km->GiaTri}% (Tối đa " . number_format($km->GiaTriToiDa, 0, ',', '.') . " VNĐ)"
                    : "Giảm trực tiếp " . number_format($km->GiaTri, 0, ',', '.') . " VNĐ";

                return [
                    'ma_voucher'     => $km->MaKhuyenMai,
                    'ten_khuyen_mai' => $km->TenKhuyenMai,
                    'muc_giam'       => $mucGiam,
                    'don_toi_thieu'  => number_format($km->GiaTriHoaDonToiThieu, 0, ',', '.') . ' VNĐ',
                    'pham_vi'        => $phamVi,
                    'so_luong_con'   => ($km->SoLuong - $km->SoLuongDaDung) . '/' . $km->SoLuong,
                    'han_su_dung'    => date('d/m/Y', strtotime($km->NgayKetThuc))
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuDanhGiaCumSan($tenCumSan)
    {
        $cleanCum = $this->cleanClusterKeyword($tenCumSan);

        $cumSan = CumSan::where('TenCumSan', 'LIKE', '%' . ($cleanCum ?: trim($tenCumSan)) . '%')
            ->where('TrangThai', 'HoatDong')
            ->first();

        if (!$cumSan) {
            return [
                'trang_thai' => 'khong_tim_thay',
                'thong_bao'  => "Không tìm thấy cụm sân '{$tenCumSan}'."
            ];
        }

        $danhGias = DanhGia::join('DatSan', 'DanhGia.MaDatSan', '=', 'DatSan.MaDatSan')
            ->join('SanBong', 'DatSan.MaSanBong', '=', 'SanBong.MaSanBong')
            ->leftJoin('NguoiDung', 'DanhGia.MaNguoiDung', '=', 'NguoiDung.MaNguoiDung')
            ->where('SanBong.MaCumSan', $cumSan->MaCumSan)
            ->orderBy('DanhGia.NgayTao', 'desc')
            ->select([
                'DanhGia.SoSao',
                'DanhGia.NoiDung',
                'DanhGia.NgayTao',
                'SanBong.TenSan',
                'NguoiDung.HoTen'
            ])
            ->get();

        if ($danhGias->isEmpty()) {
            return [
                'trang_thai'  => 'chua_co_danh_gia',
                'ten_cum_san' => $cumSan->TenCumSan,
                'thong_bao'   => "Cụm sân {$cumSan->TenCumSan} hiện chưa có đánh giá nào từ khách hàng."
            ];
        }

        $trungBinh = round($danhGias->avg('SoSao'), 1);

        return [
            'trang_thai'        => 'thanh_cong',
            'ten_cum_san'       => $cumSan->TenCumSan,
            'diem_trung_binh'   => "{$trungBinh}/5.0 sao",
            'tong_luot_danh_gia'=> $danhGias->count(),
            'nhan_xet_gan_day'  => $danhGias->take(5)->map(function ($dg) {
                return [
                    'khach_hang' => $dg->HoTen ? (mb_substr($dg->HoTen, 0, 1) . '***') : 'Khách hàng',
                    'san_bong'   => $dg->TenSan,
                    'so_sao'     => $dg->SoSao . ' sao',
                    'noi_dung'   => $dg->NoiDung ?: '(Đánh giá sao không kèm lời bình)',
                    'ngay'       => date('d/m/Y', strtotime($dg->NgayTao))
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuLichSuDatSan($maNguoiDung, $trangThai = 'SapToi', $tuNgay = null, $denNgay = null)
    {
        $homNay = date('Y-m-d');

        $query = DatSan::where('DatSan.MaNguoiDung', $maNguoiDung)
            ->join('SanBong', 'DatSan.MaSanBong', '=', 'SanBong.MaSanBong')
            ->join('CumSan', 'SanBong.MaCumSan', '=', 'CumSan.MaCumSan')
            ->join('KhungGio', 'DatSan.MaKhungGio', '=', 'KhungGio.MaKhungGio')
            ->leftJoin('GiaiDau', 'DatSan.MaGiaiDau', '=', 'GiaiDau.MaGiaiDau')
            ->leftJoin('ChiTietHoaDon', 'DatSan.MaDatSan', '=', 'ChiTietHoaDon.MaDatSan')
            ->select([
                'DatSan.MaDatSan',
                'ChiTietHoaDon.MaHoaDonDatSan',
                'CumSan.TenCumSan',
                'SanBong.TenSan',
                'KhungGio.GioBatDau',
                'KhungGio.GioKetThuc',
                'DatSan.NgayDa',
                'DatSan.TongTien',
                'DatSan.TienCoc',
                'DatSan.TrangThai',
                'DatSan.MaGiaiDau',
                'GiaiDau.TenGiaiDau'
            ]);

        if ($trangThai === 'SapToi') {
            $query->where('DatSan.NgayDa', '>=', $homNay)
                  ->where('DatSan.TrangThai', 'DaCoc')
                  ->orderBy('DatSan.NgayDa', 'asc')
                  ->orderBy('KhungGio.GioBatDau', 'asc');
        } else {
            if (in_array($trangThai, ['DaCoc', 'HoanThanh', 'DaHuy', 'KhongDen'])) {
                $query->where('DatSan.TrangThai', $trangThai);
            }
            if (!empty($tuNgay)) {
                $query->whereDate('DatSan.NgayDa', '>=', date('Y-m-d', strtotime($tuNgay)));
            }
            if (!empty($denNgay)) {
                $query->whereDate('DatSan.NgayDa', '<=', date('Y-m-d', strtotime($denNgay)));
            }
            $query->orderBy('DatSan.NgayDa', 'desc')
                  ->orderBy('KhungGio.GioBatDau', 'desc');
        }

        $danhSach = $query->limit(15)->get();

        if ($danhSach->isEmpty()) {
            return [
                'trang_thai' => 'trong',
                'thong_bao'  => 'Không tìm thấy lịch đặt sân nào phù hợp với điều kiện tra cứu của bạn.'
            ];
        }

        $statusMap = [
            'DaCoc'     => 'Đã đặt cọc (Chờ thi đấu)',
            'HoanThanh' => 'Đã hoàn thành',
            'DaHuy'     => 'Đã hủy',
            'KhongDen'  => 'Không đến'
        ];

        return [
            'trang_thai'      => 'thanh_cong',
            'tong_so_ket_qua' => $danhSach->count(),
            'du_lieu'         => $danhSach->map(function ($item) use ($statusMap) {
                $maVe = $item->MaGiaiDau ? "#GD-{$item->MaGiaiDau}" : "#PT-{$item->MaDatSan}";
                $loaiHinhDa = is_null($item->MaGiaiDau)
                    ? 'Đá phong trào'
                    : 'Đá giải (' . $item->TenGiaiDau . ')';

                return [
                    'ma_ve'       => $maVe,
                    'ma_hoa_don'  => $item->MaHoaDonDatSan ? "#{$item->MaHoaDonDatSan}" : 'Chưa gán',
                    'cum_san'     => $item->TenCumSan,
                    'san_bong'    => $item->TenSan,
                    'ngay_da'     => date('d/m/Y', strtotime($item->NgayDa)),
                    'khung_gio'   => substr($item->GioBatDau, 0, 5) . ' - ' . substr($item->GioKetThuc, 0, 5),
                    'loai_hinh'   => $loaiHinhDa,
                    'don_gia_san' => number_format($item->TongTien, 0, ',', '.') . ' VNĐ',
                    'tien_da_coc' => number_format($item->TienCoc, 0, ',', '.') . ' VNĐ',
                    'trang_thai'  => $statusMap[$item->TrangThai] ?? $item->TrangThai
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuLichSuGiaoDich(NguoiDung $user)
    {
        $giaoDich = GiaoDich::where('MaNguoiDung', $user->MaNguoiDung)
            ->orderBy('NgayTao', 'desc')
            ->limit(5)
            ->get(['MaGiaoDich', 'LoaiGiaoDich', 'DongTien', 'SoTien', 'SoDuSau', 'NoiDung', 'NgayTao']);

        $soDuHienTai = number_format($user->SoDuVi ?? 0, 0, ',', '.') . ' VNĐ';

        if ($giaoDich->isEmpty()) {
            return [
                'trang_thai'        => 'thanh_cong',
                'so_du_vi_hien_tai' => $soDuHienTai,
                'thong_bao'         => "Số dư ví hiện tại của bạn là {$soDuHienTai}. Bạn chưa có lịch sử giao dịch nào."
            ];
        }

        return [
            'trang_thai'                  => 'thanh_cong',
            'so_du_vi_hien_tai'           => $soDuHienTai,
            'danh_sach_giao_dich_gan_day' => $giaoDich->map(function ($item) {
                $dau = $item->DongTien === 'Cong' ? '+' : '-';
                return [
                    'ma_giao_dich'   => '#' . $item->MaGiaoDich,
                    'loai_giao_dich' => $item->LoaiGiaoDich,
                    'bien_dong'      => $dau . number_format($item->SoTien, 0, ',', '.') . ' VNĐ',
                    'so_du_sau_gd'   => number_format($item->SoDuSau, 0, ',', '.') . ' VNĐ',
                    'noi_dung'       => $item->NoiDung,
                    'thoi_gian'      => date('d/m/Y H:i', strtotime($item->NgayTao))
                ];
            })->toArray()
        ];
    }

    private function thucHienTraCuuGiaiDauCaNhan($maNguoiDung)
    {
        $giaiDaus = GiaiDau::with('cumSan')
            ->withCount(['datSans as so_tran_da_dat' => function ($q) {
                $q->where('TrangThai', '!=', 'DaHuy');
            }])
            ->where('MaNguoiDung', $maNguoiDung)
            ->orderBy('NgayTao', 'desc')
            ->limit(10)
            ->get();

        if ($giaiDaus->isEmpty()) {
            return [
                'trang_thai' => 'trong',
                'thong_bao'  => 'Bạn hiện chưa gửi yêu cầu tạo giải đấu nào trên hệ thống.'
            ];
        }

        return [
            'trang_thai'        => 'thanh_cong',
            'tong_so_giai_dau'  => $giaiDaus->count(),
            'danh_sach_giai_dau'=> $giaiDaus->map(function ($item) {
                $soTran = (int) ($item->so_tran_da_dat ?? 0);
                $trangThaiText = match ($item->TrangThai) {
                    'ChoDuyet'  => 'Đang chờ Quản lý sân phê duyệt',
                    'DaDuyet'   => 'Đã duyệt (Bạn cần chọn khung giờ đặt sân trong vòng 3 ngày kể từ lúc duyệt)',
                    'HetHan'    => $soTran > 0 ? "Đã chốt lịch sân ({$soTran} trận)" : 'Hết hạn (Quá 3 ngày không đặt sân)',
                    'HoanThanh' => "Đã hoàn thành ({$soTran} trận)",
                    'TuChoi'    => 'Bị từ chối' . ($item->LyDoHuy ? " (Lý do: {$item->LyDoHuy})" : ''),
                    'DaHuy'     => 'Đã hủy',
                    default     => $item->TrangThai
                };

                return [
                    'ma_giai_dau' => '#GD-' . $item->MaGiaiDau,
                    'ten_giai'    => $item->TenGiaiDau,
                    'cum_san'     => $item->cumSan->TenCumSan ?? 'N/A',
                    'thoi_gian'   => date('d/m/Y', strtotime($item->NgayBatDau)) . ' đến ' . date('d/m/Y', strtotime($item->NgayKetThuc)),
                    'trang_thai'  => $trangThaiText,
                    'ghi_chu'     => $item->NoiDung ?? 'Không có'
                ];
            })->toArray()
        ];
    }

    private function thucHienThemVaoGioHang($tenCumSan, $tenSanBong, $ngayDa, $danhSachGio, $gioHang)
    {
        if (!$tenCumSan || !$tenSanBong || !$ngayDa || empty($danhSachGio)) {
            return ['gemini_text' => ['trang_thai' => 'loi', 'thong_bao' => 'Cần cung cấp đủ tên cụm sân, tên sân, ngày và giờ bắt đầu.']];
        }

        $parsed = $this->parseRequestedHoursInput(null, $danhSachGio, false);
        if ($parsed['has_odd_minute']) {
            return [
                'gemini_text' => [
                    'trang_thai' => 'loi_gio_le',
                    'thong_bao'  => "Giờ {$parsed['invalid_token']} bị từ chối vì hệ thống chỉ cho thuê khung giờ chẵn từng tiếng (VD: 17:00 - 18:00), không hỗ trợ giờ lẻ hay 1.5 tiếng."
                ]
            ];
        }

        $cleanCum = $this->cleanClusterKeyword($tenCumSan);

        $sanBong = SanBong::join('CumSan', 'SanBong.MaCumSan', '=', 'CumSan.MaCumSan')
            ->where('CumSan.TenCumSan', 'LIKE', '%' . ($cleanCum ?: trim($tenCumSan)) . '%')
            ->where('SanBong.TenSan', 'LIKE', '%' . trim($tenSanBong) . '%')
            ->where('CumSan.TrangThai', 'HoatDong')
            ->select('SanBong.*', 'CumSan.TenCumSan', 'CumSan.MaCumSan as CumSanID', 'CumSan.GioMoCua', 'CumSan.GioDongCua')
            ->first();

        if (!$sanBong || $sanBong->TrangThai === 'BaoTri') {
            return ['gemini_text' => ['trang_thai' => 'loi', 'thong_bao' => 'Sân bóng không tồn tại hoặc đang bảo trì.']];
        }

        $ngayDaFormat = date('Y-m-d', strtotime($ngayDa));
        $dateStr = date('d/m/Y', strtotime($ngayDa));

        // Kiểm tra phạm vi 7 ngày cho đặt sân phong trào qua Chatbot
        $todayYmd = date('Y-m-d');
        $maxYmd = date('Y-m-d', strtotime('+6 days'));
        if ($ngayDaFormat < $todayYmd || $ngayDaFormat > $maxYmd) {
            return [
                'gemini_text' => [
                    'trang_thai' => 'loi_ngay_dat',
                    'thong_bao'  => "Đặt sân phong trào chỉ áp dụng trong phạm vi 7 ngày kể từ hôm nay (" . date('d/m/Y') . " đến " . date('d/m/Y', strtotime('+6 days')) . ")."
                ]
            ];
        }

        $thongBaoKetQua = [];
        $newSlots = [];

        foreach ($parsed['hours'] as $hourInt) {
            $hour = str_pad($hourInt, 2, '0', STR_PAD_LEFT);
            $gioBatDau = "{$hour}:00:00";

            $khungGio = KhungGio::where('GioBatDau', $gioBatDau)->first();
            if (!$khungGio || !$this->isSlotWithinOperatingHours($khungGio->GioBatDau, $khungGio->GioKetThuc, $sanBong->GioMoCua, $sanBong->GioDongCua)) {
                $thongBaoKetQua[] = "Khung giờ {$hour}:00 nằm ngoài giờ hoạt động của cụm sân.";
                continue;
            }

            $giaTien = GiaTien::where('MaCumSan', $sanBong->CumSanID)
                ->where('MaLoaiSan', $sanBong->MaLoaiSan)
                ->where('MaKhungGio', $khungGio->MaKhungGio)
                ->first();
            if (!$giaTien || $giaTien->SoTien <= 0) {
                $thongBaoKetQua[] = "Khung giờ {$hour}:00 hiện đang ngừng kinh doanh.";
                continue;
            }

            $daDat = DatSan::where('MaSanBong', $sanBong->MaSanBong)
                ->where('MaKhungGio', $khungGio->MaKhungGio)
                ->where('NgayDa', $ngayDaFormat)
                ->where('TrangThai', '!=', 'DaHuy')
                ->first();
            if ($daDat) {
                $thongBaoKetQua[] = "Khung giờ {$hour}:00 đã có người đặt.";
                continue;
            }

            if (strtotime($ngayDaFormat . ' ' . $gioBatDau) <= time()) {
                $thongBaoKetQua[] = "Khung giờ {$hour}:00 đã qua giờ thi đấu.";
                continue;
            }

            $timeStr = substr($khungGio->GioBatDau, 0, 5) . ' - ' . substr($khungGio->GioKetThuc, 0, 5);
            $slotId = "{$sanBong->TenCumSan}-{$sanBong->TenSan}-{$dateStr}-{$timeStr}";

            $isAlreadyInCart = false;
            foreach ($gioHang as $item) {
                if (isset($item['id']) && $item['id'] === $slotId) {
                    $isAlreadyInCart = true;
                    break;
                }
            }

            if ($isAlreadyInCart) {
                $thongBaoKetQua[] = "Khung giờ {$timeStr} đã có sẵn trong giỏ hàng của bạn.";
            } else {
                $newSlots[] = [
                    'id'          => $slotId,
                    'clusterId'   => $sanBong->CumSanID,
                    'clusterName' => $sanBong->TenCumSan,
                    'pitchId'     => $sanBong->MaSanBong,
                    'pitchName'   => $sanBong->TenSan,
                    'date'        => $dateStr,
                    'time'        => $timeStr,
                    'price'       => $giaTien->SoTien
                ];
                $thongBaoKetQua[] = "Khung giờ {$timeStr} (Giá: " . number_format($giaTien->SoTien, 0, ',', '.') . "đ) hợp lệ.";
            }
        }

        if (empty($newSlots)) {
            return [
                'gemini_text' => [
                    'trang_thai' => 'khong_co_slot_moi',
                    'thong_bao'  => implode(" ", $thongBaoKetQua) . " Hãy thông báo rõ lý do cho khách hàng."
                ]
            ];
        }

        if (!empty($gioHang)) {
            return [
                'gemini_text' => [
                    'trang_thai' => 'can_xac_nhan',
                    'thong_bao'  => implode(" ", $thongBaoKetQua) . " Tuy nhiên, giỏ hàng của khách ĐANG CÓ SẴN sân khác. Hệ thống đã hiển thị 2 nút (Thêm mới / Thêm vào) trên màn hình chat. Hãy nhắc khách bấm chọn 1 trong 2 nút trên màn hình để xác nhận."
                ],
                'client_action' => [
                    'type'    => 'PROMPT_CART_CHOICE',
                    'payload' => $newSlots
                ]
            ];
        }

        return [
            'gemini_text' => [
                'trang_thai' => 'thanh_cong',
                'thong_bao'  => implode(" ", $thongBaoKetQua) . " Đã tự động thêm vào giỏ hàng thành công. Hãy báo khách bấm nút 'Tiến hành đặt sân' ở thanh giỏ hàng phía dưới để áp mã giảm giá (nếu có) và thanh toán cọc."
            ],
            'client_action' => [
                'type'    => 'ADD_TO_CART',
                'payload' => $newSlots
            ]
        ];
    }

    // MỤC 2: DỰ BÁO THỜI TIẾT 7 NGÀY TỚI (OPEN-METEO THEO TỌA ĐỘ CỤM SÂN / ĐÀ NẴNG)
    private function thucHienTraCuuThoiTiet7Ngay($tenCumSan = null, $ngayDa = null, $gioDa = null)
    {
        $lat = 16.0544;
        $lon = 108.2022;
        $tenDiaDiem = 'TP. Đà Nẵng';

        if (!empty($tenCumSan)) {
            $cleanCum = $this->cleanClusterKeyword($tenCumSan);
            $cs = CumSan::where('TenCumSan', 'LIKE', '%' . ($cleanCum ?: trim($tenCumSan)) . '%')
                ->where('TrangThai', 'HoatDong')
                ->first();
            if ($cs) {
                $tenDiaDiem = $cs->TenCumSan;
                if (!empty($cs->ViDo) && !empty($cs->KinhDo)) {
                    $lat = (float) $cs->ViDo;
                    $lon = (float) $cs->KinhDo;
                }
            }
        }

        $cacheKey = 'chatbot_weather_' . md5("{$lat}_{$lon}");
        $weatherJson = Cache::remember($cacheKey, now()->addMinutes(30), function () use ($lat, $lon) {
            $res = Http::withoutVerifying()->timeout(10)->get('https://api.open-meteo.com/v1/forecast', [
                'latitude'      => $lat,
                'longitude'     => $lon,
                'hourly'        => 'temperature_2m,precipitation_probability,precipitation,weathercode',
                'timezone'      => 'Asia/Bangkok',
                'forecast_days' => 7
            ]);
            return $res->successful() ? $res->json() : null;
        });

        if (!$weatherJson || empty($weatherJson['hourly']['time'])) {
            return [
                'trang_thai' => 'loi',
                'thong_bao'  => 'Hiện không thể kết nối dịch vụ dự báo thời tiết, bạn vui lòng thử lại sau.'
            ];
        }

        $describeWmo = function ($code) {
            if ($code === 0) return 'Trời quang, nắng đẹp';
            if (in_array($code, [1, 2, 3])) return 'Có mây';
            if (in_array($code, [45, 48])) return 'Sương mù nhẹ';
            if (in_array($code, [51, 53, 55, 61, 80])) return 'Mưa nhẹ / mưa rào nhẹ';
            if (in_array($code, [63, 65, 81, 82])) return 'Mưa vừa đến mưa to';
            if ($code >= 95) return 'Mưa rào và giông bão';
            return 'Nhiều mây';
        };

        $times = $weatherJson['hourly']['time'];
        $temps = $weatherJson['hourly']['temperature_2m'];
        $probs = $weatherJson['hourly']['precipitation_probability'];
        $rains = $weatherJson['hourly']['precipitation'];
        $codes = $weatherJson['hourly']['weathercode'];

        // Nếu khách hỏi 1 ngày cụ thể
        if (!empty($ngayDa)) {
            $targetYmd = date('Y-m-d', strtotime($ngayDa));
            $targetHour = null;
            if (!empty($gioDa) && preg_match('/(\d{1,2})/', (string) $gioDa, $mH)) {
                $targetHour = str_pad($mH[1], 2, '0', STR_PAD_LEFT);
            }

            $chiTietGio = [];
            foreach ($times as $idx => $tStr) {
                if (substr($tStr, 0, 10) !== $targetYmd) continue;
                $hh = substr($tStr, 11, 2);
                if ($targetHour !== null && $hh !== $targetHour) continue;
                // Nếu không chỉ định giờ cụ thể, lấy các khung giờ đá sân phổ biến (06:00 -> 22:00)
                if ($targetHour === null && ((int) $hh < 6 || (int) $hh > 22)) continue;

                $chiTietGio[] = [
                    'gio'          => $hh . ':00',
                    'nhiet_do'     => ($temps[$idx] ?? '--') . '°C',
                    'xac_suat_mua' => ($probs[$idx] ?? 0) . '%',
                    'luong_mua'    => ($rains[$idx] ?? 0) . ' mm',
                    'thoi_tiet'    => $describeWmo((int) ($codes[$idx] ?? 0))
                ];
            }

            if (empty($chiTietGio)) {
                return [
                    'trang_thai' => 'ngoai_pham_vi',
                    'thong_bao'  => 'Hệ thống chỉ hỗ trợ dự báo thời tiết trong phạm vi 7 ngày tính từ hôm nay.'
                ];
            }

            return [
                'trang_thai'  => 'thanh_cong',
                'dia_diem'    => $tenDiaDiem,
                'ngay'        => date('d/m/Y', strtotime($targetYmd)),
                'du_bao_gio'  => $chiTietGio
            ];
        }

        // Nếu khách hỏi chung 7 ngày tới -> Tóm tắt từng ngày (nhiệt độ min/max, xác suất mưa cao nhất khung 06h-22h)
        $byDay = [];
        foreach ($times as $idx => $tStr) {
            $ymd = substr($tStr, 0, 10);
            $hh = (int) substr($tStr, 11, 2);
            if ($hh < 6 || $hh > 22) continue;

            if (!isset($byDay[$ymd])) {
                $byDay[$ymd] = [
                    'ngay'             => date('d/m/Y', strtotime($ymd)),
                    'min_temp'         => $temps[$idx],
                    'max_temp'         => $temps[$idx],
                    'max_rain_prob'    => (int) ($probs[$idx] ?? 0),
                    'total_rain_mm'    => 0,
                    'max_code'         => (int) ($codes[$idx] ?? 0)
                ];
            }
            $byDay[$ymd]['min_temp'] = min($byDay[$ymd]['min_temp'], $temps[$idx]);
            $byDay[$ymd]['max_temp'] = max($byDay[$ymd]['max_temp'], $temps[$idx]);
            $byDay[$ymd]['max_rain_prob'] = max($byDay[$ymd]['max_rain_prob'], (int) ($probs[$idx] ?? 0));
            $byDay[$ymd]['total_rain_mm'] += (float) ($rains[$idx] ?? 0);
            $byDay[$ymd]['max_code'] = max($byDay[$ymd]['max_code'], (int) ($codes[$idx] ?? 0));
        }

        return [
            'trang_thai'     => 'thanh_cong',
            'dia_diem'       => $tenDiaDiem,
            'du_bao_7_ngay'  => array_values(array_map(function ($d) use ($describeWmo) {
                return [
                    'ngay'             => $d['ngay'],
                    'nhiet_do'         => round($d['min_temp']) . '°C - ' . round($d['max_temp']) . '°C',
                    'xac_suat_mua_max' => $d['max_rain_prob'] . '%',
                    'luong_mua_du_kien'=> round($d['total_rain_mm'], 1) . ' mm',
                    'nhan_dinh'        => $describeWmo($d['max_code'])
                ];
            }, $byDay))
        ];
    }

    // MỤC 4: TRA CỨU YÊU CẦU HỦY SÂN GẤP CỦA KHÁCH HÀNG
    private function thucHienTraCuuYeuCauHuyGap($maNguoiDung)
    {
        $list = YeuCauHuyGap::where('YeuCauHuyGap.MaNguoiDung', $maNguoiDung)
            ->join('DatSan', 'YeuCauHuyGap.MaDatSan', '=', 'DatSan.MaDatSan')
            ->join('SanBong', 'DatSan.MaSanBong', '=', 'SanBong.MaSanBong')
            ->join('CumSan', 'SanBong.MaCumSan', '=', 'CumSan.MaCumSan')
            ->join('KhungGio', 'DatSan.MaKhungGio', '=', 'KhungGio.MaKhungGio')
            ->orderBy('YeuCauHuyGap.NgayTao', 'desc')
            ->limit(10)
            ->get([
                'YeuCauHuyGap.MaYeuCauHuyGap',
                'YeuCauHuyGap.NoiDung',
                'YeuCauHuyGap.TrangThai',
                'YeuCauHuyGap.LyDoHuy',
                'YeuCauHuyGap.NgayTao',
                'YeuCauHuyGap.NgayDuyet',
                'DatSan.MaDatSan',
                'DatSan.NgayDa',
                'DatSan.TienCoc',
                'SanBong.TenSan',
                'CumSan.TenCumSan',
                'KhungGio.GioBatDau',
                'KhungGio.GioKetThuc'
            ]);

        if ($list->isEmpty()) {
            return [
                'trang_thai' => 'trong',
                'thong_bao'  => 'Bạn hiện chưa gửi yêu cầu hủy sân gấp nào.'
            ];
        }

        $statusMap = [
            'ChoDuyet' => 'Đang chờ Quản lý sân duyệt',
            'DaDuyet'  => 'Đã duyệt (Đã hủy sân & hoàn tiền cọc về ví)',
            'TuChoi'   => 'Bị từ chối (Lịch đặt vẫn giữ nguyên)'
        ];

        return [
            'trang_thai' => 'thanh_cong',
            'tong_so'    => $list->count(),
            'du_lieu'    => $list->map(function ($item) use ($statusMap) {
                return [
                    'ma_yeu_cau'    => '#' . $item->MaYeuCauHuyGap,
                    'ma_ve'         => '#PT-' . $item->MaDatSan,
                    'san_bong'      => "{$item->TenSan} - {$item->TenCumSan}",
                    'thoi_gian_da'  => substr($item->GioBatDau, 0, 5) . ' - ' . substr($item->GioKetThuc, 0, 5) . ' ngày ' . date('d/m/Y', strtotime($item->NgayDa)),
                    'tien_coc'      => number_format($item->TienCoc, 0, ',', '.') . ' VNĐ',
                    'ly_do_khach'   => $item->NoiDung,
                    'trang_thai'    => $statusMap[$item->TrangThai] ?? $item->TrangThai,
                    'ly_do_tu_choi' => $item->TrangThai === 'TuChoi' ? ($item->LyDoHuy ?: 'Không có ghi chú') : null,
                    'ngay_gui'      => $item->NgayTao ? date('d/m/Y H:i', strtotime($item->NgayTao)) : null,
                    'ngay_xu_ly'    => $item->NgayDuyet ? date('d/m/Y H:i', strtotime($item->NgayDuyet)) : null
                ];
            })->toArray()
        ];
    }

    // MỤC 5: TRA CỨU CHI TIẾT HÓA ĐƠN ĐẶT SÂN
    private function thucHienTraCuuHoaDonDatSan($maNguoiDung, $maHoaDon = null)
    {
        $query = HoaDonDatSan::with(['datSans.sanBong.cumSan', 'datSans.khungGio', 'khuyenMai'])
            ->where('MaNguoiDung', $maNguoiDung)
            ->orderBy('NgayTao', 'desc');

        if (!empty($maHoaDon)) {
            $cleanMa = ltrim(trim((string) $maHoaDon), '#');
            $query->where('MaHoaDonDatSan', 'LIKE', '%' . $cleanMa . '%');
        }

        $hoaDons = $query->limit(5)->get();

        if ($hoaDons->isEmpty()) {
            return [
                'trang_thai' => 'trong',
                'thong_bao'  => !empty($maHoaDon)
                    ? "Không tìm thấy hóa đơn '{$maHoaDon}' thuộc tài khoản của bạn."
                    : 'Bạn hiện chưa có hóa đơn đặt sân nào.'
            ];
        }

        $statusMap = [
            'DaCoc'     => 'Đã đặt cọc',
            'HoanThanh' => 'Đã hoàn thành (Tất toán 100%)',
            'DaHuy'     => 'Đã hủy',
            'KhongDen'  => 'Không đến'
        ];

        return [
            'trang_thai' => 'thanh_cong',
            'tong_so'    => $hoaDons->count(),
            'du_lieu'    => $hoaDons->map(function ($hd) use ($statusMap) {
                $tongHD = (float) ($hd->TongTien ?? $hd->TongTienSan ?? 0);
                $tienCoc = (float) ($hd->TienDaCoc ?? 0);
                $conPhaiThu = in_array($hd->TrangThai, ['HoanThanh', 'DaHuy', 'KhongDen'])
                    ? 0
                    : max(0, $tongHD - $tienCoc);

                $cacTran = ($hd->datSans ?? collect([]))->map(function ($ds) {
                    $gio = $ds->khungGio
                        ? substr($ds->khungGio->GioBatDau, 0, 5) . ' - ' . substr($ds->khungGio->GioKetThuc, 0, 5)
                        : '';
                    return [
                        'san'        => ($ds->sanBong?->TenSan ?? 'Sân') . ' - ' . ($ds->sanBong?->cumSan?->TenCumSan ?? ''),
                        'ngay_gio'   => $gio . ' (' . date('d/m/Y', strtotime($ds->NgayDa)) . ')',
                        'trang_thai' => $ds->TrangThai
                    ];
                })->toArray();

                return [
                    'ma_hoa_don'     => '#' . $hd->MaHoaDonDatSan,
                    'ngay_lap'       => $hd->NgayTao ? date('d/m/Y H:i', strtotime($hd->NgayTao)) : '',
                    'trang_thai'     => $statusMap[$hd->TrangThai] ?? $hd->TrangThai,
                    'khuyen_mai'     => $hd->khuyenMai ? "{$hd->khuyenMai->TenKhuyenMai} (#{$hd->khuyenMai->MaKhuyenMai})" : 'Không áp dụng',
                    'tong_hoa_don'   => number_format($tongHD, 0, ',', '.') . ' VNĐ (Đã gồm VAT 8% & KM nếu có)',
                    'tien_da_coc'    => number_format($tienCoc, 0, ',', '.') . ' VNĐ',
                    'con_thu_tai_san'=> number_format($conPhaiThu, 0, ',', '.') . ' VNĐ',
                    'chi_tiet_tran'  => $cacTran
                ];
            })->toArray()
        ];
    }

    // MỤC 6: TRA CỨU THÔNG TIN HỒ SƠ CÁ NHÂN & TÀI KHOẢN NGÂN HÀNG
    private function thucHienTraCuuThongTinCaNhan(NguoiDung $user)
    {
        $hasBank = !empty($user->TenNganHang) && !empty($user->STKNganHang) && !empty($user->TenTaiKhoan);

        return [
            'trang_thai'            => 'thanh_cong',
            'ma_nguoi_dung'         => '#' . $user->MaNguoiDung,
            'ho_ten'                => $user->HoTen,
            'so_dien_thoai'         => $user->SoDienThoai ?: 'Chưa cập nhật',
            'email'                 => $user->Email ?: 'Chưa cập nhật',
            'vneid'                 => $user->Vneid ?: 'Chưa cập nhật',
            'so_du_vi'              => number_format($user->SoDuVi ?? 0, 0, ',', '.') . ' VNĐ',
            'da_lien_ket_ngan_hang' => $hasBank,
            'thong_tin_ngan_hang'   => $hasBank
                ? "{$user->TenNganHang} - STK: {$user->STKNganHang} - Chủ TK: {$user->TenTaiKhoan}"
                : 'Chưa liên kết đầy đủ tài khoản ngân hàng (Bạn có thể bổ sung tại mục Trang cá nhân).'
        ];
    }

    private function thucHienXemGioHang(array $gioHang): array
    {
        if (empty($gioHang)) {
            return [
                'trang_thai' => 'gio_hang_trong',
                'thong_bao'  => 'Giỏ hàng của bạn hiện đang trống, chưa có lịch đặt sân nào.'
            ];
        }

        $tongTien = 0;
        $danhSach = [];

        foreach (array_values($gioHang) as $idx => $item) {
            $gia = (float) ($item['price'] ?? 0);
            $tongTien += $gia;

            $danhSach[] = [
                'stt'       => $idx + 1,
                'cum_san'   => $item['clusterName'] ?? 'N/A',
                'san_bong'  => $item['pitchName'] ?? 'N/A',
                'ngay_da'   => $item['date'] ?? 'N/A',
                'khung_gio' => $item['time'] ?? 'N/A',
                'gia_tien'  => number_format($gia, 0, ',', '.') . ' VNĐ'
            ];
        }

        $tienCocDuKien = round($tongTien * 0.3);

        return [
            'trang_thai'        => 'thanh_cong',
            'tong_so_ca'        => count($danhSach),
            'tong_tien_san_goc' => number_format($tongTien, 0, ',', '.') . ' VNĐ',
            'tien_coc_du_kien'  => number_format($tienCocDuKien, 0, ',', '.') . ' VNĐ (30% tiền sân, chưa gồm VAT 8% và mã khuyến mãi nếu có)',
            'danh_sach_trong_gio' => $danhSach,
            'goi_y_cho_bot'     => 'Liệt kê rõ số thứ tự (1, 2, 3...), tên cụm sân, tên sân, ngày đá, khung giờ và đơn giá từng ca để khách dễ theo dõi hoặc yêu cầu xóa theo số thứ tự.'
        ];
    }

    private function thucHienXoaKhoiGioHang(array $args, array $gioHang): array
    {
        if (empty($gioHang)) {
            return [
                'gemini_text' => [
                    'trang_thai' => 'gio_hang_trong',
                    'thong_bao'  => 'Giỏ hàng của bạn hiện đang trống nên không có sân nào để xóa.'
                ]
            ];
        }

        $gioHangList = array_values($gioHang);
        $xoaTatCa = !empty($args['xoa_tat_ca']);

        // 1. Trường hợp xóa toàn bộ giỏ hàng
        if ($xoaTatCa) {
            $allIds = array_values(array_filter(array_column($gioHangList, 'id')));
            return [
                'gemini_text' => [
                    'trang_thai' => 'thanh_cong',
                    'so_ca_da_xoa' => count($gioHangList),
                    'thong_bao'  => 'Đã xóa toàn bộ ' . count($gioHangList) . ' ca đặt sân khỏi giỏ hàng của bạn.'
                ],
                'client_action' => [
                    'type'      => 'REMOVE_FROM_CART',
                    'clear_all' => true,
                    'payload'   => $allIds
                ]
            ];
        }

        $hasCriteria = !empty($args['so_thu_tu'])
            || !empty($args['ten_cum_san'])
            || !empty($args['ten_san_bong'])
            || !empty($args['ngay_da'])
            || !empty($args['danh_sach_gio']);

        // 2. Khách chỉ nói "xóa sân trong giỏ" mà chưa nêu tiêu chí cụ thể
        if (!$hasCriteria) {
            if (count($gioHangList) === 1) {
                $onlyItem = $gioHangList[0];
                return [
                    'gemini_text' => [
                        'trang_thai' => 'thanh_cong',
                        'da_xoa'     => ["{$onlyItem['pitchName']} ({$onlyItem['clusterName']}) - {$onlyItem['time']} ngày {$onlyItem['date']}"],
                        'thong_bao'  => 'Đã xóa lịch đặt sân duy nhất khỏi giỏ hàng của bạn.'
                    ],
                    'client_action' => [
                        'type'      => 'REMOVE_FROM_CART',
                        'clear_all' => true,
                        'payload'   => [$onlyItem['id']]
                    ]
                ];
            }

            return [
                'gemini_text' => [
                    'trang_thai'          => 'can_lam_ro',
                    'thong_bao'           => 'Trong giỏ hàng hiện có ' . count($gioHangList) . ' ca đặt sân. Hãy liệt kê danh sách và hỏi khách muốn xóa mục số mấy hoặc khung giờ nào.',
                    'danh_sach_trong_gio' => $this->thucHienXemGioHang($gioHangList)['danh_sach_trong_gio']
                ]
            ];
        }

        // 3. Lọc các mục khớp điều kiện xóa
        $targetStt = !empty($args['so_thu_tu']) ? (int) $args['so_thu_tu'] : null;
        $cleanCum = !empty($args['ten_cum_san']) ? $this->cleanClusterKeyword($args['ten_cum_san']) : '';
        $sanKeyword = !empty($args['ten_san_bong']) ? trim((string) $args['ten_san_bong']) : '';
        $targetDateDisplay = !empty($args['ngay_da']) ? date('d/m/Y', strtotime($args['ngay_da'])) : '';

        $targetHours = [];
        if (!empty($args['danh_sach_gio'])) {
            $parsed = $this->parseRequestedHoursInput(null, $args['danh_sach_gio'], false, false);
            $targetHours = $parsed['hours'] ?? [];
        }

        $matchedItems = [];
        $remainingItems = [];

        foreach ($gioHangList as $idx => $item) {
            $isMatch = true;

            if ($targetStt !== null && ($idx + 1) !== $targetStt) {
                $isMatch = false;
            }
            if ($isMatch && $cleanCum !== '' && mb_stripos($item['clusterName'] ?? '', $cleanCum) === false) {
                $isMatch = false;
            }
            if ($isMatch && $sanKeyword !== '') {
                $pitchName = $item['pitchName'] ?? '';
                if (!preg_match('/(?:^|\s)' . preg_quote($sanKeyword, '/') . '(?:$|\s)/iu', $pitchName)) {
                    $isMatch = false;
                }
            }
            if ($isMatch && $targetDateDisplay !== '' && ($item['date'] ?? '') !== $targetDateDisplay) {
                $isMatch = false;
            }
            if ($isMatch && !empty($targetHours)) {
                $itemStartHour = (int) substr((string) ($item['time'] ?? '00:00'), 0, 2);
                if (!in_array($itemStartHour, $targetHours)) {
                    $isMatch = false;
                }
            }

            if ($isMatch) {
                $matchedItems[] = $item;
            } else {
                $remainingItems[] = $item;
            }
        }

        if (empty($matchedItems)) {
            return [
                'gemini_text' => [
                    'trang_thai'          => 'khong_tim_thay_trong_gio',
                    'thong_bao'           => 'Không tìm thấy lịch sân nào trong giỏ hàng khớp với yêu cầu xóa của bạn.',
                    'danh_sach_trong_gio' => $this->thucHienXemGioHang($gioHangList)['danh_sach_trong_gio']
                ]
            ];
        }

        $removedIds = array_values(array_filter(array_column($matchedItems, 'id')));
        $removedDescriptions = array_map(function ($m) {
            return "{$m['pitchName']} ({$m['clusterName']}) - {$m['time']} ngày {$m['date']}";
        }, $matchedItems);

        $remainingList = array_values($remainingItems);
        $remainingTotal = array_sum(array_column($remainingList, 'price'));

        return [
            'gemini_text' => [
                'trang_thai'          => 'thanh_cong',
                'da_xoa'              => $removedDescriptions,
                'so_ca_con_lai'       => count($remainingList),
                'tong_tien_con_lai'   => number_format($remainingTotal, 0, ',', '.') . ' VNĐ',
                'danh_sach_con_lai'   => empty($remainingList) ? [] : $this->thucHienXemGioHang($remainingList)['danh_sach_trong_gio'],
                'thong_bao'           => 'Đã xóa thành công khỏi giỏ hàng và đồng bộ lại giao diện giỏ hàng của khách.'
            ],
            'client_action' => [
                'type'      => 'REMOVE_FROM_CART',
                'clear_all' => empty($remainingList),
                'payload'   => $removedIds
            ]
        ];
    }
}