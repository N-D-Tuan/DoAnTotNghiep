<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use App\Models\NguoiDung;
use App\Models\DatSan;
use App\Models\HoaDonDatSan;
use App\Models\GiaoDich;
use App\Models\ThongBao;

class KhachHangController extends Controller
{
    private function tinhThongKeDatSan($dsDatSan): array
    {
        $tongSoTran    = $dsDatSan->count();
        $tongHoanThanh = $dsDatSan->where('TrangThai', 'HoanThanh')->count();
        $tongBungSan   = $dsDatSan->where('TrangThai', 'KhongDen')->count();
        $tongDaCoc     = $dsDatSan->where('TrangThai', 'DaCoc')->count();
        $tongDaHuy     = $dsDatSan->where('TrangThai', 'DaHuy')->count();
        $tongDaChot    = $tongHoanThanh + $tongBungSan;
        $tyLeBung      = $tongDaChot > 0 ? round(($tongBungSan / $tongDaChot) * 100) : 0;

        $chiTieuHoanThanh = 0;
        $chiTieuKhongDen  = 0;
        $tienDangCoc      = 0;

        // Gom theo hóa đơn để phân bổ chính xác chiết khấu khuyến mãi (nếu có)
        $nhomHoaDon = $dsDatSan->groupBy(function ($item) {
            return $item->MaHoaDonDatSan ?: ('LE_' . $item->MaDatSan);
        });

        foreach ($nhomHoaDon as $items) {
            $first = $items->first();
            $hd    = $first->hoaDonDatSan ?? null;
            $km    = ($hd && $hd->MaKhuyenMai) ? ($hd->khuyenMai ?? null) : null;

            $tongGocActive = $items->whereIn('TrangThai', ['DaCoc', 'HoanThanh'])->sum(function ($d) {
                return (float) ($d->TongTien ?? 0);
            });

            $tongGiamHD = 0;
            if ($km && $tongGocActive >= (float) ($km->GiaTriHoaDonToiThieu ?? 0)) {
                if ($km->LoaiKhuyenMai === 'PhanTram') {
                    $tongGiamHD = round($tongGocActive * ((float) ($km->GiaTri ?? 0) / 100));
                    if ((float) ($km->GiaTriToiDa ?? 0) > 0 && $tongGiamHD > (float) $km->GiaTriToiDa) {
                        $tongGiamHD = (float) $km->GiaTriToiDa;
                    }
                } else {
                    $tongGiamHD = (float) ($km->GiaTri ?? 0);
                }
                $tongGiamHD = min($tongGocActive, $tongGiamHD);
            }

            foreach ($items as $ds) {
                if ($ds->TrangThai === 'HoanThanh') {
                    $donGia = (float) ($ds->TongTien ?? 0);
                    $giamPhanBo = ($tongGocActive > 0 && $tongGiamHD > 0)
                        ? round($tongGiamHD * ($donGia / $tongGocActive))
                        : 0;
                    $giaSauKM = max(0, $donGia - $giamPhanBo);
                    $vat = floor(($giaSauKM * 0.08) / 1000) * 1000;
                    $chiTieuHoanThanh += ($giaSauKM + $vat);
                } elseif ($ds->TrangThai === 'KhongDen') {
                    $chiTieuKhongDen += (float) ($ds->TienCoc ?? 0);
                } elseif ($ds->TrangThai === 'DaCoc') {
                    $tienDangCoc += (float) ($ds->TienCoc ?? 0);
                }
            }
        }

        return [
            'tong_so_tran'        => $tongSoTran,
            'tong_hoan_thanh'     => $tongHoanThanh,
            'tong_bung_san'       => $tongBungSan,
            'tong_da_coc'         => $tongDaCoc,
            'tong_da_huy'         => $tongDaHuy,
            'tong_da_chot'        => $tongDaChot,
            'ty_le_bung'          => $tyLeBung,
            'tong_chi_tieu'       => (int) round($chiTieuHoanThanh + $chiTieuKhongDen),
            'chi_tieu_hoan_thanh' => (int) round($chiTieuHoanThanh),
            'chi_tieu_khong_den'  => (int) round($chiTieuKhongDen),
            'tien_dang_coc'       => (int) round($tienDangCoc),
        ];
    }

