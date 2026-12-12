const API_BASE_URL = 'http://127.0.0.1:8000/api';

// 1. FETCH INTERCEPTOR (TỰ ĐỘNG BƠM TOKEN VÀO MỌI API)
const originalFetch = window.fetch;
window.fetch = async function(resource, config = {}) {
    if (!config.headers) config.headers = {};
    const token = sessionStorage.getItem('dn_football_token');
    if (token) {
        if (config.headers instanceof Headers) {
            config.headers.append('Authorization', `Bearer ${token}`);
        } else {
            config.headers['Authorization'] = `Bearer ${token}`;
        }
    }
    return originalFetch(resource, config);
};

let selectedOfflineSlots = [];
let currentPitchId = null;
let currentCumSanId = null;
let currentLoaiSanId = null;

let staffChartInstance = null;
let staffDashboardFilterTime = 'hom_nay';
let staffDashboardFilterFrom = '';
let staffDashboardFilterTo = '';

// 2. DOM READY
document.addEventListener('DOMContentLoaded', () => {
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));

    // Kiểm tra đăng nhập và vai trò
    if (!currentUser || currentUser.VaiTro !== 'NhanVien') {
        sessionStorage.clear();
        window.location.href = 'login.html';
        return;
    }

    // Hiển thị tên
    const nameEl = document.getElementById('nhanvien-name');
    if (nameEl) nameEl.textContent = currentUser.HoTen;

    loadNotifications();

    // Đăng xuất
    const logoutBtn = document.querySelector('.logout-link');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            await logoutNhanVien();
        });
    }

    // ==========================================
    // 3. KẾT NỐI WEBSOCKET ĐỂ TEST CHỨC NĂNG KHÓA
    // ==========================================
    const REVERB_APP_KEY = '32o5b6sskjqfuf7qnqtd'; 
    window.Echo = new Echo({
        broadcaster: 'reverb',
        key: REVERB_APP_KEY,
        wsHost: '127.0.0.1',
        wsPort: 8080,
        forceTLS: false,
        disableStats: true,
        authorizer: (channel, options) => {
            return {
                authorize: (socketId, callback) => {
                    fetch(`${API_BASE_URL.replace('/api', '')}/broadcasting/auth`, {
                        method: 'POST',
                        headers: { 
                            'Content-Type': 'application/json', 
                            'Accept': 'application/json', 
                            'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` 
                        },
                        body: JSON.stringify({ socket_id: socketId, channel_name: channel.name })
                    })
                    .then(response => response.json())
                    .then(data => callback(false, data))
                    .catch(error => callback(true, error));
                }
            };
        }
    });

    window.Echo.channel('system-updates')
        .listen('SystemDataUpdated', async (e) => {
            console.log('⚡ Hệ thống có người vừa đặt sân (Staff View)...');
            
            // 1. CẬP NHẬT REALTIME LỊCH ĐẶT SÂN
            // CHỈ cập nhật nếu Nhân viên đang đứng ở trang xem Lưới lịch (Màn hình Thu Ngân)
            // Biến currentPitchId sẽ được định nghĩa sau khi bạn làm chức năng render lịch
            if (typeof currentPitchId !== 'undefined' && currentPitchId !== null && document.querySelector('.schedule-table')) {
                try {
                    // Fetch lại dữ liệu mới nhất của sân hiện tại
                    const dsRes = await fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${currentPitchId}&_t=${new Date().getTime()}`);
                    const bookedSlots = (await dsRes.json()).data || [];

                    // 1. Nhả tất cả các ô đang xám (Đã đặt) thành màu xanh (Trống)
                    document.querySelectorAll('.schedule-table .slot.booked').forEach(el => {
                        if (el.textContent.trim().includes('Đã đặt')) {
                            el.classList.remove('booked');
                            el.classList.add('available');
                            el.innerHTML = STAFF_SLOT_LABELS.available;
                            
                            // Khôi phục sự kiện click cho phép Nhân viên chọn
                            const slotIdData = el.getAttribute('data-slot-data');
                            if (slotIdData) el.setAttribute('onclick', `toggleOfflineSlot(this, ${slotIdData})`);
                        }
                    });

                    // 2. Quét mảng bookedSlots từ CSDL để tô xám những ô thực sự đã bị đặt
                    bookedSlots.forEach(booked => {
                        // Tạo ID chuẩn: pitchId-NgayDa-kgId
                        const targetSlotId = `${currentPitchId}-${booked.NgayDa}-${booked.ID_KhungGio}`;
                        const slotEl = document.querySelector(`.schedule-table .slot[data-slot-id="${targetSlotId}"]`);
                        
                        if (slotEl && !slotEl.classList.contains('booked')) {
                            slotEl.classList.remove('available', 'selected');
                            slotEl.classList.add('booked');
                            slotEl.innerHTML = STAFF_SLOT_LABELS.booked;
                            slotEl.removeAttribute('onclick');

                            // 3. Nếu xui xẻo Nhân viên đang chọn đúng ô mà khách vừa đặt online -> Rút ô đó khỏi giỏ hàng
                            if (typeof selectedOfflineSlots !== 'undefined') {
                                const existingIndex = selectedOfflineSlots.findIndex(s => s.id === targetSlotId);
                                if (existingIndex > -1) {
                                    selectedOfflineSlots.splice(existingIndex, 1);
                                    
                                    // Cập nhật lại thanh giỏ hàng nổi
                                    if (typeof updateOfflineCartUI === 'function') updateOfflineCartUI(); 
                                    
                                    // Nếu đang mở Modal đặt hộ thì vẽ lại danh sách
                                    const modal = document.getElementById('offline-booking-modal');
                                    if (modal && modal.style.display === 'flex') {
                                        if (selectedOfflineSlots.length > 0) {
                                            if (typeof openOfflineCartModal === 'function') openOfflineCartModal();
                                        } else {
                                            if (typeof closeOfflineModal === 'function') closeOfflineModal();
                                        }
                                    }
                                }
                            }
                        }
                    });
                } catch(err) { 
                    console.error("Lỗi cập nhật ngầm lịch Nhân viên:", err); 
                }
            }

            // 3. CẬP NHẬT REALTIME THỐNG KÊ NHÂN VIÊN
            if (document.getElementById('staff-stat-sotran')) {
                const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
                if(currentUser && currentUser.ID_CumSan) {
                    updateStaffDailyStats(currentUser.ID_CumSan);
                    updateStaffDashboardStats(); // Cập nhật luôn Biểu đồ ở dưới
                }
            }

            // 4. CẬP NHẬT REALTIME LỊCH NHÂN VIÊN
            const currentTabStaff = document.getElementById('staff-cal-current');
            const nextTabStaff = document.getElementById('staff-cal-next');

            // Nếu Nhân viên đang đứng ở Tab "Lịch Tuần Này" (Xem lịch sửa đột xuất)
            if (currentTabStaff && currentTabStaff.style.display !== 'none') {
                loadStaffCalendarData(0, 'grid-staff-current-week');
            }

            // Nếu Nhân viên đang đứng ở Tab "Đăng Ký Tuần Sau" (Quản lý vừa chốt lịch)
            if (nextTabStaff && nextTabStaff.style.display !== 'none') {
                // Tương tự, nếu nhân viên đang có các thao tác chọn/bỏ ca chưa bấm "Gửi" thì không load lại
                if (typeof pendingStaffShifts !== 'undefined' && pendingStaffShifts.length === 0) {
                    loadStaffCalendarData(1, 'grid-staff-next-week');
                }
            }

            // 5. CẬP NHẬT REALTIME QUẢN LÝ ĐẶT SÂN (CHỐT SÂN) CỦA NHÂN VIÊN
            // Nếu Nhân viên đang đứng ở màn hình Quản lý đặt sân -> Tự động tải lại dữ liệu bảng ngầm mà không load lại trang
            if (document.getElementById('staff-datsan-table-body')) {
                loadStaffDanhSachDatSan();
            }

            // 7. CẬP NHẬT REALTIME ĐIỂM ĐÁNH GIÁ CƠ SỞ & MODAL ĐÁNH GIÁ CỦA NHÂN VIÊN
            const currentUserStaff = JSON.parse(sessionStorage.getItem('dn_football_user'));
            if (currentUserStaff && currentUserStaff.ID_CumSan) {
                syncStaffClusterRatingRealtime(currentUserStaff.ID_CumSan);
            }

            // 8. CẬP NHẬT REALTIME MODAL DỜI LỊCH ĐẶT SÂN (NẾU NHÂN VIÊN ĐANG MỞ)
            if (typeof refreshAdminRescheduleSlotsRealtime === 'function') {
                refreshAdminRescheduleSlotsRealtime();
            }
        });

    // Lắng nghe kênh CÁ NHÂN của chính nhân viên này
    window.Echo.private(`user.${currentUser.ID}`)
        .listen('.UserDataUpdated', async (e) => {
            console.log('⚡ Nhận được thông báo cá nhân!');
            
            await loadNotifications();

            // Tự động mở khóa lưới lịch tuần sau nếu Quản lý vừa cấp quyền khẩn cấp
            const nextTabStaff = document.getElementById('staff-cal-next');
            if (nextTabStaff && nextTabStaff.style.display !== 'none' && pendingStaffShifts.length === 0) {
                loadStaffCalendarData(1, 'grid-staff-next-week');
            }

            try {
                // Fetch thông báo mới nhất để kiểm tra nội dung
                const res = await fetch(`${API_BASE_URL}/thong-bao`);
                if (res.ok) {
                    const data = await res.json();
                    const list = data.data || [];
                    if (list.length > 0) {
                        const latestNotif = list[0]; 
                        
                        // Kiểm tra từ khóa "bị khóa"
                        const isLocked = latestNotif.TieuDe.toLowerCase().includes('bị khóa') || 
                                         latestNotif.NoiDung.toLowerCase().includes('bị khóa');
                        
                        if (isLocked) {
                            showSystemModal(latestNotif.TieuDe, latestNotif.NoiDung, 'error');
                            
                            // Đếm ngược 4 giây rồi tự động đá văng ra màn hình đăng nhập
                            setTimeout(() => {
                                sessionStorage.clear();
                                window.location.href = 'login.html';
                            }, 4000);
                        }
                    }
                }
            } catch (err) {
                console.error('Lỗi khi kiểm tra thông báo bị khóa', err);
            }
        });

    renderManHinhThuNgan();
});

async function logoutNhanVien() {
    try {
        await fetch(`${API_BASE_URL}/dang-xuat`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' }
        });
    } catch (error) {
        console.error('Lỗi đăng xuất:', error);
    } finally {
        sessionStorage.clear();
        window.location.href = 'index.html';
    }
}

// Hàm Modal y hệt Admin
function showSystemModal(title, message, type = 'success') {
    let modal = document.getElementById('system-alert-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'system-alert-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 100000; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }

    const iconHtml = type === 'success' 
        ? '<i class="fa-solid fa-circle-check" style="color: #10b981; font-size: 3.5rem;"></i>' 
        : '<i class="fa-solid fa-circle-xmark" style="color: #ef4444; font-size: 3.5rem;"></i>';
    const btnColor = type === 'success' ? '#10b981' : '#ef4444';

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 350px; text-align: center; padding: 30px 20px; border-radius: 16px;">
            <div style="margin-bottom: 15px;">${iconHtml}</div>
            <h3 style="margin-bottom: 10px; font-size: 1.3rem; color: var(--text-dark);">${title}</h3>
            <p style="color: var(--text-muted); margin-bottom: 25px; line-height: 1.5; font-size: 0.95rem;">${message}</p>
            <button onclick="document.getElementById('system-alert-modal').style.display='none'" style="background: ${btnColor}; color: white; border: none; padding: 10px 30px; border-radius: 8px; font-weight: 600; cursor: pointer; transition: 0.2s; width: 100%;">Đóng</button>
        </div>
    `;
    modal.style.display = 'flex';

    if (type === 'success') {
        if (modal.hideTimeout) clearTimeout(modal.hideTimeout);
        
        modal.hideTimeout = setTimeout(() => {
            if (modal.style.display === 'flex') {
                modal.style.display = 'none';
            }
        }, 2000);
    }
}

// ======================================================
// MODULE: THÔNG BÁO (NOTIFICATIONS)
// ======================================================

// Đóng dropdown khi click ra ngoài màn hình
document.addEventListener('click', () => {
    const notifDropdown = document.getElementById('notif-dropdown');
    if (notifDropdown) notifDropdown.style.display = 'none';
});

// 1. Tải danh sách thông báo từ API
async function loadNotifications() {
    try {
        const res = await fetch(`${API_BASE_URL}/thong-bao`);
        if (!res.ok) return;
        
        const data = await res.json();
        const list = data.data || [];
        
        const badge = document.getElementById('notif-badge');
        const listContainer = document.getElementById('notif-list');
        
        // Đếm số lượng chưa đọc
        const unreadCount = list.filter(item => item.DaDoc === 0).length;
        
        // Cập nhật huy hiệu (chuông đỏ)
        if (unreadCount > 0) {
            badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
            badge.style.display = 'flex';
        } else {
            badge.style.display = 'none';
        }
        
        // Render danh sách
        if (list.length === 0) {
            listContainer.innerHTML = `<div style="padding: 40px 20px; text-align: center; color: var(--text-muted);"><i class="fa-regular fa-bell-slash" style="font-size: 2.5rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>Bạn chưa có thông báo nào.</div>`;
            return;
        }
        
        let html = '';
        list.forEach(item => {
            const isUnread = item.DaDoc === 0;
            const bgClass = isUnread ? 'background-color: #f0fdf4;' : 'background-color: #ffffff;'; 
            const textClass = isUnread ? 'color: var(--text-dark); font-weight: 600;' : 'color: var(--text-muted);';
            
            // Xử lý Icon theo LoaiThongBao
            let icon = 'fa-bell';
            let iconColor = '#64748b';
            let bgIcon = '#f1f5f9';
            
            if(item.LoaiThongBao === 'ViTien') { icon = 'fa-wallet'; iconColor = '#047857'; bgIcon = '#d1fae5'; }
            if(item.LoaiThongBao === 'DatSan') { icon = 'fa-calendar-check'; iconColor = '#b45309'; bgIcon = '#fef3c7'; }
            if(item.LoaiThongBao === 'GiaiDau') { icon = 'fa-trophy'; iconColor = '#4338ca'; bgIcon = '#e0e7ff'; }
            if(item.LoaiThongBao === 'HeThong') { icon = 'fa-circle-exclamation'; iconColor = '#b91c1c'; bgIcon = '#fee2e2'; }
            if(item.LoaiThongBao === 'ThoiTiet') { icon = 'fa-cloud-rain'; iconColor = '#0369a1'; bgIcon = '#e0f2fe'; }

            // Format ngày giờ an toàn
            const d = new Date(item.NgayTao);
            const pad = n => n < 10 ? '0' + n : n;
            const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())} - ${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;

            html += `
                <div onclick="markAsRead('${item.ID}', this)" style="${bgClass} padding: 12px 16px; border-bottom: 1px solid #f1f5f9; display: flex; gap: 12px; transition: 0.2s;">
                    <div style="width: 40px; height: 40px; border-radius: 50%; background: ${bgIcon}; color: ${iconColor}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 1.1rem;">
                        <i class="fa-solid ${icon}"></i>
                    </div>
                    <div>
                        <div class="notif-title" style="${textClass} font-size: 0.95rem; margin-bottom: 4px; line-height: 1.3;">${item.TieuDe}</div>
                        <div style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 6px; line-height: 1.4;">${item.NoiDung}</div>
                        <div style="color: #94a3b8; font-size: 0.75rem;"><i class="fa-regular fa-clock"></i> ${timeStr}</div>
                    </div>
                </div>
            `;
        });
        listContainer.innerHTML = html;
        
    } catch (e) {
        console.error('Lỗi load thông báo:', e);
    }
}

// 2. API Cập nhật trạng thái "Đã đọc tất cả"
async function markAllAsRead() {
    try {
        await fetch(`${API_BASE_URL}/thong-bao/doc-tat-ca`, { 
            method: 'PUT'
        });
        
        // Ẩn huy hiệu chuông ngay lập tức trên UI để tạo cảm giác mượt mà
        document.getElementById('notif-badge').style.display = 'none';

        const titleEl = document.querySelectorAll('.notif-title');
            if (titleEl) {
                titleEl.forEach(el => {
                    el.style.color = 'var(--text-muted)';
                    el.style.fontWeight = 'normal';
                });
            }
        
        // Chuyển toàn bộ nền xanh thành trắng
        const notifItems = document.querySelectorAll('#notif-list > div');
        notifItems.forEach(el => {
            el.style.backgroundColor = '#ffffff';
        });
        
    } catch (e) {
        console.error('Lỗi cập nhật đã đọc', e);
    }
}

// 3. Xử lý logic Click mở/đóng Chuông
function toggleNotificationDropdown(e) {
    e.stopPropagation();
    const dropdown = document.getElementById('notif-dropdown');

    // Kiểm tra xem dropdown thông báo đang đóng hay mở
    const isOpening = dropdown.style.display === 'none' || dropdown.style.display === '';
    
    if (isOpening) {
        dropdown.style.display = 'block';
    } else {
        dropdown.style.display = 'none';
    }
}

// 4. Đổi trạng thái 1 thông báo sang đã đọc khi người dùng click vào nó
async function markAsRead(id, element) {
    try {
        const res = await fetch(`${API_BASE_URL}/thong-bao/${id}/doc`, {
            method: 'PUT'
        });
        
        if (res.ok) {
            // Đổi giao diện trực tiếp tại dòng vừa click (mất nền xanh, chuyển chữ sang màu nhạt)
            element.style.backgroundColor = '#ffffff';
            const titleEl = element.querySelector('.notif-title');
            if (titleEl) {
                titleEl.style.color = 'var(--text-muted)';
                titleEl.style.fontWeight = 'normal';
            }
            // Gọi lại loadNotifications để cập nhật lại số lượng badge đỏ trên Header
            loadNotifications();
        }
    } catch (e) {
        console.error('Lỗi cập nhật trạng thái thông báo:', e);
    }
}

// ======================================================
// MODULE: TRANG CÁ NHÂN NHÂN VIÊN
// ======================================================

function renderStaffProfile() {
    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    if (!user) return;

    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const profileLink = Array.from(document.querySelectorAll('.sidebar-nav a')).find(a => a.textContent.includes('TRANG CÁ NHÂN'));
    if (profileLink) profileLink.classList.add('active');

    const isMissingBank = !user.TenNganHang || !user.STKNganHang || !user.TenTaiKhoan;
    const bankStr = !isMissingBank
        ? `${user.TenNganHang} - ${user.STKNganHang} (${user.TenTaiKhoan})`
        : '<span style="color: #d97706; font-weight: 600;"><i class="fa-solid fa-circle-exclamation"></i> Chưa cập nhật đầy đủ</span>';

    const bankWarningBanner = isMissingBank ? `
        <div style="background: #fffbeb; border: 1px solid #fde68a; border-left: 5px solid #f59e0b; border-radius: 12px; padding: 16px 20px; margin-bottom: 22px; display: flex; justify-content: space-between; align-items: center; gap: 15px; flex-wrap: wrap; box-shadow: 0 2px 8px rgba(245, 158, 11, 0.1);">
            <div style="display: flex; align-items: center; gap: 14px;">
                <div style="width: 42px; height: 42px; border-radius: 50%; background: #fef3c7; color: #d97706; display: flex; align-items: center; justify-content: center; font-size: 1.25rem; flex-shrink: 0;">
                    <i class="fa-solid fa-triangle-exclamation"></i>
                </div>
                <div>
                    <div style="font-weight: 700; color: #92400e; font-size: 0.98rem; margin-bottom: 2px;">Chưa cập nhật đầy đủ thông tin tài khoản ngân hàng!</div>
                    <div style="color: #b45309; font-size: 0.86rem;">Vui lòng bổ sung Tên ngân hàng, Số tài khoản và Tên chủ tài khoản để Quản lý chuyển khoản lương hàng tháng cho bạn.</div>
                </div>
            </div>
            <button class="btn-primary" style="background: #f59e0b; border-color: #f59e0b; color: #fff; padding: 8px 16px; font-size: 0.86rem; white-space: nowrap;" onclick="openProfileModal()">
                <i class="fa-solid fa-pen-to-square"></i> Bổ sung ngay
            </button>
        </div>
    ` : '';

    const contentArea = document.querySelector('.admin-content');
    contentArea.innerHTML = `
        <div class="page-header staff-hero-header">
            <div>
                <div class="staff-hero-badge"><i class="fa-solid fa-id-badge"></i> Hồ sơ nhân sự</div>
                <h1 class="page-title">Trang cá nhân</h1>
                <p class="text-muted">Quản lý thông tin liên hệ và tài khoản ngân hàng nhận lương của bạn</p>
            </div>
            <div style="background: #ffffff; border: 1px solid #cbd5e1; color: #0f172a; padding: 8px 16px; border-radius: 10px; font-size: 0.88rem; font-weight: 700; font-family: monospace; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                <i class="fa-solid fa-fingerprint" style="color: var(--primary); margin-right: 6px;"></i>Mã NV: #${user.MaNguoiDung || user.ID}
            </div>
        </div>

        ${bankWarningBanner}
        
        <div class="profile-card" style="border-radius: 16px; border: 1px solid #e2e8f0; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.03);">
            <div class="profile-avatar-large" style="background: linear-gradient(135deg, #059669 0%, #10b981 100%); color: #fff; box-shadow: 0 4px 10px rgba(16, 185, 129, 0.25);"><i class="fa-solid fa-user-tie"></i></div>
            <div>
                <h3 style="margin-bottom: 6px; font-size: 1.25rem; color: #0f172a;">${user.HoTen || 'Chưa cập nhật'}</h3>
                <span style="display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: 0.82rem; color: #0369a1; background: #e0f2fe; border: 1px solid #bae6fd; padding: 4px 12px; border-radius: 999px;">
                    <i class="fa-solid fa-user-gear"></i> Nhân viên cơ sở
                </span>
            </div>
        </div>

        <div class="profile-section-title">Thông tin cá nhân</div>
        <div class="profile-card">
            <div class="profile-details">
                <div class="detail-item">
                    <label>Họ và tên</label>
                    <div>${user.HoTen || 'Chưa cập nhật'}</div>
                </div>
                <div class="detail-item">
                    <label>Số điện thoại</label>
                    <div>${user.SoDienThoai || 'Chưa cập nhật'}</div>
                </div>
                <div class="detail-item">
                    <label>Email</label>
                    <div>${user.Email || 'Chưa cập nhật'}</div>
                </div>
                <div class="detail-item">
                    <label>Số định danh VNeID</label>
                    <div>${user.Vneid || 'Chưa cập nhật'}</div>
                </div>
                <div class="detail-item">
                    <label>Tài khoản ngân hàng nhận lương</label>
                    <div>${bankStr}</div>
                </div>
                <div class="text-right">
                    <button class="btn-outline-sm" onclick="openProfileModal()">Chỉnh sửa</button>
                </div>
            </div>
        </div>
    `;
}

function showProfileAlert(message, isSuccess) {
    const alertBox = document.getElementById('profile-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';
    setTimeout(() => alertBox.style.display = 'none', 2000);
}

function openProfileModal() {
    document.getElementById('profile-alert').style.display = 'none';
    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    
    document.getElementById('prof-hoten').value = user.HoTen || '';
    document.getElementById('prof-sdt').value = user.SoDienThoai || '';
    document.getElementById('prof-email').value = user.Email || '';
    if (document.getElementById('prof-vneid')) document.getElementById('prof-vneid').value = user.Vneid || '';
    if (document.getElementById('prof-bank-name')) document.getElementById('prof-bank-name').value = user.TenNganHang || '';
    if (document.getElementById('prof-bank-stk')) document.getElementById('prof-bank-stk').value = user.STKNganHang || '';
    if (document.getElementById('prof-bank-owner')) document.getElementById('prof-bank-owner').value = user.TenTaiKhoan || '';
    
    document.getElementById('btn-save-profile').disabled = true;
    document.getElementById('btn-save-profile').classList.add('btn-disabled');
    document.getElementById('profile-modal').style.display = 'flex';
}

function closeProfileModal() { document.getElementById('profile-modal').style.display = 'none'; }

['prof-hoten', 'prof-sdt', 'prof-email', 'prof-vneid', 'prof-bank-name', 'prof-bank-stk', 'prof-bank-owner'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
        updateCustomerBankWarningUI();
        const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
        const isChanged = 
            document.getElementById('prof-hoten').value !== (user.HoTen || '') ||
            document.getElementById('prof-sdt').value !== (user.SoDienThoai || '') ||
            document.getElementById('prof-email').value !== (user.Email || '') ||
            (document.getElementById('prof-vneid') && document.getElementById('prof-vneid').value !== (user.Vneid || '')) ||
            (document.getElementById('prof-bank-name') && document.getElementById('prof-bank-name').value !== (user.TenNganHang || '')) ||
            (document.getElementById('prof-bank-stk') && document.getElementById('prof-bank-stk').value !== (user.STKNganHang || '')) ||
            (document.getElementById('prof-bank-owner') && document.getElementById('prof-bank-owner').value !== (user.TenTaiKhoan || ''));
            
        const btnSave = document.getElementById('btn-save-profile');
        if (isChanged) {
            btnSave.disabled = false;
            btnSave.classList.remove('btn-disabled');
        } else {
            btnSave.disabled = true;
            btnSave.classList.add('btn-disabled');
        }
    });
});

async function saveStaffProfile() {
    const btnSave = document.getElementById('btn-save-profile');
    btnSave.disabled = true;
    btnSave.textContent = 'Đang lưu...';

    const payload = {
        ho_ten: document.getElementById('prof-hoten').value,
        so_dien_thoai: document.getElementById('prof-sdt').value,
        email: document.getElementById('prof-email').value,
        vneid: document.getElementById('prof-vneid')?.value.trim() || null,
        ten_ngan_hang: document.getElementById('prof-bank-name')?.value.trim() || null,
        stk_ngan_hang: document.getElementById('prof-bank-stk')?.value.trim() || null,
        ten_tai_khoan: document.getElementById('prof-bank-owner')?.value.trim().toUpperCase() || null
    };

    try {
        const response = await fetch(`${API_BASE_URL}/cap-nhat-profile`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!response.ok) {
            showProfileAlert(data.message || 'Lỗi cập nhật!', false);
            btnSave.disabled = false; btnSave.textContent = 'Lưu thay đổi';
            return;
        }

        sessionStorage.setItem('dn_football_user', JSON.stringify(data.user));
        document.getElementById('nhanvien-name').textContent = data.user.HoTen; 
        showProfileAlert('Thành công!', true);

        setTimeout(() => {
            closeProfileModal();
            renderStaffProfile(); 
            btnSave.textContent = 'Lưu thay đổi';
        }, 1500);

    } catch (error) {
        showProfileAlert('Lỗi mạng!', false);
        btnSave.disabled = false; btnSave.textContent = 'Lưu thay đổi';
    }
}

// ======================================================
// MODULE: ĐỔI MẬT KHẨU
// ======================================================

function showPasswordAlert(message, isSuccess) {
    const alertBox = document.getElementById('password-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';

    setTimeout(() => {
        alertBox.style.display = 'none';
    }, 2500);
}

function openChangePasswordModal() {
    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    if (!user) return;

    document.getElementById('password-alert').style.display = 'none';
    
    // Giao diện đã được thiết kế lại, chỉ có 1 bước nhập Mật khẩu
    document.getElementById('old-password').value = '';
    document.getElementById('new-password').value = '';
    document.getElementById('confirm-password').value = '';
    
    document.getElementById('password-modal').style.display = 'flex';

    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const pwdMenu = Array.from(document.querySelectorAll('.sidebar-nav a')).find(a => a.textContent.includes('ĐỔI MẬT KHẨU'));
    if (pwdMenu) pwdMenu.classList.add('active');
}

function closeChangePasswordModal() { 
    document.getElementById('password-modal').style.display = 'none'; 
}

// BỎ 2 HÀM sendPasswordOTP() VÀ verifyAndChangePassword() CŨ, THAY BẰNG HÀM MỚI SAU:
async function executeChangePassword() {
    const oldPassword = document.getElementById('old-password').value;
    const newPassword = document.getElementById('new-password').value;
    const confirmPassword = document.getElementById('confirm-password').value;
    const btn = document.getElementById('btn-confirm-pwd');

    if (!oldPassword || !newPassword || !confirmPassword) {
        return showPasswordAlert('Vui lòng nhập đầy đủ các trường', false);
    }
    if (newPassword.length < 6) {
        return showPasswordAlert('Mật khẩu mới tối thiểu 6 ký tự', false);
    }
    if (newPassword === oldPassword) {
        return showPasswordAlert('Mật khẩu mới không được trùng với mật khẩu hiện tại!', false);
    }
    if (newPassword !== confirmPassword) {
        return showPasswordAlert('Xác nhận mật khẩu không khớp', false);
    }

    btn.disabled = true; 
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';

    try {
        const response = await fetch(`${API_BASE_URL}/doi-mat-khau`, {
            method: 'POST',
            headers: { 
                'Accept': 'application/json', 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}`
            },
            body: JSON.stringify({ 
                mat_khau_cu: oldPassword, 
                mat_khau_moi: newPassword,
                xac_nhan_mat_khau: confirmPassword
            })
        });
        
        const data = await response.json();

        if (!response.ok || !data.success) {
            let errorMsg = data.message || 'Mật khẩu hiện tại không đúng';
            if (data.errors) errorMsg = Object.values(data.errors)[0][0]; // Lấy lỗi validate đầu tiên
            
            showPasswordAlert(errorMsg, false);
            btn.disabled = false; 
            btn.innerHTML = 'Xác nhận đổi mật khẩu';
            return;
        }

        showPasswordAlert('Đổi mật khẩu thành công!', true);
        
        setTimeout(() => {
            closeChangePasswordModal();
            btn.disabled = false; 
            btn.innerHTML = 'Xác nhận đổi mật khẩu';
        }, 2000);

    } catch (error) {
        showPasswordAlert('Lỗi kết nối máy chủ', false);
        btn.disabled = false; 
        btn.innerHTML = 'Xác nhận đổi mật khẩu';
    }
}

// ======================================================
// MODULE: MÀN HÌNH THU NGÂN
// ======================================================
async function renderManHinhThuNgan() {
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    if (!currentUser || currentUser.VaiTro !== 'NhanVien') return;
    
    staffDashboardFilterTime = 'hom_nay';

    const nowStaff = new Date();
    const pad2 = n => String(n).padStart(2, '0');
    const todayYmdStaff = `${nowStaff.getFullYear()}-${pad2(nowStaff.getMonth() + 1)}-${pad2(nowStaff.getDate())}`;
    const weekAgoStaff = new Date(nowStaff);
    weekAgoStaff.setDate(nowStaff.getDate() - 6);
    staffDashboardFilterFrom = `${weekAgoStaff.getFullYear()}-${pad2(weekAgoStaff.getMonth() + 1)}-${pad2(weekAgoStaff.getDate())}`;
    staffDashboardFilterTo = todayYmdStaff;

    // Tự động lấy ID Cụm sân của chính nhân viên này
    const cumSanId = currentUser.ID_CumSan;

    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const navLink = Array.from(document.querySelectorAll('.sidebar-nav a')).find(a => a.textContent.includes('MÀN HÌNH THU NGÂN'));
    if (navLink) navLink.classList.add('active');

    const contentArea = document.querySelector('.admin-content');
    contentArea.innerHTML = `<div style="text-align:center; padding: 50px;"><i class="fa-solid fa-spinner fa-spin text-primary" style="font-size: 2rem;"></i><br><br>Đang tải dữ liệu quầy thu ngân...</div>`;

    try {
        // 1. Lấy thông tin cơ sở + đánh giá cơ sở song song
        const [response, ratingRes] = await Promise.all([
            fetch(`${API_BASE_URL}/cum-san/${cumSanId}`),
            fetch(`${API_BASE_URL}/danh-gia?id_cum_san=${cumSanId}`)
        ]);
        const res = await response.json();
        const ratingData = await ratingRes.json();
        
        if (!res.success) {
            contentArea.innerHTML = `<div style="text-align:center; color:red; padding: 20px;">Lỗi: Không tìm thấy dữ liệu cơ sở của bạn!</div>`;
            return;
        }

        const cs = res.data;
        window.currentClusterNameStaff = cs.TenCumSan;

        // 2. Lấy danh sách các sân con thuộc cơ sở này
        const sbResponse = await fetch(`${API_BASE_URL}/san-bong?cum_san_id=${cumSanId}`);
        const sbRes = await sbResponse.json();
        const sanBongs = sbRes.data || [];
       
        // 3. Tạo Giao diện chọn sân dạng Card đẹp mắt
        let sanBongCards = '';
        if (sanBongs.length > 0) {
            sanBongs.forEach(sb => {
                let tenLoai = sb.loaiSan?.TenLoaiSan || sb.loai_san?.TenLoaiSan || 'Chưa rõ';
                let iconClass = 'fa-futbol';
                let colorTheme = '#10b981'; 
                let bgTheme = '#ecfdf5';
                
                if (tenLoai.toLowerCase().includes('5')) {
                    colorTheme = '#0284c7'; 
                    bgTheme = '#f0f9ff';
                } else if (tenLoai.toLowerCase().includes('7')) {
                    colorTheme = '#ea580c'; 
                    bgTheme = '#fff7ed';
                }

                sanBongCards += `
                    <div class="pitch-select-card" 
                        style="background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; cursor: pointer; transition: all 0.2s ease; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.02);"
                        onclick="loadStaffSchedule('${cumSanId}', '${sb.TenSan}', '${sb.ID}', '${sb.ID_LoaiSan}')"
                        onmouseover="this.style.borderColor='${colorTheme}'; this.style.boxShadow='0 4px 12px rgba(0,0,0,0.08)';"
                        onmouseout="this.style.borderColor='#e2e8f0'; this.style.boxShadow='0 2px 4px rgba(0,0,0,0.02)';">
                        
                        <div style="width: 50px; height: 50px; border-radius: 50%; background: ${bgTheme}; color: ${colorTheme}; display: flex; align-items: center; justify-content: center; font-size: 1.5rem;">
                            <i class="fa-solid ${iconClass}"></i>
                        </div>
                        <div style="font-weight: 700; color: #1e293b; font-size: 1.1rem; text-align: center;">${sb.TenSan}</div>
                        <div style="font-size: 0.85rem; color: ${colorTheme}; background: ${bgTheme}; padding: 4px 10px; border-radius: 20px; font-weight: 600;">
                            ${tenLoai}
                        </div>
                    </div>
                `;
            });
        }

        // 4. RENDER TOÀN BỘ GIAO DIỆN
        const countStarStaff = (ratingData && ratingData.success) ? Number(ratingData.tong_so || 0) : Number(cs.danh_gias_count || 0);
        const rawAvgStaff = (ratingData && ratingData.success) ? Number(ratingData.trung_binh || 0) : Number(cs.danh_gias_avg_so_sao || 0);
        const avgStarStaff = countStarStaff > 0 ? rawAvgStaff.toFixed(1) : '0.0';

        const gioMo = cs.GioMoCua ? cs.GioMoCua.substring(0, 5) : '06:00';
        const gioDong = cs.GioDongCua ? cs.GioDongCua.substring(0, 5) : '22:00';

        contentArea.innerHTML = `
            <div class="page-header staff-hero-header">
                <div>
                    <div class="staff-hero-badge"><i class="fa-solid fa-cash-register"></i> Quầy Thu Ngân Trực Tuyến</div>
                    <h1 class="page-title">${cs.TenCumSan}</h1>
                    <p class="text-muted" style="display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 4px !important;">
                        <span><i class="fa-solid fa-location-dot" style="color: var(--primary); margin-right: 5px;"></i>${cs.DiaChi || 'Đà Nẵng'}</span>
                        <span style="color: #cbd5e1;">|</span>
                        <span><i class="fa-regular fa-clock" style="color: var(--primary); margin-right: 5px;"></i>Giờ mở cửa: <strong style="color: #0f172a;">${gioMo} - ${gioDong}</strong></span>
                    </p>
                </div>
                <button type="button" onclick="openStaffClusterReviewsModal('${cumSanId}', '${cs.TenCumSan.replace(/'/g, "\\'")}')" style="background: #fffbeb; border: 1.5px solid #fcd34d; color: #b45309; padding: 10px 18px; border-radius: 12px; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 2px 8px rgba(245, 158, 11, 0.14); transition: 0.2s;" onmouseover="this.style.background='#fef3c7'" onmouseout="this.style.background='#fffbeb'">
                    <i class="fa-solid fa-star" style="color: #f59e0b; font-size: 1.05rem;"></i>
                    <span>Đánh giá cơ sở: <strong>${avgStarStaff}</strong> (${countStarStaff} đánh giá)</span>
                </button>
            </div>

            <!-- KHU VỰC THỐNG KÊ NHANH TRONG NGÀY -->
            <div class="stat-grid" style="margin-bottom: 24px;">
                <div class="staff-stat-card" style="border-left: 4px solid #3b82f6;">
                    <div>
                        <div class="stat-title" style="color: #64748b; font-weight: 600; font-size: 0.84rem; margin-bottom: 6px;">Lịch đá hôm nay</div>
                        <div id="staff-stat-sotran" class="stat-value" style="color: #0f172a; font-size: 1.65rem; font-weight: 800;">...</div>
                    </div>
                    <div class="staff-stat-icon" style="background: #eff6ff; color: #2563eb;"><i class="fa-solid fa-calendar-day"></i></div>
                </div>
                <div class="staff-stat-card" style="border-left: 4px solid #f59e0b;">
                    <div>
                        <div class="stat-title" style="color: #64748b; font-weight: 600; font-size: 0.84rem; margin-bottom: 6px;">Chờ nhận sân (Check-in)</div>
                        <div id="staff-stat-chonhan" class="stat-value" style="color: #d97706; font-size: 1.65rem; font-weight: 800;">...</div>
                    </div>
                    <div class="staff-stat-icon" style="background: #fffbeb; color: #d97706;"><i class="fa-solid fa-hourglass-half"></i></div>
                </div>
                <div class="staff-stat-card" style="border-left: 4px solid #10b981;">
                    <div>
                        <div class="stat-title" style="color: #64748b; font-weight: 600; font-size: 0.84rem; margin-bottom: 6px;">Đã hoàn thành (Ra về)</div>
                        <div id="staff-stat-hoanthanh" class="stat-value" style="color: #047857; font-size: 1.65rem; font-weight: 800;">...</div>
                    </div>
                    <div class="staff-stat-icon" style="background: #ecfdf5; color: #059669;"><i class="fa-solid fa-circle-check"></i></div>
                </div>
                <div class="staff-stat-card" style="border-left: 4px solid #8b5cf6;">
                    <div>
                        <div class="stat-title" style="color: #64748b; font-weight: 600; font-size: 0.84rem; margin-bottom: 6px;">Doanh thu hôm nay</div>
                        <div id="staff-stat-doanhthu" class="stat-value" style="color: #6d28d9; font-size: 1.55rem; font-weight: 800;">...</div>
                    </div>
                    <div class="staff-stat-icon" style="background: #f5f3ff; color: #7c3aed;"><i class="fa-solid fa-sack-dollar"></i></div>
                </div>
            </div>

            <!-- BIỂU ĐỒ DOANH THU & CHI PHÍ -->
            <div class="chart-layout" style="margin-bottom: 24px;">
                <div class="panel">
                    <div class="panel-header" style="display:flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 15px; border-bottom: 1px solid #f1f5f9; padding-bottom: 16px;">
                        <div>
                            <div style="font-size: 1.1rem; color: var(--text-dark); margin-bottom: 6px; font-weight: 700;">Biểu đồ doanh thu đặt sân</div>
                            <div style="display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap;">
                                <span id="staff-chart-total-amount" style="font-size: 1.5rem; font-weight: 800; color: #16A34A; letter-spacing: -0.5px;">Đang tải...</span>
                                <span style="font-size: 0.85rem; color: #64748b; background: #f8fafc; padding: 4px 10px; border-radius: 12px; border: 1px solid #e2e8f0;">
                                    <i class="fa-solid fa-circle-info" style="margin-right: 4px; color: #3b82f6;"></i>Doanh thu đặt sân tại cơ sở
                                </span>
                            </div>
                        </div>

                        <!-- Cụm bên phải 2 tầng: Tầng 1 cố định vị trí, Tầng 2 hiện khi chọn Tùy chọn ngày -->
                        <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px; margin-left: auto;">
                            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: nowrap;">
                                <select id="staff-chart-time-select" class="form-control" style="width: 175px; height: 38px; padding-top: 0; padding-bottom: 0; border-color: #cbd5e1; font-weight: 500;" onchange="handleStaffDashboardTimeChange(this.value)">
                                    <option style="padding-bottom: 10px;" value="hom_nay" selected>Hôm nay</option>
                                    <option value="hom_truoc">Hôm qua</option>
                                    <option value="7_ngay">7 ngày gần đây</option>
                                    <option value="30_ngay">1 tháng gần đây</option>
                                    <option value="nam">Năm nay</option>
                                    <option value="tuy_chon">Tùy chọn ngày...</option>
                                </select>
                                <button type="button" class="btn-outline-sm" style="height: 38px; padding: 0 14px; background: #eff6ff; color: #1d4ed8; border-color: #93c5fd; font-weight: 700; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; cursor: pointer;" onclick="exportRevenueStatsPDF('staff')">
                                    <i class="fa-solid fa-file-pdf"></i> Xuất thống kê
                                </button>
                            </div>

                            <div id="staff-chart-custom-range" style="display: none; align-items: center; gap: 6px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0 8px; height: 36px;">
                                <span style="font-size: 0.8rem; font-weight: 600; color: #64748b;">Từ</span>
                                <input type="date" id="staff-chart-from" value="${staffDashboardFilterFrom}" max="${todayYmdStaff}" style="border: none; outline: none; background: transparent; font-size: 0.84rem; font-weight: 700; color: #0f172a; cursor: pointer;" onchange="staffDashboardFilterFrom=this.value">
                                <span style="font-size: 0.8rem; font-weight: 600; color: #64748b;">đến</span>
                                <input type="date" id="staff-chart-to" value="${staffDashboardFilterTo}" max="${todayYmdStaff}" style="border: none; outline: none; background: transparent; font-size: 0.84rem; font-weight: 700; color: #0f172a; cursor: pointer;" onchange="staffDashboardFilterTo=this.value">
                                <button type="button" class="btn-primary" style="height: 26px; padding: 0 12px; font-size: 0.78rem; border-radius: 6px; font-weight: 700;" onclick="applyStaffDashboardCustomRange()">
                                    <i class="fa-solid fa-filter"></i> Lọc
                                </button>
                            </div>
                        </div>
                    </div>
                    <div style="padding: 15px 0;">
                        <canvas id="staffRevenueChart" height="100"></canvas>
                    </div>
                </div>
            </div>

            <!-- TIMELINE LỊCH TRÌNH GIẢI ĐẤU TẠI CƠ SỞ (DÀNH CHO NHÂN VIÊN) -->
            <div id="staff-tournament-timeline-wrapper" style="margin-bottom: 24px;"></div>
            
            <!-- KHU VỰC CHỌN SÂN -->
            <div class="panel" style="padding: 24px; border-top: 4px solid var(--primary);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <h3 style="margin: 0; font-size: 1.2rem; color: #1e293b;"><i class="fa-solid fa-map-location-dot" style="margin-right: 8px; color: var(--primary);"></i>Chọn sân để xem lịch:</h3>
                    <span style="font-size: 0.9rem; color: var(--text-muted);">Tổng cộng: <strong>${sanBongs.length}</strong> sân hoạt động</span>
                </div>
                
                <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 16px;">
                    ${sanBongCards || '<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 20px;">Cơ sở này chưa có sân con nào hoạt động.</div>'}
                </div>
            </div>
            
            <div id="staff-schedule-container" style="margin-top: 24px;"></div>
        `;
        
        if (sanBongs.length > 0) {
            loadStaffSchedule(cumSanId, sanBongs[0].TenSan, sanBongs[0].ID, sanBongs[0].ID_LoaiSan);
        }

        updateStaffDailyStats(cumSanId);
        updateStaffDashboardStats();

    } catch (error) {
        contentArea.innerHTML = `<div style="text-align:center; color:red; padding: 50px;">Lỗi tải dữ liệu cơ sở!</div>`;
    }
}

// ======================================================
// HÀM CẬP NHẬT 4 THẺ THỐNG KÊ NHANH CHO MÀN HÌNH THU NGÂN
// ======================================================
async function updateStaffDailyStats(cumSanId) {
    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
    let soTranHomNay = 0;
    let choNhanSan = 0; 
    let hoanThanh = 0;  

    try {
        const [dsResponse, tkResponse] = await Promise.all([
            fetch(`${API_BASE_URL}/admin/dat-san`),
            fetch(`${API_BASE_URL}/admin/thong-ke?id_cum_san=${cumSanId}&time_filter=hom_nay`)
        ]);
        const dsRes = await dsResponse.json();
        const tkRes = await tkResponse.json();
        
        if (dsRes.success) {
            const datSanHnay = dsRes.data.filter(item => 
                item.NgayDa === todayStr && 
                item.san_bong && 
                String(item.san_bong.MaCumSan || item.san_bong.ID_CumSan) === String(cumSanId)
            );
            
            soTranHomNay = datSanHnay.filter(i => i.TrangThai === 'DaCoc').length + datSanHnay.filter(i => i.TrangThai === 'HoanThanh').length;
            choNhanSan = datSanHnay.filter(i => i.TrangThai === 'DaCoc').length;
            hoanThanh = datSanHnay.filter(i => i.TrangThai === 'HoanThanh').length;
            
            // Lấy doanh thu thực thu hôm nay từ API thống kê (đã tính Khuyến mãi + VAT 8% trên Hóa đơn)
            const tongDoanhThu = (tkRes && tkRes.success && tkRes.data)
                ? Number(tkRes.data.doanh_thu_hom_nay || 0)
                : 0;

            const elSoTran = document.getElementById('staff-stat-sotran');
            const elChoNhan = document.getElementById('staff-stat-chonhan');
            const elHoanThanh = document.getElementById('staff-stat-hoanthanh');
            const elDoanhThu = document.getElementById('staff-stat-doanhthu');

            if (elSoTran) elSoTran.innerHTML = `${soTranHomNay} <span style="font-size: 1rem; font-weight: 500; color: #64748b;">trận</span>`;
            if (elChoNhan) elChoNhan.innerHTML = `${choNhanSan} <span style="font-size: 1rem; font-weight: 500; color: #64748b;">khách</span>`;
            if (elHoanThanh) elHoanThanh.innerHTML = `${hoanThanh} <span style="font-size: 1rem; font-weight: 500; color: #64748b;">trận</span>`;
            if (elDoanhThu) elDoanhThu.innerHTML = `${tongDoanhThu.toLocaleString('vi-VN')}đ`;
        }
    } catch(e) { 
        console.log('Lỗi tính toán thống kê thu ngân:', e); 
    }
}

// ======================================================
// HÀM VẼ BIỂU ĐỒ DOANH THU NHÂN VIÊN
// ======================================================
window.handleStaffDashboardTimeChange = function(val) {
    staffDashboardFilterTime = val;
    const rangeBox = document.getElementById('staff-chart-custom-range');
    if (rangeBox) {
        rangeBox.style.display = (val === 'tuy_chon') ? 'inline-flex' : 'none';
    }
    if (val === 'tuy_chon') {
        applyStaffDashboardCustomRange();
    } else {
        updateStaffDashboardStats();
    }
};

window.applyStaffDashboardCustomRange = function() {
    const fromVal = document.getElementById('staff-chart-from')?.value || '';
    const toVal = document.getElementById('staff-chart-to')?.value || '';

    if (!fromVal || !toVal) {
        return showSystemModal('Thiếu ngày lọc', 'Vui lòng chọn đầy đủ Từ ngày và Đến ngày!', 'error');
    }
    if (fromVal > toVal) {
        return showSystemModal('Khoảng ngày không hợp lệ', 'Ngày bắt đầu không được lớn hơn ngày kết thúc!', 'error');
    }

    staffDashboardFilterFrom = fromVal;
    staffDashboardFilterTo = toVal;
    staffDashboardFilterTime = 'tuy_chon';
    updateStaffDashboardStats();
};

async function updateStaffDashboardStats() {
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    if (!document.getElementById('staffRevenueChart')) return;

    try {
        const cumSanId = currentUser.MaCumSan || currentUser.ID_CumSan;
        const customRangeQuery = staffDashboardFilterTime === 'tuy_chon'
            ? `&tu_ngay=${encodeURIComponent(staffDashboardFilterFrom)}&den_ngay=${encodeURIComponent(staffDashboardFilterTo)}`
            : '';
        const response = await fetch(`${API_BASE_URL}/admin/thong-ke?id_cum_san=${cumSanId}&time_filter=${staffDashboardFilterTime}${customRangeQuery}`);
        const res = await response.json();

        if (!res.success) return;
        const data = res.data;

        const labels = data.chart.map(c => c.ngay);
        const revenueData = data.chart.map(c => c.doanh_thu);

        const totalRevenue = revenueData.reduce((sum, amount) => sum + Number(amount), 0);

        document.getElementById('staff-chart-total-amount').innerHTML = `
            Tổng thu: ${totalRevenue.toLocaleString('vi-VN')}đ
        `;

        const ctx = document.getElementById('staffRevenueChart').getContext('2d');
        if (staffChartInstance) {
            staffChartInstance.destroy();
        }

        const isSingleDayChart = (staffDashboardFilterTime === 'hom_nay' || staffDashboardFilterTime === 'hom_truoc' || (staffDashboardFilterTime === 'tuy_chon' && staffDashboardFilterFrom === staffDashboardFilterTo));
        const chartType = isSingleDayChart ? 'bar' : 'line';

        staffChartInstance = new Chart(ctx, {
            type: chartType,
            data: {
                labels: labels,
                datasets: [
                    {
                        label: 'Doanh thu đặt sân (VNĐ)',
                        data: revenueData,
                        borderColor: '#16A34A',
                        backgroundColor: 'rgba(22, 163, 74, 0.4)',
                        borderWidth: 2,
                        fill: true,
                        tension: 0.3,
                        borderRadius: 4
                    }
                ]
            },
            options: {
                responsive: true,
                plugins: { legend: { display: true, position: 'bottom' } },
                scales: {
                    x: { grid: { display: false } },
                    y: { 
                        beginAtZero: true, 
                        border: { display: false },
                        ticks: { callback: value => value.toLocaleString('vi-VN') + 'đ' } 
                    }
                }
            }
        });

        if (typeof initAndRenderTournamentTimeline === 'function') {
            initAndRenderTournamentTimeline('staff-tournament-timeline-wrapper', data.tournaments_timeline || []);
        }

    } catch (e) { 
        console.error('Lỗi load biểu đồ nhân viên', e); 
    }
}

// Render Lưới Lịch cho một Sân cụ thể
let staffScheduleStartDate = null;

window.changeStaffScheduleStartDate = function(newStartYmd) {
    staffScheduleStartDate = newStartYmd || null;
    loadStaffSchedule(currentCumSanId, window.currentPitchNameStaff, currentPitchId, currentLoaiSanId, staffScheduleStartDate);
};

window.shiftStaffScheduleDays = function(offsetDays) {
    const base = staffScheduleStartDate ? new Date(staffScheduleStartDate + 'T00:00:00') : new Date();
    base.setDate(base.getDate() + offsetDays);
    const pad = n => n < 10 ? '0' + n : n;
    const nextYmd = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
    changeStaffScheduleStartDate(nextYmd);
};

function getStaffWeatherSlotBadge(w) {
    if (!w) return '';
    const tooltip = `${w.kieu_thoi_tiet} | Xác suất mưa: ${w.xac_suat_mua}% | Lượng mưa: ${w.luong_mua_mm}mm | Nhiệt độ: ${w.nhiet_do}°C`;
    if (w.co_mua) {
        return `<div title="${tooltip}" style="margin-top: 4px; display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border-radius: 999px; background: #E0F2FE; border: 1px solid #7DD3FC; color: #0369A1; font-size: 0.69rem; font-weight: 700; line-height: 1.2; cursor: default;">
            <i class="fa-solid fa-cloud-rain"></i> ${w.xac_suat_mua}% &bull; ${w.nhiet_do}°C
        </div>`;
    }
    const isSunny = (w.kieu_thoi_tiet || '').toLowerCase().includes('nắng');
    const icon = isSunny
        ? '<i class="fa-solid fa-sun" style="color: #F59E0B;"></i>'
        : '<i class="fa-solid fa-cloud" style="color: #94A3B8;"></i>';
    return `<div title="${tooltip}" style="margin-top: 4px; display: inline-flex; align-items: center; gap: 3px; color: #64748B; font-size: 0.69rem; font-weight: 600; line-height: 1.2; cursor: default;">
        ${icon} ${w.nhiet_do}°C
    </div>`;
}

function isTimeSlotWithinOperatingHours(startStr, endStr, moCuaStr, dongCuaStr) {
    const toMins = (t, isEnd = false) => {
        const [h, m] = String(t || '00:00').substring(0, 5).split(':').map(Number);
        const mins = h * 60 + m;
        return (isEnd && mins === 0) ? 1440 : mins;
    };
    const s = toMins(startStr, false);
    const e = toMins(endStr, true);
    const open = toMins(moCuaStr, false);
    const close = toMins(dongCuaStr, true);
    return s >= open && e <= close && s < e;
}

const STAFF_SLOT_LABELS = {
    available: '<i class="fa-regular fa-futbol"></i><span>Còn trống</span>',
    selected:  '<i class="fa-solid fa-futbol"></i><span>Đang chọn</span>',
    booked:    '<i class="fa-solid fa-shirt"></i><span>Đã đặt</span>',
    past:      '<i class="fa-solid fa-stopwatch"></i><span>Quá giờ</span>',
    closed:    '<i class="fa-solid fa-ban"></i><span>Đóng</span>'
};

function injectStaffScheduleSlotStyles() {
    if (document.getElementById('staff-schedule-slot-v2-style')) return;
    const style = document.createElement('style');
    style.id = 'staff-schedule-slot-v2-style';
    style.innerHTML = `
        .schedule-table .slot {
            width: 100%;
            min-width: 96px;
            padding: 8px 10px;
            border-radius: 10px;
            font-size: 0.78rem;
            font-weight: 700;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            white-space: nowrap;
            transition: all 0.18s ease;
            letter-spacing: 0.1px;
        }
        .schedule-table .slot i { font-size: 0.84rem; }
        .schedule-table .slot.available {
            background: linear-gradient(180deg, #F0FDF4 0%, #DCFCE7 100%) !important;
            border: 1.5px solid #86EFAC !important;
            color: #15803D !important;
            cursor: pointer;
            box-shadow: 0 1px 2px rgba(22, 163, 74, 0.08);
        }
        .schedule-table .slot.available:hover {
            background: linear-gradient(180deg, #DCFCE7 0%, #BBF7D0 100%) !important;
            border-color: #22C55E !important;
            color: #166534 !important;
            transform: translateY(-1px);
            box-shadow: 0 4px 10px rgba(22, 163, 74, 0.16);
        }
        .schedule-table .slot.selected,
        .schedule-table .slot.available.selected,
        .schedule-table .slot.selected:hover,
        .schedule-table .slot.available.selected:hover {
            background: linear-gradient(135deg, #F97316 0%, #EA580C 100%) !important;
            border: 1.5px solid #EA580C !important;
            color: #FFFFFF !important;
            transform: translateY(-1px);
            box-shadow: 0 4px 12px rgba(234, 88, 12, 0.28);
        }
        .schedule-table .slot.booked {
            background: #FFF1F2 !important;
            border: 1.5px solid #FECDD3 !important;
            color: #BE123C !important;
            cursor: not-allowed;
        }
        .schedule-table .slot.past {
            background: #F8FAFC !important;
            border: 1.5px dashed #CBD5E1 !important;
            color: #94A3B8 !important;
            cursor: not-allowed;
        }
    `;
    document.head.appendChild(style);
}

// Render Lưới Lịch cho một Sân cụ thể
async function loadStaffSchedule(clusterId, pitchName, pitchId, loaiSanId, customStartDate = null) {
    injectStaffScheduleSlotStyles();

    currentPitchId = pitchId;
    currentCumSanId = clusterId;
    currentLoaiSanId = loaiSanId;
    window.currentPitchNameStaff = pitchName;
    staffScheduleStartDate = customStartDate;
    
    const container = document.getElementById('staff-schedule-container');
    if(!container) return;
    container.innerHTML = `<div style="text-align:center; padding: 50px;"><i class="fa-solid fa-spinner fa-spin text-primary" style="font-size: 2rem;"></i><br><br>Đang tải lịch của ${pitchName}...</div>`;

    try {
        const [gtRes, kgRes, dsRes, wtRes, csRes] = await Promise.all([
            fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${clusterId}`),
            fetch(`${API_BASE_URL}/khung-gio`),
            fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${pitchId}`),
            fetch(`${API_BASE_URL}/thoi-tiet?cum_san_id=${clusterId}`).catch(() => null),
            fetch(`${API_BASE_URL}/cum-san/${clusterId}`).catch(() => null)
        ]);

        const giaTienData = (await gtRes.json()).data || [];
        const allKhungGio = (await kgRes.json()).data || [];
        const bookedSlots = (await dsRes.json()).data || [];
        const weatherMap = (wtRes && wtRes.ok) ? ((await wtRes.json()).data || {}) : {};
        const clusterInfo = (csRes && csRes.ok) ? ((await csRes.json()).data || null) : null;

        const moCua = clusterInfo?.GioMoCua ? clusterInfo.GioMoCua.substring(0, 5) : '06:00';
        const dongCua = clusterInfo?.GioDongCua ? clusterInfo.GioDongCua.substring(0, 5) : '22:00';

        const validPrices = giaTienData.filter(gt => gt.ID_LoaiSan == loaiSanId);

        if (allKhungGio.length === 0 || validPrices.length === 0) {
            container.innerHTML = `<div class="panel" style="text-align:center; padding: 50px; color: red;">Lỗi: Quản lý chưa cấu hình Bảng giá cho loại sân này!</div>`;
            return;
        }

        let dateArray = [];
        const baseDate = customStartDate ? new Date(customStartDate + 'T00:00:00') : new Date();
        const pad = n => n < 10 ? '0' + n : n;
        const startInputVal = `${baseDate.getFullYear()}-${pad(baseDate.getMonth() + 1)}-${pad(baseDate.getDate())}`;

        for(let i = 0; i < 7; i++) {
            let d = new Date(baseDate); 
            d.setDate(baseDate.getDate() + i);
            const dow = d.getDay();
            dateArray.push({
                dayLabel: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dow],
                isWeekend: (dow === 0 || dow === 6),
                short: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
                dbFormat: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
                displayFormat: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
            });
        }

        let html = `
            <div class="panel">
                <div class="panel-header" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
                    <div><i class="fa-solid fa-calendar-days"></i> ${pitchName}</div>
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <button type="button" class="btn-outline-sm" onclick="shiftStaffScheduleDays(-7)"><i class="fa-solid fa-chevron-left"></i> 7 ngày trước</button>
                        <button type="button" class="btn-outline-sm" onclick="changeStaffScheduleStartDate(null)">Hôm nay</button>
                        <input type="date" class="form-control" style="width: 150px; height: 34px; font-weight: 600;" value="${startInputVal}" onchange="changeStaffScheduleStartDate(this.value)" title="Chọn ngày bắt đầu xem lịch">
                        <button type="button" class="btn-outline-sm" onclick="shiftStaffScheduleDays(7)">7 ngày tiếp <i class="fa-solid fa-chevron-right"></i></button>
                    </div>
                </div>

                <!-- Chú thích màu trạng thái khung giờ -->
                <div style="display: flex; align-items: center; justify-content: flex-end; gap: 10px; flex-wrap: wrap; padding: 10px 18px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; font-size: 0.78rem; font-weight: 700;">
                    <span style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: #F0FDF4; border: 1.5px solid #86EFAC; color: #15803D;">
                        <i class="fa-regular fa-futbol"></i> Còn trống
                    </span>
                    <span style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: linear-gradient(135deg, #F97316 0%, #EA580C 100%); border: 1.5px solid #EA580C; color: #FFFFFF;">
                        <i class="fa-solid fa-futbol"></i> Đang chọn
                    </span>
                    <span style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: #FFF1F2; border: 1.5px solid #FECDD3; color: #BE123C;">
                        <i class="fa-solid fa-shirt"></i> Đã đặt
                    </span>
                    <span style="display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: #F8FAFC; border: 1.5px dashed #CBD5E1; color: #94A3B8;">
                        <i class="fa-solid fa-stopwatch"></i> Quá giờ
                    </span>
                </div>

                <div style="width: 100%; max-height: 500px; overflow-y: auto; overflow-x: auto;"> 
                    <table class="schedule-table" style="margin: 0; border: none;">
                        <thead>
                            <tr>
                                <th style="width: 140px; min-width: 140px; position: sticky; top: 0; left: 0; z-index: 60;">Khung giờ</th>
                                <th style="width: 110px; min-width: 110px; position: sticky; top: 0; left: 140px; z-index: 59;">Giá tiền</th>
                                ${dateArray.map(d => `
                                    <th style="min-width: 110px; padding: 10px 8px; text-align: center; background: ${d.isWeekend ? '#fffbeb' : '#f8fafc'}; position: sticky; top: 0; z-index: 50;">
                                        <div style="font-size: 0.75rem; font-weight: 700; color: ${d.isWeekend ? '#d97706' : '#64748b'}; line-height: 1.2;">${d.dayLabel}</div>
                                        <div style="font-size: 0.9rem; font-weight: 800; color: #0f172a; margin-top: 2px;">${d.short}</div>
                                    </th>
                                `).join('')}
                            </tr>
                        </thead>
                        <tbody>
        `;

        const now = new Date();

        allKhungGio.forEach((kg) => {
            const priceInfo = validPrices.find(p => p.ID_KhungGio == kg.ID);
            const isValid = priceInfo && priceInfo.SoTien > 0 && isTimeSlotWithinOperatingHours(kg.GioBatDau, kg.GioKetThuc, moCua, dongCua);
            const displayStyle = isValid ? '' : 'display: none;';
            const priceValue = priceInfo ? priceInfo.SoTien : 0;
            const displayPrice = isValid ? `${Number(priceValue).toLocaleString('vi-VN')}đ` : '-';
            const timeStr = `${kg.GioBatDau.substring(0,5)} - ${kg.GioKetThuc.substring(0,5)}`;

            html += `
                <tr style="${displayStyle}">
                    <td style="position: sticky; left: 0; z-index: 20; background: #fff; font-weight: bold;">${timeStr}</td>
                    <td style="position: sticky; left: 140px; z-index: 19; background: #fff; color: var(--primary); font-weight: 600;">${displayPrice}</td>
            `;
                        
            dateArray.forEach((date) => {
                const isBooked = bookedSlots.some(b => b.NgayDa === date.dbFormat && b.ID_KhungGio === kg.ID);
                const [startHour, startMinute] = kg.GioBatDau.split(':');
                const [y, m, d] = date.dbFormat.split('-');
                const slotDateTime = new Date(y, m - 1, d, startHour, startMinute);
                const isPast = slotDateTime <= now; 
                
                const slotId = `${pitchId}-${date.dbFormat}-${kg.ID}`;
                const isSelected = selectedOfflineSlots.some(s => s.id === slotId);
                
                let statusClass = 'available', statusText = STAFF_SLOT_LABELS.available;
                const slotDataStr = `'${pitchId}', '${kg.ID}', '${date.dbFormat}', '${date.displayFormat}', '${timeStr}', ${priceValue}`;
                let onClickAttr = `data-slot-data="${slotDataStr}" onclick="toggleOfflineSlot(this, ${slotDataStr})"`;
                
                if (isPast) {
                    statusClass = 'past';
                    statusText = STAFF_SLOT_LABELS.past;
                    onClickAttr = '';
                } else if (!isValid) {
                    statusClass = 'past';
                    statusText = STAFF_SLOT_LABELS.closed;
                    onClickAttr = '';
                } else if (isBooked) {
                    statusClass = 'booked';
                    statusText = STAFF_SLOT_LABELS.booked;
                    onClickAttr = '';
                } else if (isSelected) {
                    statusClass = 'available selected';
                    statusText = STAFF_SLOT_LABELS.selected;
                }
                
                const hourPrefix = kg.GioBatDau.substring(0, 2);
                const weatherBadgeHtml = (!isPast && isValid)
                    ? getStaffWeatherSlotBadge(weatherMap[`${date.dbFormat}_${hourPrefix}`])
                    : '';

                html += `
                    <td style="text-align: center; vertical-align: middle; padding: 6px;">
                        <div class="slot ${statusClass}" data-slot-id="${slotId}" ${onClickAttr}>${statusText}</div>
                        ${weatherBadgeHtml}
                    </td>
                `;
            });
            html += `</tr>`;
        });
        html += `</tbody></table></div></div>`;
        container.innerHTML = html;

        updateOfflineCartUI();

    } catch (e) { 
        container.innerHTML = `<div style="text-align:center; color:red; padding: 50px;">Lỗi tải dữ liệu lịch!</div>`;
    }
}

// LOGIC GIỎ HÀNG VÀ ĐẶT SÂN
window.toggleOfflineSlot = function(element, pitchId, kgId, dateDb, dateDisplay, timeStr, price) {
    if (element.classList.contains('booked')) return;
    
    const slotId = `${pitchId}-${dateDb}-${kgId}`;
    const existingIndex = selectedOfflineSlots.findIndex(s => s.id === slotId);
    
    if (existingIndex > -1) {
        selectedOfflineSlots.splice(existingIndex, 1);
        element.classList.remove('selected'); 
        element.innerHTML = STAFF_SLOT_LABELS.available;
    } else {
        selectedOfflineSlots.push({ 
            id: slotId, 
            clusterId: currentCumSanId,
            pitchId, 
            kgId, 
            dateDb, 
            dateDisplay, 
            timeStr, 
            price,
            pitchName: window.currentPitchNameStaff,
            clusterName: window.currentClusterNameStaff
        });
        element.classList.add('selected'); 
        element.innerHTML = STAFF_SLOT_LABELS.selected;
    }
    updateOfflineCartUI();
};

function clearOfflineCart() {
    const slotsToRemove = [...selectedOfflineSlots];
    selectedOfflineSlots = [];
    slotsToRemove.forEach(slot => {
        const el = document.querySelector(`.schedule-table .slot[data-slot-id="${slot.id}"]`);
        if (el) {
            el.classList.remove('selected');
            el.innerHTML = STAFF_SLOT_LABELS.available;
        }
    });
    updateOfflineCartUI();
}

function updateOfflineCartUI() {
    const cartBar = document.getElementById('admin-floating-cart');
    if (!cartBar) return;

    if (selectedOfflineSlots.length > 0) {
        cartBar.style.display = 'block';
        document.getElementById('admin-cart-count').innerText = selectedOfflineSlots.length;
        const total = selectedOfflineSlots.reduce((sum, s) => sum + Number(s.price), 0);
        document.getElementById('admin-cart-total').innerText = total.toLocaleString('vi-VN') + 'đ';
    } else {
        cartBar.style.display = 'none';
        closeOfflineModal();
    }
}

function ensureOfflineEmailFieldExistsStaff() {
    const nameInput = document.getElementById('off-name');
    if (nameInput) {
        const nameGroup = nameInput.closest('.form-group');
        const nameLabel = nameGroup ? nameGroup.querySelector('label') : null;
        if (nameLabel && !nameLabel.innerHTML.includes('*')) {
            nameLabel.innerHTML = 'Họ và tên khách hàng <span style="color: red;">*</span>';
        }
        nameInput.placeholder = 'Nhập họ và tên khách hàng...';
    }

    if (!document.getElementById('off-email')) {
        const anchorInput = document.getElementById('off-name') || document.getElementById('off-phone');
        const anchorGroup = anchorInput ? anchorInput.closest('.form-group') : null;
        if (anchorGroup && anchorGroup.parentNode) {
            const emailGroup = document.createElement('div');
            emailGroup.className = 'form-group';
            emailGroup.innerHTML = `
                <label>Email khách hàng <span style="color: red;">*</span></label>
                <input type="email" id="off-email" class="form-control" placeholder="Nhập email nhận vé QR & OTP...">
            `;
            anchorGroup.parentNode.insertBefore(emailGroup, anchorGroup.nextSibling);
        }
    }
}

function openOfflineCartModal() {
    document.getElementById('offline-booking-alert').style.display = 'none';
    ensureOfflineEmailFieldExistsStaff();
    const listContainer = document.getElementById('offline-cart-list');
    let html = '';
    let totalAmount = 0;
    
    selectedOfflineSlots.forEach((s, index) => {
        totalAmount += Number(s.price);
        html += `
            <div class="cart-item-card">
                <div class="cart-item-info">
                    <h4 style="font-size: 0.95rem; font-weight: 700; margin-bottom: 4px; color: var(--primary);">${s.clusterName || 'Cụm sân'} - ${s.pitchName || 'Sân'}</h4>
                    <p style="margin-bottom: 2px; color: var(--text-muted); font-size: 0.85rem;">Ngày: <strong style="color: var(--text-dark);">${s.dateDisplay}</strong> | Giờ: <strong style="color: var(--text-dark);">${s.timeStr}</strong></p>
                    <p style="color: #ea580c; font-weight: 600; font-size: 0.95rem; margin-top: 2px;">${Number(s.price).toLocaleString('vi-VN')}đ</p>
                </div>
                <i class="fa-solid fa-trash-can cart-item-remove" onclick="removeSlotFromCartModal(${index})" style="font-size: 1.15rem;"></i>
            </div>
        `;
    });
    
    listContainer.innerHTML = html;

    document.getElementById('off-total-price').value = totalAmount;

    document.getElementById('off-deposit').value = Math.round(totalAmount * 0.3);
    document.getElementById('offline-booking-modal').style.display = 'flex';
}

window.removeSlotFromCartModal = function(index) {
    const removedSlot = selectedOfflineSlots[index];
    if (!removedSlot) return;
    
    selectedOfflineSlots.splice(index, 1);
    const el = document.querySelector(`.schedule-table .slot[data-slot-id="${removedSlot.id}"]`);
    if (el) {
        el.classList.remove('selected');
        el.innerHTML = STAFF_SLOT_LABELS.available;
    }
    
    updateOfflineCartUI();
    if (selectedOfflineSlots.length > 0) openOfflineCartModal(); 
};

function closeOfflineModal() { document.getElementById('offline-booking-modal').style.display = 'none'; }

async function submitOfflineBooking() {
    ensureOfflineEmailFieldExistsStaff();
    const sdt = document.getElementById('off-phone')?.value.trim() || '';
    const ten = document.getElementById('off-name')?.value.trim() || '';
    const email = document.getElementById('off-email')?.value.trim() || '';
    const tienCoc = document.getElementById('off-deposit').value;

    const tongTienSan = Number(document.getElementById('off-total-price').value);

    const alertBox = document.getElementById('offline-booking-alert');
    alertBox.style.display = 'none';

    if (!ten || !sdt || !email) {
        alertBox.textContent = "Vui lòng nhập đầy đủ Họ và tên, Số điện thoại và Email của khách hàng!";
        alertBox.className = "modal-alert error";
        alertBox.style.display = "block";
        return;
    }

    if (!/^0[0-9]{9}$/.test(sdt)) {
        alertBox.textContent = "Số điện thoại không hợp lệ (phải gồm 10 chữ số, bắt đầu bằng số 0)!";
        alertBox.className = "modal-alert error";
        alertBox.style.display = "block";
        return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        alertBox.textContent = "Địa chỉ Email không đúng định dạng!";
        alertBox.className = "modal-alert error";
        alertBox.style.display = "block";
        return;
    }

    if (Number(tienCoc) > tongTienSan) {
        alertBox.textContent = `Tiền cọc (${Number(tienCoc).toLocaleString('vi-VN')}đ) không được vượt quá tổng tiền sân (${tongTienSan.toLocaleString('vi-VN')}đ)!`;
        alertBox.className = "modal-alert error";
        alertBox.style.display = "block";
        
        // Nhấp nháy ô tiền cọc để gây chú ý
        const depositInput = document.getElementById('off-deposit');
        depositInput.style.borderColor = '#ef4444';
        depositInput.focus();
        setTimeout(() => depositInput.style.borderColor = '#cbd5e1', 2000);
        return;
    }

    const btn = document.getElementById('btn-submit-offline');
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    btn.disabled = true;

    try {
        const payload = {
            ho_ten: ten,
            sdt_khach: sdt,
            email_khach: email,
            tien_coc: tienCoc,
            slots: selectedOfflineSlots 
        };

        const response = await fetch(`${API_BASE_URL}/admin/dat-san-ho`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await response.json();

        if (response.ok && data.success) {
            // 1. Tự động chuyển các ô trên lưới sang xám "Đã đặt"
            const bookedSlotIds = selectedOfflineSlots.map(s => s.id);
            bookedSlotIds.forEach(id => {
                const el = document.querySelector(`.schedule-table .slot[data-slot-id="${id}"]`);
                if (el) {
                    el.classList.remove('selected', 'available');
                    el.classList.add('booked');
                    el.innerHTML = STAFF_SLOT_LABELS.booked;
                    el.removeAttribute('onclick');
                }
            });

            // 2. Reset giỏ hàng và ẩn thanh Floating Cart
            selectedOfflineSlots = []; 
            updateOfflineCartUI();
            document.getElementById('off-phone').value = ''; 
            document.getElementById('off-name').value = ''; 
            document.getElementById('off-email').value = '';    

            // 3. Đóng Modal ngay lập tức
            closeOfflineModal();
            btn.disabled = false;
            btn.innerHTML = 'Chốt giữ sân';

            if (data.ma_hoa_don || (data.ma_hoa_dons && data.ma_hoa_dons.length > 0)) {
                openOfflineBookingSuccessInvoiceModal(data.ma_hoa_don, data.ma_hoa_dons || []);
            } else {
                showSystemModal("Thành công", "Đã chốt giữ sân thành công!", "success");
            }
            
        } else {
            alertBox.textContent = data.message || "Lỗi xử lý!";
            alertBox.className = "modal-alert error";
            alertBox.style.display = "block";
            btn.disabled = false; btn.innerHTML = 'Chốt giữ sân';
            
            if (data.failed_slot_ids) {
                selectedOfflineSlots = selectedOfflineSlots.filter(s => !data.failed_slot_ids.includes(s.id));
                updateOfflineCartUI();
                data.failed_slot_ids.forEach(id => {
                    const el = document.querySelector(`.schedule-table .slot[data-slot-id="${id}"]`);
                    if (el) {
                        el.classList.remove('selected', 'available');
                        el.classList.add('booked');
                        el.innerHTML = STAFF_SLOT_LABELS.booked;
                        el.removeAttribute('onclick');
                    }
                });
                setTimeout(() => {
                    if (selectedOfflineSlots.length > 0) openOfflineCartModal();
                    else closeOfflineModal();
                }, 3000);
            }
        }
    } catch (e) {
        alertBox.textContent = "Mất kết nối tới máy chủ!";
        alertBox.className = "modal-alert error";
        alertBox.style.display = "block";
        btn.disabled = false; btn.innerHTML = 'Chốt giữ sân';
    }
}

function openOfflineBookingSuccessInvoiceModal(maHoaDon, maHoaDons = []) {
    let modal = document.getElementById('offline-invoice-ask-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'offline-invoice-ask-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 100000; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }

    const invoiceList = (Array.isArray(maHoaDons) && maHoaDons.length > 0)
        ? maHoaDons
        : (maHoaDon ? [maHoaDon] : []);

    const printBtnsHtml = invoiceList.map(idHD => `
        <button type="button" class="btn-primary" style="flex: 1.3; padding: 10px; background: #2563eb; border-color: #2563eb; white-space: nowrap;" onclick="document.getElementById('offline-invoice-ask-modal').style.display='none'; printAdminBookingInvoice('${idHD}');">
            <i class="fa-solid fa-print"></i> In Phiếu Cọc #${idHD}
        </button>
    `).join('');

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 440px; width: 92%; text-align: center; padding: 28px 24px; border-radius: 16px;">
            <div style="font-size: 3.4rem; color: #10b981; margin-bottom: 12px;"><i class="fa-solid fa-circle-check"></i></div>
            <h3 style="margin-bottom: 8px; font-size: 1.3rem;">Giữ sân thành công!</h3>
            <p style="color: var(--text-muted); margin-bottom: 22px; font-size: 0.93rem; line-height: 1.5;">
                Đã tạo phiếu xác nhận đặt cọc <strong>#${invoiceList.join(', #')}</strong>.<br>
                <strong style="color:#0f172a;">Bạn có muốn in Phiếu xác nhận đặt cọc cho khách không?</strong>
            </p>
            <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
                <button type="button" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('offline-invoice-ask-modal').style.display='none'">Đóng</button>
                ${printBtnsHtml}
            </div>
        </div>
    `;
    modal.style.display = 'flex';
}

// ======================================================
// MODULE: NHÂN VIÊN - QUẢN LÝ ĐẶT SÂN (KIỂM TRA CA TRỰC & ĐIỂM DANH)
// ======================================================
let staffDatSanData = [];
let staffDSPage = 1;
const staffDSItemsPerPage = 5; // Phân trang 5 Hóa đơn / 1 trang
let staffDSFilter = 'DaCoc';
let staffDSDate = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
let staffDSSearch = '';

// Trạng thái Ca trực hiện tại của Nhân viên
let staffShiftContext = {
    status: 'LOADING', // 'ACTIVE' (Đang trong ca & đã điểm danh) | 'NOT_CHECKED_IN' (Đến giờ ca nhưng chưa điểm danh) | 'ENDED' (Đã hết ca/chốt ca) | 'NO_SHIFT' (Hôm nay không có ca hoặc chưa tới giờ)
    activeShift: null, // Ca đang trực (đã điểm danh)
    pendingShift: null, // Ca sắp tới/đang diễn ra nhưng chưa bấm điểm danh
    endedShifts: [],   // Các ca đã kết thúc trong hôm nay
    allTodayShifts: [],
    viewScope: 'CURRENT_SHIFT' // 'CURRENT_SHIFT' (Chỉ xem trận của ca đang trực) | 'OTHER_SHIFTS' (Tra cứu các ca/ngày khác)
};

// Hàm chuyển chuỗi "HH:MM" thành tổng số phút trong ngày để so sánh chính xác
function timeStrToMinutesStaff(timeStr) {
    if (!timeStr) return 0;
    const parts = String(timeStr).substring(0, 5).split(':').map(Number);
    return (parts[0] || 0) * 60 + (parts[1] || 0);
}

// Hàm kiểm tra Nhân viên có đang trong ca làm việc (và đã điểm danh) hay không
async function evaluateStaffActiveShiftStatus() {
    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();

    try {
        const lichRes = await fetch(`${API_BASE_URL}/lich-lam-viec?tu_ngay=${todayStr}&den_ngay=${todayStr}&_t=${now.getTime()}`);
        const res = await lichRes.json();

        const myShifts = (res.data || []).filter(l =>
            String(l.ID_NhanVien) === String(currentUser.ID) &&
            l.TrangThaiXepLich === 'DaDuyet'
        );

        staffShiftContext.allTodayShifts = myShifts;
        staffShiftContext.activeShift = null;
        staffShiftContext.pendingShift = null;
        staffShiftContext.endedShifts = [];

        if (myShifts.length === 0) {
            staffShiftContext.status = 'NO_SHIFT';
            return staffShiftContext;
        }

        // Duyệt từng ca làm việc đã duyệt trong hôm nay
        for (const shift of myShifts) {
            const ca = shift.ca_lam_viec || shift.caLamViec;
            if (!ca) continue;

            const startMin = timeStrToMinutesStaff(ca.GioBatDau);
            const endMin = timeStrToMinutesStaff(ca.GioKetThuc);

            // Cho phép mở ca từ trước giờ bắt đầu 30 phút đến sau giờ kết thúc 30 phút (30p ân hạn chốt sổ cuối ca)
            const isWithinShiftTimeWindow = (nowMinutes >= (startMin - 30) && nowMinutes <= (endMin + 30));

            if (shift.TrangThaiDiemDanh === 'DaLam') {
                if (isWithinShiftTimeWindow) {
                    staffShiftContext.activeShift = shift;
                } else if (nowMinutes > (endMin + 30)) {
                    staffShiftContext.endedShifts.push(shift);
                } else {
                    // Đã điểm danh sớm và đang chờ vào giờ ca
                    staffShiftContext.activeShift = shift;
                }
            } else if (shift.TrangThaiDiemDanh === 'ChuaLam') {
                if (isWithinShiftTimeWindow) {
                    staffShiftContext.pendingShift = shift;
                }
            }
        }

        if (staffShiftContext.activeShift) {
            staffShiftContext.status = 'ACTIVE';
        } else if (staffShiftContext.pendingShift) {
            staffShiftContext.status = 'NOT_CHECKED_IN';
        } else if (staffShiftContext.endedShifts.length > 0) {
            staffShiftContext.status = 'ENDED';
        } else {
            staffShiftContext.status = 'NO_SHIFT';
        }
    } catch (e) {
        console.error('Lỗi kiểm tra trạng thái ca trực:', e);
        staffShiftContext.status = 'NO_SHIFT';
    }

    return staffShiftContext;
}

// Kiểm tra 1 trận đặt sân có nằm trong khung giờ của Ca đang trực hay không
function isBookingInStaffActiveShift(bookingItem, shiftObj) {
    if (!bookingItem || !shiftObj) return false;
    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);

    // Phải là trận diễn ra trong ngày hôm nay
    if (bookingItem.NgayDa !== todayStr) return false;

    const ca = shiftObj.ca_lam_viec || shiftObj.caLamViec;
    if (!ca || !bookingItem.khung_gio) return true;

    const shiftStart = timeStrToMinutesStaff(ca.GioBatDau);
    const shiftEnd = timeStrToMinutesStaff(ca.GioKetThuc);

    const matchStart = timeStrToMinutesStaff(bookingItem.khung_gio.GioBatDau);
    const matchEnd = timeStrToMinutesStaff(bookingItem.khung_gio.GioKetThuc);

    // Trận đấu có thời gian giao thoa với khung giờ của Ca làm việc (ví dụ trận bắt đầu trong khoảng từ GioBatDau đến GioKetThuc của ca)
    return (matchStart < shiftEnd && matchEnd > shiftStart);
}

async function renderStaffQuanLyDatSan(defaultStatus = 'DaCoc', defaultDate = null) {
    staffDSPage = 1;
    staffDSFilter = defaultStatus;
    staffDSSearch = '';
    staffShiftContext.viewScope = 'CURRENT_SHIFT';

    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
    staffDSDate = defaultDate !== null ? defaultDate : todayStr;

    // Active menu
    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const menuLink = Array.from(document.querySelectorAll('.sidebar-nav a')).find(a => a.textContent.includes('QUẢN LÝ ĐẶT SÂN'));
    if (menuLink) menuLink.classList.add('active');

    const contentArea = document.querySelector('.admin-content');
    contentArea.innerHTML = `
        <div style="text-align: center; padding: 60px 20px; color: var(--text-muted);">
            <i class="fa-solid fa-spinner fa-spin text-primary" style="font-size: 2.2rem; margin-bottom: 12px;"></i>
            <div>Đang kiểm tra trạng thái điểm danh và ca làm việc của bạn...</div>
        </div>
    `;

    const shiftState = await evaluateStaffActiveShiftStatus();

    // =========================================================================
    // TRƯỜNG HỢP 1: CHƯA ĐIỂM DANH / ĐÃ CHỐT CA / KHÔNG TRONG CA TRỰC -> KHÓA XEM ĐẶT SÂN
    // =========================================================================
    if (shiftState.status !== 'ACTIVE') {
        let iconClass = 'fa-user-lock';
        let iconGradient = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
        let iconShadow = 'rgba(245, 158, 11, 0.3)';
        let cardBorderColor = '#fcd34d';
        let cardBgGradient = 'linear-gradient(135deg, #fffbeb 0%, #ffffff 50%, #f0fdf4 100%)';
        let badgeBg = '#fef3c7';
        let badgeColor = '#b45309';
        let badgeBorder = '#fde68a';
        let badgeLabel = 'Ngoài giờ trực ca';
        let titleText = 'Bạn hiện không trong ca làm việc!';
        let subText = 'Theo quy định phân quyền của hệ thống, nhân viên chỉ được phép xem và xử lý danh sách đặt sân khi đang trong ca trực và đã điểm danh nhận ca.';
        let shiftStatusSummary = 'Không có ca trực hiện tại';
        let shiftStatusSub = 'Mở tự động khi vào ca';

        let primaryBtnHtml = `
            <button type="button" class="btn-primary" style="padding: 12px 24px; border-radius: 12px; font-weight: 700; font-size: 0.94rem; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 6px 16px rgba(16, 185, 129, 0.25);" onclick="renderDiemDanhNhanCa()">
                <i class="fa-solid fa-fingerprint"></i> Đi tới trang Điểm danh nhận ca
            </button>
        `;

        if (shiftState.status === 'NOT_CHECKED_IN' && shiftState.pendingShift) {
            const ca = shiftState.pendingShift.ca_lam_viec || shiftState.pendingShift.caLamViec || {};
            const timeRange = ca.GioBatDau ? `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}` : '';
            iconClass = 'fa-fingerprint';
            iconGradient = 'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)';
            iconShadow = 'rgba(234, 88, 12, 0.3)';
            cardBorderColor = '#fdba74';
            cardBgGradient = 'linear-gradient(135deg, #fff7ed 0%, #ffffff 50%, #ecfdf5 100%)';
            badgeBg = '#ffedd5';
            badgeColor = '#c2410c';
            badgeBorder = '#fed7aa';
            badgeLabel = 'Chờ điểm danh vào ca';
            titleText = `Bạn chưa điểm danh nhận ca (${ca.TenCa || 'Ca hiện tại'})!`;
            subText = `Ca trực <strong style="color:#0f172a;">${ca.TenCa || ''} (${timeRange})</strong> của bạn đã đến giờ mở ca. Vui lòng bấm điểm danh nhận ca trước khi vào xem và chốt lịch đặt sân của khách.`;
            shiftStatusSummary = `${ca.TenCa || 'Ca trực'} (${timeRange})`;
            shiftStatusSub = 'Đang chờ bạn bấm điểm danh';
        } else if (shiftState.status === 'ENDED') {
            const lastShift = shiftState.endedShifts[shiftState.endedShifts.length - 1];
            const ca = lastShift?.ca_lam_viec || lastShift?.caLamViec || {};
            const timeRange = ca.GioBatDau ? `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}` : '';
            iconClass = 'fa-lock';
            iconGradient = 'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)';
            iconShadow = 'rgba(59, 130, 246, 0.28)';
            cardBorderColor = '#93c5fd';
            cardBgGradient = 'linear-gradient(135deg, #eff6ff 0%, #ffffff 50%, #f0fdf4 100%)';
            badgeBg = '#dbeafe';
            badgeColor = '#1d4ed8';
            badgeBorder = '#bfdbfe';
            badgeLabel = 'Đã hoàn thành ca trực';
            titleText = `Ca làm việc (${ca.TenCa || ''}) đã kết thúc & chốt sổ!`;
            subText = `Thời gian trực ca <strong style="color:#0f172a;">${ca.TenCa || ''} (${timeRange})</strong> của bạn đã kết thúc. Hệ thống đã tự động đóng quyền thao tác đặt sân của ca này để bàn giao cho ca tiếp theo.`;
            shiftStatusSummary = `Đã chốt ${ca.TenCa || 'ca'}`;
            shiftStatusSub = `Khung giờ: ${timeRange}`;
            primaryBtnHtml = `
                <button type="button" class="btn-primary" style="padding: 12px 24px; border-radius: 12px; font-weight: 700; font-size: 0.94rem; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 6px 16px rgba(16, 185, 129, 0.25);" onclick="renderLichLamViecStaff()">
                    <i class="fa-solid fa-calendar-week"></i> Xem lịch làm việc của bạn
                </button>
            `;
        }

        let shiftBadgesHtml = '';
        if (shiftState.allTodayShifts.length > 0) {
            shiftBadgesHtml = `
                <div style="width: 100%; max-width: 780px; margin-bottom: 24px; background: rgba(255, 255, 255, 0.92); border: 1px solid #cbd5e1; border-radius: 14px; padding: 14px 18px; text-align: left; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.03);">
                    <div style="font-size: 0.78rem; font-weight: 800; color: #334155; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 8px;">
                        <i class="fa-regular fa-clock" style="color: var(--primary); margin-right: 5px;"></i> Danh sách ca làm việc của bạn trong hôm nay:
                    </div>
                    ${shiftState.allTodayShifts.map(s => {
                        const ca = s.ca_lam_viec || s.caLamViec || {};
                        const tStr = ca.GioBatDau ? `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}` : '';
                        const stMap = {
                            'ChuaLam': '<span style="background:#fef3c7; color:#b45309; border:1px solid #fde68a; padding:3px 10px; border-radius:99px; font-size:0.76rem; font-weight:700;">Chưa điểm danh</span>',
                            'DaLam': '<span style="background:#d1fae5; color:#047857; border:1px solid #a7f3d0; padding:3px 10px; border-radius:99px; font-size:0.76rem; font-weight:700;">Đã điểm danh</span>',
                            'VangMat': '<span style="background:#fee2e2; color:#b91c1c; border:1px solid #fecaca; padding:3px 10px; border-radius:99px; font-size:0.76rem; font-weight:700;">Vắng mặt</span>'
                        };
                        return `
                            <div style="display: flex; justify-content: space-between; align-items: center; padding: 7px 0; border-bottom: 1px dashed #e2e8f0; font-size: 0.9rem;">
                                <span><strong style="color: #0f172a;">${ca.TenCa || 'Ca trực'}</strong> <span style="color: #64748b;">(${tStr})</span></span>
                                ${stMap[s.TrangThaiDiemDanh] || ''}
                            </div>
                        `;
                    }).join('')}
                </div>
            `;
        }

        const todayFmt = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });

        contentArea.innerHTML = `
            <div class="page-header staff-hero-header">
                <div>
                    <div class="staff-hero-badge"><i class="fa-solid fa-clipboard-check"></i> Nghiệp vụ Sân Bóng</div>
                    <h1 class="page-title">Quản lý Lịch Đặt Sân</h1>
                    <p class="text-muted">Chức năng chỉ mở khi nhân viên đang trong ca làm việc và đã điểm danh nhận ca.</p>
                </div>
                <div style="background: #ffffff; border: 1px solid #cbd5e1; color: #334155; padding: 8px 16px; border-radius: 10px; font-size: 0.86rem; font-weight: 700; display: inline-flex; align-items: center; gap: 8px;">
                    <i class="fa-regular fa-calendar-check" style="color: var(--primary);"></i> ${todayFmt}
                </div>
            </div>

            <div style="min-height: calc(100vh - 250px); background: ${cardBgGradient}; border: 1.5px solid ${cardBorderColor}; border-radius: 20px; padding: 44px 32px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06); position: relative; overflow: hidden;">
                
                <!-- Vòng tròn trang trí nền -->
                <div style="position: absolute; top: -60px; right: -60px; width: 220px; height: 220px; border-radius: 50%; background: radial-gradient(circle, rgba(245, 158, 11, 0.12) 0%, rgba(245, 158, 11, 0) 70%); pointer-events: none;"></div>
                <div style="position: absolute; bottom: -70px; left: -50px; width: 250px; height: 250px; border-radius: 50%; background: radial-gradient(circle, rgba(16, 185, 129, 0.1) 0%, rgba(16, 185, 129, 0) 70%); pointer-events: none;"></div>

                <!-- Icon chính nổi bật -->
                <div style="width: 92px; height: 92px; border-radius: 26px; background: ${iconGradient}; color: #ffffff; display: flex; align-items: center; justify-content: center; font-size: 2.5rem; margin-bottom: 18px; box-shadow: 0 10px 25px ${iconShadow}; border: 4px solid #ffffff;">
                    <i class="fa-solid ${iconClass}"></i>
                </div>

                <!-- Badge trạng thái -->
                <span style="display: inline-flex; align-items: center; gap: 6px; background: ${badgeBg}; color: ${badgeColor}; border: 1px solid ${badgeBorder}; padding: 5px 14px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px;">
                    <i class="fa-solid fa-shield-halved"></i> ${badgeLabel}
                </span>

                <!-- Tiêu đề & Mô tả -->
                <h2 style="font-size: 1.55rem; font-weight: 800; color: #0f172a; margin: 0 0 8px 0;">${titleText}</h2>
                <p style="max-width: 580px; margin: 0 auto 26px; color: #475569; font-size: 0.96rem; line-height: 1.6;">
                    ${subText}
                </p>

                ${shiftBadgesHtml}

                <!-- 3 Thẻ thông tin quy định trực quan -->
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; width: 100%; max-width: 780px; margin-bottom: 28px; text-align: left;">
                    <div style="background: rgba(255, 255, 255, 0.92); border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                        <div style="font-size: 0.78rem; font-weight: 700; color: #d97706; text-transform: uppercase; margin-bottom: 4px;">
                            <i class="fa-solid fa-user-clock"></i> Trạng thái ca hôm nay
                        </div>
                        <div style="font-size: 1.02rem; font-weight: 800; color: #0f172a;">${shiftStatusSummary}</div>
                        <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">${shiftStatusSub}</div>
                    </div>

                    <div style="background: rgba(255, 255, 255, 0.92); border: 1px solid #bbf7d0; border-left: 4px solid #10b981; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                        <div style="font-size: 0.78rem; font-weight: 700; color: #059669; text-transform: uppercase; margin-bottom: 4px;">
                            <i class="fa-solid fa-fingerprint"></i> Điều kiện mở khóa
                        </div>
                        <div style="font-size: 1.02rem; font-weight: 800; color: #0f172a;">Điểm danh nhận ca</div>
                        <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">Mở trước giờ bắt đầu 30 phút</div>
                    </div>

                    <div style="background: rgba(255, 255, 255, 0.92); border: 1px solid #bae6fd; border-left: 4px solid #0284c7; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                        <div style="font-size: 0.78rem; font-weight: 700; color: #0284c7; text-transform: uppercase; margin-bottom: 4px;">
                            <i class="fa-solid fa-cash-register"></i> Đặt sân trực tiếp
                        </div>
                        <div style="font-size: 1.02rem; font-weight: 800; color: #0f172a;">Màn hình Thu ngân</div>
                        <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">Luôn mở để xem lịch trống</div>
                    </div>
                </div>

                <!-- Cụm nút hành động -->
                <div style="display: flex; justify-content: center; gap: 12px; flex-wrap: wrap;">
                    ${primaryBtnHtml}
                    <button type="button" class="btn-outline" style="padding: 12px 22px; border-radius: 12px; font-weight: 700; font-size: 0.94rem; background: #ffffff; border: 1.5px solid #cbd5e1; color: #334155; display: inline-flex; align-items: center; gap: 8px;" onclick="renderManHinhThuNgan()">
                        <i class="fa-solid fa-cash-register" style="color: var(--primary);"></i> Về Màn hình Thu ngân
                    </button>
                    <button type="button" class="btn-outline" style="padding: 12px 20px; border-radius: 12px; font-weight: 600; font-size: 0.94rem; background: #ffffff; border: 1.5px solid #cbd5e1; color: #475569; display: inline-flex; align-items: center; gap: 8px;" onclick="renderStaffQuanLyDatSan()">
                        <i class="fa-solid fa-rotate-right"></i> Kiểm tra lại
                    </button>
                </div>
            </div>
        `;
        return;
    }

    // =========================================================================
    // TRƯỜNG HỢP 2: ĐANG TRONG CA & ĐÃ ĐIỂM DANH -> MỞ GIAO DIỆN QUẢN LÝ ĐẶT SÂN THEO CA
    // =========================================================================
    const activeShift = shiftState.activeShift;
    const caInfo = activeShift.ca_lam_viec || activeShift.caLamViec || {};
    const tenCaActive = caInfo.TenCa || 'Ca hiện tại';
    const gioCaActive = caInfo.GioBatDau ? `${caInfo.GioBatDau.substring(0,5)} - ${caInfo.GioKetThuc.substring(0,5)}` : '';
    const viTriActive = activeShift.CongViec === 'ThuNgan' ? 'Thu Ngân' : 'Phục Vụ';

    contentArea.innerHTML = `
        <div class="page-header staff-hero-header">
            <div>
                <div class="staff-hero-badge"><i class="fa-solid fa-clipboard-check"></i> Nghiệp vụ Sân Bóng</div>
                <h1 class="page-title">Quản lý Lịch Đặt Sân</h1>
                <p class="text-muted">Xử lý check-in, chốt sân cho các trận thuộc <strong>${tenCaActive} (${gioCaActive})</strong> hoặc tra cứu lịch khách hàng.</p>
            </div>
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                <div style="background: #ecfdf5; border: 1.5px solid #6ee7b7; color: #065f46; padding: 8px 14px; border-radius: 10px; font-size: 0.84rem; font-weight: 700; display: inline-flex; align-items: center; gap: 8px;">
                    <span style="width: 9px; height: 9px; border-radius: 50%; background: #10b981; display: inline-block; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.25);"></span>
                    <span>Đang trực: <strong>${tenCaActive}</strong> (${gioCaActive}) &bull; ${viTriActive}</span>
                </div>
                <button type="button" class="btn-primary" style="display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 10px; background: #0f172a; border-color: #0f172a; font-weight: 700; box-shadow: 0 4px 10px rgba(15, 23, 42, 0.15);" onclick="openStaffQrScannerModal()">
                    <i class="fa-solid fa-qrcode" style="color: #4ade80;"></i> Quét QR Check-in nhanh
                </button>
            </div>
        </div>

        <div id="staff-datsan-alert" class="modal-alert" style="display: none; margin-bottom: 16px;"></div>

        <!-- KHỐI ĐIỀU KHIỂN CHẾ ĐỘ XEM & BỘ LỌC TÌM KIẾM (NẰM TÁCH BIỆT BÊN NGOÀI TABLE) -->
        <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 20px; margin-bottom: 18px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.03);">
            <!-- Tầng 1: Nút chuyển chế độ (Trái) & Khung #staff-scope-hint cố định 1 vị trí (Phải) -->
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 14px; padding-bottom: 14px; margin-bottom: 14px; border-bottom: 1px solid #f1f5f9; flex-wrap: nowrap;">
                <div style="display: inline-flex; background: #f1f5f9; padding: 4px; border-radius: 10px; border: 1px solid #cbd5e1; gap: 4px; flex-shrink: 0;">
                    <button type="button" id="btn-scope-current-shift" onclick="switchStaffBookingScope('CURRENT_SHIFT')" style="height: 36px; padding: 0 16px; border-radius: 7px; border: none; background: #10b981; color: #ffffff; font-weight: 700; font-size: 0.85rem; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; transition: 0.2s; white-space: nowrap;">
                        <i class="fa-solid fa-bolt"></i> Đặt sân trong ${tenCaActive} (${gioCaActive})
                    </button>
                    <button type="button" id="btn-scope-other-shifts" onclick="switchStaffBookingScope('OTHER_SHIFTS')" style="height: 36px; padding: 0 16px; border-radius: 7px; border: none; background: transparent; color: #475569; font-weight: 600; font-size: 0.85rem; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; transition: 0.2s; white-space: nowrap;">
                        <i class="fa-solid fa-clock-rotate-left"></i> Tra cứu các ca / ngày khác
                    </button>
                </div>

                <!-- Khung #staff-scope-hint giữ cố định chiều cao và vị trí bên phải, không bao giờ nhảy dòng -->
                <div id="staff-scope-hint" style="height: 38px; padding: 0 14px; border-radius: 9px; font-size: 0.82rem; font-weight: 600; color: #047857; background: #f0fdf4; border: 1px solid #bbf7d0; display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 1; min-width: 0;">
                    <i class="fa-solid fa-circle-check" style="flex-shrink: 0;"></i>
                    <span style="overflow: hidden; text-overflow: ellipsis;">Đang hiển thị các trận thuộc khung giờ <strong>${tenCaActive} (${gioCaActive})</strong> hôm nay</span>
                </div>
            </div>

            <!-- Tầng 2: Thanh công cụ Tìm kiếm, Lọc Ngày đá & Trạng thái -->
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                <div style="position: relative; flex: 1; min-width: 260px;">
                    <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: #64748b; font-size: 0.9rem;"></i>
                    <input type="text" id="staff-ds-search-input" class="form-control" style="padding-left: 38px; height: 40px; background: #f8fafc; border-color: #cbd5e1; border-radius: 9px; font-size: 0.9rem;" placeholder="Tìm Mã HĐ, Mã vé (#PT-..., #GD-...), SĐT, Tên khách..." oninput="handleStaffDSSearch(this.value)">
                </div>

                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                    <!-- Bộ chọn ngày (Chỉ hiển thị khi sang chế độ Tra cứu các ca/ngày khác) -->
                    <div id="staff-date-filter-box" style="display: none; align-items: center; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 9px; padding: 0 6px 0 12px; height: 40px; gap: 6px;">
                        <i class="fa-regular fa-calendar" style="color: var(--primary); font-size: 0.88rem;"></i>
                        <span style="font-size: 0.82rem; font-weight: 600; color: #64748b; white-space: nowrap;">Ngày đá:</span>
                        <input type="date" id="staff-ds-date-input" style="border: none; outline: none; background: transparent; font-weight: 700; color: #0f172a; font-size: 0.88rem; cursor: pointer; height: 100%;" onchange="handleStaffDSDate(this.value)">
                        <button type="button" onclick="document.getElementById('staff-ds-date-input').value=''; handleStaffDSDate('');" title="Xem tất cả các ngày" style="background: #e2e8f0; border: none; color: #334155; padding: 4px 9px; border-radius: 6px; font-size: 0.75rem; font-weight: 700; cursor: pointer; transition: 0.15s;" onmouseover="this.style.background='#cbd5e1'" onmouseout="this.style.background='#e2e8f0'">
                            Tất cả
                        </button>
                    </div>

                    <div style="display: inline-flex; align-items: center; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 9px; padding: 0 10px 0 12px; height: 40px; gap: 6px;">
                        <i class="fa-solid fa-filter" style="color: var(--primary); font-size: 0.85rem;"></i>
                        <span style="font-size: 0.82rem; font-weight: 600; color: #64748b; white-space: nowrap;">Trạng thái:</span>
                        <select id="staff-ds-status-select" style="border: none; outline: none; background: transparent; font-weight: 700; color: #0f172a; font-size: 0.88rem; cursor: pointer; height: 100%; padding-right: 4px;" onchange="handleStaffDSFilter(this.value)">
                            <option value="All" ${defaultStatus === 'All' ? 'selected' : ''}>Tất cả trạng thái</option>
                            <option value="DaCoc" ${defaultStatus === 'DaCoc' ? 'selected' : ''}>Đã cọc</option>
                            <option value="HoanThanh" ${defaultStatus === 'HoanThanh' ? 'selected' : ''}>Hoàn thành</option>
                            <option value="DaHuy" ${defaultStatus === 'DaHuy' ? 'selected' : ''}>Đã hủy</option>
                            <option value="KhongDen" ${defaultStatus === 'KhongDen' ? 'selected' : ''}>Không đến</option>
                        </select>
                    </div>
                </div>
            </div>
        </div>

        <!-- KHỐI BẢNG DỮ LIỆU ĐẶT SÂN -->
        <div class="panel" style="padding: 0; overflow: hidden;">
            <div class="table-responsive" style="min-height: 350px;">
                <table class="admin-table" style="margin: 0; width: 100%;">
                    <thead style="background: #F8FAFC;">
                        <tr>
                            <th style="text-align: center; padding: 10px 8px; white-space: nowrap;">Mã vé</th>
                            <th style="padding: 10px 8px; white-space: nowrap;">Khách hàng</th>
                            <th style="padding: 10px 8px; white-space: nowrap;">Thông tin Sân</th>
                            <th style="padding: 10px 8px; white-space: nowrap;">Khung giờ</th>
                            <th style="padding: 10px 8px; white-space: nowrap;">Giá sân / Cọc</th>
                            <th style="padding: 10px 8px; white-space: nowrap;">Trạng thái</th>
                            <th style="text-align: center; padding: 10px 8px; white-space: nowrap;">Thao tác</th>
                        </tr>
                    </thead>
                    <tbody id="staff-datsan-table-body">
                        <tr><td colspan="7" class="text-center" style="text-align: center; padding: 40px;">Đang tải dữ liệu...</td></tr>
                    </tbody>
                </table>
            </div>
            <div id="staff-ds-pagination" style="display: flex; justify-content: center; align-items: center; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--border); background: #ffffff;"></div>
        </div>
    `;

    const dateInput = document.getElementById('staff-ds-date-input');
    if (dateInput) dateInput.value = staffDSDate;

    loadStaffDanhSachDatSan();
}

// Chuyển đổi giữa Tab "Đặt sân trong Ca hiện tại" và Tab "Tra cứu các ca / ngày khác"
window.switchStaffBookingScope = function(scope) {
    staffShiftContext.viewScope = scope;
    staffDSPage = 1;

    const btnCurrent = document.getElementById('btn-scope-current-shift');
    const btnOther = document.getElementById('btn-scope-other-shifts');
    const dateBox = document.getElementById('staff-date-filter-box');
    const hintBox = document.getElementById('staff-scope-hint');

    const caInfo = staffShiftContext.activeShift?.ca_lam_viec || staffShiftContext.activeShift?.caLamViec || {};
    const tenCaActive = caInfo.TenCa || 'Ca hiện tại';
    const gioCaActive = caInfo.GioBatDau ? `${caInfo.GioBatDau.substring(0,5)} - ${caInfo.GioKetThuc.substring(0,5)}` : '';
    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);

    if (scope === 'CURRENT_SHIFT') {
        staffDSDate = todayStr;
        if (btnCurrent) {
            btnCurrent.style.background = '#10b981';
            btnCurrent.style.color = '#ffffff';
            btnCurrent.style.fontWeight = '700';
        }
        if (btnOther) {
            btnOther.style.background = 'transparent';
            btnOther.style.color = '#475569';
            btnOther.style.fontWeight = '600';
        }
        if (dateBox) dateBox.style.display = 'none';
        if (hintBox) {
            hintBox.style.background = '#f0fdf4';
            hintBox.style.borderColor = '#bbf7d0';
            hintBox.style.color = '#047857';
            hintBox.innerHTML = `<i class="fa-solid fa-circle-check" style="flex-shrink:0;"></i> <span style="overflow:hidden; text-overflow:ellipsis;">Đang hiển thị các trận thuộc khung giờ <strong>${tenCaActive} (${gioCaActive})</strong> hôm nay</span>`;
        }
    } else {
        if (btnOther) {
            btnOther.style.background = '#2563eb';
            btnOther.style.color = '#ffffff';
            btnOther.style.fontWeight = '700';
        }
        if (btnCurrent) {
            btnCurrent.style.background = 'transparent';
            btnCurrent.style.color = '#475569';
            btnCurrent.style.fontWeight = '600';
        }
        if (dateBox) dateBox.style.display = 'inline-flex';
        if (hintBox) {
            hintBox.style.background = '#eff6ff';
            hintBox.style.borderColor = '#bfdbfe';
            hintBox.style.color = '#1d4ed8';
            hintBox.innerHTML = `<i class="fa-solid fa-circle-info" style="flex-shrink:0;"></i> <span style="overflow:hidden; text-overflow:ellipsis;">Chế độ tra cứu: Ca cũ chỉ xem & in HĐ &bull; Ngày tới hỗ trợ Dời lịch & Hủy vé</span>`;
        }
    }

    applyStaffDSFiltersAndRender();
};

function showStaffDSAlert(message, isSuccess) {
    let toast = document.getElementById('dn-floating-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'dn-floating-toast';
        toast.style.cssText = 'position: fixed; top: 20px; right: 24px; z-index: 99999; padding: 12px 20px; border-radius: 10px; font-weight: 700; font-size: 0.9rem; box-shadow: 0 8px 24px rgba(15,23,42,0.16); transition: all 0.25s ease; display: flex; align-items: center; gap: 8px; max-width: 420px;';
        document.body.appendChild(toast);
    }
    toast.style.background = isSuccess ? '#ecfdf5' : '#fef2f2';
    toast.style.color = isSuccess ? '#047857' : '#b91c1c';
    toast.style.border = isSuccess ? '1px solid #6ee7b7' : '1px solid #fca5a5';
    toast.innerHTML = `<i class="fa-solid ${isSuccess ? 'fa-circle-check' : 'fa-circle-xmark'}"></i> <span>${message}</span>`;
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-10px)';
    }, 2800);
}

function handleStaffDSSearch(val) { staffDSSearch = val.toLowerCase().trim(); staffDSPage = 1; applyStaffDSFiltersAndRender(); }
function handleStaffDSDate(val) { staffDSDate = val; staffDSPage = 1; applyStaffDSFiltersAndRender(); }
function handleStaffDSFilter(val) { staffDSFilter = val; staffDSPage = 1; applyStaffDSFiltersAndRender(); }

async function loadStaffDanhSachDatSan() {
    // Kiểm tra lại xem ca trực còn hiệu lực không trước khi tải dữ liệu
    const shiftState = await evaluateStaffActiveShiftStatus();
    if (shiftState.status !== 'ACTIVE') {
        renderStaffQuanLyDatSan(staffDSFilter, staffDSDate);
        return;
    }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/dat-san`);
        const res = await response.json();
        if (res.success) { 
            staffDatSanData = res.data || []; 
            applyStaffDSFiltersAndRender(); 
        }
    } catch (error) { showStaffDSAlert('Lỗi kết nối máy chủ.', false); }
}

function getStaffBookingCodeVariants(item) {
    const rawId = String(item.MaDatSan || item.ID || '').toUpperCase().trim();
    const rawGiaiId = String(item.MaGiaiDau || item.ID_GiaiDau || '').toUpperCase().trim();
    const numId = rawId.replace(/\D/g, '').replace(/^0+/, '') || '0';
    const paddedId = numId.padStart(3, '0');

    const variants = [
        rawId.toLowerCase(),
        `pt-${rawId}`.toLowerCase(),
        `#pt-${rawId}`.toLowerCase(),
        `pt-${numId}`.toLowerCase(),
        `#pt-${numId}`.toLowerCase(),
        `pt-ds${numId}`.toLowerCase(),
        `pt-ds${paddedId}`.toLowerCase(),
        `ds${numId}`.toLowerCase(),
        `ds${paddedId}`.toLowerCase()
    ];

    if (rawGiaiId) {
        const numGiai = rawGiaiId.replace(/\D/g, '').replace(/^0+/, '') || '0';
        const paddedGiai = numGiai.padStart(3, '0');
        variants.push(
            rawGiaiId.toLowerCase(),
            `gd-${rawGiaiId}`.toLowerCase(),
            `#gd-${rawGiaiId}`.toLowerCase(),
            `gd-${numGiai}`.toLowerCase(),
            `#gd-${numGiai}`.toLowerCase(),
            `gd-gdau${numGiai}`.toLowerCase(),
            `gd-gdau${paddedGiai}`.toLowerCase(),
            `gdau${numGiai}`.toLowerCase(),
            `gdau${paddedGiai}`.toLowerCase()
        );
    }

    if (item.MaHoaDonDatSan) {
        variants.push(String(item.MaHoaDonDatSan).toLowerCase(), `#${item.MaHoaDonDatSan}`.toLowerCase());
    }

    return variants;
}

function getStaffInvoiceStatus(hoaDonObj, items = []) {
    if (hoaDonObj && hoaDonObj.TrangThai) {
        return hoaDonObj.TrangThai;
    }
    if (!items || items.length === 0) return 'DaCoc';
    if (items.some(i => i.TrangThai === 'DaCoc')) return 'DaCoc';
    if (items.some(i => i.TrangThai === 'HoanThanh')) return 'HoanThanh';
    if (items.every(i => i.TrangThai === 'DaHuy')) return 'DaHuy';
    if (items.every(i => i.TrangThai === 'KhongDen')) return 'KhongDen';
    return items[0].TrangThai || 'DaCoc';
}

function applyStaffDSFiltersAndRender() {
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    let clusterBookings = staffDatSanData;

    if (currentUser && (currentUser.MaCumSan || currentUser.ID_CumSan)) {
        const myCS = String(currentUser.MaCumSan || currentUser.ID_CumSan);
        clusterBookings = clusterBookings.filter(item =>
            item.san_bong && String(item.san_bong.MaCumSan || item.san_bong.ID_CumSan) === myCS
        );
    }

    const searchTerm = staffDSSearch.toLowerCase().trim().replace(/^#/, '');
    const isCurrentShiftScope = (staffShiftContext.viewScope === 'CURRENT_SHIFT');
    const activeShift = staffShiftContext.activeShift;
    const hasActiveFilter = isCurrentShiftScope || (staffDSDate !== '') || (staffDSFilter !== 'All') || (searchTerm !== '');

    const invoiceMap = new Map();
    const tournamentKeyMap = new Map();

    clusterBookings.forEach(item => {
        const maGiai = item.MaGiaiDau || item.ID_GiaiDau || null;
        let key = item.MaHoaDonDatSan ? String(item.MaHoaDonDatSan) : ('LE_' + (item.MaDatSan || item.ID));

        if (maGiai) {
            if (tournamentKeyMap.has(String(maGiai))) {
                key = tournamentKeyMap.get(String(maGiai));
            } else {
                tournamentKeyMap.set(String(maGiai), key);
            }
        }

        if (!invoiceMap.has(key)) {
            invoiceMap.set(key, {
                key: key,
                maHoaDon: item.MaHoaDonDatSan || null,
                hoaDonObj: item.hoa_don_dat_san || item.hoaDonDatSan || null,
                items: []
            });
        }
        const group = invoiceMap.get(key);
        if (!group.maHoaDon && item.MaHoaDonDatSan) group.maHoaDon = item.MaHoaDonDatSan;
        if (!group.hoaDonObj && (item.hoa_don_dat_san || item.hoaDonDatSan)) {
            group.hoaDonObj = item.hoa_don_dat_san || item.hoaDonDatSan;
        }
        group.items.push(item);
    });

    const allInvoiceGroups = Array.from(invoiceMap.values()).map(group => {
        group.items.sort((a, b) => {
            const dateCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dateCmp !== 0) return dateCmp;
            return (a.khung_gio?.GioBatDau || '').localeCompare(b.khung_gio?.GioBatDau || '');
        });
        group.trangThaiHoaDon = getStaffInvoiceStatus(group.hoaDonObj, group.items);
        return group;
    });

    const filteredGroups = [];

    allInvoiceGroups.forEach(group => {
        if (!hasActiveFilter) {
            group.matchedItems = [...group.items];
            group.hiddenItems = [];
            filteredGroups.push(group);
            return;
        }

        const maHDLower = String(group.maHoaDon || '').toLowerCase();
        const matchInvoiceCode = searchTerm !== '' && (maHDLower.includes(searchTerm) || (`#${maHDLower}`).includes(searchTerm));

        const matchedItems = [];
        const hiddenItems = [];

        group.items.forEach(item => {
            const matchShift = isCurrentShiftScope && activeShift
                ? isBookingInStaffActiveShift(item, activeShift)
                : true;
            const matchDate = isCurrentShiftScope
                ? true
                : (!staffDSDate || item.NgayDa === staffDSDate);
            const matchStatus = (staffDSFilter === 'All') || (item.TrangThai === staffDSFilter);

            let matchSearch = true;
            if (searchTerm !== '' && !matchInvoiceCode) {
                const codeVariants = getStaffBookingCodeVariants(item);
                const matchCode = codeVariants.some(v => v.includes(searchTerm));
                const sdt = item.ID_NguoiDung ? (item.nguoi_dung?.SoDienThoai?.toLowerCase() || '') : ((item.SDTNguoiDat || item.SDTKhachVangLai || '').toLowerCase());
                const tenKhach = item.ID_NguoiDung ? (item.nguoi_dung?.HoTen?.toLowerCase() || '') : ((item.TenNguoiDat || item.TenKhachVangLai || '').toLowerCase());
                const tenSan = item.san_bong ? item.san_bong.TenSan.toLowerCase() : '';
                const tenGiai = (item.ID_GiaiDau !== null && item.giai_dau) ? item.giai_dau.TenGiaiDau.toLowerCase() : '';

                matchSearch = matchCode || sdt.includes(searchTerm) || tenKhach.includes(searchTerm) || tenSan.includes(searchTerm) || tenGiai.includes(searchTerm);
            }

            if (matchShift && matchDate && matchStatus && matchSearch) {
                matchedItems.push(item);
            } else {
                hiddenItems.push(item);
            }
        });

        if (matchedItems.length > 0) {
            group.matchedItems = matchedItems;
            group.hiddenItems = hiddenItems;
            filteredGroups.push(group);
        }
    });

    const totalPages = Math.ceil(filteredGroups.length / staffDSItemsPerPage) || 1;
    if (staffDSPage > totalPages) staffDSPage = totalPages;
    const startIdx = (staffDSPage - 1) * staffDSItemsPerPage;

    renderStaffDSTable(filteredGroups.slice(startIdx, startIdx + staffDSItemsPerPage));
    renderStaffDSPagination(totalPages);
}

window.toggleStaffInvoiceExtraRows = function(safeKey, hiddenCount) {
    const rows = document.querySelectorAll(`.staff-extra-row-${safeKey}`);
    const btn = document.getElementById(`btn-toggle-staff-inv-${safeKey}`);
    if (!rows.length || !btn) return;

    const isCurrentlyHidden = rows[0].style.display === 'none';
    rows.forEach(r => {
        r.style.display = isCurrentlyHidden ? 'table-row' : 'none';
    });

    if (isCurrentlyHidden) {
        btn.innerHTML = `<i class="fa-solid fa-chevron-up"></i> Thu gọn`;
        btn.style.background = '#e2e8f0';
        btn.style.color = '#334155';
    } else {
        btn.innerHTML = `<i class="fa-solid fa-chevron-down"></i> Mở rộng (+${hiddenCount})`;
        btn.style.background = '#f8fafc';
        btn.style.color = '#475569';
    }
};

function renderStaffDSTable(invoiceGroups) {
    const tbody = document.getElementById('staff-datsan-table-body');
    if (!tbody) return;
    if (!invoiceGroups || invoiceGroups.length === 0) {
        const emptyMsg = (staffShiftContext.viewScope === 'CURRENT_SHIFT')
            ? 'Không có lịch đặt sân nào thuộc khung giờ ca trực hiện tại của bạn.'
            : 'Không tìm thấy dữ liệu đặt sân phù hợp với bộ lọc.';
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="text-align: center; padding: 45px 20px;">${emptyMsg}</td></tr>`;
        return;
    }

    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
    const activeShift = staffShiftContext.activeShift;
    const isCurrentShiftScope = (staffShiftContext.viewScope === 'CURRENT_SHIFT');

    const renderStaffRowHtml = (item, isExtraHidden = false, safeKey = '') => {
        const isInActiveShift = activeShift ? isBookingInStaffActiveShift(item, activeShift) : false;
        const isPastDate = item.NgayDa < todayStr;

        let badgeColor = '#6b7280', badgeBg = '#f3f4f6', viStatus = item.TrangThai;
        if (item.TrangThai === 'DaCoc') { badgeColor = '#b45309'; badgeBg = '#fef3c7'; viStatus = 'Đã cọc'; }
        else if (item.TrangThai === 'DaHuy') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; viStatus = 'Đã hủy'; }
        else if (item.TrangThai === 'HoanThanh') { badgeColor = '#047857'; badgeBg = '#d1fae5'; viStatus = 'Hoàn thành'; }
        else if (item.TrangThai === 'KhongDen') { badgeColor = '#6b7280'; badgeBg = '#f3f4f6'; viStatus = 'Không đến'; }

        const badgeHtml = `<span style="padding: 4px 10px; border-radius: 20px; font-size: 0.8rem; font-weight: 600; background: ${badgeBg}; color: ${badgeColor}; white-space: nowrap;">${viStatus}</span>`;
        const maVeDisplay = item.ID_GiaiDau ? `GD-${item.ID_GiaiDau}` : `PT-${item.ID}`;
        const badgeClassVe = item.ID_GiaiDau
            ? 'background: #eef2ff; color: #4338ca; border: 1px solid #c7d2fe;'
            : 'background: #f8fafc; color: #475569; border: 1px solid #e2e8f0;';

        const isGiaiDau = item.ID_GiaiDau !== null;
        const tenGiaiDau = isGiaiDau && item.giai_dau ? item.giai_dau.TenGiaiDau : '';
        const tagLoai = isGiaiDau
            ? `<span style="font-size: 0.75rem; background: #e0e7ff; color: #4338ca; padding: 2px 8px; border-radius: 4px; white-space: nowrap; display: inline-block;"><i class="fa-solid fa-trophy"></i> Giải đấu</span>`
            : `<span style="font-size: 0.75rem; background: #f1f5f9; color: #475569; padding: 2px 8px; border-radius: 4px; white-space: nowrap; display: inline-block;">Phong trào</span>`;
        const htmlTenGiai = isGiaiDau
            ? `<div style="font-size: 0.8rem; color: #4338ca; margin-top: 3px; font-weight: 600; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${tenGiaiDau}"><i class="fa-solid fa-medal"></i> ${tenGiaiDau}</div>`
            : '';

        const d = new Date(item.NgayDa);
        const dateStr = `<span style="white-space: nowrap; display: inline-block;">${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}</span>`;
        const timeStr = item.khung_gio
            ? `<span style="white-space: nowrap; display: inline-block;">${item.khung_gio.GioBatDau.substring(0, 5)} - ${item.khung_gio.GioKetThuc.substring(0, 5)}</span>`
            : '';

        let actionHtml = '';
        if (item.TrangThai === 'DaCoc') {
            if (isInActiveShift) {
                actionHtml = `
                    <div style="display: inline-flex; gap: 6px; align-items: center;">
                        <button type="button" class="btn-outline-sm" style="padding: 6px 10px; font-size: 0.82rem; white-space: nowrap; color: #2563eb; border-color: #bfdbfe; background: #eff6ff; font-weight: 700;" onclick="event.stopPropagation(); openAdminRescheduleModal('${item.ID}')">
                            <i class="fa-solid fa-calendar-day"></i> Dời lịch
                        </button>
                        <button type="button" class="btn-primary" style="padding: 6px 12px; font-size: 0.85rem; white-space: nowrap;" onclick="event.stopPropagation(); openStaffDSConfirmModal('${item.ID}')">Chốt sân</button>
                    </div>
                `;
            } else if (isPastDate || (!isInActiveShift && item.NgayDa === todayStr && timeStrToMinutesStaff(item.khung_gio?.GioKetThuc) <= timeStrToMinutesStaff((activeShift?.ca_lam_viec || activeShift?.caLamViec)?.GioBatDau))) {
                actionHtml = `<span style="color: #64748b; font-size: 0.78rem; background: #f1f5f9; padding: 4px 8px; border-radius: 6px; border: 1px dashed #cbd5e1; white-space: nowrap; display: inline-block;" title="Ca cũ đã đóng sổ, vui lòng báo Quản lý sân nếu cần chốt bù"><i class="fa-solid fa-lock"></i> Ca cũ (Chỉ xem)</span>`;
            } else {
                actionHtml = `
                    <div style="display: inline-flex; gap: 6px; align-items: center;">
                        <button type="button" class="btn-outline-sm" style="padding: 6px 10px; font-size: 0.8rem; white-space: nowrap; color: #2563eb; border-color: #bfdbfe; background: #eff6ff; font-weight: 700;" onclick="event.stopPropagation(); openAdminRescheduleModal('${item.ID}')">
                            <i class="fa-solid fa-calendar-day"></i> Dời lịch
                        </button>
                        <span style="color: #0284c7; font-size: 0.76rem; background: #e0f2fe; padding: 4px 8px; border-radius: 6px; font-weight: 600; white-space: nowrap;">Chưa tới ca</span>
                    </div>
                `;
            }
        } else {
            actionHtml = `<span style="color: var(--text-muted); font-size: 0.85rem; white-space: nowrap;">Đã xử lý</span>`;
        }

        const tenKhachHienThi = item.ID_NguoiDung ? (item.nguoi_dung?.HoTen || 'N/A') : (item.TenNguoiDat || item.TenKhachVangLai || 'N/A');
        const sdtKhachHienThi = item.ID_NguoiDung ? (item.nguoi_dung?.SoDienThoai || '') : (item.SDTNguoiDat || item.SDTKhachVangLai || '');

        const shiftTag = isInActiveShift
            ? `<span style="font-size: 0.7rem; background: #dcfce7; color: #15803d; border: 1px solid #86efac; padding: 1px 6px; border-radius: 4px; font-weight: 700; margin-left: 6px;">Trong ca trực</span>`
            : (isExtraHidden ? `<span style="font-size: 0.7rem; background: #e2e8f0; color: #475569; padding: 1px 6px; border-radius: 4px; margin-left: 6px;">${isCurrentShiftScope ? 'Khác ca (Cùng HĐ)' : 'Ngoài bộ lọc'}</span>` : '');

        const extraClassAttr = isExtraHidden ? `class="staff-extra-row-${safeKey}"` : '';
        const extraStyleAttr = isExtraHidden ? 'display: none; background-color: #f8fafc; opacity: 0.85;' : '';
        const mouseOutBg = isExtraHidden ? '#f8fafc' : '';

        return `<tr ${extraClassAttr} onclick="openBookingDetailModalStaff('${item.ID}')" style="cursor: pointer; transition: background-color 0.15s; ${extraStyleAttr}" onmouseover="this.style.backgroundColor='#f1f5f9'" onmouseout="this.style.backgroundColor='${mouseOutBg}'">
            <td style="text-align: center; padding: 10px 8px;">
                <span style="padding: 4px 8px; border-radius: 7px; font-weight: 700; font-family: monospace; font-size: 0.82rem; display: inline-block; white-space: nowrap; ${badgeClassVe}">
                    ${maVeDisplay}
                </span>
            </td>
            <td style="padding: 10px 8px; white-space: nowrap;">
                <strong style="font-size: 0.88rem;">${tenKhachHienThi}</strong><br>
                <span style="font-size: 0.8rem; color: var(--text-muted);">${sdtKhachHienThi}</span>
            </td>
            <td style="padding: 10px 8px;">
                <div style="display: flex; align-items: center; gap: 5px; white-space: nowrap; margin-bottom: 2px;">
                    <strong style="color: var(--text-dark); font-size: 0.88rem;">${item.san_bong ? item.san_bong.TenSan : 'N/A'}</strong>
                    ${tagLoai}
                </div>
                <div style="font-size: 0.8rem; color: var(--text-muted); white-space: nowrap;"><i class="fa-solid fa-location-dot"></i> ${item.san_bong?.cum_san?.TenCumSan || (window.currentClusterNameStaff || '')}</div>
                ${htmlTenGiai}
            </td>
            <td style="padding: 10px 8px; white-space: nowrap;">
                <span style="font-size: 0.84rem;">Ngày: ${dateStr}</span>${shiftTag}<br>
                <strong style="color: var(--primary); font-size: 0.84rem;">Giờ: ${timeStr}</strong>
            </td>
            <td style="padding: 10px 8px; white-space: nowrap;">
                <strong style="color: #0f172a; font-size: 0.88rem;">${Number(item.TongTien).toLocaleString('vi-VN')}đ</strong><br>
                <span style="font-size: 0.78rem; color: #047857; font-weight: 600;">Cọc: ${Number(item.TienCoc).toLocaleString('vi-VN')}đ</span>
            </td>
            <td style="padding: 10px 8px; white-space: nowrap;">${badgeHtml}</td>
            <td style="text-align: center; padding: 10px 8px; white-space: nowrap;">${actionHtml}</td>
        </tr>`;
    };

    let html = '';

    invoiceGroups.forEach(group => {
        const first = group.items[0];
        const tenKhach = first.ID_NguoiDung ? (first.nguoi_dung?.HoTen || 'N/A') : (first.TenNguoiDat || first.TenKhachVangLai || 'N/A');
        const sdtKhach = first.ID_NguoiDung ? (first.nguoi_dung?.SoDienThoai || '') : (first.SDTNguoiDat || first.SDTKhachVangLai || '');
        const emailKhach = first.EmailNguoiDat || first.EmailKhachVangLai || '';
        const isMember = Boolean(first.ID_NguoiDung);

        const allMatchesInInvoice = group.items;
        const matchedItems = group.matchedItems || allMatchesInInvoice;
        const hiddenItems = group.hiddenItems || [];
        const safeKey = String(group.key).replace(/[^a-zA-Z0-9_-]/g, '_');

        const cancellableDaCocCount = allMatchesInInvoice.filter(d => d.TrangThai === 'DaCoc' && d.NgayDa >= todayStr).length;
        const hdObj = group.hoaDonObj;
        const tongHD = hdObj ? Number(hdObj.TongTien ?? hdObj.TongTienSan) : allMatchesInInvoice.reduce((s, d) => s + Number(d.TongTien), 0);
        const cocHD = (hdObj && hdObj.TienDaCoc !== undefined) ? Number(hdObj.TienDaCoc) : allMatchesInInvoice.reduce((s, d) => s + Number(d.TienCoc), 0);
        const trangThaiHD = group.trangThaiHoaDon || getStaffInvoiceStatus(hdObj, allMatchesInInvoice);
        const conPhaiThuHD = (trangThaiHD === 'DaHuy' || trangThaiHD === 'HoanThanh' || trangThaiHD === 'KhongDen') ? 0 : Math.max(0, tongHD - cocHD);
        const daThanhToanDu100 = (trangThaiHD !== 'DaHuy' && tongHD > 0 && cocHD >= tongHD);

        let hdBadgeColor = '#6b7280', hdBadgeBg = '#f3f4f6', hdViStatus = trangThaiHD;
        if (trangThaiHD === 'DaCoc') { hdBadgeColor = '#b45309'; hdBadgeBg = '#fef3c7'; hdViStatus = 'Đã cọc'; }
        else if (trangThaiHD === 'DaHuy') { hdBadgeColor = '#b91c1c'; hdBadgeBg = '#fee2e2'; hdViStatus = 'Đã hủy'; }
        else if (trangThaiHD === 'HoanThanh') { hdBadgeColor = '#047857'; hdBadgeBg = '#d1fae5'; hdViStatus = 'Hoàn thành'; }
        else if (trangThaiHD === 'KhongDen') { hdBadgeColor = '#475569'; hdBadgeBg = '#e2e8f0'; hdViStatus = 'Không đến'; }

        const hdStatusBadgeHtml = `<span style="padding: 4px 10px; border-radius: 20px; font-size: 0.78rem; font-weight: 700; background: ${hdBadgeBg}; color: ${hdBadgeColor}; border: 1px solid rgba(0,0,0,0.06); white-space: nowrap;">${hdViStatus}</span>`;

        const toggleBtnHtml = hiddenItems.length > 0 ? `
            <button type="button" id="btn-toggle-staff-inv-${safeKey}" class="btn-outline-sm"
                style="background: #f8fafc; color: #475569; border-color: #cbd5e1; padding: 5px 10px; font-size: 0.78rem; font-weight: 700; white-space: nowrap;"
                onclick="toggleStaffInvoiceExtraRows('${safeKey}', ${hiddenItems.length})">
                <i class="fa-solid fa-chevron-down"></i> Mở rộng (+${hiddenItems.length})
            </button>
        ` : '';

        if (group.maHoaDon) {
            html += `
                <tr style="background: #f0fdf4; border-top: 2px solid #86efac; border-bottom: 1px solid #bbf7d0;">
                    <td colspan="7" style="padding: 9px 12px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0;">
                                <span style="background: #0b5d3b; color: #fff; font-family: monospace; font-weight: 700; padding: 3px 9px; border-radius: 6px; font-size: 0.82rem; white-space: nowrap;">
                                    <i class="fa-solid fa-file-invoice-dollar"></i> Hóa đơn #${group.maHoaDon}
                                </span>
                                ${hdStatusBadgeHtml}
                                <span style="font-size: 0.84rem; color: #0f172a; white-space: nowrap;">Khách: <strong>${tenKhach}</strong> (${sdtKhach})</span>
                                <span style="font-size: 0.81rem; color: #475569;">
                                    &bull; Tổng HĐ (${allMatchesInInvoice.length} trận${hiddenItems.length > 0 ? `, hiện ${matchedItems.length}` : ''}): <strong style="color:#0f172a;">${tongHD.toLocaleString('vi-VN')}đ</strong>
                                    | ${daThanhToanDu100 ? 'Đã TT 100%:' : 'Cọc:'} <strong style="color:#047857;">${cocHD.toLocaleString('vi-VN')}đ</strong>
                                    | Còn thu: <strong style="color:${conPhaiThuHD > 0 ? '#ea580c' : '#047857'}; font-size:0.84rem; background:${conPhaiThuHD > 0 ? '#fff7ed' : '#ecfdf5'}; padding:2px 7px; border-radius:6px; border:1px solid ${conPhaiThuHD > 0 ? '#fed7aa' : '#a7f3d0'}; white-space: nowrap;">${conPhaiThuHD.toLocaleString('vi-VN')}đ</strong>
                                </span>
                            </div>
                            <div style="display: flex; gap: 6px; align-items: center; flex-shrink: 0; white-space: nowrap; margin-left: auto;">
                                ${toggleBtnHtml}
                                <button type="button" class="btn-outline-sm" style="background: #fff; color: #2563eb; border-color: #93c5fd; padding: 4px 10px; font-size: 0.78rem; font-weight: 700; white-space: nowrap;" onclick="printAdminBookingInvoice('${group.maHoaDon}')">
                                    <i class="fa-solid fa-print"></i> Xuất HĐ
                                </button>                                
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        }

        matchedItems.forEach(item => {
            html += renderStaffRowHtml(item, false, safeKey);
        });

        hiddenItems.forEach(item => {
            html += renderStaffRowHtml(item, true, safeKey);
        });
    });

    tbody.innerHTML = html;
}

// MODAL XEM CHI TIẾT ĐẶT SÂN (DÀNH CHO NHÂN VIÊN)
window.openBookingDetailModalStaff = function(id) {
    const item = staffDatSanData.find(b => b.ID == id);
    if (!item) return;

    let modal = document.getElementById('staff-booking-detail-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-booking-detail-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 9999; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeBookingDetailModalStaff();
        };
        document.body.appendChild(modal);
    }

    // 1. Mã vé & Trạng thái
    const isGiaiDau = item.ID_GiaiDau !== null;
    const maVeDisplay = isGiaiDau ? `GD-${item.ID_GiaiDau}` : `PT-${item.ID}`;
    
    let badgeColor = '#6b7280', badgeBg = '#f3f4f6', viStatus = item.TrangThai;
    if (item.TrangThai === 'DaCoc') { badgeColor = '#b45309'; badgeBg = '#fef3c7'; viStatus = 'Đã cọc'; }
    else if (item.TrangThai === 'DaHuy') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; viStatus = 'Đã hủy'; }
    else if (item.TrangThai === 'HoanThanh') { badgeColor = '#047857'; badgeBg = '#d1fae5'; viStatus = 'Hoàn thành'; }
    else if (item.TrangThai === 'KhongDen') { badgeColor = '#475569'; badgeBg = '#e2e8f0'; viStatus = 'Không đến'; }

    // 2. Thông tin khách hàng
    const isMember = Boolean(item.ID_NguoiDung);
    const tenKhach = isMember ? (item.nguoi_dung?.HoTen || 'N/A') : (item.TenNguoiDat || item.TenKhachVangLai || 'N/A');
    const sdtKhach = isMember ? (item.nguoi_dung?.SoDienThoai || 'N/A') : (item.SDTNguoiDat || item.SDTKhachVangLai || 'N/A');
    const emailKhach = isMember ? (item.nguoi_dung?.Email || '') : (item.EmailNguoiDat || item.EmailKhachVangLai || '');
    const loaiKhachTag = isMember 
        ? `<span style="font-size: 0.72rem; background: #f0fdf4; color: #16a34a; border: 1px solid #bbf7d0; padding: 2px 8px; border-radius: 4px; font-weight: 600;">Thành viên</span>`
        : `<span style="font-size: 0.72rem; background: #f8fafc; color: #64748b; border: 1px solid #e2e8f0; padding: 2px 8px; border-radius: 4px; font-weight: 600;">Khách vãng lai</span>`;

    // 3. Thông tin sân & Ngày giờ
    const tenSan = item.san_bong ? item.san_bong.TenSan : 'N/A';
    const tenCumSan = item.san_bong?.cum_san ? item.san_bong.cum_san.TenCumSan : (window.currentClusterNameStaff || 'Cơ sở hiện tại');
    const loaiDatSan = isGiaiDau 
        ? `Giải đấu${item.giai_dau ? ': ' + item.giai_dau.TenGiaiDau : ''}` 
        : 'Đá phong trào';

    const d = new Date(item.NgayDa);
    const dateStr = `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    const timeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : 'N/A';

    // 4. Thông tin người xử lý (ID_NhanVienXuLy & Tên)
    const nvXuLyObj = item.nhan_vien_xu_ly || item.nhanVienXuLy || null;
    const nguoiXuLyHtml = item.ID_NhanVienXuLy
        ? `<strong style="color: #0f172a;">${nvXuLyObj?.HoTen || 'Nhân sự'}</strong> <span style="font-size: 0.8rem; color: #475569; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-family: monospace; border: 1px solid #e2e8f0;">ID: #${item.ID_NhanVienXuLy}</span>`
        : `<span style="color: #94a3b8; font-style: italic;">Chưa có</span>`;

    // 5. Tài chính
    const tongTien = Number(item.TongTien || 0);
    const tienCoc = Number(item.TienCoc || 0);

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 440px; width: 92%; padding: 0; border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.15); border: 1px solid #e2e8f0;">
            <!-- Header -->
            <div style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; background: #f8fafc;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <h3 style="margin: 0; font-size: 1.05rem; color: #0f172a; font-weight: 700;">Chi tiết đặt sân</h3>
                    <span style="padding: 3px 8px; border-radius: 6px; font-weight: 700; font-family: monospace; font-size: 0.85rem; background: #fff; color: #334155; border: 1px solid #cbd5e1;">#${maVeDisplay}</span>
                </div>
                <button type="button" onclick="closeBookingDetailModalStaff()" style="background: none; border: none; color: #64748b; font-size: 1.15rem; cursor: pointer; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border-radius: 6px;" onmouseover="this.style.background='#e2e8f0'; this.style.color='#0f172a'" onmouseout="this.style.background='none'; this.style.color='#64748b'">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>

            <!-- Body -->
            <div style="padding: 18px 20px; font-size: 0.9rem; color: #334155;">
                <!-- Trạng thái & Hình thức -->
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px dashed #e2e8f0;">
                    <span style="color: #64748b; font-size: 0.85rem;">Trạng thái vé:</span>
                    <span style="padding: 4px 12px; border-radius: 20px; font-size: 0.8rem; font-weight: 600; background: ${badgeBg}; color: ${badgeColor};">${viStatus}</span>
                </div>

                <!-- Thông tin khách hàng -->
                <div style="margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px dashed #e2e8f0;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span style="font-size: 0.78rem; font-weight: 600; color: #64748b; text-transform: uppercase;">Khách hàng</span>
                        ${loaiKhachTag}
                    </div>
                    <div style="font-weight: 700; color: #0f172a; font-size: 0.98rem; margin-bottom: 3px;">${tenKhach}</div>
                    <div style="color: #475569; font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 12px;">
                        <span><i class="fa-solid fa-phone" style="color: #94a3b8; margin-right: 4px;"></i>${sdtKhach}</span>
                        ${emailKhach ? `<span><i class="fa-solid fa-envelope" style="color: #94a3b8; margin-right: 4px;"></i>${emailKhach}</span>` : ''}
                    </div>
                </div>

                <!-- Thông tin sân & Ngày giờ -->
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px;">
                    <div style="background: #f8fafc; padding: 10px 12px; border-radius: 8px; border: 1px solid #f1f5f9;">
                        <div style="font-size: 0.76rem; color: #64748b; margin-bottom: 2px;">Sân bóng</div>
                        <div style="font-weight: 700; color: #0f172a;">${tenSan}</div>
                        <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">${tenCumSan}</div>
                    </div>
                    <div style="background: #f8fafc; padding: 10px 12px; border-radius: 8px; border: 1px solid #f1f5f9;">
                        <div style="font-size: 0.76rem; color: #64748b; margin-bottom: 2px;">Thời gian đá</div>
                        <div style="font-weight: 700; color: var(--primary);">${timeStr}</div>
                        <div style="font-size: 0.8rem; color: #0f172a; margin-top: 2px;">Ngày: ${dateStr}</div>
                    </div>
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-size: 0.85rem;">
                    <span style="color: #64748b;">Hình thức đặt:</span>
                    <strong style="color: #0f172a;">${loaiDatSan}</strong>
                </div>

                <!-- Thông tin người xử lý -->
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px dashed #e2e8f0; font-size: 0.85rem;">
                    <span style="color: #64748b;">Người xử lý:</span>
                    <div>${nguoiXuLyHtml}</div>
                </div>

                <!-- Khung thanh toán -->
                <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 0.86rem;">
                        <span style="color: #64748b;">Tổng tiền sân:</span>
                        <strong style="color: #0f172a;">${tongTien.toLocaleString('vi-VN')}đ</strong>
                    </div>
                    <div style="display: flex; justify-content: space-between; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px dashed #cbd5e1; font-size: 0.86rem;">
                        <span style="color: #64748b;">Tiền đã cọc:</span>
                        <strong style="color: #047857;">${tienCoc.toLocaleString('vi-VN')}đ</strong>
                    </div>
                </div>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.closeBookingDetailModalStaff = function() {
    const modal = document.getElementById('staff-booking-detail-modal');
    if (modal) modal.style.display = 'none';
};

function renderStaffDSPagination(totalPages) {
    const div = document.getElementById('staff-ds-pagination');
    if (totalPages <= 1) return div.innerHTML = '';
    
    let html = `<button class="btn-outline-sm" ${staffDSPage === 1 ? 'disabled style="opacity:0.5;"' : ''} onclick="staffDSPage--; applyStaffDSFiltersAndRender()"><i class="fa-solid fa-chevron-left"></i></button>`;
    
    const getPages = (current, total) => {
        if (total <= 6) return Array.from({length: total}, (_, i) => i + 1);
        if (current <= 3) return [1, 2, 3, 4, '...', total];
        if (current >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
        return [1, '...', current - 1, current, current + 1, '...', total];
    };

    getPages(staffDSPage, totalPages).forEach(i => {
        if (i === '...') {
            html += `<span style="padding: 6px 10px; color: var(--text-muted); font-weight: bold;">...</span>`;
        } else {
            html += `<button class="${i === staffDSPage ? 'btn-primary' : 'btn-outline-sm'}" style="padding: 6px 14px;" onclick="staffDSPage=${i}; applyStaffDSFiltersAndRender()">${i}</button>`;
        }
    });

    html += `<button class="btn-outline-sm" ${staffDSPage === totalPages ? 'disabled style="opacity:0.5;"' : ''} onclick="staffDSPage++; applyStaffDSFiltersAndRender()"><i class="fa-solid fa-chevron-right"></i></button>`;
    div.innerHTML = html;
}

// ----------------------------------------------------
// TẠO MODAL CHỐT SÂN RIÊNG CHO STAFF (KHÔNG CÓ NÚT HỦY)
// ----------------------------------------------------
let pendingStaffDSId = null;

function openStaffDSConfirmModal(id) {
    pendingStaffDSId = id;
    let modal = document.getElementById('staff-ds-confirm-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-ds-confirm-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 9999; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 720px; width: 95%; text-align: center; padding: 28px 24px; border-radius: 16px;">
            <h3 style="margin-bottom: 8px; font-size: 1.35rem; font-weight: 800; color: #0f172a;">Chốt trạng thái sân</h3>
            <p style="color: #64748b; margin-bottom: 24px; line-height: 1.5; font-size: 0.94rem;">Vui lòng chọn thao tác xử lý cho lịch đặt sân này.</p>
            <div style="display: flex; justify-content: center; align-items: center; gap: 10px; flex-wrap: wrap;">
                <button type="button" onclick="closeStaffDSConfirmModal()" style="padding: 10px 16px; border-radius: 10px; border: 1px solid #cbd5e1; background: #ffffff; color: #475569; font-weight: 600; font-size: 0.9rem; cursor: pointer;">
                    Đóng
                </button>
                <button type="button" onclick="closeStaffDSConfirmModal(); openAdminRescheduleModal('${id}')" style="padding: 10px 16px; border-radius: 10px; border: 1px solid #bfdbfe; background: #eff6ff; color: #2563eb; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-calendar-day"></i> Dời lịch
                </button>
                <button type="button" onclick="closeStaffDSConfirmModal(); openStaffReportIncidentModal('${id}')" style="padding: 10px 16px; border-radius: 10px; border: 1px solid #fed7aa; background: #fff7ed; color: #ea580c; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-triangle-exclamation"></i> Báo sự cố
                </button>
                <button type="button" onclick="openConfirmStatusActionStaff('KhongDen')" style="padding: 10px 16px; border-radius: 10px; border: 1px solid #cbd5e1; background: #f8fafc; color: #475569; font-weight: 600; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-user-slash"></i> Không đến
                </button>
                <button type="button" onclick="openConfirmStatusActionStaff('HoanThanh')" style="padding: 10px 20px; border-radius: 10px; border: 1px solid #10b981; background: #10b981; color: #ffffff; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 4px 10px rgba(16, 185, 129, 0.25);">
                    <i class="fa-solid fa-check"></i> Hoàn thành
                </button>
            </div>
        </div>`;
    modal.style.display = 'flex';
}

window.openConfirmStatusActionStaff = function(trangThai) {
    closeStaffDSConfirmModal();
    let modal = document.getElementById('staff-final-status-confirm-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-final-status-confirm-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }
    const isComplete = trangThai === 'HoanThanh';
    const item = staffDatSanData.find(b => String(b.ID) === String(pendingStaffDSId) || String(b.MaDatSan) === String(pendingStaffDSId));
    const hdObj = item ? (item.hoa_don_dat_san || item.hoaDonDatSan || null) : null;
    const tongHDItem = hdObj ? Number(hdObj.TongTien || 0) : Number(item?.TongTien || 0);
    const cocHDItem = (hdObj && hdObj.TienDaCoc !== undefined) ? Number(hdObj.TienDaCoc) : Number(item?.TienCoc || 0);
    const daTraDu100 = (tongHDItem > 0 && cocHDItem >= tongHDItem);
    modal.innerHTML = `
        <div class="modal-content" style="max-width: 420px; width: 92%; text-align: center; padding: 26px 22px; border-radius: 16px;">
            <div style="font-size: 3rem; color: ${isComplete ? '#10b981' : '#f59e0b'}; margin-bottom: 10px;">
                <i class="fa-solid ${isComplete ? 'fa-circle-check' : 'fa-user-slash'}"></i>
            </div>
            <h3 style="margin-bottom: 8px; font-size: 1.25rem; font-weight: 800; color: #0f172a;">
                Xác nhận chốt "${isComplete ? 'Hoàn thành' : 'Không đến'}"?
            </h3>
            <p style="color: #64748b; font-size: 0.9rem; line-height: 1.5; margin-bottom: 20px;">
                ${isComplete
                    ? (daTraDu100
                        ? 'Khách đã <strong style="color:#047857;">thanh toán đủ 100% hóa đơn</strong> (Còn thu tại sân: <strong>0đ</strong>). Xác nhận chốt Hoàn thành trận đấu này?'
                        : 'Xác nhận khách đã hoàn thành trận đấu và thanh toán đủ phần còn lại tại sân?')
                    : 'Xác nhận khách không đến nhận sân (vé sẽ chuyển sang Không đến và giữ lại toàn bộ số tiền khách đã thanh toán)?'}
            </p>
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('staff-final-status-confirm-modal').style.display='none'">Hủy bỏ</button>
                <button type="button" class="btn-primary" style="flex: 1.2; padding: 10px; background: ${isComplete ? '#10b981' : '#ea580c'}; border-color: ${isComplete ? '#10b981' : '#ea580c'};" onclick="confirmFinalStatusStaff('${trangThai}', this)">
                    Đồng ý xác nhận
                </button>
            </div>
        </div>
    `;
    modal.style.display = 'flex';
};

window.confirmFinalStatusStaff = async function(trangThai, btnEl = null) {
    const btn = btnEl || document.querySelector('#staff-final-status-confirm-modal .btn-primary');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }
    setModalCancelDisabled('staff-final-status-confirm-modal', true);

    try {
        await executeStaffCapNhatDatSan(trangThai);
    } finally {
        setModalCancelDisabled('staff-final-status-confirm-modal', false);
        const modal = document.getElementById('staff-final-status-confirm-modal');
        if (modal) modal.style.display = 'none';
    }
};

function closeStaffDSConfirmModal() { 
    const modal = document.getElementById('staff-ds-confirm-modal');
    if(modal) modal.style.display = 'none'; 
}

window.openStaffReportIncidentModal = function(id) {
    const item = staffDatSanData.find(b => String(b.ID) === String(id) || String(b.MaDatSan) === String(id));
    if (!item) return;

    let modal = document.getElementById('staff-incident-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-incident-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10030; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }

    const tenSan = item.san_bong ? item.san_bong.TenSan : 'Sân bóng';
    const gioStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';
    const tenKhach = item.ID_NguoiDung ? (item.nguoi_dung?.HoTen || 'Khách hàng') : (item.TenNguoiDat || 'Khách vãng lai');

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 460px; width: 92%; padding: 24px; border-radius: 16px; text-align: left;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; margin-bottom: 14px; border-bottom: 1px solid #e2e8f0;">
                <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800; color: #ea580c;">
                    <i class="fa-solid fa-triangle-exclamation" style="margin-right: 6px;"></i> Báo cáo sự cố lên Quản lý
                </h3>
                <i class="fa-solid fa-xmark" style="cursor: pointer; color: #64748b; font-size: 1.2rem;" onclick="document.getElementById('staff-incident-modal').style.display='none'"></i>
            </div>
            <div style="background: #fff7ed; border: 1px solid #fed7aa; border-radius: 10px; padding: 10px 14px; font-size: 0.86rem; color: #9a3412; margin-bottom: 14px; line-height: 1.55;">
                <div><strong>Sân:</strong> ${tenSan} (${gioStr})</div>
                <div><strong>Khách hàng:</strong> ${tenKhach}</div>
                <div style="font-size: 0.8rem; margin-top: 4px;">* Báo cáo sẽ gửi ngay tới tất cả Quản lý sân để xử lý giảm giá hoặc tặng Voucher đền bù.</div>
            </div>
            <div class="form-group" style="margin-bottom: 18px;">
                <label style="font-weight: 700; font-size: 0.88rem; color: #0f172a; margin-bottom: 6px; display: block;">Mô tả sự cố <span style="color: red;">*</span></label>
                <textarea id="staff-incident-reason" class="form-control" rows="3" placeholder="VD: Hư đèn sân 1 phút 35, khách không thể đá tiếp..." style="width: 100%; resize: none;"></textarea>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 10px;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 18px;" onclick="document.getElementById('staff-incident-modal').style.display='none'">Hủy</button>
                <button type="button" id="btn-submit-staff-incident" class="btn-primary" style="width: auto; padding: 10px 20px; background: #ea580c; border-color: #ea580c;" onclick="submitStaffReportIncident('${id}')">
                    <i class="fa-solid fa-paper-plane"></i> Gửi báo cáo sự cố
                </button>
            </div>
        </div>
    `;
    modal.style.display = 'flex';
};

window.submitStaffReportIncident = async function(id) {
    const lyDo = document.getElementById('staff-incident-reason')?.value.trim() || '';
    if (!lyDo) {
        return showSystemModal('Thiếu thông tin', 'Vui lòng nhập mô tả sự cố!', 'error');
    }

    const btn = document.getElementById('btn-submit-staff-incident');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/dat-san/${id}/bao-su-co`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ ly_do: lyDo })
        });
        const data = await res.json();
        document.getElementById('staff-incident-modal').style.display = 'none';
        if (res.ok && data.success) {
            showSystemModal('Đã gửi báo cáo', data.message, 'success');
        } else {
            showSystemModal('Lỗi', data.message || 'Không thể gửi báo cáo sự cố!', 'error');
        }
    } catch (e) {
        showSystemModal('Lỗi mạng', 'Mất kết nối máy chủ!', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Gửi báo cáo sự cố';
    }
};

function openStaffCancelConfirmModal() {
    closeStaffDSConfirmModal(); // Đóng modal hiện tại
    
    const item = staffDatSanData.find(b => b.ID == pendingStaffDSId);
    if (!item) return;

    let modal = document.getElementById('staff-cancel-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-cancel-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeStaffCancelConfirmModal();
        };
        document.body.appendChild(modal);
    }
    
    const isMember = Boolean(item.ID_NguoiDung);

    if (isMember) {
        // LUỒNG 1: KHÁCH THÀNH VIÊN (Hoàn 100% tiền cọc về Ví)
        const kh = item.nguoi_dung || {};
        const tenKhach = kh.HoTen || 'N/A';
        const tienCocStr = Number(item.TienCoc || 0).toLocaleString('vi-VN') + 'đ';

        modal.innerHTML = `
            <div class="modal-content" style="max-width: 460px; width: 92%; text-align: center; padding: 26px 24px; border-radius: 16px;">
                <div style="font-size: 3.2rem; color: #ef4444; margin-bottom: 10px;"><i class="fa-solid fa-triangle-exclamation"></i></div>
                <h3 style="margin-bottom: 10px; font-size: 1.3rem; font-weight: 800; color: #0f172a;">Xác nhận Hủy Sân</h3>
                <div id="staff-member-cancel-alert" class="modal-alert" style="display: none; margin: 0 0 12px 0; text-align: left;"></div>
                <p style="color: #64748b; margin-bottom: 26px; line-height: 1.6; font-size: 0.92rem;">
                    Khách hàng thành viên: <strong style="color: #0f172a;">${tenKhach}</strong>.<br>
                    Hệ thống sẽ <strong style="color: #0f172a;">HỦY LỊCH</strong> và tự động <strong style="color: #0f172a;">HOÀN TRẢ 100% TIỀN CỌC (${tienCocStr})</strong> vào ví khách hàng.
                </p>
                <div style="display: flex; justify-content: center; gap: 12px;">
                    <button type="button" onclick="closeStaffCancelConfirmModal()" style="flex: 1; padding: 10px 18px; border-radius: 10px; border: 1px solid #cbd5e1; background: #ffffff; color: #475569; font-weight: 600; font-size: 0.92rem; cursor: pointer;">
                        Hủy bỏ
                    </button>
                    <button type="button" id="btn-staff-confirm-member-cancel" onclick="confirmMemberCancelStaff()" style="flex: 1.3; padding: 10px 18px; border-radius: 10px; border: 1px solid #ef4444; background: #ef4444; color: #ffffff; font-weight: 700; font-size: 0.92rem; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px;">
                        Hủy & Hoàn tiền
                    </button>
                </div>
            </div>`;
    } else {
        // LUỒNG 2: KHÁCH VÃNG LAI & ĐẶT SÂN HỘ (Xác thực OTP qua Email)
        const tenGuest = item.TenNguoiDat || item.TenKhachVangLai || 'N/A';
        const sdtGuest = item.SDTNguoiDat || item.SDTKhachVangLai || '';
        const emailGuest = item.EmailNguoiDat || item.EmailKhachVangLai || 'Chưa có';

        modal.innerHTML = `
            <div class="modal-content" style="max-width: 440px; width: 92%; padding: 24px; text-align: left; border-radius: 16px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid #e2e8f0;">
                    <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800; color: #0f172a;"><i class="fa-solid fa-user-check" style="color: #ef4444; margin-right: 6px;"></i> Hủy sân</h3>
                    <i class="fa-solid fa-xmark" style="cursor: pointer; color: #64748b; font-size: 1.15rem;" onclick="closeStaffCancelConfirmModal()"></i>
                </div>

                <div id="staff-guest-cancel-alert" class="modal-alert" style="display: none; margin: 0 0 12px 0;"></div>

                <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; font-size: 0.88rem; line-height: 1.65;">
                    <div>Khách hàng: <strong style="color: #0f172a;">${tenGuest}</strong> (${sdtGuest})</div>
                    <div>Email nhận OTP: <strong style="color: #2563eb;">${emailGuest}</strong></div>
                    <div>Tiền cọc cần hoàn: <strong style="color: #ea580c;">${Number(item.TienCoc).toLocaleString('vi-VN')}đ</strong></div>
                </div>

                <div class="form-group" style="margin-bottom: 20px;">
                    <label style="font-size: 0.86rem; font-weight: 600; color: #1e293b; margin-bottom: 6px; display: block;">Mã xác thực OTP (gửi về Email khách) <span style="color: #ef4444;">*</span></label>
                    <div style="display: flex; gap: 10px; align-items: stretch;">
                        <input type="text" id="staff-guest-cancel-otp" class="form-control" placeholder="Nhập 6 số OTP..." maxlength="6" oninput="this.value=this.value.replace(/\\D/g,''); if(this.value.length===6){ const ab=document.getElementById('staff-guest-cancel-alert'); if(ab && ab.classList.contains('error')) ab.style.display='none'; }" style="flex: 1; font-weight: 700; letter-spacing: 2px; text-align: center; border-radius: 10px;">
                        <button type="button" id="btn-staff-send-guest-otp" onclick="sendGuestCancelOtpStaff('${item.ID}')" style="width: auto; padding: 0 16px; border-radius: 10px; border: 1px solid #bfdbfe; background: #eff6ff; color: #2563eb; font-weight: 700; font-size: 0.86rem; white-space: nowrap; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                            <i class="fa-solid fa-paper-plane"></i> Gửi OTP
                        </button>
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 10px;">
                    <button type="button" onclick="closeStaffCancelConfirmModal()" style="padding: 10px 20px; border-radius: 10px; border: 1px solid #cbd5e1; background: #ffffff; color: #475569; font-weight: 600; font-size: 0.9rem; cursor: pointer;">
                        Đóng
                    </button>
                    <button type="button" id="btn-staff-confirm-guest-cancel" onclick="confirmGuestCancelStaff()" style="padding: 10px 20px; border-radius: 10px; border: 1px solid #ef4444; background: #ef4444; color: #ffffff; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                        <i class="fa-solid fa-check"></i> Xác nhận Hủy & Hoàn cọc
                    </button>
                </div>
            </div>`;
    }

    modal.style.display = 'flex';
}

async function confirmMemberCancelStaff() {
    const alertBox = document.getElementById('staff-member-cancel-alert');
    const btn = document.getElementById('btn-staff-confirm-member-cancel');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    setModalCancelDisabled('staff-cancel-modal', true);

    const ok = await executeStaffCapNhatDatSan('DaHuy', null, alertBox);
    setModalCancelDisabled('staff-cancel-modal', false);
    if (ok) {
        closeStaffCancelConfirmModal();
    } else {
        btn.disabled = false;
        btn.innerHTML = 'Hủy & Hoàn tiền';
    }
}

async function confirmGuestCancelStaff() {
    const otp = document.getElementById('staff-guest-cancel-otp')?.value.trim();
    const alertBox = document.getElementById('staff-guest-cancel-alert');
    if (!otp || otp.length !== 6) {
        alertBox.textContent = 'Vui lòng nhập đủ 6 chữ số OTP!';
        alertBox.className = 'modal-alert error';
        alertBox.style.display = 'block';
        return;
    }

    const btn = document.getElementById('btn-staff-confirm-guest-cancel');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    setModalCancelDisabled('staff-cancel-modal', true);

    const ok = await executeStaffCapNhatDatSan('DaHuy', otp, alertBox);
    setModalCancelDisabled('staff-cancel-modal', false);
    if (ok) {
        closeStaffCancelConfirmModal();
    } else {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-check"></i> Xác nhận Hủy & Hoàn cọc';
    }
}

async function executeStaffCapNhatDatSan(trangThai, otp = null, customAlertBox = null) {
    if (!pendingStaffDSId) return false;
    closeStaffDSConfirmModal(); 

    try {
        const payload = { trang_thai: trangThai };
        if (otp) payload.otp = otp;

        const response = await fetch(`${API_BASE_URL}/admin/dat-san/${pendingStaffDSId}/chot`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` },
            body: JSON.stringify(payload)
        });
        const data = await response.json();
        
        if (response.ok && data.success) {
            // 1. Cập nhật ngay trên mảng local để dòng biến mất / đổi trạng thái tức thì
            const idx = staffDatSanData.findIndex(b => String(b.ID) === String(pendingStaffDSId) || String(b.MaDatSan) === String(pendingStaffDSId));
            if (idx > -1) {
                staffDatSanData[idx].TrangThai = trangThai;
            }
            applyStaffDSFiltersAndRender();
            showStaffDSAlert('Đã cập nhật trạng thái thành công!', true);

            // 2. Đồng bộ ngầm từ server
            loadStaffDanhSachDatSan();
            return true;
        } else {
            if (customAlertBox) {
                customAlertBox.innerHTML = (data.message || 'Lỗi xử lý.').replace(/\n/g, '<br>');
                customAlertBox.className = 'modal-alert error';
                customAlertBox.style.display = 'block';
            } else {
                showStaffDSAlert(data.message || 'Lỗi xử lý.', false);
            }
            return false;
        }
    } catch (e) {
        showStaffDSAlert('Lỗi kết nối máy chủ.', false);
        return false;
    }
}

function closeStaffCancelConfirmModal() {
    const modal = document.getElementById('staff-cancel-modal');
    if (modal) modal.style.display = 'none';
}

async function sendGuestCancelOtpStaff(id) {
    const btn = document.getElementById('btn-staff-send-guest-otp');
    const alertBox = document.getElementById('staff-guest-cancel-alert');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';
    alertBox.style.display = 'none';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/dat-san/${id}/gui-otp-huy-guest`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        alertBox.textContent = data.message;
        alertBox.className = 'modal-alert ' + (data.success ? 'success' : 'error');
        alertBox.style.display = 'block';
    } catch (e) {
        alertBox.textContent = 'Lỗi kết nối máy chủ!';
        alertBox.className = 'modal-alert error';
        alertBox.style.display = 'block';
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Gửi lại OTP';
    }
}

// ======================================================
// QUÉT MÃ QR CHECK-IN VÉ ĐẶT SÂN (NHÂN VIÊN)
// ======================================================
let staffHtml5QrScanner = null;

function ensureHtml5QrcodeLoadedStaff() {
    return new Promise((resolve, reject) => {
        if (window.Html5Qrcode) return resolve();
        const script = document.createElement('script');
        script.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Không thể tải thư viện quét QR'));
        document.head.appendChild(script);
    });
}

window.openStaffQrScannerModal = async function() {
    let modal = document.getElementById('staff-qr-scanner-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-qr-scanner-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10000; align-items: center; justify-content: center;';
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 460px; width: 92%; padding: 0; border-radius: 14px; overflow: hidden; background: #fff;">
            <div style="padding: 16px 20px; background: #0f172a; color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <h3 style="margin: 0; font-size: 1.05rem; font-weight: 700;"><i class="fa-solid fa-qrcode" style="color: #4ade80; margin-right: 8px;"></i>Quét mã QR Vé Đặt Sân</h3>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.2rem; color: #94a3b8;" onclick="closeStaffQrScannerModal()"></i>
            </div>
            <div style="padding: 20px; text-align: center;">
                <div id="staff-qr-reader" style="width: 100%; min-height: 250px; border-radius: 12px; overflow: hidden; border: 2px dashed #cbd5e1; background: #f8fafc; display: flex; align-items: center; justify-content: center;">
                    <span style="color: #64748b; font-size: 0.9rem;"><i class="fa-solid fa-spinner fa-spin"></i> Đang khởi động Camera...</span>
                </div>
                <div id="staff-qr-error" style="display: none; margin-top: 10px; color: #dc2626; font-size: 0.85rem; font-weight: 600;"></div>

                <div style="margin-top: 16px; padding-top: 14px; border-top: 1px dashed #e2e8f0; display: flex; flex-direction: column; gap: 10px;">
                    <label style="display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font-weight: 600; font-size: 0.88rem; cursor: pointer;">
                        <i class="fa-solid fa-image" style="color: var(--primary);"></i> Chọn ảnh vé QR từ máy tính
                        <input type="file" accept="image/*" style="display: none;" onchange="scanStaffQrFromFile(this)">
                    </label>
                </div>
            </div>
        </div>
    `;

    modal.style.display = 'flex';

    try {
        await ensureHtml5QrcodeLoadedStaff();
        staffHtml5QrScanner = new Html5Qrcode("staff-qr-reader");
        await staffHtml5QrScanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            (decodedText) => {
                handleStaffQrResult(decodedText);
            },
            () => {}
        );
    } catch (err) {
        const readerEl = document.getElementById('staff-qr-reader');
        if (readerEl) {
            readerEl.innerHTML = `<div style="padding: 30px 15px; color: #64748b; font-size: 0.88rem;"><i class="fa-solid fa-video-slash" style="font-size: 2rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>Không tìm thấy Camera hoặc chưa cấp quyền.<br>Bạn có thể chọn <strong>ảnh vé QR</strong> bên dưới để quét!</div>`;
        }
    }
};

window.scanStaffQrFromFile = async function(input) {
    if (!input.files || input.files.length === 0) return;
    const imageFile = input.files[0];
    const errEl = document.getElementById('staff-qr-error');
    if (errEl) errEl.style.display = 'none';

    try {
        await ensureHtml5QrcodeLoadedStaff();
        if (staffHtml5QrScanner && staffHtml5QrScanner.isScanning) {
            await staffHtml5QrScanner.stop();
        }
        if (!staffHtml5QrScanner) {
            staffHtml5QrScanner = new Html5Qrcode("staff-qr-reader");
        }
        const decodedText = await staffHtml5QrScanner.scanFile(imageFile, true);
        handleStaffQrResult(decodedText);
    } catch (err) {
        if (errEl) {
            errEl.textContent = 'Không tìm thấy mã QR hợp lệ trong bức ảnh này!';
            errEl.style.display = 'block';
        }
    }
};

window.closeStaffQrScannerModal = async function() {
    const modal = document.getElementById('staff-qr-scanner-modal');
    if (modal) modal.style.display = 'none';
    if (staffHtml5QrScanner) {
        try {
            if (staffHtml5QrScanner.isScanning) await staffHtml5QrScanner.stop();
            staffHtml5QrScanner.clear();
        } catch (e) {}
        staffHtml5QrScanner = null;
    }
};

function handleStaffQrResult(rawText) {
    closeStaffQrScannerModal();
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    const cleaned = String(rawText || '').trim().toUpperCase().replace(/^#/, '');
    const match = cleaned.match(/^(PT|GD)-([A-Z0-9]+)$/);

    if (!match) {
        return showStaffDSAlert(`Mã QR "${rawText}" không đúng định dạng vé DN Football (PT-... hoặc GD-...)!`, false);
    }

    const prefix = match[1];
    const rawCode = match[2];
    const rawNum = rawCode.replace(/\D/g, '').replace(/^0+/, '') || '0';
    const myCumSan = String(currentUser.MaCumSan || currentUser.ID_CumSan);

    if (prefix === 'PT') {
        const booking = staffDatSanData.find(b => {
            if (b.MaGiaiDau || b.ID_GiaiDau) return false;
            if (!b.san_bong || String(b.san_bong.MaCumSan || b.san_bong.ID_CumSan) !== myCumSan) return false;
            const bId = String(b.MaDatSan || b.ID || '').toUpperCase();
            const bNum = bId.replace(/\D/g, '').replace(/^0+/, '') || '0';
            return bId === rawCode || bId === `DS${rawNum.padStart(3, '0')}` || bNum === rawNum;
        });

        const mappedCode = booking ? `PT-${booking.MaDatSan || booking.ID}` : `PT-DS${rawNum.padStart(3, '0')}`;

        staffDSDate = '';
        staffDSFilter = 'All';
        staffDSSearch = mappedCode.toLowerCase();
        staffDSPage = 1;

        if (document.getElementById('staff-ds-date-input')) document.getElementById('staff-ds-date-input').value = '';
        if (document.getElementById('staff-ds-status-select')) document.getElementById('staff-ds-status-select').value = 'All';
        if (document.getElementById('staff-ds-search-input')) document.getElementById('staff-ds-search-input').value = mappedCode;

        applyStaffDSFiltersAndRender();

        if (booking) {
            const noteLegacy = (cleaned !== mappedCode) ? ` (Ánh xạ từ mã cũ #${cleaned})` : '';
            showStaffDSAlert(`Đã quét thành công vé phong trào #${mappedCode}${noteLegacy}!`, true);
            openBookingDetailModalStaff(booking.MaDatSan || booking.ID);
        } else {
            showStaffDSAlert(`Không tìm thấy vé #${mappedCode} (Mã quét: #${cleaned}) tại cơ sở của bạn!`, false);
        }
    } else {
        const tourMatches = staffDatSanData.filter(b => {
            if (!b.san_bong || String(b.san_bong.MaCumSan || b.san_bong.ID_CumSan) !== myCumSan) return false;
            const gId = String(b.MaGiaiDau || b.ID_GiaiDau || '').toUpperCase();
            if (!gId) return false;
            const gNum = gId.replace(/\D/g, '').replace(/^0+/, '') || '0';
            return gId === rawCode || gId === `GDAU${rawNum.padStart(3, '0')}` || gNum === rawNum;
        });

        const actualGiaiId = tourMatches.length > 0
            ? (tourMatches[0].MaGiaiDau || tourMatches[0].ID_GiaiDau)
            : `GDAU${rawNum.padStart(3, '0')}`;
        const mappedCode = `GD-${actualGiaiId}`;

        staffDSDate = '';
        staffDSFilter = 'All';
        staffDSSearch = mappedCode.toLowerCase();
        staffDSPage = 1;

        if (document.getElementById('staff-ds-date-input')) document.getElementById('staff-ds-date-input').value = '';
        if (document.getElementById('staff-ds-status-select')) document.getElementById('staff-ds-status-select').value = 'All';
        if (document.getElementById('staff-ds-search-input')) document.getElementById('staff-ds-search-input').value = mappedCode;

        applyStaffDSFiltersAndRender();

        if (tourMatches.length > 0) {
            const noteLegacy = (cleaned !== mappedCode) ? ` (Ánh xạ từ mã cũ #${cleaned})` : '';
            showStaffDSAlert(`Đã quét Thẻ Giải Đấu #${mappedCode}${noteLegacy} (Tìm thấy ${tourMatches.length} trận đấu)!`, true);
        } else {
            showStaffDSAlert(`Không tìm thấy lịch thi đấu nào của giải #${mappedCode} (Mã quét: #${cleaned}) tại cơ sở của bạn!`, false);
        }
    }
}

// ======================================================
// MODULE: NHÂN VIÊN ĐĂNG KÝ LỊCH LÀM VIỆC
// ======================================================

function getWeekDatesStaff(offsetWeeks = 0) {
    let curr = new Date();
    let first = curr.getDate() - curr.getDay() + 1 + (offsetWeeks * 7); 
    if (curr.getDay() === 0) first -= 7; 
    let monday = new Date(curr.setDate(first));
    
    let dates = [];
    for(let i=0; i<7; i++) {
        let next = new Date(monday);
        next.setDate(monday.getDate() + i);
        
        // FIX LỖI MÚI GIỜ: Lấy chính xác ngày theo Local
        const yyyy = next.getFullYear();
        const mm = String(next.getMonth() + 1).padStart(2, '0');
        const dd = String(next.getDate()).padStart(2, '0');

        dates.push({
            dbDate: `${yyyy}-${mm}-${dd}`,
            display: `${dd}/${mm}`,
            dayName: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][next.getDay()]
        });
    }
    return dates;
}

function renderLichLamViecStaff() {
    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const menuLink = document.getElementById('menu-lichlamviec');
    if (menuLink) menuLink.classList.add('active');

    // Tạo HTML cho Dropdown chọn tháng (Dùng cho tab Lịch sử)
    let thangOptions = '';
    const startYear = 2024;
    const currentYear = new Date().getFullYear();
    const currentMonth = String(new Date().getMonth() + 1).padStart(2, '0');
    const currentThangNam = `${currentMonth}-${currentYear}`;

    for (let y = currentYear; y >= startYear; y--) {
        for (let m = 12; m >= 1; m--) {
            const mm = String(m).padStart(2, '0');
            const val = `${mm}-${y}`;
            const selected = val === currentThangNam ? 'selected' : '';
            thangOptions += `<option value="${val}" ${selected}>Tháng ${mm}/${y}</option>`;
        }
    }

    const contentArea = document.querySelector('.admin-content');
    contentArea.innerHTML = `
        <div class="page-header staff-hero-header">
            <div>
                <div class="staff-hero-badge"><i class="fa-solid fa-calendar-week"></i> Điều phối Ca Trực</div>
                <h1 class="page-title">Lịch làm việc của bạn</h1>
                <p class="text-muted">Đăng ký ca làm tuần tới (Thứ 2 - Thứ 7), theo dõi lịch trực tuần này và tra cứu bảng công hàng tháng</p>
            </div>
            <div style="background: #ffffff; border: 1px solid #bbf7d0; color: #15803d; padding: 8px 14px; border-radius: 10px; font-size: 0.84rem; font-weight: 700; display: inline-flex; align-items: center; gap: 8px;">
                <i class="fa-solid fa-building-user"></i> Cơ sở: ${window.currentClusterNameStaff || 'Đang trực'}
            </div>
        </div>

        <div class="panel">
            <!-- THANH TABS -->
            <div style="display: flex; gap: 20px; border-bottom: 1px solid var(--border); margin-bottom: 20px; padding: 0 20px;">
                <button class="nav-tab active" onclick="switchStaffCalTab('staff-cal-next', this)" style="padding: 15px 10px; border: none; background: transparent; font-weight: 600; cursor: pointer; border-bottom: 2px solid var(--primary); color: var(--primary);">Đăng ký Tuần Sau</button>
                <button class="nav-tab" onclick="switchStaffCalTab('staff-cal-current', this)" style="padding: 15px 10px; border: none; background: transparent; font-weight: 600; cursor: pointer; color: var(--text-muted);">Lịch Tuần Này</button>
                <button class="nav-tab" onclick="switchStaffCalTab('staff-cal-history', this)" style="padding: 15px 10px; border: none; background: transparent; font-weight: 600; cursor: pointer; color: var(--text-muted);">Lịch Sử Ca Làm</button>
            </div>

            <!-- LƯỚI 1: TUẦN SAU (ĐỂ ĐĂNG KÝ) -->
            <div id="staff-cal-next" class="tab-pane active" style="padding: 0 20px 20px 20px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; position: relative;">
                    <!-- Phần Quy tắc đăng ký -->
                    <div style="position: relative; display: flex; align-items: center;">
                        <span style="font-weight: 600; color: var(--text-dark); font-size: 0.95rem;">Quy tắc đăng ký</span>
                        <i id="btn-show-rules" class="fa-solid fa-circle-exclamation" style="color: #f59e0b; cursor: pointer; font-size: 1.15rem; margin-left: 6px; transition: 0.2s;" onclick="toggleStaffRules(event)"></i>
                        <!-- Khung Modal Quy tắc -->
                        <div id="staff-rules-box" style="display: none; position: absolute; top: 25px; left: 0; background: white; border: 1px solid var(--border); box-shadow: 0 4px 15px rgba(0,0,0,0.1); border-radius: 8px; width: 410px; padding: 15px; z-index: 100;" onclick="event.stopPropagation()">
                            <h4 style="margin: 0 0 10px 0; color: var(--primary); font-size: 0.95rem; display: flex; align-items: center; gap: 6px;">
                                <i class="fa-solid fa-clipboard-list"></i> Quy định xếp ca
                            </h4>
                            <ul style="margin: 0; padding-left: 20px; font-size: 0.85rem; color: var(--text-muted); line-height: 1.6;">
                                <li>Chỉ được phép thao tác từ <strong>Thứ 2 đến Thứ 7</strong>.</li>
                                <li>Hệ thống <strong>khóa đăng ký</strong> vào 00:00 sáng Chủ Nhật.</li>
                                <li>Sau khi Quản lý chốt (Đã duyệt), không thể tự ý hủy ca.</li>
                                <li>Có việc đột xuất phải báo trực tiếp với Quản lý sân.</li>
                            </ul>
                        </div>
                    </div>
                    <button id="btn-submit-staff-schedule" class="btn-primary" onclick="submitStaffSchedule()"><i class="fa-solid fa-paper-plane"></i> Gửi lịch làm việc</button>
                </div>
                <div id="grid-staff-next-week">Đang tải...</div>
            </div>

            <!-- LƯỚI 2: TUẦN HIỆN TẠI -->
            <div id="staff-cal-current" class="tab-pane" style="display: none; padding: 0 20px 20px 20px;">
                <div style="display: flex; gap: 20px; align-items: flex-start; overflow: hidden;">
                    <div style="flex: 1; min-width: 0; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px;" class="schedule-scroll-wrapper">
                        <div id="grid-staff-current-week">Đang tải...</div>
                    </div>
                    <div style="width: 300px; flex-shrink: 0; background: #f8fafc; border: 1px solid var(--border); border-radius: 8px; padding: 15px;">
                        <h4 style="margin: 0 0 15px 0; color: var(--primary); font-size: 1rem;"><i class="fa-solid fa-user-clock"></i> Các ca của bạn tuần này</h4>
                        <div id="my-shifts-list">Đang tải...</div>
                    </div>
                </div>
            </div>

            <!-- LƯỚI 3: LỊCH SỬ CA LÀM THEO THÁNG (MỚI) -->
            <div id="staff-cal-history" class="tab-pane" style="display: none; padding: 0 20px 20px 20px;">
                <div style="display: flex; gap: 15px; margin-bottom: 20px; align-items: center;">
                    <div style="font-weight: 600; color: var(--text-dark);">Chọn tháng:</div>
                    <select class="form-control" style="width: 200px; font-weight: bold; color: var(--primary);" id="staff-history-thangnam" onchange="handleStaffHistoryFilter()">
                        ${thangOptions}
                    </select>
                    <button class="btn-outline-sm" onclick="loadStaffHistoryData()"><i class="fa-solid fa-rotate-right"></i> Tải lại</button>
                    <span style="font-size: 0.82rem; color: #64748b; margin-left: auto;"><i class="fa-solid fa-circle-info" style="color: var(--primary);"></i> Nhấp vào từng ca để xem báo cáo năng suất & xuất PDF</span>
                </div>
                
                <div class="table-responsive">
                    <table class="admin-table">
                        <thead style="background: #F8FAFC;">
                            <tr>
                                <th>Ngày làm việc</th>
                                <th>Thông tin Ca</th>
                                <th style="text-align: center;">Trạng thái Duyệt</th>
                                <th style="text-align: center;">Điểm danh</th>
                                <th style="text-align: right;">Phạt / Thưởng</th>
                                <th style="text-align: right;">Ghi chú</th>
                            </tr>
                        </thead>
                        <tbody id="staff-history-tbody">
                            <tr><td colspan="5" class="text-center" style="padding: 40px;"><i class="fa-solid fa-spinner fa-spin text-primary"></i> Đang tải...</td></tr>
                        </tbody>
                    </table>
                </div>
                <div id="staff-history-pagination" style="display: flex; justify-content: center; gap: 8px; margin-top: 15px;"></div>
            </div>
        </div>
    `;

    // Mặc định load Tab đăng ký tuần sau
    loadStaffCalendarData(1, 'grid-staff-next-week');
}

function switchStaffCalTab(tabId, element) {
    const tabs = element.parentElement.children;
    for (let i = 0; i < tabs.length; i++) {
        tabs[i].classList.remove('active');
        tabs[i].style.borderBottom = 'none';
        tabs[i].style.color = 'var(--text-muted)';
    }
    element.classList.add('active');
    element.style.borderBottom = '2px solid var(--primary)';
    element.style.color = 'var(--primary)';

    document.getElementById('staff-cal-next').style.display = 'none';
    document.getElementById('staff-cal-current').style.display = 'none';
    document.getElementById('staff-cal-history').style.display = 'none';
    
    document.getElementById(tabId).style.display = 'block';

    if (tabId === 'staff-cal-current') {
        loadStaffCalendarData(0, 'grid-staff-current-week');
    } else if (tabId === 'staff-cal-next') {
        loadStaffCalendarData(1, 'grid-staff-next-week');
    } else if (tabId === 'staff-cal-history') {
        // Biến toàn cục lưu tháng hiện tại nếu chưa chọn
        if(!window.currentStaffHistoryThangNam) {
            window.currentStaffHistoryThangNam = document.getElementById('staff-history-thangnam').value;
        }
        loadStaffHistoryData();
    }
}

// Khai báo mảng lưu trữ tạm thời các ca nhân viên vừa đăng ký/chỉnh sửa
let pendingStaffShifts = [];
// Biến đánh dấu xem người dùng có thực hiện thay đổi nào chưa
let isStaffScheduleChanged = false;

async function loadStaffCalendarData(weekOffset, containerId) {
    const container = document.getElementById(containerId);
    const dates = getWeekDatesStaff(weekOffset);
    const tuNgay = dates[0].dbDate;
    const denNgay = dates[6].dbDate;
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));

    try {
        const [caRes, lichRes] = await Promise.all([
            fetch(`${API_BASE_URL}/ca-lam-viec?tu_ngay=${tuNgay}&den_ngay=${denNgay}`),
            fetch(`${API_BASE_URL}/lich-lam-viec?tu_ngay=${tuNgay}&den_ngay=${denNgay}`)
        ]);

        const caData = (await caRes.json()).data || [];
        const lichJson = await lichRes.json();
        let lichData = lichJson.data || [];
        const hasEmergencyUnlock = lichJson.quyen_khan_cap === true;

        // TRỘN DỮ LIỆU LOCAL: Đưa các ca vừa đăng ký tạm thời vào mảng lichData để hiển thị lên lưới
        pendingStaffShifts.forEach(pending => {
            lichData = lichData.filter(l => !(String(l.ID_CaLamViec) === String(pending.id_ca_lam_viec) && l.NgayLam === pending.ngay_lam && String(l.ID_NhanVien) === String(currentUser.ID)));
            
            // Nếu không phải là lệnh xóa, ta thêm vào mảng hiển thị với trạng thái DangKy
            if (!pending.is_delete) {
                lichData.push({
                    ID_CaLamViec: pending.id_ca_lam_viec,
                    NgayLam: pending.ngay_lam,
                    ID_NhanVien: currentUser.ID,
                    TrangThaiXepLich: 'DangKy',
                    GhiChu: pending.ghi_chu,
                    nhan_vien: { HoTen: currentUser.HoTen }
                });
            }
        });

        if (caData.length === 0) {
            container.innerHTML = `<div class="modal-alert error" style="display:block;">Cơ sở chưa có cấu hình ca làm việc.</div>`;
            return;
        }

        // Logic ẩn/hiện nút Gửi Lịch dựa vào biến isStaffScheduleChanged
        if (weekOffset === 1) {
            const isLocked = lichData.some(l => l.TrangThaiXepLich === 'DaDuyet' && String(l.ID_NhanVien) !== String(currentUser.ID)); 
            const isPastDeadline = new Date().getDay() === 0; // Chủ Nhật
            const btnSubmit = document.getElementById('btn-submit-staff-schedule');
            
            if (isLocked && !hasEmergencyUnlock) {
                btnSubmit.innerHTML = '<i class="fa-solid fa-lock"></i> Đã khóa đăng ký';
                btnSubmit.disabled = true;
                btnSubmit.classList.add('btn-disabled');
            } else if (isPastDeadline && !hasEmergencyUnlock) {
                // Nếu là Chủ Nhật VÀ KHÔNG được Quản lý mở khẩn cấp -> Khóa
                btnSubmit.innerHTML = '<i class="fa-solid fa-clock"></i> Hết hạn đăng ký (Chỉ từ T2 - T7)';
                btnSubmit.disabled = true;
                btnSubmit.classList.add('btn-disabled');
                btnSubmit.style.opacity = '0.7';
                btnSubmit.style.cursor = 'not-allowed';
            } else if (!isStaffScheduleChanged) {
                btnSubmit.innerHTML = hasEmergencyUnlock 
                    ? '<i class="fa-solid fa-paper-plane"></i> Gửi lịch (Lượt mở khẩn cấp 1 lần)' 
                    : '<i class="fa-solid fa-paper-plane"></i> Gửi lịch làm việc';
                btnSubmit.disabled = true;
                btnSubmit.classList.remove('btn-disabled');
                btnSubmit.style.opacity = '0.5';
                btnSubmit.style.cursor = 'not-allowed';
            } else {
                btnSubmit.innerHTML = hasEmergencyUnlock 
                    ? '<i class="fa-solid fa-paper-plane"></i> Gửi lịch (Lượt mở khẩn cấp 1 lần)' 
                    : '<i class="fa-solid fa-paper-plane"></i> Gửi lịch làm việc';
                btnSubmit.disabled = false;
                btnSubmit.classList.remove('btn-disabled');
                btnSubmit.style.opacity = '1';
                btnSubmit.style.cursor = 'pointer';
            }
        }

        let html = `
            <div class="schedule-scroll-wrapper" style="width: 100%; overflow-x: auto; border-radius: 8px; border: 1px solid var(--border);">
                <table class="admin-table table-bordered" style="min-width: 1000px; width: 100%; margin: 0; border: none;">
                    <thead style="background: #F8FAFC;">
                        <tr>
                            <th style="width: 125px; min-width: 125px; text-align: center;">CA LÀM</th>
                            ${dates.map(d => `<th style="text-align: center;">${d.dayName}<br><small style="color:var(--text-muted); font-weight:normal;">${d.display}</small></th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
        `;

        let myShiftsArray = [];

        caData.forEach(ca => {
            const timeStr = (ca.GioBatDau && ca.GioKetThuc) ? `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}` : '';
            const timeLabel = timeStr ? `<div style="font-size: 0.72rem; font-weight: 500; color: var(--text-muted); margin-top: 2px; white-space: nowrap;">${timeStr}</div>` : '';
            html += `<tr><td style="width: 125px; min-width: 125px; padding: 10px 8px; text-align: center; font-weight: bold; background: #f8fafc; border-right: 1px solid var(--border);">${ca.TenCa}${timeLabel}</td>`;
            
            dates.forEach(date => {
                const shifts = lichData.filter(l => String(l.ID_CaLamViec) === String(ca.ID) && l.NgayLam === date.dbDate);
                const approvedCount = shifts.filter(s => s.TrangThaiXepLich === 'DaDuyet').length;
                const reqCount = ca.SoLuongNhanVien;
                
                let bgColor = '#fff';
                let borderColor = '#e2e8f0';
                if (approvedCount === 0) { bgColor = '#fef2f2'; borderColor = '#fca5a5'; } 
                else if (approvedCount < reqCount) { bgColor = '#fffbeb'; borderColor = '#fde68a'; } 
                else { bgColor = '#ecfdf5'; borderColor = '#a7f3d0'; } 

                // Tách riêng: Lấy ca của tôi để vẽ danh sách (Box tổng hợp) bên tay phải
                const myShift = shifts.find(s => String(s.ID_NhanVien) === String(currentUser.ID));
                
                // Nếu tìm thấy ca của mình ở Tuần hiện tại, đẩy cục data đó vào mảng
                if (myShift && weekOffset === 0 && myShift.TrangThaiXepLich === 'DaDuyet') {
                    myShiftsArray.push({
                        dateObj: date, // Chứa { dbDate, display, dayName }
                        caObj: ca,     // Chứa { TenCa, GioBatDau, ... }
                        shiftObj: myShift // Chứa { CongViec, ... }
                    });
                }

                let staffHtml = '';

                // KIỂM TRA ĐANG Ở TUẦN NÀO ĐỂ HIỂN THỊ
                if (weekOffset === 0) {
                    // ==========================================
                    // LƯỚI TUẦN HIỆN TẠI: HIỂN THỊ DANH SÁCH TOÀN BỘ NHÂN VIÊN
                    // ==========================================
                    const displayShifts = shifts.filter(s => s.TrangThaiXepLich === 'DaDuyet');

                    staffHtml = displayShifts.map(s => {
                        const isMyShift = String(s.ID_NhanVien) === String(currentUser.ID);
                        const isPending = s.TrangThaiXepLich === 'DangKy';
                        const isRejected = s.TrangThaiXepLich === 'TuChoi';

                        let color = '#047857'; // Xanh ngọc (DaDuyet)
                        let icon = 'fa-check';
                        let roleStr = s.CongViec ? (s.CongViec === 'ThuNgan' ? 'TN' : 'PV') : '';
                        let noteStr = s.GhiChu && isMyShift ? ` <span style="font-style:italic; font-weight:normal; opacity:0.8;">(${s.GhiChu})</span>` : '';
                        let nameDisplay = isMyShift ? 'Tôi' : (s.nhan_vien ? s.nhan_vien.HoTen : 'N/A');
                        
                        let bgStyle = '';
                        if (isMyShift && s.TrangThaiXepLich === 'DaDuyet') {
                            bgStyle = 'background: #d1fae5; padding: 2px 4px; border-radius: 4px;'; // Highlight nền xanh nhạt cho ca của mình
                        }

                        if (isPending) {
                            color = '#b45309'; icon = 'fa-hourglass-half'; 
                            bgStyle = 'background: #fef3c7; padding: 2px 4px; border-radius: 4px;';
                            roleStr = ''; // Chưa duyệt nên ẩn vị trí
                            nameDisplay = 'Bạn đăng ký';
                        } else if (isRejected) {
                            color = '#b91c1c'; icon = 'fa-xmark'; 
                            bgStyle = 'background: #fee2e2; padding: 2px 4px; border-radius: 4px; text-decoration: line-through;';
                            roleStr = '';
                            nameDisplay = 'Bị từ chối';
                        }

                        let rightEl = roleStr ? `<strong>[${roleStr}]</strong>` : '';
                        
                        // XỬ LÝ LỖI GIAO DIỆN (Cắt chuỗi thông minh, chống tràn)
                        const fullText = `${nameDisplay}${noteStr.replace(/<[^>]*>?/gm, '')}`; // Bỏ thẻ HTML để đưa vào tooltip (title)

                        return `
                            <div style="font-size: 0.8rem; color: ${color}; margin-bottom: 4px; display: flex; justify-content: space-between; align-items: center; gap: 8px; ${bgStyle}" title="${fullText}">
                                <div style="display: flex; align-items: center; min-width: 0; flex: 1;">
                                    <i class="fa-solid ${icon}" style="margin-right: 4px; flex-shrink: 0;"></i> 
                                    <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-block; max-width: 100%;">${nameDisplay}${noteStr}</span>
                                </div>
                                <div style="flex-shrink: 0;">${rightEl}</div>
                            </div>`;
                    }).join('');

                    if (displayShifts.length === 0) staffHtml = `<div style="font-size: 0.8rem; color: #94a3b8; text-align: center;">Chưa có người</div>`;
                } else {
                    // ==========================================
                    // LƯỚI TUẦN SAU: CHỈ HIỂN THỊ TRẠNG THÁI CỦA BẢN THÂN
                    // ==========================================
                    if (myShift) {
                        let noteStr = myShift.GhiChu ? ` <span style="font-style:italic; font-weight:normal; opacity:0.8;">(${myShift.GhiChu})</span>` : '';
                        if (myShift.TrangThaiXepLich === 'DangKy') {
                            staffHtml = `<div style="margin-top:5px; background: #fef3c7; color:#b45309; padding: 4px; border-radius:4px; font-size:0.75rem; text-align:left; font-weight:bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="Đang chờ duyệt ${myShift.GhiChu ? '- '+myShift.GhiChu : ''}"><i class="fa-solid fa-hourglass-half"></i> Bạn đăng ký${noteStr}</div>`;
                        } else if (myShift.TrangThaiXepLich === 'DaDuyet') {
                            const role = myShift.CongViec ? (myShift.CongViec === 'ThuNgan' ? 'TN' : 'PV') : '?';
                            
                            staffHtml = `
                            <div style="margin-top:5px; background: #d1fae5; color:#047857; padding: 4px; border-radius:4px; font-size:0.75rem; display: flex; justify-content: space-between; align-items: center;" title="Đã duyệt ${myShift.GhiChu ? '- '+myShift.GhiChu : ''}">
                                <div style="font-weight:bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"><i class="fa-solid fa-check"></i> Đã duyệt${noteStr}</div>
                                <strong style="flex-shrink: 0; margin-left: 5px;">[${role}]</strong>
                            </div>`;
                        } else if (myShift.TrangThaiXepLich === 'TuChoi') {
                            staffHtml = `<div style="margin-top:5px; background: #fee2e2; color:#b91c1c; padding: 4px; border-radius:4px; font-size:0.75rem; text-align:left; font-weight:bold; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="Bị từ chối ${myShift.GhiChu ? '- '+myShift.GhiChu : ''}"><i class="fa-solid fa-xmark"></i> Bị từ chối${noteStr}</div>`;
                        }
                    }
                }

                // Giao diện ô lưới chỉ trỏ chuột được nếu tuần sau chưa bị khóa
                const isClickable = (weekOffset === 1 && document.getElementById('btn-submit-staff-schedule').innerHTML.includes('paper-plane'));
                const pointerStyle = isClickable ? 'cursor: pointer; transition: 0.2s;' : '';
                const hoverLogic = isClickable ? `onmouseover="this.style.filter='brightness(0.95)'" onmouseout="this.style.filter='brightness(1)'"` : '';
                
                const currentNote = myShift ? (myShift.GhiChu || '') : '';
                // Cho phép click để mở modal nạp dữ liệu cũ
                const clickEvent = isClickable 
                    ? `onclick="openStaffRegisterModal('${ca.ID}', '${ca.TenCa}', '${date.dbDate}', '${date.display}', '${currentNote}', ${myShift !== undefined}, '${timeStr}', ${Number(ca.LuongThuNgan || 0)}, ${Number(ca.LuongPhucVu || 0)})"` 
                    : '';

                html += `
                    <td style="background: ${bgColor}; border: 1px solid ${borderColor}; ${pointerStyle} vertical-align: top;" ${hoverLogic} ${clickEvent}>
                        <div style="font-size: 0.75rem; font-weight: bold; text-align: right; margin-bottom: 5px; color: var(--text-muted);">${approvedCount}/${reqCount}</div>
                        ${staffHtml}
                    </td>
                `;
            });
            html += `</tr>`;
        });

        html += `</tbody></table></div>`;
        container.innerHTML = html;

        if (weekOffset === 0) {
            let myShiftsHtml = '';
            
            // 1. Sắp xếp mảng: Ưu tiên Ngày trước, nếu cùng ngày thì ưu tiên Giờ Bắt Đầu (Sáng trước, Tối sau)
            myShiftsArray.sort((a, b) => {
                // So sánh theo ngày (Ví dụ: 2026-10-12 và 2026-10-13)
                if (a.dateObj.dbDate !== b.dateObj.dbDate) {
                    return new Date(a.dateObj.dbDate) - new Date(b.dateObj.dbDate);
                }
                // Nếu cùng 1 ngày, so sánh tiếp đến Giờ Bắt Đầu ca (Ví dụ: 07:00 và 15:00)
                return a.caObj.GioBatDau.localeCompare(b.caObj.GioBatDau);
            });

            // 2. Chạy vòng lặp để sinh chuỗi HTML từ mảng đã sắp xếp
            myShiftsArray.forEach(item => {
                const roleName = item.shiftObj.CongViec === 'ThuNgan' ? 'Thu Ngân' : 'Phục Vụ';
                myShiftsHtml += `
                    <div style="background: white; border: 1px solid #e2e8f0; border-left: 4px solid var(--primary); padding: 10px; margin-bottom: 10px; border-radius: 6px;">
                        <div style="font-weight: bold; color: var(--text-dark); margin-bottom: 4px;">${item.dateObj.dayName} - ${item.dateObj.display}</div>
                        <div style="font-size: 0.85rem; color: var(--primary);"><i class="fa-regular fa-clock"></i> ${item.caObj.TenCa}</div>
                        <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 4px;"><i class="fa-solid fa-user-tag"></i> Vị trí: ${roleName}</div>
                    </div>
                `;
            });

            // 3. Đổ ra giao diện
            const listEl = document.getElementById('my-shifts-list');
            if (listEl) listEl.innerHTML = myShiftsHtml || '<div style="color:var(--text-muted); font-size:0.85rem;">Bạn không có ca nào tuần này.</div>';
        }

    } catch (e) {
        container.innerHTML = `<div class="modal-alert error" style="display:block;">Lỗi kết nối máy chủ!</div>`;
    }
}

// Mở Modal ghi chú
function openStaffRegisterModal(caId, tenCa, ngayLam, displayDate, currentNote, isAlreadyRegistered, timeStr = '', luongTN = 0, luongPV = 0) {
    const infoEl = document.getElementById('staff-reg-shift-info');
    infoEl.innerHTML = `
        <div style="margin-bottom: 10px;">
            <strong style="color: var(--text-dark); font-size: 1rem;">${tenCa}</strong>
            ${timeStr ? `<span style="color: var(--primary); font-weight: 600;"> (${timeStr})</span>` : ''} 
            &bull; Ngày <strong>${displayDate}</strong>
        </div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; text-align: left;">
            <div style="border-right: 1px dashed #cbd5e1; padding-right: 8px;">
                <div style="font-size: 0.74rem; color: #64748b; font-weight: 600;"><i class="fa-solid fa-cash-register" style="color: #0284c7; margin-right: 4px;"></i>Vị trí Thu Ngân</div>
                <div style="font-size: 0.95rem; font-weight: 800; color: #0284c7; margin-top: 2px;">${Number(luongTN).toLocaleString('vi-VN')}đ <span style="font-size: 0.72rem; font-weight: 500; color: #64748b;">/ca</span></div>
            </div>
            <div style="padding-left: 4px;">
                <div style="font-size: 0.74rem; color: #64748b; font-weight: 600;"><i class="fa-solid fa-shirt" style="color: #16a34a; margin-right: 4px;"></i>Vị trí Phục Vụ</div>
                <div style="font-size: 0.95rem; font-weight: 800; color: #16a34a; margin-top: 2px;">${Number(luongPV).toLocaleString('vi-VN')}đ <span style="font-size: 0.72rem; font-weight: 500; color: #64748b;">/ca</span></div>
            </div>
        </div>
    `;

    document.getElementById('staff-reg-ca-id').value = caId;
    document.getElementById('staff-reg-date').value = ngayLam;
    document.getElementById('staff-reg-note').value = currentNote; 
    
    const modal = document.getElementById('staff-register-shift-modal');
    const btnCancel = document.getElementById('btn-cancel-staff-reg');
    const btnSubmit = modal.querySelector('.btn-primary');

    // Chỉnh lại style cho nút "Hủy bỏ" (đóng modal) cho sang trọng, rõ viền
    const btnCloseModal = modal.querySelector('button[onclick*="staff-register-shift-modal"]');
    if (btnCloseModal) {
        btnCloseModal.style.cssText = 'width: auto; padding: 10px 22px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #475569; font-weight: 600; font-size: 0.9rem; cursor: pointer; transition: all 0.2s ease;';
        btnCloseModal.onmouseover = function() { this.style.background = '#f1f5f9'; this.style.borderColor = '#94a3b8'; this.style.color = '#0f172a'; };
        btnCloseModal.onmouseout = function() { this.style.background = '#ffffff'; this.style.borderColor = '#cbd5e1'; this.style.color = '#475569'; };
    }
    
    if (btnCancel) {
        if (isAlreadyRegistered) {
            btnCancel.style.display = 'inline-block';
            btnCancel.style.cssText = 'width: auto; padding: 10px 18px; border-radius: 8px; border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; font-weight: 600; font-size: 0.9rem; cursor: pointer; transition: 0.2s;';
            btnCancel.onclick = function() { executeStaffRegisterShift(true); };
            btnSubmit.innerHTML = 'Cập nhật ghi chú';
        } else {
            btnCancel.style.display = 'none';
            btnSubmit.innerHTML = 'Xác nhận Đăng ký';
        }
    }

    modal.style.display = 'flex';
}

// Hàm Xử lý Lưu Tạm Giao Diện (Đánh dấu isStaffScheduleChanged = true)
function executeStaffRegisterShift(isDelete = false) {
    const caId = document.getElementById('staff-reg-ca-id').value;
    const ngayLam = document.getElementById('staff-reg-date').value;
    const note = document.getElementById('staff-reg-note').value.trim();
    
    // Ghi nhận đã có thay đổi để Lưới bật sáng nút "Gửi lịch làm việc"
    isStaffScheduleChanged = true;

    // Loại bỏ ca này ra khỏi mảng tạm trước để tránh trùng lặp
    pendingStaffShifts = pendingStaffShifts.filter(p => !(String(p.id_ca_lam_viec) === String(caId) && p.ngay_lam === ngayLam));
    
    if (!isDelete) {
        // Hành động: Đăng ký mới hoặc Cập nhật ghi chú
        pendingStaffShifts.push({
            id_ca_lam_viec: caId,
            ngay_lam: ngayLam,
            ghi_chu: note,
            is_delete: false
        });
    } else {
        // Hành động: Xóa ca
        pendingStaffShifts.push({
            id_ca_lam_viec: caId,
            ngay_lam: ngayLam,
            is_delete: true
        });
    }

    document.getElementById('staff-register-shift-modal').style.display = 'none';
    loadStaffCalendarData(1, 'grid-staff-next-week'); 
}

// GỬI HÀNG LOẠT LÊN SERVER BAO GỒM CẢ LỆNH THÊM/SỬA VÀ XÓA
async function submitStaffSchedule() {
    if (pendingStaffShifts.length === 0) {
        return showSystemModal("Thông báo", "Bạn chưa có thay đổi nào để gửi.", "error");
    }

    const btn = document.getElementById('btn-submit-staff-schedule');
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    btn.disabled = true;

    try {
        // Tách làm 2 mảng: Mảng Đăng ký/Sửa và Mảng Xóa
        const shiftsToAddUpdate = pendingStaffShifts.filter(p => !p.is_delete);
        const shiftsToDelete = pendingStaffShifts.filter(p => p.is_delete);

        const promises = [];

        // 1. Chạy vòng lặp gọi API Đăng ký mới / Cập nhật ghi chú
        shiftsToAddUpdate.forEach(payload => {
            promises.push(
                fetch(`${API_BASE_URL}/lich-lam-viec/dang-ky`, {
                    method: 'POST',
                    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` },
                    body: JSON.stringify({
                        id_ca_lam_viec: payload.id_ca_lam_viec,
                        ngay_lam: payload.ngay_lam,
                        ghi_chu: payload.ghi_chu
                    })
                }).then(res => res.json())
            );
        });

        // 2. Chạy vòng lặp gọi API Xóa (Hủy đăng ký)
        shiftsToDelete.forEach(payload => {
            promises.push(
                // Đẩy tham số id_ca_lam_viec và ngay_lam trực tiếp lên URL
                fetch(`${API_BASE_URL}/lich-lam-viec/dang-ky?id_ca_lam_viec=${payload.id_ca_lam_viec}&ngay_lam=${payload.ngay_lam}`, {
                    method: 'DELETE',
                    headers: { 'Accept': 'application/json', 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` }
                    // Không dùng body cho method DELETE
                }).then(res => res.json())
            );
        });

        // Hứng toàn bộ phản hồi từ Backend
        const results = await Promise.all(promises);

        // Kiểm tra xem có API nào bị từ chối (success = false) không
        const hasError = results.some(res => !res.success);

        if (hasError) {
            // Lấy thông báo lỗi đầu tiên tìm thấy để báo cho nhân viên
            const errorMsg = results.find(res => !res.success)?.message || "Một số thay đổi không thể lưu.";
            showSystemModal("Có lỗi xảy ra", errorMsg, "error");
        } else {
            // Thành công hoàn toàn: Xóa mảng tạm, tắt cờ trạng thái, báo thành công
            pendingStaffShifts = [];
            isStaffScheduleChanged = false;

            // Nếu đang gửi vào Chủ Nhật (lượt mở khẩn cấp 1 lần) -> Thu hồi quyền ngay sau khi gửi xong
            if (new Date().getDay() === 0) {
                await fetch(`${API_BASE_URL}/lich-lam-viec/hoan-tat-khan-cap`, {
                    method: 'POST',
                    headers: { 'Accept': 'application/json', 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` }
                });
            }
            
            showSystemModal("Thành công", "Đã đồng bộ lịch làm việc của bạn lên hệ thống.", "success");
        }

        loadStaffCalendarData(1, 'grid-staff-next-week'); 

    } catch(e) {
        showSystemModal("Mất kết nối", "Lỗi kết nối máy chủ!", "error");
        btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Gửi lịch làm việc';
        btn.disabled = false;
    }
}

// ======================================================
// LOGIC: BẬT / TẮT QUY TẮC ĐĂNG KÝ CA CHO NHÂN VIÊN
// ======================================================

// Hàm bật/tắt popup hộp thoại quy tắc
window.toggleStaffRules = function(event) {
    event.stopPropagation(); // Ngăn không cho sự kiện click lan ra ngoài document
    const ruleBox = document.getElementById('staff-rules-box');
    if (ruleBox) {
        if (ruleBox.style.display === 'none' || ruleBox.style.display === '') {
            ruleBox.style.display = 'block';
        } else {
            ruleBox.style.display = 'none';
        }
    }
};

// Bắt sự kiện click toàn màn hình để tự động đóng box nếu click ra ngoài
document.addEventListener('click', function(event) {
    const ruleBox = document.getElementById('staff-rules-box');
    const btnShow = document.getElementById('btn-show-rules');
    
    // Nếu hộp thoại đang bật
    if (ruleBox && ruleBox.style.display === 'block') {
        // Kiểm tra vị trí chuột: Nếu click KHÔNG nằm trong ruleBox VÀ KHÔNG phải click vào cái dấu chấm than
        if (!ruleBox.contains(event.target) && event.target !== btnShow) {
            ruleBox.style.display = 'none';
        }
    }
});

// ======================================================
// MODULE: NHÂN VIÊN ĐIỂM DANH CA LÀM VIỆC (CHECK-IN)
// ======================================================
function renderDiemDanhNhanCa() {
    document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
    const menuLink = document.getElementById('menu-nhangiaoca');
    if (menuLink) menuLink.classList.add('active');

    const todayFmt = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    const contentArea = document.querySelector('.admin-content');
    contentArea.innerHTML = `
        <div class="page-header staff-hero-header">
            <div>
                <div class="staff-hero-badge"><i class="fa-solid fa-fingerprint"></i> Chấm Công Điện Tử</div>
                <h1 class="page-title">Điểm danh Ca làm việc</h1>
                <p class="text-muted">Nhấn điểm danh khi bắt đầu ca trực hôm nay (Mở điểm danh trước giờ vào ca tối đa 30 phút).</p>
            </div>
            <div style="background: #ffffff; border: 1px solid #cbd5e1; color: #334155; padding: 8px 16px; border-radius: 10px; font-size: 0.86rem; font-weight: 700; display: inline-flex; align-items: center; gap: 8px;">
                <i class="fa-regular fa-calendar-check" style="color: var(--primary);"></i> ${todayFmt}
            </div>
        </div>

        <div id="diemdanh-container" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 20px;">
            <div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-muted);">
                <i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem;"></i><br><br>Đang tải ca làm việc hôm nay...
            </div>
        </div>
    `;

    loadDanhSachCaHomNay();
}

async function loadDanhSachCaHomNay() {
    const container = document.getElementById('diemdanh-container');
    if (!container) return;

    const todayStr = new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().substring(0, 10);
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));

    try {
        const lichRes = await fetch(`${API_BASE_URL}/lich-lam-viec?tu_ngay=${todayStr}&den_ngay=${todayStr}`);
        const res = await lichRes.json();

        if (res.success) {
            const myShifts = (res.data || []).filter(l => String(l.ID_NhanVien) === String(currentUser.ID) && l.TrangThaiXepLich === 'DaDuyet');

            if (myShifts.length === 0) {
                container.innerHTML = `
                    <div style="grid-column: 1 / -1; min-height: calc(100vh - 250px); background: linear-gradient(135deg, #ecfdf5 0%, #ffffff 50%, #eff6ff 100%); border: 1.5px solid #86efac; border-radius: 20px; padding: 48px 32px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; box-shadow: 0 12px 32px rgba(16, 185, 129, 0.08); position: relative; overflow: hidden;">
                        
                        <!-- Vòng tròn trang trí nền -->
                        <div style="position: absolute; top: -60px; right: -60px; width: 220px; height: 220px; border-radius: 50%; background: radial-gradient(circle, rgba(16, 185, 129, 0.12) 0%, rgba(16, 185, 129, 0) 70%); pointer-events: none;"></div>
                        <div style="position: absolute; bottom: -70px; left: -50px; width: 250px; height: 250px; border-radius: 50%; background: radial-gradient(circle, rgba(59, 130, 246, 0.1) 0%, rgba(59, 130, 246, 0) 70%); pointer-events: none;"></div>

                        <!-- Icon chính nổi bật -->
                        <div style="width: 92px; height: 92px; border-radius: 26px; background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: #ffffff; display: flex; align-items: center; justify-content: center; font-size: 2.6rem; margin-bottom: 20px; box-shadow: 0 10px 25px rgba(16, 185, 129, 0.3); border: 4px solid #ffffff;">
                            <i class="fa-solid fa-mug-hot"></i>
                        </div>

                        <!-- Badge trạng thái -->
                        <span style="display: inline-flex; align-items: center; gap: 6px; background: #dcfce7; color: #15803d; border: 1px solid #86efac; padding: 5px 14px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px;">
                            <i class="fa-solid fa-sparkles"></i> Ngày nghỉ ca trực
                        </span>

                        <!-- Tiêu đề & Lời nhắn -->
                        <h2 style="color: #0f172a; font-size: 1.55rem; font-weight: 800; margin: 0 0 8px 0;">
                            Hôm nay bạn không có ca làm việc nào!
                        </h2>
                        <p style="color: #475569; font-size: 0.98rem; max-width: 540px; line-height: 1.6; margin: 0 0 28px 0;">
                            Hệ thống ghi nhận bạn không có lịch phân công trực đã duyệt trong ngày hôm nay. Hãy dành thời gian nghỉ ngơi, nạp lại năng lượng cho các ca làm việc tiếp theo nhé!
                        </p>

                        <!-- 3 Thẻ thông tin tóm tắt trực quan -->
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; width: 100%; max-width: 780px; margin-bottom: 30px; text-align: left;">
                            <div style="background: rgba(255, 255, 255, 0.9); border: 1px solid #bbf7d0; border-left: 4px solid #10b981; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                                <div style="font-size: 0.78rem; font-weight: 700; color: #059669; text-transform: uppercase; margin-bottom: 4px;">
                                    <i class="fa-solid fa-calendar-day"></i> Ca trực hôm nay
                                </div>
                                <div style="font-size: 1.05rem; font-weight: 800; color: #0f172a;">0 ca phân công</div>
                                <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">Không cần chấm công hôm nay</div>
                            </div>

                            <div style="background: rgba(255, 255, 255, 0.9); border: 1px solid #bae6fd; border-left: 4px solid #0284c7; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                                <div style="font-size: 0.78rem; font-weight: 700; color: #0284c7; text-transform: uppercase; margin-bottom: 4px;">
                                    <i class="fa-regular fa-clock"></i> Quy định chấm công
                                </div>
                                <div style="font-size: 1.05rem; font-weight: 800; color: #0f172a;">Mở trước 30 phút</div>
                                <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">Điểm danh đúng giờ khi có ca</div>
                            </div>

                            <div style="background: rgba(255, 255, 255, 0.9); border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 14px; padding: 14px 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                                <div style="font-size: 0.78rem; font-weight: 700; color: #d97706; text-transform: uppercase; margin-bottom: 4px;">
                                    <i class="fa-solid fa-calendar-plus"></i> Đăng ký tuần tới
                                </div>
                                <div style="font-size: 1.05rem; font-weight: 800; color: #0f172a;">Thứ 2 &rarr; Thứ 7</div>
                                <div style="font-size: 0.8rem; color: #64748b; margin-top: 2px;">Khóa sổ vào 00:00 Chủ Nhật</div>
                            </div>
                        </div>

                        <!-- Cụm nút lối tắt điều hướng nhanh -->
                        <div style="display: flex; gap: 14px; flex-wrap: wrap; justify-content: center;">
                            <button type="button" class="btn-primary" style="padding: 12px 24px; border-radius: 12px; font-weight: 700; font-size: 0.94rem; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 6px 16px rgba(16, 185, 129, 0.25);" onclick="renderLichLamViecStaff()">
                                <i class="fa-solid fa-calendar-week"></i> Xem & Đăng ký lịch làm việc
                            </button>
                            <button type="button" class="btn-outline" style="padding: 12px 22px; border-radius: 12px; font-weight: 700; font-size: 0.94rem; background: #ffffff; border: 1.5px solid #cbd5e1; color: #334155; display: inline-flex; align-items: center; gap: 8px;" onclick="renderManHinhThuNgan()">
                                <i class="fa-solid fa-cash-register" style="color: var(--primary);"></i> Về Màn hình Thu ngân
                            </button>
                        </div>
                    </div>`;
                return;
            }

            let html = '';
            myShifts.forEach(shift => {
                const ca = shift.ca_lam_viec || shift.caLamViec;
                if (!ca) return;

                const role = shift.CongViec === 'ThuNgan' ? 'Thu Ngân' : 'Phục Vụ';
                const timeStr = `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}`;

                let statusHtml = '';
                let actionHtml = '';
                let borderStyle = '';

                if (shift.TrangThaiDiemDanh === 'ChuaLam') {
                    borderStyle = 'border-top: 4px solid #f59e0b;';
                    statusHtml = `<span style="background: #fef3c7; color: #b45309; padding: 4px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: bold;">Chưa điểm danh</span>`;
                    actionHtml = `<button class="btn-primary" style="width: 100%; margin-top: 15px; padding: 12px; font-size: 1rem;" onclick="executeDiemDanh('${shift.ID}', event)"><i class="fa-solid fa-fingerprint" style="margin-right: 8px;"></i> ĐIỂM DANH NHẬN CA</button>`;
                } else if (shift.TrangThaiDiemDanh === 'DaLam') {
                    borderStyle = 'border-top: 4px solid #10b981;';
                    const treHtml = shift.SoPhutDiMuon > 0 ? `<br><small style="color: #ef4444; font-weight: 500;">Đi muộn ${formatMinutesToHours(shift.SoPhutDiMuon)}</small>` : '';
                    statusHtml = `<div style="text-align:right;"><span style="background: #d1fae5; color: #047857; padding: 4px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: bold;"><i class="fa-solid fa-circle-check"></i> Đã điểm danh</span>${treHtml}</div>`;
                    actionHtml = `<div style="text-align: center; margin-top: 15px; padding: 12px; background: #ecfdf5; border-radius: 8px; color: #047857; font-weight: bold;"><i class="fa-solid fa-user-check"></i> Bạn đã điểm danh có mặt trong ca này</div>`;
                } else if (shift.TrangThaiDiemDanh === 'VangMat') {
                    borderStyle = 'border-top: 4px solid #ef4444;';
                    statusHtml = `<span style="background: #fee2e2; color: #b91c1c; padding: 4px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: bold;"><i class="fa-solid fa-xmark"></i> Vắng mặt</span>`;
                    actionHtml = `<div style="text-align: center; margin-top: 15px; padding: 12px; background: #fef2f2; border-radius: 8px; color: #ef4444; font-weight: bold;">Ca này đã bị chốt vắng mặt</div>`;
                }

                html += `
                    <div class="panel" style="padding: 20px; ${borderStyle} box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 15px;">
                            <div>
                                <h3 style="margin: 0 0 5px 0; color: var(--primary); font-size: 1.2rem;">${ca.TenCa}</h3>
                                <div style="font-size: 0.9rem; color: var(--text-dark);"><i class="fa-regular fa-clock" style="color: #94a3b8; width: 16px;"></i> ${timeStr}</div>
                            </div>
                            ${statusHtml}
                        </div>
                        <div style="font-size: 0.95rem; color: var(--text-muted); margin-bottom: 10px;">
                            <i class="fa-solid fa-user-tag" style="color: #94a3b8; width: 16px;"></i> Vị trí: <strong style="color: var(--text-dark);">${role}</strong>
                        </div>
                        ${actionHtml}
                    </div>
                `;
            });

            container.innerHTML = html;
        }
    } catch(e) {
        container.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 20px; color: red;">Lỗi kết nối máy chủ!</div>`;
    }
}

async function executeDiemDanh(idLich, event) {
    const btn = event.currentTarget;
    const originalText = btn.innerHTML;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    btn.disabled = true;

    try {
        const response = await fetch(`${API_BASE_URL}/lich-lam-viec/${idLich}/diem-danh`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` }
        });
        const data = await response.json();

        if (response.ok && data.success) {
            showSystemModal("Thành công!", data.message, "success");
            loadDanhSachCaHomNay();
        } else {
            showSystemModal("Lỗi điểm danh", data.message, "error");
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    } catch(e) {
        showSystemModal("Lỗi mạng", "Không kết nối được server.", "error");
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
}

// Hàm chuyển đổi số phút sang định dạng "X giờ Y phút"
function formatMinutesToHours(minutes) {
    if (minutes <= 0) return '';
    if (minutes < 60) return `${minutes} phút`;
    
    const hours = Math.floor(minutes / 60);
    const remainMinutes = minutes % 60;
    
    if (remainMinutes === 0) {
        return `${hours}h`;
    }
    return `${hours}h${remainMinutes}p`;
}

// ======================================================
// MODULE: NHÂN VIÊN - XEM LỊCH SỬ CA LÀM
// ======================================================
let allStaffHistoryData = [];
let staffHistoryPage = 1;
const staffHistoryItemsPerPage = 7; // Hiển thị 7 ca 1 trang cho gọn
window.currentStaffHistoryThangNam = '';

function handleStaffHistoryFilter() {
    window.currentStaffHistoryThangNam = document.getElementById('staff-history-thangnam').value;
    staffHistoryPage = 1; // Reset về trang 1
    loadStaffHistoryData();
}

async function loadStaffHistoryData() {
    const tbody = document.getElementById('staff-history-tbody');
    tbody.innerHTML = `<tr><td colspan="6" class="text-center" style="padding: 40px; text-align: center;"><i class="fa-solid fa-spinner fa-spin text-primary"></i> Đang tải dữ liệu...</td></tr>`;
    document.getElementById('staff-history-pagination').innerHTML = '';

    // LẤY MẶC ĐỊNH LÀ THÁNG HIỆN TẠI NẾU CHƯA CÓ
    if (!window.currentStaffHistoryThangNam) {
        const today = new Date();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const yyyy = today.getFullYear();
        window.currentStaffHistoryThangNam = `${mm}-${yyyy}`;
        // Gán ngược lại vào Select để UI đồng bộ
        const sel = document.getElementById('staff-history-thangnam');
        if (sel) sel.value = window.currentStaffHistoryThangNam;
    }

    const thangNam = window.currentStaffHistoryThangNam; 
    const parts = thangNam.split('-');
    const m = parts[0];
    const y = parts[1];
    
    // Tìm ngày đầu và ngày cuối của tháng đó
    const firstDay = `${y}-${m}-01`;
    // Lấy ngày cuối bằng cách lùi 1 ngày từ tháng tiếp theo
    const lastDayObj = new Date(y, m, 0); 
    const lastDay = `${y}-${m}-${String(lastDayObj.getDate()).padStart(2, '0')}`;

    try {
        const response = await fetch(`${API_BASE_URL}/lich-lam-viec?tu_ngay=${firstDay}&den_ngay=${lastDay}`, {
            headers: { 'Authorization': `Bearer ${sessionStorage.getItem('dn_football_token')}` }
        });
        
        const res = await response.json();
        
        if (res.success) {
            const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
            
            // CHỈ LẤY CA CỦA MÌNH & CÓ TRẠNG THÁI ĐIỂM DANH LÀ ĐÃ LÀM HOẶC VẮNG MẶT
            allStaffHistoryData = (res.data || []).filter(item => 
                String(item.ID_NhanVien) === String(currentUser.ID) &&
                (item.TrangThaiDiemDanh === 'DaLam' || item.TrangThaiDiemDanh === 'VangMat')
            );
            
            // Sắp xếp ngày giảm dần (Mới nhất lên đầu)
            allStaffHistoryData.sort((a, b) => new Date(b.NgayLam) - new Date(a.NgayLam));

            renderStaffHistoryPagination();
        } else {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger">${res.message}</td></tr>`;
        }
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger">Lỗi kết nối máy chủ!</td></tr>`;
    }
}

function renderStaffHistoryPagination() {
    const totalPages = Math.ceil(allStaffHistoryData.length / staffHistoryItemsPerPage) || 1;
    if (staffHistoryPage > totalPages) staffHistoryPage = totalPages;

    const startIdx = (staffHistoryPage - 1) * staffHistoryItemsPerPage;
    const pageData = allStaffHistoryData.slice(startIdx, startIdx + staffHistoryItemsPerPage);

    const tbody = document.getElementById('staff-history-tbody');
    
    if (pageData.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 40px; text-align: center;">Tháng này bạn chưa đăng ký ca nào hoặc đơn đã bị từ chối.</td></tr>`;
        document.getElementById('staff-history-pagination').innerHTML = '';
        return;
    }

    let html = '';
    pageData.forEach(item => {
        const ca = item.ca_lam_viec || item.caLamViec || {};
        
        // --- 1. Thời gian ---
        const d = new Date(item.NgayLam);
        const dateStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
        const dayName = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()];
        const timeStr = ca.GioBatDau ? `${ca.GioBatDau.substring(0,5)} - ${ca.GioKetThuc.substring(0,5)}` : '';
        
        // --- 2. Thông tin ca ---
        const tenCa = ca.TenCa || 'Không rõ';
        const role = item.CongViec === 'ThuNgan' ? 'Thu Ngân' : 'Phục Vụ';

        // --- 3. Trạng thái Duyệt (Trạng thái xếp lịch) ---
        let bgDuyet = '', iconDuyet = '', txtDuyet = '';
        if (item.TrangThaiXepLich === 'DaDuyet') {
            bgDuyet = 'background: #d1fae5; color: #047857;'; iconDuyet = '<i class="fa-solid fa-check"></i>'; txtDuyet = 'Đã duyệt';
        } else if (item.TrangThaiXepLich === 'DangKy') {
            bgDuyet = 'background: #fef3c7; color: #b45309;'; iconDuyet = '<i class="fa-solid fa-hourglass-half"></i>'; txtDuyet = 'Chờ duyệt';
        }

        // --- 4. Điểm danh ---
        let bgDiemDanh = '', iconDiemDanh = '', txtDiemDanh = '';
        if (item.TrangThaiDiemDanh === 'DaLam') {
            bgDiemDanh = 'background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0;'; iconDiemDanh = '<i class="fa-solid fa-circle-check"></i>'; txtDiemDanh = 'Đã làm';
            if (item.SoPhutDiMuon > 0) txtDiemDanh += ` (Trễ ${item.SoPhutDiMuon}p)`;
        } else if (item.TrangThaiDiemDanh === 'VangMat') {
            bgDiemDanh = 'background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca;'; iconDiemDanh = '<i class="fa-solid fa-circle-xmark"></i>'; txtDiemDanh = 'Vắng mặt';
        } else {
            bgDiemDanh = 'background: #f8fafc; color: #94a3b8; border: 1px dashed #cbd5e1;'; iconDiemDanh = '<i class="fa-solid fa-minus"></i>'; txtDiemDanh = 'Chưa diễn ra';
        }

        const displayDiemDanh = item.TrangThaiXepLich === 'DaDuyet'
            ? `<span style="padding: 4px 10px; border-radius: 20px; font-size: 0.8rem; font-weight: 600; display: inline-block; white-space: nowrap; ${bgDiemDanh}">${iconDiemDanh} ${txtDiemDanh}</span>`
            : `<span style="color: #cbd5e1; font-size: 0.85rem;">-</span>`;

        // --- 5. Tiền Thưởng / Phạt ---
        let thuongPhatHtml = '';
        if (item.TienPhat > 0) thuongPhatHtml += `<div style="color: #ef4444; font-size: 0.85rem; font-weight: bold; margin-bottom: 2px;">- ${Number(item.TienPhat).toLocaleString('vi-VN')}đ</div>`;
        if (item.TienThuong > 0) thuongPhatHtml += `<div style="color: #10b981; font-size: 0.85rem; font-weight: bold; margin-bottom: 2px;">+ ${Number(item.TienThuong).toLocaleString('vi-VN')}đ</div>`;
        if (!thuongPhatHtml) thuongPhatHtml = '<span style="color: #cbd5e1;">-</span>';

        // --- 6. Ghi chú ---
        let ghiChuHtml = '';
        if (item.GhiChu) ghiChuHtml += `<div style="font-size: 0.8rem; color: #64748b; font-style: italic;">Bạn: ${item.GhiChu}</div>`;
        if (item.LyDoDieuChinh) ghiChuHtml += `<div style="font-size: 0.8rem; color: #ef4444; font-style: italic; margin-top: 4px;">QL: ${item.LyDoDieuChinh}</div>`;
        if (!ghiChuHtml) ghiChuHtml = '<span style="color: #cbd5e1;">-</span>';

        const shiftRowId = item.ID || item.MaLichLamViec;
        html += `
            <tr onclick="openStaffShiftReportModal('${shiftRowId}')"
                style="border-bottom: 1px solid #f1f5f9; cursor: pointer; transition: background-color 0.15s;"
                onmouseover="this.style.backgroundColor='#f0fdf4'"
                onmouseout="this.style.backgroundColor=''"
                title="Nhấp để xem báo cáo năng suất & xuất PDF ca này">
                <td>
                    <strong style="color: var(--text-dark);">${dayName}</strong><br>
                    <span style="font-size: 0.85rem; color: var(--text-muted);">${dateStr}</span>
                </td>
                <td style="white-space: nowrap;">
                    <div style="display: inline-flex; align-items: baseline; gap: 5px; white-space: nowrap;">
                        <strong style="color: var(--primary);">${tenCa}</strong>
                        ${timeStr ? `<span style="font-size: 0.78rem; color: #64748b; white-space: nowrap;">(${timeStr})</span>` : ''}
                    </div>
                    <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 2px; white-space: nowrap;">
                        <i class="fa-solid fa-user-tag"></i> Vị trí: ${role}
                    </div>
                </td>
                <td style="text-align: center;">
                    <span style="padding: 4px 8px; border-radius: 4px; font-size: 0.8rem; font-weight: bold; ${bgDuyet}">${iconDuyet} ${txtDuyet}</span>
                </td>
                <td style="text-align: center;">
                    ${displayDiemDanh}
                </td>
                <td style="text-align: right;">
                    ${thuongPhatHtml}
                </td>
                <td style="text-align: right;">
                    ${ghiChuHtml}
                </td>
            </tr>
        `;
    });
    tbody.innerHTML = html;

    // Vẽ phân trang
    const div = document.getElementById('staff-history-pagination');
    if (totalPages <= 1) return div.innerHTML = '';
    
    let pageHtml = `<button class="btn-outline-sm" ${staffHistoryPage === 1 ? 'disabled style="opacity:0.5;"' : ''} onclick="staffHistoryPage--; renderStaffHistoryPagination()"><i class="fa-solid fa-chevron-left"></i></button>`;
    
    const getPages = (current, total) => {
        if (total <= 5) return Array.from({length: total}, (_, i) => i + 1);
        if (current <= 3) return [1, 2, 3, '...', total];
        if (current >= total - 2) return [1, '...', total - 2, total - 1, total];
        return [1, '...', current, '...', total];
    };

    getPages(staffHistoryPage, totalPages).forEach(i => {
        if (i === '...') {
            pageHtml += `<span style="padding: 6px 10px; color: var(--text-muted); font-weight: bold;">...</span>`;
        } else {
            pageHtml += `<button class="${i === staffHistoryPage ? 'btn-primary' : 'btn-outline-sm'}" style="padding: 6px 14px;" onclick="staffHistoryPage=${i}; renderStaffHistoryPagination()">${i}</button>`;
        }
    });

    pageHtml += `<button class="btn-outline-sm" ${staffHistoryPage === totalPages ? 'disabled style="opacity:0.5;"' : ''} onclick="staffHistoryPage++; renderStaffHistoryPagination()"><i class="fa-solid fa-chevron-right"></i></button>`;
    div.innerHTML = pageHtml;
}

let staffModalReviewsData = [];
let staffModalReviewSort = 'all';
let staffModalReviewPage = 1;
const STAFF_REVIEWS_PER_PAGE = 6;

window.renderStaffAverageStars = function(avgScore, fontSize = '1rem') {
    const score = Math.max(0, Math.min(5, Number(avgScore) || 0));
    let html = `<div style="display: inline-flex; align-items: center; gap: 3px; font-size: ${fontSize}; line-height: 1; margin: 5px 0;" title="${score.toFixed(1)} / 5.0 sao">`;
    for (let i = 1; i <= 5; i++) {
        const fillPct = Math.max(0, Math.min(1, score - (i - 1))) * 100;
        html += `
            <span style="position: relative; display: inline-block; color: #cbd5e1;">
                <i class="fa-solid fa-star"></i>
                <span style="position: absolute; top: 0; left: 0; width: ${fillPct}%; overflow: hidden; color: #f59e0b; white-space: nowrap;">
                    <i class="fa-solid fa-star"></i>
                </span>
            </span>
        `;
    }
    html += `</div>`;
    return html;
};

window.openStaffClusterReviewsModal = async function(idCumSan, tenCumSan) {
    let modal = document.getElementById('cluster-reviews-view-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cluster-reviews-view-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) modal.style.display = 'none';
        };
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 600px; width: 94%; padding: 0; border-radius: 16px; overflow: hidden; background: #fff; max-height: 88vh; display: flex; flex-direction: column;">
            <div style="padding: 16px 22px; background: #0f172a; color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <h3 style="margin: 0; font-size: 1.1rem; font-weight: 700;"><i class="fa-solid fa-star" style="color: #fbbf24; margin-right: 8px;"></i>Đánh giá: ${tenCumSan}</h3>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.2rem; color: #94a3b8;" onclick="document.getElementById('cluster-reviews-view-modal').style.display='none'"></i>
            </div>
            <div id="cluster-reviews-body" style="padding: 20px; overflow-y: auto; flex: 1;">
                <div style="text-align: center; padding: 30px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 1.8rem; color: var(--primary);"></i></div>
            </div>
        </div>
    `;
    modal.style.display = 'flex';

    try {
        const res = await fetch(`${API_BASE_URL}/danh-gia?id_cum_san=${idCumSan}`);
        const data = await res.json();
        const bodyEl = document.getElementById('cluster-reviews-body');

        if (!data.success || data.tong_so === 0) {
            bodyEl.innerHTML = `
                <div style="text-align: center; padding: 40px 20px; color: #64748b;">
                    <i class="fa-regular fa-comment-dots" style="font-size: 2.8rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
                    Chưa có đánh giá nào cho cụm sân này.
                </div>`;
            return;
        }

        staffModalReviewsData = data.data || [];
        staffModalReviewSort = 'all';
        staffModalReviewPage = 1;

        bodyEl.innerHTML = `
            <div style="display: flex; align-items: center; gap: 18px; background: #fffbeb; border: 1px solid #fde68a; padding: 16px; border-radius: 12px; margin-bottom: 14px;">
                <div style="text-align: center; padding-right: 18px; border-right: 1px dashed #fcd34d;">
                    <div style="font-size: 2.2rem; font-weight: 800; color: #d97706; line-height: 1;">${Number(data.trung_binh).toFixed(1)}<span style="font-size: 1rem; color: #92400e;">/5</span></div>
                    ${renderStaffAverageStars(data.trung_binh, '1rem')}
                    <div style="font-size: 0.78rem; color: #78350f; font-weight: 600;">${data.tong_so} đánh giá</div>
                </div>
                <div style="flex: 1; font-size: 0.8rem; color: #475569;">
                    ${[5,4,3,2,1].map(s => {
                        const count = data.phan_bo_sao[s] || 0;
                        const pct = data.tong_so > 0 ? Math.round((count / data.tong_so) * 100) : 0;
                        return `
                            <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 3px;">
                                <span style="width: 32px; font-weight: 600;">${s} ⭐</span>
                                <div style="flex: 1; height: 7px; background: #fef3c7; border-radius: 99px; overflow: hidden;">
                                    <div style="width: ${pct}%; height: 100%; background: #f59e0b;"></div>
                                </div>
                                <span style="width: 24px; text-align: right;">${count}</span>
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>

            <div id="staff-review-filter-btns" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9;"></div>
            <div id="staff-review-items-box"></div>
            <div id="staff-review-pagination" style="display: flex; justify-content: center; align-items: center; gap: 6px; margin-top: 14px; padding-top: 10px;"></div>
        `;

        renderStaffModalReviewsList();
    } catch (e) {
        document.getElementById('cluster-reviews-body').innerHTML = `<div style="color:red; text-align:center;">Lỗi tải đánh giá!</div>`;
    }
};

window.setStaffModalReviewSort = function(sortType) {
    staffModalReviewSort = sortType;
    staffModalReviewPage = 1;
    renderStaffModalReviewsList();
};

window.changeStaffModalReviewPage = function(page) {
    staffModalReviewPage = page;
    renderStaffModalReviewsList();
};

function renderStaffModalReviewsList() {
    const filterBox = document.getElementById('staff-review-filter-btns');
    const listBox = document.getElementById('staff-review-items-box');
    const pageBox = document.getElementById('staff-review-pagination');
    if (!listBox) return;

    const buttons = [
        { key: 'all', label: 'Tất cả' },
        { key: 'newest', label: 'Mới nhất' },
        { key: 'highest', label: 'Cao nhất' },
        { key: 'lowest', label: 'Thấp nhất' }
    ];

    if (filterBox) {
        filterBox.innerHTML = buttons.map(b => {
            const active = staffModalReviewSort === b.key;
            const style = active
                ? 'background: var(--primary); color: #fff; border: 1px solid var(--primary);'
                : 'background: #f8fafc; color: #475569; border: 1px solid #cbd5e1;';
            return `<button type="button" onclick="setStaffModalReviewSort('${b.key}')" style="${style} padding: 6px 13px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; cursor: pointer; transition: 0.15s;">${b.label}</button>`;
        }).join('');
    }

    let sorted = [...staffModalReviewsData];
    if (staffModalReviewSort === 'newest' || staffModalReviewSort === 'all') {
        sorted.sort((a, b) => new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0));
    } else if (staffModalReviewSort === 'highest') {
        sorted.sort((a, b) => Number(b.SoSao) - Number(a.SoSao) || (new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0)));
    } else if (staffModalReviewSort === 'lowest') {
        sorted.sort((a, b) => Number(a.SoSao) - Number(b.SoSao) || (new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0)));
    }

    const totalPages = Math.ceil(sorted.length / STAFF_REVIEWS_PER_PAGE) || 1;
    if (staffModalReviewPage > totalPages) staffModalReviewPage = totalPages;
    const startIdx = (staffModalReviewPage - 1) * STAFF_REVIEWS_PER_PAGE;
    const pageItems = sorted.slice(startIdx, startIdx + STAFF_REVIEWS_PER_PAGE);

    listBox.innerHTML = pageItems.map(r => {
        const stars = '★'.repeat(Number(r.SoSao)) + '☆'.repeat(5 - Number(r.SoSao));
        const tenKhach = r.nguoi_dung?.HoTen || 'Khách hàng';
        const idGiaiDau = r.dat_san?.ID_GiaiDau || r.dat_san?.giai_dau?.ID || null;
        const tenGiaiDau = r.dat_san?.giai_dau?.TenGiaiDau || '';
        const tenSan = r.dat_san?.san_bong?.TenSan || 'Sân bóng';

        const tagHtml = idGiaiDau
            ? `<span style="font-weight:600; font-size:0.76rem; color:#4338ca; background:#eef2ff; border:1px solid #c7d2fe; padding:2px 8px; border-radius:6px; margin-left:6px;"><i class="fa-solid fa-trophy"></i> ${tenGiaiDau ? `Giải đấu: ${tenGiaiDau}` : 'Giải đấu'} &bull; #GD-${idGiaiDau}</span>`
            : `<span style="font-weight:500; font-size:0.78rem; color:#64748b; background:#f1f5f9; padding:2px 8px; border-radius:6px; margin-left:6px;">${tenSan} &bull; Vé #PT-${r.ID_DatSan}</span>`;

        const d = r.NgayTao ? new Date(r.NgayTao) : null;
        const dateStr = d ? `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}` : '';

        return `
            <div style="border-bottom: 1px solid #f1f5f9; padding: 12px 0;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; flex-wrap: wrap; gap: 4px;">
                    <div><strong style="color: #0f172a; font-size: 0.94rem;">${tenKhach}</strong>${tagHtml}</div>
                    <span style="font-size: 0.78rem; color: #94a3b8;">${dateStr}</span>
                </div>
                <div style="color: #f59e0b; font-size: 0.95rem; letter-spacing: 1px; margin-bottom: 5px;">${stars}</div>
                <div style="color: #334155; font-size: 0.9rem; line-height: 1.5;">${r.NoiDung ? r.NoiDung : '<span style="color:#94a3b8; font-style:italic;">(Khách hàng không để lại bình luận)</span>'}</div>
            </div>
        `;
    }).join('');

    if (pageBox) {
        if (totalPages <= 1) {
            pageBox.innerHTML = '';
        } else {
            let pHtml = `<button class="btn-outline-sm" ${staffModalReviewPage === 1 ? 'disabled style="opacity:0.4;cursor:not-allowed;"' : ''} onclick="changeStaffModalReviewPage(${staffModalReviewPage - 1})" style="padding: 5px 10px;"><i class="fa-solid fa-chevron-left"></i></button>`;
            for (let i = 1; i <= totalPages; i++) {
                const active = i === staffModalReviewPage;
                pHtml += `<button class="${active ? 'btn-primary' : 'btn-outline-sm'}" style="padding: 5px 12px;" onclick="changeStaffModalReviewPage(${i})">${i}</button>`;
            }
            pHtml += `<button class="btn-outline-sm" ${staffModalReviewPage === totalPages ? 'disabled style="opacity:0.4;cursor:not-allowed;"' : ''} onclick="changeStaffModalReviewPage(${staffModalReviewPage + 1})" style="padding: 5px 10px;"><i class="fa-solid fa-chevron-right"></i></button>`;
            pageBox.innerHTML = pHtml;
        }
    }
}

async function syncStaffClusterRatingRealtime(idCumSan) {
    try {
        const res = await fetch(`${API_BASE_URL}/danh-gia?id_cum_san=${idCumSan}`);
        const data = await res.json();
        if (!data.success) return;

        // 1. Cập nhật nút "Đánh giá cơ sở: X.X (Y đánh giá)" trên Màn hình Thu Ngân (nếu đang đứng ở trang Thu Ngân)
        const ratingBtn = document.querySelector('button[onclick^="openStaffClusterReviewsModal"]');
        if (ratingBtn) {
            const countStar = Number(data.tong_so || 0);
            const avgStar = countStar > 0 ? Number(data.trung_binh || 0).toFixed(1) : '0.0';
            ratingBtn.innerHTML = `
                <i class="fa-solid fa-star" style="color: #f59e0b; font-size: 1.1rem;"></i>
                <span>Đánh giá cơ sở: <strong>${avgStar}</strong> (${countStar} đánh giá)</span>
            `;
        }

        // 2. Nếu Nhân viên đang mở Modal xem đánh giá -> Cập nhật trực tiếp danh sách & biểu đồ sao
        const modal = document.getElementById('cluster-reviews-view-modal');
        if (modal && modal.style.display === 'flex') {
            if (!document.getElementById('staff-review-items-box') && data.tong_so > 0) {
                openStaffClusterReviewsModal(idCumSan, window.currentClusterNameStaff || 'Cơ sở');
                return;
            }
            staffModalReviewsData = data.data || [];
            const summaryBox = document.querySelector('#cluster-reviews-body > div:first-child');
            if (summaryBox && data.tong_so > 0) {
                summaryBox.innerHTML = `
                    <div style="text-align: center; padding-right: 18px; border-right: 1px dashed #fcd34d;">
                        <div style="font-size: 2.2rem; font-weight: 800; color: #d97706; line-height: 1;">${Number(data.trung_binh).toFixed(1)}<span style="font-size: 1rem; color: #92400e;">/5</span></div>
                        ${renderStaffAverageStars(data.trung_binh, '1rem')}
                        <div style="font-size: 0.78rem; color: #78350f; font-weight: 600;">${data.tong_so} đánh giá</div>
                    </div>
                    <div style="flex: 1; font-size: 0.8rem; color: #475569;">
                        ${[5,4,3,2,1].map(s => {
                            const count = data.phan_bo_sao[s] || 0;
                            const pct = data.tong_so > 0 ? Math.round((count / data.tong_so) * 100) : 0;
                            return `
                                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 3px;">
                                    <span style="width: 32px; font-weight: 600;">${s} ⭐</span>
                                    <div style="flex: 1; height: 7px; background: #fef3c7; border-radius: 99px; overflow: hidden;">
                                        <div style="width: ${pct}%; height: 100%; background: #f59e0b;"></div>
                                    </div>
                                    <span style="width: 24px; text-align: right;">${count}</span>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `;
            }
            renderStaffModalReviewsList();
        }
    } catch (e) {
        console.error('Lỗi đồng bộ đánh giá nhân viên:', e);
    }
}

// ======================================================
// XUẤT HÓA ĐƠN ĐẶT SÂN & HỦY TOÀN BỘ HÓA ĐƠN (QUẢN LÝ SÂN & NHÂN VIÊN)
// ======================================================
window.printAdminBookingInvoice = async function(maHoaDon) {
    try {
        const res = await fetch(`${API_BASE_URL}/hoa-don-dat-san/${maHoaDon}`);
        const json = await res.json();
        if (!json.success || !json.data) {
            return showSystemModal('Lỗi', json.message || 'Không tìm thấy hóa đơn!', 'error');
        }
        const hd = json.data;
        const listDatSan = [...(hd.dat_sans || hd.datSans || [])].sort((a, b) => {
            const dateCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dateCmp !== 0) return dateCmp;
            const timeA = a.khung_gio?.GioBatDau || '';
            const timeB = b.khung_gio?.GioBatDau || '';
            return timeA.localeCompare(timeB);
        });

        const first = listDatSan[0] || {};
        const tenKhach = hd.nguoi_dung?.HoTen || first.TenNguoiDat || first.TenKhachVangLai || 'Khách hàng';
        const sdtKhach = hd.nguoi_dung?.SoDienThoai || first.SDTNguoiDat || first.SDTKhachVangLai || 'N/A';
        const emailKhach = hd.nguoi_dung?.Email || first.EmailNguoiDat || first.EmailKhachVangLai || '';

        const cumSanObj = first.san_bong?.cum_san || first.san_bong?.cumSan || {};
        const tenCumSan = cumSanObj.TenCumSan || 'Hệ thống sân bóng DN Football';
        const diaChiCum = cumSanObj.DiaChi || 'TP. Đà Nẵng, Việt Nam';
        const ngayLap = hd.NgayTao ? new Date(hd.NgayTao).toLocaleString('vi-VN') : new Date().toLocaleString('vi-VN');
        const tenGiaiDau = first.giai_dau?.TenGiaiDau || first.giaiDau?.TenGiaiDau || null;
        const loaiHinhDichVu = tenGiaiDau ? `Tổ chức Giải đấu (${tenGiaiDau})` : 'Thuê sân bóng đá phong trào';

        const ptMap = {
            'ViDienTu': 'Ví điện tử DN Football',
            'ChuyenKhoan': 'Chuyển khoản ngân hàng (VNPay)',
            'TienMat': 'Tiền mặt tại quầy'
        };
        const ptText = ptMap[hd.PhuongThucThanhToan] || hd.PhuongThucThanhToan || 'Ví điện tử DN Football';

        const statusItemMap = {
            'DaCoc':     { label: 'Đã đặt cọc', color: '#b45309', bg: '#fef3c7' },
            'HoanThanh': { label: 'Hoàn thành', color: '#047857', bg: '#d1fae5' },
            'DaHuy':     { label: 'Đã hủy',     color: '#b91c1c', bg: '#fee2e2' },
            'KhongDen':  { label: 'Không đến',  color: '#475569', bg: '#e2e8f0' }
        };

        let tongTienSanGoc = 0;
        let tongCocKhongDen = 0;
        let soTranTinhTienGoc = 0;
        let soTranKhongDen = 0;

        const rowsHtml = listDatSan.map((ds, i) => {
            const tenSan = ds.san_bong?.TenSan || 'Sân bóng';
            const loaiSan = ds.san_bong?.loai_san?.TenLoaiSan || ds.san_bong?.loaiSan?.TenLoaiSan || '';
            const cumSan = ds.san_bong?.cum_san?.TenCumSan || tenCumSan;
            const kg = ds.khung_gio ? `${ds.khung_gio.GioBatDau.substring(0,5)} - ${ds.khung_gio.GioKetThuc.substring(0,5)}` : '';
            const ngayDa = ds.NgayDa ? ds.NgayDa.split('-').reverse().join('/') : '';
            const maVe = (ds.MaGiaiDau || ds.ID_GiaiDau) ? `GD-${ds.MaGiaiDau || ds.ID_GiaiDau}` : `PT-${ds.MaDatSan || ds.ID}`;
            const donGia = Number(ds.pivot?.DonGia ?? ds.TongTien ?? 0);
            const tienCocTran = Number(ds.TienCoc || 0);

            if (ds.TrangThai === 'DaCoc' || ds.TrangThai === 'HoanThanh') {
                tongTienSanGoc += donGia;
                soTranTinhTienGoc++;
            } else if (ds.TrangThai === 'KhongDen') {
                tongCocKhongDen += tienCocTran;
                soTranKhongDen++;
            }

            const stInfo = statusItemMap[ds.TrangThai] || { label: ds.TrangThai, color: '#334155', bg: '#f1f5f9' };

            return `
                <tr>
                    <td style="text-align:center;">${i + 1}</td>
                    <td style="text-align:center; font-family:monospace; font-weight:700;">#${maVe}</td>
                    <td>
                        <strong>${tenSan}</strong>${loaiSan ? ` <span style="font-size:12px; color:#64748b;">(${loaiSan})</span>` : ''}<br>
                        <span style="font-size:12px; color:#64748b;">${cumSan}</span>
                    </td>
                    <td style="text-align:center;">
                        <strong style="color:#0b5d3b;">${kg}</strong><br>
                        <span style="font-size:12px; color:#475569;">Ngày: ${ngayDa}</span>
                    </td>
                    <td style="text-align:center;">
                        <span style="display:inline-block; padding:3px 8px; border-radius:4px; font-size:11.5px; font-weight:700; color:${stInfo.color}; background:${stInfo.bg};">${stInfo.label}</span>
                    </td>
                    <td style="text-align:right; font-weight:600;">${donGia.toLocaleString('vi-VN')}đ</td>
                    <td style="text-align:right; color:#047857; font-weight:700;">${tienCocTran.toLocaleString('vi-VN')}đ</td>
                </tr>
            `;
        }).join('');

        const kmObj = hd.khuyen_mai || hd.khuyenMai || null;
        let soTienGiam = 0;
        if (hd.MaKhuyenMai && kmObj && tongTienSanGoc >= Number(kmObj.GiaTriHoaDonToiThieu || 0)) {
            if (kmObj.LoaiKhuyenMai === 'PhanTram') {
                soTienGiam = Math.round(tongTienSanGoc * (Number(kmObj.GiaTri || 0) / 100));
                if (Number(kmObj.GiaTriToiDa || 0) > 0 && soTienGiam > Number(kmObj.GiaTriToiDa)) {
                    soTienGiam = Number(kmObj.GiaTriToiDa);
                }
            } else {
                soTienGiam = Number(kmObj.GiaTri || 0);
            }
            soTienGiam = Math.min(tongTienSanGoc, soTienGiam);
        }

        const tienSauGiam = Math.max(0, tongTienSanGoc - soTienGiam);
        const thueVAT = Math.floor((tienSauGiam * 0.08) / 1000) * 1000;
        const tongTien = (hd.TrangThai === 'DaHuy')
            ? Number(hd.TongTien ?? 0)
            : (tienSauGiam + thueVAT + tongCocKhongDen);

        const tienCoc = listDatSan
            .filter(d => d.TrangThai !== 'DaHuy')
            .reduce((s, d) => s + Number(d.TienCoc || 0), 0);

        const daThanhToanDuTruoc = (hd.TrangThai !== 'DaHuy' && tongTien > 0 && tienCoc >= tongTien);
        const daTatToanXong = (hd.TrangThai === 'HoanThanh') ||
            (listDatSan.length > 0 && !listDatSan.some(d => d.TrangThai === 'DaCoc') && listDatSan.some(d => d.TrangThai === 'HoanThanh')) ||
            daThanhToanDuTruoc;
        const tienThanhToanTaiSan = Math.max(0, tongTien - tienCoc);
        const conPhaiThu = (hd.TrangThai === 'DaHuy' || daTatToanXong) ? 0 : tienThanhToanTaiSan;

        const docTitle = daTatToanXong ? 'HÓA ĐƠN DỊCH VỤ ĐẶT SÂN' : 'PHIẾU XÁC NHẬN ĐẶT CỌC (TẠM TÍNH)';

        const badgeTrangThaiHD = daTatToanXong
            ? `<span style="background:#d1fae5; color:#065f46; border:1px solid #6ee7b7; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ THANH TOÁN ĐỦ 100%</span>`
            : (hd.TrangThai === 'DaHuy'
                ? `<span style="background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ HỦY HÓA ĐƠN</span>`
                : `<span style="background:#fef3c7; color:#92400e; border:1px solid #fde68a; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ ĐẶT CỌC GIỮ SÂN</span>`);

        const printWin = window.open('', '_blank', 'width=900,height=780');
        if (!printWin) return showSystemModal('Cảnh báo', 'Vui lòng cho phép mở Pop-up để in hóa đơn!', 'error');

        printWin.document.write(`
            <!DOCTYPE html>
            <html lang="vi">
            <head>
                <meta charset="UTF-8">
                <title>${docTitle} #${hd.MaHoaDonDatSan} - DN Football</title>
                <style>
                    body { font-family: Arial, sans-serif; color: #0f172a; margin: 28px; line-height: 1.5; font-size: 13px; }
                    .invoice-box { border: 1.5px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #ffffff; }
                    .header { padding: 18px 22px; border-bottom: 2px solid #0b5d3b; background: #f8fafc; display: flex; justify-content: space-between; align-items: flex-start; }
                    .brand { font-size: 17px; font-weight: 800; color: #0b5d3b; text-transform: uppercase; }
                    .doc-title { font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: 0.3px; }
                    .cust-info { padding: 14px 22px; background: #ffffff; border-bottom: 1px solid #e2e8f0; display: grid; grid-template-columns: 1.2fr 1fr; gap: 6px 16px; }
                    .body-wrap { padding: 16px 22px; }
                    table.items { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 13px; }
                    table.items th, table.items td { border: 1px solid #cbd5e1; padding: 9px 10px; }
                    table.items th { background: #f1f5f9; color: #0f172a; font-weight: 700; }
                    .summary { width: 380px; margin-left: auto; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px 16px; font-size: 13.5px; }
                    .sum-row { display: flex; justify-content: space-between; padding: 5px 0; }
                    .footer-note { padding: 10px 22px; background: #f1f5f9; border-top: 1px solid #cbd5e1; font-size: 12px; color: #64748b; text-align: center; }
                </style>
            </head>
            <body>
                <div class="invoice-box">
                    <div class="header">
                        <div>
                            <div class="brand">HỆ THỐNG SÂN BÓNG ĐÁ DN FOOTBALL</div>
                            <div style="margin-top:4px; color:#334155;"><strong>Đơn vị quản lý:</strong> ${tenCumSan}</div>
                            <div style="margin-top:2px; color:#475569; font-size:12.5px;"><strong>Địa chỉ:</strong> ${diaChiCum}</div>
                            <div style="margin-top:2px; color:#475569; font-size:12.5px;"><strong>Hotline CSKH:</strong> 0899244124</div>
                        </div>
                        <div style="text-align:right;">
                            <div class="doc-title">${docTitle}</div>
                            <div style="margin-top:4px; color:#334155;">Số HĐ: <strong style="font-family:monospace; font-size:14px; color:#0b5d3b;">#${hd.MaHoaDonDatSan}</strong></div>
                            <div style="margin-top:2px; color:#475569; font-size:12.5px;">Ngày lập: ${ngayLap}</div>
                            ${badgeTrangThaiHD}
                        </div>
                    </div>

                    <div class="cust-info">
                        <div><strong>Khách hàng / Đơn vị:</strong> ${tenKhach}</div>
                        <div><strong>Số điện thoại:</strong> ${sdtKhach}</div>
                        <div><strong>Hình thức dịch vụ:</strong> ${loaiHinhDichVu}</div>
                        <div><strong>Phương thức đặt cọc:</strong> ${ptText}</div>
                        ${emailKhach ? `<div style="grid-column: 1 / -1;"><strong>Email nhận chứng từ:</strong> ${emailKhach}</div>` : ''}
                    </div>

                    <div class="body-wrap">
                        <table class="items">
                            <thead>
                                <tr>
                                    <th style="width:40px; text-align:center;">STT</th>
                                    <th style="width:95px; text-align:center;">Mã Vé</th>
                                    <th style="text-align:left;">Chi Tiết Sân Bóng & Cơ Sở</th>
                                    <th style="width:135px; text-align:center;">Thời Gian Sử Dụng</th>
                                    <th style="width:100px; text-align:center;">Trạng Thái</th>
                                    <th style="width:110px; text-align:right;">Đơn Giá</th>
                                    <th style="width:110px; text-align:right;">Đã Đặt Cọc</th>
                                </tr>
                            </thead>
                            <tbody>${rowsHtml}</tbody>
                        </table>

                        <div class="summary">
                            ${tongTienSanGoc > 0 ? `<div class="sum-row"><span>Tổng tiền sân gốc (${soTranTinhTienGoc} ca):</span><strong>${tongTienSanGoc.toLocaleString('vi-VN')}đ</strong></div>` : ''}
                            ${tongCocKhongDen > 0 ? `<div class="sum-row" style="color:#64748b;"><span>Tiền cọc giữ lại (${soTranKhongDen} ca không đến):</span><strong>${tongCocKhongDen.toLocaleString('vi-VN')}đ</strong></div>` : ''}
                            ${soTienGiam > 0 ? `<div class="sum-row" style="color:#2563eb;"><span>Chiết khấu khuyến mãi (${kmObj ? kmObj.TenKhuyenMai : 'Voucher'}):</span><strong>-${soTienGiam.toLocaleString('vi-VN')}đ</strong></div>` : ''}
                            <div class="sum-row" style="color:#475569;"><span>Thuế GTGT (VAT 8%):</span><strong>+${thueVAT.toLocaleString('vi-VN')}đ</strong></div>
                            <div class="sum-row" style="border-top:1px solid #cbd5e1; padding-top:7px;"><span><strong>Tổng cộng giá trị Hóa đơn:</strong></span><strong>${tongTien.toLocaleString('vi-VN')}đ</strong></div>
                            <div class="sum-row" style="color:#047857;"><span>${daThanhToanDuTruoc ? 'Đã thanh toán trước (100%):' : 'Tiền cọc đã thanh toán:'}</span><strong>${tienCoc.toLocaleString('vi-VN')}đ</strong></div>
                            ${daTatToanXong ? `
                                ${tienThanhToanTaiSan > 0 ? `<div class="sum-row" style="color:#047857;"><span>Đã thanh toán tại sân:</span><strong>${tienThanhToanTaiSan.toLocaleString('vi-VN')}đ</strong></div>` : ''}
                                <div class="sum-row" style="border-top:2px solid #0f172a; padding-top:10px; color:#0b5d3b; font-size:15px;"><strong>CÒN PHẢI THU:</strong><strong>0đ (${daThanhToanDuTruoc ? 'Đã thanh toán đủ 100%' : 'Đã tất toán'})</strong></div>
                            ` : `
                                <div class="sum-row" style="border-top:2px solid #0f172a; padding-top:10px; color:#e11d48; font-size:15px;"><strong>CÒN THU TẠI SÂN:</strong><strong>${conPhaiThu.toLocaleString('vi-VN')}đ</strong></div>
                            `}
                        </div>
                    </div>

                    <div class="footer-note">
                        Chứng từ điện tử được khởi tạo tự động từ Hệ thống Quản lý Sân bóng <strong>DN Football</strong> — Đà Nẵng.
                    </div>
                </div>
                <script>window.onload = function(){ setTimeout(() => window.print(), 350); };<\/script>
            </body>
            </html>
        `);
        printWin.document.close();
    } catch (e) {
        showSystemModal('Lỗi', 'Không thể tải dữ liệu hóa đơn!', 'error');
    }
};

// ======================================================
// HỦY LỊCH THEO LÔ / HỦY HÓA ĐƠN (HỖ TRỢ CHỌN TỪNG TRẬN + 1 OTP + MODAL XÁC NHẬN CHẮC CHẮN)
// ======================================================
let currentCancelInvoiceContext = {
    maHoaDon: null,
    isMember: false,
    tenKhach: '',
    emailGuest: '',
    activeMatches: [],
    otpSentForKey: null // Lưu chuỗi ID các trận đã gửi OTP để kiểm tra nếu nhân viên tích lại
};

function getCancelInvoiceSourceList() {
    if (typeof allDatSanData !== 'undefined' && Array.isArray(allDatSanData) && allDatSanData.length > 0) {
        return allDatSanData;
    }
    if (typeof staffDatSanData !== 'undefined' && Array.isArray(staffDatSanData)) {
        return staffDatSanData;
    }
    return [];
}

window.openAdminCancelInvoiceModal = function(maHoaDon, soTran, isMember, tenKhach, emailGuest, tongCoc) {
    const sourceList = getCancelInvoiceSourceList();
    const activeMatches = sourceList
        .filter(item => String(item.MaHoaDonDatSan) === String(maHoaDon) && item.TrangThai === 'DaCoc')
        .sort((a, b) => {
            const dateCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dateCmp !== 0) return dateCmp;
            const timeA = a.khung_gio?.GioBatDau || '';
            const timeB = b.khung_gio?.GioBatDau || '';
            return timeA.localeCompare(timeB);
        });

    if (activeMatches.length === 0) {
        return showSystemModal('Thông báo', 'Hóa đơn này không còn trận nào ở trạng thái Đã cọc để hủy!', 'error');
    }

    currentCancelInvoiceContext = {
        maHoaDon: maHoaDon,
        isMember: Boolean(isMember),
        tenKhach: tenKhach,
        emailGuest: emailGuest,
        activeMatches: activeMatches,
        otpSentForKey: null
    };

    let modal = document.getElementById('admin-cancel-invoice-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'admin-cancel-invoice-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) modal.style.display = 'none';
        };
        document.body.appendChild(modal);
    }

    const matchListHtml = activeMatches.map(m => {
        const maDS = m.MaDatSan || m.ID;
        const maVe = m.ID_GiaiDau ? `GD-${m.ID_GiaiDau}` : `PT-${maDS}`;
        const tenSan = m.san_bong ? m.san_bong.TenSan : 'Sân bóng';
        const ngayStr = m.NgayDa ? m.NgayDa.split('-').reverse().join('/') : '';
        const gioStr = m.khung_gio ? `${m.khung_gio.GioBatDau.substring(0, 5)} - ${m.khung_gio.GioKetThuc.substring(0, 5)}` : '';
        const cocVal = Number(m.TienCoc || 0);

        return `
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px; background: #ffffff; cursor: pointer; margin-bottom: 8px; transition: 0.15s;" onmouseover="this.style.borderColor='#ef4444'" onmouseout="this.style.borderColor='#cbd5e1'">
                <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                    <input type="checkbox" class="inv-cancel-match-cb" value="${maDS}" data-coc="${cocVal}" data-label="#${maVe} (${tenSan} - ${gioStr} ngày ${ngayStr})" checked onchange="handleInvoiceMatchSelectionChange()" style="width: 17px; height: 17px; accent-color: #ef4444; cursor: pointer; flex-shrink: 0;">
                    <div style="min-width: 0;">
                        <div style="font-size: 0.88rem; font-weight: 700; color: #0f172a;">
                            <span style="font-family: monospace; color: #dc2626;">#${maVe}</span> &bull; ${tenSan}
                        </div>
                        <div style="font-size: 0.8rem; color: #64748b;">
                            <i class="fa-regular fa-clock"></i> ${gioStr} | Ngày: <strong>${ngayStr}</strong>
                        </div>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink: 0;">
                    <div style="font-size: 0.74rem; color: #64748b;">Tiền cọc</div>
                    <div style="font-size: 0.9rem; font-weight: 800; color: #047857;">${cocVal.toLocaleString('vi-VN')}đ</div>
                </div>
            </label>
        `;
    }).join('');

    const otpSectionHtml = !isMember ? `
        <div class="form-group" style="margin-top: 14px; margin-bottom: 16px; background: #fffbeb; border: 1px solid #fde68a; padding: 12px 14px; border-radius: 10px;">
            <label style="font-size: 0.84rem; font-weight: 700; color: #92400e; display: block; margin-bottom: 6px;">
                <i class="fa-solid fa-shield-halved"></i> Mã xác thực OTP (1 lần cho các trận đã chọn) <span style="color: red;">*</span>
            </label>
            <div style="display: flex; gap: 8px;">
                <input type="text" id="admin-inv-otp-input" class="form-control" placeholder="Nhập 6 số OTP..." maxlength="6" oninput="handleInvoiceOtpInputChange(this)" style="flex: 1; text-align: center; font-weight: 800; letter-spacing: 2px; background: #ffffff;">
                <button type="button" id="btn-send-inv-otp" class="btn-outline-sm" style="white-space: nowrap; color: #2563eb; border-color: #93c5fd; background: #eff6ff; padding: 0 14px; font-weight: 700;" onclick="sendAdminInvoiceGuestOtp('${maHoaDon}')">
                    <i class="fa-solid fa-paper-plane"></i> Gửi OTP
                </button>
            </div>
            <div style="font-size: 0.76rem; color: #b45309; margin-top: 6px;">
                * Chọn xong các trận cần hủy rồi bấm <strong>Gửi OTP</strong>. Khách chỉ cần đọc 1 mã OTP và nhận hoàn tiền 1 lần.
            </div>
        </div>
    ` : '';

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 540px; width: 94%; padding: 22px 24px; text-align: left; border-radius: 16px; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0;">
                <div>
                    <h3 style="margin: 0; font-size: 1.18rem; color: #0f172a; font-weight: 800;">
                        <i class="fa-solid fa-file-circle-xmark" style="color: #ef4444; margin-right: 6px;"></i>Hủy lịch đặt sân — Hóa đơn #${maHoaDon}
                    </h3>
                    <div style="font-size: 0.82rem; color: #64748b; margin-top: 2px;">
                        Khách hàng: <strong style="color: #0f172a;">${tenKhach}</strong> ${!isMember ? `&bull; Email: <strong style="color:#2563eb;">${emailGuest || 'Chưa có'}</strong>` : '<span style="color:#16a34a; font-weight:700;">(Thành viên - Hoàn về Ví)</span>'}
                    </div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; color: #64748b; font-size: 1.2rem;" onclick="document.getElementById('admin-cancel-invoice-modal').style.display='none'"></i>
            </div>

            <div id="admin-inv-cancel-alert" class="modal-alert" style="display: none; margin-bottom: 12px;"></div>

            <!-- Thanh chọn nhanh Tất cả / Bỏ chọn -->
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 0.85rem; font-weight: 700; color: #334155;">
                    Chọn các trận muốn hủy (<span id="inv-cancel-selected-count">${activeMatches.length}</span>/${activeMatches.length} trận):
                </span>
                <div style="display: flex; gap: 6px;">
                    <button type="button" onclick="toggleAllInvoiceCancelMatches(true)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-weight: 600; cursor: pointer;">Chọn tất cả</button>
                    <button type="button" onclick="toggleAllInvoiceCancelMatches(false)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #64748b; font-weight: 600; cursor: pointer;">Bỏ chọn hết</button>
                </div>
            </div>

            <!-- Danh sách Checkbox các trận Đã cọc trong Hóa đơn -->
            <div style="max-height: 240px; overflow-y: auto; padding-right: 4px; margin-bottom: 12px;">
                ${matchListHtml}
            </div>

            <!-- Hộp tổng kết số tiền hoàn cọc -->
            <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div id="inv-cancel-mode-badge" style="font-size: 0.78rem; font-weight: 700; color: #dc2626; text-transform: uppercase;">Hủy toàn bộ hóa đơn (${activeMatches.length} trận)</div>
                    <div style="font-size: 0.82rem; color: #64748b;">Tổng tiền cọc cần hoàn trả 1 lần:</div>
                </div>
                <strong id="inv-cancel-total-refund" style="font-size: 1.2rem; font-weight: 800; color: #dc2626;">0đ</strong>
            </div>

            ${otpSectionHtml}

            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 20px; border-radius: 10px;" onclick="document.getElementById('admin-cancel-invoice-modal').style.display='none'">Đóng</button>
                <button type="button" id="btn-open-final-inv-confirm" class="btn-primary" style="width: auto; padding: 10px 22px; border-radius: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="openFinalConfirmInvoiceCancelModal()">
                    <i class="fa-solid fa-check"></i> Tiếp tục Hủy & Hoàn cọc
                </button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
    handleInvoiceMatchSelectionChange();
};

window.toggleAllInvoiceCancelMatches = function(checked) {
    document.querySelectorAll('.inv-cancel-match-cb').forEach(cb => {
        cb.checked = checked;
    });
    handleInvoiceMatchSelectionChange();
};

window.handleInvoiceMatchSelectionChange = function() {
  const checkboxes = Array.from(document.querySelectorAll('.inv-cancel-match-cb'));
  const checkedBoxes = checkboxes.filter(cb => cb.checked);
  const totalCount = checkboxes.length;
  const selectedCount = checkedBoxes.length;

  const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);

  const countEl = document.getElementById('inv-cancel-selected-count');
  const refundEl = document.getElementById('inv-cancel-total-refund');
  const modeEl = document.getElementById('inv-cancel-mode-badge');
  const btnContinue = document.getElementById('btn-open-final-inv-confirm');
  const alertBox = document.getElementById('admin-inv-cancel-alert');

  if (countEl) countEl.textContent = selectedCount;
  if (refundEl) refundEl.textContent = totalRefund.toLocaleString('vi-VN') + 'đ';

  if (modeEl) {
      if (selectedCount === 0) {
          modeEl.textContent = 'Chưa chọn trận nào';
      } else if (selectedCount === totalCount) {
          modeEl.textContent = `Hủy toàn bộ hóa đơn (${selectedCount} trận)`;
      } else {
          modeEl.textContent = `Hủy ${selectedCount}/${totalCount} trận đã chọn (Giữ lại ${totalCount - selectedCount} trận)`;
      }
  }

  if (btnContinue) {
      btnContinue.disabled = (selectedCount === 0);
      btnContinue.style.opacity = (selectedCount === 0) ? '0.5' : '1';
      btnContinue.style.cursor = (selectedCount === 0) ? 'not-allowed' : 'pointer';
  }

  // Xử lý tự động hiện / ẩn thông báo lỗi theo điều kiện thực tế
  if (alertBox) {
      const currentKey = checkedBoxes.map(cb => String(cb.value)).sort().join(',');

      if (selectedCount > 0) {
          // 1. Nếu đã chọn lại ít nhất 1 trận -> Tự động ẩn lỗi "Vui lòng chọn ít nhất 1 trận..."
          if (alertBox.textContent.includes('ít nhất 1 trận')) {
              alertBox.style.display = 'none';
              alertBox.textContent = '';
          }

          // 2. Nếu đã gửi OTP trước đó: Kiểm tra khớp danh sách trận
          if (!currentCancelInvoiceContext.isMember && currentCancelInvoiceContext.otpSentForKey) {
              if (currentKey !== currentCancelInvoiceContext.otpSentForKey) {
                  alertBox.textContent = 'Bạn vừa thay đổi danh sách trận cần hủy. Vui lòng bấm "Gửi lại OTP" để cập nhật đúng số tiền hoàn cọc mới!';
                  alertBox.className = 'modal-alert error';
                  alertBox.style.display = 'block';
              } else {
                  // Khi tích chọn khớp lại đúng các trận như lúc gửi OTP -> Tự động ẩn cảnh báo lỗi ngay!
                  if (alertBox.classList.contains('error') && (alertBox.textContent.includes('thay đổi') || alertBox.textContent.includes('Gửi lại OTP'))) {
                      alertBox.style.display = 'none';
                      alertBox.textContent = '';
                  }
              }
          }
      }
  }
};

window.handleInvoiceOtpInputChange = function(inputEl) {
  if (!inputEl) return;
  // Chỉ giữ lại ký tự số
  const cleaned = inputEl.value.replace(/\D/g, '');
  if (inputEl.value !== cleaned) inputEl.value = cleaned;

  const alertBox = document.getElementById('admin-inv-cancel-alert');
  // Khi người dùng nhập đủ 6 số OTP (hoặc đang sửa lại OTP) -> Tự động ẩn thông báo lỗi OTP cũ
  if (alertBox && alertBox.classList.contains('error') && alertBox.textContent.includes('OTP') && !alertBox.textContent.includes('thay đổi')) {
      if (inputEl.value.trim().length === 6) {
          alertBox.style.display = 'none';
          alertBox.textContent = '';
      }
  }
};

window.sendAdminInvoiceGuestOtp = async function(maHoaDon) {
    const checkedBoxes = Array.from(document.querySelectorAll('.inv-cancel-match-cb:checked'));
    const alertBox = document.getElementById('admin-inv-cancel-alert');

    if (checkedBoxes.length === 0) {
        if (alertBox) {
            alertBox.textContent = 'Vui lòng tích chọn ít nhất 1 trận muốn hủy trước khi gửi OTP!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        }
        return;
    }

    const selectedIds = checkedBoxes.map(cb => String(cb.value));
    const btn = document.getElementById('btn-send-inv-otp');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';
    if (alertBox) alertBox.style.display = 'none';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/hoa-don-dat-san/${maHoaDon}/gui-otp-huy-guest`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ ma_dat_sans: selectedIds })
        });
        const data = await res.json();
        if (data.success) {
            currentCancelInvoiceContext.otpSentForKey = [...selectedIds].sort().join(',');
        }
        if (alertBox) {
            alertBox.textContent = data.message;
            alertBox.className = 'modal-alert ' + (data.success ? 'success' : 'error');
            alertBox.style.display = 'block';
        }
    } catch (e) {
        if (alertBox) {
            alertBox.textContent = 'Lỗi kết nối máy chủ!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        }
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Gửi lại OTP';
    }
};

// BƯỚC XÁC NHẬN CHẮC CHẮN TRƯỚC KHI HỦY ("Bạn có chắc chắn muốn hủy không?")
window.openFinalConfirmInvoiceCancelModal = function() {
    const checkboxes = Array.from(document.querySelectorAll('.inv-cancel-match-cb'));
    const checkedBoxes = checkboxes.filter(cb => cb.checked);
    const alertBox = document.getElementById('admin-inv-cancel-alert');

    if (checkedBoxes.length === 0) {
        if (alertBox) {
            alertBox.textContent = 'Vui lòng chọn ít nhất 1 trận để hủy!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        }
        return;
    }

    const { maHoaDon, isMember, tenKhach } = currentCancelInvoiceContext;
    const selectedIds = checkedBoxes.map(cb => String(cb.value));
    const currentKey = [...selectedIds].sort().join(',');

    if (!isMember) {
        const otp = document.getElementById('admin-inv-otp-input')?.value.trim() || '';
        if (!otp || otp.length !== 6) {
            if (alertBox) {
                alertBox.textContent = 'Vui lòng nhập đủ 6 chữ số OTP xác nhận từ khách hàng!';
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            }
            return;
        }
        if (currentCancelInvoiceContext.otpSentForKey && currentCancelInvoiceContext.otpSentForKey !== currentKey) {
            if (alertBox) {
                alertBox.textContent = 'Danh sách các trận chọn hủy đã được thay đổi sau khi gửi OTP! Vui lòng bấm "Gửi lại OTP".';
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            }
            return;
        }
    }

    const totalCount = checkboxes.length;
    const selectedCount = checkedBoxes.length;
    const isAll = (selectedCount === totalCount);
    const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);
    const selectedLabelsHtml = checkedBoxes.map(cb => `<li style="margin-bottom: 4px;">${cb.getAttribute('data-label')}</li>`).join('');

    let confirmModal = document.getElementById('admin-final-confirm-inv-cancel-modal');
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'admin-final-confirm-inv-cancel-modal';
        confirmModal.className = 'modal-overlay';
        confirmModal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        document.body.appendChild(confirmModal);
    }

    confirmModal.innerHTML = `
        <div class="modal-content" style="max-width: 460px; width: 92%; text-align: center; padding: 26px 24px; border-radius: 16px; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.25);">
            <div style="width: 64px; height: 64px; border-radius: 50%; background: #fef2f2; color: #ef4444; border: 2px solid #fecaca; display: inline-flex; align-items: center; justify-content: center; font-size: 1.9rem; margin-bottom: 12px;">
                <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <h3 style="margin: 0 0 8px 0; font-size: 1.25rem; font-weight: 800; color: #0f172a;">
                Xác nhận chắc chắn hủy?
            </h3>
            <p style="color: #475569; font-size: 0.9rem; line-height: 1.5; margin-bottom: 14px;">
                Bạn có chắc chắn muốn hủy <strong>${isAll ? `toàn bộ ${selectedCount} trận` : `${selectedCount}/${totalCount} trận đã chọn`}</strong> trong Hóa đơn <strong>#${maHoaDon}</strong> của khách <strong>${tenKhach}</strong> không?
            </p>

            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; text-align: left; font-size: 0.83rem; color: #334155; max-height: 140px; overflow-y: auto; margin-bottom: 14px;">
                <div style="font-weight: 700; color: #0f172a; margin-bottom: 4px;">Danh sách vé sẽ bị hủy:</div>
                <ul style="margin: 0; padding-left: 18px;">
                    ${selectedLabelsHtml}
                </ul>
            </div>

            <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 10px 14px; margin-bottom: 20px; font-size: 0.88rem; color: #065f46;">
                Tổng tiền cọc hoàn lại (${isMember ? 'Tự động cộng vào Ví' : 'Hoàn 1 lần cho khách'}):
                <strong style="font-size: 1.08rem; color: #047857; display: block; margin-top: 2px;">${totalRefund.toLocaleString('vi-VN')}đ</strong>
            </div>

            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('admin-final-confirm-inv-cancel-modal').style.display='none'">
                    Quay lại
                </button>
                <button type="button" id="btn-exec-cancel-inv" class="btn-primary" style="flex: 1.3; padding: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="executeAdminCancelInvoice('${maHoaDon}', ${!isMember})">
                    <i class="fa-solid fa-check"></i> Chắc chắn hủy
                </button>
            </div>
        </div>
    `;

    confirmModal.style.display = 'flex';
};

window.executeAdminCancelInvoice = async function(maHoaDon, needOtp = false) {
    const checkedBoxes = Array.from(document.querySelectorAll('.inv-cancel-match-cb:checked'));
    const selectedIds = checkedBoxes.map(cb => String(cb.value));

    let payload = {
        ma_dat_sans: selectedIds
    };

    if (needOtp) {
        const otp = document.getElementById('admin-inv-otp-input')?.value.trim();
        payload.otp = otp;
    }

    const btn = document.getElementById('btn-exec-cancel-inv');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/hoa-don-dat-san/${maHoaDon}/huy`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();

        const finalModal = document.getElementById('admin-final-confirm-inv-cancel-modal');
        if (finalModal) finalModal.style.display = 'none';

        if (res.ok && data.success) {
            // 1. Cập nhật ngay trên mảng local của Nhân viên
            if (typeof staffDatSanData !== 'undefined' && Array.isArray(staffDatSanData)) {
                staffDatSanData.forEach(item => {
                    if (selectedIds.includes(String(item.MaDatSan || item.ID))) {
                        item.TrangThai = 'DaHuy';
                    }
                });
                if (typeof applyStaffDSFiltersAndRender === 'function' && document.getElementById('staff-datsan-table-body')) {
                    applyStaffDSFiltersAndRender();
                }
            }

            document.getElementById('admin-cancel-invoice-modal').style.display = 'none';
            showStaffDSAlert(data.message, true);

            // 2. Đồng bộ ngầm lại từ server
            if (typeof loadStaffDanhSachDatSan === 'function' && document.getElementById('staff-datsan-table-body')) {
                loadStaffDanhSachDatSan();
            }
        } else {
            const alertBox = document.getElementById('admin-inv-cancel-alert');
            if (alertBox) {
                alertBox.textContent = data.message || 'Không thể hủy lịch đặt sân!';
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            } else {
                showSystemModal('Lỗi', data.message || 'Không thể hủy lịch đặt sân!', 'error');
            }
        }
    } catch (e) {
        const finalModal = document.getElementById('admin-final-confirm-inv-cancel-modal');
        if (finalModal) finalModal.style.display = 'none';
        showSystemModal('Lỗi', 'Mất kết nối máy chủ!', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> Chắc chắn hủy';
        }
    }
};

// ======================================================
// MODULE: DỜI LỊCH ĐẶT SÂN DÀNH CHO NHÂN VIÊN (REALTIME + CONFIRM MODAL)
// ======================================================
let adminRescheduleState = {
    booking: null,
    clusterId: null,
    clusterName: '',
    gioMoCua: '06:00',
    gioDongCua: '22:00',
    pitches: [],
    khungGios: [],
    giaTiens: [],
    bookedSlots: [],
    selectedPitchId: null,
    selectedDate: null,
    selectedKhungGioId: null,
    selectedPrice: 0,
    minDate: ''
};

function getLocalTodayYmdAdmin() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

window.openAdminRescheduleModal = async function(bookingId) {
    const item = staffDatSanData.find(b => String(b.ID) === String(bookingId) || String(b.MaDatSan) === String(bookingId));
    if (!item) return;

    const clusterId = item.san_bong ? (item.san_bong.MaCumSan || item.san_bong.ID_CumSan) : null;
    const clusterName = item.san_bong?.cum_san?.TenCumSan || (window.currentClusterNameStaff || 'Cơ sở hiện tại');
    const todayYmd = getLocalTodayYmdAdmin();
    const defaultDate = item.NgayDa >= todayYmd ? item.NgayDa : todayYmd;

    adminRescheduleState = {
        booking: item,
        clusterId: clusterId,
        clusterName: clusterName,
        gioMoCua: item.san_bong?.cum_san?.GioMoCua ? item.san_bong.cum_san.GioMoCua.substring(0, 5) : '06:00',
        gioDongCua: item.san_bong?.cum_san?.GioDongCua ? item.san_bong.cum_san.GioDongCua.substring(0, 5) : '22:00',
        pitches: [],
        khungGios: [],
        giaTiens: [],
        bookedSlots: [],
        selectedPitchId: String(item.MaSanBong || item.ID_SanBong || item.san_bong?.ID),
        selectedDate: defaultDate,
        selectedKhungGioId: null,
        selectedPrice: 0,
        minDate: todayYmd
    };

    let modal = document.getElementById('admin-reschedule-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'admin-reschedule-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeAdminRescheduleModal();
        };
        document.body.appendChild(modal);
    }

    const isTour = Boolean(item.MaGiaiDau || item.ID_GiaiDau);
    const maVeStr = isTour ? `#GD-${item.MaGiaiDau || item.ID_GiaiDau}` : `#PT-${item.ID}`;

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 680px; width: 95%; padding: 0; border-radius: 18px; overflow: hidden; background: #fff; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="padding: 18px 24px; background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800;">
                        <i class="fa-solid fa-calendar-day" style="color: #38bdf8; margin-right: 8px;"></i>Hỗ trợ Dời lịch đặt sân (${maVeStr})
                    </h3>
                    <div style="font-size: 0.82rem; opacity: 0.9; margin-top: 3px;">Cơ sở: <strong>${clusterName}</strong> (Dời sang sân/khung giờ trống trong cùng cụm sân)</div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.25rem; color: #94a3b8;" onclick="closeAdminRescheduleModal()"></i>
            </div>

            <div id="admin-reschedule-body" style="padding: 20px 24px; overflow-y: auto; flex: 1;">
                <div style="text-align: center; padding: 40px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i><p style="margin-top: 10px; color: var(--text-muted);">Đang tải dữ liệu lịch trống...</p></div>
            </div>

            <div style="padding: 14px 24px; background: #f8fafc; border-top: 1px solid #e2e8f0; display: flex; justify-content: flex-end; gap: 12px;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 22px; border-radius: 10px;" onclick="closeAdminRescheduleModal()">Hủy bỏ</button>
                <button type="button" id="btn-admin-open-reschedule-confirm" class="btn-primary btn-disabled" disabled style="width: auto; padding: 10px 24px; border-radius: 10px; font-weight: 700;" onclick="openAdminRescheduleConfirmModal()">
                    <i class="fa-solid fa-check" style="margin-right: 6px;"></i> Tiếp tục xác nhận
                </button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';

    try {
        const [sbRes, gtRes, kgRes, csRes] = await Promise.all([
            fetch(`${API_BASE_URL}/san-bong?cum_san_id=${clusterId}`),
            fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${clusterId}`),
            fetch(`${API_BASE_URL}/khung-gio`),
            fetch(`${API_BASE_URL}/cum-san/${clusterId}`)
        ]);

        const sbData = await sbRes.json();
        const gtData = await gtRes.json();
        const kgData = await kgRes.json();
        const csData = await csRes.json();

        if (csData.success && csData.data) {
            adminRescheduleState.gioMoCua = csData.data.GioMoCua.substring(0, 5);
            adminRescheduleState.gioDongCua = csData.data.GioDongCua.substring(0, 5);
        }

        adminRescheduleState.pitches = (sbData.data || []).filter(p => p.TrangThai === 'HoatDong');
        adminRescheduleState.giaTiens = gtData.data || [];
        adminRescheduleState.khungGios = kgData.data || [];

        await loadAdminRescheduleBookedSlots(adminRescheduleState.selectedPitchId);
        renderAdminRescheduleBody();
    } catch (e) {
        const bodyEl = document.getElementById('admin-reschedule-body');
        if (bodyEl) bodyEl.innerHTML = `<div style="color:red; text-align:center; padding:30px;">Lỗi tải dữ liệu lịch sân!</div>`;
    }
};

async function loadAdminRescheduleBookedSlots(pitchId) {
    const cacheBuster = new Date().getTime();
    const dsRes = await fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${pitchId}&_t=${cacheBuster}`);
    const dsJson = await dsRes.json();
    adminRescheduleState.bookedSlots = dsJson.data || [];
}

function renderAdminRescheduleBody() {
    const bodyEl = document.getElementById('admin-reschedule-body');
    if (!bodyEl || !adminRescheduleState.booking) return;

    const item = adminRescheduleState.booking;
    const isTour = Boolean(item.MaGiaiDau || item.ID_GiaiDau);
    const tenKhach = item.ID_NguoiDung ? (item.nguoi_dung?.HoTen || 'Khách hàng') : (item.TenNguoiDat || item.TenKhachVangLai || 'Khách vãng lai');
    const sdtKhach = item.ID_NguoiDung ? (item.nguoi_dung?.SoDienThoai || '') : (item.SDTNguoiDat || item.SDTKhachVangLai || '');
    const oldPitchName = item.san_bong ? item.san_bong.TenSan : 'Sân';
    const oldDateStr = item.NgayDa ? item.NgayDa.split('-').reverse().join('/') : '';
    const oldTimeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';
    const oldPrice = Number(item.TongTien || 0);
    const tienCoc = Number(item.TienCoc || 0);

    const pitchOptionsHtml = adminRescheduleState.pitches.map(p => {
        const pId = String(p.MaSanBong || p.ID);
        const loaiName = p.loaiSan?.TenLoaiSan || p.loai_san?.TenLoaiSan || '';
        const selected = pId === String(adminRescheduleState.selectedPitchId) ? 'selected' : '';
        return `<option value="${pId}" ${selected}>${p.TenSan} (${loaiName})</option>`;
    }).join('');

    const tourNoteHtml = (isTour && item.giai_dau)
        ? `<div style="font-size: 0.76rem; color: #4338ca; margin-top: 4px; font-weight: 600;"><i class="fa-solid fa-trophy"></i> Giải: ${item.giai_dau.TenGiaiDau} (${item.giai_dau.NgayBatDau.split('-').reverse().join('/')} - ${item.giai_dau.NgayKetThuc.split('-').reverse().join('/')})</div>`
        : '';

    bodyEl.innerHTML = `
        <div id="admin-reschedule-alert" class="modal-alert" style="display: none; margin-bottom: 14px;"></div>

        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #2563eb; border-radius: 12px; padding: 12px 16px; margin-bottom: 16px; font-size: 0.88rem;">
            <div style="font-weight: 700; color: #0f172a; margin-bottom: 4px;">Khách hàng: <span style="color:#2563eb;">${tenKhach} (${sdtKhach})</span></div>
            <div style="display: flex; flex-wrap: wrap; gap: 14px; color: #334155;">
                <span>Sân cũ: <strong>${oldPitchName}</strong></span>
                <span>Ngày cũ: <strong>${oldDateStr}</strong></span>
                <span>Giờ cũ: <strong style="color: var(--primary);">${oldTimeStr}</strong></span>
                <span>Giá cũ: <strong>${oldPrice.toLocaleString('vi-VN')}đ</strong></span>
                <span>Đã cọc: <strong style="color: #047857;">${tienCoc.toLocaleString('vi-VN')}đ</strong></span>
            </div>
            ${tourNoteHtml}
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 16px;">
            <div>
                <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; display: block; margin-bottom: 6px;">1. Chọn Sân bóng mới (Cùng cơ sở)</label>
                <select class="form-control" style="font-weight: 600; height: 42px;" onchange="handleAdminReschedulePitchChange(this.value)">
                    ${pitchOptionsHtml}
                </select>
            </div>
            <div>
                <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; display: block; margin-bottom: 6px;">2. Chọn Ngày đá mới</label>
                <input type="date" id="adm-resched-date" class="form-control" style="font-weight: 600; height: 42px;" value="${adminRescheduleState.selectedDate}" min="${adminRescheduleState.minDate}" onchange="handleAdminRescheduleDateChange(this.value)">
            </div>
        </div>

        <div style="margin-bottom: 16px;">
            <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; display: block; margin-bottom: 8px;">3. Chọn Khung giờ trống (Cập nhật Realtime)</label>
            <div id="adm-resched-slots-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 10px; max-height: 230px; overflow-y: auto; padding: 4px;"></div>
        </div>

        <div id="adm-resched-price-summary"></div>
    `;

    renderAdminRescheduleSlotsGrid();
    renderAdminReschedulePriceSummary();
}

window.handleAdminReschedulePitchChange = async function(newPitchId) {
    adminRescheduleState.selectedPitchId = String(newPitchId);
    adminRescheduleState.selectedKhungGioId = null;
    adminRescheduleState.selectedPrice = 0;

    const gridEl = document.getElementById('adm-resched-slots-grid');
    if (gridEl) gridEl.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding: 20px;"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải lịch sân...</div>`;

    await loadAdminRescheduleBookedSlots(newPitchId);
    renderAdminRescheduleSlotsGrid();
    renderAdminReschedulePriceSummary();
};

window.handleAdminRescheduleDateChange = function(newDate) {
    if (!newDate) return;
    if (adminRescheduleState.minDate && newDate < adminRescheduleState.minDate) {
        newDate = adminRescheduleState.minDate;
        document.getElementById('adm-resched-date').value = newDate;
    }
    adminRescheduleState.selectedDate = newDate;
    adminRescheduleState.selectedKhungGioId = null;
    adminRescheduleState.selectedPrice = 0;

    renderAdminRescheduleSlotsGrid();
    renderAdminReschedulePriceSummary();
};

function renderAdminRescheduleSlotsGrid() {
    const gridEl = document.getElementById('adm-resched-slots-grid');
    if (!gridEl || !adminRescheduleState.booking) return;

    const item = adminRescheduleState.booking;
    const pitchObj = adminRescheduleState.pitches.find(p => String(p.MaSanBong || p.ID) === String(adminRescheduleState.selectedPitchId));
    if (!pitchObj) {
        gridEl.innerHTML = `<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:20px;">Không tìm thấy sân.</div>`;
        return;
    }

    const loaiSanId = pitchObj.MaLoaiSan || pitchObj.ID_LoaiSan;
    const validPrices = adminRescheduleState.giaTiens.filter(gt => String(gt.MaLoaiSan || gt.ID_LoaiSan) === String(loaiSanId));
    const moCua = adminRescheduleState.gioMoCua;
    const dongCua = adminRescheduleState.gioDongCua;
    const now = new Date();
    const [y, m, d] = adminRescheduleState.selectedDate.split('-').map(Number);

    const oldPitchId = String(item.MaSanBong || item.ID_SanBong || item.san_bong?.ID);
    const oldKhungGioId = String(item.MaKhungGio || item.ID_KhungGio || item.khung_gio?.ID);
    const oldDate = item.NgayDa;

    let html = '';
    adminRescheduleState.khungGios.forEach(kg => {
        const maKG = String(kg.MaKhungGio || kg.ID);
        const start = kg.GioBatDau.substring(0, 5);
        const end = kg.GioKetThuc.substring(0, 5);
        const priceObj = validPrices.find(p => String(p.MaKhungGio || p.ID_KhungGio) === maKG);

        if (!priceObj || Number(priceObj.SoTien) <= 0 || !isTimeSlotWithinOperatingHours(start, end, moCua, dongCua)) {
            return;
        }

        const priceVal = Number(priceObj.SoTien);
        const timeStr = `${start} - ${end}`;
        const [startH, startM] = start.split(':').map(Number);
        const slotDateTime = new Date(y, m - 1, d, startH, startM);
        const isPast = slotDateTime <= now;

        const isCurrentBookingSlot = (
            String(adminRescheduleState.selectedPitchId) === oldPitchId &&
            adminRescheduleState.selectedDate === oldDate &&
            maKG === oldKhungGioId
        );

        const isBookedByOther = !isCurrentBookingSlot && adminRescheduleState.bookedSlots.some(b =>
            String(b.NgayDa).substring(0, 10) === adminRescheduleState.selectedDate &&
            String(b.MaKhungGio || b.ID_KhungGio) === maKG
        );

        const isSelected = String(adminRescheduleState.selectedKhungGioId) === maKG;

        if (isCurrentBookingSlot) {
            html += `
                <div style="padding: 10px 8px; border-radius: 10px; background: #eff6ff; border: 1.5px dashed #60a5fa; color: #1d4ed8; text-align: center; opacity: 0.85; cursor: not-allowed;">
                    <div style="font-weight: 800; font-size: 0.86rem;">${timeStr}</div>
                    <div style="font-size: 0.75rem; font-weight: 700; margin-top: 2px;">Ca hiện tại</div>
                </div>
            `;
        } else if (isPast || isBookedByOther) {
            html += `
                <div style="padding: 10px 8px; border-radius: 10px; background: #e2e8f0; border: 1px solid #cbd5e1; color: #64748b; text-align: center; cursor: not-allowed;">
                    <div style="font-weight: 700; font-size: 0.86rem;">${timeStr}</div>
                    <div style="font-size: 0.75rem; margin-top: 2px;">${isPast ? 'Quá giờ' : 'Đã đặt'}</div>
                </div>
            `;
        } else {
            const boxStyle = isSelected
                ? 'background: var(--primary); border: 2px solid var(--primary); color: #ffffff; box-shadow: 0 4px 10px rgba(22, 163, 74, 0.25);'
                : 'background: #f0fdf4; border: 1.5px solid #86efac; color: #0f172a;';
            const priceColor = isSelected ? '#fde047' : 'var(--primary)';

            html += `
                <div onclick="selectAdminRescheduleSlot('${maKG}', ${priceVal})" style="padding: 10px 8px; border-radius: 10px; text-align: center; cursor: pointer; transition: 0.15s; ${boxStyle}">
                    <div style="font-weight: 800; font-size: 0.86rem;">${timeStr}</div>
                    <div style="font-size: 0.8rem; font-weight: 700; color: ${priceColor}; margin-top: 2px;">${priceVal.toLocaleString('vi-VN')}đ</div>
                </div>
            `;
        }
    });

    gridEl.innerHTML = html || `<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:20px;">Không có khung giờ hoạt động nào.</div>`;

    const btnConfirm = document.getElementById('btn-admin-open-reschedule-confirm');
    if (btnConfirm) {
        if (adminRescheduleState.selectedKhungGioId) {
            btnConfirm.disabled = false;
            btnConfirm.classList.remove('btn-disabled');
        } else {
            btnConfirm.disabled = true;
            btnConfirm.classList.add('btn-disabled');
        }
    }
}

window.selectAdminRescheduleSlot = function(maKhungGio, priceVal) {
    adminRescheduleState.selectedKhungGioId = String(maKhungGio);
    adminRescheduleState.selectedPrice = Number(priceVal);
    renderAdminRescheduleSlotsGrid();
    renderAdminReschedulePriceSummary();
};

function calculateAdminInvoiceAfterReschedule(newSlotPrice) {
    const item = adminRescheduleState.booking;
    const maHD = item.MaHoaDonDatSan;
    const hdObj = item.hoa_don_dat_san || item.hoaDonDatSan || null;
    const invoiceMatches = maHD
        ? staffDatSanData.filter(m => m.MaHoaDonDatSan === maHD)
        : [item];

    let tongTienSanGocMoi = 0;
    let tongCocKhongDen = 0;
    let tongDaCoc = 0;

    invoiceMatches.forEach(m => {
        const isTarget = String(m.ID) === String(item.ID);
        const donGia = isTarget ? Number(newSlotPrice) : Number(m.TongTien || 0);
        const coc = Number(m.TienCoc || 0);

        if (m.TrangThai !== 'DaHuy') {
            tongDaCoc += coc;
        }
        if (m.TrangThai === 'DaCoc' || m.TrangThai === 'HoanThanh') {
            tongTienSanGocMoi += donGia;
        } else if (m.TrangThai === 'KhongDen') {
            tongCocKhongDen += coc;
        }
    });

    const km = hdObj ? (hdObj.khuyen_mai || hdObj.khuyenMai || null) : null;
    let soTienGiam = 0;
    if (hdObj && hdObj.MaKhuyenMai && km && tongTienSanGocMoi >= Number(km.GiaTriHoaDonToiThieu || 0)) {
        if (km.LoaiKhuyenMai === 'PhanTram') {
            soTienGiam = Math.round(tongTienSanGocMoi * (Number(km.GiaTri || 0) / 100));
            if (Number(km.GiaTriToiDa || 0) > 0 && soTienGiam > Number(km.GiaTriToiDa)) {
                soTienGiam = Number(km.GiaTriToiDa);
            }
        } else {
            soTienGiam = Number(km.GiaTri || 0);
        }
        soTienGiam = Math.min(tongTienSanGocMoi, soTienGiam);
    }

    const tienSauGiam = Math.max(0, tongTienSanGocMoi - soTienGiam);
    const thueVATMoi = Math.floor((tienSauGiam * 0.08) / 1000) * 1000;
    const tongHoaDonMoi = tienSauGiam + thueVATMoi + tongCocKhongDen;
    const conThuTaiSanMoi = Math.max(0, tongHoaDonMoi - tongDaCoc);

    const tienHoanChenhLech = Math.max(0, tongDaCoc - tongHoaDonMoi);

    return {
        tongTienSanGocMoi,
        soTienGiam,
        thueVATMoi,
        tongHoaDonMoi,
        tongDaCoc,
        conThuTaiSanMoi,
        tienHoanChenhLech,
        isInvalidBelowDeposit: false
    };
}

function renderAdminReschedulePriceSummary() {
    const summaryEl = document.getElementById('adm-resched-price-summary');
    if (!summaryEl || !adminRescheduleState.booking) return;

    if (!adminRescheduleState.selectedKhungGioId) {
        summaryEl.innerHTML = `
            <div style="background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 12px; padding: 12px 16px; text-align: center; color: #64748b; font-size: 0.86rem;">
                Vui lòng chọn một khung giờ trống ở trên để xem chi tiết giá và hóa đơn cập nhật.
            </div>
        `;
        return;
    }

    const item = adminRescheduleState.booking;
    const oldPrice = Number(item.TongTien || 0);
    const newPrice = Number(adminRescheduleState.selectedPrice || 0);
    const diff = newPrice - oldPrice;
    const diffStr = diff === 0
        ? '<span style="color:#64748b;">Không đổi (0đ)</span>'
        : (diff > 0
            ? `<span style="color:#ea580c; font-weight:700;">+${diff.toLocaleString('vi-VN')}đ</span>`
            : `<span style="color:#16a34a; font-weight:700;">${diff.toLocaleString('vi-VN')}đ</span>`);

    const calc = calculateAdminInvoiceAfterReschedule(newPrice);

    summaryEl.innerHTML = `
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 14px 16px; font-size: 0.88rem;">
            <div style="font-weight: 800; color: #065f46; margin-bottom: 8px;"><i class="fa-solid fa-calculator"></i> Tạm tính Hóa đơn sau khi dời lịch:</div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                <div>Đơn giá ca mới: <strong>${newPrice.toLocaleString('vi-VN')}đ</strong> (${diffStr})</div>
                <div>Thuế VAT (8% HĐ): <strong>${calc.thueVATMoi.toLocaleString('vi-VN')}đ</strong></div>
                <div>Tổng hóa đơn mới: <strong style="color:#0f172a;">${calc.tongHoaDonMoi.toLocaleString('vi-VN')}đ</strong></div>
                <div>Đã đặt cọc (Giữ nguyên): <strong style="color:#047857;">${calc.tongDaCoc.toLocaleString('vi-VN')}đ</strong></div>
            </div>
            <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed #86efac; display: flex; justify-content: space-between; align-items: center; font-size: 0.95rem;">
                <span style="font-weight: 700; color: #0f172a;">Còn thu tại sân (Đã tính chênh lệch):</span>
                <strong style="color: #ea580c; font-size: 1.08rem;">${calc.conThuTaiSanMoi.toLocaleString('vi-VN')}đ</strong>
            </div>
            ${calc.tienHoanChenhLech > 0 ? `
                <div style="margin-top:8px; padding:8px 10px; border-radius:8px; background:#ecfdf5; border:1px solid #6ee7b7; color:#047857; font-weight:700; font-size:0.84rem;">
                    <i class="fa-solid fa-rotate-left"></i> ${
                        item.ID_NguoiDung
                            ? `Hoàn chênh lệch <strong>+${calc.tienHoanChenhLech.toLocaleString('vi-VN')}đ</strong> tự động về Ví khách hàng!`
                            : `Cần hoàn trực tiếp tiền chênh lệch <strong>+${calc.tienHoanChenhLech.toLocaleString('vi-VN')}đ</strong> cho khách vãng lai (Hệ thống sẽ gửi Email xác nhận)!`
                    }
                </div>
            ` : ''}
        </div>
    `;
}

window.refreshAdminRescheduleSlotsRealtime = async function() {
    const modal = document.getElementById('admin-reschedule-modal');
    if (!modal || modal.style.display !== 'flex' || !adminRescheduleState.selectedPitchId) return;

    await loadAdminRescheduleBookedSlots(adminRescheduleState.selectedPitchId);

    if (adminRescheduleState.selectedKhungGioId) {
        const isTakenNow = adminRescheduleState.bookedSlots.some(b =>
            String(b.NgayDa).substring(0, 10) === adminRescheduleState.selectedDate &&
            String(b.MaKhungGio || b.ID_KhungGio) === String(adminRescheduleState.selectedKhungGioId)
        );
        if (isTakenNow) {
            adminRescheduleState.selectedKhungGioId = null;
            adminRescheduleState.selectedPrice = 0;
        }
    }

    renderAdminRescheduleSlotsGrid();
    renderAdminReschedulePriceSummary();
};

window.closeAdminRescheduleModal = function() {
    const modal = document.getElementById('admin-reschedule-modal');
    if (modal) modal.style.display = 'none';
};

window.openAdminRescheduleConfirmModal = function() {
    if (!adminRescheduleState.booking || !adminRescheduleState.selectedKhungGioId) return;

    const calc = calculateAdminInvoiceAfterReschedule(adminRescheduleState.selectedPrice);

    const item = adminRescheduleState.booking;
    const oldPitchName = item.san_bong ? item.san_bong.TenSan : 'Sân';
    const oldDateStr = item.NgayDa ? item.NgayDa.split('-').reverse().join('/') : '';
    const oldTimeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';

    const newPitchObj = adminRescheduleState.pitches.find(p => String(p.MaSanBong || p.ID) === String(adminRescheduleState.selectedPitchId));
    const newKgObj = adminRescheduleState.khungGios.find(k => String(k.MaKhungGio || k.ID) === String(adminRescheduleState.selectedKhungGioId));
    const newPitchName = newPitchObj ? newPitchObj.TenSan : 'Sân mới';
    const newDateStr = adminRescheduleState.selectedDate.split('-').reverse().join('/');
    const newTimeStr = newKgObj ? `${newKgObj.GioBatDau.substring(0,5)} - ${newKgObj.GioKetThuc.substring(0,5)}` : '';

    let confirmModal = document.getElementById('admin-reschedule-confirm-modal');
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'admin-reschedule-confirm-modal';
        confirmModal.className = 'modal-overlay';
        confirmModal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        document.body.appendChild(confirmModal);
    }

    confirmModal.innerHTML = `
        <div class="modal-content" style="max-width: 450px; width: 92%; text-align: center; padding: 28px 24px; border-radius: 16px;">
            <div style="font-size: 3.2rem; color: #2563eb; margin-bottom: 12px;"><i class="fa-solid fa-circle-question"></i></div>
            <h3 style="margin-bottom: 10px; font-size: 1.3rem; font-weight: 800; color: #0f172a;">Xác nhận Dời Lịch Đặt Sân?</h3>
            <p style="color: #475569; font-size: 0.9rem; margin-bottom: 14px;">Hệ thống sẽ cập nhật lịch mới và thông báo cho khách hàng:</p>
            
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px 14px; text-align: left; font-size: 0.86rem; line-height: 1.65; margin-bottom: 20px;">
                <div><span style="color:#64748b;">Lịch cũ:</span> <strong>${oldPitchName}</strong> &bull; ${oldTimeStr} (${oldDateStr})</div>
                <div style="color:#059669;"><span style="color:#64748b;">Lịch mới:</span> <strong>${newPitchName} &bull; ${newTimeStr} (${newDateStr})</strong></div>
                <div><span style="color:#64748b;">Đơn giá khung giờ mới:</span> <strong>${adminRescheduleState.selectedPrice.toLocaleString('vi-VN')}đ</strong></div>
                ${calc.tienHoanChenhLech > 0
                    ? `<div style="border-top:1px dashed #cbd5e1; margin-top:6px; padding-top:6px;"><span style="color:#64748b;">${item.ID_NguoiDung ? 'Hoàn chênh lệch về Ví:' : 'Hoàn trực tiếp cho khách:'}</span> <strong style="color:#047857;">+${calc.tienHoanChenhLech.toLocaleString('vi-VN')}đ</strong></div>`
                    : `<div style="border-top:1px dashed #cbd5e1; margin-top:6px; padding-top:6px;"><span style="color:#64748b;">Còn thu tại sân (HĐ):</span> <strong style="color:#ea580c;">${calc.conThuTaiSanMoi.toLocaleString('vi-VN')}đ</strong></div>`
                }
            </div>

            <div style="display: flex; gap: 12px; justify-content: center;">
                <button type="button" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('admin-reschedule-confirm-modal').style.display='none'">Quay lại</button>
                <button type="button" id="btn-exec-admin-reschedule" class="btn-primary" style="flex: 1.3; padding: 10px; background: #2563eb; border-color: #2563eb;" onclick="executeAdminReschedule()">Đồng ý dời lịch</button>
            </div>
        </div>
    `;

    confirmModal.style.display = 'flex';
};

window.executeAdminReschedule = async function() {
    const item = adminRescheduleState.booking;
    if (!item) return;

    const btn = document.getElementById('btn-exec-admin-reschedule');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/dat-san/${item.ID}/doi-lich`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ma_san_bong_moi: adminRescheduleState.selectedPitchId,
                ma_khung_gio_moi: adminRescheduleState.selectedKhungGioId,
                ngay_da_moi: adminRescheduleState.selectedDate
            })
        });

        const data = await res.json();
        document.getElementById('admin-reschedule-confirm-modal').style.display = 'none';

        if (res.ok && data.success) {
            closeAdminRescheduleModal();
            showSystemModal('Thành công', data.message, 'success');
            if (typeof loadStaffDanhSachDatSan === 'function' && document.getElementById('staff-datsan-table-body')) {
                loadStaffDanhSachDatSan();
            }
        } else {
            const alertBox = document.getElementById('admin-reschedule-alert');
            if (alertBox) {
                alertBox.textContent = data.message || 'Không thể dời lịch!';
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            }
            await refreshAdminRescheduleSlotsRealtime();
        }
    } catch (e) {
        document.getElementById('admin-reschedule-confirm-modal').style.display = 'none';
        showSystemModal('Lỗi', 'Mất kết nối máy chủ!', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = 'Đồng ý dời lịch';
        }
    }
};

// ======================================================
// MODULE: LỊCH TRÌNH TIMELINE GIẢI ĐẤU (GANTT TIMELINE CHO QUẢN LÝ SÂN & NHÂN VIÊN)
// ======================================================
let clusterTournamentTimelineState = {
    containerId: '',
    rawList: [],
    startDateYmd: '',
    rangeDays: 14,          // 14 ngày hoặc 30 ngày
    statusFilter: 'ACTIVE', // 'ALL' | 'ACTIVE' (Đang & Sắp diễn ra) | 'ONGOING' | 'UPCOMING' | 'BOOKED' | 'WAITING'
    pitchFilter: 'ALL',     // 'ALL' hoặc MaSanBong
    dayModeFilter: 'ALL',   // 'ALL' (Tất cả các ngày) | 'WEEKEND' (Chỉ hiện giải có lịch cuối tuần T7-CN)
    searchKeyword: ''
};

const TOURNAMENT_PALETTES = [
    { bg: '#10b981', light: '#ecfdf5', border: '#6ee7b7', text: '#065f46', badgeBg: '#d1fae5' }, // Emerald
    { bg: '#3b82f6', light: '#eff6ff', border: '#93c5fd', text: '#1e40af', badgeBg: '#dbeafe' }, // Royal Blue
    { bg: '#f59e0b', light: '#fffbeb', border: '#fcd34d', text: '#92400e', badgeBg: '#fef3c7' }, // Amber
    { bg: '#8b5cf6', light: '#f5f3ff', border: '#c4b5fd', text: '#5b21b6', badgeBg: '#ede9fe' }, // Violet
    { bg: '#ec4899', light: '#fdf2f8', border: '#f9a8d4', text: '#9d174d', badgeBg: '#fce7f3' }, // Rose
    { bg: '#06b6d4', light: '#ecfeff', border: '#67e8f9', text: '#155e75', badgeBg: '#cffafe' }  // Cyan
];

function getLocalTodayYmdTimeline() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

window.initAndRenderTournamentTimeline = function(containerId, tournamentsData) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;

    clusterTournamentTimelineState.containerId = containerId;
    clusterTournamentTimelineState.rawList = Array.isArray(tournamentsData) ? tournamentsData : [];

    if (!clusterTournamentTimelineState.startDateYmd) {
        // Mặc định lùi 1 ngày so với hôm nay để dễ nhìn bối cảnh giải đang diễn ra
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const pad = n => n < 10 ? '0' + n : n;
        clusterTournamentTimelineState.startDateYmd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    renderTournamentTimelinePanel();
};

window.shiftTournamentTimelineDays = function(offset) {
    if (offset === 0) {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const pad = n => n < 10 ? '0' + n : n;
        clusterTournamentTimelineState.startDateYmd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else {
        const base = new Date(clusterTournamentTimelineState.startDateYmd + 'T00:00:00');
        base.setDate(base.getDate() + offset);
        const pad = n => n < 10 ? '0' + n : n;
        clusterTournamentTimelineState.startDateYmd = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
    }
    renderTournamentTimelineGridOnly();
};

window.handleTournamentTimelineFilterChange = function(field, value) {
    clusterTournamentTimelineState[field] = value;
    renderTournamentTimelineGridOnly();
};

function renderTournamentTimelinePanel() {
    const wrap = document.getElementById(clusterTournamentTimelineState.containerId);
    if (!wrap) return;

    // Tổng hợp danh sách tất cả các Sân con có xuất hiện trong các giải đấu để đưa vào Bộ lọc Sân
    const pitchMap = {};
    clusterTournamentTimelineState.rawList.forEach(gd => {
        if (gd.cac_san_su_dung) {
            Object.entries(gd.cac_san_su_dung).forEach(([maSan, tenSan]) => {
                pitchMap[maSan] = tenSan;
            });
        }
    });

    const pitchOptionsHtml = Object.entries(pitchMap).map(([ma, ten]) =>
        `<option value="${ma}" ${clusterTournamentTimelineState.pitchFilter === ma ? 'selected' : ''}>${ten}</option>`
    ).join('');

    // Style chuẩn cho các thẻ <select> và <input> trên thanh bộ lọc để không bị cắt chân chữ (g, y, p) và không bị che chữ bên phải
    const filterSelectStyle = `height: 38px; padding: 0 32px 0 12px; line-height: 1.4; font-size: 0.85rem; font-weight: 600; color: #1e293b; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; box-sizing: border-box; cursor: pointer; width: auto;`;

    wrap.innerHTML = `
        <div class="panel" style="border-top: 4px solid #0d8a5e; overflow: hidden;">
            <!-- Header & Thanh điều hướng thời gian -->
            <div class="panel-header" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; padding: 18px 22px; background: #ffffff; border-bottom: 1px solid #e2e8f0;">
                <div>
                    <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                        <span style="width: 34px; height: 34px; border-radius: 9px; background: #ecfdf5; color: #059669; display: inline-flex; align-items: center; justify-content: center; font-size: 1rem;">
                            <i class="fa-solid fa-trophy"></i>
                        </span>
                        <div>
                            <h3 style="margin: 0; font-size: 1.08rem; font-weight: 700; color: #0f172a;">Lịch trình Giải đấu tại Cơ sở (Gantt Timeline)</h3>
                            <p style="margin: 2px 0 0 0; font-size: 0.82rem; color: #64748b; font-weight: 400;">
                                Theo dõi trực quan các giải đấu diễn ra liên tục, cách ngày hoặc đá cuối tuần. Nhấp vào từng thanh giải đấu để xem chi tiết ca đá.
                            </p>
                        </div>
                    </div>
                </div>

                <!-- Điều hướng thời gian -->
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; background: #f8fafc; padding: 6px 10px; border-radius: 10px; border: 1px solid #e2e8f0;">
                    <button type="button" class="btn-outline-sm" style="height: 36px; padding: 0 12px; display: inline-flex; align-items: center; gap: 5px; background: #fff; font-size: 0.84rem;" onclick="shiftTournamentTimelineDays(-7)" title="Lùi 7 ngày">
                        <i class="fa-solid fa-chevron-left"></i> 7 ngày
                    </button>
                    <button type="button" class="btn-outline-sm" style="height: 36px; padding: 0 14px; display: inline-flex; align-items: center; background: #fff; color: var(--primary); border-color: #86efac; font-weight: 700; font-size: 0.84rem;" onclick="shiftTournamentTimelineDays(0)">
                        Hôm nay
                    </button>
                    <input type="date" id="tl-start-date-picker" class="form-control" style="width: 150px; height: 36px; padding: 0 10px; line-height: 1.4; font-size: 0.84rem; font-weight: 600; background: #fff; box-sizing: border-box;" value="${clusterTournamentTimelineState.startDateYmd}" onchange="handleTournamentTimelineFilterChange('startDateYmd', this.value)">
                    <button type="button" class="btn-outline-sm" style="height: 36px; padding: 0 12px; display: inline-flex; align-items: center; gap: 5px; background: #fff; font-size: 0.84rem;" onclick="shiftTournamentTimelineDays(7)" title="Tiến 7 ngày">
                        7 ngày <i class="fa-solid fa-chevron-right"></i>
                    </button>
                    <select class="form-control" style="${filterSelectStyle} height: 36px; min-width: 148px;" onchange="handleTournamentTimelineFilterChange('rangeDays', Number(this.value))">
                        <option value="14" ${clusterTournamentTimelineState.rangeDays === 14 ? 'selected' : ''}>Khung 14 ngày</option>
                        <option value="21" ${clusterTournamentTimelineState.rangeDays === 21 ? 'selected' : ''}>Khung 21 ngày</option>
                        <option value="30" ${clusterTournamentTimelineState.rangeDays === 30 ? 'selected' : ''}>Khung 30 ngày</option>
                    </select>
                </div>
            </div>

            <!-- Thanh Bộ lọc đa năng (Đã bỏ icon ở các lựa chọn và bỏ mục Sắp khai mạc) -->
            <div style="padding: 14px 22px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;">
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap; flex: 1;">
                    <!-- 1. Tìm kiếm tên giải / khách / SĐT -->
                    <div style="position: relative; min-width: 240px; flex: 1; max-width: 290px;">
                        <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: #94a3b8; font-size: 0.85rem;"></i>
                        <input type="text" class="form-control" style="width: 100%; height: 38px; padding: 0 12px 0 34px; line-height: 1.4; font-size: 0.85rem; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; box-sizing: border-box;" placeholder="Tìm tên giải, mã #GD, tên khách, SĐT..." value="${clusterTournamentTimelineState.searchKeyword}" oninput="handleTournamentTimelineFilterChange('searchKeyword', this.value)">
                    </div>

                    <!-- 2. Lọc theo Trạng thái tiến độ -->
                    <select class="form-control" style="${filterSelectStyle} min-width: 215px;" onchange="handleTournamentTimelineFilterChange('statusFilter', this.value)">
                        <option value="ACTIVE" ${clusterTournamentTimelineState.statusFilter === 'ACTIVE' ? 'selected' : ''}>Đang & Sắp diễn ra</option>
                        <option value="ALL" ${clusterTournamentTimelineState.statusFilter === 'ALL' ? 'selected' : ''}>Tất cả giải đấu</option>
                        <option value="ONGOING" ${clusterTournamentTimelineState.statusFilter === 'ONGOING' ? 'selected' : ''}>Đang diễn ra</option>
                        <option value="BOOKED" ${clusterTournamentTimelineState.statusFilter === 'BOOKED' ? 'selected' : ''}>Đã đặt lịch sân (Đã cọc)</option>
                        <option value="WAITING" ${clusterTournamentTimelineState.statusFilter === 'WAITING' ? 'selected' : ''}>Chờ duyệt / Chờ đặt lịch</option>
                    </select>

                    <!-- 3. Lọc theo Sân con tham gia -->
                    <select class="form-control" style="${filterSelectStyle} min-width: 165px;" onchange="handleTournamentTimelineFilterChange('pitchFilter', this.value)">
                        <option value="ALL">Tất cả sân con</option>
                        ${pitchOptionsHtml}
                    </select>

                    <!-- 4. Lọc theo kiểu lịch đá -->
                    <select class="form-control" style="${filterSelectStyle} min-width: 235px;" onchange="handleTournamentTimelineFilterChange('dayModeFilter', this.value)">
                        <option value="ALL" ${clusterTournamentTimelineState.dayModeFilter === 'ALL' ? 'selected' : ''}>Mọi kiểu lịch thi đấu</option>
                        <option value="WEEKEND" ${clusterTournamentTimelineState.dayModeFilter === 'WEEKEND' ? 'selected' : ''}>Giải có đá Cuối tuần (T7/CN)</option>
                        <option value="INTERMITTENT" ${clusterTournamentTimelineState.dayModeFilter === 'INTERMITTENT' ? 'selected' : ''}>Giải đá cách ngày / ngắt quãng</option>
                        <option value="CONTINUOUS" ${clusterTournamentTimelineState.dayModeFilter === 'CONTINUOUS' ? 'selected' : ''}>Giải đá liên tục (Không nghỉ)</option>
                    </select>
                </div>

                <!-- Chú thích ký hiệu (Legend) -->
                <div style="display: flex; align-items: center; gap: 14px; font-size: 0.78rem; color: #475569; flex-wrap: wrap;">
                    <span style="display: inline-flex; align-items: center; gap: 6px;">
                        <span style="width: 18px; height: 10px; border-radius: 99px; background: #10b981; display: inline-block;"></span>
                        <strong>Ngày có trận thi đấu</strong>
                    </span>
                    <span style="display: inline-flex; align-items: center; gap: 6px;">
                        <span style="width: 22px; height: 6px; border-radius: 99px; background: #e2e8f0; border: 1px dashed #64748b; display: inline-block;"></span>
                        <span>Ngày nghỉ giữa giải (Cách ngày)</span>
                    </span>
                    <span style="display: inline-flex; align-items: center; gap: 6px;">
                        <span style="width: 18px; height: 10px; border-radius: 99px; background: repeating-linear-gradient(45deg, #fef3c7, #fef3c7 4px, #fde68a 4px, #fde68a 8px); border: 1px solid #f59e0b; display: inline-block;"></span>
                        <span>Chờ khách đặt khung giờ</span>
                    </span>
                </div>
            </div>

            <!-- Lưới Gantt Chart Timeline -->
            <div id="tournament-gantt-grid-container"></div>
        </div>
    `;

    renderTournamentTimelineGridOnly();
}

function renderTournamentTimelineGridOnly() {
    const gridContainer = document.getElementById('tournament-gantt-grid-container');
    if (!gridContainer) return;

    const picker = document.getElementById('tl-start-date-picker');
    if (picker && picker.value !== clusterTournamentTimelineState.startDateYmd) {
        picker.value = clusterTournamentTimelineState.startDateYmd;
    }

    const todayYmd = getLocalTodayYmdTimeline();
    const rangeDays = clusterTournamentTimelineState.rangeDays || 14;
    const baseDate = new Date(clusterTournamentTimelineState.startDateYmd + 'T00:00:00');
    const pad = n => n < 10 ? '0' + n : n;

    // 1. Tạo mảng cột ngày trên trục ngang
    const dateCols = [];
    for (let i = 0; i < rangeDays; i++) {
        const d = new Date(baseDate);
        d.setDate(baseDate.getDate() + i);
        const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const dayOfWeek = d.getDay(); // 0: CN, 6: T7
        const isWeekend = (dayOfWeek === 0 || dayOfWeek === 6);
        const isToday = (ymd === todayYmd);

        dateCols.push({
            index: i,
            ymd: ymd,
            ddmm: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
            dayLabel: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dayOfWeek],
            isWeekend: isWeekend,
            isToday: isToday
        });
    }

    const windowStartYmd = dateCols[0].ymd;
    const windowEndYmd = dateCols[dateCols.length - 1].ymd;

    // 2. Lọc danh sách giải đấu theo 4 Bộ lọc + Giao thoa với khung thời gian đang xem
    const kw = clusterTournamentTimelineState.searchKeyword.toLowerCase().trim();
    const stFilter = clusterTournamentTimelineState.statusFilter;
    const pFilter = clusterTournamentTimelineState.pitchFilter;
    const modeFilter = clusterTournamentTimelineState.dayModeFilter;

    const filteredTournaments = clusterTournamentTimelineState.rawList.filter(gd => {
        // Giao thoa với cửa sổ ngày đang xem
        const isOverlappingWindow = (gd.ngay_ket_thuc >= windowStartYmd && gd.ngay_bat_dau <= windowEndYmd);
        if (!isOverlappingWindow) return false;

        // Lọc từ khóa
        if (kw !== '') {
            const matchText =
                String(gd.ten_giai_dau || '').toLowerCase().includes(kw) ||
                String(gd.ma_giai_dau || '').toLowerCase().includes(kw) ||
                (`gd-${gd.ma_giai_dau}`).toLowerCase().includes(kw) ||
                String(gd.khach_hang || '').toLowerCase().includes(kw) ||
                String(gd.so_dien_thoai || '').toLowerCase().includes(kw);
            if (!matchText) return false;
        }

        // Phân loại trạng thái thực tế
        const isOngoing = (gd.ngay_bat_dau <= todayYmd && gd.ngay_ket_thuc >= todayYmd && gd.trang_thai_giai !== 'HoanThanh');
        const isFinished = (gd.ngay_ket_thuc < todayYmd || gd.trang_thai_giai === 'HoanThanh');

        if (stFilter === 'ACTIVE' && isFinished) return false;
        if (stFilter === 'ONGOING' && !isOngoing) return false;
        if (stFilter === 'BOOKED' && !gd.da_dat_san) return false;
        if (stFilter === 'WAITING' && gd.da_dat_san) return false;

        // Lọc theo sân con
        if (pFilter !== 'ALL') {
            if (!gd.cac_san_su_dung || !gd.cac_san_su_dung[pFilter]) return false;
        }

        // Lọc theo kiểu lịch đá (Cuối tuần / Ngắt quãng / Liên tục)
        const matchDates = Object.keys(gd.ngay_co_tran || {}).sort();

        // Kiểm tra xem giữa các ngày thực tế có trận có tồn tại khoảng trống (cách ngày > 1 ngày) hay không
        let hasGapBetweenMatchDays = false;
        for (let i = 1; i < matchDates.length; i++) {
            const prevDate = new Date(matchDates[i - 1] + 'T00:00:00');
            const currDate = new Date(matchDates[i] + 'T00:00:00');
            const diffDays = Math.round((currDate - prevDate) / 86400000);
            if (diffDays > 1) {
                hasGapBetweenMatchDays = true;
                break;
            }
        }

        if (modeFilter === 'WEEKEND') {
            const hasWeekendMatch = matchDates.some(dStr => {
                const dayNum = new Date(dStr + 'T00:00:00').getDay();
                return dayNum === 0 || dayNum === 6;
            });
            const spanHasWeekend = !gd.da_dat_san && dateCols.some(c => c.isWeekend && c.ymd >= gd.ngay_bat_dau && c.ymd <= gd.ngay_ket_thuc);
            if (!hasWeekendMatch && !spanHasWeekend) return false;
        } else if (modeFilter === 'INTERMITTENT') {
            // Chỉ lấy giải đã đặt lịch và có ít nhất 2 ngày thi đấu bị ngắt quãng (cách nhau >= 2 ngày)
            if (!gd.da_dat_san || matchDates.length < 2 || !hasGapBetweenMatchDays) return false;
        } else if (modeFilter === 'CONTINUOUS') {
            // Chỉ lấy giải đã đặt lịch mà các ngày thi đấu liền mạch hoàn toàn (không có ngày nghỉ ở giữa)
            if (!gd.da_dat_san || matchDates.length === 0 || hasGapBetweenMatchDays) return false;
        }

        return true;
    });

    if (filteredTournaments.length === 0) {
        gridContainer.innerHTML = `
            <div style="padding: 45px 20px; text-align: center; color: #64748b; background: #ffffff;">
                <i class="fa-regular fa-calendar-xmark" style="font-size: 2.4rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
                <div style="font-weight: 700; color: #334155; font-size: 0.96rem; margin-bottom: 4px;">Không có giải đấu nào trong khoảng thời gian / bộ lọc này</div>
                <div style="font-size: 0.84rem;">Bạn có thể bấm nút <strong>7 ngày</strong> tiếp theo hoặc đổi bộ lọc sang <strong>Tất cả giải đấu</strong> để kiểm tra.</div>
            </div>
        `;
        return;
    }

    const colMinWidth = rangeDays <= 14 ? 64 : 50;

    // 3. Vẽ Header các cột ngày + Cột cố định Thông tin giải đấu bên trái
    let html = `
        <div style="width: 100%; overflow-x: auto; overflow-y: auto; max-height: 460px; position: relative; background: #ffffff;">
            <div style="min-width: ${300 + rangeDays * colMinWidth}px; position: relative;">
                
                <!-- HÀNG TIÊU ĐỀ NGÀY (STICKY TOP) -->
                <div style="display: grid; grid-template-columns: 300px repeat(${rangeDays}, minmax(${colMinWidth}px, 1fr)); position: sticky; top: 0; z-index: 15; background: #f8fafc; border-bottom: 2px solid #cbd5e1;">
                    <div style="position: sticky; left: 0; z-index: 20; background: #f1f5f9; padding: 12px 16px; font-size: 0.78rem; font-weight: 800; color: #334155; text-transform: uppercase; letter-spacing: 0.04em; border-right: 2px solid #cbd5e1; display: flex; align-items: center; justify-content: space-between;">
                        <span>THÔNG TIN GIẢI ĐẤU (${filteredTournaments.length})</span>
                        <span style="font-size: 0.72rem; color: #64748b; font-weight: 600;">Mã / Khách</span>
                    </div>
                    ${dateCols.map(col => {
                        let thBg = col.isWeekend ? '#fffbeb' : '#f8fafc';
                        let dayColor = col.isWeekend ? '#d97706' : '#64748b';
                        let dateColor = '#0f172a';
                        let topBadge = '';

                        if (col.isToday) {
                            thBg = '#ecfdf5';
                            dayColor = '#059669';
                            dateColor = '#059669';
                            topBadge = `<span style="display: block; font-size: 0.62rem; background: #10b981; color: #fff; border-radius: 4px; padding: 1px 4px; margin-bottom: 2px; font-weight: 800;">HÔM NAY</span>`;
                        }

                        return `
                            <div style="background: ${thBg}; border-right: 1px solid #e2e8f0; padding: 8px 4px; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center; ${col.isToday ? 'border-bottom: 3px solid #10b981;' : ''}">
                                ${topBadge}
                                <span style="font-size: 0.73rem; font-weight: 700; color: ${dayColor};">${col.dayLabel}</span>
                                <span style="font-size: 0.84rem; font-weight: 800; color: ${dateColor}; margin-top: 1px;">${col.ddmm}</span>
                            </div>
                        `;
                    }).join('')}
                </div>
    `;

    // 4. Vẽ từng Hàng Giải đấu
    filteredTournaments.forEach((gd, rowIdx) => {
        const palette = TOURNAMENT_PALETTES[rowIdx % TOURNAMENT_PALETTES.length];
        const startFmt = gd.ngay_bat_dau.split('-').reverse().slice(0, 2).join('/');
        const endFmt = gd.ngay_ket_thuc.split('-').reverse().slice(0, 2).join('/');
        const sanNames = Object.values(gd.cac_san_su_dung || {});
        const sanText = sanNames.length > 0 ? sanNames.join(', ') : 'Chưa chọn sân con';

        // Badge trạng thái của giải
        let statusTag = '';
        if (gd.trang_thai_giai === 'ChoDuyet') {
            statusTag = `<span style="background:#fef3c7; color:#b45309; border:1px solid #fde68a; padding:2px 7px; border-radius:99px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Chờ duyệt</span>`;
        } else if (!gd.da_dat_san) {
            statusTag = `<span style="background:#fff7ed; color:#ea580c; border:1px solid #fed7aa; padding:2px 7px; border-radius:99px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Chờ đặt lịch</span>`;
        } else if (gd.ngay_bat_dau <= todayYmd && gd.ngay_ket_thuc >= todayYmd) {
            statusTag = `<span style="background:#dcfce7; color:#15803d; border:1px solid #86efac; padding:2px 7px; border-radius:99px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Đang diễn ra</span>`;
        } else if (gd.ngay_bat_dau > todayYmd) {
            statusTag = `<span style="background:#dbeafe; color:#1d4ed8; border:1px solid #93c5fd; padding:2px 7px; border-radius:99px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Sắp diễn ra</span>`;
        } else {
            statusTag = `<span style="background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; padding:2px 7px; border-radius:99px; font-size:0.7rem; font-weight:700; white-space:nowrap;">Đã kết thúc</span>`;
        }

        const spanStartIdx = dateCols.findIndex(c => c.ymd >= gd.ngay_bat_dau);
        let spanEndIdx = -1;
        for (let i = dateCols.length - 1; i >= 0; i--) {
            if (dateCols[i].ymd <= gd.ngay_ket_thuc) {
                spanEndIdx = i;
                break;
            }
        }

        // Gom các ngày có trận đấu thực tế liền kề nhau thành các Thanh phân đoạn (Contiguous Segments)
        const segments = [];
        if (gd.da_dat_san) {
            let currentSeg = null;
            dateCols.forEach((col, idx) => {
                let dayInfo = gd.ngay_co_tran ? gd.ngay_co_tran[col.ymd] : null;
                if (dayInfo && pFilter !== 'ALL') {
                    const filteredMatches = (dayInfo.ds_tran || []).filter(t => String(t.ma_san_bong) === String(pFilter));
                    dayInfo = filteredMatches.length > 0
                        ? { ...dayInfo, so_tran: filteredMatches.length, ds_tran: filteredMatches }
                        : null;
                }

                if (dayInfo) {
                    if (!currentSeg) {
                        currentSeg = { startIdx: idx, endIdx: idx, totalMatches: dayInfo.so_tran, daysCount: 1 };
                    } else {
                        currentSeg.endIdx = idx;
                        currentSeg.totalMatches += dayInfo.so_tran;
                        currentSeg.daysCount++;
                    }
                } else {
                    if (currentSeg) {
                        segments.push(currentSeg);
                        currentSeg = null;
                    }
                }
            });
            if (currentSeg) segments.push(currentSeg);
        }

        let spanTrackHtml = '';
        if (spanStartIdx !== -1 && spanEndIdx !== -1 && spanEndIdx >= spanStartIdx) {
            const leftPct = (spanStartIdx / rangeDays) * 100;
            const widthPct = ((spanEndIdx - spanStartIdx + 1) / rangeDays) * 100;

            if (gd.da_dat_san) {
                spanTrackHtml = `
                    <div onclick="openTournamentTimelineDetailModal('${gd.ma_giai_dau}')"
                         title="${gd.ten_giai_dau} (${startFmt} - ${endFmt}): Đường nối các ngày diễn ra giải"
                         style="position: absolute; left: calc(${leftPct}% + 4px); width: calc(${widthPct}% - 8px); top: 50%; transform: translateY(-50%); height: 12px; background: ${palette.light}; border: 1.5px dashed ${palette.border}; border-radius: 999px; z-index: 2; cursor: pointer;">
                    </div>
                `;
            } else {
                spanTrackHtml = `
                    <div onclick="openTournamentTimelineDetailModal('${gd.ma_giai_dau}')"
                         title="${gd.ten_giai_dau} (${startFmt} - ${endFmt}) - Chưa chọn khung giờ đặt sân"
                         style="position: absolute; left: calc(${leftPct}% + 4px); width: calc(${widthPct}% - 8px); top: 50%; transform: translateY(-50%); height: 30px; background: repeating-linear-gradient(45deg, #fffbeb, #fffbeb 6px, #fef3c7 6px, #fef3c7 12px); border: 1.5px dashed #f59e0b; border-radius: 999px; z-index: 3; display: flex; align-items: center; justify-content: center; padding: 0 12px; color: #b45309; font-size: 0.76rem; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; box-shadow: 0 2px 4px rgba(245, 158, 11, 0.1);">
                        <i class="fa-solid fa-clock" style="margin-right: 5px;"></i> ${gd.ten_giai_dau} (${startFmt} - ${endFmt} &bull; Chờ đặt lịch sân)
                    </div>
                `;
            }
        }

        const segmentsHtml = segments.map(seg => {
            const leftPct = (seg.startIdx / rangeDays) * 100;
            const widthPct = ((seg.endIdx - seg.startIdx + 1) / rangeDays) * 100;
            const segLabel = seg.daysCount > 1
                ? `${gd.ten_giai_dau} (${seg.totalMatches} trận)`
                : `${seg.totalMatches} trận`;

            return `
                <div onclick="openTournamentTimelineDetailModal('${gd.ma_giai_dau}')"
                     title="Bấm để xem chi tiết: ${gd.ten_giai_dau} — ${seg.totalMatches} trận (${sanText})"
                     style="position: absolute; left: calc(${leftPct}% + 4px); width: calc(${widthPct}% - 8px); top: 50%; transform: translateY(-50%); height: 32px; background: ${palette.bg}; color: #ffffff; border-radius: 999px; z-index: 4; display: flex; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; font-size: 0.78rem; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; box-shadow: 0 3px 8px rgba(15, 23, 42, 0.14); transition: transform 0.15s ease, filter 0.15s ease;"
                     onmouseover="this.style.filter='brightness(1.08)'; this.style.transform='translateY(-50%) scale(1.01)';"
                     onmouseout="this.style.filter='brightness(1)'; this.style.transform='translateY(-50%) scale(1)';">
                    <i class="fa-solid fa-futbol" style="font-size: 0.72rem; opacity: 0.9;"></i>
                    <span style="overflow: hidden; text-overflow: ellipsis;">${segLabel}</span>
                </div>
            `;
        }).join('');

        html += `
            <div style="display: grid; grid-template-columns: 300px 1fr; border-bottom: 1px solid #f1f5f9; min-height: 68px; background: #ffffff; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='#ffffff'">
                <!-- Cột Trái Cố Định -->
                <div onclick="openTournamentTimelineDetailModal('${gd.ma_giai_dau}')" style="position: sticky; left: 0; z-index: 10; background: inherit; padding: 10px 16px; border-right: 2px solid #cbd5e1; border-left: 4px solid ${palette.bg}; cursor: pointer; display: flex; flex-direction: column; justify-content: center; gap: 4px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                        <div style="font-weight: 700; color: #0f172a; font-size: 0.9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${gd.ten_giai_dau}">
                            ${gd.ten_giai_dau}
                        </div>
                        ${statusTag}
                    </div>
                    <div style="display: flex; align-items: center; justify-content: space-between; font-size: 0.76rem; color: #64748b; gap: 6px;">
                        <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="Trưởng giải: ${gd.khach_hang} (${gd.so_dien_thoai})">
                            <i class="fa-regular fa-user" style="color: ${palette.bg};"></i> ${gd.khach_hang} (${gd.so_dien_thoai})
                        </span>
                        <span style="font-family: monospace; font-weight: 700; color: #475569; background: #f1f5f9; padding: 1px 6px; border-radius: 4px; flex-shrink: 0;">#GD-${gd.ma_giai_dau}</span>
                    </div>
                    <div style="display: flex; align-items: center; justify-content: space-between; font-size: 0.74rem; color: #475569;">
                        <span><i class="fa-regular fa-calendar" style="color: ${palette.bg};"></i> ${startFmt} &rarr; ${endFmt}</span>
                        <span style="font-weight: 700; color: ${palette.text};">${gd.tong_so_tran} trận (${sanNames.length > 0 ? sanNames.join(', ') : 'Chưa đặt'})</span>
                    </div>
                </div>

                <!-- Cột Phải: Vùng Lưới Ngày & Thanh Gantt Bar -->
                <div style="position: relative; display: grid; grid-template-columns: repeat(${rangeDays}, minmax(${colMinWidth}px, 1fr));">
                    ${dateCols.map(col => {
                        let cellBg = col.isWeekend ? 'rgba(254, 243, 199, 0.28)' : 'transparent';
                        if (col.isToday) cellBg = 'rgba(16, 185, 129, 0.08)';
                        return `<div style="border-right: 1px solid #f1f5f9; background: ${cellBg}; height: 100%; position: relative;">
                            ${col.isToday ? `<div style="position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; background: rgba(16, 185, 129, 0.35); transform: translateX(-50%); pointer-events: none;"></div>` : ''}
                        </div>`;
                    }).join('')}
                    ${spanTrackHtml}
                    ${segmentsHtml}
                </div>
            </div>
        `;
    });

    html += `
            </div>
        </div>
    `;

    gridContainer.innerHTML = html;
}

// Modal hiển thị chi tiết toàn bộ thông tin & các ca đá của Giải đấu khi click vào thanh Timeline
window.openTournamentTimelineDetailModal = function(maGiaiDau) {
    const gd = clusterTournamentTimelineState.rawList.find(item => String(item.ma_giai_dau) === String(maGiaiDau));
    if (!gd) return;

    let modal = document.getElementById('tournament-timeline-detail-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'tournament-timeline-detail-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) modal.style.display = 'none';
        };
        document.body.appendChild(modal);
    }

    const startFmt = gd.ngay_bat_dau.split('-').reverse().join('/');
    const endFmt = gd.ngay_ket_thuc.split('-').reverse().join('/');
    const sanNames = Object.values(gd.cac_san_su_dung || {});
    const matchDays = Object.values(gd.ngay_co_tran || {});

    let scheduleRowsHtml = '';
    if (matchDays.length === 0) {
        scheduleRowsHtml = `
            <div style="padding: 30px 20px; text-align: center; background: #fffbeb; border: 1px dashed #fcd34d; border-radius: 10px; color: #b45309; font-size: 0.88rem;">
                <i class="fa-solid fa-clock-rotate-left" style="font-size: 1.6rem; margin-bottom: 8px; display: block;"></i>
                Giải đấu này hiện chưa có khung giờ đặt sân cụ thể (Đang chờ duyệt hoặc chờ khách chọn khung giờ).
            </div>
        `;
    } else {
        scheduleRowsHtml = matchDays.map(dayObj => {
            const dParts = dayObj.ngay_da.split('-');
            const dObj = new Date(dayObj.ngay_da + 'T00:00:00');
            const thuStr = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][dObj.getDay()];
            const ngayFmt = `${dParts[2]}/${dParts[1]}/${dParts[0]}`;

            const slotsBadges = (dayObj.ds_tran || []).map(t => {
                const stColor = t.trang_thai === 'HoanThanh' ? '#047857' : '#1d4ed8';
                const stBg = t.trang_thai === 'HoanThanh' ? '#d1fae5' : '#eff6ff';
                const stBorder = t.trang_thai === 'HoanThanh' ? '#6ee7b7' : '#bfdbfe';
                const stText = t.trang_thai === 'HoanThanh' ? 'Hoàn thành' : 'Đã cọc';

                return `
                    <div style="display: inline-flex; align-items: center; gap: 8px; background: ${stBg}; border: 1px solid ${stBorder}; color: ${stColor}; padding: 6px 12px; border-radius: 8px; font-size: 0.82rem; font-weight: 600;">
                        <span><i class="fa-solid fa-futbol"></i> <strong>${t.ten_san}</strong></span>
                        <span>&bull; ${t.khung_gio}</span>
                        <span style="font-size: 0.72rem; background: #fff; padding: 1px 6px; border-radius: 4px;">${stText}</span>
                    </div>
                `;
            }).join('');

            return `
                <div style="padding: 12px 14px; border: 1px solid #e2e8f0; border-radius: 10px; background: #f8fafc; margin-bottom: 10px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <strong style="color: #0f172a; font-size: 0.9rem;">
                            <i class="fa-regular fa-calendar-check" style="color: var(--primary); margin-right: 6px;"></i>${thuStr} — Ngày ${ngayFmt}
                        </strong>
                        <span style="font-size: 0.78rem; font-weight: 700; color: #059669; background: #ecfdf5; padding: 2px 9px; border-radius: 99px; border: 1px solid #a7f3d0;">
                            ${dayObj.so_tran} trận
                        </span>
                    </div>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                        ${slotsBadges}
                    </div>
                </div>
            `;
        }).join('');
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 640px; width: 94%; padding: 0; border-radius: 16px; overflow: hidden; background: #ffffff; max-height: 88vh; display: flex; flex-direction: column; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.22);">
            <div style="padding: 18px 24px; background: #0f172a; color: #ffffff; display: flex; justify-content: space-between; align-items: center;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <i class="fa-solid fa-trophy" style="color: #fbbf24; font-size: 1.25rem;"></i>
                    <div>
                        <h3 style="margin: 0; font-size: 1.1rem; font-weight: 700;">${gd.ten_giai_dau}</h3>
                        <div style="font-size: 0.78rem; color: #94a3b8; margin-top: 2px;">Mã giải: #GD-${gd.ma_giai_dau} &bull; Thời gian: ${startFmt} - ${endFmt}</div>
                    </div>
                </div>
                <button type="button" onclick="document.getElementById('tournament-timeline-detail-modal').style.display='none'" style="background: none; border: none; color: #94a3b8; font-size: 1.2rem; cursor: pointer;">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>

            <div style="padding: 20px 24px; overflow-y: auto; flex: 1;">
                <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 18px;">
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px;">
                        <div style="font-size: 0.75rem; color: #64748b;">Trưởng ban tổ chức</div>
                        <div style="font-weight: 700; color: #0f172a; font-size: 0.92rem; margin-top: 2px;">${gd.khach_hang}</div>
                        <div style="font-size: 0.8rem; color: #2563eb; font-weight: 600;">${gd.so_dien_thoai}</div>
                    </div>
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px;">
                        <div style="font-size: 0.75rem; color: #64748b;">Sân bóng sử dụng</div>
                        <div style="font-weight: 700; color: #0f172a; font-size: 0.92rem; margin-top: 2px;">${sanNames.length > 0 ? sanNames.join(', ') : 'Chưa đặt sân'}</div>
                        <div style="font-size: 0.78rem; color: #64748b;">${matchDays.length} ngày thi đấu thực tế</div>
                    </div>
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px;">
                        <div style="font-size: 0.75rem; color: #64748b;">Tiến độ trận đấu</div>
                        <div style="font-weight: 800; color: #059669; font-size: 1.05rem; margin-top: 2px;">${gd.so_tran_hoan_thanh} / ${gd.tong_so_tran} trận</div>
                        <div style="font-size: 0.76rem; color: #64748b;">Đã hoàn thành</div>
                    </div>
                </div>

                <div style="font-weight: 700; color: #0f172a; font-size: 0.92rem; margin-bottom: 10px;">
                    <i class="fa-solid fa-calendar-week" style="color: var(--primary); margin-right: 6px;"></i>Chi tiết các ngày và khung giờ thi đấu:
                </div>
                ${scheduleRowsHtml}
            </div>

            <div style="padding: 14px 24px; background: #f8fafc; border-top: 1px solid #e2e8f0; display: flex; justify-content: flex-end;">
                <button type="button" class="btn-primary" style="padding: 8px 22px;" onclick="document.getElementById('tournament-timeline-detail-modal').style.display='none'">Đóng</button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

function setModalCancelDisabled(modalId, isDisabled) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    modal.querySelectorAll('.btn-outline, button[onclick*="close"], button[onclick*="display=\'none\'"]').forEach(btn => {
        btn.disabled = isDisabled;
        btn.style.opacity = isDisabled ? '0.5' : '';
        btn.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
    });

    modal.querySelectorAll('i.fa-xmark').forEach(icon => {
        icon.style.pointerEvents = isDisabled ? 'none' : '';
        icon.style.opacity = isDisabled ? '0.4' : '';
    });
}

window.exportRevenueStatsPDF = async function(mode = 'admin') {
    const isStaff = (mode === 'staff');
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user') || '{}');
    const idCumSan = isStaff
        ? (currentUser.MaCumSan || currentUser.ID_CumSan || 'all')
        : (typeof dashboardFilterCumSan !== 'undefined' ? dashboardFilterCumSan : 'all');
    const timeFilter = isStaff
        ? (typeof staffDashboardFilterTime !== 'undefined' ? staffDashboardFilterTime : 'hom_nay')
        : (typeof dashboardFilterTime !== 'undefined' ? dashboardFilterTime : 'hom_nay');
    const canvasId = isStaff ? 'staffRevenueChart' : 'revenueChart';

    let customRangeQuery = '';
    if (timeFilter === 'tuy_chon') {
        const fromVal = isStaff
            ? (document.getElementById('staff-chart-from')?.value || (typeof staffDashboardFilterFrom !== 'undefined' ? staffDashboardFilterFrom : ''))
            : (document.getElementById('admin-chart-from')?.value || (typeof dashboardFilterFrom !== 'undefined' ? dashboardFilterFrom : ''));
        const toVal = isStaff
            ? (document.getElementById('staff-chart-to')?.value || (typeof staffDashboardFilterTo !== 'undefined' ? staffDashboardFilterTo : ''))
            : (document.getElementById('admin-chart-to')?.value || (typeof dashboardFilterTo !== 'undefined' ? dashboardFilterTo : ''));

        if (!fromVal || !toVal) {
            return showSystemModal('Thiếu ngày lọc', 'Vui lòng chọn đầy đủ Từ ngày và Đến ngày trước khi xuất thống kê!', 'error');
        }
        if (fromVal > toVal) {
            return showSystemModal('Khoảng ngày không hợp lệ', 'Ngày bắt đầu không được lớn hơn ngày kết thúc!', 'error');
        }
        customRangeQuery = `&tu_ngay=${encodeURIComponent(fromVal)}&den_ngay=${encodeURIComponent(toVal)}`;
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/thong-ke/xuat-bao-cao?id_cum_san=${idCumSan}&time_filter=${timeFilter}${customRangeQuery}`);
        const json = await res.json();
        if (!json.success || !json.data) {
            return showSystemModal('Lỗi', json.message || 'Không thể tải dữ liệu báo cáo!', 'error');
        }

        const { meta, summary, theo_thoi_gian, theo_cum_san, chi_tiet_ve } = json.data;
        const canvas = document.getElementById(canvasId);
        const chartImgSrc = canvas ? canvas.toDataURL('image/png', 1.0) : '';

        const roleMap = { Admin: 'Admin hệ thống', QuanLySan: 'Quản lý cụm sân', NhanVien: 'Nhân viên thu ngân' };
        const roleLabel = roleMap[meta.vai_tro] || meta.vai_tro;

        const timeRowsHtml = theo_thoi_gian.length > 0
            ? theo_thoi_gian.map(r => `
                <tr>
                    <td style="text-align:center; font-weight:700;">${r.moc}</td>
                    <td style="text-align:center;">${r.hoan_thanh}</td>
                    <td style="text-align:center;">${r.khong_den}</td>
                    <td style="text-align:right;">${Number(r.dt_ht).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align:right;">${Number(r.dt_kd).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align:right; font-weight:700; color:#0b5d3b;">${Number(r.tong_thu).toLocaleString('vi-VN')}đ</td>
                </tr>
            `).join('')
            : `<tr><td colspan="6" style="text-align:center; color:#64748b; padding:14px;">Không phát sinh doanh thu trong kỳ thống kê này.</td></tr>`;

        const clusterSectionHtml = (meta.la_toan_he && theo_cum_san.length > 0) ? `
            <h3 class="sec-title">3. Phân bổ doanh thu theo Cụm sân</h3>
            <table>
                <thead>
                    <tr>
                        <th style="width:45px; text-align:center;">STT</th>
                        <th style="text-align:left;">Tên Cụm sân</th>
                        <th style="width:110px; text-align:center;">Số trận chốt</th>
                        <th style="width:150px; text-align:right;">Doanh thu thực thu</th>
                        <th style="width:90px; text-align:right;">Tỷ trọng</th>
                    </tr>
                </thead>
                <tbody>
                    ${theo_cum_san.map((c, idx) => {
                        const pct = summary.tong_doanh_thu > 0 ? ((c.tong_thu / summary.tong_doanh_thu) * 100).toFixed(1) : '0.0';
                        return `
                            <tr>
                                <td style="text-align:center;">${idx + 1}</td>
                                <td><strong>${c.ten_cum_san}</strong></td>
                                <td style="text-align:center;">${c.so_tran}</td>
                                <td style="text-align:right; font-weight:700; color:#0b5d3b;">${Number(c.tong_thu).toLocaleString('vi-VN')}đ</td>
                                <td style="text-align:right;">${pct}%</td>
                            </tr>`;
                    }).join('')}
                </tbody>
            </table>
        ` : '';

        const detailRowsHtml = chi_tiet_ve.length > 0
            ? chi_tiet_ve.map((v, i) => `
                <tr>
                    <td style="text-align:center;">${i + 1}</td>
                    <td style="text-align:center; font-family:monospace; font-weight:700;">#${v.ma_ve}</td>
                    <td style="text-align:center; font-family:monospace;">${v.ma_hoa_don ? '#' + v.ma_hoa_don : '--'}</td>
                    <td><strong>${v.ten_san}</strong>${meta.la_toan_he ? `<br><span style="font-size:11px; color:#64748b;">${v.ten_cum_san}</span>` : ''}</td>
                    <td>${v.khach_hang}</td>
                    <td style="text-align:center;">${v.ngay_da}<br><span style="color:#0b5d3b; font-weight:700;">${v.khung_gio}</span></td>
                    <td style="text-align:center;">${v.trang_thai === 'HoanThanh' ? 'Hoàn thành' : 'Không đến'}</td>
                    <td style="text-align:right; font-weight:700;">${Number(v.thuc_thu).toLocaleString('vi-VN')}đ</td>
                    <td>${v.nhan_vien_chot}</td>
                </tr>
            `).join('')
            : `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:14px;">Chưa có vé nào được chốt trong kỳ này.</td></tr>`;

        const printWin = window.open('', '_blank', 'width=1020,height=800');
        if (!printWin) return showSystemModal('Cảnh báo', 'Vui lòng cho phép mở Pop-up để xuất PDF!', 'error');

        printWin.document.write(`
            <!DOCTYPE html>
            <html lang="vi">
            <head>
                <meta charset="UTF-8">
                <title>Báo cáo Thống kê Doanh thu - DN Football</title>
                <style>
                    body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12.5px; line-height: 1.45; }
                    .header { display: flex; justify-content: space-between; border-bottom: 2.5px solid #0b5d3b; padding-bottom: 12px; margin-bottom: 16px; }
                    .brand { font-size: 16px; font-weight: 800; color: #0b5d3b; text-transform: uppercase; }
                    .title { font-size: 18px; font-weight: 800; text-align: right; text-transform: uppercase; }
                    .meta { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin-bottom: 16px; }
                    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
                    .kpi { border: 1px solid #cbd5e1; border-left: 4px solid #0b5d3b; border-radius: 6px; padding: 10px 12px; background: #fff; }
                    .kpi-label { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700; }
                    .kpi-val { font-size: 16px; font-weight: 800; color: #0f172a; margin-top: 4px; }
                    .kpi-sub { font-size: 11px; color: #475569; margin-top: 2px; }
                    .sec-title { font-size: 14px; font-weight: 800; color: #0b5d3b; margin: 18px 0 8px 0; text-transform: uppercase; }
                    .chart-box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; text-align: center; margin-bottom: 16px; }
                    .chart-box img { max-width: 100%; max-height: 260px; object-fit: contain; }
                    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12px; }
                    th, td { border: 1px solid #cbd5e1; padding: 7px 8px; }
                    th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
                    .total-row td { background: #ecfdf5; font-weight: 800; color: #065f46; }
                    .sign-grid { display: grid; grid-template-columns: 1fr 1fr; margin-top: 28px; text-align: center; page-break-inside: avoid; }
                    @media print { body { margin: 12px; } }
                </style>
            </head>
            <body>
                <div class="header">
                    <div>
                        <div class="brand">HỆ THỐNG SÂN BÓNG ĐÁ DN FOOTBALL</div>
                        <div style="color:#475569; margin-top:3px;">Cơ sở: <strong>${meta.ten_co_so}</strong></div>
                    </div>
                    <div>
                        <div class="title">BÁO CÁO THỐNG KÊ DOANH THU</div>
                        <div style="text-align:right; color:#475569; margin-top:3px;">Kỳ báo cáo: <strong>${meta.ky_thong_ke}</strong></div>
                    </div>
                </div>

                <div class="meta">
                    <div><strong>Người xuất báo cáo:</strong> ${meta.nguoi_xuat} (${roleLabel})</div>
                    <div><strong>Thời gian xuất:</strong> ${meta.ngay_xuat}</div>
                    <div><strong>Phạm vi dữ liệu:</strong> ${meta.ten_co_so}</div>
                    <div><strong>Cơ cấu loại hình:</strong> ${summary.so_phong_trao} trận Phong trào &bull; ${summary.so_giai_dau} trận Giải đấu</div>
                </div>

                <div class="kpi-grid">
                    <div class="kpi">
                        <div class="kpi-label">Tổng doanh thu thực thu</div>
                        <div class="kpi-val" style="color:#0b5d3b;">${Number(summary.tong_doanh_thu).toLocaleString('vi-VN')}đ</div>
                        <div class="kpi-sub">Đã gồm VAT & trừ KM</div>
                    </div>
                    <div class="kpi" style="border-left-color:#2563eb;">
                        <div class="kpi-label">Thu từ trận Hoàn thành</div>
                        <div class="kpi-val">${Number(summary.doanh_thu_hoan_thanh).toLocaleString('vi-VN')}đ</div>
                        <div class="kpi-sub">${summary.so_hoan_thanh} trận hoàn thành</div>
                    </div>
                    <div class="kpi" style="border-left-color:#d97706;">
                        <div class="kpi-label">Cọc giữ lại (Không đến)</div>
                        <div class="kpi-val">${Number(summary.doanh_thu_khong_den).toLocaleString('vi-VN')}đ</div>
                        <div class="kpi-sub">${summary.so_khong_den} trận vắng mặt</div>
                    </div>
                    <div class="kpi" style="border-left-color:#7c3aed;">
                        <div class="kpi-label">Tổng số trận đã chốt</div>
                        <div class="kpi-val">${summary.tong_tran} trận</div>
                        <div class="kpi-sub">Hoàn thành + Không đến</div>
                    </div>
                </div>

                ${chartImgSrc ? `<h3 class="sec-title">1. Biểu đồ doanh thu trực quan</h3><div class="chart-box"><img src="${chartImgSrc}" alt="Biểu đồ doanh thu"></div>` : ''}

                <h3 class="sec-title">2. Bảng tổng hợp theo mốc thời gian</h3>
                <table>
                    <thead>
                        <tr>
                            <th style="text-align:center;">Mốc thời gian</th>
                            <th style="text-align:center;">Trận Hoàn thành</th>
                            <th style="text-align:center;">Trận Không đến</th>
                            <th style="text-align:right;">Thu Hoàn thành</th>
                            <th style="text-align:right;">Cọc Không đến</th>
                            <th style="text-align:right;">Tổng thực thu</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${timeRowsHtml}
                        <tr class="total-row">
                            <td style="text-align:center;">TỔNG CỘNG</td>
                            <td style="text-align:center;">${summary.so_hoan_thanh}</td>
                            <td style="text-align:center;">${summary.so_khong_den}</td>
                            <td style="text-align:right;">${Number(summary.doanh_thu_hoan_thanh).toLocaleString('vi-VN')}đ</td>
                            <td style="text-align:right;">${Number(summary.doanh_thu_khong_den).toLocaleString('vi-VN')}đ</td>
                            <td style="text-align:right;">${Number(summary.tong_doanh_thu).toLocaleString('vi-VN')}đ</td>
                        </tr>
                    </tbody>
                </table>

                ${clusterSectionHtml}

                <h3 class="sec-title">${meta.la_toan_he ? '4' : '3'}. Bảng kê chi tiết các vé cấu thành doanh thu (${chi_tiet_ve.length} vé)</h3>
                <table>
                    <thead>
                        <tr>
                            <th style="width:34px; text-align:center;">STT</th>
                            <th style="width:72px; text-align:center;">Mã vé</th>
                            <th style="width:72px; text-align:center;">Mã HĐ</th>
                            <th>Sân bóng</th>
                            <th>Khách hàng</th>
                            <th style="width:110px; text-align:center;">Thời gian đá</th>
                            <th style="width:82px; text-align:center;">Trạng thái</th>
                            <th style="width:95px; text-align:right;">Thực thu</th>
                            <th>Người chốt</th>
                        </tr>
                    </thead>
                    <tbody>${detailRowsHtml}</tbody>
                </table>

                <div class="sign-grid">
                    <div>
                        <strong>Người lập báo cáo</strong><br>
                        <em style="font-size:11px; color:#64748b;">(Ký, ghi rõ họ tên)</em>
                        <div style="margin-top:55px; font-weight:700;">${meta.nguoi_xuat}</div>
                    </div>
                    <div>
                        <strong>Xác nhận của Quản lý / Kế toán</strong><br>
                        <em style="font-size:11px; color:#64748b;">(Ký, ghi rõ họ tên)</em>
                    </div>
                </div>

                <script>window.onload = function(){ setTimeout(() => window.print(), 350); };<\/script>
            </body>
            </html>
        `);
        printWin.document.close();
    } catch (e) {
        showSystemModal('Lỗi', 'Không thể xuất báo cáo thống kê!', 'error');
    }
};

// ======================================================
// BÁO CÁO NĂNG SUẤT LÀM VIỆC TRONG CA (MODAL + XUẤT PDF)
// ======================================================
let currentStaffShiftReportState = null;

function calcShiftBookingActualRevenue(ds) {
    if (ds.TrangThai === 'KhongDen') {
        return Number(ds.TienCoc || 0);
    }
    const donGia = Number(ds.TongTien || 0);
    const vat = Math.floor((donGia * 0.08) / 1000) * 1000;
    return donGia + vat;
}

window.openStaffShiftReportModal = async function(lichId) {
    const shiftItem = allStaffHistoryData.find(x => String(x.ID || x.MaLichLamViec) === String(lichId));
    if (!shiftItem) return;

    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user') || '{}');
    const ca = shiftItem.ca_lam_viec || shiftItem.caLamViec || {};
    const tenCa = ca.TenCa || 'Ca làm việc';
    const timeStr = (ca.GioBatDau && ca.GioKetThuc)
        ? `${ca.GioBatDau.substring(0, 5)} - ${ca.GioKetThuc.substring(0, 5)}`
        : '--';
    const roleLabel = shiftItem.CongViec === 'ThuNgan' ? 'Thu Ngân' : 'Phục Vụ';
    const dObj = new Date(shiftItem.NgayLam + 'T00:00:00');
    const dayName = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][dObj.getDay()];
    const dateFmt = shiftItem.NgayLam ? shiftItem.NgayLam.split('-').reverse().join('/') : '--';

    let modal = document.getElementById('staff-shift-report-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'staff-shift-report-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeStaffShiftReportModal();
        };
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 820px; width: 95%; padding: 0; border-radius: 16px; overflow: hidden; background: #ffffff; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="padding: 16px 22px; background: linear-gradient(135deg, #0b5d3b 0%, #15803d 100%); color: #ffffff; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800;">
                        <i class="fa-solid fa-chart-line" style="color: #fde047; margin-right: 8px;"></i>Báo cáo Năng suất Ca Làm Việc
                    </h3>
                    <div style="font-size: 0.82rem; opacity: 0.92; margin-top: 3px;">
                        <strong>${tenCa}</strong> (${timeStr}) &bull; ${dayName}, ${dateFmt} &bull; Vị trí: <strong>${roleLabel}</strong>
                    </div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.25rem;" onclick="closeStaffShiftReportModal()"></i>
            </div>

            <div id="staff-shift-report-body" style="padding: 20px 22px; overflow-y: auto; flex: 1;">
                <div style="text-align: center; padding: 45px 20px; color: var(--text-muted);">
                    <i class="fa-solid fa-spinner fa-spin text-primary" style="font-size: 2rem;"></i>
                    <div style="margin-top: 10px;">Đang tổng hợp dữ liệu các đặt sân đã chốt trong ca...</div>
                </div>
            </div>

            <div style="padding: 14px 22px; background: #f8fafc; border-top: 1px solid #e2e8f0; display: flex; justify-content: flex-end; gap: 10px;">
                <button type="button" class="btn-outline" style="width: auto; padding: 9px 22px; border-radius: 10px;" onclick="closeStaffShiftReportModal()">Đóng</button>
                <button type="button" id="btn-export-staff-shift-pdf" class="btn-primary" disabled style="width: auto; padding: 9px 22px; border-radius: 10px; background: #1d4ed8; border-color: #1d4ed8; font-weight: 700; opacity: 0.6;" onclick="exportStaffShiftReportPDF()">
                    <i class="fa-solid fa-file-pdf" style="margin-right: 6px;"></i> Xuất báo cáo
                </button>
            </div>
        </div>
    `;
    modal.style.display = 'flex';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/dat-san`);
        const json = await res.json();
        const allBookings = (json && json.success && Array.isArray(json.data)) ? json.data : [];

        const myId = String(currentUser.MaNguoiDung || currentUser.ID || '');
        const myCumSan = String(currentUser.MaCumSan || currentUser.ID_CumSan || '');

        const shiftStart = timeStrToMinutesStaff(ca.GioBatDau);
        let shiftEnd = timeStrToMinutesStaff(ca.GioKetThuc);
        if (shiftEnd === 0 && shiftStart > 0) shiftEnd = 1440;

        // Lọc các đặt sân đã chốt (HoanThanh / KhongDen) do chính nhân viên này xử lý trong đúng ngày & khung giờ của ca
        const settledInShift = allBookings.filter(ds => {
            if (!ds.san_bong || String(ds.san_bong.MaCumSan || ds.san_bong.ID_CumSan) !== myCumSan) return false;
            if (String(ds.MaNhanVienXuLy || ds.ID_NhanVienXuLy || '') !== myId) return false;
            if (ds.TrangThai !== 'HoanThanh' && ds.TrangThai !== 'KhongDen') return false;
            if (String(ds.NgayDa || '').substring(0, 10) !== String(shiftItem.NgayLam || '').substring(0, 10)) return false;

            if (ca.GioBatDau && ca.GioKetThuc && ds.khung_gio) {
                const mStart = timeStrToMinutesStaff(ds.khung_gio.GioBatDau);
                let mEnd = timeStrToMinutesStaff(ds.khung_gio.GioKetThuc);
                if (mEnd === 0 && mStart > 0) mEnd = 1440;
                return (mStart < shiftEnd && mEnd > shiftStart);
            }
            return true;
        }).sort((a, b) => (a.khung_gio?.GioBatDau || '').localeCompare(b.khung_gio?.GioBatDau || ''));

        const soHoanThanh = settledInShift.filter(b => b.TrangThai === 'HoanThanh').length;
        const soKhongDen = settledInShift.filter(b => b.TrangThai === 'KhongDen').length;
        const uniqueInvoices = new Set(settledInShift.map(b => b.MaHoaDonDatSan).filter(Boolean));
        const tongDoanhThuChot = settledInShift.reduce((sum, b) => sum + calcShiftBookingActualRevenue(b), 0);

        const donGiaCa = shiftItem.CongViec === 'ThuNgan'
            ? Number(ca.LuongThuNgan || 0)
            : Number(ca.LuongPhucVu || 0);
        const luongCoBan = shiftItem.TrangThaiDiemDanh === 'DaLam' ? donGiaCa : 0;
        const tienThuong = Number(shiftItem.TienThuong || 0);
        const tienPhat = Number(shiftItem.TienPhat || 0);
        const thucLinhCa = luongCoBan + tienThuong - tienPhat;

        const diemDanhText = shiftItem.TrangThaiDiemDanh === 'DaLam'
            ? (shiftItem.SoPhutDiMuon > 0 ? `Có mặt (Trễ ${formatMinutesToHours(shiftItem.SoPhutDiMuon)})` : 'Có mặt (Đúng giờ)')
            : 'Vắng mặt';

        currentStaffShiftReportState = {
            shiftItem,
            ca,
            tenCa,
            timeStr,
            roleLabel,
            dayName,
            dateFmt,
            diemDanhText,
            currentUser,
            clusterName: window.currentClusterNameStaff || 'Cơ sở DN Football',
            settledInShift,
            stats: {
                tongChot: settledInShift.length,
                soHoanThanh,
                soKhongDen,
                soHoaDon: uniqueInvoices.size,
                tongDoanhThuChot,
                luongCoBan,
                tienThuong,
                tienPhat,
                thucLinhCa
            }
        };

        const rowsHtml = settledInShift.length > 0
            ? settledInShift.map((b, idx) => {
                const maVe = (b.MaGiaiDau || b.ID_GiaiDau) ? `GD-${b.MaGiaiDau || b.ID_GiaiDau}` : `PT-${b.MaDatSan || b.ID}`;
                const maHD = b.MaHoaDonDatSan ? `#${b.MaHoaDonDatSan}` : '--';
                const tenKhach = b.ID_NguoiDung ? (b.nguoi_dung?.HoTen || 'Khách hàng') : (b.TenNguoiDat || 'Khách vãng lai');
                const sdtKhach = b.ID_NguoiDung ? (b.nguoi_dung?.SoDienThoai || '') : (b.SDTNguoiDat || '');
                const tenSan = b.san_bong?.TenSan || 'Sân bóng';
                const gioDa = b.khung_gio ? `${b.khung_gio.GioBatDau.substring(0, 5)} - ${b.khung_gio.GioKetThuc.substring(0, 5)}` : '';
                const isHT = b.TrangThai === 'HoanThanh';
                const stBadge = isHT
                    ? `<span style="background:#d1fae5; color:#047857; padding:3px 9px; border-radius:99px; font-size:0.76rem; font-weight:700; white-space:nowrap;">Hoàn thành</span>`
                    : `<span style="background:#e2e8f0; color:#475569; padding:3px 9px; border-radius:99px; font-size:0.76rem; font-weight:700; white-space:nowrap;">Không đến</span>`;
                const thucThu = calcShiftBookingActualRevenue(b);

                return `
                    <tr>
                        <td style="text-align:center;">${idx + 1}</td>
                        <td style="text-align:center; font-family:monospace; font-weight:700; color:#0b5d3b; white-space:nowrap;">${maHD}</td>
                        <td style="text-align:center; font-family:monospace; font-weight:700; white-space:nowrap;">#${maVe}</td>
                        <td>
                            <strong style="color:#0f172a;">${tenKhach}</strong>
                            ${sdtKhach ? `<div style="font-size:0.76rem; color:#64748b;">${sdtKhach}</div>` : ''}
                        </td>
                        <td style="white-space:nowrap;">
                            <strong>${tenSan}</strong>
                            <div style="font-size:0.78rem; color:var(--primary); font-weight:600;">${gioDa}</div>
                        </td>
                        <td style="text-align:center; white-space:nowrap;">${stBadge}</td>
                        <td style="text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${thucThu.toLocaleString('vi-VN')}đ</td>
                    </tr>
                `;
            }).join('')
            : `<tr><td colspan="7" style="text-align:center; padding:28px; color:#64748b;">Không có đặt sân nào được bạn chốt trong khung giờ ca làm việc này.</td></tr>`;

        const bodyEl = document.getElementById('staff-shift-report-body');
        if (bodyEl) {
            bodyEl.innerHTML = `
                <!-- Thông tin chung ca làm việc -->
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 14px 16px; margin-bottom: 16px; display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; font-size: 0.88rem;">
                    <div><span style="color:#64748b;">Nhân viên:</span> <strong>${currentUser.HoTen || 'N/A'}</strong> (${currentUser.MaNguoiDung || currentUser.ID})</div>
                    <div><span style="color:#64748b;">Cơ sở:</span> <strong>${currentStaffShiftReportState.clusterName}</strong></div>
                    <div><span style="color:#64748b;">Điểm danh:</span> <strong style="color:${shiftItem.TrangThaiDiemDanh === 'DaLam' ? '#047857' : '#dc2626'};">${diemDanhText}</strong></div>
                    <div><span style="color:#64748b;">Thưởng / Phạt:</span> <strong style="color:#047857;">+${tienThuong.toLocaleString('vi-VN')}đ</strong> / <strong style="color:#dc2626;">-${tienPhat.toLocaleString('vi-VN')}đ</strong></div>
                    ${shiftItem.LyDoDieuChinh ? `<div style="grid-column:1/-1;"><span style="color:#64748b;">Ghi chú quản lý:</span> <em style="color:#dc2626;">${shiftItem.LyDoDieuChinh}</em></div>` : ''}
                </div>

                <!-- 4 Thẻ chỉ số năng suất -->
                <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px;">
                    <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:10px 12px;">
                        <div style="font-size:0.74rem; color:#166534; font-weight:700;">TỔNG VÉ ĐÃ CHỐT</div>
                        <div style="font-size:1.15rem; font-weight:800; color:#047857; margin-top:2px;">${settledInShift.length} vé</div>
                        <div style="font-size:0.75rem; color:#475569;">${soHoanThanh} HT / ${soKhongDen} KĐ</div>
                    </div>
                    <div style="background:#eff6ff; border:1px solid #bfdbfe; border-radius:10px; padding:10px 12px;">
                        <div style="font-size:0.74rem; color:#1e40af; font-weight:700;">SỐ HÓA ĐƠN</div>
                        <div style="font-size:1.15rem; font-weight:800; color:#1d4ed8; margin-top:2px;">${uniqueInvoices.size} HĐ</div>
                        <div style="font-size:0.75rem; color:#475569;">Hóa đơn liên quan</div>
                    </div>
                    <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:10px; padding:10px 12px;">
                        <div style="font-size:0.74rem; color:#92400e; font-weight:700;">DOANH THU CHỐT</div>
                        <div style="font-size:1.08rem; font-weight:800; color:#b45309; margin-top:2px;">${tongDoanhThuChot.toLocaleString('vi-VN')}đ</div>
                        <div style="font-size:0.75rem; color:#475569;">Thực thu ca trực</div>
                    </div>
                    <div style="background:#f5f3ff; border:1px solid #ddd6fe; border-radius:10px; padding:10px 12px;">
                        <div style="font-size:0.74rem; color:#5b21b6; font-weight:700;">LƯƠNG CA DỰ TÍNH</div>
                        <div style="font-size:1.08rem; font-weight:800; color:#6d28d9; margin-top:2px;">${thucLinhCa.toLocaleString('vi-VN')}đ</div>
                        <div style="font-size:0.75rem; color:#475569;">Cơ bản + Thưởng - Phạt</div>
                    </div>
                </div>

                <!-- Bảng chi tiết đặt sân đã chốt -->
                <div style="font-weight: 800; color: #0f172a; font-size: 0.92rem; margin-bottom: 10px;">
                    <i class="fa-solid fa-list-check" style="color: var(--primary); margin-right: 6px;"></i>Danh sách Đặt sân / Hóa đơn đã chốt trong ca (${settledInShift.length})
                </div>
                <div class="table-responsive" style="max-height: 280px; overflow-y: auto; border: 1px solid #e2e8f0; border-radius: 10px;">
                    <table class="admin-table" style="margin: 0; font-size: 0.85rem;">
                        <thead style="position: sticky; top: 0; background: #f8fafc; z-index: 2;">
                            <tr>
                                <th style="width: 42px; text-align:center;">STT</th>
                                <th style="text-align:center;">Mã HĐ</th>
                                <th style="text-align:center;">Mã Vé</th>
                                <th>Khách hàng</th>
                                <th>Sân & Giờ đá</th>
                                <th style="text-align:center;">Trạng thái</th>
                                <th style="text-align:right;">Thực thu</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            `;
        }

        const btnExport = document.getElementById('btn-export-staff-shift-pdf');
        if (btnExport) {
            btnExport.disabled = false;
            btnExport.style.opacity = '1';
        }
    } catch (e) {
        const bodyEl = document.getElementById('staff-shift-report-body');
        if (bodyEl) {
            bodyEl.innerHTML = `<div style="text-align:center; padding:30px; color:#dc2626;">Lỗi kết nối máy chủ khi tải báo cáo ca làm việc!</div>`;
        }
    }
};

window.closeStaffShiftReportModal = function() {
    const modal = document.getElementById('staff-shift-report-modal');
    if (modal) modal.style.display = 'none';
};

window.exportStaffShiftReportPDF = function() {
    const st = currentStaffShiftReportState;
    if (!st) return;

    const { shiftItem, tenCa, timeStr, roleLabel, dayName, dateFmt, diemDanhText, currentUser, clusterName, settledInShift, stats } = st;
    const exportedAt = new Date().toLocaleString('vi-VN');

    const rowsHtml = settledInShift.length > 0
        ? settledInShift.map((b, i) => {
            const maVe = (b.MaGiaiDau || b.ID_GiaiDau) ? `GD-${b.MaGiaiDau || b.ID_GiaiDau}` : `PT-${b.MaDatSan || b.ID}`;
            const maHD = b.MaHoaDonDatSan ? `#${b.MaHoaDonDatSan}` : '--';
            const tenKhach = b.ID_NguoiDung ? (b.nguoi_dung?.HoTen || 'Khách hàng') : (b.TenNguoiDat || 'Khách vãng lai');
            const sdtKhach = b.ID_NguoiDung ? (b.nguoi_dung?.SoDienThoai || '') : (b.SDTNguoiDat || '');
            const tenSan = b.san_bong?.TenSan || 'Sân bóng';
            const gioDa = b.khung_gio ? `${b.khung_gio.GioBatDau.substring(0, 5)} - ${b.khung_gio.GioKetThuc.substring(0, 5)}` : '';
            const stText = b.TrangThai === 'HoanThanh' ? 'Hoàn thành' : 'Không đến';
            const thucThu = calcShiftBookingActualRevenue(b);

            return `
                <tr>
                    <td style="text-align:center;">${i + 1}</td>
                    <td style="text-align:center; font-family:monospace; font-weight:700; white-space:nowrap;">${maHD}</td>
                    <td style="text-align:center; font-family:monospace; font-weight:700; white-space:nowrap;">#${maVe}</td>
                    <td><strong>${tenKhach}</strong>${sdtKhach ? `<br><span style="font-size:11px; color:#64748b;">${sdtKhach}</span>` : ''}</td>
                    <td style="white-space:nowrap;"><strong>${tenSan}</strong> (${gioDa})</td>
                    <td style="text-align:center; white-space:nowrap;">${stText}</td>
                    <td style="text-align:right; white-space:nowrap;">${Number(b.TongTien || 0).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align:right; white-space:nowrap;">${Number(b.TienCoc || 0).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align:right; font-weight:700; color:#0b5d3b; white-space:nowrap;">${thucThu.toLocaleString('vi-VN')}đ</td>
                </tr>
            `;
        }).join('')
        : `<tr><td colspan="9" style="text-align:center; color:#64748b; padding:16px;">Không phát sinh vé đặt sân nào được chốt trong ca làm việc này.</td></tr>`;

    const printWin = window.open('', '_blank', 'width=1020,height=780');
    if (!printWin) return showSystemModal('Cảnh báo', 'Vui lòng cho phép mở cửa sổ Pop-up để xuất PDF!', 'error');

    printWin.document.write(`
        <!DOCTYPE html>
        <html lang="vi">
        <head>
            <meta charset="UTF-8">
            <title>Báo cáo Năng suất Ca ${tenCa} (${dateFmt}) - ${currentUser.HoTen || ''}</title>
            <style>
                @page { size: A4 landscape; margin: 12mm; }
                body { font-family: Arial, sans-serif; color: #0f172a; margin: 18px; font-size: 12px; line-height: 1.45; }
                .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2.5px solid #0b5d3b; padding-bottom: 10px; margin-bottom: 14px; }
                .brand { font-size: 15px; font-weight: 800; color: #0b5d3b; text-transform: uppercase; }
                .title { font-size: 18px; font-weight: 800; text-align: right; text-transform: uppercase; }
                .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 20px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; }
                .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
                .kpi { border: 1px solid #cbd5e1; border-left: 4px solid #0b5d3b; border-radius: 6px; padding: 9px 12px; background: #fff; }
                .kpi-lbl { font-size: 10.5px; color: #64748b; text-transform: uppercase; font-weight: 700; }
                .kpi-val { font-size: 15px; font-weight: 800; margin-top: 3px; }
                .kpi-sub { font-size: 10.5px; color: #475569; margin-top: 2px; }
                .sec-title { font-size: 13px; font-weight: 800; color: #0b5d3b; text-transform: uppercase; margin: 14px 0 7px 0; }
                table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
                th, td { border: 1px solid #cbd5e1; padding: 6px 7px; vertical-align: middle; }
                th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
                .total-row td { background: #ecfdf5; font-weight: 800; color: #065f46; }
                .sign-row { display: flex; justify-content: flex-end; gap: 70px; margin-top: 26px; padding-right: 20px; text-align: center; page-break-inside: avoid; }
                .sign-row > div { min-width: 210px; }
                @media print { body { margin: 0; } }
            </style>
        </head>
        <body>
            <div class="header">
                <div>
                    <div class="brand">HỆ THỐNG SÂN BÓNG ĐÁ DN FOOTBALL</div>
                    <div style="margin-top:3px; color:#334155;">Cơ sở: <strong>${clusterName}</strong></div>
                </div>
                <div>
                    <div class="title">BÁO CÁO NĂNG SUẤT LÀM VIỆC TRONG CA</div>
                    <div style="text-align:right; margin-top:3px;">Ca trực: <strong style="color:#0b5d3b;">${tenCa} (${timeStr}) — ${dayName}, ${dateFmt}</strong></div>
                    <div style="text-align:right; color:#64748b; font-size:11px;">Ngày xuất: ${exportedAt}</div>
                </div>
            </div>

            <div class="meta">
                <div><strong>Nhân viên thực hiện:</strong> ${currentUser.HoTen || 'N/A'} (Mã: #${currentUser.MaNguoiDung || currentUser.ID})</div>
                <div><strong>Vị trí phân công:</strong> ${roleLabel}</div>
                <div><strong>Trạng thái điểm danh:</strong> ${diemDanhText}</div>
                <div><strong>Thưởng / Phạt ca:</strong> +${stats.tienThuong.toLocaleString('vi-VN')}đ / -${stats.tienPhat.toLocaleString('vi-VN')}đ</div>
                ${shiftItem.LyDoDieuChinh ? `<div style="grid-column:1/-1;"><strong>Ghi chú quản lý:</strong> ${shiftItem.LyDoDieuChinh}</div>` : ''}
            </div>

            <div class="kpi-grid">
                <div class="kpi">
                    <div class="kpi-lbl">Tổng đặt sân đã chốt</div>
                    <div class="kpi-val" style="color:#0b5d3b;">${stats.tongChot} vé</div>
                    <div class="kpi-sub">Hoàn thành: ${stats.soHoanThanh} &bull; Không đến: ${stats.soKhongDen}</div>
                </div>
                <div class="kpi" style="border-left-color:#2563eb;">
                    <div class="kpi-lbl">Hóa đơn liên quan</div>
                    <div class="kpi-val" style="color:#1d4ed8;">${stats.soHoaDon} hóa đơn</div>
                    <div class="kpi-sub">Phát sinh trong ca trực</div>
                </div>
                <div class="kpi" style="border-left-color:#d97706;">
                    <div class="kpi-lbl">Tổng doanh thu chốt</div>
                    <div class="kpi-val" style="color:#b45309;">${stats.tongDoanhThuChot.toLocaleString('vi-VN')}đ</div>
                    <div class="kpi-sub">Đã gồm VAT (8%) / giữ cọc</div>
                </div>
                <div class="kpi" style="border-left-color:#7c3aed; background:#faf5ff;">
                    <div class="kpi-lbl" style="color:#5b21b6;">Lương ca dự tính</div>
                    <div class="kpi-val" style="color:#6d28d9;">${stats.thucLinhCa.toLocaleString('vi-VN')}đ</div>
                    <div class="kpi-sub">Lương ca: ${stats.luongCoBan.toLocaleString('vi-VN')}đ</div>
                </div>
            </div>

            <div class="sec-title">Chi tiết các đặt sân / hóa đơn đã chốt trong ca (${stats.tongChot} vé)</div>
            <table>
                <thead>
                    <tr>
                        <th style="width:34px; text-align:center;">STT</th>
                        <th style="width:82px; text-align:center;">Mã HĐ</th>
                        <th style="width:82px; text-align:center;">Mã Vé</th>
                        <th style="text-align:left;">Khách hàng</th>
                        <th style="text-align:left;">Sân & Khung giờ</th>
                        <th style="width:86px; text-align:center;">Trạng thái</th>
                        <th style="width:92px; text-align:right;">Giá sân</th>
                        <th style="width:92px; text-align:right;">Đã cọc</th>
                        <th style="width:98px; text-align:right;">Thực thu</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml}
                    ${settledInShift.length > 0 ? `
                    <tr class="total-row">
                        <td colspan="8" style="text-align:right;">TỔNG THỰC THU TRONG CA:</td>
                        <td style="text-align:right; font-size:12.5px;">${stats.tongDoanhThuChot.toLocaleString('vi-VN')}đ</td>
                    </tr>` : ''}
                </tbody>
            </table>

            <div class="sign-row">
                <div>
                    <strong>Nhân viên lập báo cáo</strong><br>
                    <em style="font-size:11px; color:#64748b;">(Ký, ghi rõ họ tên)</em>
                    <div style="margin-top:48px; font-weight:700;">${currentUser.HoTen || ''}</div>
                </div>
                <div>
                    <strong>Xác nhận của Quản lý cơ sở</strong><br>
                    <em style="font-size:11px; color:#64748b;">(Ký, ghi rõ họ tên)</em>
                </div>
            </div>

            <script>window.onload = function(){ setTimeout(() => window.print(), 350); };<\/script>
        </body>
        </html>
    `);
    printWin.document.close();
};