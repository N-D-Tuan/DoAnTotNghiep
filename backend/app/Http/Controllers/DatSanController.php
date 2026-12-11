<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Carbon\Carbon;
use App\Models\DatSan;
use App\Models\HoaDonDatSan;
use App\Models\ChiTietHoaDon;
use App\Models\KhuyenMai;
use App\Models\NguoiDung;
use App\Models\GiaoDich;
use App\Models\GiaiDau;
use App\Models\KhungGio;
use App\Models\SanBong;
use App\Models\ThongBao;

class DatSanController extends Controller
{
    // Tỷ lệ thuế VAT hiển thị trên Hóa đơn: 8% (0.08)
    const VAT_RATE = 0.08;

    /**
     * Tính thuế VAT 8% và luôn làm tròn xuống hàng nghìn (VD: 17000 -> 17000, 17350 -> 17000, 17890 -> 17000)
     */
    public static function tinhThueVATLamTronDuoi($soTienSauGiam)
    {
        $rawVat = max(0, (float) $soTienSauGiam) * self::VAT_RATE;
        return (float) (floor($rawVat / 1000) * 1000);
    }

    /**
     * Hàm phụ trợ: Gom nhóm mảng slots theo từng Cụm sân (MaCumSan)
     * Đảm bảo mỗi Cụm sân sẽ được tách thành 1 Hóa đơn (HoaDonDatSan) độc lập
     */
    public static function gomNhomSlotsTheoCumSan(array $slots)
    {
        $groups = [];
        foreach ($slots as $slot) {
            $clusterId = $slot['clusterId'] ?? null;
            $clusterName = $slot['clusterName'] ?? '';

            if (!$clusterId && !empty($slot['pitchId'])) {
                $sb = SanBong::with('cumSan')->find($slot['pitchId']);
                if ($sb) {
                    $clusterId = $sb->MaCumSan;
                    if (!$clusterName && $sb->cumSan) {
                        $clusterName = $sb->cumSan->TenCumSan;
                    }
                }
            }

            $key = $clusterId ?: 'UNKNOWN';
            if (!isset($groups[$key])) {
                $groups[$key] = [
                    'ma_cum_san'  => $key,
                    'ten_cum_san' => $clusterName ?: ('Cụm sân #' . $key),
                    'slots'       => []
                ];
            }
            $groups[$key]['slots'][] = $slot;
        }
        return $groups;
    }

    /**
     * Hàm dùng chung: Kiểm tra Mã Khuyến Mãi (trước VAT) và tính Thuế VAT + Tổng tiền cho 1 Hóa đơn Cụm sân
     */
    public static function tinhToanKhuyenMaiVaVAT($tongTienGoc, $maKhuyenMai = null, $maNguoiDung = null, $slots = [], $maCumSanHoaDon = null)
    {
        $soTienGiam = 0;
        $khuyenMaiHopLe = null;
        $tongTienGoc = (float) $tongTienGoc;

        if ($maKhuyenMai) {
            $km = KhuyenMai::with('nguoiDung.cumSan')
                ->where('MaKhuyenMai', $maKhuyenMai)
                ->lockForUpdate()
                ->first();

            if (!$km) {
                throw new \Exception("Mã khuyến mãi #{$maKhuyenMai} không tồn tại!");
            }
            if ($km->TrangThai !== 'DangApDung' || now()->lt(Carbon::parse($km->NgayBatDau)) || now()->gt(Carbon::parse($km->NgayKetThuc))) {
                throw new \Exception("Mã khuyến mãi #{$maKhuyenMai} đã hết hạn hoặc ngừng áp dụng!");
            }
            if ($km->SoLuongDaDung >= $km->SoLuong) {
                throw new \Exception("Mã khuyến mãi #{$maKhuyenMai} đã hết lượt sử dụng!");
            }

            $nguoiSoHuu = $km->nguoiDung;

            if ($km->MaNguoiDung !== null && $nguoiSoHuu) {
                if ($nguoiSoHuu->VaiTro === 'QuanLySan') {
                    // ĐÂY LÀ MÃ RIÊNG CỦA CỤM SÂN
                    $maCumSanApDung = $nguoiSoHuu->MaCumSan;
                    $tenCumSan = $nguoiSoHuu->cumSan ? $nguoiSoHuu->cumSan->TenCumSan : $maCumSanApDung;

                    if ($maCumSanHoaDon && (string) $maCumSanHoaDon !== (string) $maCumSanApDung) {
                        throw new \Exception("Mã khuyến mãi [{$km->TenKhuyenMai}] chỉ áp dụng riêng cho [{$tenCumSan}], không thể áp dụng cho cụm sân khác!");
                    }
                } elseif ($nguoiSoHuu->VaiTro === 'KhachHang') {
                    // ĐÂY LÀ MÃ TẶNG RIÊNG CHO 1 KHÁCH HÀNG
                    if ((string) $km->MaNguoiDung !== (string) $maNguoiDung) {
                        throw new \Exception("Mã khuyến mãi [{$km->TenKhuyenMai}] dành riêng cho khách hàng khác, bạn không có quyền sử dụng!");
                    }
                    // Kiểm tra nếu là Voucher đền bù có gắn thẻ ràng buộc Cụm sân [CUM:...]
                    if (preg_match('/\[CUM:([^\]]+)\]/', (string) $km->MoTa, $m)) {
                        $maCumSanDenBu = trim($m[1]);
                        if ($maCumSanHoaDon && (string) $maCumSanHoaDon !== $maCumSanDenBu) {
                            throw new \Exception("Voucher đền bù [{$km->TenKhuyenMai}] chỉ áp dụng riêng tại cụm sân đã cấp!");
                        }
                    }
                }
            }

            // Kiểm tra điều kiện tối thiểu trên Tổng tiền sân gốc của Hóa đơn cụm sân này
            if ($tongTienGoc < (float) $km->GiaTriHoaDonToiThieu) {
                throw new \Exception("Tổng tiền sân của cụm sân phải đạt tối thiểu " . number_format($km->GiaTriHoaDonToiThieu, 0, ',', '.') . "đ mới được áp dụng mã [{$km->TenKhuyenMai}]!");
            }

            // Tính số tiền được giảm
            if ($km->LoaiKhuyenMai === 'PhanTram') {
                $soTienGiam = round($tongTienGoc * ((float) $km->GiaTri / 100));
                if ((float) $km->GiaTriToiDa > 0 && $soTienGiam > (float) $km->GiaTriToiDa) {
                    $soTienGiam = (float) $km->GiaTriToiDa;
                }
            } else {
                $soTienGiam = (float) $km->GiaTri;
            }

            $soTienGiam = min($tongTienGoc, $soTienGiam);
            $khuyenMaiHopLe = $km;
        }

        $tienSauGiam = max(0, $tongTienGoc - $soTienGiam);
        $thueVAT = self::tinhThueVATLamTronDuoi($tienSauGiam);
        $tongTienHoaDon = $tienSauGiam + $thueVAT;

        return [
            'khuyen_mai'        => $khuyenMaiHopLe,
            'tong_tien_goc'     => $tongTienGoc,
            'so_tien_giam'      => $soTienGiam,
            'tien_sau_giam'     => $tienSauGiam,
            'thue_vat'          => $thueVAT,
            'tong_tien_hoa_don' => $tongTienHoaDon,
        ];
    }