    public function layDanhSach()
    {
        $userDangNhap = auth()->user();

        if ($userDangNhap->VaiTro === 'Admin') {
            $query = NguoiDung::with('cumSan')->where('MaNguoiDung', '!=', $userDangNhap->MaNguoiDung);
        } else {
            $query = NguoiDung::with('cumSan')->where(function ($q) use ($userDangNhap) {
                $q->where('VaiTro', 'KhachHang')
                  ->whereHas('datSans.sanBong', function ($subQ) use ($userDangNhap) {
                      $subQ->where('MaCumSan', $userDangNhap->MaCumSan);
                  });

                $q->orWhere(function ($subQ) use ($userDangNhap) {
                    $subQ->where('VaiTro', 'NhanVien')
                         ->where('MaCumSan', $userDangNhap->MaCumSan);
                });
            });
        }

        $danhSach = $query->orderBy('VaiTro')->orderBy('MaNguoiDung', 'desc')->get();

        // Tải toàn bộ đặt sân + hóa đơn/khuyến mãi bằng 1 câu query duy nhất
        $khachHangIds = $danhSach->where('VaiTro', 'KhachHang')->pluck('MaNguoiDung')->values();
        $datSanQuery = DatSan::with(['hoaDonDatSan.khuyenMai'])->whereIn('MaNguoiDung', $khachHangIds);

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            $datSanQuery->whereHas('sanBong', function ($q) use ($userDangNhap) {
                $q->where('MaCumSan', $userDangNhap->MaCumSan);
            });
        }

        $datSanGrouped = $datSanQuery->get()->groupBy('MaNguoiDung');

        $data = $danhSach->map(function ($user) use ($datSanGrouped) {
            $user->makeHidden(['SoDuVi']);

            if ($user->VaiTro !== 'KhachHang') {
                $user->tong_so_tran        = 0;
                $user->tong_hoan_thanh     = 0;
                $user->tong_bung_san       = 0;
                $user->tong_tran_da_chot   = 0;
                $user->ty_le_bung          = 0;
                $user->tong_chi_tieu       = 0;
                $user->chi_tieu_hoan_thanh = 0;
                $user->chi_tieu_khong_den  = 0;
                $user->tien_dang_coc       = 0;
                return $user;
            }

            $dsDatSan = $datSanGrouped->get($user->MaNguoiDung, collect());
            $tk = $this->tinhThongKeDatSan($dsDatSan);

            $user->tong_so_tran        = $tk['tong_so_tran'];
            $user->tong_hoan_thanh     = $tk['tong_hoan_thanh'];
            $user->tong_bung_san       = $tk['tong_bung_san'];
            $user->tong_tran_da_chot   = $tk['tong_da_chot'];
            $user->ty_le_bung          = $tk['ty_le_bung'];
            $user->tong_chi_tieu       = $tk['tong_chi_tieu'];
            $user->chi_tieu_hoan_thanh = $tk['chi_tieu_hoan_thanh'];
            $user->chi_tieu_khong_den  = $tk['chi_tieu_khong_den'];
            $user->tien_dang_coc       = $tk['tien_dang_coc'];

            return $user;
        });

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function layChiTiet($id)
    {
        $userDangNhap = auth()->user();
        $khachHang = NguoiDung::find($id);

        if (!$khachHang) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy khách hàng']);
        }

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            $daTungDatSan = DatSan::where('MaNguoiDung', $id)
                ->whereHas('sanBong', function ($q) use ($userDangNhap) {
                    $q->where('MaCumSan', $userDangNhap->MaCumSan);
                })->exists();

