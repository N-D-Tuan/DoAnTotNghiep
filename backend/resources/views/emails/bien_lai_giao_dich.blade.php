<!DOCTYPE html>
<html lang="vi">
<head>
    <meta charset="UTF-8">
    <title>Biên lai giao dịch ví điện tử - DN Football</title>
</head>
<body style="margin:0; padding:24px; background:#f1f5f9; font-family:Arial, sans-serif; color:#0f172a;">
    @php
        $isNap = ($data['loai_giao_dich'] ?? '') === 'NapTien';
        $headerBg = $isNap ? '#0b5d3b' : '#1d4ed8';
        $badgeBg = $isNap ? '#dcfce7' : '#dbeafe';
        $badgeColor = $isNap ? '#15803d' : '#1d4ed8';
        $amountColor = $isNap ? '#047857' : '#dc2626';
        $sign = $isNap ? '+' : '-';
    @endphp

    <div style="max-width:600px; margin:0 auto; background:#ffffff; border-radius:14px; overflow:hidden; border:1px solid #cbd5e1;">
        <div style="background:{{ $headerBg }}; color:#ffffff; padding:22px 26px;">
            <div style="font-size:12px; letter-spacing:1.2px; opacity:0.85; text-transform:uppercase;">Hệ thống sân bóng đá DN FOOTBALL</div>
            <h2 style="margin:6px 0 0; font-size:20px;">
                {{ $isNap ? 'BIÊN LAI NẠP TIỀN VÍ ĐIỆN TỬ' : 'BIÊN LAI RÚT TIỀN VỀ NGÂN HÀNG' }}
            </h2>
        </div>

        <div style="padding:24px 26px;">
            <p style="margin:0 0 14px; font-size:14px; line-height:1.6;">
                Xin chào <strong>{{ $data['ho_ten'] }}</strong>,<br>
                Giao dịch {{ $isNap ? 'nạp tiền vào ví điện tử' : 'rút tiền từ ví điện tử' }} của bạn đã được xử lý thành công. Dưới đây là chi tiết hóa đơn giao dịch:
            </p>

            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:16px 18px; margin-bottom:18px; text-align:center;">
                <div style="font-size:12px; color:#64748b; text-transform:uppercase; font-weight:700;">Số tiền giao dịch</div>
                <div style="font-size:28px; font-weight:800; color:{{ $amountColor }}; margin:6px 0;">
                    {{ $sign }}{{ number_format($data['so_tien'], 0, ',', '.') }}đ
                </div>
                <span style="display:inline-block; background:{{ $badgeBg }}; color:{{ $badgeColor }}; font-size:12px; font-weight:700; padding:4px 12px; border-radius:999px;">
                    Giao dịch thành công
                </span>
            </div>

            <table style="width:100%; border-collapse:collapse; font-size:13.5px;">
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Mã giao dịch</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right; font-weight:700; font-family:monospace;">#{{ $data['ma_giao_dich'] }}</td>
                </tr>
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Thời gian thực hiện</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right; font-weight:600;">{{ $data['thoi_gian'] }}</td>
                </tr>
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Phương thức / Kênh</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right; font-weight:600;">{{ $data['phuong_thuc'] }}</td>
                </tr>
                @if(!$isNap && !empty($data['ngan_hang']))
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Tài khoản thụ hưởng</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right; font-weight:600;">
                        {{ $data['ngan_hang'] }} - {{ $data['so_tai_khoan'] }}<br>
                        <span style="font-size:12px; color:#475569;">{{ $data['chu_tai_khoan'] }}</span>
                    </td>
                </tr>
                @endif
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Nội dung</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right; font-weight:600;">{{ $data['noi_dung'] }}</td>
                </tr>
                <tr>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; color:#64748b;">Số dư trước giao dịch</td>
                    <td style="padding:9px 0; border-bottom:1px solid #f1f5f9; text-align:right;">{{ number_format($data['so_du_truoc'], 0, ',', '.') }}đ</td>
                </tr>
                <tr>
                    <td style="padding:10px 0; color:#0f172a; font-weight:700;">Số dư ví hiện tại</td>
                    <td style="padding:10px 0; text-align:right; font-weight:800; color:#0b5d3b; font-size:15px;">{{ number_format($data['so_du_sau'], 0, ',', '.') }}đ</td>
                </tr>
            </table>

            <div style="margin-top:20px; padding:12px 14px; background:#fffbeb; border:1px solid #fde68a; border-radius:8px; font-size:12.5px; color:#92400e; line-height:1.5;">
                Nếu bạn không thực hiện giao dịch này, vui lòng liên hệ ngay Hotline CSKH <strong>0899.244.124</strong> để được hỗ trợ kịp thời.
            </div>
        </div>

        <div style="background:#f8fafc; padding:14px 26px; text-align:center; font-size:12px; color:#64748b; border-top:1px solid #e2e8f0;">
            Email tự động từ Hệ thống đặt sân bóng đá <strong>DN FOOTBALL</strong> — TP. Đà Nẵng.
        </div>
    </div>
</body>
</html>