    /**
     * 1. KHÁCH HÀNG ĐẶT SÂN ONLINE
     *    - Tự động tách Hóa đơn (HoaDonDatSan) theo từng Cụm sân
     *    - Hỗ trợ:
     *      + Áp 1 Mã Toàn hệ thống / Mã Cá nhân cho toàn bộ giỏ hàng (xét điều kiện trên Tổng giỏ & phân bổ tiền giảm theo tỷ lệ từng Cụm sân)
     *      + Hoặc áp Mã riêng cho từng Cụm sân (mỗi Cụm sân 1 mã riêng)
     */
    public function datSan(Request $request)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);

        if ($user && $user->TrangThaiKhoa) {
            return response()->json([
                'success' => false,
                'message' => 'Tài khoản của bạn đã bị hạn chế chức năng đặt sân do vi phạm quy định. Vui lòng liên hệ Hotline để được hỗ trợ!'
            ]);
        }

        $slots = $request->slots;
        $purpose = $request->purpose; // 'normal' hoặc MaGiaiDau
        $loaiThanhToan = $request->input('loai_thanh_toan', 'coc'); // 'coc' | 'toan_bo'
        $laThanhToan100 = ($loaiThanhToan === 'toan_bo');
        $maKhuyenMaiToanGio = $request->input('ma_khuyen_mai', null);
        $khuyenMaiTheoCum = $request->input('khuyen_mai_theo_cum', []);

        if (!$slots || count($slots) == 0) {
            return response()->json(['success' => false, 'message' => 'Giỏ hàng trống!']);
        }

        if ($purpose !== 'normal') {
            if (count($slots) < 5) {
                return response()->json([
                    'success' => false,
                    'message' => 'Theo quy định, tổ chức giải đấu phải đặt tối thiểu 5 khung giờ!'
                ]);
            }

            $giaiDau = GiaiDau::find($purpose);
            if (!$giaiDau) {
                return response()->json(['success' => false, 'message' => 'Không tìm thấy thông tin giải đấu!']);
            }

            $ngayHetHan = Carbon::parse($giaiDau->NgayDuyet)->addDays(3);
            if (now()->greaterThan($ngayHetHan)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Giải đấu đã quá hạn 3 ngày kể từ lúc được duyệt. Bạn không thể đặt sân cho giải này nữa!'
                ]);
            }
        }

        // 0. KIỂM TRA TRẠNG THÁI SÂN, GIỜ HOẠT ĐỘNG & ĐỐI CHIẾU GIÁ THỰC TẾ TỪ DB
        $toMins = function (string $t, bool $isEnd = false): int {
            [$h, $m] = array_map('intval', explode(':', substr($t, 0, 5)));
            $mins = $h * 60 + $m;
            return ($isEnd && $mins === 0) ? 1440 : $mins;
        };

        $invalidSlots = [];
        $invalidMessages = [];
        $validatedSlots = [];

        foreach ($slots as $slot) {
            $gioBatDau = explode(' - ', $slot['time'])[0] . ':00';
            $khungGio = KhungGio::where('GioBatDau', $gioBatDau)->first();
            $sanBong = SanBong::with('cumSan')->find($slot['pitchId']);

            if (
                !$khungGio || !$sanBong || $sanBong->TrangThai !== 'HoatDong' ||
                !$sanBong->cumSan || $sanBong->cumSan->TrangThai === 'BaoTri' || $sanBong->cumSan->deleted_at !== null
            ) {
                $invalidSlots[] = $slot['id'] ?? null;
                $invalidMessages[] = "[{$slot['time']} ngày {$slot['date']} - Sân/Cụm sân tạm ngưng]";
                continue;
            }

            $s = $toMins($khungGio->GioBatDau, false);
            $e = $toMins($khungGio->GioKetThuc, true);
            $open = $toMins($sanBong->cumSan->GioMoCua, false);
            $close = $toMins($sanBong->cumSan->GioDongCua, true);

            if ($s < $open || $e > $close || $s >= $e) {
                $invalidSlots[] = $slot['id'] ?? null;
                $invalidMessages[] = "[{$slot['time']} ngày {$slot['date']} - Ngoài giờ hoạt động]";
                continue;
            }

            $giaTien = DB::table('GiaTien')
                ->where('MaCumSan', $sanBong->MaCumSan)
                ->where('MaLoaiSan', $sanBong->MaLoaiSan)
                ->where('MaKhungGio', $khungGio->MaKhungGio)
                ->first();

            if (!$giaTien || (float) $giaTien->SoTien <= 0) {
                $invalidSlots[] = $slot['id'] ?? null;
                $invalidMessages[] = "[{$slot['time']} ngày {$slot['date']} - Khung giờ ngừng kinh doanh]";
                continue;
            }

            $slot['price'] = (float) $giaTien->SoTien;
            $validatedSlots[] = $slot;
        }

        if (!empty($invalidSlots)) {
            $msgGop = implode(', ', $invalidMessages);
            return response()->json([
                'success'         => false,
                'message'         => "Rất tiếc! Các khung giờ sau không còn hợp lệ: {$msgGop}. Hệ thống đã tự động gỡ khỏi giỏ hàng!",
                'failed_slot_ids' => array_values(array_filter($invalidSlots))
            ]);
        }

        $slots = $validatedSlots;

        $tongTienGocToanGio = array_reduce($slots, function ($carry, $slot) {
            return $carry + (float) $slot['price'];
        }, 0);

        $tyLeCoc = ($purpose === 'normal') ? 0.3 : 0.5;
        $clusterGroups = self::gomNhomSlotsTheoCumSan($slots);

        DB::beginTransaction();
        try {
            // BƯỚC A: KIỂM TRA TRÙNG LỊCH TOÀN BỘ SLOTS TRƯỚC KHI TẠO HÓA ĐƠN
            $failed_slots = [];
            $failed_messages = [];

            foreach ($slots as $slot) {
                $ngayDa = Carbon::createFromFormat('d/m/Y', $slot['date'])->format('Y-m-d');
                $gioBatDau = explode(' - ', $slot['time'])[0] . ':00';

                $khungGio = KhungGio::where('GioBatDau', $gioBatDau)->first();
                if (!$khungGio) {
                    throw new \Exception("Lỗi dữ liệu khung giờ: {$slot['time']}");
                }

                $daDat = DatSan::where('MaSanBong', $slot['pitchId'])
                               ->where('NgayDa', $ngayDa)
                               ->where('MaKhungGio', $khungGio->MaKhungGio)
                               ->where('TrangThai', '!=', 'DaHuy')
                               ->lockForUpdate()
                               ->first();

                if ($daDat) {
                    $failed_slots[] = $slot['id'] ?? null;
                    $failed_messages[] = "[{$slot['time']} ngày {$slot['date']}]";
                }
            }

            if (!empty($failed_slots)) {
                DB::rollBack();
                $msg_gop = implode(', ', $failed_messages);
                return response()->json([
                    'success'         => false,
                    'message'         => "Rất tiếc! Các khung giờ sau vừa bị khách khác đặt mất: {$msg_gop}. Hệ thống đã tự động gỡ chúng khỏi giỏ hàng!",
                    'failed_slot_ids' => $failed_slots
                ]);
            }

            // BƯỚC B: TÍNH TRƯỚC KHUYẾN MÃI & VAT CHO TỪNG CỤM SÂN ĐỂ CHỐT CHÍNH XÁC SỐ TIỀN TRỪ VÍ
            $kmToanGioObj = null;
            $tongGiamToanGio = 0;

            if ($maKhuyenMaiToanGio) {
                $checkKM = KhuyenMai::with('nguoiDung')->where('MaKhuyenMai', $maKhuyenMaiToanGio)->lockForUpdate()->first();
                $maCumSanTuMoTa = null;
                if ($checkKM && preg_match('/\[CUM:([^\]]+)\]/', (string) $checkKM->MoTa, $m)) {
                    $maCumSanTuMoTa = trim($m[1]);
                }

                if ($checkKM && $checkKM->MaNguoiDung && $checkKM->nguoiDung && $checkKM->nguoiDung->VaiTro === 'QuanLySan') {
                    $khuyenMaiTheoCum[$checkKM->nguoiDung->MaCumSan] = $maKhuyenMaiToanGio;
                    $maKhuyenMaiToanGio = null;
                } elseif ($maCumSanTuMoTa) {
                    $khuyenMaiTheoCum[$maCumSanTuMoTa] = $maKhuyenMaiToanGio;
                    $maKhuyenMaiToanGio = null;
                } else {
                    $calcGlobal = self::tinhToanKhuyenMaiVaVAT($tongTienGocToanGio, $maKhuyenMaiToanGio, $user->MaNguoiDung, $slots, null);
                    $kmToanGioObj = $calcGlobal['khuyen_mai'];
                    $tongGiamToanGio = (float) $calcGlobal['so_tien_giam'];
                }
            }

            if (!$kmToanGioObj && !empty($khuyenMaiTheoCum)) {
                $usedCodes = [];
                foreach ($khuyenMaiTheoCum as $cKey => $code) {
                    if (!$code) continue;
                    if (in_array($code, $usedCodes)) {
                        throw new \Exception("Mã khuyến mãi #{$code} chỉ được áp dụng 1 lần trong cùng đơn hàng!");
                    }
                    $usedCodes[] = $code;
                }
            }

            $clusterPlans = [];
            $tongTienHoaDonToanGio = 0;
            $tongGiamDaPhanBo = 0;
            $groupKeys = array_keys($clusterGroups);
            $lastGroupKey = end($groupKeys);

            foreach ($clusterGroups as $maCumSan => $groupInfo) {
                $clusterSlots = $groupInfo['slots'];
                $tongTienGocCum = array_reduce($clusterSlots, fn($c, $s) => $c + (float) $s['price'], 0);

                $maKMLuuHoaDon = null;
                $soTienGiamCumNay = 0;
                $kmCumObj = null;

                if ($kmToanGioObj) {
                    $maKMLuuHoaDon = $kmToanGioObj->MaKhuyenMai;
                    if ($tongTienGocToanGio > 0 && $tongGiamToanGio > 0) {
                        if ($maCumSan === $lastGroupKey) {
                            $soTienGiamCumNay = max(0, $tongGiamToanGio - $tongGiamDaPhanBo);
                        } else {
                            $soTienGiamCumNay = round($tongGiamToanGio * ($tongTienGocCum / $tongTienGocToanGio));
                            $tongGiamDaPhanBo += $soTienGiamCumNay;
                        }
                        $soTienGiamCumNay = min($tongTienGocCum, $soTienGiamCumNay);
                    }
                } else {
                    $maKMChoCumNay = $khuyenMaiTheoCum[$maCumSan] ?? null;
                    if ($maKMChoCumNay) {
                        $calcCum = self::tinhToanKhuyenMaiVaVAT($tongTienGocCum, $maKMChoCumNay, $user->MaNguoiDung, $clusterSlots, $maCumSan);
                        $kmCumObj = $calcCum['khuyen_mai'];
                        if ($kmCumObj) {
                            $maKMLuuHoaDon = $kmCumObj->MaKhuyenMai;
                            $soTienGiamCumNay = (float) $calcCum['so_tien_giam'];
                        }
                    }
                }

                $tienSauGiamCum = max(0, $tongTienGocCum - $soTienGiamCumNay);
                $thueVATCum     = self::tinhThueVATLamTronDuoi($tienSauGiamCum);
                $tongTienHDCum  = $tienSauGiamCum + $thueVATCum;
                $tongTienHoaDonToanGio += $tongTienHDCum;

                $clusterPlans[$maCumSan] = [
                    'groupInfo'      => $groupInfo,
                    'slots'          => $clusterSlots,
                    'tongTienGocCum' => $tongTienGocCum,
                    'maKM'           => $maKMLuuHoaDon,
                    'kmCumObj'       => $kmCumObj,
                    'soTienGiam'     => $soTienGiamCumNay,
                    'thueVAT'        => $thueVATCum,
                    'tongTienHD'     => $tongTienHDCum,
                ];
            }

            // BƯỚC C: KIỂM TRA SỐ DƯ VÍ & TRỪ TIỀN (30%/50% CỌC HOẶC 100% HÓA ĐƠN)
            $tongTienCanThanhToan = $laThanhToan100
                ? $tongTienHoaDonToanGio
                : ($tongTienGocToanGio * $tyLeCoc);

            if ($user->SoDuVi < $tongTienCanThanhToan) {
                DB::rollBack();
                $thieuStr = number_format($tongTienCanThanhToan - $user->SoDuVi, 0, ',', '.');
                $mucDichTru = $laThanhToan100 ? 'thanh toán 100% hóa đơn!' : 'cọc!';
                return response()->json([
                    'success' => false,
                    'message' => 'Số dư ví không đủ (' . number_format($user->SoDuVi, 0, ',', '.') . 'đ). Vui lòng nạp thêm tối thiểu ' . $thieuStr . 'đ để ' . $mucDichTru
                ]);
            }

            // Tăng lượt dùng khuyến mãi sau khi đã chắc chắn đủ số dư
            if ($kmToanGioObj) {
                $kmToanGioObj->increment('SoLuongDaDung');
                if ($kmToanGioObj->SoLuongDaDung >= $kmToanGioObj->SoLuong) {
                    $kmToanGioObj->update(['TrangThai' => 'HetHan']);
                }
            } else {
                foreach ($clusterPlans as $plan) {
                    if ($plan['kmCumObj']) {
                        $plan['kmCumObj']->increment('SoLuongDaDung');
                        if ($plan['kmCumObj']->SoLuongDaDung >= $plan['kmCumObj']->SoLuong) {
                            $plan['kmCumObj']->update(['TrangThai' => 'HetHan']);
                        }
                    }
                }
            }

            $soDuTruoc = $user->SoDuVi;
            $soDuSau = $soDuTruoc - $tongTienCanThanhToan;
            $soCumSan = count($clusterPlans);

            $noiDungGD = $laThanhToan100
                ? "Thanh toán 100% hóa đơn đặt sân (" . count($slots) . " khung giờ" . ($soCumSan > 1 ? " - {$soCumSan} cụm sân" : "") . ")"
                : "Thanh toán cọc đặt sân (" . count($slots) . " khung giờ" . ($soCumSan > 1 ? " - {$soCumSan} cụm sân" : "") . ")";

            $giaoDich = GiaoDich::create([
                'MaNguoiDung'  => $user->MaNguoiDung,
                'LoaiGiaoDich' => 'DatSan',
                'DongTien'     => 'Tru',
                'SoTien'       => $tongTienCanThanhToan,
                'SoDuTruoc'    => $soDuTruoc,
                'SoDuSau'      => $soDuSau,
                'NoiDung'      => $noiDungGD
            ]);

            $user->update(['SoDuVi' => $soDuSau]);

            // BƯỚC D: TẠO TỪNG HÓA ĐƠN RIÊNG CHO TỪNG CỤM SÂN
            $danhSachMaHoaDon = [];
            $cacVeVuaTao = [];
            $htmlTatCaHoaDonEmail = '';

            foreach ($clusterPlans as $maCumSan => $plan) {
                $groupInfo      = $plan['groupInfo'];
                $clusterSlots   = $plan['slots'];
                $tongTienGocCum = $plan['tongTienGocCum'];
                $tongTienHDCum  = $plan['tongTienHD'];

                $hoaDon = HoaDonDatSan::create([
                    'MaNguoiDung'         => $user->MaNguoiDung,
                    'MaGiaoDich'          => $giaoDich->MaGiaoDich,
                    'MaKhuyenMai'         => $plan['maKM'],
                    'TongTien'            => $tongTienHDCum,
                    'ThueVAT'             => $plan['thueVAT'],
                    'PhuongThucThanhToan' => 'ViDienTu',
                    'TrangThai'           => 'DaCoc'
                ]);

                $danhSachMaHoaDon[] = $hoaDon->MaHoaDonDatSan;
                $cacVeCuaHoaDonNay = [];

                $daPhanBoCocCum = 0;
                $soLuongSlotCum = count($clusterSlots);

                foreach ($clusterSlots as $slotIdx => $slot) {
                    $ngayDa = Carbon::createFromFormat('d/m/Y', $slot['date'])->format('Y-m-d');
                    $gioBatDau = explode(' - ', $slot['time'])[0] . ':00';
                    $khungGio = KhungGio::where('GioBatDau', $gioBatDau)->first();

                    $giaKhungGio = (float) $slot['price'];

                    if ($laThanhToan100) {
                        if ($slotIdx === $soLuongSlotCum - 1) {
                            $cocKhungGio = max(0, $tongTienHDCum - $daPhanBoCocCum);
                        } else {
                            $cocKhungGio = $tongTienGocCum > 0
                                ? round($tongTienHDCum * ($giaKhungGio / $tongTienGocCum))
                                : 0;
                            $daPhanBoCocCum += $cocKhungGio;
                        }
                    } else {
                        $cocKhungGio = $giaKhungGio * $tyLeCoc;
                    }

                    $veMoi = DatSan::create([
                        'MaNguoiDung' => $user->MaNguoiDung,
                        'MaSanBong'   => $slot['pitchId'],
                        'MaKhungGio'  => $khungGio->MaKhungGio,
                        'MaGiaiDau'   => ($purpose !== 'normal') ? $purpose : null,
                        'NgayDa'      => $ngayDa,
                        'TongTien'    => $giaKhungGio,
                        'TienCoc'     => $cocKhungGio,
                        'TrangThai'   => 'DaCoc'
                    ]);

                    ChiTietHoaDon::create([
                        'MaHoaDonDatSan' => $hoaDon->MaHoaDonDatSan,
                        'MaDatSan'       => $veMoi->MaDatSan,
                        'DonGia'         => $giaKhungGio,
                    ]);

                    $thongTinVe = [
                        'maHoaDon' => $hoaDon->MaHoaDonDatSan,
                        'maVe'     => ($purpose !== 'normal') ? ('GD-' . $purpose) : ('PT-' . $veMoi->MaDatSan),
                        'tenSan'   => $slot['pitchName'] ?? 'Sân bóng',
                        'cumSan'   => $slot['clusterName'] ?? $groupInfo['ten_cum_san'],
                        'ngay'     => $slot['date'],
                        'gio'      => $slot['time'],
                        'donGia'   => number_format($giaKhungGio, 0, ',', '.') . 'đ',
                        'tienCoc'  => number_format($cocKhungGio, 0, ',', '.') . 'đ',
                        'conLai'   => $laThanhToan100 ? '0đ' : number_format(max(0, $giaKhungGio - $cocKhungGio), 0, ',', '.') . 'đ'
                    ];

                    $cacVeCuaHoaDonNay[] = $thongTinVe;
                    $cacVeVuaTao[] = $thongTinVe;
                }

                $hoaDon->load(['datSans', 'khuyenMai']);
                $htmlTatCaHoaDonEmail .= self::buildEmailHoaDonHtml($hoaDon, $user->HoTen, $user->SoDienThoai, $cacVeCuaHoaDonNay, $plan['soTienGiam']);
            }

            if ($purpose !== 'normal') {
                $giaiDau = GiaiDau::find($purpose);
                if ($giaiDau) {
                    $giaiDau->update(['TrangThai' => 'HetHan']);
                }
            }

            DB::commit();

            if ($user->Email) {
                $emailNhan = $user->Email;
                $hoTenNhan = $user->HoTen;

                dispatch(function () use ($emailNhan, $hoTenNhan, $cacVeVuaTao, $danhSachMaHoaDon, $htmlTatCaHoaDonEmail, $laThanhToan100) {
                    try {
                        $labelTienVe = $laThanhToan100 ? 'Đã thanh toán:' : 'Đã cọc:';
                        $htmlVe = '';
                        foreach ($cacVeVuaTao as $ve) {
                            $qrUrl = "https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=6&data=" . urlencode($ve['maVe']);
                            $htmlVe .= "
                                <div style='border:1px solid #cbd5e1; padding:16px; margin-bottom:15px; border-radius:10px; display:flex; align-items:center; justify-content:space-between; background:#ffffff;'>
                                    <div style='padding-right:15px;'>
                                        <h3 style='margin:0 0 10px 0; color:#10B981; font-size:18px;'>Mã vé: #{$ve['maVe']} <span style='font-size:13px; color:#475569;'>(HĐ #{$ve['maHoaDon']})</span></h3>
                                        <p style='margin:4px 0;'><strong>Sân:</strong> {$ve['tenSan']} ({$ve['cumSan']})</p>
                                        <p style='margin:4px 0;'><strong>Ngày:</strong> {$ve['ngay']} | <strong>Giờ:</strong> {$ve['gio']}</p>
                                        <hr style='border:0; border-top:1px dashed #cbd5e1; margin:10px 0;'/>
                                        <p style='margin:4px 0;'><strong>{$labelTienVe}</strong> {$ve['tienCoc']}</p>
                                    </div>
                                    <div style='text-align:center; border-left:1px dashed #cbd5e1; padding-left:15px;'>
                                        <img src='{$qrUrl}' alt='QR {$ve['maVe']}' style='width:120px; height:120px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;' />
                                        <div style='font-size:11px; color:#64748b; margin-top:5px;'>Quét mã khi đến sân</div>
                                    </div>
                                </div>
                            ";
                        }

                        $dsMaHDStr = implode(', #', $danhSachMaHoaDon);
                        if ($laThanhToan100) {
                            $subjectMail = "Hóa đơn dịch vụ đặt sân #{$dsMaHDStr} (Đã thanh toán 100%) & Vé Điện Tử - DN Football";
                            $bodyMail = "<h2>Hóa đơn dịch vụ đặt sân & Vé điện tử - DN Football</h2><p>Chào <strong>{$hoTenNhan}</strong>, cảm ơn bạn đã đặt sân và thanh toán đủ 100% giá trị hóa đơn. Dưới đây là <strong>Hóa đơn dịch vụ đặt sân (#{$dsMaHDStr})</strong> chính thức và <strong>Vé điện tử QR Code</strong> của bạn:</p>{$htmlTatCaHoaDonEmail}<h3 style='margin-top:24px; color:#0f172a;'>Danh sách Vé Điện Tử (Check-in tại sân):</h3>{$htmlVe}";
                        } else {
                            $subjectMail = "Phiếu xác nhận đặt cọc #{$dsMaHDStr} & Vé Điện Tử - DN Football";
                            $bodyMail = "<h2>Phiếu xác nhận đặt cọc & Vé điện tử - DN Football</h2><p>Chào <strong>{$hoTenNhan}</strong>, cảm ơn bạn đã đặt sân. Dưới đây là <strong>Phiếu xác nhận đặt cọc (#{$dsMaHDStr})</strong> và <strong>Vé điện tử QR Code</strong> của bạn. Hóa đơn điện tử chính thức sẽ được gửi sau khi bạn hoàn thành trận đấu:</p>{$htmlTatCaHoaDonEmail}<h3 style='margin-top:24px; color:#0f172a;'>Danh sách Vé Điện Tử (Check-in tại sân):</h3>{$htmlVe}";
                        }

                        Mail::html($bodyMail, function ($message) use ($emailNhan, $subjectMail) {
                            $message->to($emailNhan)->subject($subjectMail);
                        });
                    } catch (\Exception $mailEx) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail đặt sân online: ' . $mailEx->getMessage());
                    }
                })->afterResponse();
            }

            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            $msgThanhCong = count($danhSachMaHoaDon) > 1
                ? 'Đặt sân thành công! Hệ thống đã tự động tách thành ' . count($danhSachMaHoaDon) . ' hóa đơn riêng theo từng Cụm sân.'
                : ($laThanhToan100
                    ? 'Đặt sân & thanh toán đủ 100% hóa đơn thành công! Số dư ví đã được trừ.'
                    : 'Đặt sân thành công! Số dư ví đã được trừ.');

            return response()->json([
                'success'          => true,
                'message'          => $msgThanhCong,
                'da_thanh_toan_du' => $laThanhToan100,
                'ma_hoa_don'       => $danhSachMaHoaDon[0] ?? null,
                'ma_hoa_dons'      => $danhSachMaHoaDon,
                'data'             => $cacVeVuaTao
            ]);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => $e->getMessage()]);
        }
    }

    public function layDanhSachDaDat(Request $request)
    {
        $maSanBong = $request->query('ma_san_bong', $request->query('id_san_bong'));
        $maCumSan  = $request->query('cum_san_id', $request->query('ma_cum_san'));
        $today     = now()->toDateString();

        $query = DatSan::where('TrangThai', '!=', 'DaHuy')
                    ->whereDate('NgayDa', '>=', $today);

        if ($maCumSan) {
            $sanIds = SanBong::where('MaCumSan', $maCumSan)->pluck('MaSanBong');
            $query->whereIn('MaSanBong', $sanIds);
        } elseif ($maSanBong) {
            $query->where('MaSanBong', $maSanBong);
        }

        $daDat = $query->get(['MaSanBong', 'NgayDa', 'MaKhungGio'])
                    ->map(function ($item) {
                        return [
                            'MaSanBong'   => $item->MaSanBong,
                            'NgayDa'      => $item->NgayDa,
                            'MaKhungGio'  => $item->MaKhungGio,
                            'ID_KhungGio' => $item->MaKhungGio,
                        ];
                    });

        return response()->json([
            'success' => true,
            'data'    => $daDat
        ]);
    }

    public function layDanhSachCuaToi(Request $request)
    {
        // Tự động gộp các hóa đơn giải đấu bị tách lẻ thành 1 hóa đơn duy nhất
        self::gopHoaDonGiaiDauBiTach();

        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);

        $danhSach = DatSan::with(['sanBong.cumSan', 'khungGio', 'giaiDau', 'danhGia', 'chiTietHoaDon', 'hoaDonDatSan.khuyenMai'])
                        ->where('MaNguoiDung', $user->MaNguoiDung)
                        ->orderBy('NgayDa', 'desc')
                        ->get();

        return response()->json(['success' => true, 'data' => $danhSach]);
    }

    public function huySanPhongTrao(Request $request, $id)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);

        $datSan = DatSan::with(['khungGio', 'sanBong.cumSan', 'chiTietHoaDon'])
                        ->where('MaDatSan', $id)
                        ->where('MaNguoiDung', $user->MaNguoiDung)
                        ->first();

        if (!$datSan) return response()->json(['success' => false, 'message' => 'Không tìm thấy lịch đặt!']);
        if ($datSan->MaGiaiDau != null) return response()->json(['success' => false, 'message' => 'Đây là lịch đá giải. Vui lòng hủy theo toàn bộ giải đấu!']);
        if ($datSan->TrangThai !== 'DaCoc') return response()->json(['success' => false, 'message' => 'Chỉ có thể hủy tự động đối với sân ở trạng thái Đã cọc!']);

        $thoiGianDa = Carbon::parse($datSan->NgayDa . ' ' . $datSan->khungGio->GioBatDau);

        if (now()->diffInHours($thoiGianDa, false) < 10) {
            $contact = self::layLienHeQuanLyCumSan(
                $datSan->sanBong?->MaCumSan,
                $datSan->sanBong?->cumSan?->TenCumSan
            );
            return response()->json(array_merge([
                'success' => false,
                'message' => 'Đã quá hạn hủy miễn phí (phải hủy trước 10 tiếng). Vui lòng tạo Yêu cầu hủy gấp!'
            ], $contact));
        }

        DB::beginTransaction();
        try {
            $tienHoan = $datSan->TienCoc;
            $maHoaDon = $datSan->MaHoaDonDatSan;

            $datSan->update(['TrangThai' => 'DaHuy']);

            if ($maHoaDon) {
                self::dongBoHoaDonDatSan($maHoaDon);
            }

            $soDuTruoc = $user->SoDuVi;
            $soDuSau = $soDuTruoc + $tienHoan;
            $user->update(['SoDuVi' => $soDuSau]);

            GiaoDich::create([
                'MaNguoiDung'  => $user->MaNguoiDung,
                'LoaiGiaoDich' => 'HoanTienHuySan',
                'DongTien'     => 'Cong',
                'SoTien'       => $tienHoan,
                'SoDuTruoc'    => $soDuTruoc,
                'SoDuSau'      => $soDuSau,
                'NoiDung'      => "Hoàn cọc hủy sân phong trào: " . $datSan->sanBong->TenSan . " ngày " . Carbon::parse($datSan->NgayDa)->format('d/m/Y')
            ]);

            DB::commit();

            if ($user->Email) {
                $emailNhan  = $user->Email;
                $tenKhach   = $user->HoTen;
                $maVe       = 'PT-' . $datSan->MaDatSan;
                $tenSan     = $datSan->sanBong ? $datSan->sanBong->TenSan : 'Sân bóng';
                $tenCumSan  = ($datSan->sanBong && $datSan->sanBong->cumSan) ? $datSan->sanBong->cumSan->TenCumSan : 'DN Football';
                $ngayDa     = Carbon::parse($datSan->NgayDa)->format('d/m/Y');
                $gioDa      = $datSan->khungGio ? substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5) : '';
                $tienHoanStr = number_format($tienHoan, 0, ',', '.') . 'đ';
                $soDuSauStr  = number_format($soDuSau, 0, ',', '.') . 'đ';
                $thoiGianHuy = now()->format('H:i - d/m/Y');
                $hdLine      = $maHoaDon ? "<li><strong>Thuộc hóa đơn:</strong> #{$maHoaDon}</li>" : "";

                dispatch(function () use ($emailNhan, $tenKhach, $maVe, $tenSan, $tenCumSan, $ngayDa, $gioDa, $tienHoanStr, $soDuSauStr, $thoiGianHuy, $hdLine) {
                    try {
                        $html = "
                            <div style='font-family:Arial,sans-serif; max-width:620px; margin:0 auto; color:#0f172a; line-height:1.6; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;'>
                                <div style='background:#0b5d3b; color:#fff; padding:18px 22px;'>
                                    <h2 style='margin:0; font-size:18px;'>XÁC NHẬN HỦY SÂN & HOÀN CỌC (#{$maVe})</h2>
                                </div>
                                <div style='padding:20px 22px; background:#fff;'>
                                    <p style='margin-top:0;'>Xin chào <strong>{$tenKhach}</strong>,</p>
                                    <p>Hệ thống <strong>DN Football</strong> xác nhận bạn đã hủy lịch đặt sân thành công với thông tin chi tiết như sau:</p>
                                    <ul style='background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 18px 14px 32px;'>
                                        <li><strong>Mã vé:</strong> #{$maVe}</li>
                                        {$hdLine}
                                        <li><strong>Sân bóng:</strong> {$tenSan} ({$tenCumSan})</li>
                                        <li><strong>Thời gian đá:</strong> {$gioDa} ngày {$ngayDa}</li>
                                        <li><strong>Thời gian hủy:</strong> {$thoiGianHuy}</li>
                                    </ul>
                                    <div style='background:#ecfdf5; border:1px solid #a7f3d0; border-radius:8px; padding:12px 16px; margin-top:14px;'>
                                        <div><strong>Tiền cọc hoàn lại:</strong> <span style='color:#047857; font-weight:800; font-size:16px;'>+{$tienHoanStr}</span> (Đã cộng vào Ví điện tử DN Football)</div>
                                        <div style='margin-top:4px;'><strong>Số dư ví hiện tại:</strong> <strong style='color:#0f172a;'>{$soDuSauStr}</strong></div>
                                    </div>
                                    <p style='margin-top:16px; margin-bottom:0; color:#475569; font-size:13.5px;'>Cảm ơn bạn đã sử dụng dịch vụ của <strong>DN Football</strong>!</p>
                                </div>
                            </div>
                        ";
                        Mail::html($html, function ($message) use ($emailNhan, $maVe) {
                            $message->to($emailNhan)->subject("Xác nhận hủy vé đặt sân #{$maVe} & Hoàn cọc - DN Football");
                        });
                    } catch (\Exception $e) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail huySanPhongTrao: ' . $e->getMessage());
                    }
                })->afterResponse();
            }

            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            return response()->json(['success' => true, 'message' => 'Hủy sân thành công! Tiền cọc đã được hoàn vào ví.']);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    public function huySanGiaiDau(Request $request, $idGiaiDau)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);

        $giaiDau = GiaiDau::where('MaGiaiDau', $idGiaiDau)->where('MaNguoiDung', $user->MaNguoiDung)->first();
        if (!$giaiDau) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy giải đấu!']);
        }

        $tatCaTranDaCoc = DatSan::with(['khungGio', 'sanBong.cumSan', 'chiTietHoaDon'])
            ->where('MaGiaiDau', $idGiaiDau)
            ->where('TrangThai', 'DaCoc')
            ->get();

        if ($tatCaTranDaCoc->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Giải đấu này không còn lịch đặt hợp lệ để hủy!']);
        }

        // Lọc danh sách trận khách chọn hủy (nếu không truyền ma_dat_sans thì mặc định hủy toàn bộ)
        $selectedIds = $request->input('ma_dat_sans', []);
        if (is_array($selectedIds) && count($selectedIds) > 0) {
            $selectedStrIds = array_map('strval', $selectedIds);
            $cacTranCanHuy = $tatCaTranDaCoc->filter(function ($ds) use ($selectedStrIds) {
                return in_array((string) $ds->MaDatSan, $selectedStrIds, true);
            })->values();
        } else {
            $cacTranCanHuy = $tatCaTranDaCoc;
        }

        if ($cacTranCanHuy->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Vui lòng chọn ít nhất 1 trận ở trạng thái Đã cọc để hủy!']);
        }

        // KIỂM TRA ĐIỀU KIỆN TỐI THIỂU 5 TRẬN CỦA GIẢI ĐẤU:
        // Hoặc hủy hết (còn 0 trận hoạt động), hoặc số trận còn lại phải >= 5
        $tongTranHoatDong = DatSan::where('MaGiaiDau', $idGiaiDau)
            ->whereIn('TrangThai', ['DaCoc', 'HoanThanh'])
            ->count();
        $soTranHuy = $cacTranCanHuy->count();
        $soTranConLai = $tongTranHoatDong - $soTranHuy;

        if ($soTranConLai > 0 && $soTranConLai < 5) {
            return response()->json([
                'success' => false,
                'message' => "Theo quy định, giải đấu phải duy trì tối thiểu 5 trận. Nếu hủy {$soTranHuy} trận sẽ chỉ còn {$soTranConLai} trận. Vui lòng bỏ chọn bớt hoặc chọn hủy toàn bộ giải đấu!"
            ]);
        }

        // Kiểm tra điều kiện thời gian: Trận sớm nhất trong các trận chọn hủy phải còn trước >= 7 ngày
        $tranSomNhat = $cacTranCanHuy->sortBy(function ($ds) {
            return Carbon::parse($ds->NgayDa . ' ' . $ds->khungGio->GioBatDau);
        })->first();

        $thoiGianDa = Carbon::parse($tranSomNhat->NgayDa . ' ' . $tranSomNhat->khungGio->GioBatDau);
        if (now()->diffInDays($thoiGianDa, false) < 7) {
            $contact = self::layLienHeQuanLyCumSan(
                $giaiDau->MaCumSan ?? $tranSomNhat->sanBong?->MaCumSan,
                $tranSomNhat->sanBong?->cumSan?->TenCumSan
            );
            return response()->json(array_merge([
                'success' => false,
                'message' => 'Đã quá hạn hủy lịch giải đấu miễn phí (phải trước 7 ngày thi đấu). Vui lòng tạo Yêu cầu hủy gấp!'
            ], $contact));
        }

        $idsCanHuy = $cacTranCanHuy->pluck('MaDatSan')->map(fn($id) => (string) $id)->toArray();
        $laHuyToanBo = ($soTranConLai === 0);

        DB::beginTransaction();
        try {
            $tongTienHoan = (float) $cacTranCanHuy->sum('TienCoc');
            $maHoaDonIds = $cacTranCanHuy->pluck('MaHoaDonDatSan')->filter()->unique();

            DatSan::whereIn('MaDatSan', $idsCanHuy)
                ->where('TrangThai', 'DaCoc')
                ->update(['TrangThai' => 'DaHuy']);

            if ($laHuyToanBo) {
                $coTranKhac = DatSan::where('MaGiaiDau', $idGiaiDau)
                    ->where('TrangThai', '!=', 'DaHuy')
                    ->exists();
                if (!$coTranKhac) {
                    $giaiDau->update(['TrangThai' => 'DaHuy']);
                }
            }

            foreach ($maHoaDonIds as $maHD) {
                self::dongBoHoaDonDatSan($maHD);
            }

            $soDuTruoc = $user->SoDuVi;
            $soDuSau = $soDuTruoc + $tongTienHoan;
            $user->update(['SoDuVi' => $soDuSau]);

            $noiDungGD = $laHuyToanBo
                ? "Hoàn cọc hủy toàn bộ giải đấu: {$giaiDau->TenGiaiDau} ({$soTranHuy} trận)"
                : "Hoàn cọc hủy {$soTranHuy} trận trong giải đấu: {$giaiDau->TenGiaiDau}";

            GiaoDich::create([
                'MaNguoiDung'  => $user->MaNguoiDung,
                'LoaiGiaoDich' => 'HoanTienHuySan',
                'DongTien'     => 'Cong',
                'SoTien'       => $tongTienHoan,
                'SoDuTruoc'    => $soDuTruoc,
                'SoDuSau'      => $soDuSau,
                'NoiDung'      => $noiDungGD
            ]);

            DB::commit();

            if ($user->Email) {
                $emailNhan    = $user->Email;
                $tenKhach     = $user->HoTen;
                $maGiai       = $giaiDau->MaGiaiDau;
                $tenGiai      = $giaiDau->TenGiaiDau;
                $tongHoanStr  = number_format($tongTienHoan, 0, ',', '.') . 'đ';
                $soDuSauStr   = number_format($soDuSau, 0, ',', '.') . 'đ';
                $thoiGianHuy  = now()->format('H:i - d/m/Y');
                $dsMaHDStr    = $maHoaDonIds->isNotEmpty() ? ('#' . implode(', #', $maHoaDonIds->toArray())) : '';

                $dsTranHtml = '';
                foreach ($cacTranCanHuy as $dsItem) {
                    $tenSanItem = $dsItem->sanBong ? $dsItem->sanBong->TenSan : 'Sân bóng';
                    $cumSanItem = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->TenCumSan : '';
                    $ngayItem   = Carbon::parse($dsItem->NgayDa)->format('d/m/Y');
                    $gioItem    = $dsItem->khungGio ? substr($dsItem->khungGio->GioBatDau, 0, 5) . ' - ' . substr($dsItem->khungGio->GioKetThuc, 0, 5) : '';
                    $cocItem    = number_format($dsItem->TienCoc, 0, ',', '.') . 'đ';
                    $dsTranHtml .= "<li style='margin-bottom:4px;'><strong>{$tenSanItem}</strong> ({$cumSanItem}) — {$gioItem} ngày {$ngayItem} (Cọc: <strong>{$cocItem}</strong>)</li>";
                }

                $tieuDeMail = $laHuyToanBo
                    ? "XÁC NHẬN HỦY GIẢI ĐẤU & HOÀN CỌC (#GD-{$maGiai})"
                    : "XÁC NHẬN HỦY {$soTranHuy} TRẬN GIẢI ĐẤU (#GD-{$maGiai})";
                $moTaMail = $laHuyToanBo
                    ? "Hệ thống <strong>DN Football</strong> xác nhận bạn đã hủy toàn bộ giải đấu <strong>{$tenGiai} (#GD-{$maGiai})</strong> gồm <strong>{$soTranHuy} trận</strong> vào lúc {$thoiGianHuy}:"
                    : "Hệ thống <strong>DN Football</strong> xác nhận bạn đã hủy <strong>{$soTranHuy} trận</strong> dưới đây thuộc giải đấu <strong>{$tenGiai} (#GD-{$maGiai})</strong> vào lúc {$thoiGianHuy} (còn lại <strong>{$soTranConLai} trận</strong> vẫn giữ nguyên hiệu lực):";
                $subjectMail = $laHuyToanBo
                    ? "Xác nhận hủy giải đấu #GD-{$maGiai} & Hoàn cọc - DN Football"
                    : "Xác nhận hủy {$soTranHuy} trận giải đấu #GD-{$maGiai} & Hoàn cọc - DN Football";

                dispatch(function () use ($emailNhan, $tenKhach, $tieuDeMail, $moTaMail, $subjectMail, $tongHoanStr, $soDuSauStr, $dsMaHDStr, $dsTranHtml) {
                    try {
                        $hdLine = $dsMaHDStr ? "<div><strong>Mã hóa đơn liên quan:</strong> {$dsMaHDStr}</div>" : "";
                        $html = "
                            <div style='font-family:Arial,sans-serif; max-width:640px; margin:0 auto; color:#0f172a; line-height:1.6; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;'>
                                <div style='background:#0b5d3b; color:#fff; padding:18px 22px;'>
                                    <h2 style='margin:0; font-size:18px;'>{$tieuDeMail}</h2>
                                </div>
                                <div style='padding:20px 22px; background:#fff;'>
                                    <p style='margin-top:0;'>Xin chào <strong>{$tenKhach}</strong>,</p>
                                    <p>{$moTaMail}</p>
                                    {$hdLine}
                                    <ul style='background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 18px 14px 32px; margin-top:10px;'>
                                        {$dsTranHtml}
                                    </ul>
                                    <div style='background:#ecfdf5; border:1px solid #a7f3d0; border-radius:8px; padding:12px 16px; margin-top:14px;'>
                                        <div><strong>Tổng tiền cọc hoàn lại:</strong> <span style='color:#047857; font-weight:800; font-size:16px;'>+{$tongHoanStr}</span> (Đã cộng vào Ví điện tử DN Football)</div>
                                        <div style='margin-top:4px;'><strong>Số dư ví hiện tại:</strong> <strong style='color:#0f172a;'>{$soDuSauStr}</strong></div>
                                    </div>
                                    <p style='margin-top:16px; margin-bottom:0; color:#475569; font-size:13.5px;'>Cảm ơn bạn đã sử dụng dịch vụ của <strong>DN Football</strong>!</p>
                                </div>
                            </div>
                        ";
                        Mail::html($html, function ($message) use ($emailNhan, $subjectMail) {
                            $message->to($emailNhan)->subject($subjectMail);
                        });
                    } catch (\Exception $e) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail huySanGiaiDau: ' . $e->getMessage());
                    }
                })->afterResponse();
            }

            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            $msgSuccess = $laHuyToanBo
                ? 'Hủy toàn bộ giải đấu thành công! Toàn bộ tiền cọc đã được hoàn vào ví.'
                : "Đã hủy thành công {$soTranHuy} trận trong giải đấu (còn lại {$soTranConLai} trận) và hoàn " . number_format($tongTienHoan, 0, ',', '.') . "đ vào ví!";

            return response()->json(['success' => true, 'message' => $msgSuccess]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    public function layDanhSachAdmin(Request $request)
    {
        $userDangNhap = auth()->user();

        $query = DatSan::with(['nguoiDung', 'nhanVienXuLy', 'sanBong.cumSan', 'khungGio', 'giaiDau', 'chiTietHoaDon', 'hoaDonDatSan.khuyenMai']);

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            $query->whereHas('sanBong', function ($q) use ($userDangNhap) {
                $q->where('MaCumSan', $userDangNhap->MaCumSan);
            });
        }

        $danhSach = $query->orderBy('NgayDa', 'desc')
                          ->orderBy('MaKhungGio', 'asc')
                          ->get();

        return response()->json(['success' => true, 'data' => $danhSach]);
    }

    public function guiOtpHuySanGuest(Request $request, $id)
    {
        $datSan = DatSan::with(['sanBong.cumSan', 'khungGio'])->find($id);
        if (!$datSan) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy dữ liệu đặt sân!']);
        }

        if ($datSan->MaNguoiDung !== null) {
            return response()->json(['success' => false, 'message' => 'Đây là lịch của khách có tài khoản, không cần dùng OTP!']);
        }

        if ($datSan->TrangThai !== 'DaCoc') {
            return response()->json(['success' => false, 'message' => 'Chỉ có thể hủy sân đang ở trạng thái Đã cọc!']);
        }

        if (!$datSan->EmailNguoiDat) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy địa chỉ Email của khách vãng lai này!']);
        }

        $otp = (string) rand(100000, 999999);
        \Illuminate\Support\Facades\Cache::put('guest_cancel_otp_' . $datSan->MaDatSan, $otp, now()->addMinutes(5));

        $tenSan = $datSan->sanBong ? $datSan->sanBong->TenSan : 'Sân bóng';
        $cumSan = ($datSan->sanBong && $datSan->sanBong->cumSan) ? $datSan->sanBong->cumSan->TenCumSan : '';
        $ngayDa = date('d/m/Y', strtotime($datSan->NgayDa));
        $gioDa = $datSan->khungGio ? substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5) : '';
        $tienCoc = number_format($datSan->TienCoc, 0, ',', '.') . 'đ';

        try {
            $noiDungMail = "
                <h2>Mã xác thực (OTP) hủy lịch đặt sân</h2>
                <p>Chào <strong>{$datSan->TenNguoiDat}</strong>,</p>
                <p>Hệ thống DN Football vừa nhận được yêu cầu hủy lịch đặt sân và hoàn tiền cọc cho vé <strong>#PT-{$datSan->MaDatSan}</strong>:</p>
                <ul>
                    <li><strong>Sân:</strong> {$tenSan} ({$cumSan})</li>
                    <li><strong>Thời gian:</strong> {$gioDa} ngày {$ngayDa}</li>
                    <li><strong>Số tiền cọc hoàn trả:</strong> {$tienCoc}</li>
                </ul>
                <p>Mã OTP xác nhận hủy sân của bạn là: <strong style='font-size: 20px; color: #e11d48; letter-spacing: 2px;'>{$otp}</strong></p>
                <p><em>Lưu ý: Mã này có hiệu lực trong vòng 5 phút. Vui lòng đọc mã này cho nhân viên/quản lý sân để hoàn tất thủ tục hủy sân.</em></p>
            ";

            Mail::html($noiDungMail, function ($message) use ($datSan) {
                $message->to($datSan->EmailNguoiDat)
                        ->subject('Mã OTP Xác Nhận Hủy Sân - DN Football');
            });

            return response()->json([
                'success' => true,
                'message' => 'Đã gửi mã OTP (hiệu lực 5 phút) tới email: ' . $datSan->EmailNguoiDat
            ]);
        } catch (\Exception $e) {
            return response()->json(['success' => false, 'message' => 'Lỗi gửi email OTP: ' . $e->getMessage()]);
        }
    }

    public function chotTrangThaiAdmin(Request $request, $id)
    {
        $userDangNhap = auth()->user();

        $request->validate(['trang_thai' => 'required|in:HoanThanh,KhongDen,DaHuy']);

        DB::beginTransaction();
        try {
            $datSan = DatSan::with(['sanBong.cumSan', 'khungGio', 'chiTietHoaDon', 'hoaDonDatSan'])->find($id);
            if (!$datSan) return response()->json(['success' => false, 'message' => 'Không tìm thấy dữ liệu đặt sân!']);

            if ($datSan->TrangThai !== 'DaCoc') {
                return response()->json(['success' => false, 'message' => 'Chỉ có thể chốt trạng thái đối với sân Đã cọc!']);
            }

            $tenSan = $datSan->sanBong ? $datSan->sanBong->TenSan : 'Sân bóng';
            $cumSan = ($datSan->sanBong && $datSan->sanBong->cumSan) ? $datSan->sanBong->cumSan->TenCumSan : '';
            $ngayDa = date('d/m/Y', strtotime($datSan->NgayDa));
            $gioDa = $datSan->khungGio ? substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5) : '';

            if ($request->trang_thai === 'DaHuy') {
                if ($datSan->MaNguoiDung !== null) {
                    // Khách thành viên -> Hoàn 100% cọc về Ví
                    $user = NguoiDung::find($datSan->MaNguoiDung);
                    if ($user) {
                        $tienHoan = $datSan->TienCoc;
                        $soDuTruoc = $user->SoDuVi;
                        $soDuSau = $soDuTruoc + $tienHoan;
                        $user->update(['SoDuVi' => $soDuSau]);

                        if ($tienHoan > 0) {
                            GiaoDich::create([
                                'MaNguoiDung'    => $user->MaNguoiDung,
                                'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung,
                                'LoaiGiaoDich'   => 'HoanTienHuySan',
                                'DongTien'       => 'Cong',
                                'SoTien'         => $tienHoan,
                                'SoDuTruoc'      => $soDuTruoc,
                                'SoDuSau'        => $soDuSau,
                                'NoiDung'        => "Hỗ trợ hủy lịch gấp và hoàn cọc vào ví: " . $tenSan
                            ]);
                        }
                    }
                } else {
                    // Khách vãng lai & Đặt sân hộ -> Kiểm tra OTP gửi qua EmailNguoiDat
                    $otpInput = trim($request->input('otp', ''));
                    $cachedOtp = \Illuminate\Support\Facades\Cache::get('guest_cancel_otp_' . $datSan->MaDatSan);

                    if (!$otpInput || !$cachedOtp || $otpInput !== (string) $cachedOtp) {
                        DB::rollBack();
                        return response()->json([
                            'success' => false,
                            'message' => 'Mã OTP không chính xác hoặc đã bị hết hạn!<br>Vui lòng kiểm tra lại.'
                        ]);
                    }

                    \Illuminate\Support\Facades\Cache::forget('guest_cancel_otp_' . $datSan->MaDatSan);
                }
            }

            $maHoaDon = $datSan->MaHoaDonDatSan;
            $giamGiaSuCo = 0;
            $lyDoSuCo = trim((string) $request->input('ly_do_su_co', ''));

            // CHỈ QUẢN LÝ SÂN mới được nhập giảm giá sự cố khi chốt Hoàn thành
            if ($request->trang_thai === 'HoanThanh' && $userDangNhap->VaiTro === 'QuanLySan') {
                $giamGiaInput = (float) $request->input('giam_gia_su_co', 0);
                if ($giamGiaInput > 0) {
                    $giamToiDa = (float) $datSan->TongTien;
                    if ($giamGiaInput > $giamToiDa) {
                        DB::rollBack();
                        return response()->json([
                            'success' => false,
                            'message' => 'Số tiền giảm sự cố không được vượt quá phần còn lại của ca đá (' . number_format($giamToiDa, 0, ',', '.') . 'đ). Nếu muốn hoàn cả cọc, vui lòng dùng nút Hủy sân & Hoàn tiền!'
                        ]);
                    }
                    if ($lyDoSuCo === '') {
                        DB::rollBack();
                        return response()->json([
                            'success' => false,
                            'message' => 'Vui lòng nhập lý do sự cố khi áp dụng giảm giá trực tiếp!'
                        ]);
                    }
                    $giamGiaSuCo = $giamGiaInput;
                }
            }

            $updateData = [
                'TrangThai'      => $request->trang_thai,
                'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung
            ];

            if ($giamGiaSuCo > 0) {
                $giaMoi = max(0, (float) $datSan->TongTien - $giamGiaSuCo);
                $updateData['TongTien'] = $giaMoi;
            }

            $datSan->update($updateData);

            if ($maHoaDon) {
                if ($giamGiaSuCo > 0) {
                    DB::table('ChiTietHoaDon')
                        ->where('MaHoaDonDatSan', $maHoaDon)
                        ->where('MaDatSan', $datSan->MaDatSan)
                        ->update(['DonGia' => $updateData['TongTien']]);
                }

                self::dongBoHoaDonDatSan($maHoaDon);

                // Ràng buộc an toàn: Tổng tiền hóa đơn sau giảm không được nhỏ hơn tổng tiền khách đã cọc
                if ($giamGiaSuCo > 0) {
                    $hdSauDongBo = HoaDonDatSan::with('datSans')->find($maHoaDon);
                    if ($hdSauDongBo) {
                        $tongCocHD = (float) $hdSauDongBo->datSans->where('TrangThai', '!=', 'DaHuy')->sum('TienCoc');
                        if ((float) $hdSauDongBo->TongTien < $tongCocHD) {
                            DB::rollBack();
                            return response()->json([
                                'success' => false,
                                'message' => 'Tổng tiền hóa đơn sau khi giảm (' . number_format($hdSauDongBo->TongTien, 0, ',', '.') . 'đ) nhỏ hơn số tiền khách đã cọc (' . number_format($tongCocHD, 0, ',', '.') . 'đ). Vui lòng giảm số tiền nhỏ hơn!'
                            ]);
                        }
                    }
                }
            }

            if ($datSan->MaGiaiDau != null) {
                $giaiDau = GiaiDau::find($datSan->MaGiaiDau);
                if ($giaiDau) {
                    $conTranDaCoc = DatSan::where('MaGiaiDau', $giaiDau->MaGiaiDau)
                                          ->where('TrangThai', 'DaCoc')
                                          ->exists();
                    if (!$conTranDaCoc) {
                        $coTranDaXong = DatSan::where('MaGiaiDau', $giaiDau->MaGiaiDau)
                                              ->whereIn('TrangThai', ['HoanThanh', 'KhongDen'])
                                              ->exists();
                        $giaiDau->update(['TrangThai' => $coTranDaXong ? 'HoanThanh' : 'DaHuy']);
                    }
                }
            }
            
            if ($datSan->MaNguoiDung !== null) {
                $tieuDe = '';
                $noiDung = '';

                if ($request->trang_thai === 'HoanThanh') {
                    $tieuDe = 'Trận đấu đã hoàn thành';
                    $noiDung = "Trận đấu tại {$tenSan} lúc {$gioDa} ngày {$ngayDa} đã hoàn tất. Cảm ơn bạn đã sử dụng dịch vụ!";
                } else if ($request->trang_thai === 'KhongDen') {
                    $tieuDe = 'Vắng mặt và mất cọc';
                    $noiDung = "Hệ thống ghi nhận bạn đã không đến nhận sân tại {$tenSan} lúc {$gioDa} ngày {$ngayDa}. Tiền cọc của lịch đặt này sẽ không được hoàn lại theo quy định.";
                } else if ($request->trang_thai === 'DaHuy') {
                    $tieuDe = 'Lịch đặt sân đã bị hủy';
                    $noiDung = "Ban quản lý đã hỗ trợ hủy lịch đặt sân tại {$tenSan} lúc {$gioDa} ngày {$ngayDa}. Số tiền cọc " . number_format($datSan->TienCoc, 0, ',', '.') . "đ đã được hoàn lại vào ví của bạn.";
                }

                ThongBao::create([
                    'MaNguoiDung'  => $datSan->MaNguoiDung,
                    'TieuDe'       => $tieuDe,
                    'NoiDung'      => $noiDung,
                    'LoaiThongBao' => 'DatSan'
                ]);
            }

            DB::commit();

            // 1. GỬI EMAIL XÁC NHẬN HỦY SÂN & HOÀN CỌC (CHO CẢ KHÁCH THÀNH VIÊN LẪN VÃNG LAI)
            if ($request->trang_thai === 'DaHuy') {
                $laThanhVien = ($datSan->MaNguoiDung !== null);
                $userHuy = $laThanhVien ? NguoiDung::find($datSan->MaNguoiDung) : null;
                $emailHuy = $laThanhVien ? ($userHuy->Email ?? null) : $datSan->EmailNguoiDat;
                $tenNguoiDatHuy = $laThanhVien ? ($userHuy->HoTen ?? 'Quý khách') : ($datSan->TenNguoiDat ?: 'Quý khách');

                if ($emailHuy) {
                    $maDatSanHuy = $datSan->MaDatSan;
                    $tienCocStr = number_format($datSan->TienCoc, 0, ',', '.') . 'đ';
                    $tenSanHuy = $tenSan;
                    $cumSanHuy = $cumSan;
                    $gioDaHuy = $gioDa;
                    $ngayDaHuy = $ngayDa;
                    $noiHoanTien = $laThanhVien ? 'đã được hoàn lại vào Ví điện tử DN Football của bạn' : 'được hoàn trả trực tiếp theo quy định';

                    dispatch(function () use ($emailHuy, $tenNguoiDatHuy, $maDatSanHuy, $tienCocStr, $tenSanHuy, $cumSanHuy, $gioDaHuy, $ngayDaHuy, $noiHoanTien) {
                        try {
                            $mailHuy = "
                                <h2>Xác nhận hủy lịch đặt sân thành công</h2>
                                <p>Chào <strong>{$tenNguoiDatHuy}</strong>,</p>
                                <p>Lịch đặt sân <strong>#PT-{$maDatSanHuy}</strong> tại <strong>{$tenSanHuy} ({$cumSanHuy})</strong> lúc <strong>{$gioDaHuy} ngày {$ngayDaHuy}</strong> đã được hủy thành công.</p>
                                <p><strong>Số tiền cọc hoàn lại:</strong> <span style='color:#10b981; font-weight:bold;'>{$tienCocStr}</span> ({$noiHoanTien}).</p>
                                <p>Cảm ơn bạn đã sử dụng dịch vụ của DN Football!</p>
                            ";
                            Mail::html($mailHuy, function ($message) use ($emailHuy, $maDatSanHuy) {
                                $message->to($emailHuy)
                                        ->subject('Xác nhận hủy vé đặt sân #PT-' . $maDatSanHuy . ' - DN Football');
                            });
                        } catch (\Exception $mailEx) {
                            \Illuminate\Support\Facades\Log::error('Lỗi gửi mail hủy sân: ' . $mailEx->getMessage());
                        }
                    })->afterResponse();
                }
            }

            // 2. GỬI EMAIL KHI CẢ HÓA ĐƠN ĐÃ KẾT THÚC (HOÀN THÀNH HOẶC KHÔNG ĐẾN)
            if (in_array($request->trang_thai, ['HoanThanh', 'KhongDen']) && $maHoaDon) {
                $maDatSanId = $datSan->MaDatSan;
                $tenSanCopy = $tenSan;
                $cumSanCopy = $cumSan;

                dispatch(function () use ($maHoaDon, $maDatSanId, $tenSanCopy, $cumSanCopy, $giamGiaSuCo, $lyDoSuCo) {
                    $hdCheck = HoaDonDatSan::with(['nguoiDung', 'khuyenMai', 'datSans.sanBong.cumSan', 'datSans.sanBong.loaiSan', 'datSans.khungGio', 'datSans.giaiDau'])
                        ->where('MaHoaDonDatSan', $maHoaDon)
                        ->first();

                    // Chỉ gửi khi CẢ HÓA ĐƠN không còn trận nào Đã cọc
                    if (!$hdCheck || $hdCheck->datSans->contains('TrangThai', 'DaCoc')) {
                        return;
                    }

                    $dsRef = $hdCheck->datSans->firstWhere('MaDatSan', $maDatSanId) ?? $hdCheck->datSans->first();
                    $emailNhanHD = $hdCheck->nguoiDung ? $hdCheck->nguoiDung->Email : ($dsRef->EmailNguoiDat ?? null);
                    $tenKhachHD  = $hdCheck->nguoiDung ? $hdCheck->nguoiDung->HoTen : ($dsRef->TenNguoiDat ?: 'Quý khách');

                    if (!$emailNhanHD) {
                        return;
                    }

                    try {
                        $hoaDonHtml = self::buildEmailHoaDonTuModel($hdCheck);

                        // NHÁNH A: CÓ ÍT NHẤT 1 TRẬN HOÀN THÀNH -> Gửi Hóa đơn tất toán & Lời cảm ơn
                        if ($hdCheck->datSans->contains('TrangThai', 'HoanThanh')) {
                            $laGiaiDau  = ($dsRef && $dsRef->MaGiaiDau !== null && $dsRef->giaiDau);
                            $loiChuc    = $laGiaiDau
                                ? "Chúc mừng Quý khách và Ban tổ chức đã hoàn thành trọn vẹn mùa giải <strong>{$dsRef->giaiDau->TenGiaiDau}</strong> tại <strong>{$cumSanCopy}</strong>! Chúc các cầu thủ luôn giữ vững ngọn lửa đam mê, sức khỏe dồi dào và gặt hái thêm nhiều thành công mới."
                                : "Cảm ơn bạn và đội bóng đã lựa chọn thi đấu tại <strong>{$tenSanCopy} ({$cumSanCopy})</strong>! Chúc bạn cùng anh em đội bóng luôn tràn đầy năng lượng, giữ vững phong độ và có thật nhiều trận cầu mãn nhãn.";

                            $goiYDanhGia = ($dsRef && $dsRef->MaNguoiDung !== null)
                                ? "<p style='margin: 12px 0 0 0; font-size: 13.5px; color: #334155;'>⭐ <em>Nếu hài lòng với chất lượng mặt cỏ và dịch vụ tại cơ sở, bạn đừng quên truy cập mục <strong>Lịch sử đặt sân</strong> trên website để gửi đánh giá cho <strong>{$cumSanCopy}</strong> nhé!</em></p>"
                                : "";

                            $ghiChuSuCoMailHtml = ($giamGiaSuCo > 0)
                                ? "<div style='background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 12px 16px; margin: 12px 0; font-size: 13.5px; color: #92400e;'><strong>Thông báo điều chỉnh giá do sự cố:</strong> Cơ sở đã giảm trực tiếp <strong>" . number_format($giamGiaSuCo, 0, ',', '.') . "đ</strong> vào đơn giá ca sân này (Lý do: <em>{$lyDoSuCo}</em>). Xin lỗi quý khách vì sự bất tiện này!</div>"
                                : "";

                            $noiDungMail = "
                                <div style='font-family: Arial, sans-serif; max-width: 880px; margin: 0 auto; color: #0f172a; line-height: 1.6;'>
                                    <div style='background: linear-gradient(135deg, #0b5d3b 0%, #15803d 100%); color: #ffffff; padding: 20px 24px; border-radius: 10px 10px 0 0;'>
                                        <h2 style='margin: 0; font-size: 19px; text-transform: uppercase;'>HÓA ĐƠN TẤT TOÁN DỊCH VỤ ĐẶT SÂN (#{$maHoaDon})</h2>
                                        <div style='font-size: 13px; opacity: 0.92; margin-top: 4px;'>Hệ thống sân bóng đá trực tuyến DN Football — Đà Nẵng</div>
                                    </div>
                                    <div style='padding: 20px 24px; border: 1px solid #cbd5e1; border-top: none; border-radius: 0 0 10px 10px; background: #ffffff;'>
                                        <p style='margin-top: 0;'>Xin chào <strong>{$tenKhachHD}</strong>,</p>
                                        <p>Hệ thống <strong>DN Football</strong> xác nhận lịch đặt sân thuộc Hóa đơn <strong>#{$maHoaDon}</strong> của bạn đã <strong>hoàn thành và tất toán đầy đủ 100%</strong>. Dưới đây là Hóa đơn điện tử chính thức để bạn lưu trữ và đối chiếu:</p>
                                        {$ghiChuSuCoMailHtml}
                                        {$hoaDonHtml}
                                        <div style='background: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #16a34a; border-radius: 8px; padding: 14px 18px; margin-top: 16px;'>
                                            <div style='color: #065f46; font-size: 14px;'>⚽ {$loiChuc}</div>
                                            {$goiYDanhGia}
                                        </div>
                                        <p style='margin-top: 18px; margin-bottom: 0; font-size: 13.5px; color: #475569;'>Hẹn gặp lại bạn và đội bóng ở những trận cầu tiếp theo tại <strong>DN Football</strong>!</p>
                                    </div>
                                </div>
                            ";

                            Mail::html($noiDungMail, function ($message) use ($emailNhanHD, $maHoaDon, $cumSanCopy) {
                                $message->to($emailNhanHD)
                                        ->subject("Hóa đơn điện tử #{$maHoaDon} (Đã tất toán) & Lời cảm ơn từ {$cumSanCopy} - DN Football");
                            });
                        }
                        // NHÁNH B: KHÔNG CÓ TRẬN HOÀN THÀNH, HÓA ĐƠN ĐÓNG Ở TRẠNG THÁI KHÔNG ĐẾN -> Gửi Email đối soát giữ cọc
                        elseif ($hdCheck->datSans->contains('TrangThai', 'KhongDen')) {
                            $tongCocGiuLai = number_format((float) $hdCheck->datSans->where('TrangThai', 'KhongDen')->sum('TienCoc'), 0, ',', '.') . 'đ';

                            $noiDungMail = "
                                <div style='font-family: Arial, sans-serif; max-width: 880px; margin: 0 auto; color: #0f172a; line-height: 1.6;'>
                                    <div style='background: linear-gradient(135deg, #475569 0%, #334155 100%); color: #ffffff; padding: 20px 24px; border-radius: 10px 10px 0 0;'>
                                        <h2 style='margin: 0; font-size: 19px; text-transform: uppercase;'>THÔNG BÁO CHỐT HÓA ĐƠN VẮNG MẶT (#{$maHoaDon})</h2>
                                        <div style='font-size: 13px; opacity: 0.92; margin-top: 4px;'>Hệ thống sân bóng đá trực tuyến DN Football — Đà Nẵng</div>
                                    </div>
                                    <div style='padding: 20px 24px; border: 1px solid #cbd5e1; border-top: none; border-radius: 0 0 10px 10px; background: #ffffff;'>
                                        <p style='margin-top: 0;'>Xin chào <strong>{$tenKhachHD}</strong>,</p>
                                        <p>Hệ thống <strong>DN Football</strong> ghi nhận bạn đã không đến nhận sân cho các lịch đặt thuộc Hóa đơn <strong>#{$maHoaDon}</strong> tại <strong>{$cumSanCopy}</strong>.</p>
                                        <div style='background: #fef2f2; border: 1px solid #fecaca; border-left: 4px solid #ef4444; border-radius: 8px; padding: 12px 16px; margin: 14px 0; font-size: 13.5px; color: #991b1b;'>
                                            Theo quy định đặt sân, số tiền đặt cọc <strong>{$tongCocGiuLai}</strong> sẽ không được hoàn lại và hóa đơn đã được chốt đóng (không phát sinh thêm khoản thu tại sân).
                                        </div>
                                        {$hoaDonHtml}
                                        <p style='margin-top: 16px; margin-bottom: 0; font-size: 13.5px; color: #475569;'>Nếu có nhầm lẫn hoặc cần hỗ trợ, vui lòng liên hệ trực tiếp Hotline cơ sở. Hẹn gặp lại bạn ở những lần đặt sân tiếp theo!</p>
                                    </div>
                                </div>
                            ";

                            Mail::html($noiDungMail, function ($message) use ($emailNhanHD, $maHoaDon, $cumSanCopy) {
                                $message->to($emailNhanHD)
                                        ->subject("Thông báo chốt vắng mặt & đối soát Hóa đơn #{$maHoaDon} - {$cumSanCopy}");
                            });
                        }
                    } catch (\Exception $mailEx) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail chốt hóa đơn: ' . $mailEx->getMessage());
                    }
                })->afterResponse();
            }

            if ($datSan->MaNguoiDung !== null) {
                broadcast(new \App\Events\UserDataUpdated($datSan->MaNguoiDung))->toOthers();
            }
            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            return response()->json(['success' => true, 'message' => 'Đã cập nhật trạng thái sân thành công!']);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    /**
     * 2. ADMIN / QUẢN LÝ / NHÂN VIÊN ĐẶT SÂN HỘ (Lưu trực tiếp vào TenNguoiDat, SDTNguoiDat, EmailNguoiDat như Khách vãng lai - Không tạo tài khoản)
     */
    public function datSanOffline(Request $request)
    {
        $userDangNhap = auth()->user();
        if (!in_array($userDangNhap->VaiTro, ['Admin', 'QuanLySan', 'NhanVien'])) {
            return response()->json(['success' => false, 'message' => 'Không có quyền thực hiện!'], 403);
        }

        $request->validate([
            'ho_ten'      => ['required', 'string', 'min:2', 'max:100', 'regex:/^[\p{L}\s]+$/u'],
            'sdt_khach'   => ['required', 'regex:/^0[0-9]{9}$/'],
            'email_khach' => ['required', 'email', 'max:100'],
            'tien_coc'    => ['required', 'numeric', 'min:0'],
            'slots'       => ['required', 'array', 'min:1']
        ], [
            'ho_ten.required'      => 'Vui lòng nhập họ và tên khách hàng!',
            'ho_ten.min'           => 'Họ và tên phải có ít nhất 2 ký tự!',
            'ho_ten.regex'         => 'Họ và tên chỉ được chứa chữ cái và khoảng trắng!',
            'sdt_khach.required'   => 'Vui lòng nhập số điện thoại khách hàng!',
            'sdt_khach.regex'      => 'Số điện thoại không hợp lệ (phải gồm 10 chữ số, bắt đầu bằng số 0)!',
            'email_khach.required' => 'Vui lòng nhập địa chỉ Email khách hàng!',
            'email_khach.email'    => 'Địa chỉ Email không đúng định dạng!',
            'tien_coc.required'    => 'Vui lòng nhập số tiền đặt cọc!',
            'slots.required'       => 'Giỏ hàng đặt sân đang trống!'
        ]);

        DB::beginTransaction();
        try {
            // BƯỚC A: Kiểm tra trùng lịch toàn bộ slots trước
            $failed_slots = [];
            $failed_messages = [];

            foreach ($request->slots as $slot) {
                $daDat = DatSan::where('MaSanBong', $slot['pitchId'])
                               ->where('NgayDa', $slot['dateDb'])
                               ->where('MaKhungGio', $slot['kgId'])
                               ->where('TrangThai', '!=', 'DaHuy')
                               ->lockForUpdate()
                               ->first();

                if ($daDat) {
                    $failed_slots[] = $slot['id'];
                    $failed_messages[] = "[{$slot['timeStr']} ngày {$slot['dateDisplay']}]";
                }
            }

            if (!empty($failed_slots)) {
                DB::rollBack();
                $msg_gop = implode(', ', $failed_messages);
                return response()->json([
                    'success'         => false,
                    'message'         => "Lỗi! Các khung giờ sau vừa bị khách hàng khác đặt mất: {$msg_gop}. Đã tự động gỡ khỏi giỏ!",
                    'failed_slot_ids' => $failed_slots
                ]);
            }

            $hoTenKhach = trim($request->ho_ten);
            $sdtKhach   = trim($request->sdt_khach);
            $emailKhach = trim($request->email_khach);

            $tongTienGocToanBo = array_reduce($request->slots, function ($carry, $s) {
                return $carry + (float) ($s['price'] ?? 0);
            }, 0);

            $clusterGroups = self::gomNhomSlotsTheoCumSan($request->slots);

            // BƯỚC B: Tách Hóa đơn theo từng Cụm sân và lưu thông tin vào TenNguoiDat, SDTNguoiDat, EmailNguoiDat (MaNguoiDung = null)
            $danhSachMaHoaDon = [];
            $cacVeVuaTao = [];
            $htmlTatCaHoaDonEmail = '';
            $tongCocDaPhanBo = 0;
            $groupKeys = array_keys($clusterGroups);
            $lastGroupKey = end($groupKeys);

            foreach ($clusterGroups as $maCumSan => $groupInfo) {
                $clusterSlots = $groupInfo['slots'];
                $tongTienGocCum = array_reduce($clusterSlots, fn($c, $s) => $c + (float) ($s['price'] ?? 0), 0);

                // Phân bổ tiền cọc của Cụm sân này theo tỷ lệ tiền sân
                if ($request->tien_coc <= 0 || $tongTienGocToanBo <= 0) {
                    $tienCocCumNay = 0;
                } elseif ($maCumSan === $lastGroupKey) {
                    $tienCocCumNay = max(0, (float) $request->tien_coc - $tongCocDaPhanBo);
                } else {
                    $tienCocCumNay = round(((float) $request->tien_coc) * ($tongTienGocCum / $tongTienGocToanBo));
                    $tongCocDaPhanBo += $tienCocCumNay;
                }

                // Tính thuế VAT 8% cho riêng Hóa đơn Cụm sân này
                $calc = self::tinhToanKhuyenMaiVaVAT($tongTienGocCum, null, null, $clusterSlots, $maCumSan);

                $hoaDon = HoaDonDatSan::create([
                    'MaNguoiDung'         => null,
                    'MaGiaoDich'          => null,
                    'MaKhuyenMai'         => null,
                    'TongTien'            => $calc['tong_tien_hoa_don'],
                    'ThueVAT'             => $calc['thue_vat'],
                    'PhuongThucThanhToan' => 'TienMat',
                    'TrangThai'           => 'DaCoc'
                ]);

                $danhSachMaHoaDon[] = $hoaDon->MaHoaDonDatSan;
                $cacVeCuaHoaDonNay = [];

                $soLuongSlotCum = count($clusterSlots);
                $tienCocMoiSlot = ($tienCocCumNay > 0 && $soLuongSlotCum > 0) ? round($tienCocCumNay / $soLuongSlotCum) : 0;

                foreach ($clusterSlots as $index => $slot) {
                    $giaKhungGio = (float) $slot['price'];
                    $cocThucTe = $tienCocMoiSlot;
                    if ($index === $soLuongSlotCum - 1) {
                        $cocThucTe = max(0, $tienCocCumNay - ($tienCocMoiSlot * ($soLuongSlotCum - 1)));
                    }

                    $veMoi = DatSan::create([
                        'MaNguoiDung'    => null,
                        'TenNguoiDat'    => $hoTenKhach,
                        'SDTNguoiDat'    => $sdtKhach,
                        'EmailNguoiDat'  => $emailKhach,
                        'MaSanBong'      => $slot['pitchId'],
                        'MaKhungGio'     => $slot['kgId'],
                        'MaGiaiDau'      => null,
                        'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung,
                        'NgayDa'         => $slot['dateDb'],
                        'TongTien'       => $giaKhungGio,
                        'TienCoc'        => $cocThucTe,
                        'TrangThai'      => 'DaCoc'
                    ]);

                    ChiTietHoaDon::create([
                        'MaHoaDonDatSan' => $hoaDon->MaHoaDonDatSan,
                        'MaDatSan'       => $veMoi->MaDatSan,
                        'DonGia'         => $giaKhungGio,
                    ]);

                    $thongTinVe = [
                        'maHoaDon' => $hoaDon->MaHoaDonDatSan,
                        'maVe'     => 'PT-' . $veMoi->MaDatSan,
                        'tenSan'   => $slot['pitchName'] ?? 'Sân bóng',
                        'cumSan'   => $slot['clusterName'] ?? $groupInfo['ten_cum_san'],
                        'ngay'     => $slot['dateDisplay'] ?? date('d/m/Y', strtotime($slot['dateDb'])),
                        'gio'      => $slot['timeStr'] ?? '',
                        'donGia'   => number_format($giaKhungGio, 0, ',', '.') . 'đ',
                        'tienCoc'  => number_format($cocThucTe, 0, ',', '.') . 'đ',
                        'conLai'   => number_format(max(0, $giaKhungGio - $cocThucTe), 0, ',', '.') . 'đ'
                    ];

                    $cacVeCuaHoaDonNay[] = $thongTinVe;
                    $cacVeVuaTao[] = $thongTinVe;
                }

                $hoaDon->load('datSans');
                $htmlTatCaHoaDonEmail .= self::buildEmailHoaDonHtml($hoaDon, $hoTenKhach, $sdtKhach, $cacVeCuaHoaDonNay, 0);
            }

            DB::commit();

            // Gửi Email Hóa đơn điện tử & Vé QR Code tới Email khách (chạy ngầm sau khi trả response)
            if ($emailKhach) {
                dispatch(function () use ($emailKhach, $hoTenKhach, $cacVeVuaTao, $danhSachMaHoaDon, $htmlTatCaHoaDonEmail) {
                    try {
                        $htmlVe = '';
                        foreach ($cacVeVuaTao as $ve) {
                            $qrUrl = "https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=6&data=" . urlencode($ve['maVe']);
                            $htmlVe .= "
                                <div style='border:1px solid #cbd5e1; padding:16px; margin-bottom:15px; border-radius:10px; display:flex; align-items:center; justify-content:space-between; background:#ffffff;'>
                                    <div style='padding-right:15px;'>
                                        <h3 style='margin:0 0 10px 0; color:#10B981; font-size:18px;'>Mã vé: #{$ve['maVe']} <span style='font-size:13px; color:#475569;'>(HĐ #{$ve['maHoaDon']})</span></h3>
                                        <p style='margin:4px 0;'><strong>Sân:</strong> {$ve['tenSan']} ({$ve['cumSan']})</p>
                                        <p style='margin:4px 0;'><strong>Ngày:</strong> {$ve['ngay']} | <strong>Giờ:</strong> {$ve['gio']}</p>
                                        <hr style='border:0; border-top:1px dashed #cbd5e1; margin:10px 0;'/>
                                        <p style='margin:4px 0;'><strong>Đã cọc:</strong> {$ve['tienCoc']}</p>
                                    </div>
                                    <div style='text-align:center; border-left:1px dashed #cbd5e1; padding-left:15px;'>
                                        <img src='{$qrUrl}' alt='QR {$ve['maVe']}' style='width:120px; height:120px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;' />
                                        <div style='font-size:11px; color:#64748b; margin-top:5px;'>Quét mã khi đến sân</div>
                                    </div>
                                </div>
                            ";
                        }

                        $dsMaHDStr = implode(', #', $danhSachMaHoaDon);
                        $noiDungMail = "
                            <h2>Phiếu xác nhận đặt cọc & Vé điện tử - DN Football</h2>
                            <p>Chào <strong>{$hoTenKhach}</strong>,</p>
                            <p>Cảm ơn bạn đã đặt sân trực tiếp tại quầy DN Football. Dưới đây là <strong>Phiếu xác nhận đặt cọc (#{$dsMaHDStr})</strong> và <strong>Vé điện tử QR Code</strong> của bạn:</p>
                            {$htmlTatCaHoaDonEmail}
                            <h3 style='margin-top:24px; color:#0f172a;'>Danh sách Vé Điện Tử (Check-in tại sân):</h3>
                            {$htmlVe}
                        ";

                        Mail::html($noiDungMail, function ($message) use ($emailKhach, $dsMaHDStr) {
                            $message->to($emailKhach)
                                    ->subject("Phiếu xác nhận đặt cọc #{$dsMaHDStr} & Vé Đặt Sân - DN Football");
                        });
                    } catch (\Exception $mailEx) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail đặt sân hộ: ' . $mailEx->getMessage());
                    }
                })->afterResponse();
            }

            broadcast(new \App\Events\SystemDataUpdated())->toOthers();
            broadcast(new \App\Events\AdminDataUpdated())->toOthers();

            return response()->json([
                'success'     => true,
                'message'     => 'Giữ sân thành công!',
                'ma_hoa_don'  => $danhSachMaHoaDon[0] ?? null,
                'ma_hoa_dons' => $danhSachMaHoaDon
            ]);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    public function thanhToanGuest(Request $request)
    {
        $request->validate([
            'ho_ten'      => ['required', 'string', 'min:2', 'max:100', 'regex:/^[\p{L}\s]+$/u'],
            'sdt_khach'   => ['required', 'regex:/^0[0-9]{9}$/'],
            'email_khach' => ['required', 'email', 'max:100'],
            'slots'       => ['required', 'array', 'min:1']
        ], [
            'ho_ten.required'      => 'Vui lòng nhập họ và tên!',
            'ho_ten.min'           => 'Họ và tên phải có ít nhất 2 ký tự!',
            'ho_ten.regex'         => 'Họ và tên chỉ được chứa chữ cái và khoảng trắng!',
            'sdt_khach.required'   => 'Vui lòng nhập số điện thoại!',
            'sdt_khach.regex'      => 'Số điện thoại không hợp lệ (phải gồm 10 chữ số, bắt đầu bằng số 0)!',
            'email_khach.required' => 'Vui lòng nhập địa chỉ Email!',
            'email_khach.email'    => 'Địa chỉ Email không đúng định dạng!',
            'slots.required'       => 'Giỏ hàng đặt sân đang trống!'
        ]);

        $toMins = function (string $t, bool $isEnd = false): int {
            [$h, $m] = array_map('intval', explode(':', substr($t, 0, 5)));
            $mins = $h * 60 + $m;
            return ($isEnd && $mins === 0) ? 1440 : $mins;
        };

        $validSlots = [];
        $failedSlots = [];
        $failedMessages = [];
        $tongTienCoc = 0;

        foreach ($request->slots as $slot) {
            $sanBong = SanBong::with('cumSan')->find($slot['pitchId']);
            $khungGio = KhungGio::find($slot['kgId']);

            if (
                !$sanBong || !$khungGio || $sanBong->TrangThai !== 'HoatDong' ||
                !$sanBong->cumSan || $sanBong->cumSan->TrangThai === 'BaoTri' || $sanBong->cumSan->deleted_at !== null
            ) {
                $failedSlots[] = $slot['id'] ?? null;
                $failedMessages[] = "[{$slot['timeStr']} ngày {$slot['dateDisplay']} - Sân tạm ngưng]";
                continue;
            }

            $s = $toMins($khungGio->GioBatDau, false);
            $e = $toMins($khungGio->GioKetThuc, true);
            $open = $toMins($sanBong->cumSan->GioMoCua, false);
            $close = $toMins($sanBong->cumSan->GioDongCua, true);

            if ($s < $open || $e > $close || $s >= $e) {
                $failedSlots[] = $slot['id'] ?? null;
                $failedMessages[] = "[{$slot['timeStr']} ngày {$slot['dateDisplay']} - Ngoài giờ hoạt động]";
                continue;
            }

            $giaTien = DB::table('GiaTien')
                ->where('MaCumSan', $sanBong->MaCumSan)
                ->where('MaLoaiSan', $sanBong->MaLoaiSan)
                ->where('MaKhungGio', $khungGio->MaKhungGio)
                ->first();

            if (!$giaTien || (float) $giaTien->SoTien <= 0) {
                $failedSlots[] = $slot['id'] ?? null;
                $failedMessages[] = "[{$slot['timeStr']} ngày {$slot['dateDisplay']} - Khung giờ ngừng kinh doanh]";
                continue;
            }

            $daDat = DatSan::where('MaSanBong', $slot['pitchId'])
                ->where('NgayDa', $slot['dateDb'])
                ->where('MaKhungGio', $khungGio->MaKhungGio)
                ->where('TrangThai', '!=', 'DaHuy')
                ->first();

            if ($daDat) {
                $failedSlots[] = $slot['id'] ?? null;
                $failedMessages[] = "[{$slot['timeStr']} ngày {$slot['dateDisplay']} - Đã có người đặt]";
                continue;
            }

            $giaThucTe = (float) $giaTien->SoTien;
            $slot['price'] = $giaThucTe;
            $tongTienCoc += round($giaThucTe * 0.3);
            $validSlots[] = $slot;
        }

        if (!empty($failedSlots)) {
            return response()->json([
                'success'         => false,
                'message'         => 'Rất tiếc! Các khung giờ sau không còn hợp lệ: ' . implode(', ', $failedMessages) . '. Hệ thống đã tự động gỡ khỏi giỏ!',
                'failed_slot_ids' => array_values(array_filter($failedSlots))
            ]);
        }

        $slots = $validSlots;
        $loaiThanhToan = $request->input('loai_thanh_toan', 'coc');
        $laThanhToan100 = ($loaiThanhToan === 'toan_bo');

        // Tính chính xác số tiền thanh toán VNPay (Cọc 30% hoặc 100% Hóa đơn gồm VAT 8% theo từng cụm)
        $soTienThanhToanVNPay = $tongTienCoc;
        if ($laThanhToan100) {
            $soTienThanhToanVNPay = 0;
            $clusterGroupsCalc = self::gomNhomSlotsTheoCumSan($slots);
            foreach ($clusterGroupsCalc as $gInfo) {
                $tongGocCum = array_reduce($gInfo['slots'], fn($c, $s) => $c + (float) ($s['price'] ?? 0), 0);
                $soTienThanhToanVNPay += $tongGocCum + self::tinhThueVATLamTronDuoi($tongGocCum);
            }
        }

        $vnp_TxnRef = 'GUEST_' . time() . '_' . rand(1000, 9999);
        \Illuminate\Support\Facades\Cache::put('guest_booking_' . $vnp_TxnRef, [
            'ho_ten'          => $request->ho_ten,
            'sdt_khach'       => $request->sdt_khach,
            'email_khach'     => $request->email_khach,
            'loai_thanh_toan' => $laThanhToan100 ? 'toan_bo' : 'coc',
            'slots'           => $slots,
        ], now()->addMinutes(15));

        $vnp_TmnCode = config('vnpay.tmn_code');
        $vnp_HashSecret = config('vnpay.hash_secret');
        $vnp_Url = config('vnpay.url');
        $vnp_Returnurl = url('/api/dat-san-guest/vnpay-return');

        $vnp_OrderInfo = $laThanhToan100
            ? "Thanh toan 100% hoa don dat san khach vang lai"
            : "Thanh toan tien coc dat san khach vang lai";
        $vnp_OrderType = 'billpayment';
        $vnp_Amount = $soTienThanhToanVNPay * 100;
        $vnp_Locale = 'vn';
        $vnp_IpAddr = $request->ip();

        $inputData = array(
            "vnp_Version"    => "2.1.0",
            "vnp_TmnCode"    => $vnp_TmnCode,
            "vnp_Amount"     => $vnp_Amount,
            "vnp_Command"    => "pay",
            "vnp_CreateDate" => date('YmdHis'),
            "vnp_CurrCode"   => "VND",
            "vnp_IpAddr"     => $vnp_IpAddr,
            "vnp_Locale"     => $vnp_Locale,
            "vnp_OrderInfo"  => $vnp_OrderInfo,
            "vnp_OrderType"  => $vnp_OrderType,
            "vnp_ReturnUrl"  => $vnp_Returnurl,
            "vnp_TxnRef"     => $vnp_TxnRef,
        );

        ksort($inputData);
        $query = "";
        $i = 0;
        $hashdata = "";
        foreach ($inputData as $key => $value) {
            if ($i == 1) {
                $hashdata .= '&' . urlencode($key) . "=" . urlencode($value);
            } else {
                $hashdata .= urlencode($key) . "=" . urlencode($value);
                $i = 1;
            }
            $query .= urlencode($key) . "=" . urlencode($value) . '&';
        }

        $vnp_Url = $vnp_Url . "?" . $query;
        if (isset($vnp_HashSecret)) {
            $vnpSecureHash = hash_hmac('sha512', $hashdata, $vnp_HashSecret);
            $vnp_Url .= 'vnp_SecureHash=' . $vnpSecureHash;
        }

        return response()->json([
            'success'   => true,
            'message'   => 'Đang chuyển hướng đến cổng thanh toán VNPay...',
            'vnpay_url' => $vnp_Url
        ]);
    }

    /**
     * 3. KHÁCH VÃNG LAI THANH TOÁN VNPAY RETURN (Tự động tách Hóa đơn theo từng Cụm sân)
     */
    public function vnpayReturnGuest(Request $request)
    {
        $vnp_HashSecret = config('vnpay.hash_secret');
        $inputData = array();

        foreach ($request->all() as $key => $value) {
            if (substr($key, 0, 4) == "vnp_") {
                $inputData[$key] = $value;
            }
        }

        $vnp_SecureHash = $inputData['vnp_SecureHash'] ?? '';
        unset($inputData['vnp_SecureHash']);
        ksort($inputData);
        $i = 0;
        $hashData = "";

        foreach ($inputData as $key => $value) {
            if ($i == 1) {
                $hashData = $hashData . '&' . urlencode($key) . "=" . urlencode($value);
            } else {
                $hashData = $hashData . urlencode($key) . "=" . urlencode($value);
                $i = 1;
            }
        }

        $secureHash = hash_hmac('sha512', $hashData, $vnp_HashSecret);
        $frontendUrl = 'http://127.0.0.1:5500/html/index.html';

        if ($secureHash !== $vnp_SecureHash) {
            return redirect($frontendUrl . '?vnpay_status=invalid_signature#fields-section');
        }

        if ($request->vnp_ResponseCode !== '00') {
            \Illuminate\Support\Facades\Cache::forget('guest_booking_' . $request->vnp_TxnRef);
            return redirect($frontendUrl . '?vnpay_status=failed#fields-section');
        }

        $bookingData = \Illuminate\Support\Facades\Cache::pull('guest_booking_' . $request->vnp_TxnRef);
        if (!$bookingData) {
            return redirect($frontendUrl . '?vnpay_status=error#fields-section');
        }

        $slots = $bookingData['slots'];
        $laThanhToan100 = (($bookingData['loai_thanh_toan'] ?? 'coc') === 'toan_bo');
        $clusterGroups = self::gomNhomSlotsTheoCumSan($slots);
        $danhSachMaHoaDon = [];
        $cacVeVuaTao = [];
        $htmlTatCaHoaDonEmail = '';

        DB::beginTransaction();
        try {
            foreach ($clusterGroups as $maCumSan => $groupInfo) {
                $clusterSlots = $groupInfo['slots'];
                $tongTienGocCum = array_reduce($clusterSlots, function ($carry, $s) {
                    return $carry + (float) ($s['price'] ?? 0);
                }, 0);

                $thueVAT = self::tinhThueVATLamTronDuoi($tongTienGocCum);
                $tongTienHoaDon = $tongTienGocCum + $thueVAT;

                $hoaDon = HoaDonDatSan::create([
                    'MaNguoiDung'         => null,
                    'MaGiaoDich'          => null,
                    'MaKhuyenMai'         => null,
                    'TongTien'            => $tongTienHoaDon,
                    'ThueVAT'             => $thueVAT,
                    'PhuongThucThanhToan' => 'ChuyenKhoan',
                    'TrangThai'           => 'DaCoc'
                ]);

                $danhSachMaHoaDon[] = $hoaDon->MaHoaDonDatSan;
                $cacVeCuaHoaDonNay = [];
                $daPhanBoCocCum = 0;
                $soLuongSlotCum = count($clusterSlots);

                foreach ($clusterSlots as $slotIdx => $slot) {
                    $ngayDa = $slot['dateDb'];
                    $khungGio = KhungGio::find($slot['kgId']);

                    $daDat = DatSan::where('MaSanBong', $slot['pitchId'])
                                   ->where('NgayDa', $ngayDa)
                                   ->where('MaKhungGio', $khungGio->MaKhungGio)
                                   ->where('TrangThai', '!=', 'DaHuy')
                                   ->lockForUpdate()
                                   ->first();

                    if ($daDat) {
                        throw new \Exception("Khung giờ đã bị đặt trong lúc chờ thanh toán");
                    }

                    $giaKhungGio = (float) $slot['price'];

                    if ($laThanhToan100) {
                        if ($slotIdx === $soLuongSlotCum - 1) {
                            $tienCoc = max(0, $tongTienHoaDon - $daPhanBoCocCum);
                        } else {
                            $tienCoc = $tongTienGocCum > 0
                                ? round($tongTienHoaDon * ($giaKhungGio / $tongTienGocCum))
                                : 0;
                            $daPhanBoCocCum += $tienCoc;
                        }
                    } else {
                        $tienCoc = $giaKhungGio * 0.3;
                    }

                    $veMoi = DatSan::create([
                        'TenNguoiDat'   => $bookingData['ho_ten'],
                        'SDTNguoiDat'   => $bookingData['sdt_khach'],
                        'EmailNguoiDat' => $bookingData['email_khach'],
                        'MaSanBong'     => $slot['pitchId'],
                        'MaKhungGio'    => $khungGio->MaKhungGio,
                        'NgayDa'        => $ngayDa,
                        'TongTien'      => $giaKhungGio,
                        'TienCoc'       => $tienCoc,
                        'TrangThai'     => 'DaCoc'
                    ]);

                    ChiTietHoaDon::create([
                        'MaHoaDonDatSan' => $hoaDon->MaHoaDonDatSan,
                        'MaDatSan'       => $veMoi->MaDatSan,
                        'DonGia'         => $giaKhungGio,
                    ]);

                    $thongTinVe = [
                        'maHoaDon' => $hoaDon->MaHoaDonDatSan,
                        'maVe'     => 'PT-' . $veMoi->MaDatSan,
                        'tenSan'   => $slot['pitchName'],
                        'cumSan'   => $slot['clusterName'],
                        'ngay'     => $slot['dateDisplay'],
                        'gio'      => $slot['timeStr'],
                        'donGia'   => number_format($giaKhungGio, 0, ',', '.') . 'đ',
                        'tienCoc'  => number_format($tienCoc, 0, ',', '.') . 'đ',
                        'conLai'   => $laThanhToan100 ? '0đ' : number_format(max(0, $giaKhungGio - $tienCoc), 0, ',', '.') . 'đ'
                    ];

                    $cacVeCuaHoaDonNay[] = $thongTinVe;
                    $cacVeVuaTao[] = $thongTinVe;
                }

                $hoaDon->load('datSans');
                $htmlTatCaHoaDonEmail .= self::buildEmailHoaDonHtml($hoaDon, $bookingData['ho_ten'], $bookingData['sdt_khach'], $cacVeCuaHoaDonNay, 0);
            }

            DB::commit();

            $adminInfo = NguoiDung::where('VaiTro', 'Admin')->first();
            $sdtAdmin = $adminInfo ? $adminInfo->SoDienThoai : '0899244124';

            $hotlineQuanLyHtml = '';
            foreach ($clusterGroups as $maCS => $gInfo) {
                $quanLy = NguoiDung::where('VaiTro', 'QuanLySan')->where('MaCumSan', $maCS)->first();
                $sdtQL = $quanLy ? $quanLy->SoDienThoai : 'Đang cập nhật';
                $hotlineQuanLyHtml .= "<li><strong>- Quản lý {$gInfo['ten_cum_san']}:</strong> {$sdtQL}</li>";
            }

            dispatch(function () use ($bookingData, $cacVeVuaTao, $danhSachMaHoaDon, $htmlTatCaHoaDonEmail, $sdtAdmin, $hotlineQuanLyHtml, $laThanhToan100) {
                try {
                    $labelTienVe = $laThanhToan100 ? 'Đã thanh toán:' : 'Đã cọc:';
                    $htmlVe = '';
                    foreach ($cacVeVuaTao as $ve) {
                        $qrUrl = "https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=6&data=" . urlencode($ve['maVe']);
                        $htmlVe .= "
                            <div style='border:1px solid #cbd5e1; padding:16px; margin-bottom:15px; border-radius:10px; display:flex; align-items:center; justify-content:space-between; background:#ffffff;'>
                                <div style='padding-right:15px;'>
                                    <h3 style='margin:0 0 10px 0; color:#10B981; font-size:18px;'>Mã vé: #{$ve['maVe']} <span style='font-size:13px; color:#475569;'>(HĐ #{$ve['maHoaDon']})</span></h3>
                                    <p style='margin:4px 0;'><strong>Sân:</strong> {$ve['tenSan']} ({$ve['cumSan']})</p>
                                    <p style='margin:4px 0;'><strong>Ngày:</strong> {$ve['ngay']} | <strong>Giờ:</strong> {$ve['gio']}</p>
                                    <hr style='border:0; border-top:1px dashed #cbd5e1; margin:10px 0;'/>
                                    <p style='margin:4px 0;'><strong>{$labelTienVe}</strong> {$ve['tienCoc']}</p>
                                </div>
                                <div style='text-align:center; border-left:1px dashed #cbd5e1; padding-left:15px;'>
                                    <img src='{$qrUrl}' alt='QR {$ve['maVe']}' style='width:120px; height:120px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;' />
                                    <div style='font-size:11px; color:#64748b; margin-top:5px;'>Quét mã khi đến sân</div>
                                </div>
                            </div>
                        ";
                    }

                    $dsMaHDStr = implode(', #', $danhSachMaHoaDon);
                    if ($laThanhToan100) {
                        $tieuDeLon = 'Hóa đơn dịch vụ đặt sân & Vé điện tử - DN Football';
                        $loiMoDau = "Cảm ơn bạn đã đặt sân và thanh toán đủ 100% giá trị hóa đơn tại DN Football. Dưới đây là <strong>Hóa đơn dịch vụ đặt sân (#{$dsMaHDStr})</strong> chính thức và thông tin vé của bạn:";
                        $subjectMail = "Hóa đơn dịch vụ đặt sân #{$dsMaHDStr} (Đã thanh toán 100%) & Vé Đặt Sân - DN Football";
                    } else {
                        $tieuDeLon = 'Phiếu xác nhận đặt cọc & Vé điện tử - DN Football';
                        $loiMoDau = "Cảm ơn bạn đã đặt sân tại DN Football. Dưới đây là <strong>Phiếu xác nhận đặt cọc (#{$dsMaHDStr})</strong> và thông tin vé của bạn. Hóa đơn điện tử chính thức sẽ được gửi sau khi bạn hoàn thành trận đấu:";
                        $subjectMail = "Phiếu xác nhận đặt cọc #{$dsMaHDStr} & Vé Đặt Sân - DN Football";
                    }

                    $noiDungMail = "
                        <h2>{$tieuDeLon}</h2>
                        <p>Chào <strong>{$bookingData['ho_ten']}</strong>,</p>
                        <p>{$loiMoDau}</p>
                        {$htmlTatCaHoaDonEmail}
                        <h3 style='margin-top:24px; color:#0f172a;'>Danh sách Vé Điện Tử:</h3>
                        {$htmlVe}
                        <div style='background:#fef2f2; border:1px solid #fca5a5; padding:15px; border-radius:8px; margin-top:20px;'>
                            <h4 style='margin:0 0 10px 0; color:#b91c1c;'>Lưu ý quan trọng:</h4>
                            <ul style='margin:0; padding-left:20px; color:#991b1b;'>
                                <li>Khách vãng lai không thể tự hủy sân trên hệ thống.</li>
                                <li>Nếu cần hỗ trợ hoặc hủy sân, vui lòng liên hệ:</li>
                                <li><strong>- Hotline Admin hệ thống:</strong> {$sdtAdmin}</li>
                                {$hotlineQuanLyHtml}
                                <li>Bạn sẽ cần cung cấp Email này để nhận mã xác thực (OTP) nếu yêu cầu hủy sân để hoàn tiền.</li>
                            </ul>
                        </div>
                    ";

                    Mail::html($noiDungMail, function ($message) use ($bookingData, $subjectMail) {
                        $message->to($bookingData['email_khach'])->subject($subjectMail);
                    });
                } catch (\Exception $mailEx) {
                    \Illuminate\Support\Facades\Log::error('Lỗi gửi mail vé khách vãng lai: ' . $mailEx->getMessage());
                }
            })->afterResponse();

            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            $maHoaDonParam = implode(',', $danhSachMaHoaDon);
            $paymentTypeParam = $laThanhToan100 ? 'full' : 'deposit';
            return redirect($frontendUrl . '?vnpay_status=success&ma_hoa_don=' . urlencode($maHoaDonParam) . '&payment_type=' . $paymentTypeParam . '#fields-section');

        } catch (\Exception $e) {
            DB::rollBack();
            return redirect($frontendUrl . '?vnpay_status=error#fields-section');
        }
    }

    /**
     * Đồng bộ lại TongTien, ThueVAT, MaKhuyenMai và TrangThai của HoaDonDatSan khi có trận bị hủy / chốt
     * - Trận 'KhongDen' (bùng sân): Chỉ thu đúng TienCoc (KHÔNG tính Thuế VAT 8%, KHÔNG tính vào điều kiện Khuyến mãi)
     * - Trận 'DaCoc' / 'HoanThanh': Tính Khuyến mãi và Thuế VAT 8% (làm tròn dưới về hàng nghìn)
     * - Nếu sau khi hủy/bùng sân mà tổng tiền các trận (DaCoc + HoanThanh) không còn đủ điều kiện tối thiểu của Khuyến mãi:
     *   + Tự động hoàn lại 1 lượt dùng (decrement SoLuongDaDung)
     *   + Gỡ MaKhuyenMai = null khỏi HoaDonDatSan
     */
    public static function dongBoHoaDonDatSan($maHoaDon)
    {
        if (!$maHoaDon) return;

        $hoaDon = HoaDonDatSan::with(['datSans.sanBong', 'khuyenMai.nguoiDung'])->where('MaHoaDonDatSan', $maHoaDon)->first();
        if (!$hoaDon || $hoaDon->datSans->isEmpty()) return;

        $km = $hoaDon->khuyenMai;
        
        $coRangBuocCumTrongMoTa = $km && preg_match('/\[CUM:([^\]]+)\]/', (string) $km->MoTa);
        $laMaToanSanHoacCaNhan = ($km && !$coRangBuocCumTrongMoTa && (!$km->MaNguoiDung || ($km->nguoiDung && $km->nguoiDung->VaiTro !== 'QuanLySan')));

        // TRƯỜNG HỢP A: Nhiều Hóa đơn tách theo Cụm sân dùng chung 1 Mã Toàn hệ thống / Cá nhân (cùng MaGiaoDich)
        if ($laMaToanSanHoacCaNhan && $hoaDon->MaGiaoDich) {
            $cacHoaDonCungGiaoDich = HoaDonDatSan::with(['datSans.sanBong'])
                ->where('MaGiaoDich', $hoaDon->MaGiaoDich)
                ->where('MaKhuyenMai', $km->MaKhuyenMai)
                ->get();

            if ($cacHoaDonCungGiaoDich->count() > 1) {
                $tongTienChiuThueToanGio = 0; // Chỉ tính các trận DaCoc và HoanThanh
                $tienChiuThueTheoHD = [];
                $tienCocKhongDenTheoHD = [];
                $trangThaiTheoTungHD = [];

                foreach ($cacHoaDonCungGiaoDich as $hdItem) {
                    $dsList = $hdItem->datSans;
                    if ($dsList->contains('TrangThai', 'DaCoc')) $st = 'DaCoc';
                    elseif ($dsList->contains('TrangThai', 'HoanThanh')) $st = 'HoanThanh';
                    elseif ($dsList->contains('TrangThai', 'KhongDen')) $st = 'KhongDen';
                    else $st = 'DaHuy';

                    $trangThaiTheoTungHD[$hdItem->MaHoaDonDatSan] = $st;

                    if ($st === 'DaHuy') {
                        $tienChiuThueTheoHD[$hdItem->MaHoaDonDatSan] = 0;
                        $tienCocKhongDenTheoHD[$hdItem->MaHoaDonDatSan] = 0;
                    } else {
                        $subTaxable = (float) $dsList->whereIn('TrangThai', ['DaCoc', 'HoanThanh'])->sum('TongTien');
                        $subNoShow  = (float) $dsList->where('TrangThai', 'KhongDen')->sum('TienCoc');

                        $tienChiuThueTheoHD[$hdItem->MaHoaDonDatSan] = $subTaxable;
                        $tienCocKhongDenTheoHD[$hdItem->MaHoaDonDatSan] = $subNoShow;
                        $tongTienChiuThueToanGio += $subTaxable;
                    }
                }

                $tatCaDaHuy = collect($trangThaiTheoTungHD)->every(fn($st) => $st === 'DaHuy');
                $khongDuDieuKienNua = ($tongTienChiuThueToanGio <= 0 || $tongTienChiuThueToanGio < (float) $km->GiaTriHoaDonToiThieu);

                // Nếu tất cả bị hủy HOẶC tổng tiền sân (DaCoc + HoanThanh) không còn đủ điều kiện tối thiểu -> Hoàn lại 1 lượt dùng & gỡ mã!
                if ($tatCaDaHuy || $khongDuDieuKienNua) {
                    if ($km->SoLuongDaDung > 0) {
                        $km->decrement('SoLuongDaDung');
                        if ($km->TrangThai === 'HetHan' && now()->lte(Carbon::parse($km->NgayKetThuc))) {
                            $km->update(['TrangThai' => 'DangApDung']);
                        }
                    }

                    foreach ($cacHoaDonCungGiaoDich as $hdItem) {
                        $idHD = $hdItem->MaHoaDonDatSan;
                        $stHD = $trangThaiTheoTungHD[$idHD];
                        if ($stHD === 'DaHuy') {
                            $tienGocHD = (float) $hdItem->datSans->sum('TongTien');
                            $vatMoi = self::tinhThueVATLamTronDuoi($tienGocHD);
                            $hdItem->update([
                                'MaKhuyenMai' => null,
                                'TongTien'    => $tienGocHD + $vatMoi,
                                'ThueVAT'     => $vatMoi,
                                'TrangThai'   => 'DaHuy'
                            ]);
                        } else {
                            // VAT chỉ tính trên phần tiền chịu thuế (DaCoc + HoanThanh), KHÔNG tính VAT trên phần tiền cọc KhongDen
                            $taxable = $tienChiuThueTheoHD[$idHD];
                            $noShow  = $tienCocKhongDenTheoHD[$idHD];
                            $vatMoi  = self::tinhThueVATLamTronDuoi($taxable);
                            $hdItem->update([
                                'MaKhuyenMai' => null,
                                'TongTien'    => $taxable + $vatMoi + $noShow,
                                'ThueVAT'     => $vatMoi,
                                'TrangThai'   => $stHD
                            ]);
                        }
                    }
                    return;
                }

                // Nếu vẫn đủ điều kiện tối thiểu -> Tính lại tổng giảm giá và phân bổ lại
                $tongGiamMoi = 0;
                if ($km->LoaiKhuyenMai === 'PhanTram') {
                    $tongGiamMoi = round($tongTienChiuThueToanGio * ((float) $km->GiaTri / 100));
                    if ((float) $km->GiaTriToiDa > 0 && $tongGiamMoi > (float) $km->GiaTriToiDa) {
                        $tongGiamMoi = (float) $km->GiaTriToiDa;
                    }
                } else {
                    $tongGiamMoi = (float) $km->GiaTri;
                }
                $tongGiamMoi = min($tongTienChiuThueToanGio, $tongGiamMoi);

                $daPhanBo = 0;
                $activeHDIds = array_keys(array_filter($tienChiuThueTheoHD, fn($v) => $v > 0));
                $lastActiveId = end($activeHDIds);

                foreach ($cacHoaDonCungGiaoDich as $hdItem) {
                    $idHD = $hdItem->MaHoaDonDatSan;
                    $stHD = $trangThaiTheoTungHD[$idHD];

                    if ($stHD === 'DaHuy') {
                        $tienGocHuy = (float) $hdItem->datSans->sum('TongTien');
                        $vatHuy = self::tinhThueVATLamTronDuoi($tienGocHuy);
                        $hdItem->update([
                            'MaKhuyenMai' => null,
                            'TongTien'    => $tienGocHuy + $vatHuy,
                            'ThueVAT'     => $vatHuy,
                            'TrangThai'   => 'DaHuy'
                        ]);
                    } else {
                        $tienCum = $tienChiuThueTheoHD[$idHD];
                        $noShow  = $tienCocKhongDenTheoHD[$idHD];
                        $giamCum = 0;

                        if ($tongGiamMoi > 0 && $tongTienChiuThueToanGio > 0 && $tienCum > 0) {
                            if ($idHD === $lastActiveId) {
                                $giamCum = max(0, $tongGiamMoi - $daPhanBo);
                            } else {
                                $giamCum = round($tongGiamMoi * ($tienCum / $tongTienChiuThueToanGio));
                                $daPhanBo += $giamCum;
                            }
                            $giamCum = min($tienCum, $giamCum);
                        }

                        $sauGiam = max(0, $tienCum - $giamCum);
                        $vatMoi  = self::tinhThueVATLamTronDuoi($sauGiam);

                        $hdItem->update([
                            'MaKhuyenMai' => ($tienCum > 0) ? $km->MaKhuyenMai : null,
                            'TongTien'    => $sauGiam + $vatMoi + $noShow,
                            'ThueVAT'     => $vatMoi,
                            'TrangThai'   => $stHD
                        ]);
                    }
                }
                return;
            }
        }

        // TRƯỜNG HỢP B: Xử lý cho 1 Hóa đơn độc lập
        $cacDatSan = $hoaDon->datSans;
        $trangThaiCu = $hoaDon->TrangThai;

        if ($cacDatSan->contains('TrangThai', 'DaCoc')) {
            $trangThaiHoaDon = 'DaCoc';
        } elseif ($cacDatSan->contains('TrangThai', 'HoanThanh')) {
            $trangThaiHoaDon = 'HoanThanh';
        } elseif ($cacDatSan->contains('TrangThai', 'KhongDen')) {
            $trangThaiHoaDon = 'KhongDen';
        } else {
            $trangThaiHoaDon = 'DaHuy';
        }

        $maKhuyenMaiMoi = $hoaDon->MaKhuyenMai;

        if ($trangThaiHoaDon === 'DaHuy') {
            $tongTienSanGoc = (float) $cacDatSan->sum('TongTien');
            $vatHuy = self::tinhThueVATLamTronDuoi($tongTienSanGoc);

            if ($trangThaiCu !== 'DaHuy' && $hoaDon->MaKhuyenMai && $km) {
                if ($km->SoLuongDaDung > 0) {
                    $km->decrement('SoLuongDaDung');
                    if ($km->TrangThai === 'HetHan' && now()->lte(Carbon::parse($km->NgayKetThuc))) {
                        $km->update(['TrangThai' => 'DangApDung']);
                    }
                }
            }

            $hoaDon->update([
                'MaKhuyenMai' => null,
                'TongTien'    => $tongTienSanGoc + $vatHuy,
                'ThueVAT'     => $vatHuy,
                'TrangThai'   => 'DaHuy',
            ]);
            return;
        }

        // Tách riêng:
        // 1. Các trận DaCoc + HoanThanh -> Được xét Khuyến mãi và tính Thuế VAT 8%
        // 2. Các trận KhongDen -> Chỉ thu đúng TienCoc (KHÔNG tính Thuế VAT, KHÔNG xét Khuyến mãi)
        $tienSanChiuThue = (float) $cacDatSan->whereIn('TrangThai', ['DaCoc', 'HoanThanh'])->sum('TongTien');
        $tienCocKhongDen = (float) $cacDatSan->where('TrangThai', 'KhongDen')->sum('TienCoc');

        if ($hoaDon->MaKhuyenMai && $km && ($tienSanChiuThue <= 0 || $tienSanChiuThue < (float) $km->GiaTriHoaDonToiThieu)) {
            if ($km->SoLuongDaDung > 0) {
                $km->decrement('SoLuongDaDung');
                if ($km->TrangThai === 'HetHan' && now()->lte(Carbon::parse($km->NgayKetThuc))) {
                    $km->update(['TrangThai' => 'DangApDung']);
                }
            }
            $maKhuyenMaiMoi = null;
        }

        $soTienGiam = 0;
        if ($maKhuyenMaiMoi && $km && $tienSanChiuThue >= (float) $km->GiaTriHoaDonToiThieu) {
            if ($km->LoaiKhuyenMai === 'PhanTram') {
                $soTienGiam = round($tienSanChiuThue * ((float) $km->GiaTri / 100));
                if ((float) $km->GiaTriToiDa > 0 && $soTienGiam > (float) $km->GiaTriToiDa) {
                    $soTienGiam = (float) $km->GiaTriToiDa;
                }
            } else {
                $soTienGiam = (float) $km->GiaTri;
            }
            $soTienGiam = min($tienSanChiuThue, $soTienGiam);
        }

        $tienSauGiam = max(0, $tienSanChiuThue - $soTienGiam);
        $thueVATMoi  = self::tinhThueVATLamTronDuoi($tienSauGiam);
        $tongTienMoi = $tienSauGiam + $thueVATMoi + $tienCocKhongDen;

        $hoaDon->update([
            'MaKhuyenMai' => $maKhuyenMaiMoi,
            'TongTien'    => $tongTienMoi,
            'ThueVAT'     => $thueVATMoi,
            'TrangThai'   => $trangThaiHoaDon,
        ]);
    }

    /**
     * Hàm chuẩn hóa giao diện Hóa đơn Đặt sân thực tế (Dùng chung cho mọi Email: Lúc mới đặt & Lúc hoàn tất trận đấu)
     */
    public static function buildEmailHoaDonTuModel($hoaDon)
    {
        if (!$hoaDon) return '';
        $hoaDon->loadMissing(['nguoiDung', 'khuyenMai', 'datSans.sanBong.cumSan', 'datSans.khungGio', 'datSans.giaiDau']);

        $listDatSan = $hoaDon->datSans->sortBy(function ($ds) {
            return ($ds->NgayDa ?? '') . ' ' . ($ds->khungGio ? $ds->khungGio->GioBatDau : '');
        })->values();

        $first = $listDatSan->first();
        $tenKhach = $hoaDon->nguoiDung ? $hoaDon->nguoiDung->HoTen : ($first ? $first->TenNguoiDat : 'Quý khách');
        $sdtKhach = $hoaDon->nguoiDung ? $hoaDon->nguoiDung->SoDienThoai : ($first ? $first->SDTNguoiDat : 'N/A');
        $emailKhach = $hoaDon->nguoiDung ? $hoaDon->nguoiDung->Email : ($first ? $first->EmailNguoiDat : '');

        $cumSanObj = ($first && $first->sanBong && $first->sanBong->cumSan) ? $first->sanBong->cumSan : null;
        $tenCumSan = $cumSanObj ? $cumSanObj->TenCumSan : 'Hệ thống sân bóng DN Football';
        $diaChiCum = $cumSanObj ? $cumSanObj->DiaChi : 'TP. Đà Nẵng, Việt Nam';

        $quanLy = ($cumSanObj && $cumSanObj->MaCumSan)
            ? NguoiDung::where('VaiTro', 'QuanLySan')->where('MaCumSan', $cumSanObj->MaCumSan)->first()
            : null;
        $hotlineCoSo = ($quanLy && $quanLy->SoDienThoai) ? $quanLy->SoDienThoai : '0899244124';

        $ngayLap = $hoaDon->NgayTao ? date('H:i - d/m/Y', strtotime($hoaDon->NgayTao)) : date('H:i - d/m/Y');
        $tenGiaiDau = ($first && $first->giaiDau) ? $first->giaiDau->TenGiaiDau : null;
        $loaiHinhDichVu = $tenGiaiDau ? "Tổ chức Giải đấu ({$tenGiaiDau})" : "Thuê sân bóng đá phong trào";

        $ptMap = [
            'ViDienTu'    => 'Ví điện tử DN Football',
            'ChuyenKhoan' => 'Chuyển khoản ngân hàng (VNPay)',
            'TienMat'     => 'Tiền mặt tại quầy'
        ];
        $ptText = $ptMap[$hoaDon->PhuongThucThanhToan] ?? $hoaDon->PhuongThucThanhToan;

        $statusItemMap = [
            'DaCoc'     => ['label' => 'Đã đặt cọc',  'color' => '#b45309', 'bg' => '#fef3c7'],
            'HoanThanh' => ['label' => 'Hoàn thành',  'color' => '#047857', 'bg' => '#d1fae5'],
            'DaHuy'     => ['label' => 'Đã hủy',      'color' => '#b91c1c', 'bg' => '#fee2e2'],
            'KhongDen'  => ['label' => 'Không đến',   'color' => '#475569', 'bg' => '#e2e8f0'],
        ];

        $tongTienSanGoc = 0;
        $tongCocKhongDen = 0;
        $soTranTinhTienGoc = 0;
        $soTranKhongDen = 0;
        $rowsHtml = '';

        foreach ($listDatSan as $idx => $ds) {
            $stt = $idx + 1;
            $maVe = $ds->MaGiaiDau ? "GD-{$ds->MaGiaiDau}" : "PT-{$ds->MaDatSan}";
            $tenSan = $ds->sanBong ? $ds->sanBong->TenSan : 'Sân bóng';
            $loaiSan = ($ds->sanBong && $ds->sanBong->loaiSan) ? $ds->sanBong->loaiSan->TenLoaiSan : '';
            $gioDa = $ds->khungGio ? substr($ds->khungGio->GioBatDau, 0, 5) . ' - ' . substr($ds->khungGio->GioKetThuc, 0, 5) : '';
            $ngayDa = $ds->NgayDa ? date('d/m/Y', strtotime($ds->NgayDa)) : '';
            $donGia = (float) $ds->TongTien;
            $tienCocTran = (float) $ds->TienCoc;

            if ($ds->TrangThai === 'DaCoc' || $ds->TrangThai === 'HoanThanh') {
                $tongTienSanGoc += $donGia;
                $soTranTinhTienGoc++;
            } elseif ($ds->TrangThai === 'KhongDen') {
                $tongCocKhongDen += $tienCocTran;
                $soTranKhongDen++;
            }

            $stInfo = $statusItemMap[$ds->TrangThai] ?? ['label' => $ds->TrangThai, 'color' => '#334155', 'bg' => '#f1f5f9'];

            $rowsHtml .= "
                <tr>
                    <td style='border:1px solid #cbd5e1; padding:9px 8px; text-align:center; color:#334155;'>{$stt}</td>
                    <td style='border:1px solid #cbd5e1; padding:9px 8px; text-align:center; font-family:monospace; font-weight:700; color:#0f172a;'>#{$maVe}</td>
                    <td style='border:1px solid #cbd5e1; padding:9px 10px;'>
                        <strong style='color:#0f172a;'>{$tenSan}</strong>" . ($loaiSan ? " <span style='font-size:12px; color:#64748b;'>({$loaiSan})</span>" : "") . "<br>
                        <span style='font-size:12px; color:#64748b;'>{$tenCumSan}</span>
                    </td>
                    <td style='border:1px solid #cbd5e1; padding:9px 8px; text-align:center;'>
                        <strong style='color:#0b5d3b;'>{$gioDa}</strong><br>
                        <span style='font-size:12px; color:#475569;'>Ngày: {$ngayDa}</span>
                    </td>
                    <td style='border:1px solid #cbd5e1; padding:9px 8px; text-align:center;'>
                        <span style='display:inline-block; padding:3px 8px; border-radius:4px; font-size:11.5px; font-weight:700; color:{$stInfo['color']}; background:{$stInfo['bg']};'>{$stInfo['label']}</span>
                    </td>
                    <td style='border:1px solid #cbd5e1; padding:9px 10px; text-align:right; font-weight:600; color:#0f172a;'>" . number_format($donGia, 0, ',', '.') . "đ</td>
                    <td style='border:1px solid #cbd5e1; padding:9px 10px; text-align:right; font-weight:700; color:#047857;'>" . number_format($tienCocTran, 0, ',', '.') . "đ</td>
                </tr>
            ";
        }

        $kmObj = $hoaDon->khuyenMai;
        $soTienGiam = 0;
        if ($hoaDon->MaKhuyenMai && $kmObj && $tongTienSanGoc >= (float) ($kmObj->GiaTriHoaDonToiThieu ?? 0)) {
            if ($kmObj->LoaiKhuyenMai === 'PhanTram') {
                $soTienGiam = round($tongTienSanGoc * ((float) $kmObj->GiaTri / 100));
                if ((float) $kmObj->GiaTriToiDa > 0 && $soTienGiam > (float) $kmObj->GiaTriToiDa) {
                    $soTienGiam = (float) $kmObj->GiaTriToiDa;
                }
            } else {
                $soTienGiam = (float) $kmObj->GiaTri;
            }
            $soTienGiam = min($tongTienSanGoc, $soTienGiam);
        }

        $tienSauGiam = max(0, $tongTienSanGoc - $soTienGiam);
        $thueVAT = (float) ($hoaDon->ThueVAT ?? self::tinhThueVATLamTronDuoi($tienSauGiam));
        $tongTienHD = ($hoaDon->TrangThai === 'DaHuy')
            ? (float) $hoaDon->TongTien
            : ($tienSauGiam + $thueVAT + $tongCocKhongDen);

        $tongDaCoc = (float) $listDatSan->where('TrangThai', '!=', 'DaHuy')->sum('TienCoc');

        $laKhongDen = ($hoaDon->TrangThai === 'KhongDen') || (!$listDatSan->contains('TrangThai', 'DaCoc') && !$listDatSan->contains('TrangThai', 'HoanThanh') && $listDatSan->contains('TrangThai', 'KhongDen'));
        $daThanhToanDuTruoc = ($hoaDon->TrangThai !== 'DaHuy' && !$laKhongDen && $tongTienHD > 0 && $tongDaCoc >= $tongTienHD);
        $daTatToanXong = ($hoaDon->TrangThai === 'HoanThanh') || (!$listDatSan->contains('TrangThai', 'DaCoc') && $listDatSan->contains('TrangThai', 'HoanThanh')) || $daThanhToanDuTruoc;
        $tienThanhToanTaiSan = max(0, $tongTienHD - $tongDaCoc);
        $conPhaiThu = ($hoaDon->TrangThai === 'DaHuy' || $daTatToanXong || $laKhongDen) ? 0 : $tienThanhToanTaiSan;
        $labelTienDaTraTruoc = $daThanhToanDuTruoc ? 'Đã thanh toán trực tuyến:' : 'Tiền cọc đã thanh toán:';

        if ($daTatToanXong) {
            $tieuDeChungTu = 'HÓA ĐƠN DỊCH VỤ ĐẶT SÂN';
            $badgeTrangThaiHD = "<span style='background:#d1fae5; color:#065f46; border:1px solid #6ee7b7; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800;'>ĐÃ THANH TOÁN ĐỦ</span>";
            $dongTaiSanHtml = ($tienThanhToanTaiSan > 0) ? "
                <tr>
                    <td style='padding:6px 0; color:#047857;'>Đã thanh toán tại sân:</td>
                    <td style='padding:6px 0; text-align:right; font-weight:700; color:#047857;'>" . number_format($tienThanhToanTaiSan, 0, ',', '.') . "đ</td>
                </tr>" : "";
            $dongCuoiThanhToanHtml = "
                {$dongTaiSanHtml}
                <tr style='border-top:2px solid #0f172a;'>
                    <td style='padding:10px 0 2px 0; font-size:14.5px; font-weight:800; color:#0b5d3b;'>CÒN PHẢI THU:</td>
                    <td style='padding:10px 0 2px 0; text-align:right; font-size:15.5px; font-weight:800; color:#0b5d3b;'>0đ (" . ($daThanhToanDuTruoc ? 'Đã thanh toán đủ' : 'Đã tất toán') . ")</td>
                </tr>
            ";
        } elseif ($laKhongDen) {
            $tieuDeChungTu = 'PHIẾU ĐỐI SOÁT CHỐT VẮNG MẶT';
            $badgeTrangThaiHD = "<span style='background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800;'>KHÁCH KHÔNG ĐẾN (GIỮ CỌC)</span>";
            $dongCuoiThanhToanHtml = "
                <tr style='border-top:2px solid #0f172a;'>
                    <td style='padding:10px 0 2px 0; font-size:14.5px; font-weight:800; color:#475569;'>CÒN PHẢI THU:</td>
                    <td style='padding:10px 0 2px 0; text-align:right; font-size:15.5px; font-weight:800; color:#475569;'>0đ (Đã chốt đóng)</td>
                </tr>
            ";
        } else {
            $tieuDeChungTu = 'PHIẾU XÁC NHẬN ĐẶT CỌC';
            $badgeTrangThaiHD = "<span style='background:#fef3c7; color:#92400e; border:1px solid #fde68a; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800;'>ĐÃ ĐẶT CỌC GIỮ SÂN</span>";
            $dongCuoiThanhToanHtml = "
                <tr style='border-top:2px solid #0f172a;'>
                    <td style='padding:10px 0 2px 0; font-size:14.5px; font-weight:800; color:#e11d48;'>CÒN THU TẠI SÂN:</td>
                    <td style='padding:10px 0 2px 0; text-align:right; font-size:15.5px; font-weight:800; color:#e11d48;'>" . number_format($conPhaiThu, 0, ',', '.') . "đ</td>
                </tr>
            ";
        }

        $dongKhuyenMaiHtml = ($soTienGiam > 0)
            ? "<tr><td style='padding:5px 0; color:#2563eb;'>Chiết khấu khuyến mãi (" . ($kmObj ? $kmObj->TenKhuyenMai : 'Voucher') . "):</td><td style='padding:5px 0; text-align:right; font-weight:700; color:#2563eb;'>-" . number_format($soTienGiam, 0, ',', '.') . "đ</td></tr>"
            : "";

        $dongKhongDenHtml = ($tongCocKhongDen > 0)
            ? "<tr><td style='padding:5px 0; color:#64748b;'>Tiền cọc giữ lại ({$soTranKhongDen} ca không đến):</td><td style='padding:5px 0; text-align:right; font-weight:600; color:#64748b;'>" . number_format($tongCocKhongDen, 0, ',', '.') . "đ</td></tr>"
            : "";

        return "
            <div style='border:1.5px solid #cbd5e1; border-radius:8px; overflow:hidden; margin:18px 0; background:#ffffff; font-family:Arial,sans-serif; color:#0f172a;'>
                <!-- Header thông tin đơn vị & số hóa đơn -->
                <div style='padding:18px 22px; border-bottom:2px solid #0b5d3b; background:#f8fafc;'>
                    <table style='width:100%; border-collapse:collapse;'>
                        <tr>
                            <td style='vertical-align:top; padding-right:16px;'>
                                <div style='font-size:16px; font-weight:800; color:#0b5d3b; text-transform:uppercase; white-space:nowrap;'>HỆ THỐNG SÂN BÓNG ĐÁ DN FOOTBALL</div>
                                <div style='font-size:13px; color:#334155; margin-top:4px;'><strong>Đơn vị quản lý:</strong> {$tenCumSan}</div>
                                <div style='font-size:12.5px; color:#475569; margin-top:2px;'><strong>Địa chỉ:</strong> {$diaChiCum}</div>
                                <div style='font-size:12.5px; color:#475569; margin-top:2px;'><strong>Hotline CSKH:</strong> {$hotlineCoSo}</div>
                            </td>
                            <td style='vertical-align:top; text-align:right;'>
                                <div style='font-size:17px; font-weight:800; color:#0f172a; letter-spacing:0.3px; white-space:nowrap;'>{$tieuDeChungTu}</div>
                                <div style='font-size:13px; color:#334155; margin-top:4px;'>Số HĐ: <strong style='font-family:monospace; font-size:14px; color:#0b5d3b;'>#{$hoaDon->MaHoaDonDatSan}</strong></div>
                                <div style='font-size:12.5px; color:#475569; margin-top:2px;'>Ngày lập: {$ngayLap}</div>
                                <div style='margin-top:6px;'>{$badgeTrangThaiHD}</div>
                            </td>
                        </tr>
                    </table>
                </div>

                <!-- Thông tin khách hàng -->
                <div style='padding:14px 22px; background:#ffffff; border-bottom:1px solid #e2e8f0; font-size:13px;'>
                    <table style='width:100%; border-collapse:collapse;'>
                        <tr>
                            <td style='padding:3px 0; width:55%;'><strong>Khách hàng / Đơn vị:</strong> {$tenKhach}</td>
                            <td style='padding:3px 0;'><strong>Số điện thoại:</strong> {$sdtKhach}</td>
                        </tr>
                        <tr>
                            <td style='padding:3px 0;'><strong>Hình thức dịch vụ:</strong> {$loaiHinhDichVu}</td>
                            <td style='padding:3px 0;'><strong>Phương thức đặt cọc:</strong> {$ptText}</td>
                        </tr>
                        " . ($emailKhach ? "<tr><td colspan='2' style='padding:3px 0;'><strong>Email nhận chứng từ:</strong> {$emailKhach}</td></tr>" : "") . "
                    </table>
                </div>

                <!-- Bảng kê chi tiết các ca đặt sân -->
                <div style='padding:16px 22px;'>
                    <table style='width:100%; border-collapse:collapse; font-size:13px; margin-bottom:16px;'>
                        <thead>
                            <tr style='background:#f1f5f9; color:#0f172a;'>
                                <th style='border:1px solid #cbd5e1; padding:9px 6px; width:40px; text-align:center;'>STT</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 8px; width:95px; text-align:center;'>Mã Vé</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 10px; text-align:left;'>Chi Tiết Sân Bóng & Cơ Sở</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 8px; width:135px; text-align:center;'>Thời Gian Sử Dụng</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 8px; width:100px; text-align:center;'>Trạng Thái</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 10px; width:110px; text-align:right;'>Đơn Giá</th>
                                <th style='border:1px solid #cbd5e1; padding:9px 10px; width:110px; text-align:right;'>Đã Đặt Cọc</th>
                            </tr>
                        </thead>
                        <tbody>{$rowsHtml}</tbody>
                    </table>

                    <!-- Bảng tổng hợp tài chính -->
                    <table style='width:380px; margin-left:auto; border-collapse:collapse; font-size:13.5px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:6px;'>
                        <tr>
                            <td style='padding:12px 16px;'>
                                <table style='width:100%; border-collapse:collapse;'>
                                    " . ($tongTienSanGoc > 0 ? "<tr><td style='padding:5px 0; color:#334155;'>Tổng tiền sân gốc ({$soTranTinhTienGoc} ca):</td><td style='padding:5px 0; text-align:right; font-weight:700; color:#0f172a;'>" . number_format($tongTienSanGoc, 0, ',', '.') . "đ</td></tr>" : "") . "
                                    {$dongKhongDenHtml}
                                    {$dongKhuyenMaiHtml}
                                    <tr>
                                        <td style='padding:5px 0; color:#475569;'>Thuế GTGT (VAT 8%):</td>
                                        <td style='padding:5px 0; text-align:right; font-weight:700; color:#475569;'>+" . number_format($thueVAT, 0, ',', '.') . "đ</td>
                                    </tr>
                                    <tr style='border-top:1px solid #cbd5e1;'>
                                        <td style='padding:7px 0 5px 0; font-weight:700; color:#0f172a;'>Tổng cộng giá trị Hóa đơn:</td>
                                        <td style='padding:7px 0 5px 0; text-align:right; font-weight:800; color:#0f172a;'>" . number_format($tongTienHD, 0, ',', '.') . "đ</td>
                                    </tr>
                                    <tr>
                                        <td style='padding:5px 0; color:#047857;'>{$labelTienDaTraTruoc}</td>
                                        <td style='padding:5px 0; text-align:right; font-weight:700; color:#047857;'>" . number_format($tongDaCoc, 0, ',', '.') . "đ</td>
                                    </tr>
                                    {$dongCuoiThanhToanHtml}
                                </table>
                            </td>
                        </tr>
                    </table>
                </div>

                <!-- Footer chứng từ -->
                <div style='padding:10px 22px; background:#f1f5f9; border-top:1px solid #cbd5e1; font-size:12px; color:#64748b; text-align:center;'>
                    Chứng từ điện tử được khởi tạo tự động từ Hệ thống Quản lý Sân bóng <strong>DN Football</strong> — Đà Nẵng.
                </div>
            </div>
        ";
    }

    public static function buildEmailHoaDonHtml($hoaDon, $tenKhach, $sdtKhach, $cacVe, $soTienGiam = 0)
    {
        return self::buildEmailHoaDonTuModel($hoaDon);
    }

    /**
     * Tự động gộp các Hóa đơn đặt sân bị tách lẻ của cùng 1 Giải đấu (MaGiaiDau) về 1 Hóa đơn duy nhất
     */
    public static function gopHoaDonGiaiDauBiTach()
    {
        $danhSachMaGiaiDau = DatSan::whereNotNull('MaGiaiDau')
            ->distinct()
            ->pluck('MaGiaiDau');

        if ($danhSachMaGiaiDau->isEmpty()) {
            return;
        }

        foreach ($danhSachMaGiaiDau as $maGiaiDau) {
            $cacDatSan = DatSan::with('chiTietHoaDon')
                ->where('MaGiaiDau', $maGiaiDau)
                ->orderBy('MaDatSan', 'asc')
                ->get();

            if ($cacDatSan->isEmpty()) {
                continue;
            }

            // Lấy danh sách các MaHoaDonDatSan đang gắn với các trận của giải đấu này
            $maHoaDonIds = $cacDatSan->map(function ($ds) {
                return $ds->chiTietHoaDon ? $ds->chiTietHoaDon->MaHoaDonDatSan : null;
            })->filter()->unique()->values();

            $chuaDuChiTiet = $cacDatSan->contains(function ($ds) {
                return $ds->chiTietHoaDon === null;
            });

            // Nếu tất cả các trận của giải đã nằm chung trong đúng 1 Hóa đơn và đủ ChiTietHoaDon
            if ($maHoaDonIds->count() === 1 && !$chuaDuChiTiet) {
                $maHD = $maHoaDonIds->first();
                self::dongBoHoaDonDatSan($maHD);
                continue;
            }

            DB::beginTransaction();
            try {
                $firstDS = $cacDatSan->first();
                $maHoaDonChinh = $maHoaDonIds->first();

                // Nếu giải đấu chưa có hóa đơn nào thì tạo mới 1 hóa đơn chính
                if (!$maHoaDonChinh) {
                    $tongGoc = (float) $cacDatSan->sum('TongTien');
                    $vat = self::tinhThueVATLamTronDuoi($tongGoc);
                    $hdMoi = HoaDonDatSan::create([
                        'MaNguoiDung'         => $firstDS->MaNguoiDung,
                        'MaGiaoDich'          => null,
                        'MaKhuyenMai'         => null,
                        'TongTien'            => $tongGoc + $vat,
                        'ThueVAT'             => $vat,
                        'PhuongThucThanhToan' => 'ViDienTu',
                        'TrangThai'           => 'DaCoc'
                    ]);
                    $maHoaDonChinh = $hdMoi->MaHoaDonDatSan;
                }

                // Gom toàn bộ ChiTietHoaDon của tất cả các trận trong giải đấu về $maHoaDonChinh
                foreach ($cacDatSan as $ds) {
                    DB::table('ChiTietHoaDon')->updateOrInsert(
                        ['MaDatSan' => $ds->MaDatSan],
                        [
                            'MaHoaDonDatSan' => $maHoaDonChinh,
                            'DonGia'         => $ds->TongTien ?? 0
                        ]
                    );
                }

                // Xóa các hóa đơn bị tách lẻ dư thừa của giải đấu này
                $maHoaDonThua = $maHoaDonIds->filter(fn($id) => $id !== $maHoaDonChinh)->values();
                if ($maHoaDonThua->isNotEmpty()) {
                    foreach ($maHoaDonThua as $idThua) {
                        $conTranKhac = DB::table('ChiTietHoaDon')
                            ->where('MaHoaDonDatSan', $idThua)
                            ->exists();
                        if (!$conTranKhac) {
                            HoaDonDatSan::where('MaHoaDonDatSan', $idThua)->delete();
                        }
                    }
                }

                // Đồng bộ lại Tổng tiền, Thuế VAT (8%) và Trạng thái của Hóa đơn chính sau khi đã gộp đủ các trận
                self::dongBoHoaDonDatSan($maHoaDonChinh);

                DB::commit();
            } catch (\Exception $e) {
                DB::rollBack();
            }
        }
    }

    public function layChiTietHoaDonDatSan($maHoaDon)
    {
        // Ghi nhận MaGiaiDau (nếu $maHoaDon thuộc về 1 trận giải đấu trước khi gộp)
        $datSanThuocHD = DatSan::whereHas('chiTietHoaDon', function ($q) use ($maHoaDon) {
            $q->where('MaHoaDonDatSan', $maHoaDon);
        })->first();
        $maGiaiDauLienQuan = $datSanThuocHD ? $datSanThuocHD->MaGiaiDau : null;

        // Tự động gộp các hóa đơn giải đấu bị tách lẻ
        self::gopHoaDonGiaiDauBiTach();

        $hoaDon = HoaDonDatSan::with(['nguoiDung', 'khuyenMai', 'chiTietHoaDons', 'datSans.sanBong.cumSan', 'datSans.sanBong.loaiSan', 'datSans.khungGio', 'datSans.giaiDau'])
            ->where('MaHoaDonDatSan', $maHoaDon)
            ->first();

        // Nếu người dùng bấm vào mã hóa đơn lẻ cũ đã được gộp sang hóa đơn chính của giải đấu
        if (!$hoaDon && $maGiaiDauLienQuan) {
            $hoaDon = HoaDonDatSan::with(['nguoiDung', 'khuyenMai', 'chiTietHoaDons', 'datSans.sanBong.cumSan', 'datSans.sanBong.loaiSan', 'datSans.khungGio', 'datSans.giaiDau'])
                ->whereHas('datSans', function ($q) use ($maGiaiDauLienQuan) {
                    $q->where('MaGiaiDau', $maGiaiDauLienQuan);
                })
                ->first();
        }

        if (!$hoaDon) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy hóa đơn đặt sân!'], 404);
        }

        $currentUser = auth('sanctum')->user() ?? auth()->user();
        if ($currentUser && $currentUser->VaiTro === 'KhachHang' && $hoaDon->TrangThai !== 'HoanThanh') {
            $tongDaCocCheck = (float) $hoaDon->datSans->where('TrangThai', '!=', 'DaHuy')->sum('TienCoc');
            $daTraDu100 = ($hoaDon->TrangThai !== 'DaHuy' && (float) $hoaDon->TongTien > 0 && $tongDaCocCheck >= (float) $hoaDon->TongTien);
            if (!$daTraDu100) {
                return response()->json([
                    'success' => false,
                    'message' => 'Chỉ có thể xuất hóa đơn khi hóa đơn đã hoàn thành hoặc đã thanh toán đủ 100%!'
                ], 403);
            }
        }

        // Sắp xếp toàn bộ các trận trong hóa đơn theo Ngày đá và Khung giờ tăng dần
        $sortedDatSans = $hoaDon->datSans->sortBy(function ($ds) {
            $ngay = $ds->NgayDa ?? '';
            $gio  = $ds->khungGio ? $ds->khungGio->GioBatDau : '';
            return $ngay . ' ' . $gio;
        })->values();
        $hoaDon->setRelation('datSans', $sortedDatSans);

        return response()->json(['success' => true, 'data' => $hoaDon]);
    }

    public function huyHoaDonKhachHang(Request $request, $maHoaDon)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);
        $hoaDon = HoaDonDatSan::where('MaHoaDonDatSan', $maHoaDon)->where('MaNguoiDung', $user->MaNguoiDung)->first();

        if (!$hoaDon) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy hóa đơn đặt sân!']);
        }

        $tatCaTranDaCoc = DatSan::with(['khungGio', 'sanBong.cumSan'])
            ->whereHas('chiTietHoaDon', function ($q) use ($maHoaDon) {
                $q->where('MaHoaDonDatSan', $maHoaDon);
            })
            ->where('TrangThai', 'DaCoc')
            ->get();

        if ($tatCaTranDaCoc->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Hóa đơn này không còn trận nào ở trạng thái Đã cọc để hủy!']);
        }

        // Lọc các trận khách chọn hủy (nếu không truyền ma_dat_sans thì mặc định hủy toàn bộ trận Đã cọc)
        $selectedIds = $request->input('ma_dat_sans', []);
        if (is_array($selectedIds) && count($selectedIds) > 0) {
            $selectedStrIds = array_map('strval', $selectedIds);
            $cacTranCanHuy = $tatCaTranDaCoc->filter(function ($ds) use ($selectedStrIds) {
                return in_array((string) $ds->MaDatSan, $selectedStrIds, true);
            })->values();
        } else {
            $cacTranCanHuy = $tatCaTranDaCoc;
        }

        if ($cacTranCanHuy->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Vui lòng chọn ít nhất 1 trận ở trạng thái Đã cọc để hủy!']);
        }

        foreach ($cacTranCanHuy as $ds) {
            if ($ds->MaGiaiDau !== null) {
                return response()->json(['success' => false, 'message' => 'Hóa đơn giải đấu vui lòng hủy tại tab Giải đấu!']);
            }
            $thoiGianDa = Carbon::parse($ds->NgayDa . ' ' . $ds->khungGio->GioBatDau);

            if (now()->diffInHours($thoiGianDa, false) < 10) {
                $ngayFormat = Carbon::parse($ds->NgayDa)->format('d/m/Y');
                $gioFormat = substr($ds->khungGio->GioBatDau, 0, 5);
                $contact = self::layLienHeQuanLyCumSan(
                    $ds->sanBong?->MaCumSan,
                    $ds->sanBong?->cumSan?->TenCumSan
                );
                return response()->json(array_merge([
                    'success' => false,
                    'message' => "Không thể hủy vì trận [{$ds->sanBong->TenSan} - {$gioFormat} ngày {$ngayFormat}] đã sát giờ đá (< 10 tiếng). Bạn có thể bỏ chọn trận này để hủy các trận còn lại hoặc gửi Yêu cầu hủy gấp!"
                ], $contact));
            }
        }

        $tongTranDaCocBanDau = $tatCaTranDaCoc->count();
        $soTranHuy = $cacTranCanHuy->count();
        $laHuyToanBo = ($soTranHuy === $tongTranDaCocBanDau);
        $idsCanHuy = $cacTranCanHuy->pluck('MaDatSan')->map(fn($id) => (string) $id)->toArray();

        DB::beginTransaction();
        try {
            $tongTienHoan = (float) $cacTranCanHuy->sum('TienCoc');

            DatSan::whereIn('MaDatSan', $idsCanHuy)
                ->where('TrangThai', 'DaCoc')
                ->update(['TrangThai' => 'DaHuy']);

            self::dongBoHoaDonDatSan($maHoaDon);

            $soDuTruoc = $user->SoDuVi;
            $soDuSau = $soDuTruoc + $tongTienHoan;
            $user->update(['SoDuVi' => $soDuSau]);

            $noiDungGD = $laHuyToanBo
                ? "Hoàn cọc hủy toàn bộ hóa đơn #{$maHoaDon} ({$soTranHuy} trận)"
                : "Hoàn cọc hủy {$soTranHuy} trận trong hóa đơn #{$maHoaDon}";

            GiaoDich::create([
                'MaNguoiDung'  => $user->MaNguoiDung,
                'LoaiGiaoDich' => 'HoanTienHuySan',
                'DongTien'     => 'Cong',
                'SoTien'       => $tongTienHoan,
                'SoDuTruoc'    => $soDuTruoc,
                'SoDuSau'      => $soDuSau,
                'NoiDung'      => $noiDungGD
            ]);

            DB::commit();

            if ($user->Email) {
                $emailNhan   = $user->Email;
                $tenKhach    = $user->HoTen;
                $tongHoanStr = number_format($tongTienHoan, 0, ',', '.') . 'đ';
                $soDuSauStr  = number_format($soDuSau, 0, ',', '.') . 'đ';
                $thoiGianHuy = now()->format('H:i - d/m/Y');

                $dsTranHtml = '';
                foreach ($cacTranCanHuy as $dsItem) {
                    $tenSanItem = $dsItem->sanBong ? $dsItem->sanBong->TenSan : 'Sân bóng';
                    $cumSanItem = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->TenCumSan : '';
                    $ngayItem   = Carbon::parse($dsItem->NgayDa)->format('d/m/Y');
                    $gioItem    = $dsItem->khungGio ? substr($dsItem->khungGio->GioBatDau, 0, 5) . ' - ' . substr($dsItem->khungGio->GioKetThuc, 0, 5) : '';
                    $cocItem    = number_format($dsItem->TienCoc, 0, ',', '.') . 'đ';
                    $dsTranHtml .= "<li style='margin-bottom:4px;'><strong>Vé #PT-{$dsItem->MaDatSan}:</strong> {$tenSanItem} ({$cumSanItem}) — {$gioItem} ngày {$ngayItem} (Cọc: <strong>{$cocItem}</strong>)</li>";
                }

                $tieuDeMail = $laHuyToanBo
                    ? "XÁC NHẬN HỦY HÓA ĐƠN ĐẶT SÂN (#{$maHoaDon})"
                    : "XÁC NHẬN HỦY {$soTranHuy} TRẬN TRONG HÓA ĐƠN (#{$maHoaDon})";
                $moTaMail = $laHuyToanBo
                    ? "Hệ thống <strong>DN Football</strong> xác nhận bạn đã hủy toàn bộ <strong>{$soTranHuy} trận</strong> thuộc Hóa đơn <strong>#{$maHoaDon}</strong> vào lúc {$thoiGianHuy}:"
                    : "Hệ thống <strong>DN Football</strong> xác nhận bạn đã hủy <strong>{$soTranHuy} trận</strong> dưới đây thuộc Hóa đơn <strong>#{$maHoaDon}</strong> vào lúc {$thoiGianHuy} (các trận còn lại trong hóa đơn vẫn giữ nguyên hiệu lực):";
                $subjectMail = $laHuyToanBo
                    ? "Xác nhận hủy Hóa đơn đặt sân #{$maHoaDon} & Hoàn cọc - DN Football"
                    : "Xác nhận hủy {$soTranHuy} trận (HĐ #{$maHoaDon}) & Hoàn cọc - DN Football";

                dispatch(function () use ($emailNhan, $tenKhach, $tieuDeMail, $moTaMail, $subjectMail, $tongHoanStr, $soDuSauStr, $dsTranHtml) {
                    try {
                        $html = "
                            <div style='font-family:Arial,sans-serif; max-width:640px; margin:0 auto; color:#0f172a; line-height:1.6; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;'>
                                <div style='background:#0b5d3b; color:#fff; padding:18px 22px;'>
                                    <h2 style='margin:0; font-size:18px;'>{$tieuDeMail}</h2>
                                </div>
                                <div style='padding:20px 22px; background:#fff;'>
                                    <p style='margin-top:0;'>Xin chào <strong>{$tenKhach}</strong>,</p>
                                    <p>{$moTaMail}</p>
                                    <ul style='background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 18px 14px 32px;'>
                                        {$dsTranHtml}
                                    </ul>
                                    <div style='background:#ecfdf5; border:1px solid #a7f3d0; border-radius:8px; padding:12px 16px; margin-top:14px;'>
                                        <div><strong>Tổng tiền cọc hoàn lại:</strong> <span style='color:#047857; font-weight:800; font-size:16px;'>+{$tongHoanStr}</span> (Đã cộng vào Ví điện tử DN Football)</div>
                                        <div style='margin-top:4px;'><strong>Số dư ví hiện tại:</strong> <strong style='color:#0f172a;'>{$soDuSauStr}</strong></div>
                                    </div>
                                    <p style='margin-top:16px; margin-bottom:0; color:#475569; font-size:13.5px;'>Cảm ơn bạn đã sử dụng dịch vụ của <strong>DN Football</strong>!</p>
                                </div>
                            </div>
                        ";
                        Mail::html($html, function ($message) use ($emailNhan, $subjectMail) {
                            $message->to($emailNhan)->subject($subjectMail);
                        });
                    } catch (\Exception $e) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail huyHoaDonKhachHang: ' . $e->getMessage());
                    }
                })->afterResponse();
            }

            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            $phamViText = $laHuyToanBo
                ? "toàn bộ {$soTranHuy} trận trong hóa đơn #{$maHoaDon}"
                : "{$soTranHuy}/{$tongTranDaCocBanDau} trận trong hóa đơn #{$maHoaDon}";

            return response()->json([
                'success' => true,
                'message' => "Đã hủy thành công {$phamViText} và hoàn " . number_format($tongTienHoan, 0, ',', '.') . "đ vào ví!"
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    public function guiOtpHuyHoaDonGuest(Request $request, $maHoaDon)
    {
        $selectedIds = $request->input('ma_dat_sans', []);

        $query = DatSan::with(['sanBong.cumSan', 'khungGio'])
            ->whereHas('chiTietHoaDon', function ($q) use ($maHoaDon) {
                $q->where('MaHoaDonDatSan', $maHoaDon);
            })
            ->where('TrangThai', 'DaCoc');

        if (is_array($selectedIds) && count($selectedIds) > 0) {
            $query->whereIn('MaDatSan', $selectedIds);
        }

        $cacTran = $query->get();

        if ($cacTran->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy trận Đã cọc nào hợp lệ để gửi OTP hủy!']);
        }

        $first = $cacTran->first();
        if ($first->MaNguoiDung !== null || !$first->EmailNguoiDat) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy email khách vãng lai của hóa đơn này!']);
        }

        // Đếm tổng số trận đang Đã cọc của cả hóa đơn để phân biệt Hủy 1 phần hay Hủy toàn bộ
        $tongTranDaCocTrongHD = DatSan::whereHas('chiTietHoaDon', function ($q) use ($maHoaDon) {
                $q->where('MaHoaDonDatSan', $maHoaDon);
            })
            ->where('TrangThai', 'DaCoc')
            ->count();

        $sortedIds = $cacTran->pluck('MaDatSan')->map(fn($id) => (string) $id)->sort()->values()->toArray();
        $otp = (string) rand(100000, 999999);

        // Lưu kèm danh sách ID các trận được chọn vào Cache để đảm bảo lúc bấm Xác nhận không bị lệch trận
        \Illuminate\Support\Facades\Cache::put('guest_cancel_invoice_otp_' . $maHoaDon, [
            'otp'         => $otp,
            'ma_dat_sans' => $sortedIds
        ], now()->addMinutes(5));

        $tongCoc = number_format($cacTran->sum('TienCoc'), 0, ',', '.') . 'đ';
        $soTran = $cacTran->count();
        $laHuyToanBo = ($soTran === $tongTranDaCocTrongHD);

        $danhSachTranHtml = '';
        foreach ($cacTran as $dsItem) {
            $tenSanItem = $dsItem->sanBong ? $dsItem->sanBong->TenSan : 'Sân bóng';
            $cumSanItem = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->TenCumSan : '';
            $ngayDaItem = date('d/m/Y', strtotime($dsItem->NgayDa));
            $gioDaItem  = $dsItem->khungGio ? substr($dsItem->khungGio->GioBatDau, 0, 5) . ' - ' . substr($dsItem->khungGio->GioKetThuc, 0, 5) : '';
            $cocItem    = number_format($dsItem->TienCoc, 0, ',', '.') . 'đ';

            $danhSachTranHtml .= "
                <li style='margin-bottom: 4px;'>
                    <strong>Vé #PT-{$dsItem->MaDatSan}:</strong> {$tenSanItem} ({$cumSanItem}) — {$gioDaItem} ngày {$ngayDaItem} (Cọc: <strong>{$cocItem}</strong>)
                </li>
            ";
        }

        $moTaYeuCau = $laHuyToanBo
            ? "hủy toàn bộ <strong>{$soTran} trận</strong> trong hóa đơn <strong>#{$maHoaDon}</strong>"
            : "hủy <strong>{$soTran}/{$tongTranDaCocTrongHD} trận</strong> được chọn trong hóa đơn <strong>#{$maHoaDon}</strong>";

        try {
            $noiDungMail = "
                <h2>Mã xác thực (OTP) hủy lịch đặt sân - Hóa đơn #{$maHoaDon}</h2>
                <p>Chào <strong>{$first->TenNguoiDat}</strong>,</p>
                <p>Hệ thống DN Football vừa nhận được yêu cầu {$moTaYeuCau}:</p>
                <ul>
                    {$danhSachTranHtml}
                </ul>
                <p><strong>Tổng số tiền cọc hoàn trả (1 lần):</strong> <span style='color:#10b981; font-weight:bold; font-size:16px;'>{$tongCoc}</span></p>
                <p>Mã OTP xác nhận của bạn là: <strong style='font-size: 22px; color: #e11d48; letter-spacing: 2px;'>{$otp}</strong> (Hiệu lực 5 phút)</p>
                <p><em>Vui lòng đọc mã OTP này cho nhân viên/quản lý sân để hoàn tất thủ tục hủy lịch và nhận lại tiền cọc.</em></p>
            ";
            Mail::html($noiDungMail, function ($message) use ($first, $maHoaDon, $soTran) {
                $message->to($first->EmailNguoiDat)
                        ->subject("Mã OTP Xác Nhận Hủy {$soTran} Trận (HĐ #{$maHoaDon}) - DN Football");
            });

            return response()->json([
                'success' => true,
                'message' => "Đã gửi mã OTP xác nhận hủy {$soTran} trận tới email: {$first->EmailNguoiDat}"
            ]);
        } catch (\Exception $e) {
            return response()->json(['success' => false, 'message' => 'Lỗi gửi email OTP: ' . $e->getMessage()]);
        }
    }

    public function huyHoaDonAdmin(Request $request, $maHoaDon)
    {
        $userDangNhap = auth()->user();
        $selectedIds = $request->input('ma_dat_sans', []);

        $tatCaTranDaCoc = DatSan::with(['sanBong.cumSan', 'khungGio'])
            ->whereHas('chiTietHoaDon', function ($q) use ($maHoaDon) {
                $q->where('MaHoaDonDatSan', $maHoaDon);
            })
            ->where('TrangThai', 'DaCoc')
            ->get();

        if ($tatCaTranDaCoc->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Hóa đơn này không còn trận nào ở trạng thái Đã cọc để hủy!']);
        }

        // Lọc ra các trận được chọn hủy (nếu không truyền ma_dat_sans thì mặc định hủy toàn bộ trận Đã cọc)
        if (is_array($selectedIds) && count($selectedIds) > 0) {
            $selectedStrIds = array_map('strval', $selectedIds);
            $cacTranCanHuy = $tatCaTranDaCoc->filter(function ($ds) use ($selectedStrIds) {
                return in_array((string) $ds->MaDatSan, $selectedStrIds, true);
            })->values();
        } else {
            $cacTranCanHuy = $tatCaTranDaCoc;
        }

        if ($cacTranCanHuy->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Vui lòng chọn ít nhất 1 trận ở trạng thái Đã cọc để hủy!']);
        }

        $first = $cacTranCanHuy->first();
        $tongSoTranDaCocBanDau = $tatCaTranDaCoc->count();
        $soTranHuy = $cacTranCanHuy->count();
        $laHuyToanBo = ($soTranHuy === $tongSoTranDaCocBanDau);
        $tongTienHoan = (float) $cacTranCanHuy->sum('TienCoc');
        $idsCanHuy = $cacTranCanHuy->pluck('MaDatSan')->map(fn($id) => (string) $id)->sort()->values()->toArray();

        DB::beginTransaction();
        try {
            if ($first->MaNguoiDung !== null) {
                // LUỒNG 1: KHÁCH THÀNH VIÊN -> Hoàn cọc vào Ví điện tử
                $khach = NguoiDung::find($first->MaNguoiDung);
                if ($khach) {
                    $soDuTruoc = $khach->SoDuVi;
                    $soDuSau = $soDuTruoc + $tongTienHoan;
                    $khach->update(['SoDuVi' => $soDuSau]);

                    $noiDungGD = $laHuyToanBo
                        ? "Hỗ trợ hủy toàn bộ hóa đơn đặt sân #{$maHoaDon} ({$soTranHuy} trận) - Hoàn vào ví"
                        : "Hỗ trợ hủy {$soTranHuy} trận trong hóa đơn #{$maHoaDon} - Hoàn vào ví";

                    if ($tongTienHoan > 0) {
                        GiaoDich::create([
                            'MaNguoiDung'    => $khach->MaNguoiDung,
                            'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung,
                            'LoaiGiaoDich'   => 'HoanTienHuySan',
                            'DongTien'       => 'Cong',
                            'SoTien'         => $tongTienHoan,
                            'SoDuTruoc'      => $soDuTruoc,
                            'SoDuSau'        => $soDuSau,
                            'NoiDung'        => $noiDungGD
                        ]);
                    }

                    $tieuDeTB = $laHuyToanBo
                        ? "Hóa đơn đặt sân #{$maHoaDon} đã được hủy"
                        : "Đã hủy {$soTranHuy} trận trong hóa đơn #{$maHoaDon}";

                    $noiDungTB = $laHuyToanBo
                        ? "Ban quản lý đã hỗ trợ hủy toàn bộ {$soTranHuy} trận trong hóa đơn #{$maHoaDon}. Số tiền cọc " . number_format($tongTienHoan, 0, ',', '.') . "đ đã được hoàn lại vào ví của bạn."
                        : "Ban quản lý đã hỗ trợ hủy {$soTranHuy} trận được chọn trong hóa đơn #{$maHoaDon}. Số tiền cọc " . number_format($tongTienHoan, 0, ',', '.') . "đ đã được hoàn lại vào ví của bạn.";

                    ThongBao::create([
                        'MaNguoiDung'  => $khach->MaNguoiDung,
                        'TieuDe'       => $tieuDeTB,
                        'NoiDung'      => $noiDungTB,
                        'LoaiThongBao' => 'DatSan'
                    ]);
                }
            } else {
                // LUỒNG 2: KHÁCH VÃNG LAI & ĐẶT SÂN HỘ -> Xác thực OTP qua Email
                $otpInput = trim($request->input('otp', ''));
                $cachedData = \Illuminate\Support\Facades\Cache::get('guest_cancel_invoice_otp_' . $maHoaDon);

                $cachedOtp = is_array($cachedData) ? ($cachedData['otp'] ?? null) : $cachedData;
                $cachedIds = is_array($cachedData) ? ($cachedData['ma_dat_sans'] ?? null) : null;

                if (!$otpInput || !$cachedOtp || $otpInput !== (string) $cachedOtp) {
                    DB::rollBack();
                    return response()->json([
                        'success' => false,
                        'message' => 'Mã OTP không chính xác hoặc đã hết hạn! Vui lòng kiểm tra lại.'
                    ]);
                }

                // Kiểm tra danh sách trận lúc bấm Xác nhận phải khớp với danh sách trận lúc gửi OTP
                if (is_array($cachedIds) && $cachedIds !== $idsCanHuy) {
                    DB::rollBack();
                    return response()->json([
                        'success' => false,
                        'message' => 'Danh sách trận chọn hủy đã thay đổi sau khi gửi OTP! Vui lòng bấm "Gửi lại OTP" để cập nhật đúng số tiền hoàn trả.'
                    ]);
                }

                \Illuminate\Support\Facades\Cache::forget('guest_cancel_invoice_otp_' . $maHoaDon);
            }

            // Chỉ cập nhật trạng thái DaHuy cho đúng các trận được chọn
            DatSan::whereIn('MaDatSan', $idsCanHuy)
                ->where('TrangThai', 'DaCoc')
                ->update([
                    'TrangThai'      => 'DaHuy',
                    'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung
                ]);

            // Đồng bộ lại TongTien, ThueVAT, KhuyenMai và TrangThai của HoaDonDatSan
            self::dongBoHoaDonDatSan($maHoaDon);

            if ($first->MaGiaiDau !== null) {
                $giaiDau = GiaiDau::find($first->MaGiaiDau);
                if ($giaiDau) {
                    $conTranDaCoc = DatSan::where('MaGiaiDau', $giaiDau->MaGiaiDau)->where('TrangThai', 'DaCoc')->exists();
                    if (!$conTranDaCoc) {
                        $coTranDaXong = DatSan::where('MaGiaiDau', $giaiDau->MaGiaiDau)->whereIn('TrangThai', ['HoanThanh', 'KhongDen'])->exists();
                        $giaiDau->update(['TrangThai' => $coTranDaXong ? 'HoanThanh' : 'DaHuy']);
                    }
                }
            }

            DB::commit();

            // GỬI 1 EMAIL XÁC NHẬN HỦY & HOÀN CỌC CHO CẢ KHÁCH THÀNH VIÊN VÀ KHÁCH VÃNG LAI (CHẠY NGẦM)
            $laThanhVienHD = ($first->MaNguoiDung !== null);
            $khachMailObj  = $laThanhVienHD ? NguoiDung::find($first->MaNguoiDung) : null;
            $emailHuyHD    = $laThanhVienHD ? ($khachMailObj->Email ?? null) : $first->EmailNguoiDat;
            $tenKhachHuyHD = $laThanhVienHD ? ($khachMailObj->HoTen ?? 'Quý khách') : ($first->TenNguoiDat ?: 'Quý khách');

            if ($emailHuyHD) {
                $tongCocStr  = number_format($tongTienHoan, 0, ',', '.') . 'đ';
                $thoiGianHuy = now()->format('H:i - d/m/Y');
                $danhSachTranHtml = '';

                foreach ($cacTranCanHuy as $dsItem) {
                    $maVeItem   = $dsItem->MaGiaiDau ? "GD-{$dsItem->MaGiaiDau}" : "PT-{$dsItem->MaDatSan}";
                    $tenSanItem = $dsItem->sanBong ? $dsItem->sanBong->TenSan : 'Sân bóng';
                    $cumSanItem = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->TenCumSan : '';
                    $ngayDaItem = date('d/m/Y', strtotime($dsItem->NgayDa));
                    $gioDaItem  = $dsItem->khungGio ? substr($dsItem->khungGio->GioBatDau, 0, 5) . ' - ' . substr($dsItem->khungGio->GioKetThuc, 0, 5) : '';
                    $cocItem    = number_format($dsItem->TienCoc, 0, ',', '.') . 'đ';

                    $danhSachTranHtml .= "
                        <li style='margin-bottom: 4px;'>
                            <strong>Vé #{$maVeItem}:</strong> {$tenSanItem} ({$cumSanItem}) — {$gioDaItem} ngày {$ngayDaItem} (Cọc: <strong>{$cocItem}</strong>)
                        </li>
                    ";
                }

                $tieuDeMail = $laHuyToanBo
                    ? "Xác nhận hủy toàn bộ Hóa đơn đặt sân #{$maHoaDon} thành công"
                    : "Xác nhận hủy {$soTranHuy} trận trong Hóa đơn đặt sân #{$maHoaDon} thành công";

                $moTaMail = $laHuyToanBo
                    ? "Ban quản lý đã hỗ trợ hủy toàn bộ <strong>{$soTranHuy} trận</strong> trong hóa đơn đặt sân <strong>#{$maHoaDon}</strong> vào lúc {$thoiGianHuy}:"
                    : "Ban quản lý đã hỗ trợ hủy <strong>{$soTranHuy} trận</strong> dưới đây trong hóa đơn đặt sân <strong>#{$maHoaDon}</strong> vào lúc {$thoiGianHuy} (các trận còn lại trong hóa đơn vẫn giữ nguyên hiệu lực):";

                $thongTinHoanTienHtml = $laThanhVienHD
                    ? "<div><strong>Tổng tiền cọc hoàn lại:</strong> <span style='color:#047857; font-weight:800; font-size:16px;'>+{$tongCocStr}</span> (Đã cộng vào Ví điện tử DN Football)</div>
                    <div style='margin-top:4px;'><strong>Số dư ví hiện tại:</strong> <strong style='color:#0f172a;'>" . number_format((float) ($khachMailObj->SoDuVi ?? 0), 0, ',', '.') . "đ</strong></div>"
                    : "<div><strong>Tổng tiền cọc hoàn lại:</strong> <span style='color:#047857; font-weight:800; font-size:16px;'>{$tongCocStr}</span> (Hoàn trả trực tiếp theo quy định)</div>";

                $mailHuyHD = "
                    <div style='font-family:Arial,sans-serif; max-width:640px; margin:0 auto; color:#0f172a; line-height:1.6; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;'>
                        <div style='background:#0b5d3b; color:#fff; padding:18px 22px;'>
                            <h2 style='margin:0; font-size:18px;'>{$tieuDeMail}</h2>
                        </div>
                        <div style='padding:20px 22px; background:#fff;'>
                            <p style='margin-top:0;'>Chào <strong>{$tenKhachHuyHD}</strong>,</p>
                            <p>{$moTaMail}</p>
                            <ul style='background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 18px 14px 32px;'>
                                {$danhSachTranHtml}
                            </ul>
                            <div style='background:#ecfdf5; border:1px solid #a7f3d0; border-radius:8px; padding:12px 16px; margin-top:14px;'>
                                {$thongTinHoanTienHtml}
                            </div>
                            <p style='margin-top:16px; margin-bottom:0; color:#475569; font-size:13.5px;'>Cảm ơn bạn đã sử dụng dịch vụ của <strong>DN Football</strong>!</p>
                        </div>
                    </div>
                ";

                $subjHuyHD = $laHuyToanBo
                    ? "Xác nhận hủy Hóa đơn đặt sân #{$maHoaDon} - DN Football"
                    : "Xác nhận hủy {$soTranHuy} trận (HĐ #{$maHoaDon}) - DN Football";

                dispatch(function () use ($emailHuyHD, $subjHuyHD, $mailHuyHD) {
                    try {
                        Mail::html($mailHuyHD, function ($message) use ($emailHuyHD, $subjHuyHD) {
                            $message->to($emailHuyHD)->subject($subjHuyHD);
                        });
                    } catch (\Exception $mailEx) {
                        \Illuminate\Support\Facades\Log::error('Lỗi gửi mail hủy hóa đơn admin: ' . $mailEx->getMessage());
                    }
                })->afterResponse();
            }

            if ($first->MaNguoiDung !== null) {
                broadcast(new \App\Events\UserDataUpdated($first->MaNguoiDung))->toOthers();
            }
            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            $phamViText = $laHuyToanBo
                ? "toàn bộ {$soTranHuy} trận trong hóa đơn #{$maHoaDon}"
                : "{$soTranHuy}/{$tongSoTranDaCocBanDau} trận trong hóa đơn #{$maHoaDon}";

            $msgSuccess = ($first->MaNguoiDung === null)
                ? "Đã hủy thành công {$phamViText} (Tổng hoàn cọc: " . number_format($tongTienHoan, 0, ',', '.') . "đ) và gửi Email xác nhận!"
                : "Đã hủy thành công {$phamViText} và hoàn " . number_format($tongTienHoan, 0, ',', '.') . "đ vào ví khách hàng!";

            return response()->json([
                'success' => true,
                'message' => $msgSuccess
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    /**
     * Trừ giảm TienCoc trên các đặt sân đang hoạt động của Hóa đơn khi hoàn tiền chênh lệch dời lịch
     * Đảm bảo sum(TienCoc) luôn khớp chính xác với TongTien hóa đơn mới
     */
    private static function giamTienCocHoaDonKhiHoanChenhLech($hoaDon, $datSanTarget, float $soTienHoan): void
    {
        $conCanTru = $soTienHoan;
        if ($conCanTru <= 0) return;

        // Ưu tiên trừ trước vào chính ca vừa dời lịch
        $cocHienTai = (float) $datSanTarget->TienCoc;
        $truTrucTiep = min($cocHienTai, $conCanTru);
        if ($truTrucTiep > 0) {
            $datSanTarget->update(['TienCoc' => max(0, $cocHienTai - $truTrucTiep)]);
            $conCanTru -= $truTrucTiep;
        }

        // Nếu vẫn còn dư (trường hợp hóa đơn nhiều trận có KM/VAT dồn), trừ tiếp vào các trận DaCoc khác trong cùng hóa đơn
        if ($conCanTru > 0 && $hoaDon) {
            $cacTranKhac = $hoaDon->datSans
                ->where('TrangThai', 'DaCoc')
                ->where('MaDatSan', '!=', $datSanTarget->MaDatSan);

            foreach ($cacTranKhac as $tranKhac) {
                if ($conCanTru <= 0) break;
                $cocKhac = (float) $tranKhac->TienCoc;
                $truKhac = min($cocKhac, $conCanTru);
                if ($truKhac > 0) {
                    $tranKhac->update(['TienCoc' => max(0, $cocKhac - $truKhac)]);
                    $conCanTru -= $truKhac;
                }
            }
        }

        $datSanTarget->refresh();
    }

    /**
     * Hàm dùng chung: Gửi Email xác nhận dời lịch đặt sân (kèm QR Code vé điện tử & thông tin hóa đơn cập nhật)
     * Áp dụng cho cả lúc Khách hàng tự dời lịch lẫn lúc Quản lý sân / Nhân viên dời lịch hộ khách
     */
    private static function guiEmailXacNhanDoiLich(
        $emailNhan,
        $tenKhach,
        $maVeRaw,
        $maHoaDon,
        $tenCumSan,
        $tenSanCu,
        $gioCuStr,
        $ngayCuStr,
        $tenSanMoi,
        $gioMoiStr,
        $ngayMoiStr,
        $donGiaMoi,
        $tienCocVe,
        $conThuTaiSanHD = null,
        $laAdminHoTro = false,
        $soTienHoanChenhLech = 0,
        $laKhachVangLai = false
    ) {
        if (!$emailNhan) {
            return;
        }

        try {
            $qrUrl = "https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=6&data=" . urlencode($maVeRaw);
            $donGiaMoiFormat = number_format((float) $donGiaMoi, 0, ',', '.') . 'đ';
            $tienCocFormat   = number_format((float) $tienCocVe, 0, ',', '.') . 'đ';
            $hoanChenhLechHtml = '';
            if ($soTienHoanChenhLech > 0) {
                $hoanFmt = number_format((float) $soTienHoanChenhLech, 0, ',', '.') . 'đ';
                $ghiChuNoiHoan = $laKhachVangLai
                    ? 'Quản lý/Nhân viên sân hoàn trả trực tiếp cho quý khách'
                    : 'Đã tự động cộng vào Ví điện tử DN Football của bạn';
                $hoanChenhLechHtml = "<li><strong>Tiền chênh lệch hoàn lại:</strong> <span style='color:#047857; font-weight:bold;'>+{$hoanFmt}</span> ({$ghiChuNoiHoan})</li>";
            }
            $conThuHtml = ($conThuTaiSanHD !== null)
                ? "<li><strong>Còn thu tại sân (Hóa đơn #{$maHoaDon}):</strong> <span style='color:" . ($conThuTaiSanHD > 0 ? "#e11d48" : "#047857") . "; font-weight:bold;'>" . number_format((float) $conThuTaiSanHD, 0, ',', '.') . "đ" . ($conThuTaiSanHD == 0 ? " (Đã thanh toán đủ 100%)" : "") . "</span></li>"
                : "";

            $loiMoDau = $laAdminHoTro
                ? "Theo yêu cầu của bạn, Ban quản lý <strong>{$tenCumSan}</strong> đã hỗ trợ dời lịch đặt sân cho vé <strong>#{$maVeRaw}</strong>:"
                : "Hệ thống DN Football xác nhận bạn đã thực hiện dời lịch đặt sân thành công cho vé <strong>#{$maVeRaw}</strong> tại <strong>{$tenCumSan}</strong>:";

            $noiDungMail = "
                <div style='font-family:Arial,sans-serif; color:#0f172a; line-height:1.6; max-width:640px;'>
                    <h2 style='color:#0b5d3b; margin-bottom:10px;'>Xác nhận dời lịch đặt sân #{$maVeRaw} - DN Football</h2>
                    <p>Chào <strong>{$tenKhach}</strong>,</p>
                    <p>{$loiMoDau}</p>
                    <div style='background:#f8fafc; border:1px solid #cbd5e1; border-left:4px solid #10b981; border-radius:10px; padding:14px 18px; margin:16px 0;'>
                        <ul style='margin:0; padding-left:18px;'>
                            <li><strong>Cụm sân:</strong> {$tenCumSan}</li>
                            <li><strong>Lịch cũ:</strong> <span style='color:#64748b; text-decoration:line-through;'>{$tenSanCu} — {$gioCuStr} ngày {$ngayCuStr}</span></li>
                            <li><strong>Lịch mới:</strong> <span style='color:#059669; font-weight:bold;'>{$tenSanMoi} — {$gioMoiStr} ngày {$ngayMoiStr}</span></li>
                            <li><strong>Đơn giá khung giờ mới:</strong> <strong>{$donGiaMoiFormat}</strong></li>
                            <li><strong>Tiền đã thanh toán / đặt cọc (cập nhật):</strong> <span style='color:#047857; font-weight:bold;'>{$tienCocFormat}</span></li>
                            {$hoanChenhLechHtml}
                            {$conThuHtml}
                        </ul>
                    </div>
                    <div style='border:1px solid #cbd5e1; padding:16px; margin-top:16px; border-radius:10px; display:flex; align-items:center; justify-content:space-between; background:#ffffff;'>
                        <div style='padding-right:15px;'>
                            <h3 style='margin:0 0 8px 0; color:#10B981; font-size:17px;'>Vé điện tử cập nhật: #{$maVeRaw} " . ($maHoaDon ? "<span style='font-size:13px; color:#475569;'>(HĐ #{$maHoaDon})</span>" : "") . "</h3>
                            <p style='margin:4px 0;'><strong>Sân mới:</strong> {$tenSanMoi} ({$tenCumSan})</p>
                            <p style='margin:4px 0;'><strong>Ngày mới:</strong> {$ngayMoiStr} | <strong>Giờ mới:</strong> {$gioMoiStr}</p>
                            <p style='margin:4px 0; font-size:13px; color:#64748b;'><em>* Mã QR Code của bạn vẫn giữ nguyên hiệu lực để Check-in tại sân.</em></p>
                        </div>
                        <div style='text-align:center; border-left:1px dashed #cbd5e1; padding-left:15px;'>
                            <img src='{$qrUrl}' alt='QR {$maVeRaw}' style='width:115px; height:115px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;' />
                            <div style='font-size:11px; color:#64748b; margin-top:5px;'>Quét mã khi đến sân</div>
                        </div>
                    </div>
                    <p style='margin-top:16px;'>Cảm ơn bạn đã tin tưởng và sử dụng dịch vụ của <strong>DN Football</strong>!</p>
                </div>
            ";

            dispatch(function () use ($noiDungMail, $emailNhan, $maVeRaw) {
                try {
                    Mail::html($noiDungMail, function ($message) use ($emailNhan, $maVeRaw) {
                        $message->to($emailNhan)
                                ->subject("Xác nhận dời lịch vé #{$maVeRaw} - DN Football");
                    });
                } catch (\Exception $mailEx) {
                    \Illuminate\Support\Facades\Log::error('Lỗi gửi email xác nhận dời lịch: ' . $mailEx->getMessage());
                }
            })->afterResponse();
        } catch (\Exception $mailEx) {
            \Illuminate\Support\Facades\Log::error('Lỗi chuẩn bị email xác nhận dời lịch: ' . $mailEx->getMessage());
        }
    }

    /**
     * 4. KHÁCH HÀNG TỰ DỜI LỊCH ĐẶT SÂN (Áp dụng cho cả Đá phong trào & Trận lẻ trong Giải đấu)
     * - Chỉ cho phép dời sang các sân thuộc CÙNG CỤM SÂN
     * - Giữ nguyên tiền đã đặt cọc (TienCoc), cập nhật lại TongTien, ChiTietHoaDon.DonGia và đồng bộ HoaDonDatSan
     */
    public function doiLichKhachHang(Request $request, $id)
    {
        $user = NguoiDung::find(Auth::id() ?? $request->user()->MaNguoiDung);

        $request->validate([
            'ma_san_bong_moi'  => 'required',
            'ma_khung_gio_moi' => 'required',
            'ngay_da_moi'      => 'required|date_format:Y-m-d',
        ]);

        $datSan = DatSan::with(['sanBong.cumSan', 'khungGio', 'giaiDau', 'chiTietHoaDon', 'hoaDonDatSan'])
                        ->where('MaDatSan', $id)
                        ->where('MaNguoiDung', $user->MaNguoiDung)
                        ->first();

        if (!$datSan) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy lịch đặt sân!']);
        }

        if ($datSan->TrangThai !== 'DaCoc') {
            return response()->json(['success' => false, 'message' => 'Chỉ có thể dời lịch đối với trận đấu đang ở trạng thái Đã cọc!']);
        }

        // Kiểm tra điều kiện thời gian trước trận cũ tối thiểu 10 tiếng
        $thoiGianDaCu = Carbon::parse($datSan->NgayDa . ' ' . $datSan->khungGio->GioBatDau);
        if (now()->diffInHours($thoiGianDaCu, false) < 10) {
            return response()->json([
                'success' => false,
                'message' => 'Đã quá hạn tự dời lịch (phải thực hiện trước giờ bóng lăn tối thiểu 10 tiếng). Vui lòng liên hệ Quản lý/Nhân viên sân để được hỗ trợ!'
            ]);
        }

        $maSanMoi = $request->input('ma_san_bong_moi');
        $maKhungGioMoi = $request->input('ma_khung_gio_moi');
        $ngayDaMoi = $request->input('ngay_da_moi');

        if ((string) $datSan->MaSanBong === (string) $maSanMoi &&
            (string) $datSan->MaKhungGio === (string) $maKhungGioMoi &&
            $datSan->NgayDa === $ngayDaMoi) {
            return response()->json(['success' => false, 'message' => 'Lịch mới trùng với lịch hiện tại của bạn!']);
        }

        // Kiểm tra Sân mới phải thuộc cùng Cụm sân và đang Hoạt động
        $sanMoi = SanBong::with('cumSan')->find($maSanMoi);
        if (!$sanMoi || $sanMoi->TrangThai !== 'HoatDong') {
            return response()->json(['success' => false, 'message' => 'Sân bóng mới không tồn tại hoặc đang bảo trì!']);
        }

        $cumSanCuId = $datSan->sanBong ? $datSan->sanBong->MaCumSan : null;
        if ((string) $sanMoi->MaCumSan !== (string) $cumSanCuId) {
            return response()->json(['success' => false, 'message' => 'Chỉ được phép dời lịch sang các sân bóng trong cùng một Cụm sân!']);
        }

        if (!$sanMoi->cumSan || $sanMoi->cumSan->TrangThai === 'BaoTri' || $sanMoi->cumSan->deleted_at !== null) {
            return response()->json(['success' => false, 'message' => 'Cụm sân này hiện đang tạm ngưng hoặc bảo trì!']);
        }

        // Kiểm tra Khung giờ mới và Giờ hoạt động của cụm sân
        $khungGioMoi = KhungGio::find($maKhungGioMoi);
        if (!$khungGioMoi) {
            return response()->json(['success' => false, 'message' => 'Khung giờ mới không hợp lệ!']);
        }

        $toMins = function (string $t, bool $isEnd = false): int {
            [$h, $m] = array_map('intval', explode(':', substr($t, 0, 5)));
            $mins = $h * 60 + $m;
            return ($isEnd && $mins === 0) ? 1440 : $mins;
        };

        $moCua = substr($sanMoi->cumSan->GioMoCua, 0, 5);
        $dongCua = substr($sanMoi->cumSan->GioDongCua, 0, 5);
        $gioBD = substr($khungGioMoi->GioBatDau, 0, 5);
        $gioKT = substr($khungGioMoi->GioKetThuc, 0, 5);

        $s = $toMins($gioBD, false);
        $e = $toMins($gioKT, true);
        $open = $toMins($moCua, false);
        $close = $toMins($dongCua, true);

        if ($s < $open || $e > $close || $s >= $e) {
            return response()->json(['success' => false, 'message' => 'Khung giờ mới nằm ngoài giờ hoạt động của cụm sân!']);
        }

        // Kiểm tra thời điểm mới không được ở quá khứ
        $thoiGianDaMoi = Carbon::parse($ngayDaMoi . ' ' . $khungGioMoi->GioBatDau);
        if ($thoiGianDaMoi->lte(now())) {
            return response()->json(['success' => false, 'message' => 'Không thể dời lịch sang khung giờ đã qua!']);
        }

        // Kiểm tra phạm vi ngày đá (Phong trào: 7 ngày tới | Giải đấu: nằm trong NgayBatDau -> NgayKetThuc)
        if ($datSan->MaGiaiDau !== null && $datSan->giaiDau) {
            $ngayBDGiai = Carbon::parse($datSan->giaiDau->NgayBatDau)->startOfDay();
            $ngayKTGiai = Carbon::parse($datSan->giaiDau->NgayKetThuc)->endOfDay();
            $ngayMoiCheck = Carbon::parse($ngayDaMoi);
            if ($ngayMoiCheck->lt($ngayBDGiai) || $ngayMoiCheck->gt($ngayKTGiai)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Ngày đá mới của trận giải đấu phải nằm trong thời gian diễn ra giải (' . $ngayBDGiai->format('d/m/Y') . ' - ' . $ngayKTGiai->format('d/m/Y') . ')!'
                ]);
            }
        } else {
            $maxDatePhongTrao = Carbon::today()->addDays(6)->endOfDay();
            if (Carbon::parse($ngayDaMoi)->gt($maxDatePhongTrao)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Đặt sân phong trào chỉ được phép dời lịch trong phạm vi 7 ngày tính từ hôm nay!'
                ]);
            }
        }

        // Lấy đơn giá mới từ bảng GiaTien
        $giaTienRecord = DB::table('GiaTien')
            ->where('MaCumSan', $sanMoi->MaCumSan)
            ->where('MaLoaiSan', $sanMoi->MaLoaiSan)
            ->where('MaKhungGio', $khungGioMoi->MaKhungGio)
            ->first();

        if (!$giaTienRecord || (float) $giaTienRecord->SoTien <= 0) {
            return response()->json(['success' => false, 'message' => 'Khung giờ này chưa được cấu hình giá hoặc đang đóng!']);
        }

        $donGiaMoi = (float) $giaTienRecord->SoTien;

        DB::beginTransaction();
        try {
            // Kiểm tra trùng lịch có lockForUpdate (loại trừ chính bản ghi $datSan->MaDatSan)
            $daDat = DatSan::where('MaSanBong', $maSanMoi)
                           ->where('NgayDa', $ngayDaMoi)
                           ->where('MaKhungGio', $maKhungGioMoi)
                           ->where('TrangThai', '!=', 'DaHuy')
                           ->where('MaDatSan', '!=', $datSan->MaDatSan)
                           ->lockForUpdate()
                           ->first();

            if ($daDat) {
                DB::rollBack();
                return response()->json([
                    'success' => false,
                    'message' => 'Rất tiếc! Khung giờ bạn chọn vừa có khách hàng khác đặt mất. Vui lòng chọn khung giờ khác!'
                ]);
            }

            $tenSanCu = $datSan->sanBong ? $datSan->sanBong->TenSan : 'Sân';
            $tenCumSan = $sanMoi->cumSan ? $sanMoi->cumSan->TenCumSan : 'DN Football';
            $ngayCuStr = Carbon::parse($datSan->NgayDa)->format('d/m/Y');
            $gioCuStr = substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5);

            $tenSanMoi = $sanMoi->TenSan;
            $ngayMoiStr = Carbon::parse($ngayDaMoi)->format('d/m/Y');
            $gioMoiStr = $gioBD . ' - ' . $gioKT;

            $maHoaDon = $datSan->MaHoaDonDatSan;
            $conThuTaiSanHD = null;
            $soTienHoanChenhLech = 0;
            $maVeRaw = $datSan->MaGiaiDau ? ('GD-' . $datSan->MaGiaiDau) : ('PT-' . $datSan->MaDatSan);
            $maVeThongBao = '#' . $maVeRaw;

            $datSan->update([
                'MaSanBong'  => $maSanMoi,
                'MaKhungGio' => $maKhungGioMoi,
                'NgayDa'     => $ngayDaMoi,
                'TongTien'   => $donGiaMoi,
            ]);

            if ($maHoaDon) {
                DB::table('ChiTietHoaDon')
                    ->where('MaHoaDonDatSan', $maHoaDon)
                    ->where('MaDatSan', $datSan->MaDatSan)
                    ->update(['DonGia' => $donGiaMoi]);

                self::dongBoHoaDonDatSan($maHoaDon);

                $hdSauDongBo = HoaDonDatSan::with('datSans')->find($maHoaDon);
                if ($hdSauDongBo) {
                    $tongCocHD = (float) $hdSauDongBo->datSans->where('TrangThai', '!=', 'DaHuy')->sum('TienCoc');
                    if ((float) $hdSauDongBo->TongTien < $tongCocHD) {
                        $soTienHoanChenhLech = round($tongCocHD - (float) $hdSauDongBo->TongTien);
                        self::giamTienCocHoaDonKhiHoanChenhLech($hdSauDongBo, $datSan, $soTienHoanChenhLech);

                        // Hoàn tiền chênh lệch về Ví khách hàng
                        $soDuTruoc = (float) $user->SoDuVi;
                        $soDuSau = $soDuTruoc + $soTienHoanChenhLech;
                        $user->update(['SoDuVi' => $soDuSau]);

                        GiaoDich::create([
                            'MaNguoiDung'  => $user->MaNguoiDung,
                            'LoaiGiaoDich' => 'HoanTienHuySan',
                            'DongTien'     => 'Cong',
                            'SoTien'       => $soTienHoanChenhLech,
                            'SoDuTruoc'    => $soDuTruoc,
                            'SoDuSau'      => $soDuSau,
                            'NoiDung'      => "Hoàn tiền chênh lệch dời lịch vé {$maVeThongBao} (HĐ #{$maHoaDon})"
                        ]);

                        $conThuTaiSanHD = 0;
                    } else {
                        $conThuTaiSanHD = max(0, (float) $hdSauDongBo->TongTien - $tongCocHD);
                    }
                }
            }

            $ghiChuHoanTB = $soTienHoanChenhLech > 0
                ? ' Hệ thống đã hoàn chênh lệch +' . number_format($soTienHoanChenhLech, 0, ',', '.') . 'đ vào ví.'
                : '';

            $quanLyCum = NguoiDung::where('VaiTro', 'QuanLySan')->where('MaCumSan', $sanMoi->MaCumSan)->first();
            if ($quanLyCum) {
                ThongBao::create([
                    'MaNguoiDung'  => $quanLyCum->MaNguoiDung,
                    'TieuDe'       => "Khách hàng dời lịch đặt sân ({$maVeThongBao})",
                    'NoiDung'      => "Khách hàng {$user->HoTen} ({$user->SoDienThoai}) vừa dời lịch vé {$maVeThongBao} từ [{$tenSanCu} | {$gioCuStr} ngày {$ngayCuStr}] sang [{$tenSanMoi} | {$gioMoiStr} ngày {$ngayMoiStr}].{$ghiChuHoanTB}",
                    'LoaiThongBao' => 'DatSan'
                ]);
            }

            ThongBao::create([
                'MaNguoiDung'  => $user->MaNguoiDung,
                'TieuDe'       => "Dời lịch đặt sân thành công ({$maVeThongBao})",
                'NoiDung'      => "Bạn đã dời lịch thành công từ [{$tenSanCu} | {$gioCuStr} ngày {$ngayCuStr}] sang [{$tenSanMoi} | {$gioMoiStr} ngày {$ngayMoiStr}].{$ghiChuHoanTB}",
                'LoaiThongBao' => 'DatSan'
            ]);

            DB::commit();

            self::guiEmailXacNhanDoiLich(
                $user->Email,
                $user->HoTen,
                $maVeRaw,
                $maHoaDon,
                $tenCumSan,
                $tenSanCu,
                $gioCuStr,
                $ngayCuStr,
                $tenSanMoi,
                $gioMoiStr,
                $ngayMoiStr,
                $donGiaMoi,
                $datSan->TienCoc,
                $conThuTaiSanHD,
                false,
                $soTienHoanChenhLech,
                false
            );

            if ($quanLyCum) {
                broadcast(new \App\Events\UserDataUpdated($quanLyCum->MaNguoiDung))->toOthers();
            }
            broadcast(new \App\Events\UserDataUpdated($user->MaNguoiDung))->toOthers();
            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            return response()->json([
                'success' => true,
                'message' => "Dời lịch thành công sang {$tenSanMoi} ({$gioMoiStr} ngày {$ngayMoiStr})!" . $ghiChuHoanTB
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    /**
     * 5. QUẢN LÝ SÂN / NHÂN VIÊN DỜI LỊCH ĐẶT SÂN HỘ KHÁCH (Hỗ trợ cả Khách thành viên & Khách vãng lai, Phong trào & Giải đấu)
     */
    public function doiLichAdmin(Request $request, $id)
    {
        $userDangNhap = auth()->user();
        if (!in_array($userDangNhap->VaiTro, ['Admin', 'QuanLySan', 'NhanVien'])) {
            return response()->json(['success' => false, 'message' => 'Không có quyền thực hiện!'], 403);
        }

        $request->validate([
            'ma_san_bong_moi'  => 'required',
            'ma_khung_gio_moi' => 'required',
            'ngay_da_moi'      => 'required|date_format:Y-m-d',
        ]);

        $datSan = DatSan::with(['sanBong.cumSan', 'khungGio', 'giaiDau', 'chiTietHoaDon', 'hoaDonDatSan', 'nguoiDung'])->find($id);
        if (!$datSan) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy dữ liệu đặt sân!']);
        }

        if ($datSan->TrangThai !== 'DaCoc') {
            return response()->json(['success' => false, 'message' => 'Chỉ có thể dời lịch đối với sân đang ở trạng thái Đã cọc!']);
        }

        $maSanMoi = $request->input('ma_san_bong_moi');
        $maKhungGioMoi = $request->input('ma_khung_gio_moi');
        $ngayDaMoi = $request->input('ngay_da_moi');

        if ((string) $datSan->MaSanBong === (string) $maSanMoi &&
            (string) $datSan->MaKhungGio === (string) $maKhungGioMoi &&
            $datSan->NgayDa === $ngayDaMoi) {
            return response()->json(['success' => false, 'message' => 'Lịch mới trùng với lịch hiện tại!']);
        }

        $sanMoi = SanBong::with('cumSan')->find($maSanMoi);
        if (!$sanMoi || $sanMoi->TrangThai !== 'HoatDong') {
            return response()->json(['success' => false, 'message' => 'Sân bóng mới không tồn tại hoặc đang bảo trì!']);
        }

        $cumSanCuId = $datSan->sanBong ? $datSan->sanBong->MaCumSan : null;
        if ((string) $sanMoi->MaCumSan !== (string) $cumSanCuId) {
            return response()->json(['success' => false, 'message' => 'Chỉ được phép dời lịch sang các sân bóng trong cùng một Cụm sân!']);
        }

        if (in_array($userDangNhap->VaiTro, ['QuanLySan', 'NhanVien']) && (string) $userDangNhap->MaCumSan !== (string) $sanMoi->MaCumSan) {
            return response()->json(['success' => false, 'message' => 'Bạn chỉ được phép dời lịch cho các sân thuộc cơ sở của mình!']);
        }

        $khungGioMoi = KhungGio::find($maKhungGioMoi);
        if (!$khungGioMoi) {
            return response()->json(['success' => false, 'message' => 'Khung giờ mới không hợp lệ!']);
        }

        $toMins = function (string $t, bool $isEnd = false): int {
            [$h, $m] = array_map('intval', explode(':', substr($t, 0, 5)));
            $mins = $h * 60 + $m;
            return ($isEnd && $mins === 0) ? 1440 : $mins;
        };

        $moCua = substr($sanMoi->cumSan->GioMoCua, 0, 5);
        $dongCua = substr($sanMoi->cumSan->GioDongCua, 0, 5);
        $gioBD = substr($khungGioMoi->GioBatDau, 0, 5);
        $gioKT = substr($khungGioMoi->GioKetThuc, 0, 5);

        $s = $toMins($gioBD, false);
        $e = $toMins($gioKT, true);
        $open = $toMins($moCua, false);
        $close = $toMins($dongCua, true);

        if ($s < $open || $e > $close || $s >= $e) {
            return response()->json(['success' => false, 'message' => 'Khung giờ mới nằm ngoài giờ hoạt động của cụm sân!']);
        }

        $thoiGianDaMoi = Carbon::parse($ngayDaMoi . ' ' . $khungGioMoi->GioBatDau);
        if ($thoiGianDaMoi->lte(now())) {
            return response()->json(['success' => false, 'message' => 'Không thể dời lịch sang khung giờ đã qua!']);
        }

        // Lấy đơn giá mới từ bảng GiaTien
        $giaTienRecord = DB::table('GiaTien')
            ->where('MaCumSan', $sanMoi->MaCumSan)
            ->where('MaLoaiSan', $sanMoi->MaLoaiSan)
            ->where('MaKhungGio', $khungGioMoi->MaKhungGio)
            ->first();

        if (!$giaTienRecord || (float) $giaTienRecord->SoTien <= 0) {
            return response()->json(['success' => false, 'message' => 'Khung giờ này chưa được cấu hình giá hoặc đang đóng!']);
        }

        $donGiaMoi = (float) $giaTienRecord->SoTien;

        DB::beginTransaction();
        try {
            $daDat = DatSan::where('MaSanBong', $maSanMoi)
                           ->where('NgayDa', $ngayDaMoi)
                           ->where('MaKhungGio', $maKhungGioMoi)
                           ->where('TrangThai', '!=', 'DaHuy')
                           ->where('MaDatSan', '!=', $datSan->MaDatSan)
                           ->lockForUpdate()
                           ->first();

            if ($daDat) {
                DB::rollBack();
                return response()->json([
                    'success' => false,
                    'message' => 'Khung giờ mới vừa có người đặt mất. Vui lòng chọn khung giờ khác!'
                ]);
            }

            $tenSanCu = $datSan->sanBong ? $datSan->sanBong->TenSan : 'Sân';
            $tenCumSan = ($datSan->sanBong && $datSan->sanBong->cumSan) ? $datSan->sanBong->cumSan->TenCumSan : ($sanMoi->cumSan ? $sanMoi->cumSan->TenCumSan : 'DN Football');
            $ngayCuStr = Carbon::parse($datSan->NgayDa)->format('d/m/Y');
            $gioCuStr = substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5);

            $tenSanMoi = $sanMoi->TenSan;
            $ngayMoiStr = Carbon::parse($ngayDaMoi)->format('d/m/Y');
            $gioMoiStr = $gioBD . ' - ' . $gioKT;

            $maHoaDon = $datSan->MaHoaDonDatSan;
            $conThuTaiSanHD = null;
            $soTienHoanChenhLech = 0;
            $laKhachVangLai = ($datSan->MaNguoiDung === null);
            $maVeRaw = $datSan->MaGiaiDau ? ('GD-' . $datSan->MaGiaiDau) : ('PT-' . $datSan->MaDatSan);
            $maVeStr = '#' . $maVeRaw;

            $datSan->update([
                'MaSanBong'      => $maSanMoi,
                'MaKhungGio'     => $maKhungGioMoi,
                'NgayDa'         => $ngayDaMoi,
                'TongTien'       => $donGiaMoi,
                'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung
            ]);

            if ($datSan->MaGiaiDau !== null && $datSan->giaiDau) {
                $gd = $datSan->giaiDau;
                if ($ngayDaMoi < $gd->NgayBatDau) {
                    $gd->update(['NgayBatDau' => $ngayDaMoi]);
                } elseif ($ngayDaMoi > $gd->NgayKetThuc) {
                    $gd->update(['NgayKetThuc' => $ngayDaMoi]);
                }
            }

            if ($maHoaDon) {
                DB::table('ChiTietHoaDon')
                    ->where('MaHoaDonDatSan', $maHoaDon)
                    ->where('MaDatSan', $datSan->MaDatSan)
                    ->update(['DonGia' => $donGiaMoi]);

                self::dongBoHoaDonDatSan($maHoaDon);

                $hdSauDongBo = HoaDonDatSan::with('datSans')->find($maHoaDon);
                if ($hdSauDongBo) {
                    $tongCocHD = (float) $hdSauDongBo->datSans->where('TrangThai', '!=', 'DaHuy')->sum('TienCoc');
                    if ((float) $hdSauDongBo->TongTien < $tongCocHD) {
                        $soTienHoanChenhLech = round($tongCocHD - (float) $hdSauDongBo->TongTien);
                        self::giamTienCocHoaDonKhiHoanChenhLech($hdSauDongBo, $datSan, $soTienHoanChenhLech);

                        if (!$laKhachVangLai) {
                            $khachObj = NguoiDung::find($datSan->MaNguoiDung);
                            if ($khachObj) {
                                $soDuTruoc = (float) $khachObj->SoDuVi;
                                $soDuSau = $soDuTruoc + $soTienHoanChenhLech;
                                $khachObj->update(['SoDuVi' => $soDuSau]);

                                GiaoDich::create([
                                    'MaNguoiDung'    => $khachObj->MaNguoiDung,
                                    'MaNhanVienXuLy' => $userDangNhap->MaNguoiDung,
                                    'LoaiGiaoDich'   => 'HoanTienHuySan',
                                    'DongTien'       => 'Cong',
                                    'SoTien'         => $soTienHoanChenhLech,
                                    'SoDuTruoc'      => $soDuTruoc,
                                    'SoDuSau'        => $soDuSau,
                                    'NoiDung'        => "Hỗ trợ dời lịch vé {$maVeStr} (HĐ #{$maHoaDon}) - Hoàn tiền chênh lệch vào ví"
                                ]);
                            }
                        }

                        $conThuTaiSanHD = 0;
                    } else {
                        $conThuTaiSanHD = max(0, (float) $hdSauDongBo->TongTien - $tongCocHD);
                    }
                }
            }

            $ghiChuHoanMsg = '';
            if ($soTienHoanChenhLech > 0) {
                $hoanFmt = number_format($soTienHoanChenhLech, 0, ',', '.') . 'đ';
                $ghiChuHoanMsg = $laKhachVangLai
                    ? " Cần hoàn trả trực tiếp tiền chênh lệch {$hoanFmt} cho khách vãng lai (đã gửi Email xác nhận)."
                    : " Đã hoàn tiền chênh lệch +{$hoanFmt} vào ví khách hàng.";
            }

            if (!$laKhachVangLai) {
                ThongBao::create([
                    'MaNguoiDung'  => $datSan->MaNguoiDung,
                    'TieuDe'       => "Lịch đặt sân {$maVeStr} đã được dời lịch",
                    'NoiDung'      => "Ban quản lý sân đã hỗ trợ dời lịch vé {$maVeStr} tại {$tenCumSan} từ [{$tenSanCu} | {$gioCuStr} ngày {$ngayCuStr}] sang [{$tenSanMoi} | {$gioMoiStr} ngày {$ngayMoiStr}]. Đơn giá khung giờ mới: " . number_format($donGiaMoi, 0, ',', '.') . "đ.{$ghiChuHoanMsg}",
                    'LoaiThongBao' => 'DatSan'
                ]);
            }

            DB::commit();

            $emailKhach = (!$laKhachVangLai && $datSan->nguoiDung)
                ? $datSan->nguoiDung->Email
                : $datSan->EmailNguoiDat;

            $tenKhach = (!$laKhachVangLai && $datSan->nguoiDung)
                ? $datSan->nguoiDung->HoTen
                : ($datSan->TenNguoiDat ?: 'Quý khách');

            self::guiEmailXacNhanDoiLich(
                $emailKhach,
                $tenKhach,
                $maVeRaw,
                $maHoaDon,
                $tenCumSan,
                $tenSanCu,
                $gioCuStr,
                $ngayCuStr,
                $tenSanMoi,
                $gioMoiStr,
                $ngayMoiStr,
                $donGiaMoi,
                $datSan->TienCoc,
                $conThuTaiSanHD,
                true,
                $soTienHoanChenhLech,
                $laKhachVangLai
            );

            if (!$laKhachVangLai) {
                broadcast(new \App\Events\UserDataUpdated($datSan->MaNguoiDung))->toOthers();
            }
            broadcast(new \App\Events\AdminDataUpdated())->toOthers();
            broadcast(new \App\Events\SystemDataUpdated())->toOthers();

            return response()->json([
                'success' => true,
                'message' => "Đã dời lịch vé {$maVeStr} sang {$tenSanMoi} ({$gioMoiStr} ngày {$ngayMoiStr}) thành công!{$ghiChuHoanMsg}"
            ]);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['success' => false, 'message' => 'Lỗi hệ thống: ' . $e->getMessage()]);
        }
    }

    /**
     * Đọc dữ liệu dự báo thời tiết 7 ngày từ file CSV do AI Python xuất ra
     * Trả về mảng tra cứu nhanh theo key: "MaCumSan_YYYY-MM-DD HH:00:00"
     */
    private static function docDuBaoThoiTietTuCSV(): array
    {
        $candidates = [
            env('WEATHER_CSV_PATH'),
            base_path('../weather_ai/du_bao_thoi_tiet_7_ngay.csv'),
            storage_path('app/du_bao_thoi_tiet_7_ngay.csv'),
        ];

        $csvPath = null;
        foreach ($candidates as $path) {
            if ($path && file_exists($path) && is_readable($path)) {
                $csvPath = $path;
                break;
            }
        }

        if (!$csvPath) {
            return [];
        }

        $weatherMap = [];
        if (($handle = fopen($csvPath, 'r')) !== false) {
            $headers = fgetcsv($handle);
            if ($headers) {
                // Xóa ký tự BOM (utf-8-sig) do pandas.to_csv tạo ra ở cột đầu tiên
                $headers[0] = preg_replace('/^\xEF\xBB\xBF/', '', (string) $headers[0]);
                $headers = array_map('trim', $headers);

                while (($row = fgetcsv($handle)) !== false) {
                    if (count($row) !== count($headers)) {
                        continue;
                    }
                    $item = array_combine($headers, $row);
                    $cid = trim((string) ($item['cum_san_id'] ?? ''));
                    $time = trim((string) ($item['thoi_gian'] ?? ''));

                    if ($cid !== '' && $time !== '') {
                        $weatherMap["{$cid}_{$time}"] = [
                            'xac_suat_mua'   => (float) ($item['xac_suat_mua_mo_hinh'] ?? 0),
                            'co_mua'         => trim((string) ($item['co_mua'] ?? 'Không')),
                            'luong_mua_mm'   => (float) ($item['luong_mua_mm'] ?? 0),
                            'kieu_thoi_tiet' => trim((string) ($item['kieu_thoi_tiet'] ?? '')),
                            'nhiet_do'       => (float) ($item['nhiet_do'] ?? 0),
                            'do_am'          => (float) ($item['do_am'] ?? 0),
                            'toc_do_gio'     => (float) ($item['toc_do_gio'] ?? 0),
                        ];
                    }
                }
            }
            fclose($handle);
        }

        return $weatherMap;
    }

    // =========================================================================
    // TỰ ĐỘNG KIỂM TRA & PHÁT THÔNG BÁO NHẮC LỊCH + CẢNH BÁO THỜI TIẾT TRONG NGÀY
    // - Web (Khách thành viên): 1 thông báo DatSan + 1 thông báo ThoiTiet (nếu có mưa >= 50% hoặc Mưa lớn)
    // - Email (Thành viên & Vãng lai): Gộp chung 1 Email duy nhất (Lịch đá + Khối cảnh báo thời tiết)
    // =========================================================================
    public static function kiemTraVaPhatThongBaoNhacLichHomNay($forceScan = false)
    {
        $now = \Carbon\Carbon::now('Asia/Ho_Chi_Minh');
        $todayYmd = $now->toDateString(); // YYYY-MM-DD
        $todayDisplay = $now->format('d/m/Y');

        // Bắt đầu phát thông báo nhắc lịch trong ngày từ 06:00 sáng trở đi
        if (!$forceScan && $now->hour < 6) {
            return;
        }

        // Khóa Cache 5 phút để tránh nhiều request cùng lúc quét trùng lặp
        $scanLockKey = "auto_reminder_scan_lock_{$todayYmd}";
        if (!$forceScan && \Illuminate\Support\Facades\Cache::has($scanLockKey)) {
            return;
        }
        \Illuminate\Support\Facades\Cache::put($scanLockKey, true, now()->addMinutes(5));

        // 1. Lấy tất cả các lịch đặt có NgayDa = Hôm nay và đang ở trạng thái Đã cọc (DaCoc)
        $danhSachHomNay = DatSan::with(['sanBong.cumSan', 'khungGio', 'nguoiDung', 'giaiDau', 'chiTietHoaDon.hoaDonDatSan.datSans.khungGio', 'chiTietHoaDon.hoaDonDatSan.khuyenMai'])
            ->whereDate('NgayDa', $todayYmd)
            ->where('TrangThai', 'DaCoc')
            ->get();

        if ($danhSachHomNay->isEmpty()) {
            return;
        }

        // 2. Lọc ra các trận chưa được nhắc trong hôm nay và chưa kết thúc ca đá
        $cacTranCanNhac = $danhSachHomNay->filter(function ($ds) use ($todayYmd, $todayDisplay, $now) {
            $cacheKey = "reminded_match_{$todayYmd}_{$ds->MaDatSan}";
            if (\Illuminate\Support\Facades\Cache::has($cacheKey)) {
                return false;
            }

            if ($ds->MaNguoiDung) {
                $maVeCheck = $ds->MaGiaiDau ? "#GD-{$ds->MaGiaiDau}" : "#PT-{$ds->MaDatSan}";
                $daCoThongBaoDB = ThongBao::where('MaNguoiDung', $ds->MaNguoiDung)
                    ->where('LoaiThongBao', 'DatSan')
                    ->where('TieuDe', 'like', "%Nhắc lịch đá bóng hôm nay ({$todayDisplay})%")
                    ->where('NoiDung', 'like', "%{$maVeCheck}%")
                    ->exists();

                if ($daCoThongBaoDB) {
                    \Illuminate\Support\Facades\Cache::put($cacheKey, true, $now->copy()->endOfDay());
                    return false;
                }
            }

            if ($ds->khungGio && $ds->khungGio->GioKetThuc) {
                $endTime = \Carbon\Carbon::parse($todayYmd . ' ' . $ds->khungGio->GioKetThuc, 'Asia/Ho_Chi_Minh');
                if ($now->greaterThanOrEqualTo($endTime)) {
                    return false;
                }
            }

            $ngayTaoHoaDon = $ds->chiTietHoaDon?->hoaDonDatSan?->NgayTao;
            if ($ngayTaoHoaDon) {
                $createdTime = \Carbon\Carbon::parse($ngayTaoHoaDon, 'Asia/Ho_Chi_Minh');
                if ($createdTime->isSameDay($now) && $createdTime->diffInMinutes($now, false) < 15) {
                    return false;
                }
            }

            return true;
        });

        if ($cacTranCanNhac->isEmpty()) {
            return;
        }

        // Đọc bảng dự báo thời tiết 1 lần duy nhất cho cả đợt quét
        $weatherMap = self::docDuBaoThoiTietTuCSV();

        // 3. Gom nhóm các trận trong ngày hôm nay theo từng Hóa đơn / Khách hàng
        $groups = $cacTranCanNhac->groupBy(function ($ds) {
            $maHD = $ds->chiTietHoaDon ? $ds->chiTietHoaDon->MaHoaDonDatSan : null;
            if ($ds->MaNguoiDung) {
                return 'MEMBER_' . $ds->MaNguoiDung . '_' . ($maHD ?? 'NOHD');
            }
            $email = strtolower(trim($ds->EmailNguoiDat ?? 'noemail'));
            return 'GUEST_' . $email . '_' . ($maHD ?? $ds->MaDatSan);
        });

        foreach ($groups as $groupKey => $matches) {
            $sortedMatches = $matches->sortBy(function ($m) {
                return $m->khungGio ? $m->khungGio->GioBatDau : '00:00:00';
            })->values();

            $first = $sortedMatches->first();
            $soTranHomNay = $sortedMatches->count();
            $maHoaDon = $first->chiTietHoaDon ? $first->chiTietHoaDon->MaHoaDonDatSan : null;
            $isMember = ($first->MaNguoiDung !== null);
            $isGiaiDau = ($first->MaGiaiDau !== null);

            $tenKhach = $isMember
                ? ($first->nguoiDung ? $first->nguoiDung->HoTen : 'Quý khách')
                : ($first->TenNguoiDat ?: 'Quý khách');

            $emailNhan = $isMember
                ? ($first->nguoiDung ? $first->nguoiDung->Email : null)
                : $first->EmailNguoiDat;

            // Đánh dấu ngay vào Cache để chỉ gửi 1 lần duy nhất trong ngày
            foreach ($sortedMatches as $m) {
                \Illuminate\Support\Facades\Cache::put("reminded_match_{$todayYmd}_{$m->MaDatSan}", true, $now->copy()->endOfDay());
            }

            $danhSachTranMailHtml = '';
            $tomTatWebArr = [];
            $canhBaoThoiTietList = [];
            $tongTienSanHomNay = 0;
            $tongDaCocHomNay = 0;

            foreach ($sortedMatches as $idx => $dsItem) {
                $tenSan = $dsItem->sanBong ? $dsItem->sanBong->TenSan : 'Sân bóng';
                $maCumSanItem = $dsItem->sanBong ? $dsItem->sanBong->MaCumSan : null;
                $tenCumSan = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->TenCumSan : 'Cơ sở DN Football';
                $diaChiCum = ($dsItem->sanBong && $dsItem->sanBong->cumSan) ? $dsItem->sanBong->cumSan->DiaChi : 'Đà Nẵng';
                $gioStr = $dsItem->khungGio
                    ? substr($dsItem->khungGio->GioBatDau, 0, 5) . ' - ' . substr($dsItem->khungGio->GioKetThuc, 0, 5)
                    : '';
                $maVe = $dsItem->MaGiaiDau ? "GD-{$dsItem->MaGiaiDau}" : "PT-{$dsItem->MaDatSan}";

                $donGia = (float) $dsItem->TongTien;
                $tienCoc = (float) $dsItem->TienCoc;
                $tongTienSanHomNay += $donGia;
                $tongDaCocHomNay += $tienCoc;

                $tomTatWebArr[] = "{$tenSan} ({$gioStr} - #{$maVe})";

                // Tra cứu dự báo thời tiết cho đúng Cụm sân + Khung giờ đá (Nếu cụm sân không có tọa độ/không có trong CSV -> bỏ qua an toàn)
                if ($maCumSanItem && $dsItem->khungGio && $dsItem->khungGio->GioBatDau) {
                    $hourPrefix = substr($dsItem->khungGio->GioBatDau, 0, 2);
                    $weatherKey = "{$maCumSanItem}_{$todayYmd} {$hourPrefix}:00:00";

                    if (isset($weatherMap[$weatherKey])) {
                        $w = $weatherMap[$weatherKey];

                        // Kích hoạt cảnh báo khi mô hình dự báo CÓ MƯA (đã qua ngưỡng tối ưu),
                        // hoặc có lượng mưa dự kiến > 0mm, hoặc kiểu thời tiết chứa chữ "Mưa"
                        $laCoMua = (mb_strtolower($w['co_mua'], 'UTF-8') === 'có')
                            || ($w['luong_mua_mm'] > 0)
                            || (stripos($w['kieu_thoi_tiet'], 'Mưa') !== false);

                        if ($laCoMua) {
                            // Phân loại mức độ mưa để câu cảnh báo sát thực tế hơn
                            $mucDoMua = $w['kieu_thoi_tiet'] ?: 'Có mưa';
                            if ($w['luong_mua_mm'] >= 2.0) {
                                $mucDoMua = 'Mưa vừa - to';
                            } elseif ($w['luong_mua_mm'] >= 0.5) {
                                $mucDoMua = 'Có mưa';
                            } else {
                                $mucDoMua = 'Mưa nhỏ / Khả năng có mưa';
                            }

                            $canhBaoThoiTietList[] = [
                                'ten_san'        => $tenSan,
                                'gio_str'        => $gioStr,
                                'ma_ve'          => $maVe,
                                'kieu_thoi_tiet' => $mucDoMua,
                                'xac_suat_mua'   => round($w['xac_suat_mua'], 0),
                                'luong_mua_mm'   => $w['luong_mua_mm'],
                                'nhiet_do'       => round($w['nhiet_do'], 1),
                                'do_am'          => round($w['do_am'], 0),
                            ];
                        }
                    }
                }

                $danhSachTranMailHtml .= "
                    <tr>
                        <td style='padding: 10px; border: 1px solid #cbd5e1; text-align: center; font-weight: bold;'>" . ($idx + 1) . "</td>
                        <td style='padding: 10px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-weight: bold; color: #0b5d3b;'>#{$maVe}</td>
                        <td style='padding: 10px; border: 1px solid #cbd5e1;'>
                            <strong>{$tenSan}</strong><br>
                            <span style='font-size: 12px; color: #475569;'>{$tenCumSan} — {$diaChiCum}</span>
                        </td>
                        <td style='padding: 10px; border: 1px solid #cbd5e1; text-align: center; font-weight: bold; color: #15803d;'>{$gioStr}<br><span style='font-size: 12px; color: #64748b; font-weight: normal;'>{$todayDisplay}</span></td>
                        <td style='padding: 10px; border: 1px solid #cbd5e1; text-align: right;'>" . number_format($donGia, 0, ',', '.') . "đ</td>
                        <td style='padding: 10px; border: 1px solid #cbd5e1; text-align: right; color: #047857; font-weight: bold;'>" . number_format($tienCoc, 0, ',', '.') . "đ</td>
                    </tr>
                ";
            }

            $maCumSanChinh = $first->sanBong ? $first->sanBong->MaCumSan : null;
            $tenCumSanChinh = ($first->sanBong && $first->sanBong->cumSan) ? $first->sanBong->cumSan->TenCumSan : 'DN Football';
            $diaChiChinh = ($first->sanBong && $first->sanBong->cumSan) ? $first->sanBong->cumSan->DiaChi : 'Đà Nẵng';
            $chuoiTomTatCa = implode(', ', $tomTatWebArr);

            $quanLyCum = $maCumSanChinh
                ? NguoiDung::where('VaiTro', 'QuanLySan')
                    ->where('MaCumSan', $maCumSanChinh)
                    ->where('TrangThaiKhoa', 0)
                    ->first()
                : null;

            if (!$quanLyCum && $maCumSanChinh) {
                $quanLyCum = NguoiDung::where('VaiTro', 'QuanLySan')
                    ->where('MaCumSan', $maCumSanChinh)
                    ->first();
            }

            $adminInfo = NguoiDung::where('VaiTro', 'Admin')->first();
            $sdtQuanLySan = ($quanLyCum && $quanLyCum->SoDienThoai)
                ? $quanLyCum->SoDienThoai
                : ($adminInfo && $adminInfo->SoDienThoai ? $adminInfo->SoDienThoai : '0899244124');
            $tenQuanLyHienThi = ($quanLyCum && $quanLyCum->HoTen)
                ? "Quản lý {$quanLyCum->HoTen} ({$tenCumSanChinh})"
                : "Quản lý {$tenCumSanChinh}";

            // =================================================================
            // A. KHÁCH THÀNH VIÊN -> TẠO 2 THÔNG BÁO WEB:
            //    (1) Thông báo nhắc lịch (LoaiThongBao = 'DatSan')
            //    (2) Thông báo cảnh báo thời tiết (LoaiThongBao = 'ThoiTiet') nếu có mưa
            // =================================================================
            if ($isMember) {
                try {
                    // 1. Thông báo nhắc lịch đặt sân
                    $tieuDeWeb = "Nhắc lịch đá bóng hôm nay ({$todayDisplay})";
                    $noiDungWeb = "Hôm nay bạn có {$soTranHomNay} lịch đặt sân tại {$tenCumSanChinh}: {$chuoiTomTatCa}"
                        . ($maHoaDon ? " (Hóa đơn #{$maHoaDon})" : "")
                        . ". Vui lòng đến sân trước 10-15 phút để check-in (Hotline cơ sở: {$sdtQuanLySan}). Nếu có việc đột xuất quá thời hạn tự hủy, bạn có thể gửi 'Yêu cầu hủy sân gấp' tại mục Các yêu cầu.";

                    ThongBao::create([
                        'MaNguoiDung'  => $first->MaNguoiDung,
                        'TieuDe'       => $tieuDeWeb,
                        'NoiDung'      => $noiDungWeb,
                        'LoaiThongBao' => 'DatSan'
                    ]);

                    // 2. Thông báo cảnh báo thời tiết riêng (LoaiThongBao = 'ThoiTiet')
                    if (!empty($canhBaoThoiTietList)) {
                        $chiTietMuaWebArr = array_map(function ($w) {
                            return "{$w['ten_san']} ({$w['gio_str']}: {$w['kieu_thoi_tiet']}, xác suất {$w['xac_suat_mua']}%, {$w['nhiet_do']}°C)";
                        }, $canhBaoThoiTietList);

                        ThongBao::create([
                            'MaNguoiDung'  => $first->MaNguoiDung,
                            'TieuDe'       => "Cảnh báo thời tiết hôm nay ({$todayDisplay})",
                            'NoiDung'      => "Dự báo AI tại {$tenCumSanChinh} có khả năng mưa vào khung giờ thi đấu của bạn: "
                                . implode('; ', $chiTietMuaWebArr)
                                . ". Bạn nên chuẩn bị giày đinh dăm (TF) chống trơn trượt. Nếu trời mưa lớn không thể thi đấu, hãy vào 'Các yêu cầu -> Yêu cầu hủy sân gấp' hoặc gọi Hotline {$sdtQuanLySan} để được hỗ trợ dời lịch/hoàn cọc 100%.",
                            'LoaiThongBao' => 'ThoiTiet'
                        ]);
                    }

                    broadcast(new \App\Events\UserDataUpdated($first->MaNguoiDung))->toOthers();
                } catch (\Exception $e) {
                    \Illuminate\Support\Facades\Log::error('Lỗi tạo thông báo web nhắc lịch/thời tiết: ' . $e->getMessage());
                }
            }

            // =================================================================
            // B. GỬI 1 EMAIL DUY NHẤT (GỘP NHẮC LỊCH + CẢNH BÁO THỜI TIẾT)
            // =================================================================
            if ($emailNhan) {
                try {
                    $hdLabel = $maHoaDon ? " (Thuộc Hóa đơn <strong>#{$maHoaDon}</strong>)" : "";
                    $loaiHinhText = ($isGiaiDau && $first->giaiDau)
                        ? "Giải đấu: <strong>{$first->giaiDau->TenGiaiDau} (#GD-{$first->MaGiaiDau})</strong>"
                        : "Đá phong trào";

                    $hdObj = $first->chiTietHoaDon ? $first->chiTietHoaDon->hoaDonDatSan : null;
                    $chiTietTaiChinhHtml = '';

                    if ($hdObj) {
                        $allActiveInHD = ($hdObj->datSans ?? collect([]))->whereIn('TrangThai', ['DaCoc', 'HoanThanh']);
                        $tongGocHD = (float) $allActiveInHD->sum('TongTien');
                        $thueVATHD = (float) ($hdObj->ThueVAT ?? 0);
                        $tongTienHD = (float) $hdObj->TongTien;
                        $tienDaCocHD = (float) $hdObj->TienDaCoc;
                        $conThuToanHD = max(0, $tongTienHD - $tienDaCocHD);

                        // Tính số tiền khuyến mãi của hóa đơn (nếu có)
                        $tienCocKhongDenHD = (float) ($hdObj->datSans ?? collect([]))->where('TrangThai', 'KhongDen')->sum('TienCoc');
                        $tienSauGiamHD = max(0, $tongTienHD - $thueVATHD - $tienCocKhongDenHD);
                        $soTienGiamHD = max(0, $tongGocHD - $tienSauGiamHD);

                        // Kiểm tra hôm nay có phải là ngày thi đấu cuối cùng của Hóa đơn / Giải đấu không
                        $ngayCuoiCungHD = $allActiveInHD->max('NgayDa');
                        $laNgayCuoiCung = ($ngayCuoiCungHD === $todayYmd);

                        // Tiền sân còn lại của riêng các ca đá hôm nay (chưa tính thuế)
                        $tienSanConLaiHomNay = max(0, $tongTienSanHomNay - $tongDaCocHomNay);

                        $dongKhuyenMaiHtml = ($soTienGiamHD > 0)
                            ? "<div>&bull; Khuyến mãi giảm (Hóa đơn #{$maHoaDon}): <strong style='color: #2563eb;'>-" . number_format($soTienGiamHD, 0, ',', '.') . "đ</strong></div>"
                            : "";

                        if ($isGiaiDau || $allActiveInHD->pluck('NgayDa')->unique()->count() > 1) {
                            // TRƯỜNG HỢP GIẢI ĐẤU (HOẶC HÓA ĐƠN NHIỀU NGÀY):
                            // - Các ngày trước ngày cuối: Chỉ thu phần tiền sân còn lại hôm nay (chẵn 100%), thuế VAT dồn vào ngày cuối
                            // - Ngày cuối cùng của giải: Thu phần tiền sân còn lại hôm nay + toàn bộ Thuế VAT (trừ Khuyến mãi nếu có)
                            $phaiThuHomNay = $laNgayCuoiCung
                                ? max(0, $tienSanConLaiHomNay + $thueVATHD - $soTienGiamHD)
                                : $tienSanConLaiHomNay;

                            $ghiChuThueHomNay = $laNgayCuoiCung
                                ? "(Ngày cuối của giải — đã cộng Thuế VAT 8%: <strong>" . number_format($thueVATHD, 0, ',', '.') . "đ</strong>)"
                                : "(Chưa tính Thuế VAT — Thuế VAT <strong>" . number_format($thueVATHD, 0, ',', '.') . "đ</strong> sẽ được tất toán vào ngày cuối của giải: <strong>" . date('d/m/Y', strtotime($ngayCuoiCungHD)) . "</strong>)";

                            $chiTietTaiChinhHtml = "
                                {$dongKhuyenMaiHtml}
                                <div>&bull; Thuế VAT (8% toàn Hóa đơn #{$maHoaDon}): <strong>" . number_format($thueVATHD, 0, ',', '.') . "đ</strong></div>
                                <div>&bull; Số tiền cần thanh toán tại sân cho <strong>{$soTranHomNay} ca hôm nay ({$todayDisplay})</strong>: <strong style='color: #e11d48; font-size: 15px;'>" . number_format($phaiThuHomNay, 0, ',', '.') . "đ</strong> <span style='font-size: 12.5px; color: #475569;'>{$ghiChuThueHomNay}</span></div>
                                <div style='margin-top: 4px; padding-top: 4px; border-top: 1px dashed #86efac; color: #475569; font-size: 13px;'>&bull; Tổng số tiền còn phải thu của cả giải (Hóa đơn #{$maHoaDon}, gồm " . $allActiveInHD->count() . " trận & VAT): <strong>" . number_format($conThuToanHD, 0, ',', '.') . "đ</strong></div>
                            ";
                        } else {
                            // TRƯỜNG HỢP ĐÁ PHONG TRÀO TRONG NGÀY:
                            $phaiThuHomNay = max(0, $tienSanConLaiHomNay + $thueVATHD - $soTienGiamHD);
                            $chiTietTaiChinhHtml = "
                                {$dongKhuyenMaiHtml}
                                <div>&bull; Thuế VAT (8%): <strong>" . number_format($thueVATHD, 0, ',', '.') . "đ</strong></div>
                                <div>&bull; Số tiền còn cần thanh toán tại sân hôm nay (Hóa đơn #{$maHoaDon}, đã gồm VAT): <strong style='color: #e11d48; font-size: 15px;'>" . number_format($phaiThuHomNay, 0, ',', '.') . "đ</strong></div>
                            ";
                        }
                    } else {
                        $vatTamTinh = self::tinhThueVATLamTronDuoi($tongTienSanHomNay);
                        $phaiThuHomNay = max(0, $tongTienSanHomNay + $vatTamTinh - $tongDaCocHomNay);
                        $chiTietTaiChinhHtml = "
                            <div>&bull; Thuế VAT (8%): <strong>" . number_format($vatTamTinh, 0, ',', '.') . "đ</strong></div>
                            <div>&bull; Số tiền còn cần thanh toán tại sân hôm nay (đã gồm VAT): <strong style='color: #e11d48; font-size: 15px;'>" . number_format($phaiThuHomNay, 0, ',', '.') . "đ</strong></div>
                        ";
                    }

                    // Khối Cảnh báo thời tiết gộp chung vào Email nhắc lịch (nếu có ca bị ảnh hưởng)
                    $canhBaoThoiTietMailHtml = '';
                    if (!empty($canhBaoThoiTietList)) {
                        $dsCanhBaoItemsHtml = '';
                        foreach ($canhBaoThoiTietList as $w) {
                            $dsCanhBaoItemsHtml .= "
                                <li style='margin-bottom: 5px;'>
                                    <strong>{$w['ten_san']} ({$w['gio_str']} - #{$w['ma_ve']}):</strong>
                                    <span style='color: #0369a1; font-weight: bold;'>{$w['kieu_thoi_tiet']}</span>
                                    — Xác suất mưa: <strong>{$w['xac_suat_mua']}%</strong> | Lượng mưa dự kiến: <strong>{$w['luong_mua_mm']} mm</strong> | Nhiệt độ: <strong>{$w['nhiet_do']}°C</strong>
                                </li>
                            ";
                        }

                        $canhBaoThoiTietMailHtml = "
                            <div style='background: #f0f9ff; border: 1px solid #bae6fd; border-left: 4px solid #0284c7; border-radius: 8px; padding: 14px 18px; margin-top: 18px;'>
                                <h4 style='margin: 0 0 8px 0; color: #0369a1; font-size: 15px;'>🌧️ Cảnh báo Thời tiết từ Hệ thống AI (Tại {$tenCumSanChinh}):</h4>
                                <p style='margin: 0 0 8px 0; font-size: 13.5px; color: #334155;'>Hệ thống dự báo có khả năng xảy ra mưa vào khung giờ thi đấu hôm nay của bạn:</p>
                                <ul style='margin: 0 0 8px 0; padding-left: 20px; color: #334155; font-size: 13.5px; line-height: 1.6;'>
                                    {$dsCanhBaoItemsHtml}
                                </ul>
                                <div style='font-size: 13px; color: #0c4a6e;'>
                                    <em>* Khuyến nghị: Quý khách nên mang theo giày đinh dăm (TF) chống trơn trượt. Trường hợp mưa lớn không thể thi đấu, vui lòng thực hiện theo hướng dẫn dời lịch/hủy sân gấp bên dưới hoặc liên hệ Hotline <strong>{$sdtQuanLySan}</strong> để được hỗ trợ hoàn cọc 100%.</em>
                                </div>
                            </div>
                        ";
                    }

                    if ($isMember) {
                        $huongDanHuyHtml = "
                            <div style='background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 14px 18px; margin-top: 18px;'>
                                <h4 style='margin: 0 0 8px 0; color: #92400e; font-size: 15px;'>📌 Hướng dẫn Dời lịch, Hủy sân & Yêu cầu hủy sân gấp:</h4>
                                <ul style='margin: 0; padding-left: 20px; color: #334155; font-size: 13.5px; line-height: 1.65;'>
                                    <li><strong>Tự hủy hoặc Dời lịch trực tiếp trên Web:</strong> Bạn có thể đăng nhập vào hệ thống &rarr; mục <strong>Lịch sử đặt sân</strong> để tự dời lịch hoặc hủy miễn phí (hoàn 100% tiền cọc vào Ví điện tử) nếu còn trước giờ bóng lăn tối thiểu <strong>10 tiếng</strong> (đối với đá phong trào) hoặc trước <strong>7 ngày</strong> (đối với giải đấu).</li>
                                    <li style='margin-top: 6px;'><strong>Trường hợp đã quá thời hạn tự hủy (Sát giờ thi đấu):</strong> Nếu có việc đột xuất hoặc lý do thời tiết xấu không thể ra sân khi thời gian còn dưới 10 tiếng, bạn hãy vào mục <strong>Các yêu cầu &rarr; Yêu cầu hủy sân gấp &rarr; Tạo yêu cầu hủy gấp</strong>, chọn lịch đặt và ghi rõ lý do để Ban quản lý cụm sân xem xét hỗ trợ duyệt hủy và hoàn trả 100% tiền cọc về Ví.</li>
                                    <li style='margin-top: 6px;'><strong>Hotline Quản lý sân hỗ trợ trực tiếp:</strong> <strong>{$sdtQuanLySan}</strong> — {$tenQuanLyHienThi}.</li>
                                </ul>
                            </div>
                        ";
                    } else {
                        $huongDanHuyHtml = "
                            <div style='background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 14px 18px; margin-top: 18px;'>
                                <h4 style='margin: 0 0 8px 0; color: #92400e; font-size: 15px;'>📌 Hướng dẫn Hỗ trợ Dời lịch, Hủy sân & Hoàn tiền cọc:</h4>
                                <ul style='margin: 0; padding-left: 20px; color: #334155; font-size: 13.5px; line-height: 1.65;'>
                                    <li><strong>Cách thức yêu cầu hủy hoặc dời lịch:</strong> Đối với khách đặt sân không qua tài khoản thành viên, khi có việc đột xuất hoặc mưa lớn cần dời khung giờ/hủy lịch, quý khách vui lòng liên hệ trực tiếp với Nhân viên / Quản lý sân qua số <strong>Hotline: {$sdtQuanLySan}</strong> ({$tenQuanLyHienThi}).</li>
                                    <li style='margin-top: 6px;'><strong>Xác thực OTP bảo mật & Hoàn cọc:</strong> Nhân viên tại cơ sở sẽ gửi <strong>1 mã xác thực OTP (6 chữ số)</strong> về chính địa chỉ Email này của bạn. Quý khách chỉ cần đọc mã OTP để hoàn tất hủy lịch và nhận lại 100% tiền đặt cọc.</li>
                                </ul>
                            </div>
                        ";
                    }

                    $noiDungEmail = "
                        <div style='font-family: Arial, sans-serif; max-width: 680px; margin: 0 auto; color: #0f172a; line-height: 1.6; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;'>
                            <div style='background: linear-gradient(135deg, #0b5d3b 0%, #16a34a 100%); color: #ffffff; padding: 20px 24px;'>
                                <h2 style='margin: 0; font-size: 20px;'>⚽ THÔNG BÁO NHẮC LỊCH ĐẶT SÂN HÔM NAY ({$todayDisplay})</h2>
                                <p style='margin: 4px 0 0 0; font-size: 13.5px; opacity: 0.92;'>Hệ thống sân bóng đá trực tuyến DN Football — Đà Nẵng</p>
                            </div>

                            <div style='padding: 22px 24px; background: #ffffff;'>
                                <p style='margin-top: 0;'>Xin chào <strong>{$tenKhach}</strong>,</p>
                                <p>Hệ thống <strong>DN Football</strong> xin nhắc bạn có <strong>{$soTranHomNay} ca đặt sân</strong> sẽ diễn ra trong ngày hôm nay (<strong>{$todayDisplay}</strong>){$hdLabel} tại cơ sở <strong>{$tenCumSanChinh}</strong> ({$diaChiChinh}):</p>
                                <p style='margin-bottom: 10px; font-size: 13.5px;'>&bull; Hình thức: {$loaiHinhText}</p>

                                <table style='width: 100%; border-collapse: collapse; font-size: 13.5px; margin-bottom: 16px;'>
                                    <thead>
                                        <tr style='background: #f1f5f9; color: #0f172a;'>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1;'>STT</th>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1;'>Mã Vé</th>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1; text-align: left;'>Sân Bóng & Địa Chỉ</th>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1;'>Khung Giờ Đá</th>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1; text-align: right;'>Đơn Giá</th>
                                            <th style='padding: 10px; border: 1px solid #cbd5e1; text-align: right;'>Đã Cọc</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {$danhSachTranMailHtml}
                                    </tbody>
                                </table>

                                <div style='background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 12px 16px; font-size: 14px;'>
                                    <div>&bull; Tổng đơn giá các ca đá hôm nay ({$soTranHomNay} trận): <strong>" . number_format($tongTienSanHomNay, 0, ',', '.') . "đ</strong></div>
                                    <div>&bull; Tiền cọc đã thanh toán cho các ca hôm nay: <strong style='color: #047857;'>" . number_format($tongDaCocHomNay, 0, ',', '.') . "đ</strong></div>
                                    {$chiTietTaiChinhHtml}
                                    <div style='margin-top: 6px; font-size: 13px; color: #15803d;'><em>* Lưu ý: Quý khách vui lòng có mặt tại sân trước giờ bóng lăn 10 - 15 phút và xuất trình Mã vé / Mã QR cho nhân viên trực sân để Check-in nhận sân.</em></div>
                                </div>

                                {$canhBaoThoiTietMailHtml}
                                {$huongDanHuyHtml}

                                <p style='margin-top: 22px; margin-bottom: 0; font-size: 13.5px; color: #475569;'>Chúc bạn và đội bóng có những trận cầu thật sôi nổi tại <strong>DN Football</strong>!</p>
                            </div>
                        </div>
                    ";

                    $tieuDeEmail = !empty($canhBaoThoiTietList)
                        ? "Nhắc lịch đá bóng & Cảnh báo thời tiết hôm nay ({$todayDisplay}) - {$tenCumSanChinh}"
                        : "Nhắc lịch đá bóng hôm nay ({$todayDisplay}) - {$soTranHomNay} trận tại {$tenCumSanChinh}";

                    Mail::html($noiDungEmail, function ($message) use ($emailNhan, $tieuDeEmail) {
                        $message->to($emailNhan)->subject($tieuDeEmail);
                    });
                } catch (\Exception $mailEx) {
                    \Illuminate\Support\Facades\Log::error('Lỗi gửi email nhắc lịch hôm nay: ' . $mailEx->getMessage());
                }
            }
        }
    }

    public function layDuBaoThoiTietTheoCum(Request $request)
    {
        $maCumSan = trim((string) $request->query('cum_san_id', ''));
        if ($maCumSan === '') {
            return response()->json(['success' => true, 'data' => []]);
        }

        $weatherMap = self::docDuBaoThoiTietTuCSV();
        $result = [];
        $prefix = $maCumSan . '_';

        foreach ($weatherMap as $key => $w) {
            if (strpos($key, $prefix) === 0) {
                // $key dạng "CSANPHUC_2026-11-22 18:00:00" -> lấy "2026-11-22_18"
                $timePart = substr($key, strlen($prefix));
                $dateStr = substr($timePart, 0, 10);
                $hourStr = substr($timePart, 11, 2);

                $laCoMua = (mb_strtolower($w['co_mua'], 'UTF-8') === 'có')
                    || ($w['luong_mua_mm'] > 0)
                    || (stripos($w['kieu_thoi_tiet'], 'Mưa') !== false);

                $result["{$dateStr}_{$hourStr}"] = [
                    'co_mua'         => $laCoMua,
                    'xac_suat_mua'   => round($w['xac_suat_mua']),
                    'luong_mua_mm'   => $w['luong_mua_mm'],
                    'kieu_thoi_tiet' => $w['kieu_thoi_tiet'] ?: ($laCoMua ? 'Có mưa' : 'Ít mây'),
                    'nhiet_do'       => round($w['nhiet_do']),
                ];
            }
        }

        return response()->json(['success' => true, 'data' => $result]);
    }

    /**
     * Nhân viên / Quản lý gửi báo cáo sự cố sân -> Gửi tới TẤT CẢ Quản lý sân đang hoạt động của cụm sân đó
     */
    public function baoSuCoDatSan(Request $request, $id)
    {
        $userDangNhap = auth()->user();
        if (!in_array($userDangNhap->VaiTro, ['NhanVien', 'QuanLySan'])) {
            return response()->json(['success' => false, 'message' => 'Không có quyền thực hiện!'], 403);
        }

        $request->validate([
            'ly_do' => 'required|string|max:255'
        ], [
            'ly_do.required' => 'Vui lòng nhập mô tả sự cố!'
        ]);

        $datSan = DatSan::with(['sanBong.cumSan', 'khungGio', 'nguoiDung'])->find($id);
        if (!$datSan || !$datSan->sanBong) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy lịch đặt sân!']);
        }

        $maCumSan = $datSan->sanBong->MaCumSan;
        $tenSan   = $datSan->sanBong->TenSan;
        $ngayDa   = date('d/m/Y', strtotime($datSan->NgayDa));
        $gioDa    = $datSan->khungGio ? substr($datSan->khungGio->GioBatDau, 0, 5) . ' - ' . substr($datSan->khungGio->GioKetThuc, 0, 5) : '';
        $maVe     = $datSan->MaGiaiDau ? "GD-{$datSan->MaGiaiDau}" : "PT-{$datSan->MaDatSan}";

        $tenKhach = $datSan->nguoiDung ? $datSan->nguoiDung->HoTen : ($datSan->TenNguoiDat ?: 'Khách vãng lai');
        $sdtKhach = $datSan->nguoiDung ? $datSan->nguoiDung->SoDienThoai : ($datSan->SDTNguoiDat ?: 'N/A');
        $maKhachRef = $datSan->MaNguoiDung ?: 'GUEST';
        $lyDo = trim($request->input('ly_do'));

        // Lấy TẤT CẢ tài khoản Quản lý sân thuộc cụm sân này và KHÔNG bị khóa
        $danhSachQuanLy = NguoiDung::where('VaiTro', 'QuanLySan')
            ->where('MaCumSan', $maCumSan)
            ->where(function ($q) {
                $q->where('TrangThaiKhoa', 0)->orWhereNull('TrangThaiKhoa');
            })
            ->get();

        if ($danhSachQuanLy->isEmpty()) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy tài khoản Quản lý sân đang hoạt động nào tại cơ sở này!']);
        }

        $tieuDe = "[SỰ CỐ SÂN] {$tenSan} (#{$maVe}) - {$ngayDa}";
        $noiDung = "Khách: {$tenKhach} ({$sdtKhach}) | Ca: {$gioDa} ngày {$ngayDa} | Lý do: {$lyDo} | Báo bởi: {$userDangNhap->HoTen} [REF:{$datSan->MaDatSan}|{$maKhachRef}|{$datSan->NgayDa}]";

        foreach ($danhSachQuanLy as $ql) {
            ThongBao::create([
                'MaNguoiDung'  => $ql->MaNguoiDung,
                'TieuDe'       => $tieuDe,
                'NoiDung'      => $noiDung,
                'LoaiThongBao' => 'HeThong'
            ]);
            broadcast(new \App\Events\UserDataUpdated($ql->MaNguoiDung))->toOthers();
        }

        broadcast(new \App\Events\AdminDataUpdated())->toOthers();

        return response()->json([
            'success' => true,
            'message' => 'Đã gửi báo cáo sự cố tới ' . $danhSachQuanLy->count() . ' Quản lý sân!'
        ]);
    }

    /**
     * Quản lý sân tặng nhanh Voucher đền bù cá nhân cho Khách hàng thành viên
     */
    public function tangVoucherDenBu(Request $request)
    {
        $userDangNhap = auth()->user();
        if ($userDangNhap->VaiTro !== 'QuanLySan') {
            return response()->json(['success' => false, 'message' => 'Chỉ Quản lý sân mới có quyền tạo Voucher đền bù!'], 403);
        }

        $request->validate([
            'ma_nguoi_dung'   => 'required',
            'loai_khuyen_mai' => 'required|in:PhanTram,CoDinh',
            'gia_tri'         => 'required|numeric|min:1',
            'gia_tri_toi_da'  => 'nullable|numeric|min:0',
            'ly_do'           => 'nullable|string|max:255',
            'ma_dat_san'      => 'nullable|string'
        ]);

        $khach = NguoiDung::where('MaNguoiDung', $request->ma_nguoi_dung)
            ->where('VaiTro', 'KhachHang')
            ->first();

        if (!$khach) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy tài khoản Khách hàng thành viên này!']);
        }

        $loai = $request->loai_khuyen_mai;
        $giaTri = (float) $request->gia_tri;
        if ($loai === 'PhanTram' && $giaTri > 100) {
            return response()->json(['success' => false, 'message' => 'Mức giảm phần trăm không được vượt quá 100%!']);
        }

        $giaTriToiDa = ($loai === 'CoDinh') ? $giaTri : (float) ($request->input('gia_tri_toi_da') ?: 200000);
        $lyDo = trim((string) $request->input('ly_do', 'Đền bù sự cố tại sân'));
        $maCumSanDenBu = $userDangNhap->MaCumSan;
        $tenCumSan = $userDangNhap->cumSan ? $userDangNhap->cumSan->TenCumSan : 'DN Football';

        // Gắn thẻ ẩn [CUM:...] vào cuối MoTa để ràng buộc cụm sân
        $moTaLuu = $maCumSanDenBu ? "{$lyDo} [CUM:{$maCumSanDenBu}]" : $lyDo;

        // Sinh mã Voucher duy nhất
        // Sinh mã Voucher theo cấu trúc DENBU + Mã đặt sân (VD: DENBUDS015)
        $maDatSanClean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) $request->input('ma_dat_san', '')));
        if ($maDatSanClean !== '') {
            $baseCode = 'DENBU' . $maDatSanClean;
            $maKM = $baseCode;
            $suffix = 2;
            while (KhuyenMai::where('MaKhuyenMai', $maKM)->exists()) {
                $maKM = $baseCode . 'L' . $suffix; // VD: DENBUDS015L2 nếu tặng thêm lần 2 cho cùng 1 ca
                $suffix++;
            }
        } else {
            do {
                $maKM = 'DENBU' . strtoupper(substr(md5(uniqid((string) mt_rand(), true)), 0, 5));
            } while (KhuyenMai::where('MaKhuyenMai', $maKM)->exists());
        }

        $ngayKetThuc = now()->addDays(30);

        KhuyenMai::create([
            'MaKhuyenMai'          => $maKM,
            'TenKhuyenMai'         => "Voucher đền bù sự cố - {$tenCumSan}",
            'MaNguoiDung'          => $khach->MaNguoiDung,
            'LoaiKhuyenMai'        => $loai,
            'GiaTri'               => $giaTri,
            'GiaTriToiDa'          => $giaTriToiDa,
            'GiaTriHoaDonToiThieu' => 0,
            'SoLuong'              => 1,
            'SoLuongDaDung'        => 0,
            'NgayBatDau'           => now(),
            'NgayKetThuc'          => $ngayKetThuc,
            'TrangThai'            => 'DangApDung',
            'MoTa'                 => $moTaLuu
        ]);

        $mucGiamText = ($loai === 'PhanTram')
            ? "{$giaTri}% (tối đa " . number_format($giaTriToiDa, 0, ',', '.') . "đ)"
            : number_format($giaTri, 0, ',', '.') . "đ";

        // Gửi thông báo Web cho khách hàng
        ThongBao::create([
            'MaNguoiDung'  => $khach->MaNguoiDung,
            'TieuDe'       => "Bạn nhận được Voucher đền bù #{$maKM}",
            'NoiDung'      => "Cơ sở {$tenCumSan} gửi tặng bạn mã giảm giá #{$maKM} (Giảm {$mucGiamText}, đơn tối thiểu 0đ, HSD đến " . $ngayKetThuc->format('d/m/Y') . "). Lý do: {$lyDo}. Xin lỗi bạn vì sự bất tiện vừa qua!",
            'LoaiThongBao' => 'HeThong'
        ]);

        // Gửi Email xin lỗi kèm mã Voucher (chạy ngầm)
        if ($khach->Email) {
            $emailKhach = $khach->Email;
            $tenKhach = $khach->HoTen;
            $hsdStr = $ngayKetThuc->format('d/m/Y');
            dispatch(function () use ($emailKhach, $tenKhach, $maKM, $mucGiamText, $tenCumSan, $lyDo, $hsdStr) {
                try {
                    $html = "
                        <div style='font-family:Arial,sans-serif; max-width:600px; margin:0 auto; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;'>
                            <div style='background:#0b5d3b; color:#fff; padding:18px 22px;'>
                                <h2 style='margin:0; font-size:18px;'>THƯ XIN LỖI & QUÀ TẶNG VOUCHER ĐỀN BÙ</h2>
                            </div>
                            <div style='padding:20px 22px; color:#0f172a; line-height:1.6;'>
                                <p>Xin chào <strong>{$tenKhach}</strong>,</p>
                                <p>Ban quản lý <strong>{$tenCumSan}</strong> chân thành xin lỗi bạn vì sự cố ngoài ý muốn vừa qua (<em>{$lyDo}</em>).</p>
                                <p>Như lời xin lỗi, chúng tôi xin gửi tặng riêng bạn 01 Mã khuyến mãi cho lần đặt sân tiếp theo:</p>
                                <div style='background:#f0fdf4; border:1.5px dashed #16a34a; border-radius:8px; padding:14px; text-align:center; margin:16px 0;'>
                                    <div style='font-size:13px; color:#475569;'>MÃ VOUCHER CÁ NHÂN CỦA BẠN</div>
                                    <div style='font-size:24px; font-weight:800; color:#0b5d3b; font-family:monospace; letter-spacing:2px; margin:4px 0;'>{$maKM}</div>
                                    <div style='font-size:14px; color:#047857; font-weight:700;'>Giảm {$mucGiamText} &bull; Đơn tối thiểu 0đ</div>
                                    <div style='font-size:12px; color:#64748b; margin-top:4px;'>Hạn sử dụng đến: {$hsdStr} (01 lượt dùng)</div>
                                </div>
                                <p style='margin-bottom:0;'>Rất mong tiếp tục được đón tiếp bạn và đội bóng tại <strong>DN Football</strong>!</p>
                            </div>
                        </div>
                    ";
                    Mail::html($html, function ($message) use ($emailKhach, $maKM, $tenCumSan) {
                        $message->to($emailKhach)->subject("Tặng Voucher đền bù #{$maKM} từ {$tenCumSan} - DN Football");
                    });
                } catch (\Exception $e) {
                    \Illuminate\Support\Facades\Log::error('Lỗi gửi mail voucher đền bù: ' . $e->getMessage());
                }
            })->afterResponse();
        }

        broadcast(new \App\Events\UserDataUpdated($khach->MaNguoiDung))->toOthers();
        broadcast(new \App\Events\AdminDataUpdated())->toOthers();

        return response()->json([
            'success' => true,
            'message' => "Đã tạo & gửi tặng Voucher #{$maKM} (Giảm {$mucGiamText}) cho khách hàng {$khach->HoTen}!"
        ]);
    }

    public function danhDauDaXuLySuCo($id)
    {
        if (auth()->user()->VaiTro !== 'QuanLySan') {
            return response()->json(['success' => false, 'message' => 'Không có quyền thực hiện!'], 403);
        }

        $notifs = ThongBao::where('TieuDe', 'like', '[SỰ CỐ SÂN]%')
            ->where('NoiDung', 'like', "%[REF:{$id}|%")
            ->get();

        foreach ($notifs as $tb) {
            $tb->update([
                'TieuDe' => preg_replace('/^\[SỰ CỐ SÂN\]/', '[ĐÃ XỬ LÝ SỰ CỐ]', $tb->TieuDe),
                'DaDoc'  => 1
            ]);
        }

        broadcast(new \App\Events\AdminDataUpdated())->toOthers();

        return response()->json(['success' => true]);
    }

    private static function layLienHeQuanLyCumSan($maCumSan, $tenCumSan = null): array
    {
        $quanLy = $maCumSan
            ? NguoiDung::where('VaiTro', 'QuanLySan')
                ->where('MaCumSan', $maCumSan)
                ->where(function ($q) {
                    $q->where('TrangThaiKhoa', 0)->orWhereNull('TrangThaiKhoa');
                })
                ->orderBy('MaNguoiDung', 'asc')
                ->first()
            : null;

        if (!$quanLy || !$quanLy->SoDienThoai) {
            $admin = NguoiDung::where('VaiTro', 'Admin')->first();
            return [
                'manager_phone' => $admin?->SoDienThoai ?: '0899244124',
                'manager_name'  => 'Admin hỗ trợ',
                'cluster_name'  => $tenCumSan ?: 'DN Football',
            ];
        }

        return [
            'manager_phone' => $quanLy->SoDienThoai,
            'manager_name'  => $quanLy->HoTen ?: 'Quản lý sân',
            'cluster_name'  => $tenCumSan ?: 'DN Football',
        ];
    }
}