            if (!$daTungDatSan && $khachHang->MaCumSan !== $userDangNhap->MaCumSan) {
                return response()->json(['success' => false, 'message' => 'Bạn không có quyền xem thông tin của khách hàng này do họ chưa từng đặt sân của bạn!'], 403);
            }
        }

        $khachHang->makeHidden(['SoDuVi']);

        $queryDatSan = DatSan::with(['sanBong.cumSan', 'khungGio', 'giaiDau', 'hoaDonDatSan.khuyenMai'])
            ->where('MaNguoiDung', $id);

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            $queryDatSan->whereHas('sanBong', function ($q) use ($userDangNhap) {
                $q->where('MaCumSan', $userDangNhap->MaCumSan);
            });
        }
        $lichSuDatSan = $queryDatSan->orderBy('NgayDa', 'desc')->get();

        $queryGiaoDich = GiaoDich::where('MaNguoiDung', $id);

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            $danhSachMaHoaDon = $lichSuDatSan->pluck('MaHoaDonDatSan')->filter()->unique();
            $danhSachMaGiaoDich = HoaDonDatSan::whereIn('MaHoaDonDatSan', $danhSachMaHoaDon)
                ->whereNotNull('MaGiaoDich')
                ->pluck('MaGiaoDich');

            $queryGiaoDich->whereIn('MaGiaoDich', $danhSachMaGiaoDich);
        }

        $lichSuGiaoDich = $queryGiaoDich->orderBy('NgayTao', 'desc')->get();

        $tk = $this->tinhThongKeDatSan($lichSuDatSan);

        $thongKe = array_merge([
            'vneid'         => $khachHang->Vneid,
            'ten_ngan_hang' => $khachHang->TenNganHang,
            'stk_ngan_hang' => $khachHang->STKNganHang,
            'ten_tai_khoan' => $khachHang->TenTaiKhoan,
        ], $tk);

        return response()->json([
            'success'           => true,
            'khach_hang'        => $khachHang,
            'thong_ke'          => $thongKe,
            'lich_su_dat_san'   => $lichSuDatSan,
            'lich_su_giao_dich' => $lichSuGiaoDich
        ]);
    }

    public function thayDoiTrangThaiKhoa($id)
    {
        $userDangNhap = auth()->user();
        $khachHang = NguoiDung::find($id);

        if (!$khachHang) {
            return response()->json(['success' => false, 'message' => 'Không tìm thấy người dùng']);
        }

        // CHỐT CHẶN BẢO MẬT: Tuyệt đối không cho phép khóa Super Admin (ND001)
        if ($khachHang->MaNguoiDung === 'ND001') {
            return response()->json(['success' => false, 'message' => 'Lỗi bảo mật: Không thể khóa Super Admin tối cao!'], 403);
        }

        if ($userDangNhap->VaiTro === 'QuanLySan') {
            if ($khachHang->VaiTro === 'Admin' || $khachHang->VaiTro === 'QuanLySan') {
                return response()->json(['success' => false, 'message' => 'Lỗi phân quyền: Quản lý sân không được khóa Admin hoặc Quản lý khác!'], 403);
            }
            if ($khachHang->VaiTro === 'NhanVien' && $khachHang->MaCumSan !== $userDangNhap->MaCumSan) {
                return response()->json(['success' => false, 'message' => 'Lỗi phân quyền: Bạn không thể khóa nhân viên của cơ sở khác!'], 403);
            }
        }

        $khachHang->TrangThaiKhoa = !$khachHang->TrangThaiKhoa;
        $khachHang->save();

        if ($khachHang->VaiTro === 'KhachHang') {
            $tieuDe = $khachHang->TrangThaiKhoa ? 'Tài khoản bị hạn chế' : 'Tài khoản được mở khóa';
            $noiDung = $khachHang->TrangThaiKhoa
                ? 'Tài khoản của bạn đã bị KHÓA chức năng đặt sân do vi phạm quy định (Bùng sân, hủy gấp nhiều lần...). Vui lòng liên hệ Admin để được giải quyết.'
                : 'Tài khoản của bạn đã được MỞ KHÓA chức năng đặt sân. Chúc bạn có những trải nghiệm tuyệt vời cùng DN FOOTBALL.';
        } else {
            $tieuDe = $khachHang->TrangThaiKhoa ? 'Tài khoản nội bộ bị khóa' : 'Tài khoản nội bộ được mở khóa';

            $nguoiLienHe = 'Admin';
            if ($khachHang->VaiTro === 'NhanVien') {
                $nguoiLienHe = 'Quản lý cơ sở của bạn';
            } elseif ($khachHang->VaiTro === 'QuanLySan') {
                $nguoiLienHe = 'Admin hệ thống';
            } elseif ($khachHang->VaiTro === 'Admin') {
                $nguoiLienHe = 'Admin tối cao';
            }

            $noiDung = $khachHang->TrangThaiKhoa
                ? "Tài khoản nội bộ của bạn đã bị KHÓA quyền truy cập. Bạn sẽ không thể thao tác trên hệ thống quản trị. Vui lòng liên hệ {$nguoiLienHe} để được giải quyết."
                : 'Tài khoản nội bộ của bạn đã được MỞ KHÓA. Bạn có thể tiếp tục công việc trên hệ thống.';
        }

        ThongBao::create([
            'MaNguoiDung'  => $khachHang->MaNguoiDung,
            'TieuDe'       => $tieuDe,
            'NoiDung'      => $noiDung,
            'LoaiThongBao' => 'HeThong'
        ]);

        broadcast(new \App\Events\UserDataUpdated($khachHang->MaNguoiDung))->toOthers();
        broadcast(new \App\Events\AdminDataUpdated())->toOthers();

        return response()->json([
            'success'         => true,
            'message'         => $khachHang->TrangThaiKhoa ? 'Đã khóa tài khoản thành công!' : 'Đã mở khóa tài khoản thành công!',
            'trang_thai_khoa' => $khachHang->TrangThaiKhoa
        ]);
    }
}