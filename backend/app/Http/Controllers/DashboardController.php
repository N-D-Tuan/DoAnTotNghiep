<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use App\Models\DatSan;
use App\Models\GiaiDau;
use App\Models\NguoiDung;
use App\Models\YeuCauHuyGap;
use Carbon\Carbon;

class DashboardController extends Controller
{
    /**
     * Tính số tiền doanh thu thực tế thu vào của 1 lịch đặt sân ($ds) đã chốt ('HoanThanh' hoặc 'KhongDen')
     * - Trận 'KhongDen': Chỉ tính đúng tiền cọc ($ds->TienCoc), KHÔNG có Thuế VAT.
     * - Trận 'HoanThanh':
     *   + Các trận thông thường trong Hóa đơn / Giải đấu: Tính đúng Đơn giá gốc của trận đó ($ds->TongTien) -> Luôn chẵn hàng nghìn.
     *   + Trận cuối cùng của Hóa đơn / Giải đấu (theo NgayDa và MaKhungGio): Cộng toàn bộ Thuế VAT 8% (và trừ Khuyến mãi nếu có) của Hóa đơn vào trận cuối cùng này.
     */
    public static function tinhDoanhThuThucTeDatSan($ds)
    {
        if (!in_array($ds->TrangThai, ['HoanThanh', 'KhongDen'])) {
            return 0;
        }

        // TRƯỜNG HỢP 1: Khách KHÔNG ĐẾN -> Chỉ thu đúng tiền cọc (30% phong trào hoặc 50% giải đấu), không tính VAT
        if ($ds->TrangThai === 'KhongDen') {
            return (float) $ds->TienCoc;
        }

        // TRƯỜNG HỢP 2: Khách HOÀN THÀNH trận đấu
        $tienGocTranNay = (float) $ds->TongTien;
        $hoaDon = $ds->hoaDonDatSan;

        if (!$hoaDon) {
            $vatLe = floor(($tienGocTranNay * 0.08) / 1000) * 1000;
            return $tienGocTranNay + $vatLe;
        }

        $cacTranTrongHD = $hoaDon->datSans ?? collect([]);

        // Lấy danh sách các trận hợp lệ chịu thuế (DaCoc + HoanThanh) trong hóa đơn
        $cacTranChiuThue = $cacTranTrongHD->whereIn('TrangThai', ['DaCoc', 'HoanThanh']);
        if ($cacTranChiuThue->isEmpty()) {
            return $tienGocTranNay;
        }

        // Tìm trận cuối cùng của Hóa đơn / Giải đấu (Sắp xếp theo Ngày đá tăng dần -> Khung giờ tăng dần -> Mã đặt sân tăng dần)
        $tranCuoiCung = $cacTranChiuThue->sortBy(function ($item) {
            $ngay = $item->NgayDa ?? '';
            $maKG = str_pad((string) ($item->MaKhungGio ?? ''), 5, '0', STR_PAD_LEFT);
            $maDS = str_pad((string) ($item->MaDatSan ?? ''), 10, '0', STR_PAD_LEFT);
            return "{$ngay}_{$maKG}_{$maDS}";
        })->last();

        $tongGocChiuThue = (float) $cacTranChiuThue->sum('TongTien');
        $tongCocKhongDen = (float) $cacTranTrongHD->where('TrangThai', 'KhongDen')->sum('TienCoc');

        // Tổng thực thu của toàn bộ các trận chịu thuế trong HĐ = TongTien HĐ - Tổng cọc các trận KhongDen
        $tongThucThuCacTranChiuThue = max(0, (float) $hoaDon->TongTien - $tongCocKhongDen);
        $chenhLechThueVaKM = $tongThucThuCacTranChiuThue - $tongGocChiuThue;
        $giaTranCuoi = $tranCuoiCung ? (float) $tranCuoiCung->TongTien : $tienGocTranNay;

        // NHÁNH 1 (LOGIC CŨ): Nếu dồn vào trận cuối mà KHÔNG bị âm -> Giữ nguyên 100% cách tính cũ
        if (($giaTranCuoi + $chenhLechThueVaKM) >= 0) {
            if ($tranCuoiCung && (string) $ds->MaDatSan !== (string) $tranCuoiCung->MaDatSan) {
                return $tienGocTranNay;
            }
            return $tienGocTranNay + $chenhLechThueVaKM;
        }

        // NHÁNH 2 (DỰ PHÒNG KHI MÃ GIẢM SÂU > GIÁ TRẬN CUỐI): Phân bổ thực thu theo tỷ lệ để tổng luôn khớp 100%
        if ($tongGocChiuThue <= 0) {
            return 0;
        }

        if ($tranCuoiCung && (string) $ds->MaDatSan !== (string) $tranCuoiCung->MaDatSan) {
            return round($tongThucThuCacTranChiuThue * ($tienGocTranNay / $tongGocChiuThue));
        }

        // Trận cuối cùng nhận phần còn lại để triệt tiêu sai số làm tròn
        $daPhanBo = 0;
        foreach ($cacTranChiuThue as $item) {
            if ((string) $item->MaDatSan !== (string) $tranCuoiCung->MaDatSan) {
                $daPhanBo += round($tongThucThuCacTranChiuThue * ((float) $item->TongTien / $tongGocChiuThue));
            }
        }
        return max(0, $tongThucThuCacTranChiuThue - $daPhanBo);
    }

    public function layThongKe(Request $request)
    {
        $today = Carbon::today();
        $userDangNhap = auth()->user();
        $isQuanLy = $userDangNhap->VaiTro === 'QuanLySan';

        $idCumSan = $isQuanLy ? $userDangNhap->MaCumSan : ($request->input('ma_cum_san', $request->input('id_cum_san', 'all')));
        $timeFilter = $request->time_filter ?? 'hom_nay';

        // 1. DOANH THU HÔM NAY (Tính theo số tiền thực thu từ các trận HoanThanh / KhongDen trong hôm nay)
        $queryDatSansHomNay = DatSan::with(['hoaDonDatSan.datSans'])
            ->whereDate('NgayDa', $today)
            ->whereIn('TrangThai', ['HoanThanh', 'KhongDen']);

        if ($idCumSan !== 'all') {
            $queryDatSansHomNay->whereHas('sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
        }

        $doanhThuHomNay = 0;
        foreach ($queryDatSansHomNay->get() as $ds) {
            $doanhThuHomNay += self::tinhDoanhThuThucTeDatSan($ds);
        }

        // 2. TỔNG BOOKING ĐÁ TRONG HÔM NAY
        $queryBookingHoanThanh = DatSan::where('TrangThai', 'HoanThanh')->whereDate('NgayDa', $today);
        $queryBookingTong = DatSan::whereIn('TrangThai', ['HoanThanh', 'KhongDen'])->whereDate('NgayDa', $today);

        if ($idCumSan !== 'all') {
            $queryBookingHoanThanh->whereHas('sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
            $queryBookingTong->whereHas('sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
        }

        $bookingHoanThanhHomNay = $queryBookingHoanThanh->count();
        $bookingHomNay = $queryBookingTong->count();

        // 3. TỔNG KHÁCH HÀNG
        if ($isQuanLy) {
            $tongKhachHang = DatSan::whereHas('sanBong', function ($q) use ($idCumSan) {
                    $q->where('MaCumSan', $idCumSan);
                })
                ->whereNotNull('MaNguoiDung')
                ->distinct('MaNguoiDung')
                ->count('MaNguoiDung');
        } else {
            $tongKhachHang = NguoiDung::where('VaiTro', 'KhachHang')->count();
        }

        // 4. SỐ YÊU CẦU ĐANG CHỜ DUYỆT (Giải đấu + Yêu cầu hủy sân gấp)
        $queryGiaiDau = GiaiDau::where('TrangThai', 'ChoDuyet');
        $queryHuyGap = YeuCauHuyGap::where('TrangThai', 'ChoDuyet');

        if ($idCumSan !== 'all') {
            $queryGiaiDau->where('MaCumSan', $idCumSan);
            $queryHuyGap->whereHas('datSan.sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
        }

        $tongChoDuyet = $queryGiaiDau->count() + $queryHuyGap->count();

        // 5. SỐ SÂN QUÊN CHỐT
        $queryQuenChot = DatSan::where('TrangThai', 'DaCoc')->whereDate('NgayDa', '<', $today);
        if ($isQuanLy) {
            $queryQuenChot->whereHas('sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
        }
        $soSanQuenChot = $queryQuenChot->count();

        // 6. BIỂU ĐỒ DOANH THU / LỢI NHUẬN THU VÀO TỪ ĐẶT SÂN (ĐÃ BỎ CHI PHÍ)
        $doanhThuChart = [];

        if ($timeFilter === 'hom_nay' || $timeFilter === 'hom_truoc') {
            $targetDate = $timeFilter === 'hom_nay' ? Carbon::today() : Carbon::yesterday();

            for ($i = 0; $i < 24; $i++) {
                $timeKey = sprintf("%02d:00", $i);
                $doanhThuChart[$timeKey] = 0;
            }

            $queryDS = DatSan::with(['khungGio', 'hoaDonDatSan.datSans'])
                ->whereDate('NgayDa', $targetDate)
                ->whereIn('TrangThai', ['HoanThanh', 'KhongDen']);

            if ($idCumSan !== 'all') {
                $queryDS->whereHas('sanBong', function ($q) use ($idCumSan) {
                    $q->where('MaCumSan', $idCumSan);
                });
            }

            foreach ($queryDS->get() as $ds) {
                if ($ds->khungGio) {
                    $hour = substr($ds->khungGio->GioBatDau, 0, 2) . ':00';
                    $dt = self::tinhDoanhThuThucTeDatSan($ds);
                    if (isset($doanhThuChart[$hour])) {
                        $doanhThuChart[$hour] += $dt;
                    }
                }
            }

            $formattedChart = [];
            foreach ($doanhThuChart as $hour => $amount) {
                $formattedChart[] = [
                    'ngay'      => $hour,
                    'doanh_thu' => $amount
                ];
            }
            $doanhThuChart = $formattedChart;

        } elseif ($timeFilter === 'nam') {
            for ($i = 1; $i <= 12; $i++) {
                $queryDS = DatSan::with(['hoaDonDatSan.datSans'])
                    ->whereYear('NgayDa', $today->year)
                    ->whereMonth('NgayDa', $i)
                    ->whereIn('TrangThai', ['HoanThanh', 'KhongDen']);

                if ($idCumSan !== 'all') {
                    $queryDS->whereHas('sanBong', function ($q) use ($idCumSan) {
                        $q->where('MaCumSan', $idCumSan);
                    });
                }

                $dt = 0;
                foreach ($queryDS->get() as $ds) {
                    $dt += self::tinhDoanhThuThucTeDatSan($ds);
                }

                $doanhThuChart[] = [
                    'ngay'      => "Tháng $i",
                    'doanh_thu' => $dt
                ];
            }
        } elseif ($timeFilter === 'tuy_chon') {
            $tuNgayInput  = $request->input('tu_ngay');
            $denNgayInput = $request->input('den_ngay');

            try {
                $startDate = $tuNgayInput ? Carbon::parse($tuNgayInput)->startOfDay() : $today->copy();
                $endDate   = $denNgayInput ? Carbon::parse($denNgayInput)->startOfDay() : $today->copy();
            } catch (\Exception $e) {
                return response()->json(['success' => false, 'message' => 'Định dạng ngày lọc không hợp lệ!']);
            }

            if ($startDate->gt($endDate)) {
                return response()->json(['success' => false, 'message' => 'Ngày bắt đầu không được lớn hơn ngày kết thúc!']);
            }

            if ($startDate->diffInDays($endDate) > 366) {
                return response()->json(['success' => false, 'message' => 'Khoảng thời gian tùy chọn tối đa là 366 ngày!']);
            }

            $queryDS = DatSan::with(['khungGio', 'hoaDonDatSan.datSans'])
                ->whereBetween('NgayDa', [$startDate->toDateString(), $endDate->toDateString()])
                ->whereIn('TrangThai', ['HoanThanh', 'KhongDen']);

            if ($idCumSan !== 'all') {
                $queryDS->whereHas('sanBong', function ($q) use ($idCumSan) {
                    $q->where('MaCumSan', $idCumSan);
                });
            }

            $recordsCustom = $queryDS->get();

            // Nếu chỉ chọn 1 ngày duy nhất (Từ ngày == Đến ngày) -> Hiển thị chi tiết 24 khung giờ
            if ($startDate->isSameDay($endDate)) {
                $hourlyMap = [];
                for ($i = 0; $i < 24; $i++) {
                    $hourlyMap[sprintf("%02d:00", $i)] = 0;
                }
                foreach ($recordsCustom as $ds) {
                    if ($ds->khungGio) {
                        $hour = substr($ds->khungGio->GioBatDau, 0, 2) . ':00';
                        if (isset($hourlyMap[$hour])) {
                            $hourlyMap[$hour] += self::tinhDoanhThuThucTeDatSan($ds);
                        }
                    }
                }
                foreach ($hourlyMap as $hour => $amount) {
                    $doanhThuChart[] = [
                        'ngay'      => $hour,
                        'doanh_thu' => $amount
                    ];
                }
            } else {
                // Nhiều ngày -> Gom doanh thu theo từng ngày (1 câu query duy nhất)
                $dailyMap = [];
                $cursor = $startDate->copy();
                $isCrossYear = $startDate->year !== $endDate->year;
                while ($cursor->lte($endDate)) {
                    $dailyMap[$cursor->toDateString()] = [
                        'ngay'      => $cursor->format($isCrossYear ? 'd/m/y' : 'd/m'),
                        'doanh_thu' => 0
                    ];
                    $cursor->addDay();
                }

                foreach ($recordsCustom as $ds) {
                    $dKey = substr((string) $ds->NgayDa, 0, 10);
                    if (isset($dailyMap[$dKey])) {
                        $dailyMap[$dKey]['doanh_thu'] += self::tinhDoanhThuThucTeDatSan($ds);
                    }
                }
                $doanhThuChart = array_values($dailyMap);
            }
        } else {
            $days = $timeFilter === '30_ngay' ? 30 : 7;
            for ($i = $days - 1; $i >= 0; $i--) {
                $date = Carbon::today()->subDays($i);

                $queryDS = DatSan::with(['hoaDonDatSan.datSans'])
                    ->whereDate('NgayDa', $date)
                    ->whereIn('TrangThai', ['HoanThanh', 'KhongDen']);

                if ($idCumSan !== 'all') {
                    $queryDS->whereHas('sanBong', function ($q) use ($idCumSan) {
                        $q->where('MaCumSan', $idCumSan);
                    });
                }

                $dt = 0;
                foreach ($queryDS->get() as $ds) {
                    $dt += self::tinhDoanhThuThucTeDatSan($ds);
                }

                $doanhThuChart[] = [
                    'ngay'      => $date->format('d/m'),
                    'doanh_thu' => $dt
                ];
            }
        }

        // 7. THỐNG KÊ HIỆU SUẤT NHÂN VIÊN CHỐT SÂN
        $staffMonthYear = $request->staff_month ?? $today->format('m-Y');
        $parts = explode('-', $staffMonthYear);
        $filterMonth = isset($parts[0]) ? (int) $parts[0] : $today->month;
        $filterYear  = isset($parts[1]) ? (int) $parts[1] : $today->year;

        $staffCumSan = $isQuanLy ? $userDangNhap->MaCumSan : ($request->staff_cum_san ?? $idCumSan);
        $daysInMonth = Carbon::createFromDate($filterYear, $filterMonth, 1)->daysInMonth;

        $queryStaffs = NguoiDung::with('cumSan')->where('VaiTro', 'NhanVien');
        if ($staffCumSan !== 'all') {
            $queryStaffs->where('MaCumSan', $staffCumSan);
        }
        $staffList = $queryStaffs->orderBy('MaCumSan', 'asc')->orderBy('HoTen', 'asc')->get();

        $queryChotSan = DatSan::whereYear('NgayDa', $filterYear)
            ->whereMonth('NgayDa', $filterMonth)
            ->whereIn('TrangThai', ['HoanThanh', 'KhongDen'])
            ->whereNotNull('MaNhanVienXuLy')
            ->whereHas('nhanVienXuLy', function ($q) {
                $q->where('VaiTro', 'NhanVien');
            });

        if ($staffCumSan !== 'all') {
            $queryChotSan->whereHas('sanBong', function ($q) use ($staffCumSan) {
                $q->where('MaCumSan', $staffCumSan);
            });
        }

        $chotSanRecords = $queryChotSan->get(['MaDatSan', 'MaNhanVienXuLy', 'NgayDa', 'TrangThai']);

        $thongKeNhanVien = [];
        foreach ($staffList as $nv) {
            $chiTietNgay = [];
            for ($d = 1; $d <= $daysInMonth; $d++) {
                $chiTietNgay[$d] = [
                    'tong'       => 0,
                    'hoan_thanh' => 0,
                    'khong_den'  => 0
                ];
            }

            $thongKeNhanVien[$nv->MaNguoiDung] = [
                'id_nhan_vien'    => $nv->MaNguoiDung,
                'ma_nhan_vien'    => $nv->MaNguoiDung,
                'ho_ten'          => $nv->HoTen,
                'so_dien_thoai'   => $nv->SoDienThoai,
                'ten_cum_san'     => $nv->cumSan ? $nv->cumSan->TenCumSan : 'Chưa phân bổ',
                'tong_chot_thang' => 0,
                'tong_hoan_thanh' => 0,
                'tong_khong_den'  => 0,
                'ngay'            => $chiTietNgay
            ];
        }

        foreach ($chotSanRecords as $rec) {
            $nvId = $rec->MaNhanVienXuLy;
            if (!isset($thongKeNhanVien[$nvId])) continue;

            $dayNum = (int) Carbon::parse($rec->NgayDa)->format('j');
            if (isset($thongKeNhanVien[$nvId]['ngay'][$dayNum])) {
                $thongKeNhanVien[$nvId]['ngay'][$dayNum]['tong']++;
                $thongKeNhanVien[$nvId]['tong_chot_thang']++;

                if ($rec->TrangThai === 'HoanThanh') {
                    $thongKeNhanVien[$nvId]['ngay'][$dayNum]['hoan_thanh']++;
                    $thongKeNhanVien[$nvId]['tong_hoan_thanh']++;
                } elseif ($rec->TrangThai === 'KhongDen') {
                    $thongKeNhanVien[$nvId]['ngay'][$dayNum]['khong_den']++;
                    $thongKeNhanVien[$nvId]['tong_khong_den']++;
                }
            }
        }

        // 8. DỮ LIỆU TIMELINE GIẢI ĐẤU (MỞ CHO CẢ ADMIN TOÀN HỆ THỐNG VÀ QUẢN LÝ SÂN)
        $tournamentsTimeline = [];
        $queryGiaiDaus = GiaiDau::with([
                'nguoiDung:MaNguoiDung,HoTen,SoDienThoai',
                'cumSan:MaCumSan,TenCumSan',
                'datSans' => function ($q) {
                    $q->where('TrangThai', '!=', 'DaHuy')
                      ->with(['sanBong:MaSanBong,TenSan', 'khungGio:MaKhungGio,GioBatDau,GioKetThuc'])
                      ->orderBy('NgayDa', 'asc')
                      ->orderBy('MaKhungGio', 'asc');
                }
            ])
            ->whereIn('TrangThai', ['ChoDuyet', 'DaDuyet', 'HetHan', 'HoanThanh'])
            ->orderBy('NgayBatDau', 'asc');

        if ($idCumSan !== 'all') {
            $queryGiaiDaus->where('MaCumSan', $idCumSan);
        }

        foreach ($queryGiaiDaus->get() as $gd) {
            $activeBookings = $gd->datSans ?? collect([]);

            if ($gd->TrangThai === 'HetHan' && $activeBookings->isEmpty()) {
                continue;
            }

            $chiTietNgayDa = [];
            $danhSachSanThamGia = [];
            $tenCumSanGD = $gd->cumSan ? $gd->cumSan->TenCumSan : '';

            foreach ($activeBookings->groupBy('NgayDa') as $ngayDa => $cacTranTrongNgay) {
                $dsTran = [];
                foreach ($cacTranTrongNgay as $tran) {
                    $tenSan = $tran->sanBong ? $tran->sanBong->TenSan : 'Sân bóng';
                    $maSan  = $tran->MaSanBong;
                    if ($maSan && !isset($danhSachSanThamGia[$maSan])) {
                        $danhSachSanThamGia[$maSan] = ($idCumSan === 'all' && $tenCumSanGD)
                            ? "{$tenSan} ({$tenCumSanGD})"
                            : $tenSan;
                    }
                    $khungGioStr = $tran->khungGio
                        ? substr($tran->khungGio->GioBatDau, 0, 5) . ' - ' . substr($tran->khungGio->GioKetThuc, 0, 5)
                        : '';

                    $dsTran[] = [
                        'ma_dat_san'  => $tran->MaDatSan,
                        'ma_san_bong' => $maSan,
                        'ten_san'     => $tenSan,
                        'khung_gio'   => $khungGioStr,
                        'trang_thai'  => $tran->TrangThai,
                        'tong_tien'   => (float) $tran->TongTien,
                        'tien_coc'    => (float) $tran->TienCoc,
                    ];
                }

                $chiTietNgayDa[$ngayDa] = [
                    'ngay_da' => $ngayDa,
                    'so_tran' => count($dsTran),
                    'cac_san' => array_values(array_unique(array_column($dsTran, 'ten_san'))),
                    'ds_tran' => $dsTran,
                ];
            }

            $tournamentsTimeline[] = [
                'ma_giai_dau'        => $gd->MaGiaiDau,
                'ten_giai_dau'       => ($idCumSan === 'all' && $tenCumSanGD) ? "[{$tenCumSanGD}] {$gd->TenGiaiDau}" : $gd->TenGiaiDau,
                'ma_cum_san'         => $gd->MaCumSan,
                'ten_cum_san'        => $tenCumSanGD,
                'ngay_bat_dau'       => $gd->NgayBatDau,
                'ngay_ket_thuc'      => $gd->NgayKetThuc,
                'trang_thai_giai'    => $gd->TrangThai,
                'da_dat_san'         => $activeBookings->isNotEmpty(),
                'tong_so_tran'       => $activeBookings->count(),
                'so_tran_hoan_thanh' => $activeBookings->where('TrangThai', 'HoanThanh')->count(),
                'khach_hang'         => $gd->nguoiDung ? $gd->nguoiDung->HoTen : 'Khách hàng',
                'so_dien_thoai'      => $gd->nguoiDung ? $gd->nguoiDung->SoDienThoai : '',
                'cac_san_su_dung'    => $danhSachSanThamGia,
                'ngay_co_tran'       => $chiTietNgayDa,
            ];
        }

        // 9. BẢNG SO SÁNH HIỆU SUẤT CÁC CỤM SÂN (DÀNH CHO ADMIN Ở CUỐI TRANG TỔNG QUAN)
        $clusterMonthYear = $request->cluster_month ?? $staffMonthYear;
        $cParts = explode('-', $clusterMonthYear);
        $compMonth = isset($cParts[0]) ? (int) $cParts[0] : $today->month;
        $compYear  = isset($cParts[1]) ? (int) $cParts[1] : $today->year;

        $clusterComparison = [];
        if (!$isQuanLy) {
            $cumSans = \App\Models\CumSan::with(['phuong', 'sanBongs'])->get();
            foreach ($cumSans as $cs) {
                $maCS = $cs->MaCumSan;
                $soSanCon = $cs->sanBongs ? $cs->sanBongs->where('TrangThai', 'HoatDong')->count() : 0;

                // Lấy toàn bộ đặt sân của cụm sân này theo tháng của Bảng so sánh ($compMonth-$compYear)
                $dsThang = DatSan::with(['hoaDonDatSan.datSans'])
                    ->whereYear('NgayDa', $compYear)
                    ->whereMonth('NgayDa', $compMonth)
                    ->whereHas('sanBong', function ($q) use ($maCS) {
                        $q->where('MaCumSan', $maCS);
                    })
                    ->get();

                $soHoanThanh = $dsThang->where('TrangThai', 'HoanThanh')->count();
                $soKhongDen  = $dsThang->where('TrangThai', 'KhongDen')->count();
                $soDaHuy     = $dsThang->where('TrangThai', 'DaHuy')->count();
                $soDaCoc     = $dsThang->where('TrangThai', 'DaCoc')->count();
                $tongDaChot  = $soHoanThanh + $soKhongDen;
                $tyLeBung    = $tongDaChot > 0 ? round(($soKhongDen / $tongDaChot) * 100, 1) : 0;

                $doanhThuThang = 0;
                foreach ($dsThang->whereIn('TrangThai', ['HoanThanh', 'KhongDen']) as $dItem) {
                    $doanhThuThang += self::tinhDoanhThuThucTeDatSan($dItem);
                }

                // Điểm đánh giá trung bình của cụm sân
                $danhGiaQuery = \App\Models\DanhGia::whereHas('datSan.sanBong', function ($q) use ($maCS) {
                    $q->where('MaCumSan', $maCS);
                });
                $soDanhGia = $danhGiaQuery->count();
                $diemTrungBinh = $soDanhGia > 0 ? round((float) $danhGiaQuery->avg('SoSao'), 1) : 0;

                $clusterComparison[] = [
                    'ma_cum_san'      => $maCS,
                    'ten_cum_san'     => $cs->TenCumSan,
                    'dia_chi'         => $cs->DiaChi . ($cs->phuong ? ' (' . $cs->phuong->TenPhuong . ')' : ''),
                    'trang_thai'      => $cs->TrangThai,
                    'so_san_con'      => $soSanCon,
                    'so_hoan_thanh'   => $soHoanThanh,
                    'so_da_coc'       => $soDaCoc,
                    'so_khong_den'    => $soKhongDen,
                    'so_da_huy'       => $soDaHuy,
                    'ty_le_bung'      => $tyLeBung,
                    'diem_danh_gia'   => $diemTrungBinh,
                    'so_danh_gia'     => $soDanhGia,
                    'doanh_thu_thang' => $doanhThuThang
                ];
            }

            // Sắp xếp hạng Cụm sân theo 4 tiêu chí ưu tiên:
            // 1. Doanh thu tháng -> 2. Số trận hoàn thành -> 3. Điểm đánh giá sao -> 4. Số sân con hoạt động
            usort($clusterComparison, function ($a, $b) {
                if ($b['doanh_thu_thang'] != $a['doanh_thu_thang']) {
                    return $b['doanh_thu_thang'] <=> $a['doanh_thu_thang'];
                }
                if ($b['so_hoan_thanh'] != $a['so_hoan_thanh']) {
                    return $b['so_hoan_thanh'] <=> $a['so_hoan_thanh'];
                }
                if ($b['diem_danh_gia'] != $a['diem_danh_gia']) {
                    return $b['diem_danh_gia'] <=> $a['diem_danh_gia'];
                }
                return $b['so_san_con'] <=> $a['so_san_con'];
            });
        }

        // 10. THỐNG KÊ HIỆU SUẤT CÁC KHUNG GIỜ (ADMIN & QUẢN LÝ SÂN)
        $slotMonthYear = $request->input('slot_month', $today->format('m-Y'));
        $sParts = explode('-', $slotMonthYear);
        $slotMonth = isset($sParts[0]) ? (int) $sParts[0] : $today->month;
        $slotYear  = isset($sParts[1]) ? (int) $sParts[1] : $today->year;
        $daysInSlotMonth = Carbon::createFromDate($slotYear, $slotMonth, 1)->daysInMonth;

        // Quản lý sân bị khóa cứng theo cụm sân của mình; Admin lọc tự do
        $slotCumSan = $isQuanLy ? $userDangNhap->MaCumSan : $request->input('slot_cum_san', 'all');

        // Tên cơ sở hiển thị (phục vụ hiển thị & xuất báo cáo)
        $tenCoSoSlot = 'Tất cả Cụm Sân (Toàn hệ thống)';
        $cumSanObjSlot = null;
        if ($slotCumSan !== 'all') {
            $cumSanObjSlot = \App\Models\CumSan::find($slotCumSan);
            $tenCoSoSlot = $cumSanObjSlot ? $cumSanObjSlot->TenCumSan : ('Cụm sân #' . $slotCumSan);
        }

        // Đếm số sân con đang hoạt động thuộc phạm vi lọc để tính Tỷ lệ lấp đầy (%)
        $querySanHoatDong = \App\Models\SanBong::where('TrangThai', 'HoatDong');
        if ($slotCumSan !== 'all') {
            $querySanHoatDong->where('MaCumSan', $slotCumSan);
        }
        $soSanHoatDong = $querySanHoatDong->count();
        $tongSlotLyThuyetMoiKhungGio = $soSanHoatDong * $daysInSlotMonth;

        // Lấy danh sách khung giờ (nếu lọc 1 cụm sân cụ thể thì lọc theo giờ mở/đóng cửa của cụm sân đó)
        $allKhungGios = \App\Models\KhungGio::orderBy('GioBatDau', 'asc')->get();
        if ($cumSanObjSlot && $cumSanObjSlot->GioMoCua && $cumSanObjSlot->GioDongCua) {
            $toMins = function ($t, $isEnd = false) {
                $parts = explode(':', substr((string) $t, 0, 5));
                $mins = ((int) ($parts[0] ?? 0)) * 60 + ((int) ($parts[1] ?? 0));
                return ($isEnd && $mins === 0) ? 1440 : $mins;
            };
            $openMins  = $toMins($cumSanObjSlot->GioMoCua, false);
            $closeMins = $toMins($cumSanObjSlot->GioDongCua, true);

            $allKhungGios = $allKhungGios->filter(function ($kg) use ($toMins, $openMins, $closeMins) {
                $s = $toMins($kg->GioBatDau, false);
                $e = $toMins($kg->GioKetThuc, true);
                return $s >= $openMins && $e <= $closeMins && $s < $e;
            })->values();
        }

        // Khởi tạo map thống kê cho từng khung giờ
        $timeSlotMap = [];
        foreach ($allKhungGios as $kg) {
            $timeSlotMap[$kg->MaKhungGio] = [
                'ma_khung_gio'  => $kg->MaKhungGio,
                'khung_gio'     => substr($kg->GioBatDau, 0, 5) . ' - ' . substr($kg->GioKetThuc, 0, 5),
                'gio_bat_dau'   => substr($kg->GioBatDau, 0, 5),
                'gio_ket_thuc'  => substr($kg->GioKetThuc, 0, 5),
                'tong_luot_dat' => 0, // HoanThanh + DaCoc + KhongDen
                'so_hoan_thanh' => 0,
                'so_da_coc'     => 0,
                'so_khong_den'  => 0,
                'so_da_huy'     => 0,
                'ty_le_lap_day' => 0,
                'doanh_thu'     => 0,
            ];
        }

        // Truy vấn toàn bộ đặt sân trong tháng/năm thuộc phạm vi lọc
        $queryDatSanSlot = DatSan::with(['hoaDonDatSan.datSans', 'khungGio'])
            ->whereYear('NgayDa', $slotYear)
            ->whereMonth('NgayDa', $slotMonth);

        if ($slotCumSan !== 'all') {
            $queryDatSanSlot->whereHas('sanBong', function ($q) use ($slotCumSan) {
                $q->where('MaCumSan', $slotCumSan);
            });
        }

        foreach ($queryDatSanSlot->get() as $ds) {
            $maKG = $ds->MaKhungGio;
            if (!$maKG) continue;

            // Đề phòng trường hợp có lịch đặt thuộc khung giờ ngoài giờ mở cửa hiện tại
            if (!isset($timeSlotMap[$maKG]) && $ds->khungGio) {
                $timeSlotMap[$maKG] = [
                    'ma_khung_gio'  => $maKG,
                    'khung_gio'     => substr($ds->khungGio->GioBatDau, 0, 5) . ' - ' . substr($ds->khungGio->GioKetThuc, 0, 5),
                    'gio_bat_dau'   => substr($ds->khungGio->GioBatDau, 0, 5),
                    'gio_ket_thuc'  => substr($ds->khungGio->GioKetThuc, 0, 5),
                    'tong_luot_dat' => 0,
                    'so_hoan_thanh' => 0,
                    'so_da_coc'     => 0,
                    'so_khong_den'  => 0,
                    'so_da_huy'     => 0,
                    'ty_le_lap_day' => 0,
                    'doanh_thu'     => 0,
                ];
            }

            if (!isset($timeSlotMap[$maKG])) continue;

            if ($ds->TrangThai === 'HoanThanh') {
                $timeSlotMap[$maKG]['so_hoan_thanh']++;
                $timeSlotMap[$maKG]['tong_luot_dat']++;
                $timeSlotMap[$maKG]['doanh_thu'] += self::tinhDoanhThuThucTeDatSan($ds);
            } elseif ($ds->TrangThai === 'KhongDen') {
                $timeSlotMap[$maKG]['so_khong_den']++;
                $timeSlotMap[$maKG]['tong_luot_dat']++;
                $timeSlotMap[$maKG]['doanh_thu'] += self::tinhDoanhThuThucTeDatSan($ds);
            } elseif ($ds->TrangThai === 'DaCoc') {
                $timeSlotMap[$maKG]['so_da_coc']++;
                $timeSlotMap[$maKG]['tong_luot_dat']++;
            } elseif ($ds->TrangThai === 'DaHuy') {
                $timeSlotMap[$maKG]['so_da_huy']++;
            }
        }

        // Tính tỷ lệ lấp đầy và tìm khung giờ cao điểm nhất / doanh thu cao nhất
        $timeSlotList = array_values($timeSlotMap);
        usort($timeSlotList, fn($a, $b) => strcmp($a['gio_bat_dau'], $b['gio_bat_dau']));

        $tongLuotDatAll = 0;
        $tongDoanhThuSlotAll = 0;
        $khungGioDongNhat = null;
        $khungGioDoanhThuCaoNhat = null;

        foreach ($timeSlotList as &$slotItem) {
            if ($tongSlotLyThuyetMoiKhungGio > 0) {
                $slotItem['ty_le_lap_day'] = min(100, round(($slotItem['tong_luot_dat'] / $tongSlotLyThuyetMoiKhungGio) * 100, 1));
            }
            $tongLuotDatAll += $slotItem['tong_luot_dat'];
            $tongDoanhThuSlotAll += $slotItem['doanh_thu'];

            if ($slotItem['tong_luot_dat'] > 0) {
                if (!$khungGioDongNhat || $slotItem['tong_luot_dat'] > $khungGioDongNhat['tong_luot_dat']) {
                    $khungGioDongNhat = $slotItem;
                }
            }
            if ($slotItem['doanh_thu'] > 0) {
                if (!$khungGioDoanhThuCaoNhat || $slotItem['doanh_thu'] > $khungGioDoanhThuCaoNhat['doanh_thu']) {
                    $khungGioDoanhThuCaoNhat = $slotItem;
                }
            }
        }
        unset($slotItem);

        // 11. THỐNG KÊ PHÂN KHÚC KHÁCH HÀNG (ADMIN & QUẢN LÝ SÂN)
        $custMonthYear = $request->input('cust_month', $today->format('m-Y'));
        $cParts = explode('-', $custMonthYear);
        $custMonth = isset($cParts[0]) ? (int) $cParts[0] : $today->month;
        $custYear  = isset($cParts[1]) ? (int) $cParts[1] : $today->year;

        // Quản lý sân bị khóa cứng theo cụm sân của mình; Admin lọc tự do
        $custCumSan = $isQuanLy ? $userDangNhap->MaCumSan : $request->input('cust_cum_san', 'all');

        // Lấy tên cơ sở hiển thị (phục vụ Modal chi tiết & Xuất báo cáo)
        $tenCoSoCust = 'Tất cả Cụm Sân (Toàn hệ thống)';
        if ($custCumSan !== 'all') {
            $cumSanObjCust = \App\Models\CumSan::find($custCumSan);
            $tenCoSoCust = $cumSanObjCust ? $cumSanObjCust->TenCumSan : ('Cụm sân #' . $custCumSan);
        }

        $queryDatSanCust = DatSan::with(['hoaDonDatSan.datSans'])
            ->whereYear('NgayDa', $custYear)
            ->whereMonth('NgayDa', $custMonth)
            ->whereIn('TrangThai', ['HoanThanh', 'DaCoc']);

        if ($custCumSan !== 'all') {
            $queryDatSanCust->whereHas('sanBong', function ($q) use ($custCumSan) {
                $q->where('MaCumSan', $custCumSan);
            });
        }

        // Gom số lượt đặt và doanh thu thực thu theo từng tài khoản khách hàng
        $customerStats = [];
        foreach ($queryDatSanCust->get() as $ds) {
            $maKhach = $ds->MaNguoiDung ?? ($ds->hoaDonDatSan->MaNguoiDung ?? null);
            if (!$maKhach) continue; // Bỏ qua khách vãng lai không có tài khoản

            if (!isset($customerStats[$maKhach])) {
                $customerStats[$maKhach] = [
                    'ma_nguoi_dung'    => $maKhach,
                    'so_luot'          => 0,
                    'so_hoan_thanh'    => 0,
                    'so_da_coc'        => 0,
                    'doanh_thu'        => 0,
                    'ngay_da_gan_nhat' => $ds->NgayDa,
                ];
            }

            $customerStats[$maKhach]['so_luot']++;
            if ($ds->TrangThai === 'HoanThanh') {
                $customerStats[$maKhach]['so_hoan_thanh']++;
                $customerStats[$maKhach]['doanh_thu'] += self::tinhDoanhThuThucTeDatSan($ds);
            } elseif ($ds->TrangThai === 'DaCoc') {
                $customerStats[$maKhach]['so_da_coc']++;
            }

            if ($ds->NgayDa > $customerStats[$maKhach]['ngay_da_gan_nhat']) {
                $customerStats[$maKhach]['ngay_da_gan_nhat'] = $ds->NgayDa;
            }
        }

        // Truy vấn thông tin chi tiết của các khách hàng phát sinh đặt sân trong tháng (1 câu query duy nhất)
        $userProfiles = [];
        if (!empty($customerStats)) {
            $userProfiles = NguoiDung::whereIn('MaNguoiDung', array_keys($customerStats))
                ->get(['MaNguoiDung', 'HoTen', 'SoDienThoai', 'Email'])
                ->keyBy('MaNguoiDung');
        }

        // Phân loại thành 3 nhóm theo tần suất đặt sân trong tháng
        $segments = [
            'moi_le' => [
                'key'       => 'moi_le',
                'label'     => 'Khách mới / Đặt lẻ (1 lượt)',
                'so_khach'  => 0,
                'so_luot'   => 0,
                'doanh_thu' => 0,
                'customers' => [],
            ],
            'thuong_xuyen' => [
                'key'       => 'thuong_xuyen',
                'label'     => 'Khách thường xuyên (2 - 4 lượt)',
                'so_khach'  => 0,
                'so_luot'   => 0,
                'doanh_thu' => 0,
                'customers' => [],
            ],
            'vip' => [
                'key'       => 'vip',
                'label'     => 'Khách VIP / Sân quen (≥ 5 lượt)',
                'so_khach'  => 0,
                'so_luot'   => 0,
                'doanh_thu' => 0,
                'customers' => [],
            ],
        ];

        foreach ($customerStats as $maKhach => $st) {
            if ($st['so_luot'] >= 5) {
                $key = 'vip';
            } elseif ($st['so_luot'] >= 2) {
                $key = 'thuong_xuyen';
            } else {
                $key = 'moi_le';
            }

            $profile = $userProfiles[$maKhach] ?? null;

            $segments[$key]['so_khach']++;
            $segments[$key]['so_luot']   += $st['so_luot'];
            $segments[$key]['doanh_thu'] += $st['doanh_thu'];
            $segments[$key]['customers'][] = [
                'ma_nguoi_dung'    => $maKhach,
                'ho_ten'           => $profile ? $profile->HoTen : ('Khách #' . $maKhach),
                'so_dien_thoai'    => $profile ? $profile->SoDienThoai : '--',
                'email'            => $profile ? ($profile->Email ?? '--') : '--',
                'phan_khuc'        => $key,
                'ten_phan_khuc'    => $segments[$key]['label'],
                'so_luot'          => $st['so_luot'],
                'so_hoan_thanh'    => $st['so_hoan_thanh'],
                'so_da_coc'        => $st['so_da_coc'],
                'doanh_thu'        => $st['doanh_thu'],
                'ngay_da_gan_nhat' => $st['ngay_da_gan_nhat'],
            ];
        }

        // Sắp xếp danh sách khách hàng trong từng phân khúc: ưu tiên số lượt giảm dần -> doanh thu giảm dần
        foreach ($segments as &$seg) {
            usort($seg['customers'], function ($a, $b) {
                if ($b['so_luot'] != $a['so_luot']) {
                    return $b['so_luot'] <=> $a['so_luot'];
                }
                return $b['doanh_thu'] <=> $a['doanh_thu'];
            });
        }
        unset($seg);

        $tongKhachTrongThang = count($customerStats);
        $soKhachQuayLai = $segments['thuong_xuyen']['so_khach'] + $segments['vip']['so_khach'];
        $tyLeQuayLai = $tongKhachTrongThang > 0
            ? round(($soKhachQuayLai / $tongKhachTrongThang) * 100, 1)
            : 0;

        return response()->json([
            'success' => true,
            'data' => [
                'doanh_thu_hom_nay'          => $doanhThuHomNay,
                'booking_hom_nay'            => $bookingHomNay,
                'booking_hoan_thanh_hom_nay' => $bookingHoanThanhHomNay,
                'tong_khach_hang'            => $tongKhachHang,
                'cho_duyet'                  => $tongChoDuyet,
                'so_san_quen_chot'           => $soSanQuenChot,
                'chart'                      => $doanhThuChart,
                'tournaments_timeline'       => $tournamentsTimeline,
                'cluster_comparison'         => $clusterComparison,
                'staff_performance'          => [
                    'thang_nam'     => sprintf('%02d-%04d', $filterMonth, $filterYear),
                    'days_in_month' => $daysInMonth,
                    'list'          => array_values($thongKeNhanVien)
                ],
                'time_slot_performance'      => [
                    'thang_nam'                 => sprintf('%02d-%04d', $slotMonth, $slotYear),
                    'ten_co_so'                 => $tenCoSoSlot,
                    'so_san_hoat_dong'          => $soSanHoatDong,
                    'days_in_month'             => $daysInSlotMonth,
                    'tong_luot_dat'             => $tongLuotDatAll,
                    'tong_doanh_thu'            => $tongDoanhThuSlotAll,
                    'khung_gio_dong_nhat'       => $khungGioDongNhat,
                    'khung_gio_doanh_thu_nhat'  => $khungGioDoanhThuCaoNhat,
                    'list'                      => $timeSlotList
                ],
                'customer_segmentation'      => [
                    'thang_nam'       => sprintf('%02d-%04d', $custMonth, $custYear),
                    'ten_co_so'       => $tenCoSoCust,
                    'tong_khach'      => $tongKhachTrongThang,
                    'ty_le_quay_lai'  => $tyLeQuayLai,
                    'segments'        => $segments,
                ]
            ]
        ]);
    }

    public function xuatBaoCaoDoanhThu(Request $request)
    {
        $today = Carbon::today();
        $userDangNhap = auth()->user();
        $isRestricted = in_array($userDangNhap->VaiTro, ['QuanLySan', 'NhanVien']);

        $idCumSan = $isRestricted
            ? $userDangNhap->MaCumSan
            : $request->input('ma_cum_san', $request->input('id_cum_san', 'all'));
        $timeFilter = $request->input('time_filter', 'hom_nay');

        // 1. Xác định khoảng thời gian lọc
        $isSingleCustomDay = false;
        if ($timeFilter === 'hom_nay') {
            $startDate = $today->copy();
            $endDate   = $today->copy();
            $kyLabel   = 'Hôm nay (' . $today->format('d/m/Y') . ')';
        } elseif ($timeFilter === 'hom_truoc') {
            $startDate = Carbon::yesterday();
            $endDate   = Carbon::yesterday();
            $kyLabel   = 'Hôm qua (' . $startDate->format('d/m/Y') . ')';
        } elseif ($timeFilter === 'nam') {
            $startDate = Carbon::createFromDate($today->year, 1, 1);
            $endDate   = Carbon::createFromDate($today->year, 12, 31);
            $kyLabel   = 'Năm ' . $today->year;
        } elseif ($timeFilter === 'tuy_chon') {
            $tuNgayInput  = $request->input('tu_ngay');
            $denNgayInput = $request->input('den_ngay');

            try {
                $startDate = $tuNgayInput ? Carbon::parse($tuNgayInput)->startOfDay() : $today->copy();
                $endDate   = $denNgayInput ? Carbon::parse($denNgayInput)->startOfDay() : $today->copy();
            } catch (\Exception $e) {
                return response()->json(['success' => false, 'message' => 'Định dạng ngày xuất báo cáo không hợp lệ!']);
            }

            if ($startDate->gt($endDate)) {
                return response()->json(['success' => false, 'message' => 'Ngày bắt đầu không được lớn hơn ngày kết thúc!']);
            }
            if ($startDate->diffInDays($endDate) > 366) {
                return response()->json(['success' => false, 'message' => 'Khoảng thời gian xuất báo cáo tối đa là 366 ngày!']);
            }

            $isSingleCustomDay = $startDate->isSameDay($endDate);
            $kyLabel = $isSingleCustomDay
                ? 'Ngày ' . $startDate->format('d/m/Y')
                : 'Từ ' . $startDate->format('d/m/Y') . ' đến ' . $endDate->format('d/m/Y');
        } else {
            $days      = ($timeFilter === '30_ngay') ? 30 : 7;
            $startDate = $today->copy()->subDays($days - 1);
            $endDate   = $today->copy();
            $kyLabel   = ($days === 30 ? '1 tháng gần đây' : '7 ngày gần đây')
                . ' (' . $startDate->format('d/m/Y') . ' - ' . $endDate->format('d/m/Y') . ')';
        }

        // 2. Truy vấn toàn bộ đặt sân đã chốt trong kỳ
        $query = DatSan::with([
                'sanBong.cumSan',
                'khungGio',
                'nguoiDung',
                'nhanVienXuLy',
                'chiTietHoaDon',
                'hoaDonDatSan.datSans'
            ])
            ->whereBetween('NgayDa', [$startDate->toDateString(), $endDate->toDateString()])
            ->whereIn('TrangThai', ['HoanThanh', 'KhongDen'])
            ->orderBy('NgayDa', 'asc')
            ->orderBy('MaKhungGio', 'asc');

        if ($idCumSan !== 'all') {
            $query->whereHas('sanBong', function ($q) use ($idCumSan) {
                $q->where('MaCumSan', $idCumSan);
            });
        }

        $records = $query->get();

        // 3. Tổng hợp KPI, bảng theo mốc thời gian, theo cụm sân và bảng kê chi tiết
        $tongDoanhThu       = 0;
        $doanhThuHoanThanh  = 0;
        $doanhThuKhongDen   = 0;
        $soHoanThanh        = 0;
        $soKhongDen         = 0;
        $soPhongTrao        = 0;
        $soGiaiDau          = 0;

        $timeBuckets    = [];
        $clusterBuckets = [];
        $chiTietVe      = [];

        foreach ($records as $ds) {
            $thucThu = self::tinhDoanhThuThucTeDatSan($ds);
            $tongDoanhThu += $thucThu;

            if ($ds->TrangThai === 'HoanThanh') {
                $doanhThuHoanThanh += $thucThu;
                $soHoanThanh++;
            } else {
                $doanhThuKhongDen += $thucThu;
                $soKhongDen++;
            }

            if ($ds->MaGiaiDau !== null) $soGiaiDau++;
            else $soPhongTrao++;

            // Gom theo mốc thời gian
            if ($timeFilter === 'hom_nay' || $timeFilter === 'hom_truoc' || ($timeFilter === 'tuy_chon' && $isSingleCustomDay)) {
                $bucketKey = $ds->khungGio ? (substr($ds->khungGio->GioBatDau, 0, 2) . ':00') : 'Khác';
            } elseif ($timeFilter === 'nam') {
                $bucketKey = 'Tháng ' . (int) Carbon::parse($ds->NgayDa)->format('m');
            } else {
                $bucketKey = Carbon::parse($ds->NgayDa)->format('d/m/Y');
            }

            if (!isset($timeBuckets[$bucketKey])) {
                $timeBuckets[$bucketKey] = [
                    'moc'        => $bucketKey,
                    'hoan_thanh' => 0,
                    'khong_den'  => 0,
                    'dt_ht'      => 0,
                    'dt_kd'      => 0,
                    'tong_thu'   => 0,
                ];
            }
            if ($ds->TrangThai === 'HoanThanh') {
                $timeBuckets[$bucketKey]['hoan_thanh']++;
                $timeBuckets[$bucketKey]['dt_ht'] += $thucThu;
            } else {
                $timeBuckets[$bucketKey]['khong_den']++;
                $timeBuckets[$bucketKey]['dt_kd'] += $thucThu;
            }
            $timeBuckets[$bucketKey]['tong_thu'] += $thucThu;

            // Gom theo cụm sân (phục vụ Admin khi lọc Tất cả Cụm Sân)
            $maCS  = $ds->sanBong?->MaCumSan ?? 'KHAC';
            $tenCS = $ds->sanBong?->cumSan?->TenCumSan ?? 'Không xác định';
            if (!isset($clusterBuckets[$maCS])) {
                $clusterBuckets[$maCS] = [
                    'ten_cum_san' => $tenCS,
                    'so_tran'     => 0,
                    'tong_thu'    => 0,
                ];
            }
            $clusterBuckets[$maCS]['so_tran']++;
            $clusterBuckets[$maCS]['tong_thu'] += $thucThu;

            // Bảng kê chi tiết vé
            $maVe = $ds->MaGiaiDau ? ('GD-' . $ds->MaGiaiDau) : ('PT-' . $ds->MaDatSan);
            $maHD = $ds->chiTietHoaDon?->MaHoaDonDatSan ?? $ds->MaHoaDonDatSan ?? '';
            $chiTietVe[] = [
                'ma_ve'          => $maVe,
                'ma_hoa_don'     => $maHD,
                'ten_cum_san'    => $tenCS,
                'ten_san'        => $ds->sanBong?->TenSan ?? 'N/A',
                'khach_hang'     => $ds->nguoiDung?->HoTen ?? ($ds->TenNguoiDat ?: 'Khách vãng lai'),
                'ngay_da'        => Carbon::parse($ds->NgayDa)->format('d/m/Y'),
                'khung_gio'      => $ds->khungGio ? (substr($ds->khungGio->GioBatDau, 0, 5) . ' - ' . substr($ds->khungGio->GioKetThuc, 0, 5)) : '',
                'trang_thai'     => $ds->TrangThai,
                'thuc_thu'       => $thucThu,
                'nhan_vien_chot' => $ds->nhanVienXuLy?->HoTen ?? '--',
            ];
        }

        // Tên cơ sở hiển thị trên tiêu đề báo cáo
        $tenCoSoHienThi = 'Toàn hệ thống DN Football';
        if ($idCumSan !== 'all') {
            $csObj = \App\Models\CumSan::find($idCumSan);
            $tenCoSoHienThi = $csObj ? $csObj->TenCumSan : ('Cụm sân #' . $idCumSan);
        }

        // Sắp xếp cụm sân theo doanh thu giảm dần
        usort($clusterBuckets, fn($a, $b) => $b['tong_thu'] <=> $a['tong_thu']);

        return response()->json([
            'success' => true,
            'data'    => [
                'meta' => [
                    'ten_co_so'   => $tenCoSoHienThi,
                    'la_toan_he'  => ($idCumSan === 'all'),
                    'ky_thong_ke' => $kyLabel,
                    'nguoi_xuat'  => $userDangNhap->HoTen,
                    'vai_tro'     => $userDangNhap->VaiTro,
                    'ngay_xuat'   => now()->format('H:i - d/m/Y'),
                ],
                'summary' => [
                    'tong_doanh_thu'      => $tongDoanhThu,
                    'doanh_thu_hoan_thanh'=> $doanhThuHoanThanh,
                    'doanh_thu_khong_den' => $doanhThuKhongDen,
                    'tong_tran'           => $records->count(),
                    'so_hoan_thanh'       => $soHoanThanh,
                    'so_khong_den'        => $soKhongDen,
                    'so_phong_trao'       => $soPhongTrao,
                    'so_giai_dau'         => $soGiaiDau,
                ],
                'theo_thoi_gian' => array_values($timeBuckets),
                'theo_cum_san'   => array_values($clusterBuckets),
                'chi_tiet_ve'    => $chiTietVe,
            ]
        ]);
    }
}