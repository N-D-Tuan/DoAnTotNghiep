const API_BASE_URL = 'http://127.0.0.1:8000/api';
const appContent = document.getElementById('app-content');

// ======================================================
// FETCH INTERCEPTOR (TỰ ĐỘNG BƠM TOKEN VÀO MỌI API)
// ======================================================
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

let cachedKhungGios = null;
let toastTimeout;
let currentClusterId = null;
let currentClusterName = null;
let currentClusterAddress = null;
let currentClusterGioMo = null;
let currentClusterGioDong = null;
let currentPitchId = null;
let currentPitchName = null;
let currentLoaiSanId = null;
let currentPitchType = null;
let allActiveClusters = [];
let userActiveTournaments = [];
let allMyBookingsData = [];
let currentBookingSearch = '';
let currentBookingDate = '';
let currentBookingStatus = 'All';
let currentBookingTab = 'phong_trao';
let currentBookingSort = 'newest';
let allMyTournamentsReqData = [];
let allMyUrgentCancelsData = [];
let currentReqTab = 'giai_dau';
let currentReqSearch = '';
let currentReqDate = '';
let currentReqStatus = 'All';
let currentReqType = 'All';
let currentReqSort = 'newest';
let currentBookingPurpose = sessionStorage.getItem('dn_football_booking_purpose') || 'normal';
let currentPaymentMode = 'coc';
window.setCustomerPaymentMode = function(mode) {
    currentPaymentMode = (mode === 'toan_bo') ? 'toan_bo' : 'coc';
    renderCartModalContent();
};
let availablePromotions = [];
let selectedPromotion = null;
let selectedPromotionsByCluster = {};
let activePromoTargetClusterId = null;
const CUSTOMER_VAT_RATE = 0.08;

// ======================================================
// USER ĐANG ĐĂNG NHẬP
// ======================================================
const currentUser =
    JSON.parse(
        sessionStorage.getItem(
            'dn_football_user'
        )
    );


// ======================================================
// KIỂM TRA USER CUSTOMER
// ======================================================
function checkCustomerAuthentication() {

    // Không có user
    if (!currentUser) {
        window.location.href =
            'login.html';
        return false;
    }

    // Không phải KhachHang
    if (currentUser.VaiTro !== 'KhachHang') {
        if (currentUser.VaiTro === 'Admin') {
            window.location.href =
                'admin.html';
        } else {
            sessionStorage.clear();
            window.location.href =
                'login.html';
        }
        return false;
    }
    return true;
}

// ======================================================
// HIỂN THỊ THÔNG TIN USER
// ======================================================
function loadCustomerInfo() {
    const updatedUser = JSON.parse(sessionStorage.getItem('dn_football_user'));
    
    if (!updatedUser) return;

    const userName = document.getElementById('user-name');
    const walletBalance = document.getElementById('user-wallet-balance');

    // -----------------------------
    // TÊN
    // -----------------------------
    if (userName) {
        userName.textContent = updatedUser.HoTen || 'Khách hàng';
    }

    // -----------------------------
    // SỐ DƯ VÍ
    // -----------------------------
    if (walletBalance) {
        const balance = Number(updatedUser.SoDuVi || 0);
        walletBalance.textContent = balance.toLocaleString('vi-VN') + 'đ';
    }
}

// ======================================================
// ĐỒNG BỘ SỐ DƯ TỪ DATABASE VỀ TRÌNH DUYỆT (REAL-TIME)
// ======================================================
async function syncUserWallet() {
    try {
        const res = await fetch(`${API_BASE_URL}/thong-tin-ca-nhan`);
        if (res.ok) {
            const data = await res.json();

            // 1. Cập nhật dữ liệu mới nhất vào bộ nhớ và hiển thị lên Header
            sessionStorage.setItem('dn_football_user', JSON.stringify(data.user));
            loadCustomerInfo();

            // --- CẬP NHẬT SỐ DƯ LỚN TRONG THẺ VÍ (NẾU ĐANG MỞ) ---
            const mainBalanceEl = document.getElementById('main-wallet-balance');
            if (mainBalanceEl) {
                mainBalanceEl.textContent = Number(data.user.SoDuVi || 0).toLocaleString('vi-VN') + 'đ';
            }

            // 2. TỰ ĐỘNG QUÉT LẠI DỮ LIỆU CỦA TRANG ĐANG MỞ (NẾU CÓ)
            
            // Khách đang mở trang "Ví tiền" -> Load lại Lịch sử giao dịch nhưng giữ nguyên bộ lọc đang chọn
            if (document.getElementById('transaction-list')) {
                loadTransactionHistory();
            }
            
        }
    } catch (error) {
        console.error("Lỗi đồng bộ ví ngầm:", error);
    }
}

// ======================================================
// ĐỒNG BỘ LỊCH SỬ ĐẶT SÂN NGẦM (REAL-TIME KHÔNG CHỚP TRANG)
// ======================================================
async function syncUserBookings() {
    // Chỉ chạy nếu người dùng đang mở trang Lịch sử đặt sân
    if (!document.getElementById('my-bookings-container')) return;

    try {
        const response = await fetch(`${API_BASE_URL}/dat-san/cua-toi`);
        if (!response.ok) return;
        
        const res = await response.json();
        
        // Cập nhật lại mảng dữ liệu toàn cục
        allMyBookingsData = res.data || [];
        
        // Cập nhật lại giao diện lưới với bộ lọc/tab đang giữ nguyên
        applyBookingFiltersAndRender();
        
    } catch (error) {
        console.error("Lỗi đồng bộ lịch sử đặt sân ngầm:", error);
    }
}

// ======================================================
// ĐỒNG BỘ YÊU CẦU GIẢI ĐẤU NGẦM (REAL-TIME KHÔNG CHỚP TRANG)
// ======================================================
async function syncUserTournaments() {
    if (!document.getElementById('requests-content-body') || currentReqTab !== 'giai_dau') return;
    try {
        const response = await fetch(`${API_BASE_URL}/giai-dau/cua-toi`);
        if (!response.ok) return;
        const res = await response.json();
        allMyTournamentsReqData = res.data || [];
        applyRequestFiltersAndRender();
    } catch (error) {
        console.error("Lỗi đồng bộ yêu cầu giải đấu ngầm:", error);
    }
}

// ======================================================
// ĐỒNG BỘ YÊU CẦU HỦY GẤP NGẦM (REAL-TIME KHÔNG CHỚP TRANG)
// ======================================================
async function syncUserUrgentCancels() {
    if (!document.getElementById('requests-content-body') || currentReqTab !== 'huy_san') return;
    try {
        const response = await fetch(`${API_BASE_URL}/yeu-cau-huy-gap/cua-toi`);
        if (!response.ok) return;
        const res = await response.json();
        allMyUrgentCancelsData = res.data || [];
        applyRequestFiltersAndRender();
    } catch (error) {
        console.error("Lỗi đồng bộ hủy sân gấp ngầm:", error);
    }
}

function showToast(message) {
    let toast = document.getElementById('system-toast');
    
    // Nếu chưa có thẻ toast trong HTML, dùng JS tự động tạo ra
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'system-toast';
        // Cấu hình CSS hiển thị nổi ở góc dưới bên phải
        toast.style.cssText = 'position: fixed; top: 80px; right: 30px; background-color: #f59e0b; color: white; padding: 14px 24px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.2); z-index: 9999; font-weight: 600; transition: opacity 0.3s ease; display: none; opacity: 0;';
        document.body.appendChild(toast);
    }
    
    // Cập nhật nội dung
    toast.innerHTML = `<i class="fa-solid fa-circle-exclamation" style="margin-right: 8px;"></i> ${message}`;
    toast.style.display = 'block';
    
    // Ép trình duyệt nhận diện display:block trước khi tăng opacity để có hiệu ứng mượt
    setTimeout(() => { toast.style.opacity = '1'; }, 10);

    // Xóa bộ đếm cũ nếu có nhiều thông báo bắn ra liên tục
    clearTimeout(toastTimeout);
    
    // Đặt thời gian 2 giây (2000ms) rồi làm mờ đi
    toastTimeout = setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => { toast.style.display = 'none'; }, 300); // Chờ hiệu ứng mờ kết thúc mới ẩn hẳn
    }, 2000);
}

async function revalidateCartPrices() {
    if (selectedSlots.length === 0) return;

    selectedSlots.forEach(s => s._isValid = false);

    let isChanged = false;

    try {
        // Tải danh sách khung giờ hệ thống
        const kgRes = await fetch(`${API_BASE_URL}/khung-gio`);
        const allKhungGio = (await kgRes.json()).data || [];

        // Gom nhóm các slot theo Cụm sân để tối ưu số lần gọi API
        const clusterIds = [...new Set(selectedSlots.map(s => s.clusterId))];

        for (let cId of clusterIds) {
            // Tải danh sách Sân con (để lấy Loại Sân) và Bảng Giá của Cụm này
            const [sbRes, gtRes, csRes] = await Promise.all([
                fetch(`${API_BASE_URL}/san-bong?cum_san_id=${cId}`),
                fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${cId}`),
                fetch(`${API_BASE_URL}/cum-san/${cId}`)
            ]);
            
            const pitches = (await sbRes.json()).data || [];
            const prices = (await gtRes.json()).data || [];
            const clusterData = await csRes.json();

            if (!clusterData.success || clusterData.data.TrangThai === 'BaoTri') {
                isChanged = true;
                continue; 
            }

            const moCua = clusterData.data.GioMoCua.substring(0, 5);
            const dongCua = clusterData.data.GioDongCua.substring(0, 5);

            const slotsInCluster = selectedSlots.filter(s => s.clusterId == cId);

            for (let slot of slotsInCluster) {
                // 1. Tìm sân để biết là Sân 5, Sân 7 hay Sân 11
                const pitch = pitches.find(p => p.ID == slot.pitchId);
                if (!pitch || pitch.TrangThai === 'BaoTri') {
                    isChanged = true;
                    continue; 
                }

                // 2. Tìm ID của khung giờ tương ứng với chuỗi giờ trong giỏ
                const matchingKhungGio = allKhungGio.find(kg => `${kg.GioBatDau.substring(0,5)} - ${kg.GioKetThuc.substring(0,5)}` === slot.time);
                if (!matchingKhungGio) {
                    isChanged = true;
                    continue;
                }

                // 3. Đối chiếu giá mới nhất
                const priceInfo = prices.find(p => p.ID_LoaiSan == pitch.ID_LoaiSan && p.ID_KhungGio == matchingKhungGio.ID);
                const start = matchingKhungGio.GioBatDau.substring(0, 5);
                const end = matchingKhungGio.GioKetThuc.substring(0, 5);

                // Loại bỏ nếu không có giá, giá <= 0 HOẶC NẰM NGOÀI GIỜ MỞ/ĐÓNG CỬA
                if (!priceInfo || priceInfo.SoTien <= 0 || !isTimeSlotWithinOperatingHours(start, end, moCua, dongCua)) {
                    isChanged = true;
                    continue; 
                }

                const newRealPrice = priceInfo.SoTien;
                // 4. Nếu giá thay đổi -> Lưu lại
                if (Number(slot.price) !== Number(newRealPrice)) {
                    slot.price = newRealPrice;
                    isChanged = true;
                }

                slot._isValid = true;
            }
        }

        if (isChanged) {
            const oldLength = selectedSlots.length;
            selectedSlots = selectedSlots.filter(s => s._isValid);
            selectedSlots.forEach(s => delete s._isValid);

            saveToSession(); // Cập nhật lại thanh nổi

            if (document.getElementById('cart-modal')?.style.display === 'flex') {
                if (selectedSlots.length > 0) openCartModal();
                else closeCartModal();
            }
            
            if (selectedSlots.length < oldLength) {
                showToast('Một số khung giờ trong giỏ đã bị ngừng kinh doanh hoặc ngoài giờ hoạt động và tự động gỡ!');
            } else {
                showToast('Giá tiền trong giỏ hàng vừa được tự động cập nhật!');
            }
        }
    } catch (error) {
        console.error("Lỗi đồng bộ giá giỏ hàng ngầm:", error);
    }
}

// ======================================================
// ĐĂNG XUẤT CUSTOMER
// ======================================================
async function logoutCustomer() {

    try {
        const response =
            await fetch(
                `${API_BASE_URL}/dang-xuat`,
                {
                    method: 'POST',
                    headers: {
                        'Accept':
                            'application/json',

                        'Content-Type':
                            'application/json'
                    }
                }
            );

        const data = await response.json();
        console.log(data.message);
    } catch (error) {
        console.error('Lỗi đăng xuất:', error);
    } finally {

        // ==========================================
        // XÓA TOÀN BỘ SESSION STORAGE
        // ==========================================
        sessionStorage.clear();

        // ==========================================
        // QUAY VỀ TRANG CHỦ
        // ==========================================
        window.location.href = 'index.html';
    }
}

// Lưu trữ và khôi phục các khung giờ đã chọn bằng sessionStorage
let selectedSlots = JSON.parse(sessionStorage.getItem('dn_football_selected_slots')) || [];

document.addEventListener('DOMContentLoaded', async () => {

        // ==================================================
        // SHOW / HIDE PASSWORD
        // ==================================================

        const toggleButtons = document.querySelectorAll('.btn-toggle-password');

        toggleButtons.forEach(btn => {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                const input = this.previousElementSibling;
                const icon = this.querySelector('i');

                if (input.type === 'password') {
                    input.type = 'text';
                    // Đổi icon sang nhắm mắt
                    icon.classList.remove('fa-eye');
                    icon.classList.add('fa-eye-slash');
                } else {
                    input.type = 'password';
                    // Đổi icon sang mở mắt
                    icon.classList.remove('fa-eye-slash');
                    icon.classList.add('fa-eye');
                }
            });
        });

        // Kiểm tra đăng nhập
        if (!checkCustomerAuthentication()) {
            return;
        }

        setupDropdowns();
        updateFloatingCart();

        setupFloatingContacts();

        // ==========================================
        // LOGOUT
        // ==========================================
        const logoutButton = document.getElementById('customer-logout-btn');
        if (logoutButton) {
            logoutButton.addEventListener('click', (e) => {
                e.preventDefault();
                logoutCustomer();
            });
        }

        // ==========================================
        // ĐIỀU HƯỚNG GIAO DIỆN & XỬ LÝ VNPAY
        // ==========================================
        const urlParams = new URLSearchParams(window.location.search);
        const vnpayStatus = urlParams.get('vnpay_status');
        const vnpayAmount = urlParams.get('so_tien');
        
        if (vnpayStatus) {
            if (vnpayStatus === 'success') { 
                await syncUserWallet();
            }

            // Load lại Header, mở trang Ví và bật Modal thông báo kết quả VNPay
            loadCustomerInfo(); 
            loadNotifications();
            await renderWallet(); 
            showCustomerVnpayResultModal(vnpayStatus, vnpayAmount);
            
            // Xóa query param để F5 không bị lặp thông báo
            window.history.replaceState({}, document.title, window.location.pathname);
            
        } else {
            // NẾU LÀ TRUY CẬP BÌNH THƯỜNG: Mới load thông tin và vẽ danh sách Cụm sân
            loadCustomerInfo();
            loadNotifications();
            renderClusters();
        }

        // ==========================================
        // KẾT NỐI WEBSOCKET BẰNG LARAVEL REVERB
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
                            body: JSON.stringify({
                                socket_id: socketId,
                                channel_name: channel.name
                            })
                        })
                        .then(response => {
                            if (!response.ok) throw new Error('Xác thực Socket thất bại');
                            return response.json();
                        })
                        .then(data => callback(false, data))
                        .catch(error => callback(true, error));
                    }
                };
            }
        });

        // BẮT ĐẦU LẮNG NGHE TÍN HIỆU RIÊNG TƯ CỦA USER NÀY
        window.Echo.private('user.' + currentUser.ID)
            .listen('.UserDataUpdated', (e) => {
                console.log('⚡ Đã nhận tín hiệu từ Backend, đang tự động đồng bộ...');
                
                // Kích hoạt ngay 3 hàm cập nhật giao diện mà không cần chờ 1 phút
                syncUserWallet();

                syncUserBookings();

                syncUserTournaments();
                syncUserUrgentCancels();
                
                // Hàm render thông báo mới
                loadNotifications();
            });

        // BẮT ĐẦU LẮNG NGHE TÍN HIỆU TOÀN HỆ THỐNG
        window.Echo.channel('system-updates')
            .listen('SystemDataUpdated', async (e) => {
                console.log('⚡ Hệ thống có thay đổi Cụm sân/Sân bóng...');
                const cacheBuster = new Date().getTime();
                cachedKhungGios = null;
                
                // 1. Cập nhật biến toàn cục chứa Giờ mở/đóng cửa mới nhất
                if (currentClusterId !== null) {
                    try {
                        const csRes = await fetch(`${API_BASE_URL}/cum-san/${currentClusterId}?_t=${cacheBuster}`);
                        const csData = await csRes.json();

                        if (!csData.success || csData.data.deleted_at !== null || csData.data.TrangThai === 'BaoTri') {
                            selectedSlots = selectedSlots.filter(s => s.clusterId !== currentClusterId);
                            saveToSession();
                            
                            if (document.getElementById('cart-modal')?.style.display === 'flex') {
                                if (selectedSlots.length > 0) openCartModal(); 
                                else closeCartModal();
                            }

                            showToast(`Cụm sân "${currentClusterName}" đã bị ngừng hoạt động hoặc bảo trì!`);
                            renderClusters();
                            return; 
                        }

                        if (csData.success && csData.data) {
                            currentClusterGioMo = csData.data.GioMoCua;
                            currentClusterGioDong = csData.data.GioDongCua;
                            currentClusterName = csData.data.TenCumSan;
                            currentClusterAddress = csData.data.DiaChi;
                        }
                    } catch(err) { console.error("Lỗi lấy thông tin cụm sân:", err); }
                }

                // 2. Kiểm tra sân bóng bảo trì nếu khách đang xem lịch của sân đó
                if (currentPitchId !== null && currentClusterId !== null) {
                    try {
                        const pitchRes = await fetch(`${API_BASE_URL}/san-bong?cum_san_id=${currentClusterId}&_t=${cacheBuster}`);
                        const pitchData = await pitchRes.json();
                        
                        if (pitchData.success) {
                            const currentPitchInfo = pitchData.data.find(p => String(p.MaSanBong || p.ID) === String(currentPitchId));

                            if (!currentPitchInfo || currentPitchInfo.TrangThai === 'BaoTri') {
                                selectedSlots = selectedSlots.filter(s => s.pitchId !== currentPitchId);
                                saveToSession();
                                
                                if (document.getElementById('cart-modal')?.style.display === 'flex') {
                                    if (selectedSlots.length > 0) openCartModal(); 
                                    else closeCartModal();
                                }

                                showToast(`Sân bóng "${currentPitchName}" vừa được đưa vào bảo trì!`);
                                renderPitches(currentClusterId, currentClusterName, currentClusterAddress, currentClusterGioMo, currentClusterGioDong);
                                return;
                            }
                        }
                    } catch(err) { console.error("Lỗi lấy thông tin sân bóng:", err); }
                }

                await revalidateCartPrices();

                // 3. Nếu khách đang mở Modal xem danh sách đánh giá của Cụm sân
                if (typeof refreshOpenCustomerReviewsModal === 'function') {
                    refreshOpenCustomerReviewsModal();
                }

                // 3b. REALTIME: Nếu khách đang mở Modal Dời Lịch -> Tự động cập nhật ngay các ô giờ trống/đã đặt trong Modal!
                if (typeof refreshCustomerRescheduleSlotsRealtime === 'function') {
                    refreshCustomerRescheduleSlotsRealtime();
                }

                // 4. TRẠNG THÁI A: Khách đang đứng ở bảng Lịch Sân
                if (currentPitchId !== null && document.querySelector('.schedule-table')) {
                    try {
                        const dsRes = await fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${currentPitchId}&_t=${cacheBuster}`);
                        const bookedSlots = (await dsRes.json()).data || [];

                        // Bước A1: Nhả tất cả các ô đang "Đã đặt" về lại "CÒN TRỐNG" và khôi phục sự kiện click
                        document.querySelectorAll('.schedule-table .slot.booked').forEach(el => {
                            if (el.textContent.trim().includes('Đã đặt')) {
                                el.classList.remove('booked');
                                el.classList.add('available');
                                el.innerHTML = CUSTOMER_SLOT_LABELS.available;
                                const slotArgs = el.getAttribute('data-slot-args');
                                if (slotArgs) {
                                    el.setAttribute('onclick', `toggleSlot(this, ${slotArgs})`);
                                }
                            }
                        });

                        // Bước A2: Quét danh sách bookedSlots từ Server và tô xám ngay theo data-slot-key (giống hệt main.js)
                        bookedSlots.forEach(booked => {
                            const maKG = booked.MaKhungGio || booked.ID_KhungGio;
                            const ngayDa = String(booked.NgayDa).substring(0, 10);
                            const targetKey = `${currentPitchId}-${ngayDa}-${maKG}`;

                            let slotEl = document.querySelector(`.schedule-table .slot[data-slot-key="${targetKey}"]`);

                            // Dự phòng nếu DOM cũ chưa có data-slot-key
                            if (!slotEl) {
                                const parts = ngayDa.split('-');
                                const dateFull = `${parts[2]}/${parts[1]}/${parts[0]}`;
                                slotEl = Array.from(document.querySelectorAll('.schedule-table .slot')).find(el => {
                                    const sid = el.getAttribute('data-slot-id') || '';
                                    return sid.includes(`-${dateFull}-`);
                                });
                            }

                            if (slotEl && !slotEl.classList.contains('booked')) {
                                const slotId = slotEl.getAttribute('data-slot-id');
                                const timeStr = slotEl.getAttribute('data-time-str') || '';
                                const dateFull = slotEl.getAttribute('data-date-full') || ngayDa;

                                slotEl.classList.remove('available', 'selected');
                                slotEl.classList.add('booked');
                                slotEl.innerHTML = CUSTOMER_SLOT_LABELS.booked;
                                slotEl.removeAttribute('onclick');

                                // Nếu ô này đang nằm trong giỏ hàng của khách -> Gỡ khỏi giỏ và báo Toast
                                const existingIndex = selectedSlots.findIndex(s => s.id === slotId);
                                if (existingIndex > -1) {
                                    selectedSlots.splice(existingIndex, 1);
                                    saveToSession();
                                    
                                    if (document.getElementById('cart-modal')?.style.display === 'flex') {
                                        if (selectedSlots.length > 0) openCartModal();
                                        else closeCartModal();
                                    }
                                    showToast(`Khung giờ ${timeStr} ngày ${dateFull} vừa bị khách khác đặt mất!`);
                                }
                            }
                        });

                        // Bước A3: Đồng bộ lại các ô đang chọn với giỏ hàng
                        document.querySelectorAll('.schedule-table .slot.selected').forEach(el => {
                            const slotId = el.getAttribute('data-slot-id');
                            if (!selectedSlots.some(s => s.id === slotId)) {
                                el.classList.remove('selected');
                                el.innerHTML = CUSTOMER_SLOT_LABELS.available;
                            }
                        });
                    } catch (err) {
                        console.error("Lỗi cập nhật ngầm lịch khách hàng:", err);
                    }
                }
                // 5. TRẠNG THÁI B: Khách đang xem trang Danh sách Cụm Sân
                else if (document.getElementById('cluster-grid-container')) {
                    try {
                        const response = await fetch(`${API_BASE_URL}/cum-san?_t=${cacheBuster}`);
                        const res = await response.json();
                        allActiveClusters = (res.data || []).filter(c => c.TrangThai !== 'BaoTri').map(c => ({
                            ...c,
                            avg_rating: c.trung_binh_sao ? Number(c.trung_binh_sao) : 0,
                            total_reviews: Number(c.danh_gias_count || 0)
                        }));
                        filterClusters();
                    } catch(err) { console.error(err); }
                }
                // 6. TRẠNG THÁI C: Khách đang xem trang chi tiết Sân con bên trong 1 Cụm
                else if (currentClusterId !== null && currentPitchId === null && document.getElementById('customer-pitches-list-container')) {
                    await refreshCustomerPitchesRealtime();
                }
            });
    }
);

function setupDropdowns() {
    const btn = document.getElementById('user-menu-btn');
    const menu = document.getElementById('user-dropdown');
    btn.addEventListener('click', (e) => {
        e.stopPropagation();

        // Đóng menu thông báo nếu đang mở để tránh chồng chéo
        document.getElementById('notif-dropdown').style.display = 'none';

        menu.classList.toggle('show');
    });
    document.addEventListener('click', () => menu.classList.remove('show'));

    document.addEventListener('click', () => {
        const notifDropdown = document.getElementById('notif-dropdown');
        if(notifDropdown) notifDropdown.style.display = 'none';
    });
}

function updateActiveNav(functionName) {
    // 1. Quét và cập nhật thanh điều hướng chính (main-nav)
    document.querySelectorAll('.main-nav a').forEach(link => {
        link.classList.remove('active');
        if (link.getAttribute('onclick') && link.getAttribute('onclick').includes(functionName)) {
            link.classList.add('active');
        }
    });

    // 2. Quét và cập nhật menu thả xuống (user-dropdown)
    document.querySelectorAll('#user-dropdown a').forEach(link => {
        link.classList.remove('active'); // Xóa trạng thái cũ
        
        // Reset lại style mặc định để tránh bị dính màu cũ
        link.style.color = ''; 
        link.style.fontWeight = ''; 
        link.style.backgroundColor = '';

        // Nếu trùng khớp với trang đang mở
        if (link.getAttribute('onclick') && link.getAttribute('onclick').includes(functionName)) {
            link.classList.add('active');
            link.style.color = 'var(--primary)'; 
            link.style.fontWeight = '600';
            link.style.backgroundColor = 'var(--primary-light)'; 
        }
    });
}

function saveToSession() {
    sessionStorage.setItem('dn_football_selected_slots', JSON.stringify(selectedSlots));
    updateFloatingCart();
}

function updateFloatingCart() {
    const cartBar = document.getElementById('floating-cart');
    if (!cartBar) return;
    const cartCount = document.getElementById('cart-count');
    const cartDeposit = document.getElementById('floating-cart-deposit');
    
    cartBar.style.display = 'block';
    cartCount.innerText = selectedSlots.length;

    let depositRate = (currentBookingPurpose !== 'normal') ? 0.5 : 0.3; 
    let totalAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price), 0);
    let depositAmount = totalAmount * depositRate;
    
    if (cartDeposit) {
        cartDeposit.innerText = depositAmount.toLocaleString('vi-VN') + 'đ';
    }

    const isEmpty = selectedSlots.length === 0;
    const cartActions = cartBar.querySelector('.cart-actions');
    let btnFloatingClear = document.getElementById('btn-floating-clear-all') ||
                           cartBar.querySelector('.cart-actions button[onclick="clearAllSlots()"]');

    // Tự tạo nút "Xóa tất cả" bên cạnh nút "Tiến hành đặt sân" nếu chưa có trong HTML
    if (!btnFloatingClear && cartActions) {
        cartActions.style.display = 'flex';
        cartActions.style.alignItems = 'center';
        cartActions.style.gap = '10px';

        btnFloatingClear = document.createElement('button');
        btnFloatingClear.id = 'btn-floating-clear-all';
        btnFloatingClear.type = 'button';
        btnFloatingClear.setAttribute('onclick', 'clearAllSlots()');
        btnFloatingClear.innerHTML = '<i class="fa-solid fa-trash-can"></i> Xóa tất cả';
        btnFloatingClear.style.cssText = 'padding: 10px 16px; border-radius: 8px; border: 1.5px solid #dc2626; background: #dc2626; color: #ffffff; font-weight: 700; font-size: 0.9rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; transition: all 0.2s ease; white-space: nowrap;';
        btnFloatingClear.onmouseover = function() { this.style.background = '#ef4444'; this.style.borderColor = '#ef4444'; };
        btnFloatingClear.onmouseout = function() { this.style.background = '#dc2626'; this.style.borderColor = '#dc2626'; };
        
        cartActions.insertBefore(btnFloatingClear, cartActions.firstChild);
    }

    if (btnFloatingClear) {
        btnFloatingClear.style.display = isEmpty ? 'none' : 'inline-flex';
        btnFloatingClear.disabled = isEmpty;
    }
}

// Hàm gọi API lấy danh sách giải đấu Đã Duyệt của khách hàng
async function loadUserTournaments() {
    try {
        const res = await fetch(`${API_BASE_URL}/giai-dau/cua-toi`);
        if (res.ok) {
            const data = await res.json();
            // Lọc và chỉ lưu lại các giải đấu đã được duyệt vào biến toàn cục
            userActiveTournaments = (data.data || []).filter(t => t.TrangThai === 'DaDuyet');
        }
    } catch (e) {
        console.error('Lỗi lấy danh sách giải đấu:', e);
    }
    return userActiveTournaments;
}

// Biến toàn cục hoặc biến cục bộ để lưu mục đích ban đầu khi mở modal
let initialBookingPurpose = currentBookingPurpose;

// Gom nhóm các khung giờ trong giỏ hàng theo từng Cụm sân (Mỗi Cụm sân = 1 Hóa đơn độc lập)
function getCustomerCartClusterGroups() {
    const groups = {};
    selectedSlots.forEach((slot, index) => {
        const cId = String(slot.clusterId);
        if (!groups[cId]) {
            groups[cId] = {
                clusterId: cId,
                clusterName: slot.clusterName || ('Cụm sân #' + cId),
                slots: [],
                rawTotal: 0
            };
        }
        groups[cId].slots.push({ ...slot, _cartIndex: index });
        groups[cId].rawTotal += Number(slot.price || 0);
    });
    return groups;
}

// Xác định phạm vi của 1 mã khuyến mãi: 'HE_THONG' | 'CUM_SAN' | 'KHACH_HANG'
function getPromoScopeType(promo) {
    if (!promo) return 'HE_THONG';
    return promo.pham_vi || (!promo.MaNguoiDung ? 'HE_THONG' : (promo.nguoi_dung?.VaiTro === 'QuanLySan' ? 'CUM_SAN' : 'KHACH_HANG'));
}

// Đánh giá chi tiết 1 mã khuyến mãi:
// - Nếu là Mã Toàn hệ thống (HE_THONG) hoặc Mã Cá nhân (KHACH_HANG): Xét điều kiện tối thiểu trên TỔNG TIỀN TOÀN GIỎ HÀNG
// - Nếu là Mã Riêng Cụm sân (CUM_SAN): Xét điều kiện tối thiểu trên TỔNG TIỀN CỦA CỤM SÂN ĐÓ
function evaluatePromotionForCluster(promo, clusterId = null) {
    if (!promo) {
        return { isEligible: false, applicableAmount: 0, actualDiscount: 0, potentialDiscount: 0, needMore: 0, lockReason: '' };
    }

    const groups = getCustomerCartClusterGroups();
    const totalCartAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price || 0), 0);
    const phamVi = getPromoScopeType(promo);
    const minOrder = Number(promo.GiaTriHoaDonToiThieu || 0);

    // TRƯỜNG HỢP 1: MÃ TOÀN HỆ THỐNG HOẶC MÃ CÁ NHÂN KHÁCH HÀNG -> Xét trên Tổng tiền toàn giỏ hàng!
    const hasClusterLimit = Boolean(promo.ma_cum_san_ap_dung);
    if (phamVi === 'HE_THONG' || (phamVi === 'KHACH_HANG' && !hasClusterLimit)) {
        const applicableAmount = totalCartAmount;
        const isEligible = applicableAmount > 0 && applicableAmount >= minOrder;
        const needMore = Math.max(0, minOrder - applicableAmount);

        let actualDiscount = 0;
        if (isEligible) {
            if (promo.LoaiKhuyenMai === 'PhanTram') {
                actualDiscount = Math.round(applicableAmount * (Number(promo.GiaTri || 0) / 100));
                const maxCap = Number(promo.GiaTriToiDa || 0);
                if (maxCap > 0 && actualDiscount > maxCap) actualDiscount = maxCap;
            } else {
                actualDiscount = Number(promo.GiaTri || 0);
            }
            actualDiscount = Math.min(applicableAmount, actualDiscount);
        }

        const baseForPreview = Math.max(applicableAmount, minOrder, 100000);
        let potentialDiscount = 0;
        if (promo.LoaiKhuyenMai === 'PhanTram') {
            potentialDiscount = Math.round(baseForPreview * (Number(promo.GiaTri || 0) / 100));
            const maxCap = Number(promo.GiaTriToiDa || 0);
            if (maxCap > 0 && potentialDiscount > maxCap) potentialDiscount = maxCap;
        } else {
            potentialDiscount = Number(promo.GiaTri || 0);
        }

        const lockReason = !isEligible
            ? `Đặt thêm ${needMore.toLocaleString('vi-VN')}đ (trên tổng giỏ hàng) để mở khóa mã này (Giảm tới ${potentialDiscount.toLocaleString('vi-VN')}đ)`
            : '';

        return {
            phamVi,
            tenCumSan: 'Toàn hệ thống',
            isEligible,
            applicableAmount,
            actualDiscount,
            potentialDiscount,
            needMore,
            minOrder,
            lockReason
        };
    }

    // TRƯỜNG HỢP 2: MÃ RIÊNG CỦA CỤM SÂN (CUM_SAN) -> Chỉ xét trên tiền sân của đúng Cụm sân đó
    const promoClusterId = String(promo.ma_cum_san_ap_dung || promo.nguoi_dung?.MaCumSan || '');
    const tenCSPromo = promo.ten_cum_san_ap_dung || promo.nguoi_dung?.cum_san?.TenCumSan || ('Cụm sân #' + promoClusterId);
    const isWrongCluster = clusterId && String(clusterId) !== promoClusterId;

    const clusterGroup = groups[promoClusterId];
    const applicableAmount = clusterGroup ? clusterGroup.rawTotal : 0;
    const isEligible = !isWrongCluster && applicableAmount > 0 && applicableAmount >= minOrder;
    const needMore = Math.max(0, minOrder - applicableAmount);

    let actualDiscount = 0;
    if (isEligible) {
        if (promo.LoaiKhuyenMai === 'PhanTram') {
            actualDiscount = Math.round(applicableAmount * (Number(promo.GiaTri || 0) / 100));
            const maxCap = Number(promo.GiaTriToiDa || 0);
            if (maxCap > 0 && actualDiscount > maxCap) actualDiscount = maxCap;
        } else {
            actualDiscount = Number(promo.GiaTri || 0);
        }
        actualDiscount = Math.min(applicableAmount, actualDiscount);
    }

    const baseForPreview = Math.max(applicableAmount, minOrder, 100000);
    let potentialDiscount = 0;
    if (promo.LoaiKhuyenMai === 'PhanTram') {
        potentialDiscount = Math.round(baseForPreview * (Number(promo.GiaTri || 0) / 100));
        const maxCap = Number(promo.GiaTriToiDa || 0);
        if (maxCap > 0 && potentialDiscount > maxCap) potentialDiscount = maxCap;
    } else {
        potentialDiscount = Number(promo.GiaTri || 0);
    }

    let lockReason = '';
    if (isWrongCluster || !clusterGroup) {
        lockReason = `Mã này chỉ áp dụng riêng cho ${tenCSPromo}`;
    } else if (!isEligible) {
        lockReason = `Đặt thêm ${needMore.toLocaleString('vi-VN')}đ tại ${tenCSPromo} để dùng mã (Giảm tới ${potentialDiscount.toLocaleString('vi-VN')}đ)`;
    }

    return {
        phamVi,
        tenCumSan: tenCSPromo,
        isEligible,
        applicableAmount,
        actualDiscount,
        potentialDiscount,
        needMore,
        minOrder,
        lockReason
    };
}

// Hàm đồng bộ làm sạch các mã đã chọn nếu khách xóa bớt sân làm mất điều kiện
function revalidateSelectedPromotionsByCluster() {
    const groups = getCustomerCartClusterGroups();

    // 1. Kiểm tra nếu đang chọn 1 mã Toàn hệ thống / Cá nhân (selectedPromotion)
    if (selectedPromotion) {
        const freshGlobal = availablePromotions.find(p => p.MaKhuyenMai === selectedPromotion.MaKhuyenMai);
        if (!freshGlobal || !evaluatePromotionForCluster(freshGlobal, null).isEligible) {
            selectedPromotion = null;
        } else {
            selectedPromotion = freshGlobal;
        }
    }

    // 2. Kiểm tra các mã riêng theo từng Cụm sân (selectedPromotionsByCluster)
    for (const cId of Object.keys(selectedPromotionsByCluster)) {
        if (!groups[cId]) {
            delete selectedPromotionsByCluster[cId];
            continue;
        }
        const chosen = selectedPromotionsByCluster[cId];
        const freshPromo = availablePromotions.find(p => p.MaKhuyenMai === chosen?.MaKhuyenMai);
        if (!freshPromo || !evaluatePromotionForCluster(freshPromo, cId).isEligible) {
            delete selectedPromotionsByCluster[cId];
        } else {
            selectedPromotionsByCluster[cId] = freshPromo;
        }
    }
}

// Tính toán chi tiết số tiền giảm, thuế VAT 8% và tổng hóa đơn cho từng Cụm sân trong giỏ
function calculateCartClustersBreakdown() {
    revalidateSelectedPromotionsByCluster();

    const groups = getCustomerCartClusterGroups();
    const clusterList = Object.values(groups);
    const totalRawAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price || 0), 0);

    let totalDiscount = 0;
    let totalVAT = 0;
    let totalInvoice = 0;
    const perCluster = {};

    if (selectedPromotion) {
        // ĐANG ÁP 1 MÃ TOÀN HỆ THỐNG HOẶC CÁ NHÂN CHO CẢ GIỎ HÀNG -> Phân bổ tiền giảm theo tỷ lệ tiền sân từng Cụm
        const evGlobal = evaluatePromotionForCluster(selectedPromotion, null);
        const globalDiscount = evGlobal.isEligible ? evGlobal.actualDiscount : 0;
        let allocatedSoFar = 0;

        clusterList.forEach((grp, idx) => {
            let clusterDisc = 0;
            if (globalDiscount > 0 && totalRawAmount > 0) {
                if (idx === clusterList.length - 1) {
                    clusterDisc = Math.max(0, globalDiscount - allocatedSoFar);
                } else {
                    clusterDisc = Math.round(globalDiscount * (grp.rawTotal / totalRawAmount));
                    allocatedSoFar += clusterDisc;
                }
                clusterDisc = Math.min(grp.rawTotal, clusterDisc);
            }
            const afterDisc = Math.max(0, grp.rawTotal - clusterDisc);
            const vat = Math.floor((afterDisc * CUSTOMER_VAT_RATE) / 1000) * 1000;
            const invTotal = afterDisc + vat;

            perCluster[grp.clusterId] = {
                rawTotal: grp.rawTotal,
                discount: clusterDisc,
                vat,
                invoiceTotal: invTotal,
                promo: selectedPromotion,
                isGlobalAllocated: true
            };

            totalDiscount += clusterDisc;
            totalVAT += vat;
            totalInvoice += invTotal;
        });
    } else {
        // ĐANG ÁP MÃ RIÊNG THEO TỪNG CỤM SÂN
        clusterList.forEach(grp => {
            const cPromo = selectedPromotionsByCluster[grp.clusterId] || null;
            const ev = cPromo ? evaluatePromotionForCluster(cPromo, grp.clusterId) : null;
            const clusterDisc = (ev && ev.isEligible) ? ev.actualDiscount : 0;
            const afterDisc = Math.max(0, grp.rawTotal - clusterDisc);
            const vat = Math.floor((afterDisc * CUSTOMER_VAT_RATE) / 1000) * 1000;
            const invTotal = afterDisc + vat;

            perCluster[grp.clusterId] = {
                rawTotal: grp.rawTotal,
                discount: clusterDisc,
                vat,
                invoiceTotal: invTotal,
                promo: cPromo,
                isGlobalAllocated: false
            };

            totalDiscount += clusterDisc;
            totalVAT += vat;
            totalInvoice += invTotal;
        });
    }

    return {
        totalRawAmount,
        totalDiscount,
        totalVAT,
        totalInvoice,
        perCluster
    };
}

// Hàm tải danh sách khuyến mãi khả dụng của khách hàng
async function fetchAvailablePromotions(tongTienSan = 0) {
    try {
        const res = await fetch(`${API_BASE_URL}/khuyen-mai/kha-dung?tong_tien=${tongTienSan}`);
        if (res.ok) {
            const json = await res.json();
            availablePromotions = json.data || [];
            revalidateSelectedPromotionsByCluster();
        }
    } catch (e) {
        console.error('Lỗi tải khuyến mãi:', e);
    }
}

let isLoadingCartExtras = false;

function renderCartModalContent() {
    const modal = document.getElementById('cart-modal');
    const modalList = document.getElementById('modal-cart-list');
    if (!modal || !modalList) return;

    let totalAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price), 0);

    let activeClusterId = currentClusterId;
    if (!activeClusterId && selectedSlots.length > 0) {
        activeClusterId = selectedSlots[0].clusterId;
    }

    const validTournaments = activeClusterId
        ? userActiveTournaments.filter(t => t.ID_CumSan == activeClusterId || t.id_cum_san == activeClusterId || t.MaCumSan == activeClusterId)
        : [];

    if (currentBookingPurpose !== 'normal') {
        const isPurposeValid = validTournaments.some(t => (t.MaGiaiDau || t.ID) == currentBookingPurpose);
        if (!isPurposeValid) {
            currentBookingPurpose = 'normal';
            sessionStorage.setItem('dn_football_booking_purpose', 'normal');
        }
    }

    let tournamentHtml = '';
    if (validTournaments.length > 0) {
        tournamentHtml = `
            <div style="margin-bottom: 15px; padding: 12px; background: var(--primary-light); border: 1px solid #bbf7d0; border-radius: 8px;">
                <label style="font-weight: 600; font-size: 0.9rem; color: var(--primary); display: block; margin-bottom: 6px;">Mục đích đặt sân:</label>
                <select id="booking-purpose" class="form-control" onchange="handlePurposeChange(this)" style="border-color: #bbf7d0;">
                    <option value="normal" ${currentBookingPurpose === 'normal' ? 'selected' : ''}>Đá phong trào (Cọc 30% - Lịch 7 ngày)</option>
                    ${validTournaments.map(t => `<option value="${t.MaGiaiDau || t.ID}" ${currentBookingPurpose == (t.MaGiaiDau || t.ID) ? 'selected' : ''}>Giải đấu: ${t.TenGiaiDau} (Cọc 50% - Theo lịch giải)</option>`).join('')}
                </select>
            </div>
        `;
    }

    if (selectedSlots.length === 0) {
        selectedPromotion = null;
        selectedPromotionsByCluster = {};
        modalList.innerHTML = tournamentHtml + `<p style="text-align: center; color: var(--text-muted); padding: 20px;">Chưa có khung giờ nào được chọn.</p>`;
    } else {
        const clusterGroups = Object.values(getCustomerCartClusterGroups());
        const isMultiCluster = clusterGroups.length > 1;
        const breakdown = calculateCartClustersBreakdown();

        const multiClusterNoticeHtml = isMultiCluster ? `
            <div style="margin-bottom: 12px; padding: 10px 14px; background: #eff6ff; border: 1px solid #bfdbfe; border-left: 4px solid #2563eb; border-radius: 8px; font-size: 0.82rem; color: #1e3a8a; line-height: 1.5;">
                <i class="fa-solid fa-file-invoice" style="margin-right: 5px; color: #2563eb;"></i>
                Giỏ hàng gồm <strong>${clusterGroups.length} Cụm sân</strong> (sẽ tách thành <strong>${clusterGroups.length} Hóa đơn riêng</strong>). Bạn có thể chọn <strong>1 mã Toàn hệ thống / Cá nhân</strong> (tự động chia đều giảm giá cho cả ${clusterGroups.length} hóa đơn) HOẶC chọn <strong>mã riêng của từng Cụm sân</strong>!
            </div>
        ` : '';

        const clusterSectionsHtml = clusterGroups.map((grp, grpIdx) => {
            const cId = grp.clusterId;
            const cCalc = breakdown.perCluster[cId] || { rawTotal: grp.rawTotal, discount: 0, vat: 0, invoiceTotal: grp.rawTotal };
            const chosenPromo = cCalc.promo;
            const eligibleCountForCluster = availablePromotions.filter(p => evaluatePromotionForCluster(p, cId).isEligible).length;

            const slotsHtml = grp.slots.map(s => `
                <div class="cart-item-card" style="margin-bottom: 8px;">
                    <div class="cart-item-info">
                        <h4>${s.pitchName} <span style="font-size: 0.78rem; color: #64748b; font-weight: 500;">(${s.clusterName})</span></h4>
                        <p>Ngày: ${s.date} | Giờ: <strong style="color: var(--primary);">${s.time}</strong></p>
                        <p>Đơn giá khung giờ: <strong>${Number(s.price).toLocaleString('vi-VN')}đ</strong></p>
                    </div>
                    <i class="fa-solid fa-trash-can cart-item-remove" onclick="removeSlotByIndex(${s._cartIndex})"></i>
                </div>
            `).join('');

            const discountNote = cCalc.isGlobalAllocated && isMultiCluster
                ? `Đã phân bổ từ mã chung (Tổng giảm ${breakdown.totalDiscount.toLocaleString('vi-VN')}đ) • Giảm tại cơ sở này: -${cCalc.discount.toLocaleString('vi-VN')}đ`
                : `Đã áp dụng • Giảm ${cCalc.discount.toLocaleString('vi-VN')}đ`;

            const promoSubText = isLoadingCartExtras && availablePromotions.length === 0
                ? `<i class="fa-solid fa-spinner fa-spin"></i> Đang kiểm tra mã ưu đãi...`
                : (eligibleCountForCluster > 0
                    ? `<span style="color: #16a34a; font-weight: 700;">Có ${eligibleCountForCluster} mã đủ điều kiện áp dụng ngay!</span>`
                    : (availablePromotions.length > 0 ? `Bấm để xem mã giảm giá` : 'Hiện chưa có mã khuyến mãi'));

            const clusterPromoBarHtml = chosenPromo ? `
                <div onclick="openGrabPromoModal('${cId}')" style="margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%); border: 1.5px solid #22c55e; display: flex; justify-content: space-between; align-items: center; cursor: pointer;">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <div style="width: 32px; height: 32px; border-radius: 8px; background: #16a34a; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 0.9rem;">
                            <i class="fa-solid fa-ticket"></i>
                        </div>
                        <div style="text-align: left;">
                            <div style="font-size: 0.84rem; font-weight: 800; color: #15803d;">${chosenPromo.TenKhuyenMai} (#${chosenPromo.MaKhuyenMai})</div>
                            <div style="font-size: 0.75rem; color: #166534; font-weight: 600;">${discountNote}</div>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <button type="button" onclick="event.stopPropagation(); removeSelectedPromo('${cId}');" style="background: #fee2e2; color: #dc2626; border: none; padding: 4px 9px; border-radius: 6px; font-size: 0.74rem; font-weight: 700; cursor: pointer;">Bỏ chọn</button>
                        <i class="fa-solid fa-chevron-right" style="color: #15803d; font-size: 0.8rem;"></i>
                    </div>
                </div>
            ` : `
                <div onclick="openGrabPromoModal('${cId}')" style="margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: #ffffff; border: 1.5px dashed #94a3b8; display: flex; justify-content: space-between; align-items: center; cursor: pointer; transition: 0.2s;" onmouseover="this.style.borderColor='var(--primary)'; this.style.background='#f0fdf4'" onmouseout="this.style.borderColor='#94a3b8'; this.style.background='#ffffff'">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <div style="width: 32px; height: 32px; border-radius: 8px; background: #e0f2fe; color: #0284c7; display: flex; align-items: center; justify-content: center; font-size: 0.9rem;">
                            <i class="fa-solid fa-tags"></i>
                        </div>
                        <div style="text-align: left;">
                            <div style="font-size: 0.84rem; font-weight: 700; color: #0f172a;">Chọn mã ưu đãi cho ${grp.clusterName}</div>
                            <div style="font-size: 0.75rem; color: #64748b;">${promoSubText}</div>
                        </div>
                    </div>
                    <span style="font-size: 0.8rem; font-weight: 700; color: var(--primary); display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
                        Chọn mã <i class="fa-solid fa-chevron-right" style="font-size: 0.72rem;"></i>
                    </span>
                </div>
            `;

            const subInvoiceSummaryHtml = isMultiCluster ? `
                <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 0.78rem; color: #475569;">
                    <span>Tiền sân: <strong>${grp.rawTotal.toLocaleString('vi-VN')}đ</strong></span>
                    ${cCalc.discount > 0 ? `<span style="color:#16a34a;">Giảm: <strong>-${cCalc.discount.toLocaleString('vi-VN')}đ</strong></span>` : ''}
                    <span>VAT (8%): <strong>+${cCalc.vat.toLocaleString('vi-VN')}đ</strong></span>
                    <span style="color:#2563eb;">Tổng HĐ #${grpIdx + 1}: <strong>${cCalc.invoiceTotal.toLocaleString('vi-VN')}đ</strong></span>
                </div>
            ` : '';

            return `
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px; margin-bottom: 12px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0;">
                        <span style="font-size: 0.88rem; font-weight: 800; color: var(--primary);">
                            <i class="fa-solid fa-building-flag" style="margin-right: 5px;"></i>Hóa đơn ${isMultiCluster ? `#${grpIdx + 1}: ` : ''}${grp.clusterName}
                        </span>
                        <span style="font-size: 0.8rem; font-weight: 700; color: #334155;">${grp.slots.length} ca • ${grp.rawTotal.toLocaleString('vi-VN')}đ</span>
                    </div>
                    ${slotsHtml}
                    ${clusterPromoBarHtml}
                    ${subInvoiceSummaryHtml}
                </div>
            `;
        }).join('');

        modalList.innerHTML = tournamentHtml + multiClusterNoticeHtml + `
            <div id="cart-items-container" style="max-height: 380px; overflow-y: auto; padding-right: 6px;">
                ${clusterSectionsHtml}
            </div>

            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; margin-top: 10px; font-size: 0.9rem;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 6px; color: #475569;">
                    <span>Tổng tiền sân gốc (${selectedSlots.length} ca${isMultiCluster ? ` • ${clusterGroups.length} Hóa đơn` : ''}):</span>
                    <strong id="cart-raw-total" style="color: #0f172a;">${totalAmount.toLocaleString('vi-VN')}đ</strong>
                </div>
                <div id="cart-discount-row" style="display: none; justify-content: space-between; margin-bottom: 6px; color: #16a34a;">
                    <span><i class="fa-solid fa-ticket"></i> Tổng khuyến mãi giảm:</span>
                    <strong id="cart-discount-amount">-0đ</strong>
                </div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px dashed #cbd5e1; color: #64748b;">
                    <span>Tổng thuế VAT (8% trên từng hóa đơn):</span>
                    <strong id="cart-vat-amount">0đ</strong>
                </div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 0.96rem; color: #0f172a;">
                    <span style="font-weight: 700;">Tổng cộng thanh toán (${clusterGroups.length} Hóa đơn):</span>
                    <strong id="cart-invoice-total" style="color: #2563eb; font-size: 1.05rem;">0đ</strong>
                </div>

                <!-- Chọn hình thức thanh toán: Cọc (mặc định) hoặc Thanh toán đủ 100% -->
                <div style="margin-bottom: 10px; padding-top: 8px; border-top: 1px solid #e2e8f0;">
                    <div style="font-size: 0.82rem; font-weight: 700; color: #334155; margin-bottom: 7px;">Hình thức thanh toán qua Ví:</div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                        <label onclick="setCustomerPaymentMode('coc')" style="display: flex; align-items: flex-start; gap: 8px; padding: 9px 11px; border-radius: 10px; cursor: pointer; border: 1.5px solid ${currentPaymentMode === 'coc' ? 'var(--primary)' : '#cbd5e1'}; background: ${currentPaymentMode === 'coc' ? '#f0fdf4' : '#ffffff'};">
                            <input type="radio" name="customer_payment_mode" value="coc" ${currentPaymentMode === 'coc' ? 'checked' : ''} style="margin-top: 2px; accent-color: var(--primary);">
                            <div>
                                <div style="font-weight: 700; font-size: 0.84rem; color: #0f172a;">Đặt cọc trước (${currentBookingPurpose !== 'normal' ? '50%' : '30%'})</div>
                                <div style="font-size: 0.74rem; color: #64748b;">Thanh toán phần còn lại tại sân</div>
                            </div>
                        </label>
                        <label onclick="setCustomerPaymentMode('toan_bo')" style="display: flex; align-items: flex-start; gap: 8px; padding: 9px 11px; border-radius: 10px; cursor: pointer; border: 1.5px solid ${currentPaymentMode === 'toan_bo' ? '#2563eb' : '#cbd5e1'}; background: ${currentPaymentMode === 'toan_bo' ? '#eff6ff' : '#ffffff'};">
                            <input type="radio" name="customer_payment_mode" value="toan_bo" ${currentPaymentMode === 'toan_bo' ? 'checked' : ''} style="margin-top: 2px; accent-color: #2563eb;">
                            <div>
                                <div style="font-weight: 700; font-size: 0.84rem; color: #1d4ed8;">Thanh toán 100% hóa đơn</div>
                                <div style="font-size: 0.74rem; color: #64748b;">Nhận ngay Hóa đơn chính thức</div>
                            </div>
                        </label>
                    </div>
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; border-top: 1px dashed #cbd5e1;">
                    <span id="cart-pay-now-label" style="font-weight: 700; color: #0f172a;">Tiền cần cọc ngay (<span id="cart-deposit-rate-label">30%</span> giá sân):</span>
                    <span id="cart-deposit-amount" style="font-size: 1.2rem; font-weight: 800; color: var(--primary);">0đ</span>
                </div>
            </div>
        `;
        // Gọi trực tiếp không cần setTimeout để tránh chớp số 0đ
        updateCartTotal();
    }

    const btnModalCheckout = document.querySelector('#cart-modal .btn-primary');
    const btnModalClear = document.querySelector('#cart-modal button[onclick="clearAllSlots()"]');
    const isEmpty = selectedSlots.length === 0;

    if (btnModalCheckout) {
        btnModalCheckout.disabled = isEmpty;
        isEmpty ? btnModalCheckout.classList.add('btn-disabled') : btnModalCheckout.classList.remove('btn-disabled');
    }
    if (btnModalClear) {
        btnModalClear.disabled = isEmpty;
        isEmpty ? btnModalClear.classList.add('btn-disabled') : btnModalClear.classList.remove('btn-disabled');
    }
}

async function openCartModal() {
    const modal = document.getElementById('cart-modal');
    const modalContent = modal ? modal.querySelector('.modal-content') : null;
    if (modalContent) {
        modalContent.style.maxWidth = '740px';
        modalContent.style.width = '95%';
    }
    const alertBox = document.getElementById('cart-alert');
    if (alertBox) alertBox.style.display = 'none';

    initialBookingPurpose = currentBookingPurpose;

    // 1. MỞ MODAL & HIỂN THỊ NỘI DUNG NGAY LẬP TỨC (0ms)
    isLoadingCartExtras = true;
    renderCartModalContent();
    modal.style.display = 'flex';

    // 2. TẢI NGẦM GIẢI ĐẤU & MÃ KHUYẾN MÃI, XONG THÌ CẬP NHẬT LẠI NẾU MODAL VẪN ĐANG MỞ
    const totalAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price), 0);
    try {
        await Promise.all([
            loadUserTournaments(),
            fetchAvailablePromotions(totalAmount)
        ]);
    } finally {
        isLoadingCartExtras = false;
        if (modal.style.display === 'flex') {
            renderCartModalContent();
        }
    }
}

// ======================================================
// MODAL CHỌN MÃ GIẢM GIÁ KIỂU GRAB
// ======================================================
window.openGrabPromoModal = function(targetClusterId = null) {
    const groups = getCustomerCartClusterGroups();
    const clusterIds = Object.keys(groups);
    if (clusterIds.length === 0) return;

    activePromoTargetClusterId = targetClusterId ? String(targetClusterId) : clusterIds[0];
    const targetGroup = groups[activePromoTargetClusterId];
    if (!targetGroup) return;

    let modal = document.getElementById('grab-promo-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'grab-promo-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) modal.style.display = 'none';
        };
        document.body.appendChild(modal);
    }

    const totalCartAmount = selectedSlots.reduce((sum, s) => sum + Number(s.price || 0), 0);
    const clusterAmount = targetGroup.rawTotal;
    const currentlySelected = selectedPromotion || selectedPromotionsByCluster[activePromoTargetClusterId] || null;

    const sortedPromos = [...availablePromotions].sort((a, b) => {
        const evalA = evaluatePromotionForCluster(a, activePromoTargetClusterId);
        const evalB = evaluatePromotionForCluster(b, activePromoTargetClusterId);
        if (evalA.isEligible !== evalB.isEligible) return evalB.isEligible ? 1 : -1;
        return evalB.actualDiscount - evalA.actualDiscount;
    });

    let listHtml = '';
    if (sortedPromos.length === 0) {
        listHtml = `
            <div style="text-align: center; padding: 45px 20px; color: #64748b;">
                <i class="fa-solid fa-ticket-simple" style="font-size: 3rem; color: #cbd5e1; margin-bottom: 12px; display: block;"></i>
                <div style="font-weight: 700; color: #334155; margin-bottom: 4px;">Hiện chưa có mã khuyến mãi khả dụng</div>
                <div style="font-size: 0.85rem;">Hãy quay lại sau để săn các ưu đãi mới từ DN Football nhé!</div>
            </div>
        `;
    } else {
        listHtml = sortedPromos.map(km => {
            const ev = evaluatePromotionForCluster(km, activePromoTargetClusterId);
            const isSelected = currentlySelected && currentlySelected.MaKhuyenMai === km.MaKhuyenMai;

            const valBadge = km.LoaiKhuyenMai === 'PhanTram'
                ? `GIẢM ${Number(km.GiaTri)}%`
                : `GIẢM ${(Number(km.GiaTri) / 1000).toLocaleString('vi-VN')}K`;

            const maxCapStr = (km.LoaiKhuyenMai === 'PhanTram' && Number(km.GiaTriToiDa) > 0)
                ? `Tối đa ${Number(km.GiaTriToiDa).toLocaleString('vi-VN')}đ`
                : 'Giảm trực tiếp';

            const expDate = km.NgayKetThuc ? new Date(km.NgayKetThuc).toLocaleDateString('vi-VN') : '';
            const remainCount = Math.max(0, Number(km.SoLuong) - Number(km.SoLuongDaDung));

            let scopeBadgeHtml = '';
            if (ev.phamVi === 'HE_THONG') {
                scopeBadgeHtml = `<span style="background: #e0f2fe; color: #0369a1; font-size: 0.68rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-left: 6px;"><i class="fa-solid fa-globe"></i> Toàn hệ thống (Xét tổng giỏ)</span>`;
            } else if (ev.phamVi === 'CUM_SAN') {
                scopeBadgeHtml = `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fde68a; font-size: 0.68rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-left: 6px;"><i class="fa-solid fa-building-flag"></i> ${ev.tenCumSan}</span>`;
            } else {
                scopeBadgeHtml = `<span style="background: linear-gradient(135deg, #7c3aed, #6d28d9); color: #fff; font-size: 0.68rem; font-weight: 700; padding: 2px 8px; border-radius: 999px; margin-left: 6px;"><i class="fa-solid fa-gift"></i> Dành riêng cho bạn (Xét tổng giỏ)</span>`;
            }

            const cardStyle = ev.isEligible
                ? `background: #ffffff; border: 2px solid ${isSelected ? '#16a34a' : '#bbf7d0'}; box-shadow: 0 4px 12px rgba(22, 163, 74, 0.1); cursor: pointer;`
                : `background: #f1f5f9; border: 1.5px solid #cbd5e1; opacity: 0.62; filter: grayscale(0.8); cursor: not-allowed;`;

            const leftStubBg = ev.isEligible
                ? 'linear-gradient(135deg, #16a34a 0%, #059669 100%)'
                : 'linear-gradient(135deg, #64748b 0%, #475569 100%)';

            const progressPct = ev.minOrder > 0 ? Math.min(100, Math.round((ev.applicableAmount / ev.minOrder) * 100)) : 100;

            return `
                <div onclick="${ev.isEligible ? `applyGrabPromotion('${km.MaKhuyenMai}', '${activePromoTargetClusterId}')` : ''}" style="display: flex; border-radius: 14px; overflow: hidden; margin-bottom: 12px; transition: all 0.2s; ${cardStyle}">
                    <div style="width: 116px; background: ${leftStubBg}; color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 12px 8px; text-align: center; border-right: 2px dashed rgba(255,255,255,0.6); flex-shrink: 0;">
                        <i class="fa-solid fa-ticket" style="font-size: 1.35rem; margin-bottom: 4px; opacity: 0.9;"></i>
                        <div style="font-weight: 800; font-size: 0.92rem; line-height: 1.2;">${valBadge}</div>
                        <div style="font-size: 0.68rem; opacity: 0.92; margin-top: 3px;">${maxCapStr}</div>
                        <div style="font-family: monospace; font-size: 0.66rem; background: rgba(0,0,0,0.2); padding: 2px 6px; border-radius: 4px; margin-top: 5px;">#${km.MaKhuyenMai}</div>
                    </div>

                    <div style="flex: 1; padding: 12px 14px; display: flex; flex-direction: column; justify-content: space-between; text-align: left;">
                        <div>
                            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin-bottom: 4px;">
                                <strong style="font-size: 0.95rem; color: #0f172a;">${km.TenKhuyenMai}</strong>
                                ${scopeBadgeHtml}
                            </div>
                            ${km.MoTa ? `<div style="font-size: 0.8rem; color: #475569; margin-bottom: 6px;">${km.MoTa}</div>` : ''}
                            <div style="font-size: 0.78rem; color: #64748b; display: flex; flex-wrap: wrap; gap: 8px;">
                                <span>Đơn tối thiểu: <strong>${ev.minOrder.toLocaleString('vi-VN')}đ</strong></span>
                                <span>&bull; Số lượng còn: <strong style="color: #0f172a;">${remainCount}/${km.SoLuong}</strong></span>
                                <span>&bull; HSD: <strong>${expDate}</strong></span>
                            </div>
                        </div>

                        ${ev.isEligible ? `
                            <div style="margin-top: 10px; display: flex; justify-content: space-between; align-items: center; padding-top: 8px; border-top: 1px dashed #e2e8f0; gap: 8px;">
                                <span style="font-size: 0.81rem; color: #16a34a; font-weight: 700;">
                                    <i class="fa-solid fa-circle-check"></i> Đủ điều kiện • Giảm ngay <strong>${ev.actualDiscount.toLocaleString('vi-VN')}đ</strong>
                                </span>
                                <button type="button" style="padding: 6px 14px; border-radius: 999px; border: none; background: ${isSelected ? '#0f172a' : '#16a34a'}; color: #fff; font-size: 0.8rem; font-weight: 700; cursor: pointer; white-space: nowrap;">
                                    ${isSelected ? 'Đang chọn ✓' : 'Áp dụng'}
                                </button>
                            </div>
                        ` : `
                            <div style="margin-top: 10px; padding-top: 8px; border-top: 1px dashed #cbd5e1;">
                                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; gap: 8px;">
                                    <span style="font-size: 0.77rem; color: #dc2626; font-weight: 700; line-height: 1.35;">
                                        <i class="fa-solid fa-lock"></i> ${ev.lockReason}
                                    </span>
                                    <button type="button" disabled style="padding: 4px 10px; border-radius: 999px; border: 1px solid #cbd5e1; background: #e2e8f0; color: #94a3b8; font-size: 0.74rem; font-weight: 700; cursor: not-allowed; white-space: nowrap; flex-shrink: 0;">
                                        Không khả dụng
                                    </button>
                                </div>
                                <div style="width: 100%; height: 5px; background: #cbd5e1; border-radius: 99px; overflow: hidden;">
                                    <div style="width: ${progressPct}%; height: 100%; background: #f59e0b;"></div>
                                </div>
                            </div>
                        `}
                    </div>
                </div>
            `;
        }).join('');
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 630px; width: 94%; padding: 0; border-radius: 18px; overflow: hidden; background: #f8fafc; max-height: 86vh; display: flex; flex-direction: column;">
            <div style="padding: 16px 20px; background: linear-gradient(135deg, #0b5d3b 0%, #16a34a 100%); color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0; font-size: 1.1rem; font-weight: 800;"><i class="fa-solid fa-ticket" style="color: #fde047; margin-right: 8px;"></i>Chọn ưu đãi (${targetGroup.clusterName})</h3>
                    <div style="font-size: 0.8rem; opacity: 0.95; margin-top: 3px;">
                        Tiền cơ sở này: <strong>${clusterAmount.toLocaleString('vi-VN')}đ</strong> &bull; Tổng cả giỏ hàng: <strong>${totalCartAmount.toLocaleString('vi-VN')}đ</strong>
                    </div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.25rem;" onclick="document.getElementById('grab-promo-modal').style.display='none'"></i>
            </div>

            <div style="padding: 16px 18px; overflow-y: auto; flex: 1;">
                ${listHtml}
            </div>

            <div style="padding: 12px 18px; background: #ffffff; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; gap: 14px;">
                <span style="font-size: 0.77rem; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="Mã Toàn hệ thống / Cá nhân sẽ tự động phân bổ giảm giá cho toàn bộ giỏ hàng.">
                    <i class="fa-solid fa-circle-info" style="color: #16a34a; margin-right: 4px;"></i>Mã Toàn hệ thống / Cá nhân tự động phân bổ giảm giá cho cả giỏ hàng.
                </span>
                <button type="button"
                    style="flex-shrink: 0; padding: 8px 22px; border-radius: 10px; border: 1px solid #cbd5e1; background: #f1f5f9; color: #1e293b; font-size: 0.86rem; font-weight: 700; cursor: pointer; transition: all 0.2s ease; white-space: nowrap;"
                    onmouseover="this.style.background='#16a34a'; this.style.color='#ffffff'; this.style.borderColor='#16a34a'; this.style.boxShadow='0 4px 10px rgba(22, 163, 74, 0.25)';"
                    onmouseout="this.style.background='#f1f5f9'; this.style.color='#1e293b'; this.style.borderColor='#cbd5e1'; this.style.boxShadow='none';"
                    onclick="document.getElementById('grab-promo-modal').style.display='none'">
                    Đóng
                </button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.applyGrabPromotion = function(maKhuyenMai, clusterId = null) {
    const targetCId = clusterId || activePromoTargetClusterId;
    if (!targetCId) return;

    const found = availablePromotions.find(p => p.MaKhuyenMai === maKhuyenMai);
    if (!found) return;

    const ev = evaluatePromotionForCluster(found, targetCId);
    if (!ev.isEligible) return;

    const phamVi = getPromoScopeType(found);
    const hasClusterLimit = Boolean(found.ma_cum_san_ap_dung);
    if (phamVi === 'HE_THONG' || (phamVi === 'KHACH_HANG' && !hasClusterLimit)) {
        // Nếu chọn Mã Toàn hệ thống hoặc Cá nhân -> Áp cho toàn bộ giỏ hàng và xóa các mã lẻ cụm sân
        selectedPromotion = found;
        selectedPromotionsByCluster = {};
    } else {
        // Nếu chọn Mã riêng của Cụm sân -> Bỏ mã chung toàn giỏ (nếu đang chọn) và gắn vào đúng Cụm sân này
        selectedPromotion = null;
        selectedPromotionsByCluster[String(targetCId)] = found;
    }

    const promoModal = document.getElementById('grab-promo-modal');
    if (promoModal) promoModal.style.display = 'none';

    renderCartModalContent();
};

window.removeSelectedPromo = function(clusterId = null) {
    if (selectedPromotion) {
        selectedPromotion = null;
    } else if (clusterId) {
        delete selectedPromotionsByCluster[String(clusterId)];
    } else {
        selectedPromotionsByCluster = {};
    }
    renderCartModalContent();
};

let pendingBookingPurpose = null;
let pendingSelectElement = null;

function handlePurposeChange(selectElement) {
    if (selectedSlots.length > 0) {
        pendingBookingPurpose = selectElement.value;
        pendingSelectElement = selectElement;
        document.getElementById('purpose-confirm-modal').style.display = 'flex';
    } else {
        currentBookingPurpose = selectElement.value;
        sessionStorage.setItem('dn_football_booking_purpose', currentBookingPurpose); 
        updateCartTotal();
        syncCustomerPitchDatesWithPurpose();
    }
}

function confirmPurposeChange() {
    document.getElementById('purpose-confirm-modal').style.display = 'none';
    if (pendingBookingPurpose !== null) {
        currentBookingPurpose = pendingBookingPurpose;
        initialBookingPurpose = currentBookingPurpose;
        sessionStorage.setItem('dn_football_booking_purpose', currentBookingPurpose); 
        clearAllSlots(); 

        if (currentClusterId !== null && currentPitchId !== null) {
            renderSchedule(currentClusterId, currentClusterName, currentPitchId, currentPitchName, currentLoaiSanId, currentPitchType);
        } else {
            syncCustomerPitchDatesWithPurpose();
        }
    }
    pendingBookingPurpose = null;
    pendingSelectElement = null;
}

function cancelPurposeChange() {
    document.getElementById('purpose-confirm-modal').style.display = 'none';
    if (pendingSelectElement) {
        pendingSelectElement.value = currentBookingPurpose;
    }
    pendingBookingPurpose = null;
    pendingSelectElement = null;
}

function updateCartTotal() {
    const breakdown = calculateCartClustersBreakdown();
    const depositRate = (currentBookingPurpose !== 'normal') ? 0.5 : 0.3;
    const isFullPay = (currentPaymentMode === 'toan_bo');
    const payNowAmount = isFullPay ? breakdown.totalInvoice : (breakdown.totalRawAmount * depositRate);

    const payLabelEl = document.getElementById('cart-pay-now-label');
    if (payLabelEl) {
        payLabelEl.innerHTML = isFullPay
            ? `Thanh toán ngay (<span style="color:#2563eb;">100% Hóa đơn</span>):`
            : `Tiền cần cọc ngay (<span id="cart-deposit-rate-label">${depositRate * 100}%</span> giá sân):`;
    }

    const depositEl = document.getElementById('cart-deposit-amount');
    if (depositEl) {
        depositEl.innerText = payNowAmount.toLocaleString('vi-VN') + 'đ';
        depositEl.style.color = isFullPay ? '#2563eb' : 'var(--primary)';
    }

    const vatEl = document.getElementById('cart-vat-amount');
    if (vatEl) vatEl.innerText = breakdown.totalVAT.toLocaleString('vi-VN') + 'đ';

    const invTotalEl = document.getElementById('cart-invoice-total');
    if (invTotalEl) invTotalEl.innerText = breakdown.totalInvoice.toLocaleString('vi-VN') + 'đ';

    const discRowEl = document.getElementById('cart-discount-row');
    const discAmtEl = document.getElementById('cart-discount-amount');
    if (discRowEl && discAmtEl) {
        if (breakdown.totalDiscount > 0) {
            discRowEl.style.display = 'flex';
            discAmtEl.innerText = '-' + breakdown.totalDiscount.toLocaleString('vi-VN') + 'đ';
        } else {
            discRowEl.style.display = 'none';
        }
    }
}

function closeCartModal() {
    document.getElementById('cart-modal').style.display = 'none';

    const alertBox = document.getElementById('cart-alert');
    if (alertBox) alertBox.style.display = 'none';

    const purposeSelect = document.getElementById('booking-purpose');
    if (purposeSelect) {
        currentBookingPurpose = purposeSelect.value;
        sessionStorage.setItem('dn_football_booking_purpose', currentBookingPurpose);
    }

    const isPurposeChanged = (currentBookingPurpose !== initialBookingPurpose);

    if (currentClusterId !== null && currentPitchId !== null) {
        let needReRender = isPurposeChanged;

        if (currentBookingPurpose !== 'normal') {
            const tour = userActiveTournaments.find(t => (t.MaGiaiDau || t.ID) == currentBookingPurpose);
            if (!tour || (tour.ID_CumSan != currentClusterId && tour.id_cum_san != currentClusterId && tour.MaCumSan != currentClusterId)) {
                currentBookingPurpose = 'normal';
                sessionStorage.setItem('dn_football_booking_purpose', 'normal');
                selectedSlots = [];
                saveToSession();
                needReRender = true;
            }
        }

        if (needReRender) {
            renderSchedule(currentClusterId, currentClusterName, currentPitchId, currentPitchName, currentLoaiSanId, currentPitchType);
        }
    } else if (currentClusterId !== null && currentPitchId === null && isPurposeChanged) {
        syncCustomerPitchDatesWithPurpose();
    }
}

function removeSlotByIndex(index) {
    const removedSlot = selectedSlots[index];
    if (!removedSlot) return;

    selectedSlots.splice(index, 1);
    updateSlotUI(removedSlot, false);
    saveToSession();
    renderCartModalContent();
}

function clearAllSlots() {
    const slotsToRemove = [...selectedSlots];
    selectedSlots = [];
    selectedPromotion = null;
    selectedPromotionsByCluster = {};
    currentPaymentMode = 'coc';

    slotsToRemove.forEach(slot => {
        updateSlotUI(slot, false);
    });

    saveToSession();

    const cartModal = document.getElementById('cart-modal');
    if (cartModal) cartModal.style.display = 'none';

    const alertBox = document.getElementById('cart-alert');
    if (alertBox) alertBox.style.display = 'none';
}

function showCustomerBookingModal(title, message, isSuccess = true, actionType = null, maHoaDon = null, maHoaDons = [], isFullPaid = false) {
    let modal = document.getElementById('customer-booking-result-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'customer-booking-result-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 100000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCustomerBookingModal();
        };
        document.body.appendChild(modal);
    }

    const invoiceList = (Array.isArray(maHoaDons) && maHoaDons.length > 0)
        ? maHoaDons
        : (maHoaDon ? [maHoaDon] : []);

    const modalBg = isSuccess
        ? 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 100%)'
        : 'linear-gradient(180deg, #fff1f2 0%, #ffe4e6 100%)';
    const modalBorder = isSuccess ? '1.5px solid #bbf7d0' : '1.5px solid #fda4af';
    const titleColor = isSuccess ? '#065f46' : '#9f1239';
    const msgBg = isSuccess ? '#ecfdf5' : 'rgba(255, 255, 255, 0.75)';
    const msgBorder = isSuccess ? '1px solid #a7f3d0' : '1px dashed #fda4af';
    const msgColor = isSuccess ? '#047857' : '#881337';

    const iconHtml = isSuccess
        ? '<div style="width: 72px; height: 72px; border-radius: 50%; background: #d1fae5; color: #059669; border: 3px solid #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 2.3rem; margin-bottom: 14px; box-shadow: 0 6px 16px rgba(16, 185, 129, 0.22);"><i class="fa-solid fa-check"></i></div>'
        : '<div style="width: 72px; height: 72px; border-radius: 50%; background: #fecdd3; color: #e11d48; border: 3px solid #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 2.3rem; margin-bottom: 14px; box-shadow: 0 6px 16px rgba(225, 29, 72, 0.2);"><i class="fa-solid fa-xmark"></i></div>';

    let actionButtonsHtml = '';
    if (isSuccess) {
        actionButtonsHtml = `
            <button type="button" class="btn-outline" style="flex: 1; padding: 11px 12px; border-radius: 10px; font-weight: 600; background: #fff; border-color: #cbd5e1; color: #475569;" onclick="closeCustomerBookingModal()">Đóng</button>
            <button type="button" class="btn-primary" style="flex: 1.3; padding: 11px 12px; border-radius: 10px; font-weight: 700; background: #10b981; border-color: #10b981; white-space: nowrap;" onclick="closeCustomerBookingModal(); renderMyBookings();">
                <i class="fa-solid fa-ticket" style="margin-right: 5px;"></i> Xem lịch sử & vé
            </button>
        `;
    } else if (actionType === 'topup') {
        actionButtonsHtml = `
            <button type="button" class="btn-outline" style="flex: 1; padding: 11px 16px; border-radius: 10px; font-weight: 600; background: #ffffff; border: 1px solid #fda4af; color: #be123c;" onclick="closeCustomerBookingModal()">Đóng</button>
            <button type="button" class="btn-primary" style="flex: 1; padding: 11px 16px; border-radius: 10px; font-weight: 600; background: #2563eb; border-color: #2563eb;" onclick="closeCustomerBookingModal(); closeCartModal(); openDepositModal();">
                <i class="fa-solid fa-wallet" style="margin-right: 6px;"></i> Nạp tiền ngay
            </button>
        `;
    } else {
        actionButtonsHtml = `
            <button type="button" class="btn-primary" style="width: 100%; padding: 11px 24px; border-radius: 10px; font-weight: 600; background: #e11d48; border-color: #e11d48;" onclick="closeCustomerBookingModal()">Đã hiểu</button>
        `;
    }

    const invoiceNoteHtml = (isSuccess && invoiceList.length > 0)
        ? `<div style="margin-top:8px; color:#0f172a; font-weight:600;">${
            isFullPaid
                ? `Hóa đơn dịch vụ đặt sân (#${invoiceList.join(', #')}) đã thanh toán đủ 100% và Vé điện tử QR đã được gửi về Email của bạn.`
                : `Phiếu xác nhận đặt cọc (#${invoiceList.join(', #')}) và Vé điện tử QR đã được gửi về Email của bạn.`
        }</div>`
        : '';

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 500px; width: 94%; text-align: center; padding: 28px 24px; border-radius: 18px; background: ${modalBg}; border: ${modalBorder}; box-shadow: 0 20px 40px rgba(15, 23, 42, 0.25);">
            ${iconHtml}
            <h3 style="margin: 0 0 12px 0; font-size: 1.4rem; font-weight: 800; color: ${titleColor};">${title}</h3>
            <div style="background: ${msgBg}; border: ${msgBorder}; color: ${msgColor}; padding: 12px 16px; border-radius: 12px; margin: 0 0 22px 0; line-height: 1.6; font-size: 0.94rem; font-weight: 500;">
                ${message}
                ${invoiceNoteHtml}
            </div>
            <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
                ${actionButtonsHtml}
            </div>
        </div>
    `;

    modal.style.display = 'flex';
}

function closeCustomerBookingModal() {
    const modal = document.getElementById('customer-booking-result-modal');
    if (modal) modal.style.display = 'none';
}

function showCartAlert(message, isSuccess) {
    const isLowBalance = message && (message.toLowerCase().includes('số dư') || message.toLowerCase().includes('không đủ'));
    showCustomerBookingModal(
        isSuccess ? 'Đặt sân thành công!' : 'Đặt sân không thành công',
        message,
        isSuccess,
        (!isSuccess && isLowBalance) ? 'topup' : null
    );
}

async function checkoutBooking() {
    const btnFloating = document.querySelector('.cart-actions .btn-primary');
    const btnModal = document.querySelector('#cart-modal .btn-primary');
    if (btnFloating) { btnFloating.disabled = true; btnFloating.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...'; }
    if (btnModal) { btnModal.disabled = true; btnModal.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...'; }

    const alertBox = document.getElementById('cart-alert');
    if (alertBox) alertBox.style.display = 'none';

    try {
        const uniqueClusterIds = [...new Set(selectedSlots.map(s => s.clusterId))];

        for (let cId of uniqueClusterIds) {
            const clusterRes = await fetch(`${API_BASE_URL}/cum-san/${cId}`);
            const clusterData = await clusterRes.json();
            
            if (!clusterData.success || clusterData.data.TrangThai === 'BaoTri') {
                const clusterName = selectedSlots.find(s => s.clusterId === cId).clusterName;
                selectedSlots = selectedSlots.filter(s => s.clusterId !== cId);
                saveToSession();
                
                if (selectedSlots.length > 0) openCartModal();
                else closeCartModal();
                
                document.querySelectorAll('.schedule-table .slot.selected').forEach(el => {
                    const slotId = el.getAttribute('data-slot-id');
                    if (!selectedSlots.some(s => s.id === slotId)) {
                        el.classList.remove('selected');
                        el.innerHTML = CUSTOMER_SLOT_LABELS.available;
                    }
                });

                showCustomerBookingModal(
                    'Cụm sân tạm ngưng',
                    `Cụm sân <strong>"${clusterName}"</strong> hiện đang bảo trì hoặc ngừng hoạt động. Hệ thống đã tự động gỡ khỏi giỏ hàng của bạn!`,
                    false
                );
                return;
            }

            const pitchRes = await fetch(`${API_BASE_URL}/san-bong?cum_san_id=${cId}`);
            const pitchData = await pitchRes.json();
            
            const pitchesInCluster = selectedSlots.filter(s => s.clusterId === cId).map(s => s.pitchId);
            for (let pId of pitchesInCluster) {
                const pitchInfo = pitchData.data.find(p => (p.MaSanBong || p.ID) == pId);
                
                if (!pitchInfo || pitchInfo.TrangThai === 'BaoTri') {
                    const pitchName = pitchInfo ? pitchInfo.TenSan : 'không xác định';
                    selectedSlots = selectedSlots.filter(s => s.pitchId !== pId);
                    saveToSession();
                    
                    if (selectedSlots.length > 0) openCartModal();
                    else closeCartModal();
                    
                    document.querySelectorAll('.schedule-table .slot.selected').forEach(el => {
                        const slotId = el.getAttribute('data-slot-id');
                        if (!selectedSlots.some(s => s.id === slotId)) {
                            el.classList.remove('selected');
                            el.innerHTML = CUSTOMER_SLOT_LABELS.available;
                        }
                    });

                    showCustomerBookingModal(
                        'Sân đang bảo trì',
                        `Sân <strong>"${pitchName}"</strong> vừa chuyển sang trạng thái bảo trì đột xuất. Hệ thống đã tự động gỡ khỏi giỏ hàng!`,
                        false
                    );
                    return;
                }
            }

            const gtRes = await fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${cId}`);
            const kgRes = await fetch(`${API_BASE_URL}/khung-gio`);
            const giaTienData = await gtRes.json();
            const allKhungGio = await kgRes.json();
            
            const prices = giaTienData.data || [];
            const khGioList = allKhungGio.data || [];

            for (let pId of pitchesInCluster) {
                const pitchInfo = pitchData.data.find(p => (p.MaSanBong || p.ID) == pId);
                if (!pitchInfo) continue;

                const slotsOfThisPitch = selectedSlots.filter(s => s.pitchId == pId);
                for (let slot of slotsOfThisPitch) {
                    const kgMatch = khGioList.find(kg => `${kg.GioBatDau.substring(0,5)} - ${kg.GioKetThuc.substring(0,5)}` === slot.time);
                    
                    let isSlotValid = false;
                    if (kgMatch) {
                        const priceExists = prices.find(p => (p.MaLoaiSan || p.ID_LoaiSan) == (pitchInfo.MaLoaiSan || pitchInfo.ID_LoaiSan) && (p.MaKhungGio || p.ID_KhungGio) == (kgMatch.MaKhungGio || kgMatch.ID));
                        if (priceExists && priceExists.SoTien > 0) {
                            const moCua = clusterData.data.GioMoCua.substring(0, 5);
                            const dongCua = clusterData.data.GioDongCua.substring(0, 5);
                            const start = kgMatch.GioBatDau.substring(0, 5);
                            const end = kgMatch.GioKetThuc.substring(0, 5);
                            
                            if (isTimeSlotWithinOperatingHours(start, end, moCua, dongCua)) {
                                isSlotValid = true;
                            }
                        }
                    }

                    if (!isSlotValid) {
                        selectedSlots = selectedSlots.filter(s => s.id !== slot.id);
                        saveToSession();
                        
                        if (selectedSlots.length > 0) openCartModal(); 
                        else closeCartModal();

                        showCustomerBookingModal(
                            'Khung giờ ngừng hoạt động',
                            `Khung giờ <strong>${slot.time}</strong> của sân <strong>"${pitchInfo.TenSan}"</strong> hiện đang đóng hoặc ngừng kinh doanh. Hệ thống đã tự động gỡ khỏi giỏ!`,
                            false
                        );
                        return;
                    }
                }
            }
        }

        // Nếu khách chọn 1 mã Toàn hệ thống / Cá nhân (selectedPromotion) -> gửi qua ma_khuyen_mai
        // Nếu khách chọn các mã riêng theo từng Cụm sân -> gửi qua khuyen_mai_theo_cum
        const khuyenMaiTheoCumPayload = {};
        if (!selectedPromotion) {
            for (const [cId, promoObj] of Object.entries(selectedPromotionsByCluster)) {
                if (promoObj && promoObj.MaKhuyenMai) {
                    khuyenMaiTheoCumPayload[cId] = promoObj.MaKhuyenMai;
                }
            }
        }

        const payload = {
            slots: selectedSlots,
            purpose: currentBookingPurpose,
            loai_thanh_toan: currentPaymentMode,
            ma_khuyen_mai: selectedPromotion ? selectedPromotion.MaKhuyenMai : null,
            khuyen_mai_theo_cum: khuyenMaiTheoCumPayload
        };

        const response = await fetch(`${API_BASE_URL}/dat-san`, {
            method: 'POST',
            headers: { 
                'Accept': 'application/json', 
                'Content-Type': 'application/json',
                'X-Socket-ID': window.Echo ? window.Echo.socketId() : ''
            },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (data.success) {
            const bookedSlots = [...selectedSlots];
            const totalSlotsCount = bookedSlots.length;
            const isFullPaid = Boolean(data.da_thanh_toan_du || currentPaymentMode === 'toan_bo');

            syncUserWallet();

            if (currentBookingPurpose !== 'normal') {
                currentBookingPurpose = 'normal';
                sessionStorage.setItem('dn_football_booking_purpose', 'normal');
            }

            bookedSlots.forEach(slot => markSlotAsBooked(slot));

            selectedSlots = [];
            selectedPromotion = null;
            selectedPromotionsByCluster = {};
            currentPaymentMode = 'coc';
            saveToSession();

            const cartModal = document.getElementById('cart-modal');
            if (cartModal) cartModal.style.display = 'none';

            showCustomerBookingModal(
                'Đặt sân thành công!',
                data.message || `Bạn đã đặt thành công <strong>${totalSlotsCount} khung giờ</strong>.`,
                true,
                null,
                data.ma_hoa_don || null,
                data.ma_hoa_dons || [],
                isFullPaid
            );
        } else {
            if (data.failed_slot_ids && data.failed_slot_ids.length > 0) {
                selectedSlots = selectedSlots.filter(s => !data.failed_slot_ids.includes(s.id));
                saveToSession();

                if (selectedSlots.length > 0) {
                    openCartModal();
                } else {
                    closeCartModal();
                }
            } else {
                closeCartModal();
            }

            const errMsg = data.message || 'Không thể hoàn tất đặt sân. Vui lòng kiểm tra lại!';
            const isLowBalance = errMsg.toLowerCase().includes('số dư') || errMsg.toLowerCase().includes('không đủ');

            showCustomerBookingModal(
                'Đặt sân thất bại!',
                errMsg,
                false,
                isLowBalance ? 'topup' : null
            );
        }
        
    } catch (error) {
        console.error('Lỗi xác thực:', error);
        closeCartModal();
        showCustomerBookingModal(
            'Lỗi kết nối',
            'Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng và thử lại!',
            false
        );
    } finally {
        if (btnFloating) { btnFloating.disabled = false; btnFloating.innerHTML = 'Tiến hành đặt sân'; }
        if (btnModal) { btnModal.disabled = false; btnModal.innerHTML = 'Thanh toán ngay'; }
    }
}

async function renderClusters() {
    updateActiveNav('renderClusters');

    currentClusterId = null; currentPitchName = null; currentPitchId = null;
    resetCustomerPitchFilterStateHard();

    // Chỉ hiện spinner nếu chưa có dữ liệu cụm sân nào trong RAM
    if (allActiveClusters.length === 0) {
        appContent.innerHTML = `<div style="text-align:center; padding: 60px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i><p style="margin-top: 12px; color: var(--text-muted); font-weight: 500;">Đang tải danh sách cụm sân...</p></div>`;
    }

    try {
        const response = await fetch(`${API_BASE_URL}/cum-san`);
        const res = await response.json();

        // 1. Lọc ra các cụm sân đang hoạt động (không bảo trì) và tính toán đánh giá trung bình
        allActiveClusters = (res.data || []).filter(c => c.TrangThai !== 'BaoTri').map(c => ({
            ...c,
            avg_rating: c.trung_binh_sao ? Number(c.trung_binh_sao) : 0,
            total_reviews: Number(c.danh_gias_count || 0)
        }));

        // 2. Trích xuất danh sách Phường tự động từ dữ liệu cụm sân
        const uniquePhuongs = [];
        const phuongMap = new Set();
        allActiveClusters.forEach(c => {
            if (c.ID_Phuong && c.phuong && !phuongMap.has(c.ID_Phuong)) {
                phuongMap.add(c.ID_Phuong);
                uniquePhuongs.push({ id: c.ID_Phuong, name: c.phuong.TenPhuong });
            }
        });

        // 3. Render Giao diện
        let html = `
            <div class="page-header" style="background: linear-gradient(135deg, #0b5d3b 0%, #15803d 100%); padding: 28px 32px; border-radius: 18px; color: white; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 20px; box-shadow: 0 10px 25px rgba(11, 93, 59, 0.18); margin-bottom: 24px;">
                <div>
                    <div style="display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; background: rgba(255,255,255,0.15); padding: 5px 12px; border-radius: 999px; margin-bottom: 10px; backdrop-filter: blur(4px);">
                        <i class="fa-solid fa-location-dot" style="color: #fde047;"></i> Khu vực Đà Nẵng &bull; Hệ thống sân trực tuyến
                    </div>
                    <h1 class="page-title" style="color: #ffffff; font-size: 1.85rem; margin-bottom: 6px;">Chọn cụm sân thi đấu</h1>
                    <p class="page-subtitle" style="color: rgba(255,255,255,0.88); font-size: 0.95rem;">Tra cứu lịch trống theo thời gian thực, đặt giữ sân nhanh chóng và nhận vé điện tử ngay.</p>
                </div>
                <div style="display: flex; gap: 14px; background: rgba(0,0,0,0.18); padding: 14px 20px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.12);">
                    <div style="text-align: center; padding-right: 14px; border-right: 1px solid rgba(255,255,255,0.15);">
                        <div style="font-size: 1.4rem; font-weight: 800; color: #fde047;">${allActiveClusters.length}</div>
                        <div style="font-size: 0.76rem; color: rgba(255,255,255,0.85);">Cơ sở hoạt động</div>
                    </div>
                    <div style="text-align: center;">
                        <div style="font-size: 1.4rem; font-weight: 800; color: #4ade80;">24/7</div>
                        <div style="font-size: 0.76rem; color: rgba(255,255,255,0.85);">Đặt lịch tự động</div>
                    </div>
                </div>
            </div>

            <div style="display: flex; gap: 14px; margin-bottom: 26px; flex-wrap: wrap; background: #fff; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border); box-shadow: var(--shadow-sm); align-items: center;">
                <div style="flex: 1; min-width: 260px; position: relative;">
                    <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: #64748b;"></i>
                    <input type="text" id="search-cluster" class="form-control" placeholder="Tìm theo tên cụm sân hoặc tên đường..." style="padding-left: 42px; height: 44px; background: #f8fafc; border-color: #e2e8f0;" oninput="filterClusters()">
                </div>
                <div style="min-width: 230px; position: relative;">
                    <select id="filter-phuong" class="form-control" style="height: 44px; background: #f8fafc; border-color: #e2e8f0; font-weight: 600; color: #334155; cursor: pointer;" onchange="filterClusters()">
                        <option value="">Tất cả khu vực (Phường/Xã)</option>
                        ${uniquePhuongs.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
                    </select>
                </div>
            </div>

            <div class="cluster-grid" id="cluster-grid-container"></div>
        `;
        
        appContent.innerHTML = html;
        filterClusters();

    } catch (error) {
        appContent.innerHTML = `<div style="text-align:center; color:red; padding: 40px;">Lỗi tải dữ liệu máy chủ!</div>`;
    }
}

// Hàm xử lý logic Tìm kiếm và Lọc theo phường
function filterClusters() {
    const searchInput = document.getElementById('search-cluster');
    const phuongSelect = document.getElementById('filter-phuong');
    const gridContainer = document.getElementById('cluster-grid-container');

    if (!searchInput || !phuongSelect || !gridContainer) return;

    const searchTerm = searchInput.value.toLowerCase().trim();
    const selectedPhuongId = phuongSelect.value;

    const filtered = allActiveClusters.filter(cluster => {
        const textMatch = cluster.TenCumSan.toLowerCase().includes(searchTerm) || 
                          cluster.DiaChi.toLowerCase().includes(searchTerm);
        const phuongMatch = selectedPhuongId === "" || String(cluster.ID_Phuong) === String(selectedPhuongId);
        return textMatch && phuongMatch;
    });

    if (filtered.length === 0) {
        gridContainer.innerHTML = `
            <div style="grid-column: 1/-1; text-align:center; padding: 50px 20px; color: var(--text-muted); background: #fff; border-radius: 16px; border: 1px dashed #cbd5e1;">
                <i class="fa-solid fa-magnifying-glass-location" style="font-size: 2.5rem; color: #cbd5e1; margin-bottom: 12px; display: block;"></i>
                <div style="font-weight: 600; color: #334155; margin-bottom: 4px;">Không tìm thấy cụm sân phù hợp</div>
                <div style="font-size: 0.88rem;">Vui lòng thử lại với từ khóa hoặc khu vực khác.</div>
            </div>`;
        return;
    }

    let gridHtml = '';
    filtered.forEach(cluster => {
        const imgUrl = cluster.HinhAnh ? `http://127.0.0.1:8000${cluster.HinhAnh}` : 'https://images.unsplash.com/photo-1579952363873-27f3bade9f55?q=80&w=600&auto=format&fit=crop';
        const tenPhuong = cluster.phuong?.TenPhuong || 'Đà Nẵng';
        const avgStar = cluster.total_reviews > 0 ? Number(cluster.avg_rating).toFixed(1) : '0.0';
        const reviewText = `(${cluster.total_reviews} đánh giá)`;

        gridHtml += `
            <div class="cluster-card" onclick="renderPitches('${cluster.ID}', '${cluster.TenCumSan.replace(/'/g, "\\'")}', '${cluster.DiaChi.replace(/'/g, "\\'")}', '${cluster.GioMoCua}', '${cluster.GioDongCua}')">
                <div class="cluster-img-box">
                    <img src="${imgUrl}" alt="${cluster.TenCumSan}" class="cluster-img">
                    <span class="cluster-ward-tag"><i class="fa-solid fa-location-dot" style="margin-right: 5px; color: #4ade80;"></i>${tenPhuong}</span>
                </div>
                <div class="cluster-info">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 6px;">
                        <div class="cluster-name" style="margin-bottom: 0;">${cluster.TenCumSan}</div>
                        <button type="button" onclick="event.stopPropagation(); openClusterReviewsModal('${cluster.ID}', '${cluster.TenCumSan.replace(/'/g, "\\'")}')" style="background: #fffbeb; border: 1px solid #fde68a; color: #b45309; padding: 3px 8px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;" title="Nhấn để xem các đánh giá">
                            <i class="fa-solid fa-star" style="color: #f59e0b;"></i> ${avgStar} <span style="font-weight: 500; color: #92400e;">${reviewText}</span>
                        </button>
                    </div>
                    <div class="cluster-address">
                        <i class="fa-solid fa-map-pin" style="color: #16a34a;"></i>
                        <span>${cluster.DiaChi}${cluster.phuong ? ', ' + cluster.phuong.TenPhuong : ''}</span>
                    </div>
                    <div class="cluster-footer">
                        <div class="cluster-meta">
                            <i class="fa-regular fa-clock" style="color: var(--primary);"></i> ${cluster.GioMoCua.substring(0,5)} - ${cluster.GioDongCua.substring(0,5)}
                        </div>
                        <span style="font-size: 0.88rem; font-weight: 700; color: var(--primary); display: inline-flex; align-items: center; gap: 5px;">
                            Chọn sân <i class="fa-solid fa-arrow-right" style="font-size: 0.8rem;"></i>
                        </span>
                    </div>
                </div>
            </div>
        `;
    });
    
    gridContainer.innerHTML = gridHtml;
}

// ======================================================
// BỘ LỌC SÂN CON THEO LOẠI SÂN, NHIỀU NGÀY & KHUNG GIỜ (KHÁCH HÀNG)
// ======================================================
let customerPitchFilterState = {
    clusterId: null,
    clusterName: '',
    clusterAddress: '',
    gioMo: '06:00',
    gioDong: '22:00',
    pitches: [],
    khungGios: [],
    giaTiens: [],
    bookedMap: {},
    dateOptions: [],
    selectedLoaiSanId: 'All',
    selectedDates: [],        // Mảng nhiều ngày (rỗng = kiểm tra trên tất cả các ngày)
    selectedKhungGioIds: [],
    timeSearch: ''
};

function resetCustomerPitchFilterStateHard() {
    customerPitchFilterState.clusterId = null;
    customerPitchFilterState.selectedLoaiSanId = 'All';
    customerPitchFilterState.selectedDates = [];
    customerPitchFilterState.selectedKhungGioIds = [];
    customerPitchFilterState.timeSearch = '';
}

function buildCustomerPitchDateOptions() {
    const options = [];
    const pad = n => (n < 10 ? '0' + n : n);
    const dayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const today = new Date();
    const todayYmd = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

    if (currentBookingPurpose !== 'normal') {
        const tour = userActiveTournaments.find(t => String(t.MaGiaiDau || t.ID) === String(currentBookingPurpose));
        if (tour && tour.NgayBatDau && tour.NgayKetThuc) {
            const dStart = new Date(tour.NgayBatDau);
            const dEnd = new Date(tour.NgayKetThuc);
            for (let d = new Date(dStart); d <= dEnd; d.setDate(d.getDate() + 1)) {
                const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                if (ymd < todayYmd) continue;
                options.push({
                    ymd,
                    short: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
                    full: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
                    label: ymd === todayYmd ? 'Hôm nay' : dayNames[d.getDay()]
                });
            }
        }
    }

    if (options.length === 0) {
        for (let i = 0; i < 7; i++) {
            const d = new Date(today);
            d.setDate(today.getDate() + i);
            const ymd = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
            options.push({
                ymd,
                short: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
                full: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
                label: i === 0 ? 'Hôm nay' : (i === 1 ? 'Ngày mai' : dayNames[d.getDay()])
            });
        }
    }
    return options;
}

function syncCustomerPitchDatesWithPurpose() {
    // Chỉ chạy khi đang đứng ở giao diện danh sách sân con
    if (currentClusterId === null || currentPitchId !== null) return;
    if (!document.getElementById('customer-pitch-filter-sidebar')) return;

    const newDateOptions = buildCustomerPitchDateOptions();
    const validYmds = new Set(newDateOptions.map(d => d.ymd));

    customerPitchFilterState.dateOptions = newDateOptions;
    // Giữ lại các ngày đã chọn nếu vẫn nằm trong danh sách ngày mới, ngược lại tự bỏ chọn
    customerPitchFilterState.selectedDates = customerPitchFilterState.selectedDates.filter(d => validYmds.has(d));

    // Chỉ vẽ lại Sidebar bộ lọc và Danh sách sân con (không load lại toàn trang)
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
}

async function fetchCustomerClusterBookedMap(clusterId) {
    const cacheBuster = Date.now();
    try {
        const r = await fetch(`${API_BASE_URL}/dat-san/da-dat?cum_san_id=${clusterId}&_t=${cacheBuster}`);
        const list = (await r.json()).data || [];
        const map = {};
        list.forEach(item => {
            const pId = String(item.MaSanBong);
            if (!map[pId]) map[pId] = [];
            map[pId].push(item);
        });
        return map;
    } catch (err) {
        return {};
    }
}

async function renderPitches(clusterId, clusterName, clusterAddress, gioMo, gioDong) {
    if (clusterId) currentClusterId = clusterId;
    if (clusterName) currentClusterName = clusterName;
    if (clusterAddress !== undefined && clusterAddress !== '') currentClusterAddress = clusterAddress;
    if (gioMo !== undefined) currentClusterGioMo = gioMo;
    if (gioDong !== undefined) currentClusterGioDong = gioDong;

    currentPitchId = null;
    currentPitchName = null;
    currentLoaiSanId = null;
    currentPitchType = null;

    const isSameCluster = customerPitchFilterState.clusterId !== null && String(customerPitchFilterState.clusterId) === String(clusterId);

    appContent.innerHTML = `<div style="text-align:center; padding: 60px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i><p style="margin-top: 12px; color: var(--text-muted);">Đang tải danh sách sân con và lịch trống...</p></div>`;

    try {
        const [sbRes, gtRes, kgData, bookedMap] = await Promise.all([
            fetch(`${API_BASE_URL}/san-bong?cum_san_id=${clusterId}`).then(r => r.json()),
            fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${clusterId}`).then(r => r.json()),
            cachedKhungGios
                ? Promise.resolve(cachedKhungGios)
                : fetch(`${API_BASE_URL}/khung-gio`).then(r => r.json()).then(j => { cachedKhungGios = j.data || []; return cachedKhungGios; }),
            fetchCustomerClusterBookedMap(clusterId),
            currentBookingPurpose !== 'normal' ? loadUserTournaments() : Promise.resolve()
        ]);

        if (currentBookingPurpose !== 'normal') {
            const tour = userActiveTournaments.find(t => (t.MaGiaiDau || t.ID) == currentBookingPurpose);
            if (!tour || (tour.ID_CumSan != clusterId && tour.id_cum_san != clusterId && tour.MaCumSan != clusterId)) {
                currentBookingPurpose = 'normal';
                sessionStorage.setItem('dn_football_booking_purpose', 'normal');
                selectedSlots = [];
                saveToSession();
            }
        }

        const activePitches = (sbRes.data || []).filter(sb => sb.TrangThai === 'HoatDong');
        const giaTiens = gtRes.data || [];
        const khungGios = kgData || [];
        const dateOptions = buildCustomerPitchDateOptions();
        const validYmds = new Set(dateOptions.map(d => d.ymd));

        customerPitchFilterState = {
            clusterId: String(clusterId),
            clusterName: clusterName || currentClusterName || '',
            clusterAddress: clusterAddress || currentClusterAddress || '',
            gioMo: (gioMo || currentClusterGioMo || '06:00').substring(0, 5),
            gioDong: (gioDong || currentClusterGioDong || '22:00').substring(0, 5),
            pitches: activePitches,
            khungGios,
            giaTiens,
            bookedMap,
            dateOptions,
            selectedLoaiSanId: isSameCluster ? customerPitchFilterState.selectedLoaiSanId : 'All',
            selectedDates: isSameCluster ? customerPitchFilterState.selectedDates.filter(d => validYmds.has(d)) : [],
            selectedKhungGioIds: isSameCluster ? [...customerPitchFilterState.selectedKhungGioIds] : [],
            timeSearch: isSameCluster ? customerPitchFilterState.timeSearch : ''
        };

        renderCustomerPitchesLayout();
    } catch (e) {
        console.error(e);
        appContent.innerHTML = `<div style="text-align:center; color:red; padding: 40px;">Lỗi tải danh sách sân con!</div>`;
    }
}

function renderCustomerPitchesLayout() {
    const st = customerPitchFilterState;
    const html = `
        <div class="customer-breadcrumb">
            <div class="back-btn" style="cursor: pointer; user-select: none;" onclick="renderClusters()">
                <i class="fa-solid fa-arrow-left"></i> Danh sách cụm sân
            </div>
            <div class="breadcrumb-path">
                <span class="bc-link" onclick="renderClusters()">Cụm sân</span>
                <span>/</span>
                <span class="bc-current">${st.clusterName}</span>
            </div>
        </div>

        <div class="cluster-detail-header" style="margin-bottom: 22px;">
            <div>
                <div class="cluster-detail-label"><i class="fa-solid fa-circle-check"></i> Cơ sở đang chọn</div>
                <h1 class="cluster-detail-title">${st.clusterName}</h1>
                <div class="cluster-detail-info">
                    <span><i class="fa-solid fa-location-dot"></i> Địa chỉ: <strong style="color: var(--text-dark);">${st.clusterAddress}</strong></span>
                    <span><i class="fa-regular fa-clock"></i> Giờ mở cửa: <strong style="color: var(--text-dark);">${st.gioMo} - ${st.gioDong}</strong></span>
                </div>
            </div>
            <div class="context-summary-box">
                <div style="font-size: 0.76rem; font-weight: 600; color: #15803d; text-transform: uppercase;">Sân sẵn sàng</div>
                <div style="font-size: 1.35rem; font-weight: 800; color: var(--primary);">${st.pitches.length} sân</div>
            </div>
        </div>

        ${st.pitches.length === 0 ? `
            <div style="text-align:center; color: var(--text-muted); margin-top: 20px; padding: 45px; background: #fff; border-radius: 14px; border: 1px dashed #cbd5e1;">
                Cụm sân này hiện chưa có sân con nào hoạt động.
            </div>
        ` : `
            <div style="display: flex; gap: 22px; align-items: flex-start; flex-wrap: wrap;">
                <aside id="customer-pitch-filter-sidebar" style="width: 300px; flex: 0 0 300px; max-width: 100%; position: sticky; top: 88px; background: #ffffff; border: 1px solid var(--border); border-radius: 16px; padding: 18px; box-shadow: var(--shadow-sm);"></aside>
                <div id="customer-pitches-list-container" style="flex: 1; min-width: 300px;"></div>
            </div>
        `}
    `;

    appContent.innerHTML = html;

    if (st.pitches.length > 0) {
        renderCustomerPitchSidebar();
        renderCustomerPitchResults();
    }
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

function getCustomerOperatingTimeSlots() {
    const st = customerPitchFilterState;
    return st.khungGios.filter(kg => {
        const maKG = String(kg.MaKhungGio || kg.ID);
        if (!isTimeSlotWithinOperatingHours(kg.GioBatDau, kg.GioKetThuc, st.gioMo, st.gioDong)) return false;
        return st.giaTiens.some(gt => String(gt.MaKhungGio || gt.ID_KhungGio) === maKG && Number(gt.SoTien) > 0);
    });
}

function renderCustomerPitchSidebar() {
    const sidebar = document.getElementById('customer-pitch-filter-sidebar');
    if (!sidebar) return;
    const st = customerPitchFilterState;

    const loaiMap = new Map();
    st.pitches.forEach(sb => {
        const lId = String(sb.MaLoaiSan || sb.ID_LoaiSan);
        const lName = sb.loaiSan?.TenLoaiSan || sb.loai_san?.TenLoaiSan || 'Khác';
        if (!loaiMap.has(lId)) loaiMap.set(lId, { id: lId, name: lName, count: 0 });
        loaiMap.get(lId).count++;
    });
    const loaiList = Array.from(loaiMap.values());

    const validSlots = getCustomerOperatingTimeSlots();
    const searchKw = st.timeSearch.toLowerCase().trim();
    const filteredSlots = validSlots.filter(kg => {
        if (!searchKw) return true;
        const start = kg.GioBatDau.substring(0, 5);
        const end = kg.GioKetThuc.substring(0, 5);
        const label = `${start} - ${end} ${start.replace(':', 'h')} ${Number(start.split(':')[0])}h`;
        return label.toLowerCase().includes(searchKw);
    });

    // Chỉ khóa các giờ đã qua nếu khách chỉ chọn duy nhất ngày Hôm nay
    const now = new Date();
    const todayYmd = st.dateOptions[0]?.ymd || '';
    const isOnlyTodaySelected = st.selectedDates.length === 1 && st.selectedDates[0] === todayYmd;
    const [selY, selM, selD] = isOnlyTodaySelected ? todayYmd.split('-').map(Number) : [0, 0, 0];

    const hasActiveFilter = st.selectedLoaiSanId !== 'All' || st.selectedDates.length > 0 || st.selectedKhungGioIds.length > 0 || st.timeSearch !== '';

    sidebar.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid #f1f5f9;">
            <div style="font-size: 0.98rem; font-weight: 800; color: #0f172a; display: flex; align-items: center; gap: 8px;">
                <i class="fa-solid fa-sliders" style="color: var(--primary);"></i> Bộ lọc tìm sân
            </div>
            ${hasActiveFilter ? `
                <button type="button" onclick="resetCustomerPitchFilters()" style="background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; padding: 4px 10px; border-radius: 8px; font-size: 0.75rem; font-weight: 700; cursor: pointer;">
                    <i class="fa-solid fa-rotate-left"></i> Đặt lại
                </button>
            ` : ''}
        </div>

        <!-- 1. LỌC THEO LOẠI SÂN -->
        <div style="margin-bottom: 18px;">
            <div style="font-size: 0.78rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 8px;">
                1. Loại sân bóng
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 7px;">
                <button type="button" onclick="setCustomerPitchTypeFilter('All')" style="padding: 6px 12px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; cursor: pointer; transition: 0.15s; ${st.selectedLoaiSanId === 'All' ? 'background: var(--primary); color: #fff; border: 1px solid var(--primary);' : 'background: #f8fafc; color: #334155; border: 1px solid #cbd5e1;'}">
                    Tất cả (${st.pitches.length})
                </button>
                ${loaiList.map(l => {
                    const active = st.selectedLoaiSanId === l.id;
                    return `
                        <button type="button" onclick="setCustomerPitchTypeFilter('${l.id}')" style="padding: 6px 12px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; cursor: pointer; transition: 0.15s; ${active ? 'background: var(--primary); color: #fff; border: 1px solid var(--primary);' : 'background: #f8fafc; color: #334155; border: 1px solid #cbd5e1;'}">
                            ${l.name} (${l.count})
                        </button>
                    `;
                }).join('')}
            </div>
        </div>

        <!-- 2. CHỌN NGÀY ĐÁ (NHIỀU NGÀY HOẶC BỎ TRỐNG) -->
        <div style="margin-bottom: 16px; padding-top: 14px; border-top: 1px dashed #e2e8f0;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 0.78rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px;">
                    2. Ngày đá <span style="font-weight: 500; text-transform: none;">(Tùy chọn)</span>
                </span>
                ${st.selectedDates.length > 0 ? `
                    <button type="button" onclick="clearCustomerPitchDates()" style="background: none; border: none; color: #dc2626; font-size: 0.75rem; font-weight: 700; cursor: pointer; padding: 0;">
                        Tất cả ngày (${st.selectedDates.length})
                    </button>
                ` : `<span style="font-size: 0.72rem; color: #16a34a; font-weight: 700;">Tất cả ${st.dateOptions.length} ngày</span>`}
            </div>
            <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; max-height: 150px; overflow-y: auto; padding-right: 2px;">
                ${st.dateOptions.map(d => {
                    const active = st.selectedDates.includes(d.ymd);
                    return `
                        <button type="button" onclick="toggleCustomerPitchDateFilter('${d.ymd}')" style="padding: 7px 8px; border-radius: 9px; text-align: left; cursor: pointer; transition: 0.15s; display: flex; justify-content: space-between; align-items: center; ${active ? 'background: #f0fdf4; border: 1.5px solid var(--primary); color: #065f46;' : 'background: #f8fafc; border: 1px solid #e2e8f0; color: #475569;'}">
                            <span style="font-size: 0.76rem; font-weight: 700;">${active ? '✓ ' : ''}${d.label}</span>
                            <span style="font-size: 0.78rem; font-weight: 800;">${d.short}</span>
                        </button>
                    `;
                }).join('')}
            </div>
        </div>

        <!-- 3. TÌM & CHỌN KHUNG GIỜ -->
        <div style="padding-top: 14px; border-top: 1px dashed #e2e8f0;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 0.78rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px;">
                    3. Khung giờ mong muốn
                </span>
                ${st.selectedKhungGioIds.length > 0 ? `
                    <button type="button" onclick="clearCustomerPitchTimeSlots()" style="background: none; border: none; color: #dc2626; font-size: 0.75rem; font-weight: 700; cursor: pointer; padding: 0;">
                        Bỏ chọn (${st.selectedKhungGioIds.length})
                    </button>
                ` : ''}
            </div>

            <div style="position: relative; margin-bottom: 10px;">
                <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: #94a3b8; font-size: 0.82rem;"></i>
                <input type="text" id="cust-pitch-time-search" class="form-control" value="${st.timeSearch}" placeholder="Tìm giờ (VD: 18, 19:00)..." oninput="setCustomerPitchTimeSearch(this.value)" style="padding-left: 32px; height: 36px; font-size: 0.84rem; background: #f8fafc; border-radius: 9px;">
            </div>

            <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; max-height: 225px; overflow-y: auto; padding-right: 2px;">
                ${filteredSlots.length === 0 ? `<div style="grid-column: 1/-1; text-align: center; padding: 14px; font-size: 0.82rem; color: #94a3b8;">Không tìm thấy khung giờ phù hợp</div>` : filteredSlots.map(kg => {
                    const maKG = String(kg.MaKhungGio || kg.ID);
                    const start = kg.GioBatDau.substring(0, 5);
                    const end = kg.GioKetThuc.substring(0, 5);
                    const [hh, mm] = start.split(':').map(Number);
                    const isPast = isOnlyTodaySelected && selY ? (new Date(selY, selM - 1, selD, hh, mm) <= now) : false;
                    const isSelected = st.selectedKhungGioIds.includes(maKG);

                    if (isPast && !isSelected) {
                        return `
                            <button type="button" disabled style="padding: 7px 6px; border-radius: 8px; border: 1px dashed #cbd5e1; background: #f8fafc; color: #94a3b8; font-size: 0.78rem; font-weight: 600; cursor: not-allowed; text-decoration: line-through;" title="Khung giờ đã qua">
                                ${start} - ${end}
                            </button>
                        `;
                    }
                    return `
                        <button type="button" onclick="toggleCustomerPitchTimeSlot('${maKG}')" style="padding: 7px 6px; border-radius: 8px; font-size: 0.78rem; font-weight: 700; cursor: pointer; transition: 0.15s; ${isSelected ? 'background: var(--primary); color: #ffffff; border: 1.5px solid var(--primary); box-shadow: 0 2px 6px rgba(22,163,74,0.25);' : 'background: #ffffff; color: #1e293b; border: 1px solid #cbd5e1;'}">
                            ${isSelected ? '✓ ' : ''}${start} - ${end}
                        </button>
                    `;
                }).join('')}
            </div>
            <div style="margin-top: 8px; font-size: 0.75rem; color: #64748b; line-height: 1.4;">
                <i class="fa-solid fa-circle-info" style="color: var(--primary);"></i> Có thể chọn nhiều ngày hoặc bỏ trống ngày để tìm sân còn giờ trống trong tuần.
            </div>
        </div>
    `;
}

function evaluateCustomerPitchMatch(sb) {
    const st = customerPitchFilterState;
    const pId = String(sb.MaSanBong || sb.ID);
    const loaiId = String(sb.MaLoaiSan || sb.ID_LoaiSan);
    const bookedList = st.bookedMap[pId] || [];
    const now = new Date();

    const datesToCheck = st.selectedDates.length > 0
        ? st.selectedDates
        : st.dateOptions.map(d => d.ymd);

    const checkDay = (ymd) => {
        const [y, m, d] = ymd.split('-').map(Number);
        const dateOpt = st.dateOptions.find(opt => opt.ymd === ymd);
        const shortDate = dateOpt ? dateOpt.short : ymd.split('-').reverse().slice(0, 2).join('/');

        const slots = st.selectedKhungGioIds.map(kgId => {
            const kg = st.khungGios.find(k => String(k.MaKhungGio || k.ID) === String(kgId));
            if (!kg) return { kgId, timeStr: '', available: false, reason: 'Không hợp lệ', price: 0 };

            const start = kg.GioBatDau.substring(0, 5);
            const end = kg.GioKetThuc.substring(0, 5);
            const timeStr = `${start} - ${end}`;
            const [hh, mm] = start.split(':').map(Number);
            const isPast = new Date(y, m - 1, d, hh, mm) <= now;

            const priceObj = st.giaTiens.find(gt =>
                String(gt.MaLoaiSan || gt.ID_LoaiSan) === loaiId &&
                String(gt.MaKhungGio || gt.ID_KhungGio) === String(kgId)
            );
            const priceVal = priceObj ? Number(priceObj.SoTien) : 0;
            const isOpen = priceVal > 0 && isTimeSlotWithinOperatingHours(start, end, st.gioMo, st.gioDong);
            const isBooked = bookedList.some(b =>
                String(b.NgayDa).substring(0, 10) === ymd &&
                String(b.MaKhungGio || b.ID_KhungGio) === String(kgId)
            );

            if (isPast) return { kgId, timeStr, available: false, reason: 'Quá giờ', price: priceVal };
            if (!isOpen) return { kgId, timeStr, available: false, reason: 'Chưa mở giá', price: 0 };
            if (isBooked) return { kgId, timeStr, available: false, reason: 'Đã đặt', price: priceVal };
            return { kgId, timeStr, available: true, reason: 'Còn trống', price: priceVal };
        });

        const allSlotsFree = slots.length > 0 && slots.every(s => s.available);
        return { ymd, shortDate, allSlotsFree, slots };
    };

    const dayResults = datesToCheck.map(checkDay);
    const availableDays = dayResults.filter(dr => dr.allSlotsFree);

    // - Nếu khách KHÔNG chọn ngày nào (lọc toàn tuần): chỉ cần có ít nhất 1 ngày trống đủ khung giờ -> Thỏa điều kiện
    // - Nếu khách chọn 1 hoặc nhiều ngày cụ thể: phải trống đủ trên TẤT CẢ các ngày đã chọn -> Thỏa điều kiện
    const isMatch = st.selectedDates.length === 0
        ? availableDays.length > 0
        : (dayResults.length > 0 && dayResults.every(dr => dr.allSlotsFree));

    return {
        isMatch,
        isAnyDateMode: st.selectedDates.length === 0,
        dayResults,
        availableDays
    };
}

function renderCustomerPitchCard(sb, evalResult = null) {
    const st = customerPitchFilterState;
    const maSB = sb.MaSanBong || sb.ID;
    const loaiId = sb.MaLoaiSan || sb.ID_LoaiSan;
    const loaiSanName = sb.loaiSan?.TenLoaiSan || sb.loai_san?.TenLoaiSan || 'Loại sân khác';

    const specHtml = (sb.KichThuoc || sb.DienTich)
        ? `<div style="font-size: 0.78rem; color: #475569; margin-top: 4px;"><i class="fa-solid fa-ruler-combined" style="color: var(--primary); margin-right: 4px;"></i>${sb.KichThuoc || ''}${sb.KichThuoc && sb.DienTich ? ' • ' : ''}${sb.DienTich ? Number(sb.DienTich) + 'm²' : ''}</div>`
        : '';
    const descHtml = sb.MoTa
        ? `<div style="font-size: 0.76rem; color: #64748b; margin-top: 4px; line-height: 1.4;">${sb.MoTa}</div>`
        : '';

    let statusBadgeHtml = `<span style="font-size: 0.74rem; color: #15803d; background: #dcfce7; border: 1px solid #bbf7d0; padding: 3px 9px; border-radius: 999px; font-weight: 700; flex-shrink: 0;">Hoạt động</span>`;
    let slotDetailBoxHtml = '';
    let cardExtraStyle = '';
    let btnHtml = `<button class="btn-outline" style="width: 100%; padding: 9px; display: flex; align-items: center; justify-content: center; gap: 6px;"><span>Xem lịch trống</span> <i class="fa-solid fa-arrow-right" style="font-size: 0.8rem;"></i></button>`;

    if (evalResult) {
        if (evalResult.isMatch) {
            cardExtraStyle = 'border: 1.5px solid #22c55e; background: linear-gradient(180deg, #ffffff 0%, #f0fdf4 100%);';
            statusBadgeHtml = `<span style="font-size: 0.73rem; color: #065f46; background: #d1fae5; border: 1px solid #6ee7b7; padding: 3px 9px; border-radius: 999px; font-weight: 800; flex-shrink: 0;"><i class="fa-solid fa-check"></i> Còn trống</span>`;

            if (evalResult.isAnyDateMode) {
                const sampleSlots = evalResult.availableDays[0]?.slots || [];
                const daysStr = evalResult.availableDays.map(d => d.shortDate).join(', ');
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px solid #bbf7d0; border-radius: 9px; font-size: 0.78rem;">
                        <div style="color: #065f46; font-weight: 700; margin-bottom: 4px;"><i class="fa-regular fa-calendar-check"></i> Trống ${evalResult.availableDays.length} ngày: <span style="color:#15803d;">${daysStr}</span></div>
                        ${sampleSlots.map(sd => `
                            <div style="display: flex; justify-content: space-between; align-items: center; padding: 2px 0;">
                                <span style="color: #334155; font-weight: 600;"><i class="fa-regular fa-clock"></i> ${sd.timeStr}</span>
                                <strong style="color: var(--primary);">${sd.price.toLocaleString('vi-VN')}đ</strong>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else if (evalResult.dayResults.length === 1) {
                const dr = evalResult.dayResults[0];
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px solid #bbf7d0; border-radius: 9px; font-size: 0.78rem;">
                        ${dr.slots.map(sd => `
                            <div style="display: flex; justify-content: space-between; align-items: center; padding: 2px 0;">
                                <span style="color: #065f46; font-weight: 700;"><i class="fa-regular fa-clock"></i> ${sd.timeStr}</span>
                                <strong style="color: var(--primary);">${sd.price.toLocaleString('vi-VN')}đ</strong>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else {
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px solid #bbf7d0; border-radius: 9px; font-size: 0.77rem;">
                        ${evalResult.dayResults.map(dr => `
                            <div style="display: flex; justify-content: space-between; align-items: center; padding: 2px 0;">
                                <span style="color: #065f46; font-weight: 700;">Ngày ${dr.shortDate}</span>
                                <span style="color: #16a34a; font-weight: 700;">✓ Trống đủ ${dr.slots.length} ca</span>
                            </div>
                        `).join('')}
                    </div>
                `;
            }
            btnHtml = `<button class="btn-primary" style="width: 100%; padding: 9px; display: flex; align-items: center; justify-content: center; gap: 6px; font-weight: 700;"><span>Xem lịch & Đặt sân</span> <i class="fa-solid fa-arrow-right" style="font-size: 0.8rem;"></i></button>`;
        } else {
            cardExtraStyle = 'border: 1px solid #e2e8f0; background: #f8fafc; opacity: 0.86;';
            statusBadgeHtml = `<span style="font-size: 0.73rem; color: #991b1b; background: #fee2e2; border: 1px solid #fecaca; padding: 3px 9px; border-radius: 999px; font-weight: 700; flex-shrink: 0;">Chưa khớp lịch</span>`;

            if (evalResult.isAnyDateMode) {
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px dashed #cbd5e1; border-radius: 9px; font-size: 0.77rem; color: #dc2626; font-weight: 600;">
                        <i class="fa-regular fa-calendar-xmark"></i> Đã kín hoặc chưa mở giá các khung giờ đã chọn trong ${st.dateOptions.length} ngày tới.
                    </div>
                `;
            } else if (evalResult.dayResults.length === 1) {
                const dr = evalResult.dayResults[0];
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px dashed #cbd5e1; border-radius: 9px; font-size: 0.77rem;">
                        ${dr.slots.map(sd => `
                            <div style="display: flex; justify-content: space-between; align-items: center; padding: 2px 0; gap: 6px;">
                                <span style="color: #475569; font-weight: 600;">${sd.timeStr}</span>
                                <span style="font-weight: 700; color: ${sd.available ? '#15803d' : '#dc2626'};">
                                    ${sd.available ? `Trống (${sd.price.toLocaleString('vi-VN')}đ)` : sd.reason}
                                </span>
                            </div>
                        `).join('')}
                    </div>
                `;
            } else {
                slotDetailBoxHtml = `
                    <div style="margin: 10px 0; padding: 8px 10px; background: #ffffff; border: 1px dashed #cbd5e1; border-radius: 9px; font-size: 0.76rem;">
                        ${evalResult.dayResults.map(dr => {
                            const badSlot = dr.slots.find(s => !s.available);
                            return `
                                <div style="display: flex; justify-content: space-between; align-items: center; padding: 2px 0; gap: 6px;">
                                    <span style="color: #475569; font-weight: 600;">Ngày ${dr.shortDate}</span>
                                    <span style="font-weight: 700; color: ${dr.allSlotsFree ? '#15803d' : '#dc2626'};">
                                        ${dr.allSlotsFree ? '✓ Trống đủ' : `${badSlot.timeStr} (${badSlot.reason})`}
                                    </span>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `;
            }
            btnHtml = `<button class="btn-outline" style="width: 100%; padding: 8px; display: flex; align-items: center; justify-content: center; gap: 6px; color: #475569;"><span>Xem lịch giờ khác</span> <i class="fa-solid fa-arrow-right" style="font-size: 0.8rem;"></i></button>`;
        }
    }

    return `
        <div class="pitch-card" style="display: flex; flex-direction: column; height: 100%; ${cardExtraStyle}" onclick="renderSchedule('${st.clusterId}', '${st.clusterName.replace(/'/g, "\\'")}', '${maSB}', '${sb.TenSan.replace(/'/g, "\\'")}', '${loaiId}', '${loaiSanName.replace(/'/g, "\\'")}')">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 12px; flex: 1;">
                <div>
                    <div class="pitch-name">${sb.TenSan}</div>
                    <div class="pitch-type"><i class="fa-solid fa-layer-group" style="color: #94a3b8;"></i> ${loaiSanName}</div>
                    ${specHtml}
                    ${descHtml}
                </div>
                ${statusBadgeHtml}
            </div>
            <div style="margin-top: auto;">
                ${slotDetailBoxHtml}
                ${btnHtml}
            </div>
        </div>
    `;
}

function renderCustomerPitchResults() {
    const container = document.getElementById('customer-pitches-list-container');
    if (!container) return;
    const st = customerPitchFilterState;

    const typeFiltered = st.pitches.filter(sb => {
        if (st.selectedLoaiSanId === 'All') return true;
        return String(sb.MaLoaiSan || sb.ID_LoaiSan) === String(st.selectedLoaiSanId);
    });

    if (typeFiltered.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding: 45px 20px; background: #fff; border-radius: 14px; border: 1px dashed #cbd5e1; color: var(--text-muted);">Không có sân bóng nào thuộc loại sân đã chọn.</div>`;
        return;
    }

    const isTimeFiltering = st.selectedKhungGioIds.length > 0;

    if (!isTimeFiltering) {
        const grouped = {};
        typeFiltered.forEach(sb => {
            const loaiSanName = sb.loaiSan?.TenLoaiSan || sb.loai_san?.TenLoaiSan || 'Loại sân khác';
            if (!grouped[loaiSanName]) grouped[loaiSanName] = [];
            grouped[loaiSanName].push(sb);
        });

        let html = '';
        for (const [loaiSanName, list] of Object.entries(grouped)) {
            html += `
                <div class="pitch-section">
                    <div class="pitch-section-title">
                        <span style="display: inline-flex; align-items: center; gap: 8px;">
                            <i class="fa-regular fa-futbol" style="color: var(--primary);"></i> ${loaiSanName.toUpperCase()}
                        </span>
                        <span style="font-size: 0.8rem; font-weight: 600; color: #475569; background: #e2e8f0; padding: 3px 10px; border-radius: 999px;">${list.length} sân</span>
                    </div>
                    <div class="pitch-grid" style="grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));">
                        ${list.map(sb => renderCustomerPitchCard(sb, null)).join('')}
                    </div>
                </div>
            `;
        }
        container.innerHTML = html;
        return;
    }

    const matchedList = [];
    const unmatchedList = [];
    typeFiltered.forEach(sb => {
        const evalRes = evaluateCustomerPitchMatch(sb);
        if (evalRes.isMatch) matchedList.push({ sb, evalRes });
        else unmatchedList.push({ sb, evalRes });
    });

    const dateLabel = st.selectedDates.length === 0
        ? `Tất cả ${st.dateOptions.length} ngày`
        : st.selectedDates.map(ymd => st.dateOptions.find(d => d.ymd === ymd)?.short || ymd).join(', ');

    const selectedTimeLabels = st.selectedKhungGioIds.map(id => {
        const kg = st.khungGios.find(k => String(k.MaKhungGio || k.ID) === String(id));
        return kg ? `${kg.GioBatDau.substring(0, 5)} - ${kg.GioKetThuc.substring(0, 5)}` : '';
    }).filter(Boolean).join(', ');

    let html = `
        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 12px 16px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 0.86rem; color: #065f46;">
            <div>
                <i class="fa-solid fa-filter" style="color: var(--primary); margin-right: 6px;"></i>
                Ngày: <strong>${dateLabel}</strong> &bull; Khung giờ: <strong>${selectedTimeLabels}</strong>
            </div>
            <div style="font-weight: 700;">
                <span style="color: #15803d;">${matchedList.length} sân trống</span> / <span style="color: #64748b;">${unmatchedList.length} sân không khớp</span>
            </div>
        </div>

        <div class="pitch-section" style="margin-bottom: 26px;">
            <div class="pitch-section-title" style="border-bottom: 2px solid #bbf7d0; padding-bottom: 8px;">
                <span style="display: inline-flex; align-items: center; gap: 8px; color: #065f46;">
                    <i class="fa-solid fa-circle-check" style="color: #16a34a;"></i> SÂN CÒN TRỐNG THỎA ĐIỀU KIỆN
                </span>
                <span style="font-size: 0.8rem; font-weight: 700; color: #065f46; background: #dcfce7; border: 1px solid #86efac; padding: 3px 11px; border-radius: 999px;">${matchedList.length} sân</span>
            </div>
            ${matchedList.length === 0 ? `
                <div style="padding: 26px 18px; text-align: center; background: #fff; border: 1px dashed #cbd5e1; border-radius: 12px; color: #64748b; font-size: 0.9rem;">
                    <i class="fa-regular fa-calendar-xmark" style="font-size: 1.6rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
                    Rất tiếc, hiện không có sân nào trống đủ lịch bạn chọn. Bạn có thể chọn ngày/khung giờ khác bên trái hoặc xem lịch chi tiết của các sân bên dưới.
                </div>
            ` : `
                <div class="pitch-grid" style="grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));">
                    ${matchedList.map(item => renderCustomerPitchCard(item.sb, item.evalRes)).join('')}
                </div>
            `}
        </div>
    `;

    if (unmatchedList.length > 0) {
        html += `
            <div class="pitch-section">
                <div class="pitch-section-title" style="border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
                    <span style="display: inline-flex; align-items: center; gap: 8px; color: #475569;">
                        <i class="fa-solid fa-clock-rotate-left" style="color: #64748b;"></i> SÂN CHƯA ĐÁP ỨNG KHUNG GIỜ ĐÃ CHỌN (VẪN XEM ĐƯỢC LỊCH)
                    </span>
                    <span style="font-size: 0.8rem; font-weight: 700; color: #475569; background: #e2e8f0; padding: 3px 11px; border-radius: 999px;">${unmatchedList.length} sân</span>
                </div>
                <div class="pitch-grid" style="grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));">
                    ${unmatchedList.map(item => renderCustomerPitchCard(item.sb, item.evalRes)).join('')}
                </div>
            </div>
        `;
    }

    container.innerHTML = html;
}

window.setCustomerPitchTypeFilter = function(loaiId) {
    customerPitchFilterState.selectedLoaiSanId = String(loaiId);
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

window.toggleCustomerPitchDateFilter = function(ymd) {
    const idx = customerPitchFilterState.selectedDates.indexOf(ymd);
    if (idx > -1) customerPitchFilterState.selectedDates.splice(idx, 1);
    else customerPitchFilterState.selectedDates.push(ymd);
    customerPitchFilterState.selectedDates.sort();
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

window.clearCustomerPitchDates = function() {
    customerPitchFilterState.selectedDates = [];
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

window.toggleCustomerPitchTimeSlot = function(maKG) {
    const idStr = String(maKG);
    const idx = customerPitchFilterState.selectedKhungGioIds.indexOf(idStr);
    if (idx > -1) customerPitchFilterState.selectedKhungGioIds.splice(idx, 1);
    else customerPitchFilterState.selectedKhungGioIds.push(idStr);

    customerPitchFilterState.selectedKhungGioIds.sort((a, b) => {
        const kgA = customerPitchFilterState.khungGios.find(k => String(k.MaKhungGio || k.ID) === a);
        const kgB = customerPitchFilterState.khungGios.find(k => String(k.MaKhungGio || k.ID) === b);
        return (kgA?.GioBatDau || '').localeCompare(kgB?.GioBatDau || '');
    });

    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

window.setCustomerPitchTimeSearch = function(val) {
    customerPitchFilterState.timeSearch = val;
    renderCustomerPitchSidebar();
    const input = document.getElementById('cust-pitch-time-search');
    if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
    }
};

window.clearCustomerPitchTimeSlots = function() {
    customerPitchFilterState.selectedKhungGioIds = [];
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

window.resetCustomerPitchFilters = function() {
    customerPitchFilterState.selectedLoaiSanId = 'All';
    customerPitchFilterState.selectedDates = [];
    customerPitchFilterState.selectedKhungGioIds = [];
    customerPitchFilterState.timeSearch = '';
    renderCustomerPitchSidebar();
    renderCustomerPitchResults();
};

async function refreshCustomerPitchesRealtime() {
    if (!currentClusterId || currentPitchId !== null || !document.getElementById('customer-pitches-list-container')) return;
    try {
        const cacheBuster = Date.now();
        const [sbRes, gtRes] = await Promise.all([
            fetch(`${API_BASE_URL}/san-bong?cum_san_id=${currentClusterId}&_t=${cacheBuster}`),
            fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${currentClusterId}&_t=${cacheBuster}`)
        ]);
        const activePitches = ((await sbRes.json()).data || []).filter(sb => sb.TrangThai === 'HoatDong');
        customerPitchFilterState.pitches = activePitches;
        customerPitchFilterState.giaTiens = (await gtRes.json()).data || [];
        customerPitchFilterState.gioMo = (currentClusterGioMo || '06:00').substring(0, 5);
        customerPitchFilterState.gioDong = (currentClusterGioDong || '22:00').substring(0, 5);
        customerPitchFilterState.clusterAddress = currentClusterAddress || customerPitchFilterState.clusterAddress;
        customerPitchFilterState.bookedMap = activePitches.length > 0 ? await fetchCustomerClusterBookedMap(currentClusterId) : {};

        const headerInfo = document.querySelector('.cluster-detail-info');
        if (headerInfo) {
            headerInfo.innerHTML = `
                <span><i class="fa-solid fa-location-dot"></i> Địa chỉ: <strong style="color: var(--text-dark);">${customerPitchFilterState.clusterAddress}</strong></span>
                <span><i class="fa-regular fa-clock"></i> Giờ mở cửa: <strong style="color: var(--text-dark);">${customerPitchFilterState.gioMo} - ${customerPitchFilterState.gioDong}</strong></span>
            `;
        }
        renderCustomerPitchSidebar();
        renderCustomerPitchResults();
    } catch (err) {
        console.error('Lỗi cập nhật ngầm danh sách sân con:', err);
    }
}

function getCustomerWeatherSlotBadge(w) {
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

const CUSTOMER_SLOT_LABELS = {
    available: '<i class="fa-regular fa-futbol"></i><span>Còn trống</span>',
    selected:  '<i class="fa-solid fa-futbol"></i><span>Đang chọn</span>',
    booked:    '<i class="fa-solid fa-shirt"></i><span>Đã đặt</span>',
    past:      '<i class="fa-solid fa-stopwatch"></i><span>Quá giờ</span>',
    closed:    '<i class="fa-solid fa-ban"></i><span>Đóng</span>'
};

function injectCustomerScheduleSlotStyles() {
    if (document.getElementById('customer-schedule-slot-v2-style')) return;
    const style = document.createElement('style');
    style.id = 'customer-schedule-slot-v2-style';
    style.innerHTML = `
        .schedule-table .slot {
            box-sizing: border-box;
            width: 100%;
            min-width: 88px;
            padding: 7px 6px;
            border-radius: 10px;
            font-size: 0.76rem;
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

async function renderSchedule(clusterId, clusterName, pitchId, pitchName, loaiSanId, pitchType) {
    injectCustomerScheduleSlotStyles();

    currentClusterId = clusterId; currentClusterName = clusterName;
    currentPitchId = pitchId; currentPitchName = pitchName;
    currentLoaiSanId = loaiSanId; currentPitchType = pitchType;
    
    appContent.innerHTML = `<div style="text-align:center; padding: 60px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i><p style="margin-top: 12px; color: var(--text-muted);">Đang tải bảng lịch đặt sân...</p></div>`;

    try {
        await loadUserTournaments();

        if (currentBookingPurpose !== 'normal') {
            const tour = userActiveTournaments.find(t => t.ID == currentBookingPurpose);
            if (!tour || (tour.ID_CumSan != clusterId && tour.id_cum_san != clusterId)) {
                currentBookingPurpose = 'normal';
                sessionStorage.setItem('dn_football_booking_purpose', 'normal');
                selectedSlots = [];
                saveToSession();
            }
        }

        const [gtRes, kgRes, dsRes, wtRes] = await Promise.all([
            fetch(`${API_BASE_URL}/gia-tien?cum_san_id=${clusterId}`),
            fetch(`${API_BASE_URL}/khung-gio`),
            fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${pitchId}`),
            fetch(`${API_BASE_URL}/thoi-tiet?cum_san_id=${clusterId}`).catch(() => null)
        ]);

        const giaTienData = (await gtRes.json()).data || [];
        const allKhungGio = (await kgRes.json()).data || [];
        const bookedSlots = (await dsRes.json()).data || [];
        const weatherMap = (wtRes && wtRes.ok) ? ((await wtRes.json()).data || {}) : {};

        const validPrices = giaTienData.filter(gt => gt.ID_LoaiSan == loaiSanId);
        const availableTimeSlots = allKhungGio;

        if (availableTimeSlots.length === 0) {
            appContent.innerHTML = `
                <div class="customer-breadcrumb">
                    <div class="back-btn" onclick="renderPitches('${currentClusterId}', '${currentClusterName}', '${currentClusterAddress}', '${currentClusterGioMo}', '${currentClusterGioDong}')">
                        <i class="fa-solid fa-arrow-left"></i> Quay lại ${clusterName}
                    </div>
                </div>
                <div style="text-align:center; padding: 50px; color: red;">Chưa có cấu hình giá tiền/khung giờ cho loại sân này!</div>
            `;
            return;
        }

        let dateArray = [];
        let isTournamentMode = false;

        if (currentBookingPurpose !== 'normal') {
            const selectedTournament = userActiveTournaments.find(t => t.ID == currentBookingPurpose);
            if (selectedTournament) {
                isTournamentMode = true;
                let dStart = new Date(selectedTournament.NgayBatDau);
                let dEnd = new Date(selectedTournament.NgayKetThuc);
                
                for (let d = new Date(dStart); d <= dEnd; d.setDate(d.getDate() + 1)) {
                    const pad = n => n < 10 ? '0' + n : n;
                    const dow = d.getDay();
                    dateArray.push({
                        dayLabel: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dow],
                        isWeekend: (dow === 0 || dow === 6),
                        short: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
                        full: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
                    });
                }
            }
        }

        if (!isTournamentMode) {
            const today = new Date();
            for(let i = 0; i < 7; i++) {
                let d = new Date(today); 
                d.setDate(today.getDate() + i);
                const pad = n => n < 10 ? '0' + n : n;
                const dow = d.getDay();
                dateArray.push({
                    dayLabel: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dow],
                    isWeekend: (dow === 0 || dow === 6),
                    short: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`,
                    full: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
                });
            }
        }

        const moCua = currentClusterGioMo ? currentClusterGioMo.substring(0, 5) : '06:00';
        const dongCua = currentClusterGioDong ? currentClusterGioDong.substring(0, 5) : '22:00';

        const isWideSchedule = dateArray.length > 7;
        const containerScrollStyle = isWideSchedule
            ? 'overflow: auto; max-height: 75vh;'
            : 'overflow: visible;';
        const thStickyTop = isWideSchedule ? '0px' : '70px';

        let html = `
            <div class="customer-breadcrumb">
                <div class="back-btn" style="cursor: pointer; user-select: none;" onclick="renderPitches('${currentClusterId}', '${currentClusterName}', '${currentClusterAddress}', '${currentClusterGioMo}', '${currentClusterGioDong}')">
                    <i class="fa-solid fa-arrow-left"></i> Chọn sân khác thuộc ${currentClusterName}
                </div>
                <div class="breadcrumb-path">
                    <span class="bc-link" onclick="renderClusters()">Cụm sân</span>
                    <span>/</span>
                    <span class="bc-link" onclick="renderPitches('${currentClusterId}', '${currentClusterName}', '${currentClusterAddress}', '${currentClusterGioMo}', '${currentClusterGioDong}')">${currentClusterName}</span>
                    <span>/</span>
                    <span class="bc-current">${pitchName} (${pitchType})</span>
                </div>
            </div>

            <!-- Khung thông tin Sân & Cụm sân đang xem -->
            <div class="cluster-detail-header" style="margin-bottom: 16px;">
                <div>
                    <div class="cluster-detail-label">Bảng lịch đặt sân trực tuyến</div>
                    <h1 class="cluster-detail-title">
                        <span>${pitchName}</span>
                        <span style="font-size: 0.82rem; font-weight: 700; padding: 4px 12px; border-radius: 999px; background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1;">${pitchType}</span>
                        ${isTournamentMode ? `<span style="font-size: 0.8rem; font-weight: 700; padding: 4px 12px; border-radius: 999px; background: #e0e7ff; color: #4338ca; border: 1px solid #c7d2fe;"><i class="fa-solid fa-trophy" style="margin-right: 4px;"></i>Chế độ đá giải</span>` : ''}
                    </h1>
                    <div class="cluster-detail-info">
                        <span><i class="fa-solid fa-building"></i> Cụm sân: <strong style="color: var(--text-dark);">${currentClusterName}</strong></span>
                        ${currentClusterAddress ? `<span><i class="fa-solid fa-location-dot"></i> Địa chỉ: <strong style="color: var(--text-dark);">${currentClusterAddress}</strong></span>` : ''}
                        <span><i class="fa-regular fa-clock"></i> Giờ mở cửa: <strong style="color: var(--text-dark);">${moCua} - ${dongCua}</strong></span>
                    </div>
                </div>
            </div>

            <!-- Thanh công cụ: Quy định đặt sân & Chú thích trạng thái -->
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 14px; background: #ffffff; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--border); box-shadow: var(--shadow-sm);">
                <div style="position: relative; display: inline-block;">
                    <button type="button" onclick="toggleRuleDropdown(event)" style="background-color: #fffbeb; color: #b45309; border: 1px solid #fde68a; padding: 8px 14px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; gap: 8px; transition: all 0.2s;">
                        <i class="fa-solid fa-circle-info" style="color: #d97706;"></i> Xem quy định đặt & hủy sân
                    </button>

                    <!-- Hộp nội dung quy định (Giữ nguyên id="rule-dropdown-box") -->
                    <div id="rule-dropdown-box" style="display: none; position: absolute; top: 120%; left: 0; width: 720px; max-width: 90vw; background-color: #ffffff; border: 1px solid #fde68a; border-top: 4px solid #f59e0b; border-radius: 14px; padding: 20px 24px; box-shadow: var(--shadow-lg); z-index: 99;">
                        <h4 style="color: #92400e; margin-bottom: 12px; font-size: 1rem; font-weight: 800; display: flex; align-items: center; gap: 8px;">
                            <i class="fa-solid fa-shield-halved" style="color: #f59e0b;"></i> Quy định đặt & hủy sân chi tiết
                        </h4>
                        <ul style="color: #334155; font-size: 0.88rem; margin-left: 18px; line-height: 1.7; list-style: disc;">
                            <li><strong>Đặt sân phong trào:</strong> Đặt trước trong vòng <strong>7 ngày tới</strong>, thanh toán tiền cọc trước <strong>30%</strong>.</li>
                            <li style="margin-top: 6px;"><strong>Đặt sân đá giải:</strong> Cần được Quản lý duyệt giải đấu tại đúng cụm sân. Chọn mục đích "Giải đấu" trong Giỏ hàng để mở lịch theo ngày giải. Hoàn tất đặt lịch trong <strong>3 ngày</strong> từ lúc duyệt, cọc trước <strong>50%</strong>.</li>
                            <li style="margin-top: 6px;"><strong>Quy định hủy lịch:</strong> Tự hủy miễn phí trước trận <strong>10 tiếng</strong> (đá phong trào) hoặc trước <strong>7 ngày</strong> (đá giải). Nếu sát giờ, vui lòng gửi "Yêu cầu hủy gấp" tại mục Các yêu cầu.</li>
                        </ul>
                    </div>
                </div>

                <!-- Chú thích màu sắc ô lịch -->
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 0.78rem; font-weight: 700;">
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
            </div>
            
            <div class="schedule-container" style="margin-bottom: 40px; margin-top: 0; ${containerScrollStyle} border-radius: 14px;">
                <table class="schedule-table" style="width: 100%; border-collapse: separate; border-spacing: 0; table-layout: auto;">
                    <thead>
                        <tr>
                            <th style="box-sizing: border-box; width: 118px; min-width: 118px; padding: 12px 6px; text-align: center; border-bottom: 2px solid #cbd5e1; border-right: 1px solid #cbd5e1; background: #F8FAFC; position: sticky; top: ${thStickyTop}; left: 0; z-index: 30;">
                                Khung giờ
                            </th>
                            <th style="box-sizing: border-box; width: 92px; min-width: 92px; padding: 12px 6px; text-align: center; border-bottom: 2px solid #cbd5e1; border-right: 2px solid #cbd5e1; background: #F8FAFC; position: sticky; top: ${thStickyTop}; left: 118px; z-index: 29;">
                                Giá sân
                            </th>
                            ${dateArray.map(d => `
                                <th style="min-width: 100px; padding: 10px 4px; text-align: center; border-bottom: 2px solid #cbd5e1; border-right: 1px solid #e2e8f0; background: ${d.isWeekend ? '#fffbeb' : '#F8FAFC'}; position: sticky; top: ${thStickyTop}; z-index: 20;">
                                    <div style="font-size: 0.74rem; font-weight: 700; color: ${d.isWeekend ? '#d97706' : '#64748b'}; line-height: 1.2;">${d.dayLabel}</div>
                                    <div style="font-size: 0.9rem; font-weight: 800; color: #0f172a; margin-top: 2px;">${d.short}</div>
                                </th>
                            `).join('')}
                        </tr>
                    </thead>
                    <tbody>
        `;

        const now = new Date();

        availableTimeSlots.forEach((kg) => {
            const priceInfo = validPrices.find(p => p.ID_KhungGio == kg.ID);

            const start = kg.GioBatDau.substring(0, 5);
            const end = kg.GioKetThuc.substring(0, 5);

            const isValid = priceInfo && priceInfo.SoTien > 0 && isTimeSlotWithinOperatingHours(start, end, moCua, dongCua);
            const priceValue = priceInfo ? priceInfo.SoTien : 0;

            const displayStyle = isValid ? '' : 'display: none;';
            const displayPrice = isValid ? `${Number(priceValue).toLocaleString('vi-VN')}đ` : '-';

            const timeStr = `${kg.GioBatDau.substring(0,5)} - ${kg.GioKetThuc.substring(0,5)}`;

            html += `
                <tr style="${displayStyle}">
                    <td style="box-sizing: border-box; width: 118px; min-width: 118px; text-align: center; background: #fff; position: sticky; left: 0; z-index: 15; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #f1f5f9; padding: 8px 4px; white-space: nowrap;">
                        <strong style="color: #0f172a; font-size: 0.84rem;">${timeStr}</strong>
                    </td>
                    <td style="box-sizing: border-box; width: 92px; min-width: 92px; text-align: center; background: #fff; position: sticky; left: 118px; z-index: 14; color: var(--primary); font-weight: 700; font-size: 0.84rem; border-right: 2px solid #e2e8f0; border-bottom: 1px solid #f1f5f9; padding: 8px 4px; white-space: nowrap;">
                        ${displayPrice}
                    </td>
            `;
                        
            dateArray.forEach((date) => {
                const slotId = `${clusterName}-${pitchName}-${date.full}-${timeStr}`;

                const [day, month, year] = date.full.split('/');
                const formatNgayDa = `${year}-${month}-${day}`;
                const maKG = kg.MaKhungGio || kg.ID;
                const slotKey = `${pitchId}-${formatNgayDa}-${maKG}`;
                
                const isBooked = bookedSlots.some(b => b.NgayDa === formatNgayDa && String(b.MaKhungGio || b.ID_KhungGio) === String(maKG));
                const isSelected = selectedSlots.some(s => s.id === slotId);
                
                const [startHour, startMinute] = kg.GioBatDau.split(':');
                const slotDateTime = new Date(year, month - 1, day, startHour, startMinute);
                const isPast = slotDateTime <= now; 
                
                let statusClass = 'available', statusText = CUSTOMER_SLOT_LABELS.available;
                const slotDataArgs = `'${clusterId}', '${clusterName.replace(/'/g, "\\'")}', '${pitchId}', '${pitchName.replace(/'/g, "\\'")}', '${date.full}', '${timeStr}', ${priceValue}`;
                
                if (isPast) {
                    statusClass = 'past';
                    statusText = CUSTOMER_SLOT_LABELS.past;
                } else if (!isValid) {
                    statusClass = 'past';
                    statusText = CUSTOMER_SLOT_LABELS.closed;
                } else if (isBooked) {
                    statusClass = 'booked';
                    statusText = CUSTOMER_SLOT_LABELS.booked;
                } else if (isSelected) {
                    statusClass = 'available selected';
                    statusText = CUSTOMER_SLOT_LABELS.selected;
                }
                
                const hourPrefix = kg.GioBatDau.substring(0, 2);
                const weatherBadgeHtml = (!isPast && isValid)
                    ? getCustomerWeatherSlotBadge(weatherMap[`${formatNgayDa}_${hourPrefix}`])
                    : '';

                html += `
                    <td style="border-bottom: 1px solid #f1f5f9; padding: 6px; text-align: center;">
                        <div class="slot ${statusClass}"
                            data-slot-id="${slotId}"
                            data-slot-key="${slotKey}"
                            data-date-full="${date.full}"
                            data-time-str="${timeStr}"
                            data-slot-args="${slotDataArgs}"
                            ${(!isBooked && !isPast && isValid) ? `onclick="toggleSlot(this, ${slotDataArgs})"` : ''}>
                            ${statusText}
                        </div>
                        ${weatherBadgeHtml}
                    </td>
                `;
            });
            html += `</tr>`;
        });
        html += `</tbody></table></div>`;
        appContent.innerHTML = html;
    } catch (e) { console.error(e); }
}

function toggleSlot(element, clusterId, clusterName, pitchId, pitchName, date, time, price) {
    if (element.classList.contains('booked')) return;
    const slotId = `${clusterName}-${pitchName}-${date}-${time}`;
    const existingIndex = selectedSlots.findIndex(s => s.id === slotId);
    
    if (existingIndex > -1) {
        selectedSlots.splice(existingIndex, 1);
        element.classList.remove('selected'); 
        element.innerHTML = CUSTOMER_SLOT_LABELS.available;
    } else {
        selectedSlots.push({ id: slotId, clusterId, clusterName, pitchId, pitchName, date, time, price });
        element.classList.add('selected'); 
        element.innerHTML = CUSTOMER_SLOT_LABELS.selected;
    }
    saveToSession();
}

function updateSlotUI(slot, isSelected) {
    const slotElement = document.querySelector(
        `[data-slot-id="${slot.id}"]`
    );

    if (!slotElement) return;

    if (isSelected) {
        slotElement.classList.add('selected');
        slotElement.innerHTML = isSelected ? CUSTOMER_SLOT_LABELS.selected : CUSTOMER_SLOT_LABELS.available;
    } else {
        slotElement.classList.remove('selected');
        slotElement.innerHTML = isSelected ? CUSTOMER_SLOT_LABELS.selected : CUSTOMER_SLOT_LABELS.available;
    }
}

function markSlotAsBooked(slot) {
    const slotElement = Array.from(
        document.querySelectorAll('.schedule-table .slot[data-slot-id]')
    ).find(element => element.dataset.slotId === slot.id);

    if (!slotElement) {
        console.warn('Không tìm thấy slot để chuyển sang Đã đặt:', slot);
        return false;
    }

    // ==========================================
    // 1. XÓA TRẠNG THÁI ĐÃ CHỌN
    // ==========================================
    slotElement.classList.remove('selected');

    // ==========================================
    // 2. XÓA TRẠNG THÁI CÒN TRỐNG
    // ==========================================
    slotElement.classList.remove('available');

    // ==========================================
    // 3. THÊM TRẠNG THÁI ĐÃ ĐẶT
    // ==========================================
    slotElement.classList.add('booked');

    // ==========================================
    // 4. ĐỔI CHỮ
    // ==========================================
    slotElement.innerHTML = CUSTOMER_SLOT_LABELS.booked;

    // ==========================================
    // 5. KHÔNG CHO CLICK ĐẶT LẠI
    // ==========================================
    slotElement.removeAttribute('onclick');

    // Đánh dấu thêm bằng data attribute
    slotElement.dataset.booked = 'true';

    console.log('Đã chuyển slot sang Đã đặt:', slot.id);

    return true;
}

// ======================================================
// MODULE: LỊCH SỬ ĐẶT SÂN & HỦY SÂN PHONG TRÀO
// ======================================================
async function loadMyBookingsData() {
    try {
        const response = await fetch(`${API_BASE_URL}/dat-san/cua-toi`);
        const res = await response.json();
        
        allMyBookingsData = res.data || [];
        applyBookingFiltersAndRender();
    } catch (error) {
        const container = document.getElementById('my-bookings-container');
        if (container) {
            container.innerHTML = `<div style="text-align:center; color:red; padding: 40px;">Lỗi kết nối đến máy chủ!</div>`;
        }
    }
}

async function renderMyBookings() {
    updateActiveNav('renderMyBookings');
    currentClusterId = null; currentPitchName = null; currentPitchType = null;

    currentBookingSearch = '';
    currentBookingDate = '';
    currentBookingStatus = 'All';
    currentBookingTab = 'phong_trao';
    currentBookingSort = 'newest';

    appContent.innerHTML = `
        <div class="page-header" style="margin-bottom: 24px; padding: 22px 28px; border-radius: 18px; background: linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%); border: 1px solid #bbf7d0; border-left: 5px solid var(--primary); box-shadow: var(--shadow-sm); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
                <div style="font-size: 0.76rem; font-weight: 700; color: var(--primary); text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 4px;">
                    <i class="fa-solid fa-futbol"></i> Nhật ký thi đấu & Vé điện tử
                </div>
                <h1 class="page-title" style="margin-bottom: 4px;">Lịch sử đặt sân</h1>
                <p class="page-subtitle">Quản lý lịch thi đấu, tải vé điện tử (E-Ticket) hoặc hủy lịch trong thời hạn quy định</p>
            </div>
        </div>

        <div style="display: flex; gap: 24px; flex-wrap: wrap; align-items: flex-start;">
            <!-- SIDEBAR TRÁI: MENU TAB -->
            <div style="width: 240px; flex-shrink: 0;">
                <div style="background: rgba(255, 255, 255, 0.92); backdrop-filter: blur(8px); border-radius: 16px; padding: 14px; box-shadow: var(--shadow-sm); border: 1px solid var(--border);">
                    <div style="font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #64748b; padding: 4px 10px 10px;">Loại hình đặt sân</div>
                    <button onclick="switchBookingTab('phong_trao')" id="tab-phong-trao" style="width: 100%; text-align: left; padding: 12px 16px; margin-bottom: 8px; border-radius: 10px; border: 1px solid #bbf7d0; background: var(--primary-light); color: var(--primary); font-weight: 700; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 10px;">
                        <i class="fa-solid fa-futbol" style="width: 18px; text-align: center;"></i> Đá phong trào
                    </button>
                    <button onclick="switchBookingTab('giai_dau')" id="tab-giai-dau" style="width: 100%; text-align: left; padding: 12px 16px; border-radius: 10px; border: 1px solid transparent; background: transparent; color: var(--text-muted); font-weight: 600; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 10px;">
                        <i class="fa-solid fa-trophy" style="width: 18px; text-align: center;"></i> Giải đấu
                    </button>
                </div>
            </div>

            <!-- CỘT PHẢI: BỘ LỌC & DANH SÁCH -->
            <div style="flex: 1; min-width: 0;">
                <div style="background: #ffffff; padding: 14px; border-radius: 14px; border: 1px solid var(--border); box-shadow: var(--shadow-sm); margin-bottom: 20px;">
                    <!-- Hàng 1: Tìm kiếm, Ngày đá, Sắp xếp -->
                    <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px;">
                        <div style="flex: 1; min-width: 220px; position: relative;">
                            <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"></i>
                            <input type="text" id="search-booking" class="form-control" placeholder="Tìm mã HĐ, tên sân, cụm sân, giải đấu..." style="padding-left: 40px; height: 42px; background: #f8fafc;" oninput="handleBookingSearch(this.value)" value="${currentBookingSearch}">
                        </div>
                        <input type="date" id="filter-booking-date" class="form-control" style="width: 160px; height: 42px; background: #f8fafc; cursor: pointer;" onchange="handleBookingDate(this.value)" value="${currentBookingDate}" title="Lọc theo ngày đá">
                        <div class="form-control" style="width: auto; height: 42px; padding: 0 10px 0 12px; background: #f8fafc; display: inline-flex; align-items: center; gap: 4px;">
                            <span style="color: #64748b; font-size: 0.88rem; font-weight: 500; white-space: nowrap;">Sắp xếp:</span>
                            <select id="sort-booking" style="border: none; background: transparent; outline: none; font-weight: 700; color: #334155; cursor: pointer; font-size: 0.9rem; padding-right: 4px;" onchange="handleBookingSort(this.value)">
                                <option value="newest" ${currentBookingSort === 'newest' ? 'selected' : ''}>Mới đặt nhất</option>
                                <option value="upcoming" ${currentBookingSort === 'upcoming' ? 'selected' : ''}>Gần giờ đá nhất</option>
                            </select>
                        </div>
                    </div>

                    <!-- Hàng 2: Thanh nút lọc nhanh trạng thái kèm số lượng -->
                    <div id="booking-status-pills" style="display: flex; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px dashed #e2e8f0;"></div>
                </div>

                <div id="my-bookings-container" style="min-height: 300px; position: relative;">
                    <div style="text-align:center; padding: 50px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 1.8rem; color: var(--primary);"></i><p style="margin-top: 10px; color: var(--text-muted);">Đang tải dữ liệu...</p></div>
                </div>
            </div>
        </div>
    `;

    loadMyBookingsData();
}

function switchBookingTab(tab) {
    currentBookingTab = tab;
    const btnPhongTrao = document.getElementById('tab-phong-trao');
    const btnGiaiDau = document.getElementById('tab-giai-dau');

    const activeStyle = "width: 100%; text-align: left; padding: 12px 16px; border-radius: 10px; border: 1px solid #bbf7d0; background: var(--primary-light); color: var(--primary); font-weight: 700; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 10px;";
    const inactiveStyle = "width: 100%; text-align: left; padding: 12px 16px; border-radius: 10px; border: 1px solid transparent; background: transparent; color: var(--text-muted); font-weight: 600; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 10px;";

    if (tab === 'phong_trao') {
        btnPhongTrao.style.cssText = activeStyle + " margin-bottom: 8px;";
        btnGiaiDau.style.cssText = inactiveStyle;
    } else {
        btnGiaiDau.style.cssText = activeStyle;
        btnPhongTrao.style.cssText = inactiveStyle + " margin-bottom: 8px;";
    }
    
    document.getElementById('search-booking').value = '';
    currentBookingSearch = '';
    
    applyBookingFiltersAndRender();
}

function handleBookingSearch(val) { currentBookingSearch = val.toLowerCase().trim(); applyBookingFiltersAndRender(); }
function handleBookingDate(val) { currentBookingDate = val; applyBookingFiltersAndRender(); }
function handleBookingStatus(val) { currentBookingStatus = val; applyBookingFiltersAndRender(); }
function handleBookingSort(val) { currentBookingSort = val; applyBookingFiltersAndRender(); }

function toggleInvoiceBody(bodyId, btnEl, matchCount) {
    const body = document.getElementById(bodyId);
    if (!body) return;
    const isHidden = body.style.display === 'none';
    body.style.display = isHidden ? 'block' : 'none';
    btnEl.innerHTML = isHidden
        ? `<i class="fa-solid fa-chevron-up"></i> Thu gọn`
        : `<i class="fa-solid fa-chevron-down"></i> Xem chi tiết (${matchCount} trận)`;
}

function applyBookingFiltersAndRender() {
    const container = document.getElementById('my-bookings-container');
    if (!container) return;

    // Ưu tiên thứ tự trạng thái: Đã cọc -> Hoàn thành -> Không đến -> Đã hủy
    const STATUS_PRIORITY = { DaCoc: 1, HoanThanh: 2, KhongDen: 3, DaHuy: 4 };

    const getInvoiceVisualStyle = (trangThai, isTournament = false) => {
        if (trangThai === 'DaCoc') {
            return {
                borderLeft: isTournament ? '#4338ca' : 'var(--primary)',
                bg: '#ffffff',
                opacity: '1'
            };
        }
        if (trangThai === 'HoanThanh') {
            return { borderLeft: '#2563eb', bg: '#ffffff', opacity: '1' };
        }
        if (trangThai === 'KhongDen') {
            return { borderLeft: '#64748b', bg: '#f8fafc', opacity: '0.9' };
        }
        return { borderLeft: '#ef4444', bg: '#fafafa', opacity: '0.82' }; // DaHuy
    };

    const isJustBooked = (ngayTao, trangThai) => {
        if (trangThai !== 'DaCoc' || !ngayTao) return false;
        const createdMs = new Date(ngayTao).getTime();
        if (isNaN(createdMs)) return false;
        return (Date.now() - createdMs) <= 30 * 60 * 1000; // Trong vòng 30 phút gần nhất
    };

    const getCreatedTimeMs = (hdObj, matches) => {
        if (hdObj?.NgayTao) {
            const t = new Date(hdObj.NgayTao).getTime();
            if (!isNaN(t)) return t;
        }
        const first = matches[0];
        if (first?.NgayTao) {
            const t = new Date(first.NgayTao).getTime();
            if (!isNaN(t)) return t;
        }
        return 0;
    };

    const getEarliestActiveMatchMs = (matches) => {
        const active = matches.filter(m => m.TrangThai === 'DaCoc');
        const list = active.length > 0 ? active : matches;
        let minMs = Infinity;
        list.forEach(m => {
            const t = new Date(`${m.NgayDa}T${m.khung_gio?.GioBatDau || '00:00:00'}`).getTime();
            if (!isNaN(t) && t < minMs) minMs = t;
        });
        return minMs === Infinity ? 0 : minMs;
    };

    // Sắp xếp danh sách hóa đơn theo 2 tầng
    const sortInvoiceGroups = (groups) => {
        return groups.sort((a, b) => {
            const pA = STATUS_PRIORITY[a.trangThaiHD] || 99;
            const pB = STATUS_PRIORITY[b.trangThaiHD] || 99;
            if (pA !== pB) return pA - pB;

            // Tầng 2: Trong nhóm DaCoc cho phép chọn "Gần giờ đá nhất" hoặc "Mới đặt nhất"
            if (a.trangThaiHD === 'DaCoc' && currentBookingSort === 'upcoming') {
                return a._earliestMatchMs - b._earliestMatchMs;
            }
            // Mặc định: Mới đặt nhất lên đầu
            return b._createdMs - a._createdMs;
        });
    };

    // Vẽ thanh nút lọc nhanh kèm số lượng
    const renderStatusPills = (allGroupsForTab) => {
        const pillsBox = document.getElementById('booking-status-pills');
        if (!pillsBox) return;

        const counts = { All: allGroupsForTab.length, DaCoc: 0, HoanThanh: 0, KhongDen: 0, DaHuy: 0 };
        allGroupsForTab.forEach(g => {
            if (counts[g.trangThaiHD] !== undefined) counts[g.trangThaiHD]++;
        });

        const pills = [
            { key: 'All',       label: 'Tất cả',     color: '#0f172a', activeBg: '#0f172a' },
            { key: 'DaCoc',     label: 'Đã cọc',     color: '#b45309', activeBg: '#d97706' },
            { key: 'HoanThanh', label: 'Hoàn thành', color: '#047857', activeBg: '#059669' },
            { key: 'KhongDen',  label: 'Không đến',  color: '#475569', activeBg: '#475569' },
            { key: 'DaHuy',     label: 'Đã hủy',     color: '#b91c1c', activeBg: '#dc2626' }
        ];

        pillsBox.innerHTML = pills.map(p => {
            const isActive = currentBookingStatus === p.key;
            const style = isActive
                ? `background:${p.activeBg}; color:#fff; border:1px solid ${p.activeBg};`
                : `background:#f8fafc; color:${p.color}; border:1px solid #cbd5e1;`;
            return `
                <button type="button" onclick="handleBookingStatus('${p.key}')" style="${style} padding:6px 13px; border-radius:999px; font-size:0.82rem; font-weight:700; cursor:pointer; transition:0.15s; display:inline-flex; align-items:center; gap:6px;">
                    <span>${p.label}</span>
                    <span style="background:${isActive ? 'rgba(255,255,255,0.25)' : '#e2e8f0'}; color:${isActive ? '#fff' : '#334155'}; padding:1px 7px; border-radius:999px; font-size:0.74rem;">${counts[p.key]}</span>
                </button>
            `;
        }).join('');
    };

    const renderBadge = (trangThai) => {
        let badgeColor = '#475569', badgeBg = '#f1f5f9', borderColor = '#cbd5e1', viStatus = trangThai;
        if (trangThai === 'DaCoc') { badgeColor = '#b45309'; badgeBg = '#fef3c7'; borderColor = '#fde68a'; viStatus = 'Đã cọc'; }
        else if (trangThai === 'DaHuy') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; borderColor = '#fecaca'; viStatus = 'Đã hủy'; }
        else if (trangThai === 'HoanThanh') { badgeColor = '#047857'; badgeBg = '#d1fae5'; borderColor = '#a7f3d0'; viStatus = 'Hoàn thành'; }
        else if (trangThai === 'KhongDen') { badgeColor = '#475569'; badgeBg = '#e2e8f0'; borderColor = '#cbd5e1'; viStatus = 'Không đến'; }
        return `<span style="padding: 4px 12px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; background: ${badgeBg}; color: ${badgeColor}; border: 1px solid ${borderColor}; white-space: nowrap;">${viStatus}</span>`;
    };

    const formatDate = (dateString) => {
        if (!dateString) return '';
        const d = new Date(dateString);
        const pad = n => n < 10 ? '0' + n : n;
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    };

    let html = '';

    // =========================================================
    // LUỒNG 1: TAB PHONG TRÀO
    // =========================================================
    if (currentBookingTab === 'phong_trao') {
        const invoiceGroupsMap = new Map();

        allMyBookingsData.forEach(item => {
            if (item.ID_GiaiDau !== null && item.MaGiaiDau !== null && item.ID_GiaiDau !== undefined) return;

            const key = item.MaHoaDonDatSan || ('LE_' + (item.MaDatSan || item.ID));
            if (!invoiceGroupsMap.has(key)) {
                invoiceGroupsMap.set(key, {
                    key,
                    maHoaDon: item.MaHoaDonDatSan || null,
                    hoaDonObj: item.hoa_don_dat_san || item.hoaDonDatSan || null,
                    matches: []
                });
            }
            const grp = invoiceGroupsMap.get(key);
            if (!grp.hoaDonObj && (item.hoa_don_dat_san || item.hoaDonDatSan)) {
                grp.hoaDonObj = item.hoa_don_dat_san || item.hoaDonDatSan;
            }
            grp.matches.push(item);
        });

        const allGroups = Array.from(invoiceGroupsMap.values()).map(group => {
            // Sắp xếp các trận con: Ưu tiên trạng thái (DaCoc -> HoanThanh -> KhongDen -> DaHuy), rồi ngày/giờ tăng dần
            group.matches.sort((a, b) => {
                const pA = STATUS_PRIORITY[a.TrangThai] || 99;
                const pB = STATUS_PRIORITY[b.TrangThai] || 99;
                if (pA !== pB) return pA - pB;
                const dateCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
                if (dateCmp !== 0) return dateCmp;
                return (a.khung_gio?.GioBatDau || '').localeCompare(b.khung_gio?.GioBatDau || '');
            });

            group.trangThaiHD = group.hoaDonObj?.TrangThai || (group.matches.some(m => m.TrangThai === 'DaCoc') ? 'DaCoc' : group.matches[0]?.TrangThai);
            group._createdMs = getCreatedTimeMs(group.hoaDonObj, group.matches);
            group._earliestMatchMs = getEarliestActiveMatchMs(group.matches);
            return group;
        });

        renderStatusPills(allGroups);

        const filteredInvoiceGroups = sortInvoiceGroups(allGroups.filter(group => {
            const matchStatus = currentBookingStatus === 'All' || group.trangThaiHD === currentBookingStatus;
            const matchDate = currentBookingDate ? group.matches.some(item => item.NgayDa === currentBookingDate) : true;
            const maHD = String(group.maHoaDon || '').toLowerCase();
            const matchSearch = currentBookingSearch === '' || maHD.includes(currentBookingSearch) || group.matches.some(item => {
                const sanBong = item.san_bong ? item.san_bong.TenSan.toLowerCase() : '';
                const cumSan = (item.san_bong && item.san_bong.cum_san) ? item.san_bong.cum_san.TenCumSan.toLowerCase() : '';
                const maVe = `pt-${item.MaDatSan || item.ID}`.toLowerCase();
                return sanBong.includes(currentBookingSearch) || cumSan.includes(currentBookingSearch) || maVe.includes(currentBookingSearch);
            });
            return matchStatus && matchDate && matchSearch;
        }));

        if (filteredInvoiceGroups.length === 0) {
            container.innerHTML = `<div class="schedule-container" style="padding: 50px 20px; text-align: center; background: white; border-radius: 16px; border: 1px dashed #cbd5e1;"><i class="fa-regular fa-calendar-xmark" style="font-size: 3rem; color: #cbd5e1; margin-bottom: 14px;"></i><p style="color: var(--text-muted); font-size: 1rem; font-weight: 500;">Không có hóa đơn đặt sân phong trào nào phù hợp.</p></div>`;
            return;
        }

        filteredInvoiceGroups.forEach((group, idx) => {
            const hd = group.hoaDonObj;
            const maHDDisplay = group.maHoaDon ? `#${group.maHoaDon}` : `#PT-${group.matches[0].ID}`;
            const allInvoiceMatches = group.matches;
            const trangThaiHD = group.trangThaiHD;
            const visual = getInvoiceVisualStyle(trangThaiHD, false);
            const isCollapsedDefault = (trangThaiHD === 'DaHuy' || trangThaiHD === 'KhongDen');
            const bodyId = `inv-body-pt-${idx}`;

            const tongTienHD = hd ? Number(hd.TongTien ?? hd.TongTienSan) : allInvoiceMatches.reduce((s, m) => s + Number(m.TongTien), 0);
            const thueVATHD = hd ? Number(hd.ThueVAT || 0) : 0;
            const tenKMHD = hd?.khuyen_mai?.TenKhuyenMai || hd?.khuyenMai?.TenKhuyenMai || null;

            const activeMatchesForKM = trangThaiHD === 'DaHuy' ? allInvoiceMatches : allInvoiceMatches.filter(m => m.TrangThai !== 'DaHuy');
            const tongTienSanGocHD = activeMatchesForKM.reduce((s, m) => s + (m.TrangThai === 'KhongDen' ? Number(m.TienCoc || 0) : Number(m.TongTien || 0)), 0);
            const tienSauGiamHD = Math.max(0, tongTienHD - thueVATHD);
            const soTienGiamHD = Math.max(0, tongTienSanGocHD - tienSauGiamHD);

            const tienCocHD = (hd && hd.TienDaCoc !== undefined) ? Number(hd.TienDaCoc) : allInvoiceMatches.reduce((s, m) => s + Number(m.TienCoc), 0);
            const conLaiHD = (trangThaiHD === 'DaHuy' || trangThaiHD === 'HoanThanh' || trangThaiHD === 'KhongDen') ? 0 : Math.max(0, tongTienHD - tienCocHD);
            const soTranDaCoc = allInvoiceMatches.filter(m => m.TrangThai === 'DaCoc').length;
            const ngayTaoStr = hd?.NgayTao ? new Date(hd.NgayTao).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : formatDate(group.matches[0].NgayDa);
            const justBookedBadge = isJustBooked(hd?.NgayTao, trangThaiHD)
                ? `<span style="padding: 3px 9px; border-radius: 999px; font-size: 0.72rem; font-weight: 800; background: #16a34a; color: #fff;">Mới đặt</span>`
                : '';

            const daThanhToanDu100 = (trangThaiHD !== 'DaHuy' && tongTienHD > 0 && tienCocHD >= tongTienHD);

            let invoiceActionsHtml = '';
            if (group.maHoaDon && (trangThaiHD === 'HoanThanh' || daThanhToanDu100)) {
                invoiceActionsHtml += `
                    <button type="button" class="btn-outline-sm" style="background:#eff6ff; color:#2563eb; border-color:#bfdbfe; padding:7px 13px; border-radius:8px; font-weight:700; display:inline-flex; align-items:center; gap:6px;" onclick="printCustomerBookingInvoice('${group.maHoaDon}')">
                        <i class="fa-solid fa-print"></i> Xuất hóa đơn
                    </button>
                `;
            }
            if (group.maHoaDon && soTranDaCoc > 0) {
                invoiceActionsHtml += `
                    <button type="button" class="btn-outline-sm" style="background:#fef2f2; color:#dc2626; border-color:#fecaca; padding:7px 13px; border-radius:8px; font-weight:700; display:inline-flex; align-items:center; gap:6px;" onclick="openCancelInvoiceModal('${group.maHoaDon}')">
                        <i class="fa-solid fa-ban"></i> Hủy lịch hóa đơn (${soTranDaCoc} trận)
                    </button>
                `;
            }
            if (isCollapsedDefault) {
                invoiceActionsHtml += `
                    <button type="button" class="btn-outline-sm" style="background:#ffffff; color:#475569; border-color:#cbd5e1; padding:7px 12px; border-radius:8px; font-weight:600; display:inline-flex; align-items:center; gap:6px;" onclick="toggleInvoiceBody('${bodyId}', this, ${allInvoiceMatches.length})">
                        <i class="fa-solid fa-chevron-down"></i> Xem chi tiết (${allInvoiceMatches.length} trận)
                    </button>
                `;
            }

            let cardsHtml = '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; margin-top: 14px;">';
            group.matches.forEach(item => {
                const sanBong = item.san_bong ? item.san_bong.TenSan : 'Sân không xác định';
                const cumSan = (item.san_bong && item.san_bong.cum_san) ? item.san_bong.cum_san.TenCumSan : '';
                const khungGio = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : 'N/A';

                let actionHtml = '';
                let cardClick = '';
                let cursorStyle = 'default';
                let ticketHint = '';

                if (item.TrangThai === 'DaCoc') {
                    actionHtml = `
                        <div style="display: flex; gap: 8px; margin-top: 12px;">
                            <button type="button" class="btn-outline-sm" style="flex: 1; padding: 9px 10px; border-radius: 10px; background: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;" onclick="event.stopPropagation(); openCustomerRescheduleModal('${item.ID}')">
                                <i class="fa-solid fa-calendar-day"></i><span>Dời lịch</span>
                            </button>
                            <button type="button" class="btn-outline-sm cancel-booking-btn" style="flex: 1; margin-top: 0;" onclick="event.stopPropagation(); openCancelModal('${item.ID}')">
                                <i class="fa-solid fa-ban"></i><span>Hủy trận</span>
                            </button>
                        </div>
                    `;
                    cardClick = `onclick="openTicketModal('phong_trao', '${item.ID}')" title="Nhấn vào để xem Vé điện tử"`;
                    cursorStyle = 'pointer';
                    ticketHint = `<div style="margin-top: 10px; text-align: center; font-size: 0.78rem; color: var(--primary); font-weight: 600;"><i class="fa-solid fa-qrcode"></i> Bấm để xem Vé Điện Tử (#PT-${item.ID})</div>`;
                } else if (item.TrangThai === 'HoanThanh') {
                    const dg = item.danh_gia || item.danhGia || null;
                    if (dg) {
                        const starsHtml = '★'.repeat(Number(dg.SoSao)) + '☆'.repeat(5 - Number(dg.SoSao));
                        actionHtml = `
                            <div style="margin-top: 12px; padding: 9px 12px; border-radius: 10px; background: #f0fdf4; border: 1px solid #bbf7d0; display: flex; justify-content: space-between; align-items: center; font-size: 0.85rem;">
                                <span style="color: #15803d; font-weight: 700;"><i class="fa-solid fa-circle-check"></i> Đã đánh giá</span>
                                <span style="color: #f59e0b; font-weight: 800; letter-spacing: 1px;">${starsHtml} (${dg.SoSao}/5)</span>
                            </div>
                        `;
                    } else {
                        const safeCumSan = (cumSan || 'Cụm sân').replace(/'/g, "\\'");
                        const safeSanBong = (sanBong || 'Sân bóng').replace(/'/g, "\\'");
                        actionHtml = `
                            <button type="button" class="btn-primary" style="width: 100%; margin-top: 12px; padding: 10px 14px; border-radius: 10px; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); border: none; color: #fff; font-weight: 700; font-size: 0.88rem; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer;" onclick="event.stopPropagation(); openCustomerReviewModal('${item.ID}', '${safeCumSan}', '${safeSanBong}', '${formatDate(item.NgayDa)}')">
                                <i class="fa-solid fa-star"></i> Đánh giá cụm sân
                            </button>
                        `;
                    }
                }

                cardsHtml += `
                    <div class="booking-item-card" ${cardClick} style="cursor: ${cursorStyle}; margin-bottom: 0; border: 1px solid #e2e8f0; box-shadow: none;">
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                            <div>
                                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
                                    <h3 style="margin: 0; font-size: 1.05rem; font-weight: 800; color: var(--text-dark);">${sanBong}</h3>
                                    <span style="font-family: monospace; font-size: 0.76rem; font-weight: 700; background: #f1f5f9; color: #475569; padding: 2px 7px; border-radius: 6px;">#PT-${item.ID}</span>
                                </div>
                                <div style="font-size: 0.83rem; color: var(--text-muted); font-weight: 500;"><i class="fa-solid fa-location-dot" style="color: var(--primary); margin-right: 4px;"></i>${cumSan}</div>
                            </div>
                            ${renderBadge(item.TrangThai)}
                        </div>
                        <div style="background: #f8fafc; border: 1px solid #f1f5f9; border-radius: 10px; padding: 12px;">
                            <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 0.85rem;">
                                <span style="color: var(--text-muted);">Ngày đá:</span>
                                <strong>${formatDate(item.NgayDa)}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 0.85rem;">
                                <span style="color: var(--text-muted);">Khung giờ:</span>
                                <strong style="color: var(--primary);">${khungGio}</strong>
                            </div>
                            <div style="display: flex; justify-content: space-between; padding-top: 6px; border-top: 1px dashed #e2e8f0; font-size: 0.85rem;">
                                <span style="color: var(--text-muted);">Giá sân / Đã cọc:</span>
                                <span><strong>${Number(item.TongTien).toLocaleString('vi-VN')}đ</strong> / <strong style="color: #ea580c;">${Number(item.TienCoc).toLocaleString('vi-VN')}đ</strong></span>
                            </div>
                        </div>
                        ${ticketHint}
                        ${actionHtml}
                    </div>
                `;
            });
            cardsHtml += '</div>';

            html += `
                <div style="background: ${visual.bg}; opacity: ${visual.opacity}; border: 1.5px solid #cbd5e1; border-left: 5px solid ${visual.borderLeft}; border-radius: 16px; padding: 20px; margin-bottom: 20px; box-shadow: var(--shadow-sm);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; ${isCollapsedDefault ? '' : 'padding-bottom: 14px; border-bottom: 1px dashed #cbd5e1;'}">
                        <div>
                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
                                <span style="font-size: 1.08rem; font-weight: 800; color: #0f172a;"><i class="fa-solid fa-file-invoice-dollar" style="color: ${visual.borderLeft}; margin-right: 6px;"></i>Hóa đơn đặt sân: <span style="font-family: monospace; color: ${visual.borderLeft};">${maHDDisplay}</span></span>
                                ${renderBadge(trangThaiHD)}
                                ${justBookedBadge}
                                <span style="font-size: 0.8rem; color: #64748b;"><i class="fa-regular fa-clock"></i> Lập lúc: ${ngayTaoStr}</span>
                            </div>
                            <div style="display: flex; flex-wrap: wrap; gap: 16px; font-size: 0.88rem; color: #475569;">
                                <span>Số trận: <strong style="color:#0f172a;">${allInvoiceMatches.length} trận</strong></span>
                                ${(tenKMHD && soTienGiamHD > 0) ? `<span>Khuyến mãi: <strong style="color:#16a34a;"><i class="fa-solid fa-ticket"></i> ${tenKMHD} (-${soTienGiamHD.toLocaleString('vi-VN')}đ)</strong></span>` : ''}
                                <span>Thuế VAT: <strong style="color:#475569;">${thueVATHD.toLocaleString('vi-VN')}đ</strong></span>
                                <span>Tổng hóa đơn: <strong style="color:#0f172a;">${tongTienHD.toLocaleString('vi-VN')}đ</strong></span>
                                <span>${daThanhToanDu100 ? 'Đã thanh toán (100%):' : 'Đã cọc:'} <strong style="color:#047857;">${tienCocHD.toLocaleString('vi-VN')}đ</strong></span>
                                <span>Còn thu tại sân: <strong style="color:#ea580c;">${conLaiHD.toLocaleString('vi-VN')}đ</strong></span>
                            </div>
                        </div>
                        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                            ${invoiceActionsHtml}
                        </div>
                    </div>
                    <div id="${bodyId}" style="display: ${isCollapsedDefault ? 'none' : 'block'};">
                        ${cardsHtml}
                    </div>
                </div>
            `;
        });
    }
    // =========================================================
    // LUỒNG 2: TAB GIẢI ĐẤU
    // =========================================================
    else {
        const giaiDauMap = {};

        allMyBookingsData.forEach(item => {
            const idGiai = item.MaGiaiDau || item.ID_GiaiDau || null;
            if (!idGiai) return;

            if (!giaiDauMap[idGiai]) {
                giaiDauMap[idGiai] = {
                    idGiaiDau: idGiai,
                    maHoaDon: item.MaHoaDonDatSan || null,
                    hoaDonObj: item.hoa_don_dat_san || item.hoaDonDatSan || null,
                    tenGiaiDau: item.giai_dau ? item.giai_dau.TenGiaiDau : 'Giải đấu không xác định',
                    cumSan: (item.san_bong && item.san_bong.cum_san) ? item.san_bong.cum_san.TenCumSan : 'Cụm sân chưa xác định',
                    ngayBatDau: item.giai_dau ? item.giai_dau.NgayBatDau : null,
                    ngayKetThuc: item.giai_dau ? item.giai_dau.NgayKetThuc : null,
                    matches: [],
                    totalCoc: 0,
                    totalTienSanGoc: 0,
                    totalCocKhongDen: 0,
                    soTranDaCoc: 0
                };
            }
            if (!giaiDauMap[idGiai].maHoaDon && item.MaHoaDonDatSan) giaiDauMap[idGiai].maHoaDon = item.MaHoaDonDatSan;
            if (!giaiDauMap[idGiai].hoaDonObj && (item.hoa_don_dat_san || item.hoaDonDatSan)) giaiDauMap[idGiai].hoaDonObj = item.hoa_don_dat_san || item.hoaDonDatSan;
            giaiDauMap[idGiai].matches.push(item);
            giaiDauMap[idGiai].totalCoc += Number(item.TienCoc || 0);

            if (item.TrangThai === 'DaCoc' || item.TrangThai === 'HoanThanh') giaiDauMap[idGiai].totalTienSanGoc += Number(item.TongTien || 0);
            else if (item.TrangThai === 'KhongDen') giaiDauMap[idGiai].totalCocKhongDen += Number(item.TienCoc || 0);

            if (item.TrangThai === 'DaCoc') giaiDauMap[idGiai].soTranDaCoc++;
        });

        const allTournaments = Object.values(giaiDauMap).map(gd => {
            gd.trangThaiHD = gd.hoaDonObj?.TrangThai || (gd.matches.some(m => m.TrangThai === 'DaCoc') ? 'DaCoc' : gd.matches[0]?.TrangThai);
            gd._createdMs = getCreatedTimeMs(gd.hoaDonObj, gd.matches);
            gd._earliestMatchMs = getEarliestActiveMatchMs(gd.matches);
            return gd;
        });

        renderStatusPills(allTournaments);

        const validTournaments = sortInvoiceGroups(allTournaments.filter(gd => {
            const matchStatus = currentBookingStatus === 'All' || gd.trangThaiHD === currentBookingStatus;
            const matchSearch = currentBookingSearch === '' || gd.matches.some(item => {
                const sanBong = item.san_bong ? item.san_bong.TenSan.toLowerCase() : '';
                const cumSan = (item.san_bong && item.san_bong.cum_san) ? item.san_bong.cum_san.TenCumSan.toLowerCase() : '';
                const tenGiai = item.giai_dau ? item.giai_dau.TenGiaiDau.toLowerCase() : '';
                const maHD = String(item.MaHoaDonDatSan || '').toLowerCase();
                return sanBong.includes(currentBookingSearch) || cumSan.includes(currentBookingSearch) || tenGiai.includes(currentBookingSearch) || maHD.includes(currentBookingSearch);
            });
            const matchDate = !currentBookingDate || (gd.ngayBatDau && gd.ngayKetThuc && currentBookingDate >= gd.ngayBatDau && currentBookingDate <= gd.ngayKetThuc);
            return matchStatus && matchSearch && matchDate;
        }));

        if (validTournaments.length === 0) {
            container.innerHTML = `<div class="schedule-container" style="padding: 50px 20px; text-align: center; background: white; border-radius: 16px; border: 1px dashed #cbd5e1;"><i class="fa-regular fa-calendar-xmark" style="font-size: 3rem; color: #cbd5e1; margin-bottom: 14px;"></i><p style="color: var(--text-muted); font-size: 1rem; font-weight: 500;">Không tìm thấy lịch đặt giải đấu nào.</p></div>`;
            return;
        }

        validTournaments.forEach((gd, idx) => {
            let actionTourHtml = '';
            let cardClick = '';
            let cursorStyle = 'default';

            const trangThaiHDTour = gd.trangThaiHD;
            const visual = getInvoiceVisualStyle(trangThaiHDTour, true);
            const isCollapsedDefault = (trangThaiHDTour === 'DaHuy' || trangThaiHDTour === 'KhongDen');
            const bodyId = `inv-body-gd-${idx}`;

            const thoiGianGiaiDau = (gd.ngayBatDau && gd.ngayKetThuc)
                ? `Thời gian diễn ra: <strong style="color: #0f172a;">${formatDate(gd.ngayBatDau)} - ${formatDate(gd.ngayKetThuc)}</strong>`
                : 'Thời gian: Đang cập nhật';

            const firstMatch = gd.matches[0];
            const trangThaiGiaiDauGoc = firstMatch && firstMatch.giai_dau ? firstMatch.giai_dau.TrangThai : '';
            const isTourCompleted = (trangThaiGiaiDauGoc === 'HoanThanh') || (gd.matches.length > 0 && gd.matches.every(m => m.TrangThai !== 'DaCoc') && gd.matches.some(m => m.TrangThai === 'HoanThanh'));

            const matchedWithReview = gd.matches.find(m => m.danh_gia || m.danhGia);
            const existingTourReview = matchedWithReview ? (matchedWithReview.danh_gia || matchedWithReview.danhGia) : null;
            const representativeMatch = gd.matches.find(m => m.TrangThai === 'HoanThanh') || firstMatch;

            const hdTour = gd.hoaDonObj;
            const thueVATHDTour = hdTour ? Number(hdTour.ThueVAT || 0) : Math.floor((gd.totalTienSanGoc * 0.08) / 1000) * 1000;
            const tongTienHDTour = hdTour ? Number(hdTour.TongTien ?? hdTour.TongTienSan) : (gd.totalTienSanGoc + thueVATHDTour + gd.totalCocKhongDen);
            const conLaiHDTour = (trangThaiHDTour === 'DaHuy' || trangThaiHDTour === 'HoanThanh' || trangThaiHDTour === 'KhongDen') ? 0 : Math.max(0, tongTienHDTour - gd.totalCoc);
            const daThanhToanDu100Tour = (trangThaiHDTour !== 'DaHuy' && tongTienHDTour > 0 && gd.totalCoc >= tongTienHDTour);

            const btnExportInvoiceTour = (gd.maHoaDon && (trangThaiHDTour === 'HoanThanh' || daThanhToanDu100Tour))
                ? `<button type="button" class="btn-outline-sm" style="background:#eff6ff; color:#2563eb; border-color:#bfdbfe; padding:7px 13px; border-radius:8px; font-weight:700;" onclick="event.stopPropagation(); printCustomerBookingInvoice('${gd.maHoaDon}')"><i class="fa-solid fa-print"></i> Xuất hóa đơn</button>`
                : '';

            const btnCollapseTour = isCollapsedDefault
                ? `<button type="button" class="btn-outline-sm" style="background:#ffffff; color:#475569; border-color:#cbd5e1; padding:7px 12px; border-radius:8px; font-weight:600; display:inline-flex; align-items:center; gap:6px;" onclick="event.stopPropagation(); toggleInvoiceBody('${bodyId}', this, ${gd.matches.length})"><i class="fa-solid fa-chevron-down"></i> Xem chi tiết (${gd.matches.length} trận)</button>`
                : '';

            if (gd.soTranDaCoc > 0) {
                actionTourHtml = `<div style="display:flex; gap:8px; flex-wrap:wrap;">${btnExportInvoiceTour}<button class="btn-cancel-tour" onclick="event.stopPropagation(); openCancelTourModal('${gd.idGiaiDau}')"><i class="fa-solid fa-ban"></i><span>Hủy lịch giải (${gd.soTranDaCoc} trận)</span></button>${btnCollapseTour}</div>`;
                cardClick = `onclick="openTicketModal('giai_dau', '${gd.idGiaiDau}')" title="Nhấn vào để xem Vé Tổng Giải Đấu"`;
                cursorStyle = 'pointer';
            } else if (existingTourReview) {
                const starsHtml = '★'.repeat(Number(existingTourReview.SoSao)) + '☆'.repeat(5 - Number(existingTourReview.SoSao));
                actionTourHtml = `
                    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        ${btnExportInvoiceTour}
                        <div style="padding: 8px 14px; border-radius: 10px; background: #f0fdf4; border: 1px solid #bbf7d0; display: inline-flex; align-items: center; gap: 10px; font-size: 0.85rem;">
                            <span style="color: #15803d; font-weight: 700;"><i class="fa-solid fa-circle-check"></i> Đã đánh giá</span>
                            <span style="color: #f59e0b; font-weight: 800; letter-spacing: 1px;">${starsHtml} (${existingTourReview.SoSao}/5)</span>
                        </div>
                        ${btnCollapseTour}
                    </div>
                `;
            } else if (isTourCompleted && representativeMatch) {
                const safeCumSan = (gd.cumSan || 'Cụm sân').replace(/'/g, "\\'");
                const safeTenGiai = (`Giải đấu: ${gd.tenGiaiDau}`).replace(/'/g, "\\'");
                const rangeDateStr = (gd.ngayBatDau && gd.ngayKetThuc) ? `${formatDate(gd.ngayBatDau)} - ${formatDate(gd.ngayKetThuc)}` : '';
                actionTourHtml = `
                    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        ${btnExportInvoiceTour}
                        <button type="button" class="btn-primary" style="padding: 9px 16px; border-radius: 10px; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); border: none; color: #fff; font-weight: 700; font-size: 0.88rem; display: inline-flex; align-items: center; gap: 8px; cursor: pointer;" onclick="event.stopPropagation(); openCustomerReviewModal('${representativeMatch.ID}', '${safeCumSan}', '${safeTenGiai}', '${rangeDateStr}')">
                            <i class="fa-solid fa-star"></i> Đánh giá cụm sân
                        </button>
                        ${btnCollapseTour}
                    </div>
                `;
            } else {
                actionTourHtml = `<div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">${btnExportInvoiceTour}${btnCollapseTour}</div>`;
            }

            const justBookedBadge = isJustBooked(gd.hoaDonObj?.NgayTao, trangThaiHDTour)
                ? `<span style="padding: 3px 9px; border-radius: 999px; font-size: 0.72rem; font-weight: 800; background: #4338ca; color: #fff; margin-left: 8px;">Mới đặt</span>`
                : '';

            
            gd.matches.sort((a, b) => {
                const pA = STATUS_PRIORITY[a.TrangThai] || 99;
                const pB = STATUS_PRIORITY[b.TrangThai] || 99;
                if (pA !== pB) return pA - pB;
                const timeA = new Date(a.NgayDa + 'T' + (a.khung_gio ? a.khung_gio.GioBatDau : '00:00:00')).getTime();
                const timeB = new Date(b.NgayDa + 'T' + (b.khung_gio ? b.khung_gio.GioBatDau : '00:00:00')).getTime();
                return timeA - timeB;
            });

            let rowsHtml = '';
            gd.matches.forEach((m, index) => {
                const timeStr = m.khung_gio ? `${m.khung_gio.GioBatDau.substring(0,5)} - ${m.khung_gio.GioKetThuc.substring(0,5)}` : '';
                const isExtra = index >= 4;
                const displayStyle = isExtra ? 'display: none;' : '';
                const rowClass = `tour-match-${gd.idGiaiDau} ${isExtra ? 'extra-match' : ''}`;
                const rescheduleBtnHtml = m.TrangThai === 'DaCoc'
                    ? `<button type="button" class="btn-outline-sm" style="background:#eff6ff; color:#2563eb; border-color:#bfdbfe; padding:5px 10px; border-radius:8px; font-size:0.8rem; font-weight:700; white-space:nowrap;" onclick="event.stopPropagation(); openCustomerRescheduleModal('${m.ID}')"><i class="fa-solid fa-calendar-day"></i> Dời lịch</button>`
                    : `<span style="font-size:0.8rem; color:#94a3b8;">-</span>`;

                rowsHtml += `
                <tr class="${rowClass}" style="${displayStyle}">
                    <td style="text-align: center;"><strong>${m.san_bong ? m.san_bong.TenSan : ''}</strong><br><span style="font-size: 0.8rem; color: var(--text-muted);">${m.san_bong && m.san_bong.cum_san ? m.san_bong.cum_san.TenCumSan : ''}</span></td>
                    <td style="text-align: center; font-weight: 500;">${formatDate(m.NgayDa)}</td>
                    <td style="text-align: center;"><strong style="color: var(--primary);">${timeStr}</strong></td>
                    <td style="text-align: center; font-weight: 600; color: #0f172a;">${Number(m.TongTien).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align: center; font-weight: 700; color: #ea580c;">${Number(m.TienCoc).toLocaleString('vi-VN')}đ</td>
                    <td style="text-align: center;">${renderBadge(m.TrangThai)}</td>
                    <td style="text-align: center;">${rescheduleBtnHtml}</td>
                </tr>
                `;
            });

            let toggleBtnHtml = '';
            if (gd.matches.length > 4) {
                toggleBtnHtml = `
                <div style="text-align: center; padding: 12px; background: #f8fafc; border-top: 1px dashed var(--border);">
                    <button type="button" class="btn-outline-sm" data-expanded="false" onclick="event.stopPropagation(); toggleTourMatches('${gd.idGiaiDau}', this)" style="border-radius: 20px; padding: 6px 16px; font-size: 0.85rem; background: white;">
                        Hiển thị tất cả (${gd.matches.length} trận) <i class="fa-solid fa-chevron-down" style="margin-left: 4px;"></i>
                    </button>
                </div>
                `;
            }

            html += `
                <div class="booking-item-card" ${cardClick} style="cursor: ${cursorStyle}; background: ${visual.bg}; opacity: ${visual.opacity}; border-left: 5px solid ${visual.borderLeft}; padding: 22px; margin-bottom: 20px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; ${isCollapsedDefault ? '' : 'margin-bottom: 18px; border-bottom: 1px dashed var(--border); padding-bottom: 16px;'} flex-wrap: wrap; gap: 14px;">
                        <div>
                            <h3 style="margin: 0 0 8px 0; font-size: 1.2rem; font-weight: 800; color: #312e81; display: flex; align-items: center; flex-wrap: wrap;">
                                <i class="fa-solid fa-trophy" style="margin-right: 8px; color: ${visual.borderLeft};"></i> Giải đấu: ${gd.tenGiaiDau}
                                ${gd.maHoaDon ? `<span style="font-family:monospace; font-size:0.85rem; background:#eef2ff; color:#4338ca; padding:3px 9px; border-radius:6px; margin-left:8px;">HĐ #${gd.maHoaDon}</span>` : ''}
                                <span style="margin-left: 10px;">${renderBadge(trangThaiHDTour)}</span>
                                ${justBookedBadge}
                            </h3>
                            <div style="display: flex; flex-wrap: wrap; gap: 16px; font-size: 0.88rem; color: var(--text-muted); margin-top: 6px;">
                                <span><i class="fa-solid fa-location-dot" style="color: var(--primary);"></i> <strong style="color: var(--text-dark);">${gd.cumSan}</strong></span>
                                <span><i class="fa-regular fa-calendar"></i> ${thoiGianGiaiDau}</span>
                                <span><i class="fa-solid fa-futbol"></i> Số trận: <strong style="color: #0f172a;">${gd.matches.length} trận</strong></span>
                                <span>Tiền sân gốc: <strong style="color: #0f172a;">${gd.totalTienSanGoc.toLocaleString('vi-VN')}đ</strong></span>
                                ${gd.totalCocKhongDen > 0 ? `<span>Cọc trận không đến: <strong style="color: #64748b;">${gd.totalCocKhongDen.toLocaleString('vi-VN')}đ</strong></span>` : ''}
                                <span>Thuế VAT: <strong style="color: #475569;">${thueVATHDTour.toLocaleString('vi-VN')}đ</strong></span>
                                <span>Tổng HĐ: <strong style="color: #0f172a;">${tongTienHDTour.toLocaleString('vi-VN')}đ</strong></span>
                                <span>Tổng cọc: <strong style="color: #047857;">${gd.totalCoc.toLocaleString('vi-VN')}đ</strong></span>
                                <span>Còn thu tại sân: <strong style="color: #ea580c;">${conLaiHDTour.toLocaleString('vi-VN')}đ</strong></span>
                            </div>
                        </div>
                        ${actionTourHtml}
                    </div>

                    <div id="${bodyId}" style="display: ${isCollapsedDefault ? 'none' : 'block'}; margin-top: ${isCollapsedDefault ? '14px' : '0'};">
                        <div class="table-responsive" style="border: 1px solid var(--border); border-radius: 12px; overflow: hidden;">
                            <table class="admin-table" style="font-size: 0.9rem; margin: 0; min-width: 100%; border: none;">
                                <thead style="background: #f8fafc;">
                                    <tr>
                                        <th style="text-align: center;">Sân bóng</th>
                                        <th style="text-align: center;">Ngày đá</th>
                                        <th style="text-align: center;">Khung giờ</th>
                                        <th style="text-align: center;">Đơn giá</th>
                                        <th style="text-align: center;">Tiền cọc</th>
                                        <th style="text-align: center;">Trạng thái</th>
                                        <th style="text-align: center;">Thao tác</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${rowsHtml}
                                </tbody>
                            </table>
                            ${toggleBtnHtml}
                        </div>
                    </div>
                </div>
            `;
        });
    }

    container.innerHTML = html;
}

// ======================================================
// HỦY HÓA ĐƠN ĐẶT SÂN PHONG TRÀO (CHỌN 1, NHIỀU HOẶC TOÀN BỘ TRẬN)
// ======================================================
let customerCancelInvoiceContext = {
    maHoaDon: null,
    daCocMatches: []
};

window.openCancelInvoiceModal = function(maHoaDon) {
    const daCocMatches = allMyBookingsData
        .filter(b => String(b.MaHoaDonDatSan) === String(maHoaDon) && b.TrangThai === 'DaCoc')
        .sort((a, b) => {
            const dCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dCmp !== 0) return dCmp;
            return (a.khung_gio?.GioBatDau || '').localeCompare(b.khung_gio?.GioBatDau || '');
        });

    if (daCocMatches.length === 0) {
        return showToast('Hóa đơn này không còn trận nào ở trạng thái Đã cọc để hủy!');
    }

    customerCancelInvoiceContext = {
        maHoaDon,
        daCocMatches
    };

    let modal = document.getElementById('cust-cancel-invoice-multi-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cust-cancel-invoice-multi-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCancelInvoiceModal();
        };
        document.body.appendChild(modal);
    }

    const matchListHtml = daCocMatches.map(m => {
        const maDS = m.MaDatSan || m.ID;
        const tenSan = m.san_bong ? m.san_bong.TenSan : 'Sân bóng';
        const cumSan = (m.san_bong && m.san_bong.cum_san) ? m.san_bong.cum_san.TenCumSan : '';
        const ngayStr = m.NgayDa ? m.NgayDa.split('-').reverse().join('/') : '';
        const gioStr = m.khung_gio ? `${m.khung_gio.GioBatDau.substring(0, 5)} - ${m.khung_gio.GioKetThuc.substring(0, 5)}` : '';
        const cocVal = Number(m.TienCoc || 0);

        return `
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px; background: #ffffff; cursor: pointer; margin-bottom: 8px; transition: 0.15s;" onmouseover="this.style.borderColor='#ef4444'" onmouseout="this.style.borderColor='#cbd5e1'">
                <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                    <input type="checkbox" class="cust-inv-cancel-cb" value="${maDS}" data-coc="${cocVal}" data-label="#PT-${maDS} • ${tenSan} (${gioStr} ngày ${ngayStr})" checked onchange="handleCustomerInvoiceCancelSelectionChange()" style="width: 17px; height: 17px; accent-color: #ef4444; cursor: pointer; flex-shrink: 0;">
                    <div style="min-width: 0;">
                        <div style="font-size: 0.88rem; font-weight: 700; color: #0f172a;">
                            <span style="font-family: monospace; color: #dc2626;">#PT-${maDS}</span> &bull; ${tenSan}
                            ${cumSan ? `<span style="font-weight: 500; color: #64748b; font-size: 0.78rem;">(${cumSan})</span>` : ''}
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

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 540px; width: 94%; padding: 22px 24px; text-align: left; border-radius: 16px; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0;">
                <div>
                    <h3 style="margin: 0; font-size: 1.16rem; color: #0f172a; font-weight: 800;">
                        <i class="fa-solid fa-file-circle-xmark" style="color: #ef4444; margin-right: 6px;"></i>Hủy lịch đặt sân — HĐ #${maHoaDon}
                    </h3>
                    <div style="font-size: 0.82rem; color: #64748b; margin-top: 2px;">
                        Đá phong trào &bull; <span style="color:#16a34a; font-weight:700;">Hoàn 100% cọc về Ví (trước 10 tiếng)</span>
                    </div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; color: #64748b; font-size: 1.2rem;" onclick="closeCancelInvoiceModal()"></i>
            </div>

            <div id="cust-inv-cancel-alert" class="modal-alert" style="display: none; margin-bottom: 10px;"></div>

            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 0.85rem; font-weight: 700; color: #334155;">
                    Chọn các trận muốn hủy (<span id="cust-inv-selected-count">${daCocMatches.length}</span>/${daCocMatches.length} trận):
                </span>
                <div style="display: flex; gap: 6px;">
                    <button type="button" onclick="toggleAllCustomerInvoiceCancel(true)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-weight: 600; cursor: pointer;">Chọn tất cả</button>
                    <button type="button" onclick="toggleAllCustomerInvoiceCancel(false)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #64748b; font-weight: 600; cursor: pointer;">Bỏ chọn hết</button>
                </div>
            </div>

            <div style="max-height: 240px; overflow-y: auto; padding-right: 4px; margin-bottom: 12px;">
                ${matchListHtml}
            </div>

            <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div id="cust-inv-mode-badge" style="font-size: 0.78rem; font-weight: 700; color: #dc2626; text-transform: uppercase;">Hủy toàn bộ hóa đơn</div>
                    <div style="font-size: 0.82rem; color: #64748b;">Tổng tiền cọc hoàn về ví:</div>
                </div>
                <strong id="cust-inv-total-refund" style="font-size: 1.2rem; font-weight: 800; color: #dc2626;">0đ</strong>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 20px; border-radius: 10px;" onclick="closeCancelInvoiceModal()">Đóng</button>
                <button type="button" id="btn-cust-continue-inv-cancel" class="btn-primary" style="width: auto; padding: 10px 22px; border-radius: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="openCustomerInvoiceFinalConfirmModal()">
                    <i class="fa-solid fa-check"></i> Tiếp tục Hủy & Hoàn cọc
                </button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
    handleCustomerInvoiceCancelSelectionChange();
};

window.closeCancelInvoiceModal = function() {
    const modal = document.getElementById('cust-cancel-invoice-multi-modal');
    if (modal) modal.style.display = 'none';
};

window.toggleAllCustomerInvoiceCancel = function(checked) {
    document.querySelectorAll('.cust-inv-cancel-cb').forEach(cb => { cb.checked = checked; });
    handleCustomerInvoiceCancelSelectionChange();
};

window.handleCustomerInvoiceCancelSelectionChange = function() {
    const checkboxes = Array.from(document.querySelectorAll('.cust-inv-cancel-cb'));
    const checkedBoxes = checkboxes.filter(cb => cb.checked);
    const selectedCount = checkedBoxes.length;
    const totalCount = customerCancelInvoiceContext.daCocMatches.length;
    const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);

    const countEl = document.getElementById('cust-inv-selected-count');
    const refundEl = document.getElementById('cust-inv-total-refund');
    const modeEl = document.getElementById('cust-inv-mode-badge');
    const btnContinue = document.getElementById('btn-cust-continue-inv-cancel');

    if (countEl) countEl.textContent = selectedCount;
    if (refundEl) refundEl.textContent = totalRefund.toLocaleString('vi-VN') + 'đ';

    if (modeEl) {
        if (selectedCount === 0) {
            modeEl.textContent = 'Chưa chọn trận nào';
        } else if (selectedCount === totalCount) {
            modeEl.textContent = `Hủy toàn bộ hóa đơn (${selectedCount} trận)`;
        } else {
            modeEl.textContent = `Hủy ${selectedCount}/${totalCount} trận (Giữ lại ${totalCount - selectedCount} trận)`;
        }
    }

    const isDisabled = (selectedCount === 0);
    if (btnContinue) {
        btnContinue.disabled = isDisabled;
        btnContinue.style.opacity = isDisabled ? '0.5' : '1';
        btnContinue.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
    }
};

window.openCustomerInvoiceFinalConfirmModal = function() {
    const checkedBoxes = Array.from(document.querySelectorAll('.cust-inv-cancel-cb:checked'));
    if (checkedBoxes.length === 0) return;

    const selectedCount = checkedBoxes.length;
    const totalCount = customerCancelInvoiceContext.daCocMatches.length;
    const remainingCount = totalCount - selectedCount;
    const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);
    const labelsHtml = checkedBoxes.map(cb => `<li style="margin-bottom: 4px;">${cb.getAttribute('data-label')}</li>`).join('');

    let confirmModal = document.getElementById('cust-inv-final-confirm-modal');
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'cust-inv-final-confirm-modal';
        confirmModal.className = 'modal-overlay';
        confirmModal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        document.body.appendChild(confirmModal);
    }

    confirmModal.innerHTML = `
        <div class="modal-content" style="max-width: 460px; width: 92%; text-align: center; padding: 26px 24px; border-radius: 16px;">
            <div style="width: 64px; height: 64px; border-radius: 50%; background: #fef2f2; color: #ef4444; border: 2px solid #fecaca; display: inline-flex; align-items: center; justify-content: center; font-size: 1.9rem; margin-bottom: 12px;">
                <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <h3 style="margin: 0 0 8px 0; font-size: 1.25rem; font-weight: 800; color: #0f172a;">Xác nhận hủy lịch đặt sân?</h3>
            <p style="color: #475569; font-size: 0.9rem; line-height: 1.5; margin-bottom: 14px;">
                Bạn có chắc chắn muốn hủy <strong>${remainingCount === 0 ? `toàn bộ ${selectedCount} trận` : `${selectedCount} trận đã chọn (giữ lại ${remainingCount} trận)`}</strong> trong hóa đơn <strong>#${customerCancelInvoiceContext.maHoaDon}</strong> không?
            </p>
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; text-align: left; font-size: 0.83rem; color: #334155; max-height: 140px; overflow-y: auto; margin-bottom: 14px;">
                <ul style="margin: 0; padding-left: 18px;">${labelsHtml}</ul>
            </div>
            <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 10px 14px; margin-bottom: 20px; font-size: 0.88rem; color: #065f46;">
                Tổng tiền cọc hoàn về Ví điện tử:
                <strong style="font-size: 1.08rem; color: #047857; display: block; margin-top: 2px;">+${totalRefund.toLocaleString('vi-VN')}đ</strong>
            </div>
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" id="btn-cust-back-inv-cancel" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('cust-inv-final-confirm-modal').style.display='none'">Quay lại</button>
                <button type="button" id="btn-cust-confirm-cancel-invoice" class="btn-primary" style="flex: 1.3; padding: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="executeCancelInvoiceCustomer()">
                    <i class="fa-solid fa-check"></i> Chắc chắn hủy
                </button>
            </div>
        </div>
    `;
    confirmModal.style.display = 'flex';
};

window.executeCancelInvoiceCustomer = async function() {
    const maHoaDon = customerCancelInvoiceContext.maHoaDon;
    if (!maHoaDon) return;

    const selectedIds = Array.from(document.querySelectorAll('.cust-inv-cancel-cb:checked')).map(cb => cb.value);
    if (selectedIds.length === 0) return;

    const btn = document.getElementById('btn-cust-confirm-cancel-invoice');
    const btnBack = document.getElementById('btn-cust-back-inv-cancel');
    if (btn) {
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.style.cursor = 'not-allowed';
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }
    if (btnBack) {
        btnBack.disabled = true;
        btnBack.style.opacity = '0.5';
        btnBack.style.cursor = 'not-allowed';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/hoa-don-dat-san/${maHoaDon}/huy`, {
            method: 'PUT',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Socket-ID': window.Echo ? window.Echo.socketId() : ''
            },
            body: JSON.stringify({ ma_dat_sans: selectedIds })
        });
        const data = await res.json();

        const finalModal = document.getElementById('cust-inv-final-confirm-modal');
        if (finalModal) finalModal.style.display = 'none';

        if (res.ok && data.success) {
            closeCancelInvoiceModal();
            syncUserWallet();
            loadMyBookingsData();
            showToast(data.message || 'Hủy lịch đặt sân thành công!');
        } else {
            const errMsg = data.message || 'Không thể hủy hóa đơn!';
            if (isOverdueCancelError(errMsg)) {
                closeCancelInvoiceModal();
                showCancelOverdueModal(errMsg, data);
            } else {
                const alertBox = document.getElementById('cust-inv-cancel-alert');
                if (alertBox) {
                    alertBox.textContent = errMsg;
                    alertBox.className = 'modal-alert error';
                    alertBox.style.display = 'block';
                }
            }
        }
    } catch (e) {
        const finalModal = document.getElementById('cust-inv-final-confirm-modal');
        if (finalModal) finalModal.style.display = 'none';
        const alertBox = document.getElementById('cust-inv-cancel-alert');
        if (alertBox) {
            alertBox.textContent = 'Lỗi kết nối máy chủ!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.cursor = 'pointer';
            btn.innerHTML = '<i class="fa-solid fa-check"></i> Chắc chắn hủy';
        }
        if (btnBack) {
            btnBack.disabled = false;
            btnBack.style.opacity = '1';
            btnBack.style.cursor = 'pointer';
        }
    }
};

window.printCustomerBookingInvoice = async function(maHoaDon) {
    try {
        const res = await fetch(`${API_BASE_URL}/hoa-don-dat-san/${maHoaDon}`);
        const json = await res.json();
        if (!json.success || !json.data) {
            showToast(json.message || 'Không tìm thấy hóa đơn!');
            return;
        }
        const hd = json.data;
        const listDatSan = [...(hd.dat_sans || hd.datSans || [])].sort((a, b) => {
            const dateCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dateCmp !== 0) return dateCmp;
            const timeA = a.khung_gio?.GioBatDau || '';
            const timeB = b.khung_gio?.GioBatDau || '';
            return timeA.localeCompare(timeB);
        });

        const user = JSON.parse(sessionStorage.getItem('dn_football_user')) || {};
        const first = listDatSan[0] || {};
        const tenKhach = hd.nguoi_dung?.HoTen || first.TenNguoiDat || user.HoTen || 'Khách hàng';
        const sdtKhach = hd.nguoi_dung?.SoDienThoai || first.SDTNguoiDat || user.SoDienThoai || 'N/A';
        const emailKhach = hd.nguoi_dung?.Email || first.EmailNguoiDat || user.Email || '';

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

        const badgeTrangThaiHD = daTatToanXong
            ? `<span style="background:#d1fae5; color:#065f46; border:1px solid #6ee7b7; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ THANH TOÁN ĐỦ 100%</span>`
            : (hd.TrangThai === 'DaHuy'
                ? `<span style="background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ HỦY HÓA ĐƠN</span>`
                : `<span style="background:#fef3c7; color:#92400e; border:1px solid #fde68a; padding:4px 10px; border-radius:4px; font-size:12px; font-weight:800; display:inline-block; margin-top:4px;">ĐÃ ĐẶT CỌC GIỮ SÂN</span>`);

        const printWin = window.open('', '_blank', 'width=900,height=780');
        if (!printWin) return showToast('Vui lòng cho phép mở cửa sổ Pop-up để in hóa đơn!');

        printWin.document.write(`
            <!DOCTYPE html>
            <html lang="vi">
            <head>
                <meta charset="UTF-8">
                <title>Hóa đơn dịch vụ đặt sân #${hd.MaHoaDonDatSan} - DN Football</title>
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
                            <div class="doc-title">HÓA ĐƠN DỊCH VỤ ĐẶT SÂN</div>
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
        showToast('Lỗi tải hóa đơn!');
    }
};

function toggleTourMatches(idGiaiDau, btnElement) {
    const extraRows = document.querySelectorAll(`.tour-match-${idGiaiDau}.extra-match`);
    const isExpanded = btnElement.getAttribute('data-expanded') === 'true';

    if (isExpanded) {
        // Thu gọn lại
        extraRows.forEach(row => row.style.display = 'none');
        btnElement.innerHTML = `Hiển thị tất cả <i class="fa-solid fa-chevron-down" style="margin-left: 4px;"></i>`;
        btnElement.setAttribute('data-expanded', 'false');
    } else {
        // Mở rộng ra
        extraRows.forEach(row => row.style.display = 'table-row');
        btnElement.innerHTML = `Thu gọn <i class="fa-solid fa-chevron-up" style="margin-left: 4px;"></i>`;
        btnElement.setAttribute('data-expanded', 'true');
    }
}

// ======================================================
// LOGIC MODAL HỦY LỊCH GIẢI ĐẤU (CHỌN 1, NHIỀU HOẶC TOÀN BỘ TRẬN - TỐI THIỂU 5 TRẬN)
// ======================================================
let customerCancelTourContext = {
    idGiaiDau: null,
    tenGiaiDau: '',
    maHoaDon: null,
    totalActiveCount: 0, // Tổng số trận đang hoạt động (DaCoc + HoanThanh)
    daCocMatches: []
};

function openCancelTourModal(idGiaiDau) {
    const tourMatches = allMyBookingsData.filter(b => String(b.MaGiaiDau || b.ID_GiaiDau) === String(idGiaiDau));
    const daCocMatches = tourMatches
        .filter(b => b.TrangThai === 'DaCoc')
        .sort((a, b) => {
            const dCmp = String(a.NgayDa || '').localeCompare(String(b.NgayDa || ''));
            if (dCmp !== 0) return dCmp;
            return (a.khung_gio?.GioBatDau || '').localeCompare(b.khung_gio?.GioBatDau || '');
        });

    if (daCocMatches.length === 0) {
        return showToast('Giải đấu này không còn trận nào ở trạng thái Đã cọc để hủy!');
    }

    const totalActiveCount = tourMatches.filter(b => b.TrangThai === 'DaCoc' || b.TrangThai === 'HoanThanh').length;
    const first = daCocMatches[0];
    const tenGiaiDau = first.giai_dau ? first.giai_dau.TenGiaiDau : `Giải đấu #${idGiaiDau}`;
    const maHoaDon = first.MaHoaDonDatSan || null;

    customerCancelTourContext = {
        idGiaiDau,
        tenGiaiDau,
        maHoaDon,
        totalActiveCount,
        daCocMatches
    };

    let modal = document.getElementById('cust-cancel-tour-multi-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cust-cancel-tour-multi-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCancelTourModal();
        };
        document.body.appendChild(modal);
    }

    const matchListHtml = daCocMatches.map(m => {
        const maDS = m.MaDatSan || m.ID;
        const tenSan = m.san_bong ? m.san_bong.TenSan : 'Sân bóng';
        const ngayStr = m.NgayDa ? m.NgayDa.split('-').reverse().join('/') : '';
        const gioStr = m.khung_gio ? `${m.khung_gio.GioBatDau.substring(0, 5)} - ${m.khung_gio.GioKetThuc.substring(0, 5)}` : '';
        const cocVal = Number(m.TienCoc || 0);

        return `
            <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px; background: #ffffff; cursor: pointer; margin-bottom: 8px; transition: 0.15s;" onmouseover="this.style.borderColor='#ef4444'" onmouseout="this.style.borderColor='#cbd5e1'">
                <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                    <input type="checkbox" class="cust-tour-cancel-cb" value="${maDS}" data-coc="${cocVal}" data-label="${tenSan} (${gioStr} ngày ${ngayStr})" checked onchange="handleCustomerTourCancelSelectionChange()" style="width: 17px; height: 17px; accent-color: #ef4444; cursor: pointer; flex-shrink: 0;">
                    <div style="min-width: 0;">
                        <div style="font-size: 0.88rem; font-weight: 700; color: #0f172a;">
                            <span style="font-family: monospace; color: #dc2626;">#GD-${idGiaiDau}</span> &bull; ${tenSan}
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

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 540px; width: 94%; padding: 22px 24px; text-align: left; border-radius: 16px; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0;">
                <div>
                    <h3 style="margin: 0; font-size: 1.16rem; color: #0f172a; font-weight: 800;">
                        <i class="fa-solid fa-file-circle-xmark" style="color: #ef4444; margin-right: 6px;"></i>Hủy lịch giải đấu ${maHoaDon ? `— HĐ #${maHoaDon}` : ''}
                    </h3>
                    <div style="font-size: 0.82rem; color: #64748b; margin-top: 2px;">
                        Giải: <strong style="color: #4338ca;">${tenGiaiDau}</strong> &bull; <span style="color:#16a34a; font-weight:700;">Hoàn 100% cọc về Ví</span>
                    </div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; color: #64748b; font-size: 1.2rem;" onclick="closeCancelTourModal()"></i>
            </div>

            <div style="background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 8px; padding: 8px 12px; margin-bottom: 12px; font-size: 0.8rem; color: #92400e;">
                <i class="fa-solid fa-circle-info"></i> <strong>Quy định giải đấu:</strong> Sau khi hủy lẻ, giải đấu phải còn <strong>tối thiểu 5 trận</strong> (hoặc chọn <strong>hủy toàn bộ</strong>). Áp dụng trước ngày đá tối thiểu 7 ngày.
            </div>

            <div id="cust-tour-cancel-alert" class="modal-alert" style="display: none; margin-bottom: 10px;"></div>

            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 0.85rem; font-weight: 700; color: #334155;">
                    Chọn các trận muốn hủy (<span id="cust-tour-selected-count">${daCocMatches.length}</span>/${daCocMatches.length} trận):
                </span>
                <div style="display: flex; gap: 6px;">
                    <button type="button" onclick="toggleAllCustomerTourCancel(true)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; font-weight: 600; cursor: pointer;">Chọn tất cả</button>
                    <button type="button" onclick="toggleAllCustomerTourCancel(false)" style="font-size: 0.76rem; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #64748b; font-weight: 600; cursor: pointer;">Bỏ chọn hết</button>
                </div>
            </div>

            <div style="max-height: 240px; overflow-y: auto; padding-right: 4px; margin-bottom: 12px;">
                ${matchListHtml}
            </div>

            <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div id="cust-tour-mode-badge" style="font-size: 0.78rem; font-weight: 700; color: #dc2626; text-transform: uppercase;">Hủy toàn bộ giải đấu</div>
                    <div style="font-size: 0.82rem; color: #64748b;">Tổng tiền cọc hoàn về ví:</div>
                </div>
                <strong id="cust-tour-total-refund" style="font-size: 1.2rem; font-weight: 800; color: #dc2626;">0đ</strong>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 20px; border-radius: 10px;" onclick="closeCancelTourModal()">Đóng</button>
                <button type="button" id="btn-cust-continue-tour-cancel" class="btn-primary" style="width: auto; padding: 10px 22px; border-radius: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="openCustomerTourFinalConfirmModal()">
                    <i class="fa-solid fa-check"></i> Tiếp tục Hủy & Hoàn cọc
                </button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
    handleCustomerTourCancelSelectionChange();
}

function closeCancelTourModal() {
    const modal = document.getElementById('cust-cancel-tour-multi-modal');
    if (modal) modal.style.display = 'none';
}

window.toggleAllCustomerTourCancel = function(checked) {
    document.querySelectorAll('.cust-tour-cancel-cb').forEach(cb => { cb.checked = checked; });
    handleCustomerTourCancelSelectionChange();
};

window.handleCustomerTourCancelSelectionChange = function() {
    const checkboxes = Array.from(document.querySelectorAll('.cust-tour-cancel-cb'));
    const checkedBoxes = checkboxes.filter(cb => cb.checked);
    const selectedCount = checkedBoxes.length;
    const remainingActive = customerCancelTourContext.totalActiveCount - selectedCount;
    const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);

    const countEl = document.getElementById('cust-tour-selected-count');
    const refundEl = document.getElementById('cust-tour-total-refund');
    const modeEl = document.getElementById('cust-tour-mode-badge');
    const alertBox = document.getElementById('cust-tour-cancel-alert');
    const btnContinue = document.getElementById('btn-cust-continue-tour-cancel');

    if (countEl) countEl.textContent = selectedCount;
    if (refundEl) refundEl.textContent = totalRefund.toLocaleString('vi-VN') + 'đ';

    const violatesMinRule = (remainingActive > 0 && remainingActive < 5);

    if (modeEl) {
        if (selectedCount === 0) {
            modeEl.textContent = 'Chưa chọn trận nào';
        } else if (remainingActive === 0) {
            modeEl.textContent = `Hủy toàn bộ giải đấu (${selectedCount} trận)`;
        } else {
            modeEl.textContent = `Hủy ${selectedCount} trận (Giữ lại ${remainingActive} trận)`;
        }
    }

    if (alertBox) {
        if (violatesMinRule) {
            alertBox.textContent = `Không hợp lệ! Giải đấu bắt buộc còn tối thiểu 5 trận (hiện sẽ chỉ còn ${remainingActive} trận). Vui lòng bỏ chọn bớt hoặc chọn "Chọn tất cả" để hủy cả giải.`;
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        } else {
            alertBox.style.display = 'none';
        }
    }

    const isDisabled = (selectedCount === 0 || violatesMinRule);
    if (btnContinue) {
        btnContinue.disabled = isDisabled;
        btnContinue.style.opacity = isDisabled ? '0.5' : '1';
        btnContinue.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
    }
};

window.openCustomerTourFinalConfirmModal = function() {
    const checkedBoxes = Array.from(document.querySelectorAll('.cust-tour-cancel-cb:checked'));
    if (checkedBoxes.length === 0) return;

    const selectedCount = checkedBoxes.length;
    const remainingActive = customerCancelTourContext.totalActiveCount - selectedCount;
    if (remainingActive > 0 && remainingActive < 5) return;

    const totalRefund = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);
    const labelsHtml = checkedBoxes.map(cb => `<li style="margin-bottom: 4px;">${cb.getAttribute('data-label')}</li>`).join('');

    let confirmModal = document.getElementById('cust-tour-final-confirm-modal');
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'cust-tour-final-confirm-modal';
        confirmModal.className = 'modal-overlay';
        confirmModal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        document.body.appendChild(confirmModal);
    }

    confirmModal.innerHTML = `
        <div class="modal-content" style="max-width: 460px; width: 92%; text-align: center; padding: 26px 24px; border-radius: 16px;">
            <div style="width: 64px; height: 64px; border-radius: 50%; background: #fef2f2; color: #ef4444; border: 2px solid #fecaca; display: inline-flex; align-items: center; justify-content: center; font-size: 1.9rem; margin-bottom: 12px;">
                <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <h3 style="margin: 0 0 8px 0; font-size: 1.25rem; font-weight: 800; color: #0f172a;">Xác nhận hủy lịch giải đấu?</h3>
            <p style="color: #475569; font-size: 0.9rem; line-height: 1.5; margin-bottom: 14px;">
                Bạn có chắc chắn muốn hủy <strong>${remainingActive === 0 ? `toàn bộ ${selectedCount} trận` : `${selectedCount} trận đã chọn (giữ lại ${remainingActive} trận)`}</strong> của giải <strong>${customerCancelTourContext.tenGiaiDau}</strong> không?
            </p>
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 14px; text-align: left; font-size: 0.83rem; color: #334155; max-height: 140px; overflow-y: auto; margin-bottom: 14px;">
                <ul style="margin: 0; padding-left: 18px;">${labelsHtml}</ul>
            </div>
            <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 10px 14px; margin-bottom: 20px; font-size: 0.88rem; color: #065f46;">
                Tổng tiền cọc hoàn về Ví điện tử:
                <strong style="font-size: 1.08rem; color: #047857; display: block; margin-top: 2px;">+${totalRefund.toLocaleString('vi-VN')}đ</strong>
            </div>
            <div style="display: flex; gap: 10px; justify-content: center;">
                <button type="button" id="btn-cust-back-tour-cancel" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('cust-tour-final-confirm-modal').style.display='none'">Quay lại</button>
                <button type="button" id="btn-cust-confirm-cancel-tour" class="btn-primary" style="flex: 1.3; padding: 10px; background: #ef4444; border-color: #ef4444; font-weight: 700;" onclick="executeCancelTournament()">
                    <i class="fa-solid fa-check"></i> Chắc chắn hủy
                </button>
            </div>
        </div>
    `;
    confirmModal.style.display = 'flex';
};

async function executeCancelTournament() {
    const idGiaiDau = customerCancelTourContext.idGiaiDau;
    if (!idGiaiDau) return;

    const selectedIds = Array.from(document.querySelectorAll('.cust-tour-cancel-cb:checked')).map(cb => cb.value);
    if (selectedIds.length === 0) return;

    const btn = document.getElementById('btn-cust-confirm-cancel-tour');
    const btnBack = document.getElementById('btn-cust-back-tour-cancel');
    if (btn) {
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.style.cursor = 'not-allowed';
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }
    if (btnBack) {
        btnBack.disabled = true;
        btnBack.style.opacity = '0.5';
        btnBack.style.cursor = 'not-allowed';
    }

    try {
        const response = await fetch(`${API_BASE_URL}/giai-dau/${idGiaiDau}/huy-lich`, {
            method: 'PUT',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Socket-ID': window.Echo ? window.Echo.socketId() : ''
            },
            body: JSON.stringify({ ma_dat_sans: selectedIds })
        });

        const data = await response.json();
        const finalModal = document.getElementById('cust-tour-final-confirm-modal');
        if (finalModal) finalModal.style.display = 'none';

        if (response.ok && data.success) {
            closeCancelTourModal();
            syncUserWallet();
            loadMyBookingsData();
            showToast(data.message || 'Hủy lịch giải đấu thành công!');
        } else {
            const errMsg = data.message || 'Có lỗi xảy ra!';
            if (isOverdueCancelError(errMsg)) {
                closeCancelTourModal();
                showCancelOverdueModal(errMsg, data);
            } else {
                const alertBox = document.getElementById('cust-tour-cancel-alert');
                if (alertBox) {
                    alertBox.textContent = errMsg;
                    alertBox.className = 'modal-alert error';
                    alertBox.style.display = 'block';
                }
            }
        }
    } catch (error) {
        const finalModal = document.getElementById('cust-tour-final-confirm-modal');
        if (finalModal) finalModal.style.display = 'none';
        const alertBox = document.getElementById('cust-tour-cancel-alert');
        if (alertBox) {
            alertBox.textContent = 'Lỗi kết nối máy chủ!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.cursor = 'pointer';
            btn.innerHTML = '<i class="fa-solid fa-check"></i> Chắc chắn hủy';
        }
        if (btnBack) {
            btnBack.disabled = false;
            btnBack.style.opacity = '1';
            btnBack.style.cursor = 'pointer';
        }
    }
}

// Logic điểu khiển Modal Hủy Sân
let pendingCancelId = null;

function openCancelModal(id) {
    pendingCancelId = id;
    document.getElementById('cancel-booking-alert').style.display = 'none';
    document.getElementById('cancel-booking-modal').style.display = 'flex';
}

function closeCancelModal() {
    pendingCancelId = null;
    document.getElementById('cancel-booking-modal').style.display = 'none';
}

async function executeCancelBooking() {
    if (!pendingCancelId) return;
    
    const btn = document.getElementById('btn-confirm-cancel');
    const alertBox = document.getElementById('cancel-booking-alert');
    
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    alertBox.style.display = 'none';

    try {
        const response = await fetch(`${API_BASE_URL}/dat-san/${pendingCancelId}/huy`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-Socket-ID': window.Echo.socketId() }
        });

        const data = await response.json();

        if (response.ok && data.success) {
            // Thông báo thành công
            alertBox.textContent = data.message;
            alertBox.className = 'modal-alert success';
            alertBox.style.display = 'block';

            // Đồng bộ tiền hoàn trả vào số dư Ví trên thanh Header
            syncUserWallet();
            
            setTimeout(() => {
                closeCancelModal();
                loadMyBookingsData();
                btn.disabled = false;
                btn.innerHTML = 'Đồng ý Hủy';
            }, 2000);
        } else {
            btn.disabled = false;
            btn.innerHTML = 'Đồng ý Hủy';
            const errMsg = data.message || 'Có lỗi xảy ra!';
            if (isOverdueCancelError(errMsg)) {
                closeCancelModal();
                showCancelOverdueModal(errMsg, data);
            } else {
                alertBox.textContent = errMsg;
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            }
        }
    } catch (error) {
        alertBox.textContent = 'Lỗi kết nối máy chủ!';
        alertBox.className = 'modal-alert error';
        alertBox.style.display = 'block';
        btn.disabled = false;
        btn.innerHTML = 'Đồng ý Hủy';
    }
}

// ======================================================
// MODAL THÔNG BÁO QUÁ HẠN TỰ HỦY & ĐỀ XUẤT HỖ TRỢ
// ======================================================
function isOverdueCancelError(msg = '') {
    const lower = String(msg).toLowerCase();
    return (
        lower.includes('quá hạn') ||
        lower.includes('sát giờ') ||
        lower.includes('hủy gấp') ||
        lower.includes('10 tiếng') ||
        lower.includes('7 ngày')
    );
}

window.showCancelOverdueModal = function(message, contactInfo = {}) {
    const formattedMessage = String(message || '').replace(/\.\s+(Vui lòng|Bạn có thể)/g, '.<br>$1');

    let modal = document.getElementById('cancel-overdue-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'cancel-overdue-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 100050; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCancelOverdueModal();
        };
        document.body.appendChild(modal);
    }

    const rawPhone = String(contactInfo.manager_phone || '0899244124').replace(/\D/g, '');
    const displayPhone = rawPhone.length === 10
        ? `${rawPhone.slice(0, 4)}.${rawPhone.slice(4, 7)}.${rawPhone.slice(7)}`
        : (contactInfo.manager_phone || '0899.244.124');
    const clusterLabel = contactInfo.cluster_name ? ` (${contactInfo.cluster_name})` : '';
    const managerLabel = contactInfo.manager_name ? `${contactInfo.manager_name}${clusterLabel}` : `Quản lý sân${clusterLabel}`;

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 470px; width: 94%; padding: 0; border-radius: 18px; overflow: hidden; background: #ffffff; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.22); text-align: center;">
            <div style="background: linear-gradient(180deg, #fffbeb 0%, #ffffff 100%); padding: 26px 24px 12px;">
                <div style="width: 68px; height: 68px; border-radius: 50%; background: #fef3c7; color: #d97706; border: 3px solid #ffffff; display: inline-flex; align-items: center; justify-content: center; font-size: 2rem; margin-bottom: 12px; box-shadow: 0 6px 16px rgba(217, 119, 6, 0.2);">
                    <i class="fa-solid fa-clock-rotate-left"></i>
                </div>
                <h3 style="margin: 0; font-size: 1.3rem; font-weight: 800; color: #92400e;">
                    Đã quá hạn tự hủy miễn phí
                </h3>
            </div>

            <div style="padding: 8px 24px 24px;">
                <div style="background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 12px 14px; border-radius: 12px; font-size: 0.9rem; line-height: 1.55; font-weight: 500; margin-bottom: 16px;">
                    ${formattedMessage}
                </div>

                <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; text-align: left; margin-bottom: 20px;">
                    <div style="font-size: 0.84rem; font-weight: 700; color: #0f172a; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
                        <i class="fa-solid fa-lightbulb" style="color: #f59e0b;"></i>
                        Bạn có thể xử lý bằng 1 trong 2 cách sau:
                    </div>
                    <ul style="margin: 0; padding-left: 18px; font-size: 0.85rem; color: #475569; line-height: 1.65;">
                        <li><strong>Gửi Yêu cầu hủy sân gấp:</strong> Nêu rõ lý do để Quản lý cụm sân xem xét duyệt hủy và hoàn 100% tiền cọc về ví.</li>
                        <li style="margin-top: 4px;"><strong>Liên hệ trực tiếp ${managerLabel}:</strong> Nhắn Zalo hoặc gọi Hotline <strong style="color: #0b5d3b;">${displayPhone}</strong> để được hỗ trợ dời lịch hoặc hủy gấp.</li>
                    </ul>
                </div>

                <div style="display: flex; flex-direction: column; gap: 10px;">
                    <button type="button" class="btn-primary" style="width: 100%; padding: 12px 16px; border-radius: 10px; font-weight: 700; background: #16a34a; border: none; display: inline-flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer;" onclick="goToCreateUrgentCancelFromModal()">
                        <i class="fa-solid fa-paper-plane"></i> Tạo Yêu cầu Hủy Sân Gấp ngay
                    </button>

                    <div style="display: flex; gap: 10px;">
                        <a href="https://zalo.me/${rawPhone}" target="_blank" style="flex: 1.2; padding: 10px 12px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1d4ed8; font-weight: 700; font-size: 0.88rem; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;">
                            <i class="fa-solid fa-headset"></i> Liên hệ Quản lý
                        </a>
                        <button type="button" class="btn-outline" style="flex: 0.8; padding: 10px 12px; border-radius: 10px; font-weight: 600; background: #ffffff; border: 1px solid #cbd5e1; color: #475569; cursor: pointer;" onclick="closeCancelOverdueModal()">
                            Đóng
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.closeCancelOverdueModal = function() {
    const modal = document.getElementById('cancel-overdue-modal');
    if (modal) modal.style.display = 'none';
};

window.goToCreateUrgentCancelFromModal = async function() {
    closeCancelOverdueModal();
    await renderRequests('huy_san');
    openUrgentCancelModal();
};

function showProfileAlert(message, isSuccess) {
    const alertBox = document.getElementById('profile-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';

    // Tự động ẩn sau 2 giây
    setTimeout(() => {
        alertBox.style.display = 'none';
    }, 2000);
}

function updateCustomerBankWarningUI() {
    let warnBox = document.getElementById('prof-bank-warning');
    const bankInput = document.getElementById('prof-bank-name');
    if (!bankInput) return;

    if (!warnBox) {
        warnBox = document.createElement('div');
        warnBox.id = 'prof-bank-warning';
        warnBox.style.cssText = 'background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; color: #92400e; padding: 10px 14px; border-radius: 8px; font-size: 0.84rem; margin-bottom: 12px; display: none; align-items: center; gap: 10px; line-height: 1.5;';
        const sectionContainer = bankInput.closest('div[style*="border-top"]');
        if (sectionContainer) {
            sectionContainer.insertBefore(warnBox, sectionContainer.firstChild);
        }
    }

    const bank = document.getElementById('prof-bank-name')?.value.trim() || '';
    const stk = document.getElementById('prof-bank-stk')?.value.trim() || '';
    const owner = document.getElementById('prof-bank-owner')?.value.trim() || '';

    if (!bank || !stk || !owner) {
        warnBox.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="color: #f59e0b; font-size: 1.1rem; flex-shrink: 0;"></i> <div><strong>Chưa đầy đủ thông tin ngân hàng!</strong> Vui lòng bổ sung Tên ngân hàng, Số tài khoản và Tên chủ tài khoản để thuận tiện khi rút tiền từ ví.</div>`;
        warnBox.style.display = 'flex';
    } else {
        warnBox.style.display = 'none';
    }
}

function openProfileModal() {
    document.getElementById('profile-alert').style.display = 'none';

    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    if (!user) return;
    
    document.getElementById('prof-hoten').value = user.HoTen || '';
    document.getElementById('prof-sdt').value = user.SoDienThoai || '';
    document.getElementById('prof-email').value = user.Email || '';
    if (document.getElementById('prof-vneid')) document.getElementById('prof-vneid').value = user.Vneid || '';
    if (document.getElementById('prof-bank-name')) document.getElementById('prof-bank-name').value = user.TenNganHang || '';
    if (document.getElementById('prof-bank-stk')) document.getElementById('prof-bank-stk').value = user.STKNganHang || '';
    if (document.getElementById('prof-bank-owner')) document.getElementById('prof-bank-owner').value = user.TenTaiKhoan || '';
    
    updateCustomerBankWarningUI();

    document.getElementById('btn-save-profile').disabled = true;
    document.getElementById('btn-save-profile').classList.add('btn-disabled');
    document.getElementById('profile-modal').style.display = 'flex';
    document.getElementById('user-dropdown').classList.remove('show');
}

function closeProfileModal() {
    document.getElementById('profile-modal').style.display = 'none';
}

['prof-hoten', 'prof-sdt', 'prof-email', 'prof-vneid', 'prof-bank-name', 'prof-bank-stk', 'prof-bank-owner'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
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

async function saveProfile() {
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
            showProfileAlert(data.message || 'Có lỗi xảy ra khi cập nhật!', false);
            btnSave.disabled = false;
            btnSave.textContent = 'Lưu thay đổi';
            return;
        }

        sessionStorage.setItem('dn_football_user', JSON.stringify(data.user));
        loadCustomerInfo(); 
        showProfileAlert('Cập nhật thông tin thành công!', true);
        
        setTimeout(() => {
            closeProfileModal();
            btnSave.textContent = 'Lưu thay đổi';
        }, 1500);

    } catch (error) {
        showProfileAlert('Không thể kết nối đến máy chủ!', false);
        btnSave.disabled = false;
        btnSave.textContent = 'Lưu thay đổi';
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

async function renderRequests(activeTab = 'giai_dau') {
    updateActiveNav('renderRequests');
    currentClusterId = null;
    currentReqTab = activeTab;

    // Reset bộ lọc khi chuyển tab
    currentReqSearch = '';
    currentReqDate = '';
    currentReqStatus = 'All';
    currentReqType = 'All';
    currentReqSort = 'newest';

    const activeStyle = "padding: 10px 20px; border-radius: 10px; background: var(--primary); color: #ffffff; font-weight: 700; font-size: 0.9rem; border: none; cursor: pointer; box-shadow: 0 2px 6px rgba(22, 163, 74, 0.25); transition: all 0.2s;";
    const inactiveStyle = "padding: 10px 20px; border-radius: 10px; color: #475569; background: transparent; font-weight: 600; font-size: 0.9rem; border: none; cursor: pointer; transition: all 0.2s;";

    const searchPlaceholder = activeTab === 'giai_dau'
        ? 'Tìm tên giải đấu, cụm sân...'
        : 'Tìm tên sân, cụm sân, lý do hủy...';

    const dateTitle = activeTab === 'giai_dau' ? 'Lọc theo ngày nộp đơn' : 'Lọc theo ngày gửi yêu cầu';

    const typeFilterHtml = activeTab === 'huy_san' ? `
        <select id="filter-req-type" class="form-control" style="width: auto; min-width: 175px; height: 42px; padding: 0 32px 0 12px; background: #f8fafc; font-weight: 600; color: #334155; cursor: pointer;" onchange="handleReqType(this.value)">
            <option value="All">Tất cả loại hình</option>
            <option value="phong_trao">Đá phong trào</option>
            <option value="giai_dau">Giải đấu</option>
        </select>
    ` : '';

    const sortOptionsHtml = activeTab === 'giai_dau' ? `
        <option value="newest">Mới gửi nhất</option>
        <option value="oldest">Cũ nhất</option>
        <option value="upcoming">Gần ngày khai mạc</option>
    ` : `
        <option value="newest">Mới gửi nhất</option>
        <option value="oldest">Cũ nhất</option>
    `;

    appContent.innerHTML = `
        <div class="page-header" style="padding: 22px 28px; border-radius: 18px; background: linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%); border: 1px solid #bbf7d0; border-left: 5px solid var(--primary); box-shadow: var(--shadow-sm); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; margin-bottom: 22px;">
            <div>
                <div style="font-size: 0.76rem; font-weight: 700; color: var(--primary); text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 4px;">
                    <i class="fa-solid fa-file-signature"></i> Hỗ trợ & Tổ chức sự kiện
                </div>
                <h1 class="page-title" style="margin-bottom: 4px;">Quản lý Yêu cầu</h1>
                <p class="page-subtitle">Theo dõi tiến độ phê duyệt các đơn đăng ký tổ chức giải đấu và yêu cầu hủy sân gấp</p>
            </div>
            
            <div>
                ${activeTab === 'giai_dau' ? `<button class="btn-primary" onclick="openCreateTournamentModal()" style="display: flex; align-items: center; gap: 8px; padding: 11px 20px;"><i class="fa-solid fa-plus"></i> Tạo Yêu cầu Giải đấu</button>` : ''}
                ${activeTab === 'huy_san' ? `<button class="btn-primary" onclick="openUrgentCancelModal()" style="display: flex; align-items: center; gap: 8px; padding: 11px 20px;"><i class="fa-solid fa-plus"></i> Tạo Yêu cầu Hủy Gấp</button>` : ''}
            </div>
        </div>

        <div style="display: inline-flex; gap: 8px; margin-bottom: 18px; background: #dceee3; padding: 5px; border-radius: 12px; border: 1px solid #c3dfd0;">
            <button style="${activeTab === 'giai_dau' ? activeStyle : inactiveStyle}" onclick="renderRequests('giai_dau')"><i class="fa-solid fa-trophy" style="margin-right: 6px;"></i>Yêu cầu Giải đấu</button>
            <button style="${activeTab === 'huy_san' ? activeStyle : inactiveStyle}" onclick="renderRequests('huy_san')"><i class="fa-solid fa-calendar-xmark" style="margin-right: 6px;"></i>Yêu cầu Hủy sân gấp</button>
        </div>

        <!-- KHỐI BỘ LỌC ĐỒNG BỘ VỚI LỊCH SỬ ĐẶT SÂN -->
        <div style="background: #ffffff; padding: 14px; border-radius: 14px; border: 1px solid var(--border); box-shadow: var(--shadow-sm); margin-bottom: 18px;">
            <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px;">
                <div style="flex: 1; min-width: 220px; position: relative;">
                    <i class="fa-solid fa-magnifying-glass" style="position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"></i>
                    <input type="text" id="search-req" class="form-control" placeholder="${searchPlaceholder}" style="padding-left: 40px; height: 42px; background: #f8fafc;" oninput="handleReqSearch(this.value)">
                </div>
                <input type="date" id="filter-req-date" class="form-control" style="width: 165px; height: 42px; background: #f8fafc; cursor: pointer;" onchange="handleReqDate(this.value)" title="${dateTitle}">
                ${typeFilterHtml}
                <div class="form-control" style="width: auto; height: 42px; padding: 0 10px 0 12px; background: #f8fafc; display: inline-flex; align-items: center; gap: 4px;">
                    <span style="color: #64748b; font-size: 0.88rem; font-weight: 500; white-space: nowrap;">Sắp xếp:</span>
                    <select id="sort-req" style="border: none; background: transparent; outline: none; font-weight: 700; color: #334155; cursor: pointer; font-size: 0.9rem; padding-right: 4px;" onchange="handleReqSort(this.value)">
                        ${sortOptionsHtml}
                    </select>
                </div>
            </div>
            <div id="req-status-pills" style="display: flex; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px dashed #e2e8f0;"></div>
        </div>

        <div id="requests-content-body" class="schedule-container" style="padding: 24px; text-align: center; background: rgba(255, 255, 255, 0.92); backdrop-filter: blur(8px); border-radius: 16px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); margin-top: 0;">
            <i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i>
        </div>
    `;

    try {
        if (activeTab === 'giai_dau') {
            const response = await fetch(`${API_BASE_URL}/giai-dau/cua-toi`);
            if (!response.ok) throw new Error('API chưa sẵn sàng');
            const res = await response.json();
            allMyTournamentsReqData = res.data || [];
        } else {
            const response = await fetch(`${API_BASE_URL}/yeu-cau-huy-gap/cua-toi`);
            if (!response.ok) throw new Error('API chưa sẵn sàng');
            const res = await response.json();
            allMyUrgentCancelsData = res.data || [];
        }
        applyRequestFiltersAndRender();
    } catch (e) {
        const container = document.getElementById('requests-content-body');
        if (container) container.innerHTML = `<div style="padding: 40px; color: var(--danger);">Lỗi tải dữ liệu.</div>`;
    }
}

function handleReqSearch(val) { currentReqSearch = val.toLowerCase().trim(); applyRequestFiltersAndRender(); }
function handleReqDate(val) { currentReqDate = val; applyRequestFiltersAndRender(); }
function handleReqStatus(val) { currentReqStatus = val; applyRequestFiltersAndRender(); }
function handleReqType(val) { currentReqType = val; applyRequestFiltersAndRender(); }
function handleReqSort(val) { currentReqSort = val; applyRequestFiltersAndRender(); }

function getEffectiveTournamentReqStatus(item) {
    const soTranDaDat = Number(item.so_tran_da_dat ?? 0);
    if (item.TrangThai === 'HetHan') {
        return soTranDaDat > 0 ? 'DaDatLich' : 'QuaHanKhongDat';
    }
    return item.TrangThai;
}

function applyRequestFiltersAndRender() {
    const container = document.getElementById('requests-content-body');
    const pillsBox = document.getElementById('req-status-pills');
    if (!container) return;

    // =========================================================
    // TAB 1: YÊU CẦU GIẢI ĐẤU
    // =========================================================
    if (currentReqTab === 'giai_dau') {
        const counts = { All: allMyTournamentsReqData.length, ChoDuyet: 0, DaDuyet: 0, DaDatLich: 0, QuaHanKhongDat: 0, HoanThanh: 0, TuChoi: 0, DaHuy: 0 };
        allMyTournamentsReqData.forEach(item => {
            const st = getEffectiveTournamentReqStatus(item);
            if (counts[st] !== undefined) counts[st]++;
        });

        const pills = [
            { key: 'All',            label: 'Tất cả',       color: '#0f172a', activeBg: '#0f172a' },
            { key: 'ChoDuyet',       label: 'Chờ duyệt',    color: '#b45309', activeBg: '#d97706' },
            { key: 'DaDuyet',        label: 'Đã duyệt',     color: '#047857', activeBg: '#059669' },
            { key: 'DaDatLich',      label: 'Đã chốt lịch', color: '#0369a1', activeBg: '#0284c7' },
            { key: 'QuaHanKhongDat', label: 'Hết hạn',      color: '#475569', activeBg: '#64748b' },
            { key: 'HoanThanh',      label: 'Hoàn thành',   color: '#1d4ed8', activeBg: '#2563eb' },
            { key: 'TuChoi',         label: 'Từ chối',      color: '#b91c1c', activeBg: '#dc2626' },
            { key: 'DaHuy',          label: 'Đã hủy',       color: '#991b1b', activeBg: '#b91c1c' }
        ];

        if (pillsBox) {
            pillsBox.innerHTML = pills.map(p => {
                const isActive = currentReqStatus === p.key;
                const style = isActive
                    ? `background:${p.activeBg}; color:#fff; border:1px solid ${p.activeBg};`
                    : `background:#f8fafc; color:${p.color}; border:1px solid #cbd5e1;`;
                return `
                    <button type="button" onclick="handleReqStatus('${p.key}')" style="${style} padding:6px 13px; border-radius:999px; font-size:0.82rem; font-weight:700; cursor:pointer; transition:0.15s; display:inline-flex; align-items:center; gap:6px;">
                        <span>${p.label}</span>
                        <span style="background:${isActive ? 'rgba(255,255,255,0.25)' : '#e2e8f0'}; color:${isActive ? '#fff' : '#334155'}; padding:1px 7px; border-radius:999px; font-size:0.74rem;">${counts[p.key]}</span>
                    </button>
                `;
            }).join('');
        }

        let filtered = allMyTournamentsReqData.filter(item => {
            const effStatus = getEffectiveTournamentReqStatus(item);
            const matchStatus = currentReqStatus === 'All' || effStatus === currentReqStatus;
            const ngayNop = item.NgayTao ? item.NgayTao.substring(0, 10) : '';
            const matchDate = !currentReqDate || ngayNop === currentReqDate;
            const tenGiai = (item.TenGiaiDau || '').toLowerCase();
            const tenCum = (item.cum_san?.TenCumSan || '').toLowerCase();
            const matchSearch = !currentReqSearch || tenGiai.includes(currentReqSearch) || tenCum.includes(currentReqSearch);
            return matchStatus && matchDate && matchSearch;
        });

        filtered.sort((a, b) => {
            if (currentReqSort === 'oldest') return new Date(a.NgayTao || 0) - new Date(b.NgayTao || 0);
            if (currentReqSort === 'upcoming') {
                const todayMs = new Date().setHours(0, 0, 0, 0);
                const tA = a.NgayBatDau ? new Date(a.NgayBatDau + 'T00:00:00').getTime() : 0;
                const tB = b.NgayBatDau ? new Date(b.NgayBatDau + 'T00:00:00').getTime() : 0;
                const isUpcomingA = tA >= todayMs;
                const isUpcomingB = tB >= todayMs;

                // Ưu tiên giải sắp/đang khai mạc lên trước giải đã qua
                if (isUpcomingA !== isUpcomingB) return isUpcomingA ? -1 : 1;
                // Cùng sắp khai mạc: gần hôm nay nhất lên đầu (tăng dần)
                if (isUpcomingA) return tA - tB;
                // Cùng đã qua: vừa diễn ra gần đây nhất lên đầu (giảm dần)
                return tB - tA;
            }
            return new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0);
        });

        if (filtered.length === 0) {
            container.innerHTML = `
                <div style="padding: 50px 20px;">
                    <i class="fa-regular fa-folder-open" style="font-size: 3.2rem; color: #cbd5e1; margin-bottom: 14px;"></i>
                    <p style="color: var(--text-muted); font-size: 1rem; font-weight: 500;">Không tìm thấy yêu cầu tổ chức giải đấu nào phù hợp.</p>
                </div>`;
            return;
        }

        let html = `<div style="display: flex; flex-direction: column; gap: 14px; max-height: 520px; overflow-y: auto; padding-right: 6px; text-align: left;">`;
        filtered.forEach(item => {
            const soTranDaDat = Number(item.so_tran_da_dat ?? 0);
            const effectiveStatus = getEffectiveTournamentReqStatus(item);
            const statusTextMap = {
                'ChoDuyet': 'Chờ duyệt',
                'DaDuyet': 'Đã duyệt (Chờ đặt sân)',
                'DaDatLich': soTranDaDat > 0 ? `Đã chốt lịch (${soTranDaDat} trận)` : 'Đã chốt lịch sân',
                'QuaHanKhongDat': 'Hết hạn (Không đặt sân)',
                'TuChoi': 'Từ chối',
                'HoanThanh': 'Hoàn thành',
                'DaHuy': 'Đã hủy'
            };
            const viStatus = statusTextMap[effectiveStatus] || item.TrangThai;

            let badgeColor = '#475569', badgeBg = '#f1f5f9', borderLeftColor = '#cbd5e1';
            if (effectiveStatus === 'DaDuyet') { badgeColor = '#047857'; badgeBg = '#d1fae5'; borderLeftColor = '#10b981'; }
            else if (effectiveStatus === 'DaDatLich') { badgeColor = '#0369a1'; badgeBg = '#e0f2fe'; borderLeftColor = '#0284c7'; }
            else if (effectiveStatus === 'QuaHanKhongDat') { badgeColor = '#64748b'; badgeBg = '#f1f5f9'; borderLeftColor = '#94a3b8'; }
            else if (effectiveStatus === 'TuChoi' || effectiveStatus === 'DaHuy') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; borderLeftColor = '#ef4444'; }
            else if (effectiveStatus === 'ChoDuyet') { badgeColor = '#b45309'; badgeBg = '#fef3c7'; borderLeftColor = '#f59e0b'; }
            else if (effectiveStatus === 'HoanThanh') { badgeColor = '#1d4ed8'; badgeBg = '#dbeafe'; borderLeftColor = '#3b82f6'; }

            let approvalInfoHtml = '';
            if (effectiveStatus === 'DaDuyet' && item.NgayDuyet) {
                const d = new Date(item.NgayDuyet);
                const dExp = new Date(d);
                dExp.setDate(d.getDate() + 3);
                const pad = n => n < 10 ? '0' + n : n;
                const fApprove = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                const fExp = `${dExp.getFullYear()}-${pad(dExp.getMonth() + 1)}-${pad(dExp.getDate())}`;
                approvalInfoHtml = `
                    <div style="margin-top: 10px; padding: 8px 12px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; font-size: 0.86rem; color: #047857; display: inline-flex; flex-wrap: wrap; gap: 16px;">
                        <span><i class="fa-solid fa-calendar-check"></i> Ngày duyệt: <strong>${fApprove}</strong></span>
                        <span style="color: #b91c1c;"><i class="fa-solid fa-hourglass-half"></i> Hạn đặt sân: <strong>${fExp}</strong></span>
                    </div>`;
            } else if (effectiveStatus === 'QuaHanKhongDat') {
                approvalInfoHtml = `<div style="margin-top: 8px; font-size: 0.82rem; color: #64748b; font-style: italic;"><i class="fa-regular fa-clock"></i> Đã quá thời hạn 3 ngày giữ quyền đặt sân kể từ khi được duyệt.</div>`;
            } else if (effectiveStatus === 'TuChoi' && item.LyDoHuy) {
                approvalInfoHtml = `<div style="margin-top: 10px; padding: 9px 14px; font-size: 0.86rem; color: #b91c1c; background: #fef2f2; border-radius: 8px; border: 1px dashed #fca5a5;"><i class="fa-solid fa-circle-exclamation"></i> Lý do từ chối: <strong>${item.LyDoHuy}</strong></div>`;
            }

            html += `
                <div class="request-item-card" style="border-left: 4px solid ${borderLeftColor};">
                    <div style="flex: 1;">
                        <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                            <h4 style="margin: 0; color: var(--text-dark); font-size: 1.12rem; font-weight: 800;">${item.TenGiaiDau}</h4>
                            <span style="font-size: 0.78rem; color: #64748b; background: #f8fafc; border: 1px solid #e2e8f0; padding: 2px 8px; border-radius: 6px;">Ngày nộp: ${item.NgayTao ? item.NgayTao.substring(0, 10) : 'N/A'}</span>
                        </div>
                        <div style="display: flex; flex-wrap: wrap; gap: 18px; font-size: 0.9rem; color: var(--text-muted);">
                            <span><i class="fa-solid fa-location-dot" style="color: var(--primary);"></i> Cụm sân: <strong style="color:var(--text-dark);">${item.cum_san ? item.cum_san.TenCumSan : 'Không xác định'}</strong></span>
                            <span><i class="fa-regular fa-calendar" style="color: #3b82f6;"></i> Lịch giải: <strong style="color: var(--text-dark);">${item.NgayBatDau}</strong> đến <strong style="color: var(--text-dark);">${item.NgayKetThuc}</strong></span>
                        </div>
                        ${approvalInfoHtml}
                    </div>
                    <div>
                        <span style="padding: 6px 14px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; background: ${badgeBg}; color: ${badgeColor}; white-space: nowrap; display: inline-block;">${viStatus}</span>
                    </div>
                </div>`;
        });
        html += `</div>`;
        container.innerHTML = html;
        return;
    }

    // =========================================================
    // TAB 2: YÊU CẦU HỦY SÂN GẤP
    // =========================================================
    const counts = { All: allMyUrgentCancelsData.length, ChoDuyet: 0, DaDuyet: 0, TuChoi: 0 };
    allMyUrgentCancelsData.forEach(item => {
        if (counts[item.TrangThai] !== undefined) counts[item.TrangThai]++;
    });

    const pills = [
        { key: 'All',      label: 'Tất cả',    color: '#0f172a', activeBg: '#0f172a' },
        { key: 'ChoDuyet', label: 'Chờ duyệt', color: '#b45309', activeBg: '#d97706' },
        { key: 'DaDuyet',  label: 'Đã duyệt',  color: '#047857', activeBg: '#059669' },
        { key: 'TuChoi',   label: 'Từ chối',   color: '#b91c1c', activeBg: '#dc2626' }
    ];

    if (pillsBox) {
        pillsBox.innerHTML = pills.map(p => {
            const isActive = currentReqStatus === p.key;
            const style = isActive
                ? `background:${p.activeBg}; color:#fff; border:1px solid ${p.activeBg};`
                : `background:#f8fafc; color:${p.color}; border:1px solid #cbd5e1;`;
            return `
                <button type="button" onclick="handleReqStatus('${p.key}')" style="${style} padding:6px 13px; border-radius:999px; font-size:0.82rem; font-weight:700; cursor:pointer; transition:0.15s; display:inline-flex; align-items:center; gap:6px;">
                    <span>${p.label}</span>
                    <span style="background:${isActive ? 'rgba(255,255,255,0.25)' : '#e2e8f0'}; color:${isActive ? '#fff' : '#334155'}; padding:1px 7px; border-radius:999px; font-size:0.74rem;">${counts[p.key]}</span>
                </button>
            `;
        }).join('');
    }

    let filtered = allMyUrgentCancelsData.filter(item => {
        const matchStatus = currentReqStatus === 'All' || item.TrangThai === currentReqStatus;
        const ngayGui = item.NgayTao ? item.NgayTao.substring(0, 10) : '';
        const matchDate = !currentReqDate || ngayGui === currentReqDate;

        const isGiaiDau = item.dat_san && (item.dat_san.ID_GiaiDau != null || item.dat_san.MaGiaiDau != null);
        const matchType = currentReqType === 'All' || (currentReqType === 'giai_dau' ? isGiaiDau : !isGiaiDau);

        const tenSan = (item.dat_san?.san_bong?.TenSan || '').toLowerCase();
        const tenCum = (item.dat_san?.san_bong?.cum_san?.TenCumSan || '').toLowerCase();
        const lyDo = (item.NoiDung || '').toLowerCase();
        const matchSearch = !currentReqSearch || tenSan.includes(currentReqSearch) || tenCum.includes(currentReqSearch) || lyDo.includes(currentReqSearch);

        return matchStatus && matchDate && matchType && matchSearch;
    });

    filtered.sort((a, b) => {
        if (currentReqSort === 'oldest') return new Date(a.NgayTao || 0) - new Date(b.NgayTao || 0);
        return new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0);
    });

    if (filtered.length === 0) {
        container.innerHTML = `<div style="padding: 50px 20px;"><i class="fa-regular fa-calendar-xmark" style="font-size: 3.2rem; color: #cbd5e1; margin-bottom: 14px;"></i><p style="color: var(--text-muted); font-size: 1rem; font-weight: 500;">Không tìm thấy yêu cầu hủy sân gấp nào phù hợp.</p></div>`;
        return;
    }

    let html = `<div style="display: flex; flex-direction: column; gap: 14px; max-height: 520px; overflow-y: auto; padding-right: 6px; text-align: left;">`;
    filtered.forEach(item => {
        let badgeColor = '#b45309', badgeBg = '#fef3c7', borderLeftColor = '#f59e0b', statusText = 'Chờ duyệt';
        if (item.TrangThai === 'DaDuyet') { badgeColor = '#047857'; badgeBg = '#d1fae5'; borderLeftColor = '#10b981'; statusText = 'Đã duyệt'; }
        if (item.TrangThai === 'TuChoi') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; borderLeftColor = '#ef4444'; statusText = 'Từ chối'; }

        const sanBong = item.dat_san?.san_bong?.TenSan || 'Sân không xác định';
        const cumSan = item.dat_san?.san_bong?.cum_san?.TenCumSan || '';
        const khungGio = item.dat_san?.khung_gio ? `${item.dat_san.khung_gio.GioBatDau.substring(0, 5)} - ${item.dat_san.khung_gio.GioKetThuc.substring(0, 5)}` : '';

        let dateStr = '';
        if (item.dat_san?.NgayDa) {
            const parts = item.dat_san.NgayDa.split('-');
            dateStr = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : item.dat_san.NgayDa;
        }

        const isGiaiDau = item.dat_san && (item.dat_san.ID_GiaiDau != null || item.dat_san.MaGiaiDau != null);
        const loaiTag = isGiaiDau
            ? `<span style="font-size: 0.74rem; font-weight: 700; background: #e0e7ff; color: #4338ca; padding: 3px 9px; border-radius: 999px; margin-left: 8px;"><i class="fa-solid fa-trophy"></i> Giải đấu</span>`
            : `<span style="font-size: 0.74rem; font-weight: 700; background: #f1f5f9; color: #475569; padding: 3px 9px; border-radius: 999px; margin-left: 8px;">Phong trào</span>`;

        const rejectReasonHtml = (item.TrangThai === 'TuChoi' && item.LyDoHuy)
            ? `<div style="margin-top: 10px; padding: 9px 14px; font-size: 0.86rem; color: #b91c1c; background: #fef2f2; border-radius: 8px; border: 1px dashed #fca5a5;"><i class="fa-solid fa-circle-exclamation"></i> Lý do từ chối: <strong>${item.LyDoHuy}</strong></div>`
            : '';

        html += `
            <div class="request-item-card" style="border-left: 4px solid ${borderLeftColor};">
                <div style="flex: 1;">
                    <h4 style="margin: 0 0 8px 0; color: var(--text-dark); font-size: 1.1rem; font-weight: 800; display: flex; align-items: center;">${sanBong} ${loaiTag}</h4>
                    <div style="display: flex; flex-wrap: wrap; gap: 16px; font-size: 0.9rem; color: var(--text-muted); margin-bottom: 8px;">
                        <span><i class="fa-solid fa-location-dot" style="color: var(--primary);"></i> Cụm sân: <strong style="color: var(--text-dark);">${cumSan}</strong></span>
                        <span><i class="fa-regular fa-clock" style="color: var(--primary);"></i> Ca đá: <strong style="color: var(--primary);">${khungGio}</strong> (${dateStr})</span>
                    </div>
                    <div style="background: #f8fafc; padding: 8px 12px; border-radius: 8px; border: 1px solid #f1f5f9; font-size: 0.88rem; color: #334155; margin-bottom: 6px;">
                        <span style="color: #64748b;">Lý do xin hủy:</span> <span style="font-style: italic; font-weight: 500;">"${item.NoiDung}"</span>
                    </div>
                    <p style="margin: 0; font-size: 0.78rem; color: #94a3b8;"><i class="fa-regular fa-paper-plane"></i> Thời gian gửi: ${item.NgayTao ? item.NgayTao.substring(0, 16).replace('T', ' ') : ''}</p>
                    ${rejectReasonHtml}
                </div>
                <div>
                    <span style="padding: 6px 14px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; background: ${badgeBg}; color: ${badgeColor}; white-space: nowrap; display: inline-block;">${statusText}</span>
                </div>
            </div>`;
    });
    html += `</div>`;
    container.innerHTML = html;
}

// ======================================================
// MODULE: TẠO YÊU CẦU GIẢI ĐẤU
// ======================================================

// 1. Hàm hiển thị thông báo ngay trong Modal
function showTournamentAlert(message, isSuccess) {
    const alertBox = document.getElementById('tournament-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';
}

// 2. Hàm mở Modal và gọi API lấy danh sách Cụm sân đổ vào Dropdown
async function openCreateTournamentModal() {
    // Reset form và ẩn thông báo
    document.getElementById('tournament-alert').style.display = 'none';
    document.getElementById('tour-name').value = '';
    document.getElementById('tour-start-date').value = '';
    document.getElementById('tour-end-date').value = '';
    document.getElementById('tour-desc').value = '';
    
    const clusterSelect = document.getElementById('tour-cluster');
    clusterSelect.innerHTML = '<option value="">Đang tải dữ liệu...</option>';
    
    document.getElementById('create-tournament-modal').style.display = 'flex';

    // Gọi API lấy cụm sân (Tái sử dụng API đã có)
    try {
        const response = await fetch(`${API_BASE_URL}/cum-san`);
        const res = await response.json();
        
        // Lọc các cụm sân chưa bị xóa
        const activeClusters = (res.data || []).filter(c => c.TrangThai !== 'BaoTri');
        
        if (activeClusters.length === 0) {
            clusterSelect.innerHTML = '<option value="">Không có cụm sân nào hoạt động</option>';
            return;
        }
        
        clusterSelect.innerHTML = '<option value="">-- Chọn cụm sân --</option>' + 
            activeClusters.map(c => `<option value="${c.ID}">${c.TenCumSan} - ${c.DiaChi}</option>`).join('');
    } catch (error) {
        clusterSelect.innerHTML = '<option value="">Lỗi kết nối máy chủ</option>';
    }
}

// 3. Hàm đóng Modal
function closeCreateTournamentModal() {
    document.getElementById('create-tournament-modal').style.display = 'none';
}

// 4. Hàm Gửi yêu cầu qua API (Xử lý bất đồng bộ)
async function submitTournamentRequest() {
    const btn = document.getElementById('btn-submit-tournament');
    const clusterId = document.getElementById('tour-cluster').value;
    const name = document.getElementById('tour-name').value.trim();
    const startDate = document.getElementById('tour-start-date').value;
    const endDate = document.getElementById('tour-end-date').value;
    const desc = document.getElementById('tour-desc').value.trim();

    // Xác thực dữ liệu đầu vào trực tiếp trên JS
    if (!clusterId) return showTournamentAlert('Vui lòng chọn cụm sân!', false);
    if (!name) return showTournamentAlert('Vui lòng nhập tên giải đấu!', false);
    if (!startDate || !endDate) return showTournamentAlert('Vui lòng chọn đầy đủ ngày bắt đầu và kết thúc!', false);
    
    const start = new Date(startDate);
    const end = new Date(endDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (start < today) return showTournamentAlert('Ngày bắt đầu không được trong quá khứ!', false);
    if (end < start) return showTournamentAlert('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu!', false);

    // Chuyển UI sang trạng thái chờ
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';

    try {
        const response = await fetch(`${API_BASE_URL}/giai-dau/tao-yeu-cau`, {
            method: 'POST',
            headers: { 
                'Accept': 'application/json', 
                'Content-Type': 'application/json' 
            },
            body: JSON.stringify({
                id_cum_san: clusterId,
                ten_giai_dau: name,
                ngay_bat_dau: startDate,
                ngay_ket_thuc: endDate,
                noi_dung: desc
            })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            let errorMsg = data.message || 'Có lỗi xảy ra!';
            if (data.errors) {
                errorMsg = Object.values(data.errors)[0][0];
            }
            showTournamentAlert(errorMsg, false);
            btn.disabled = false;
            btn.innerHTML = 'Gửi yêu cầu';
            return;
        }

        // Thành công: Hiển thị thông báo xanh
        showTournamentAlert(data.message || 'Gửi yêu cầu thành công! Vui lòng chờ Admin duyệt.', true);
        
        // Tự động đóng Modal sau 2 giây và vẽ lại danh sách yêu cầu
        setTimeout(() => {
            closeCreateTournamentModal();
            renderRequests('giai_dau'); // Load lại danh sách giải đấu vừa tạo
            btn.disabled = false;
            btn.innerHTML = 'Gửi yêu cầu';
        }, 2000);

    } catch (error) {
        showTournamentAlert('Không thể kết nối đến máy chủ!', false);
        btn.disabled = false;
        btn.innerHTML = 'Gửi yêu cầu';
    }
}

// ======================================================
// MODULE: XỬ LÝ BẬT/TẮT HỘP QUY ĐỊNH DẠNG POPOVER
// ======================================================
function toggleRuleDropdown(event) {
    event.stopPropagation(); // Ngăn sự kiện nổi bọt để tránh bị window click đóng ngay lập tức
    const box = document.getElementById('rule-dropdown-box');
    if (box) {
        box.style.display = (box.style.display === 'block') ? 'none' : 'block';
    }
}

// Bắt sự kiện click toàn màn hình để ẩn hộp quy định khi bấm ra ngoài
window.addEventListener('click', function(e) {
    const box = document.getElementById('rule-dropdown-box');
    if (box && box.style.display === 'block') {
        // Kiểm tra xem cú click có nằm bên trong hộp quy định hay không
        // Nếu click bên ngoài -> ẩn hộp đi
        if (!box.contains(e.target)) {
            box.style.display = 'none';
        }
    }
});

// ======================================================
// MODULE: QUẢN LÝ VÍ, LỌC NÂNG CAO & XUẤT SAO KÊ
// ======================================================
let allMyTransactionsData = [];
let filteredMyTransactionsData = [];
let txFilterState = {
    mode: 'all', // 'all' | 'day' | 'range' | 'month' | 'year'
    day: '',
    from: '',
    to: '',
    month: '',
    year: String(new Date().getFullYear())
};

// 1. Render Giao diện Ví
async function renderWallet(statusMessage = null, isSuccess = true) {
    updateActiveNav('renderWallet');
    currentClusterId = null;

    // Reset bộ lọc về mặc định khi mở lại trang Ví
    const now = new Date();
    const pad = n => (n < 10 ? '0' + n : n);
    const todayYmd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const currentMonthYm = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;

    txFilterState = {
        mode: 'all',
        day: todayYmd,
        from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
        to: todayYmd,
        month: currentMonthYm,
        year: String(now.getFullYear())
    };

    await syncUserWallet();

    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    const balance = Number(user?.SoDuVi || 0).toLocaleString('vi-VN') + 'đ';

    let alertHtml = '';
    if (statusMessage) {
        const alertClass = isSuccess ? 'success' : 'error';
        alertHtml = `<div id="wallet-page-alert" class="modal-alert ${alertClass}" style="display: block; margin: 0 0 20px 0; font-weight: 600;">${statusMessage}</div>`;
    }

    appContent.innerHTML = `
        <div class="page-header" style="margin-bottom: 26px; padding: 22px 28px; border-radius: 18px; background: linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%); border: 1px solid #bbf7d0; border-left: 5px solid var(--primary); box-shadow: var(--shadow-sm);">
            <div style="font-size: 0.76rem; font-weight: 700; color: var(--primary); text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 4px;">
                <i class="fa-solid fa-wallet"></i> Ví điện tử DN Football
            </div>
            <h1 class="page-title" style="margin-bottom: 4px;">Quản lý Tài chính</h1>
            <p class="page-subtitle">Ví điện tử cá nhân và sao kê chi tiết lịch sử biến động số dư</p>
        </div>

        ${alertHtml}

        <div style="display: grid; grid-template-columns: 380px 1fr; gap: 28px; align-items: start;">
            <!-- Cột trái: Thẻ Số dư khả dụng -->
            <div style="display: flex; flex-direction: column; gap: 18px;">
                <div style="background: linear-gradient(135deg, var(--primary) 0%, #047857 100%); border-radius: 20px; padding: 30px; color: white; box-shadow: 0 15px 30px rgba(16, 185, 129, 0.25); position: relative; overflow: hidden;">
                    <div style="position: absolute; top: -30px; right: -30px; width: 150px; height: 150px; background: rgba(255,255,255,0.1); border-radius: 50%;"></div>
                    <div style="position: absolute; bottom: -20px; right: 50px; width: 80px; height: 80px; background: rgba(255,255,255,0.05); border-radius: 50%;"></div>
                    
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; position: relative; z-index: 2;">
                        <div>
                            <h3 style="margin: 0; font-weight: 500; font-size: 1.05rem; opacity: 0.9;">Số dư khả dụng</h3>
                            <div id="main-wallet-balance" style="font-size: 2.8rem; font-weight: 700; margin: 10px 0 30px 0; letter-spacing: -1px;">${balance}</div>
                        </div>
                        <i class="fa-solid fa-wallet" style="font-size: 2rem; opacity: 0.8;"></i>
                    </div>
                    
                    <div style="display: flex; gap: 12px; position: relative; z-index: 2;">
                        <button onclick="openDepositModal()" style="flex: 1; padding: 12px; border-radius: 12px; border: none; background: white; color: var(--primary); font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
                            <i class="fa-solid fa-plus-circle"></i> Nạp tiền
                        </button>
                        <button onclick="openWithdrawModal()" style="flex: 1; padding: 12px; border-radius: 12px; border: 1.5px solid rgba(255,255,255,0.4); background: rgba(255,255,255,0.1); color: white; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; backdrop-filter: blur(4px);">
                            <i class="fa-solid fa-money-bill-transfer"></i> Rút tiền
                        </button>
                    </div>
                </div>

                <div style="background: #ffffff; border: 1px solid var(--border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--shadow-sm);">
                    <div style="font-size: 0.85rem; font-weight: 700; color: #0f172a; margin-bottom: 10px; display: flex; align-items: center; gap: 8px;">
                        <i class="fa-solid fa-shield-check" style="color: var(--primary);"></i> Thông tin giao dịch an toàn
                    </div>
                    <div style="font-size: 0.83rem; color: #64748b; line-height: 1.6;">
                        <div style="margin-bottom: 6px;">&bull; <strong>Nạp / Rút tiền:</strong> Biên lai giao dịch được gửi tự động về Email cá nhân.</div>
                        <div>&bull; <strong>Hoàn cọc tự động:</strong> Tiền cọc hủy sân hợp lệ được cộng trả trực tiếp vào ví 100%.</div>
                    </div>
                </div>
            </div>

            <!-- Cột phải: Lịch sử giao dịch + Bộ lọc nâng cao + Xuất sao kê -->
            <div style="background: white; border-radius: 20px; padding: 24px 26px; box-shadow: var(--shadow-sm); border: 1px solid var(--border); display: flex; flex-direction: column;">
                <!-- Hàng tiêu đề + Nút Xuất sao kê -->
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; padding-bottom: 14px; margin-bottom: 14px; border-bottom: 1px solid #f1f5f9;">
                    <h3 style="margin: 0; font-size: 1.2rem; font-weight: 800; color: var(--text-dark); display: flex; align-items: center; gap: 10px;">
                        <span style="width: 34px; height: 34px; border-radius: 10px; background: #f0fdf4; color: var(--primary); display: inline-flex; align-items: center; justify-content: center; font-size: 0.95rem;">
                            <i class="fa-solid fa-clock-rotate-left"></i>
                        </span>
                        Lịch sử biến động số dư
                    </h3>
                    <button type="button" onclick="exportTransactionStatement()" style="height: 38px; padding: 0 14px; border-radius: 9px; border: 1px solid #93c5fd; background: #eff6ff; color: #1d4ed8; font-weight: 700; font-size: 0.85rem; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;">
                        <i class="fa-solid fa-file-export"></i> Xuất sao kê
                    </button>
                </div>

                <!-- Thanh bộ lọc thời gian -->
                <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 10px 12px; margin-bottom: 14px;">
                    <select id="tx-filter-mode" class="form-control" style="width: 175px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.86rem; font-weight: 600; background: #ffffff; cursor: pointer;" onchange="handleTxFilterModeChange(this.value)">
                        <option value="all">Tất cả thời gian</option>
                        <option value="day">Lọc theo ngày</option>
                        <option value="range">Từ ngày đến ngày</option>
                        <option value="month">Lọc theo tháng</option>
                        <option value="year">Lọc theo năm</option>
                    </select>

                    <div id="tx-filter-inputs-wrap" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 1;"></div>
                </div>

                <!-- Thanh tóm tắt kỳ sao kê -->
                <div id="tx-summary-bar" style="display: none; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 14px;"></div>
                
                <div id="transaction-list" style="flex: 1;">
                    <div style="text-align:center; padding: 30px;"><i class="fa-solid fa-spinner fa-spin" style="color: var(--primary); font-size: 1.5rem;"></i></div>
                </div>
            </div>
        </div>
    `;

    renderTxFilterInputs();
    loadTransactionHistory();

    if (statusMessage) {
        setTimeout(() => {
            const alertBox = document.getElementById('wallet-page-alert');
            if (alertBox) {
                alertBox.style.opacity = '0';
                setTimeout(() => alertBox.style.display = 'none', 500);
            }
        }, 2500);
    }
}

function getAvailableTransactionYears() {
    const years = new Set([new Date().getFullYear()]);
    allMyTransactionsData.forEach(tx => {
        if (tx.txYear) years.add(tx.txYear);
    });
    return Array.from(years).sort((a, b) => b - a);
}

function getAvailableTransactionMonths() {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const years = getAvailableTransactionYears();
    const monthSet = new Set();

    // Thêm các tháng có sẵn trong dữ liệu giao dịch
    allMyTransactionsData.forEach(tx => {
        if (tx.filterMonthStr) monthSet.add(tx.filterMonthStr);
    });

    // Bổ sung đầy đủ các tháng trong các năm khả dụng (năm hiện tại lấy đến tháng hiện tại)
    years.forEach(y => {
        const maxM = (y === currentYear) ? currentMonth : 12;
        for (let m = maxM; m >= 1; m--) {
            monthSet.add(`${y}-${m < 10 ? '0' + m : m}`);
        }
    });

    return Array.from(monthSet).sort((a, b) => b.localeCompare(a)); // Mới nhất lên đầu
}

window.renderTxFilterInputs = function() {
    const wrap = document.getElementById('tx-filter-inputs-wrap');
    if (!wrap) return;

    const mode = txFilterState.mode;
    if (mode === 'all') {
        wrap.innerHTML = `<span style="font-size: 0.82rem; color: #64748b;">Đang hiển thị toàn bộ lịch sử giao dịch của ví.</span>`;
        return;
    }

    if (mode === 'day') {
        wrap.innerHTML = `
            <input type="date" id="tx-filter-day" class="form-control" value="${txFilterState.day}" style="width: 160px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.86rem; background: #fff;" onchange="txFilterState.day = this.value; applyTransactionFiltersAndRender();">
        `;
        return;
    }

    if (mode === 'range') {
        wrap.innerHTML = `
            <span style="font-size: 0.82rem; color: #64748b; font-weight: 600;">Từ</span>
            <input type="date" id="tx-filter-from" class="form-control" value="${txFilterState.from}" style="width: 148px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.84rem; background: #fff;" onchange="handleTxRangeChange()">
            <span style="font-size: 0.82rem; color: #64748b; font-weight: 600;">đến</span>
            <input type="date" id="tx-filter-to" class="form-control" value="${txFilterState.to}" style="width: 148px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.84rem; background: #fff;" onchange="handleTxRangeChange()">
        `;
        return;
    }

    if (mode === 'month') {
        const months = getAvailableTransactionMonths();
        if (!txFilterState.month && months.length > 0) {
            txFilterState.month = months[0];
        }
        wrap.innerHTML = `
            <select id="tx-filter-month" class="form-control" style="width: 130px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.86rem; font-weight: 600; background: #fff; cursor: pointer;" onchange="txFilterState.month = this.value; applyTransactionFiltersAndRender();">
                ${months.map(ym => {
                    const [y, m] = ym.split('-');
                    return `<option value="${ym}" ${txFilterState.month === ym ? 'selected' : ''}>${m}/${y}</option>`;
                }).join('')}
            </select>
        `;
        return;
    }

    if (mode === 'year') {
        const years = getAvailableTransactionYears();
        wrap.innerHTML = `
            <select id="tx-filter-year" class="form-control" style="width: 130px; height: 36px; padding-top: 0; padding-bottom: 0; font-size: 0.86rem; font-weight: 600; background: #fff; cursor: pointer;" onchange="txFilterState.year = this.value; applyTransactionFiltersAndRender();">
                ${years.map(y => `<option value="${y}" ${String(txFilterState.year) === String(y) ? 'selected' : ''}>Năm ${y}</option>`).join('')}
            </select>
        `;
    }
};

window.handleTxFilterModeChange = function(newMode) {
    txFilterState.mode = newMode;
    renderTxFilterInputs();
    applyTransactionFiltersAndRender();
};

window.handleTxRangeChange = function() {
    const fromVal = document.getElementById('tx-filter-from')?.value || '';
    const toVal = document.getElementById('tx-filter-to')?.value || '';
    if (fromVal && toVal && fromVal > toVal) {
        showToast('Ngày bắt đầu không được lớn hơn ngày kết thúc!');
        return;
    }
    txFilterState.from = fromVal;
    txFilterState.to = toVal;
    applyTransactionFiltersAndRender();
};

function getTxFilterPeriodLabel() {
    const fmtYmd = (ymd) => ymd ? ymd.split('-').reverse().join('/') : '...';
    if (txFilterState.mode === 'day') return `Ngày ${fmtYmd(txFilterState.day)}`;
    if (txFilterState.mode === 'range') return `Từ ${fmtYmd(txFilterState.from)} đến ${fmtYmd(txFilterState.to)}`;
    if (txFilterState.mode === 'month') {
        if (!txFilterState.month) return 'Theo tháng';
        const [y, m] = txFilterState.month.split('-');
        return `Tháng ${m}/${y}`;
    }
    if (txFilterState.mode === 'year') return `Năm ${txFilterState.year}`;
    return 'Toàn bộ thời gian';
}

// 2. Load API Lịch sử giao dịch
async function loadTransactionHistory() {
    const listContainer = document.getElementById('transaction-list');
    if (!listContainer) return;

    try {
        const response = await fetch(`${API_BASE_URL}/giao-dich/cua-toi`);
        const data = await response.json();

        if (!data.success) throw new Error('API Error');

        const rawList = data.data || [];
        allMyTransactionsData = rawList.map(tx => {
            let localDateStr = '';
            let filterDateStr = '';
            let filterMonthStr = '';
            let txYear = null;

            if (tx.NgayTao) {
                const d = new Date(tx.NgayTao);
                const pad = n => (n < 10 ? '0' + n : n);
                localDateStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} - ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
                filterDateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                filterMonthStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
                txYear = d.getFullYear();
            }

            return {
                ...tx,
                displayDate: localDateStr,
                filterDateStr,
                filterMonthStr,
                txYear
            };
        });

        if (txFilterState.mode === 'year' || txFilterState.mode === 'month') {
            renderTxFilterInputs();
        }
        applyTransactionFiltersAndRender();
    } catch (e) {
        listContainer.innerHTML = `<div style="color: var(--danger); text-align: center; padding: 20px;">Lỗi tải dữ liệu giao dịch.</div>`;
    }
}

function applyTransactionFiltersAndRender() {
    const listContainer = document.getElementById('transaction-list');
    const summaryBar = document.getElementById('tx-summary-bar');
    if (!listContainer) return;

    const filtered = allMyTransactionsData.filter(tx => {
        if (txFilterState.mode === 'day') {
            return !txFilterState.day || tx.filterDateStr === txFilterState.day;
        }
        if (txFilterState.mode === 'range') {
            if (txFilterState.from && tx.filterDateStr < txFilterState.from) return false;
            if (txFilterState.to && tx.filterDateStr > txFilterState.to) return false;
            return true;
        }
        if (txFilterState.mode === 'month') {
            return !txFilterState.month || tx.filterMonthStr === txFilterState.month;
        }
        if (txFilterState.mode === 'year') {
            return !txFilterState.year || String(tx.txYear) === String(txFilterState.year);
        }
        return true;
    });

    filteredMyTransactionsData = filtered;

    const totalIn = filtered.filter(t => t.DongTien === 'Cong').reduce((s, t) => s + Number(t.SoTien || 0), 0);
    const totalOut = filtered.filter(t => t.DongTien !== 'Cong').reduce((s, t) => s + Number(t.SoTien || 0), 0);

    if (summaryBar) {
        if (filtered.length > 0) {
            summaryBar.style.display = 'grid';
            summaryBar.innerHTML = `
                <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:8px 12px;">
                    <div style="font-size:0.74rem; color:#64748b;">Số giao dịch</div>
                    <div style="font-size:0.98rem; font-weight:800; color:#0f172a;">${filtered.length} giao dịch</div>
                </div>
                <div style="background:#f0fdf4; border:1px solid #bbf7d0; border-radius:10px; padding:8px 12px;">
                    <div style="font-size:0.74rem; color:#166534;">Tổng ghi có (+)</div>
                    <div style="font-size:0.98rem; font-weight:800; color:#047857;">+${totalIn.toLocaleString('vi-VN')}đ</div>
                </div>
                <div style="background:#fef2f2; border:1px solid #fecaca; border-radius:10px; padding:8px 12px;">
                    <div style="font-size:0.74rem; color:#991b1b;">Tổng ghi nợ (-)</div>
                    <div style="font-size:0.98rem; font-weight:800; color:#dc2626;">-${totalOut.toLocaleString('vi-VN')}đ</div>
                </div>
            `;
        } else {
            summaryBar.style.display = 'none';
        }
    }

    if (filtered.length === 0) {
        listContainer.innerHTML = `
            <div style="text-align: center; color: var(--text-muted); padding: 50px 20px; border: 1px dashed #e2e8f0; border-radius: 14px;">
                <i class="fa-solid fa-receipt" style="font-size: 2.8rem; color: #cbd5e1; margin-bottom: 12px; display: block;"></i>
                <div style="font-weight: 600; color: #475569;">Chưa có giao dịch nào trong khoảng: ${getTxFilterPeriodLabel()}</div>
            </div>`;
        return;
    }

    let html = '<div style="display: flex; flex-direction: column; gap: 10px; max-height: 430px; overflow-y: auto; padding-right: 6px; scrollbar-width: thin; scrollbar-color: #cbd5e1 transparent;">';

    filtered.forEach(tx => {
        const isCong = tx.DongTien === 'Cong';
        const sign = isCong ? '+' : '-';
        const color = isCong ? '#047857' : '#dc2626';
        const amountBg = isCong ? '#ecfdf5' : '#fef2f2';
        const bgIcon = isCong ? '#d1fae5' : '#fee2e2';

        let icon = 'fa-money-bill-wave';
        if (tx.LoaiGiaoDich === 'NapTien') icon = 'fa-arrow-down';
        if (tx.LoaiGiaoDich === 'DatSan') icon = 'fa-calendar-check';
        if (tx.LoaiGiaoDich === 'RutTien') icon = 'fa-arrow-up';
        if (tx.LoaiGiaoDich === 'HoanTienHuyGap' || tx.LoaiGiaoDich === 'HoanTienHuySan') icon = 'fa-rotate-left';

        const soDuTruoc = Number(tx.SoDuTruoc || 0).toLocaleString('vi-VN');
        const soDuSau = Number(tx.SoDuSau || 0).toLocaleString('vi-VN');
        const maGD = tx.MaGiaoDich || tx.ID || '';

        let noiDungHienThi = tx.NoiDung || tx.LoaiGiaoDich;
        noiDungHienThi = noiDungHienThi.replace(/\(Mã GD:\s*[^)]+\)/gi, '').trim();

        html += `
            <div class="tx-item-card">
                <div style="display: flex; align-items: center; gap: 14px; max-width: 72%;">
                    <div style="width: 44px; height: 44px; flex-shrink: 0; border-radius: 12px; background: ${bgIcon}; color: ${color}; display: flex; align-items: center; justify-content: center; font-size: 1.1rem;">
                        <i class="fa-solid ${icon}"></i>
                    </div>
                    <div>
                        <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px;">
                            <span style="font-weight: 700; color: #0f172a; font-size: 0.94rem; line-height: 1.35;">${noiDungHienThi}</span>
                            ${maGD ? `<span style="font-family: monospace; font-size: 0.76rem; font-weight: 700; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 2px 8px; border-radius: 6px;">#${maGD}</span>` : ''}
                        </div>
                        <div style="font-size: 0.8rem; color: #64748b; display: flex; align-items: center; flex-wrap: wrap; gap: 10px;">
                            <span><i class="fa-regular fa-clock" style="margin-right: 4px;"></i>${tx.displayDate}</span>
                            <span style="background: #f1f5f9; padding: 2px 8px; border-radius: 6px; font-size: 0.76rem;">
                                Số dư: ${soDuTruoc}đ &rarr; <strong style="color: #0f172a;">${soDuSau}đ</strong>
                            </span>
                        </div>
                    </div>
                </div>
                <div style="font-weight: 800; font-size: 1.02rem; color: ${color}; background: ${amountBg}; padding: 6px 12px; border-radius: 8px; flex-shrink: 0;">
                    ${sign}${Number(tx.SoTien).toLocaleString('vi-VN')}đ
                </div>
            </div>
        `;
    });
    html += '</div>';
    listContainer.innerHTML = html;
}

// 3. Xuất Sao kê giao dịch kiểu Ngân hàng (In / Lưu PDF theo đúng bộ lọc đang chọn)
window.exportTransactionStatement = function() {
    if (!filteredMyTransactionsData || filteredMyTransactionsData.length === 0) {
        showToast('Không có giao dịch nào trong kỳ đã chọn để xuất sao kê!');
        return;
    }

    const user = JSON.parse(sessionStorage.getItem('dn_football_user')) || {};
    const periodLabel = getTxFilterPeriodLabel();
    const exportedAt = new Date().toLocaleString('vi-VN');

    // Sắp xếp tăng dần theo thời gian để đọc giống sao kê ngân hàng (từ giao dịch đầu kỳ -> cuối kỳ)
    const chronoList = [...filteredMyTransactionsData].sort((a, b) => new Date(a.NgayTao || 0) - new Date(b.NgayTao || 0));

    const openingBalance = Number(chronoList[0]?.SoDuTruoc || 0);
    const closingBalance = Number(chronoList[chronoList.length - 1]?.SoDuSau || 0);
    const totalCredit = chronoList.filter(t => t.DongTien === 'Cong').reduce((s, t) => s + Number(t.SoTien || 0), 0);
    const totalDebit = chronoList.filter(t => t.DongTien !== 'Cong').reduce((s, t) => s + Number(t.SoTien || 0), 0);

    const typeLabelMap = {
        NapTien: 'Nạp tiền ví',
        RutTien: 'Rút tiền ví',
        DatSan: 'Thanh toán đặt sân',
        HoanTienHuySan: 'Hoàn cọc hủy sân',
        HoanTienHuyGap: 'Hoàn cọc hủy gấp'
    };

    const rowsHtml = chronoList.map((tx, idx) => {
        const isCong = tx.DongTien === 'Cong';
        const maGD = tx.MaGiaoDich || tx.ID || '';
        const noiDung = String(tx.NoiDung || tx.LoaiGiaoDich || '').replace(/\(Mã GD:\s*[^)]+\)/gi, '').trim();
        const loaiText = typeLabelMap[tx.LoaiGiaoDich] || tx.LoaiGiaoDich;

        return `
            <tr>
                <td style="text-align:center;">${idx + 1}</td>
                <td style="text-align:center; white-space:nowrap;">${tx.displayDate}</td>
                <td style="text-align:center; font-family:monospace; font-weight:700;">#${maGD}</td>
                <td>
                    <div style="font-weight:700; color:#0f172a;">${loaiText}</div>
                    <div style="font-size:11.5px; color:#475569; margin-top:2px;">${noiDung}</div>
                </td>
                <td style="text-align:right; color:#dc2626; font-weight:700; white-space:nowrap;">${!isCong ? '-' + Number(tx.SoTien).toLocaleString('vi-VN') + 'đ' : ''}</td>
                <td style="text-align:right; color:#047857; font-weight:700; white-space:nowrap;">${isCong ? '+' + Number(tx.SoTien).toLocaleString('vi-VN') + 'đ' : ''}</td>
                <td style="text-align:right; font-weight:700; color:#0f172a; white-space:nowrap;">${Number(tx.SoDuSau || 0).toLocaleString('vi-VN')}đ</td>
            </tr>
        `;
    }).join('');

    const printWin = window.open('', '_blank', 'width=980,height=800');
    if (!printWin) {
        showToast('Vui lòng cho phép mở cửa sổ Pop-up để xuất sao kê!');
        return;
    }

    printWin.document.write(`
        <!DOCTYPE html>
        <html lang="vi">
        <head>
            <meta charset="UTF-8">
            <title>Sao kê ví điện tử DN Football - ${periodLabel}</title>
            <style>
                body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; font-size: 12.5px; line-height: 1.45; }
                .sheet { border: 1.5px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
                .head { padding: 18px 22px; background: #f8fafc; border-bottom: 2px solid #0b5d3b; display: flex; justify-content: space-between; align-items: flex-start; }
                .brand { font-size: 16px; font-weight: 800; color: #0b5d3b; }
                .title { font-size: 18px; font-weight: 800; color: #0f172a; text-transform: uppercase; }
                .meta { padding: 14px 22px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; border-bottom: 1px solid #e2e8f0; background: #ffffff; }
                .summary-grid { padding: 14px 22px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
                .sum-box { background: #fff; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; }
                .sum-lbl { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700; }
                .sum-val { font-size: 14px; font-weight: 800; margin-top: 4px; }
                .body-wrap { padding: 16px 22px; }
                table { width: 100%; border-collapse: collapse; font-size: 12px; }
                th, td { border: 1px solid #cbd5e1; padding: 8px 9px; vertical-align: top; }
                th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
                .foot { padding: 12px 22px; background: #f8fafc; border-top: 1px solid #cbd5e1; font-size: 11.5px; color: #64748b; display: flex; justify-content: space-between; }
                @media print { body { margin: 0; } .sheet { border: none; } }
            </style>
        </head>
        <body>
            <div class="sheet">
                <div class="head">
                    <div>
                        <div class="brand">HỆ THỐNG SÂN BÓNG ĐÁ DN FOOTBALL</div>
                        <div style="color:#475569; margin-top:3px;">Địa chỉ: TP. Đà Nẵng, Việt Nam</div>
                        <div style="color:#475569;">Hotline CSKH: 0899.244.124</div>
                    </div>
                    <div style="text-align:right;">
                        <div class="title">SAO KÊ TÀI KHOẢN VÍ ĐIỆN TỬ</div>
                        <div style="margin-top:4px;">Kỳ sao kê: <strong style="color:#0b5d3b;">${periodLabel}</strong></div>
                        <div style="color:#64748b; font-size:11.5px;">Ngày xuất: ${exportedAt}</div>
                    </div>
                </div>

                <div class="meta">
                    <div><strong>Chủ tài khoản:</strong> ${user.HoTen || 'Khách hàng'}</div>
                    <div><strong>Mã khách hàng:</strong> #${user.MaNguoiDung || user.ID || ''}</div>
                    <div><strong>Số điện thoại:</strong> ${user.SoDienThoai || 'N/A'}</div>
                    <div><strong>Email:</strong> ${user.Email || 'N/A'}</div>
                    <div><strong>Tổng số giao dịch trong kỳ:</strong> ${chronoList.length} giao dịch</div>
                    <div><strong>Số dư ví hiện tại:</strong> <strong style="color:#0b5d3b;">${Number(user.SoDuVi || 0).toLocaleString('vi-VN')}đ</strong></div>
                </div>

                <div class="summary-grid">
                    <div class="sum-box">
                        <div class="sum-lbl">Số dư đầu kỳ</div>
                        <div class="sum-val" style="color:#334155;">${openingBalance.toLocaleString('vi-VN')}đ</div>
                    </div>
                    <div class="sum-box">
                        <div class="sum-lbl">Tổng ghi có (+)</div>
                        <div class="sum-val" style="color:#047857;">+${totalCredit.toLocaleString('vi-VN')}đ</div>
                    </div>
                    <div class="sum-box">
                        <div class="sum-lbl">Tổng ghi nợ (-)</div>
                        <div class="sum-val" style="color:#dc2626;">-${totalDebit.toLocaleString('vi-VN')}đ</div>
                    </div>
                    <div class="sum-box">
                        <div class="sum-lbl">Số dư cuối kỳ</div>
                        <div class="sum-val" style="color:#0b5d3b;">${closingBalance.toLocaleString('vi-VN')}đ</div>
                    </div>
                </div>

                <div class="body-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th style="width:36px; text-align:center;">STT</th>
                                <th style="width:130px; text-align:center;">Thời gian</th>
                                <th style="width:96px; text-align:center;">Mã GD</th>
                                <th style="text-align:left;">Diễn giải giao dịch</th>
                                <th style="width:100px; text-align:right;">Ghi nợ (-)</th>
                                <th style="width:100px; text-align:right;">Ghi có (+)</th>
                                <th style="width:110px; text-align:right;">Số dư sau GD</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>

                <div class="foot">
                    <span>Sao kê điện tử được khởi tạo tự động từ hệ thống DN Football.</span>
                    <span>Đơn vị tiền tệ: VNĐ</span>
                </div>
            </div>
            <script>window.onload = function(){ setTimeout(() => window.print(), 350); };<\/script>
        </body>
        </html>
    `);
    printWin.document.close();
};

// Hàm hỗ trợ render thông báo tại thẻ ví mà không cần load lại trang
function showWalletAlert(message, isSuccess) {
    renderWallet(message, isSuccess);
}

// 3. Logic điều khiển Modal Nạp tiền bằng Custom Alert
function showDepositAlert(message, isSuccess) {
    const alertBox = document.getElementById('deposit-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';

    setTimeout(() => {
        alertBox.style.display = 'none';
    }, 2500);
}

function openDepositModal() {
    document.getElementById('deposit-alert').style.display = 'none';
    document.getElementById('deposit-amount').value = '';
    document.getElementById('deposit-modal').style.display = 'flex';
}

function closeDepositModal() {
    document.getElementById('deposit-modal').style.display = 'none';
}

// Modal hiển thị kết quả Nạp tiền Ví qua cổng VNPay (Thành công / Thất bại / Lỗi chữ ký)
window.showCustomerVnpayResultModal = function(status, amount = null) {
    let modal = document.getElementById('customer-vnpay-result-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'customer-vnpay-result-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 100000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCustomerVnpayResultModal();
        };
        document.body.appendChild(modal);
    }

    const user = JSON.parse(sessionStorage.getItem('dn_football_user') || '{}');
    const currentBalanceStr = Number(user.SoDuVi || 0).toLocaleString('vi-VN') + 'đ';
    const isSuccess = (status === 'success');

    let title = '';
    let message = '';
    let iconHtml = '';
    let modalBg = '';
    let modalBorder = '';
    let titleColor = '';
    let msgBg = '';
    let msgBorder = '';
    let msgColor = '';
    let actionButtonsHtml = '';

    if (isSuccess) {
        const amountStr = amount ? `<strong style="color: #059669; font-size: 1.08rem;">+${Number(amount).toLocaleString('vi-VN')}đ</strong>` : 'thành công';
        title = 'Nạp tiền ví thành công!';
        message = `Giao dịch thanh toán qua cổng <strong>VNPay</strong> đã hoàn tất.<br>Hệ thống đã cộng ${amountStr} vào ví điện tử của bạn.<br><div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed #6ee7b7; color: #0f172a;">Số dư ví hiện tại: <strong style="color: #047857; font-size: 1.05rem;">${currentBalanceStr}</strong></div>`;
        iconHtml = '<div style="width: 72px; height: 72px; border-radius: 50%; background: #d1fae5; color: #059669; border: 3px solid #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 2.3rem; margin-bottom: 14px; box-shadow: 0 6px 16px rgba(16, 185, 129, 0.22);"><i class="fa-solid fa-check"></i></div>';
        modalBg = 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 100%)';
        modalBorder = '1.5px solid #bbf7d0';
        titleColor = '#065f46';
        msgBg = '#ecfdf5';
        msgBorder = '1px solid #a7f3d0';
        msgColor = '#047857';
        actionButtonsHtml = `
            <button type="button" class="btn-outline" style="flex: 1; padding: 11px 16px; border-radius: 10px; font-weight: 600; background: #fff; border-color: #cbd5e1; color: #475569;" onclick="closeCustomerVnpayResultModal()">Đóng</button>
            <button type="button" class="btn-primary" style="flex: 1.2; padding: 11px 16px; border-radius: 10px; font-weight: 700; background: #10b981; border-color: #10b981;" onclick="closeCustomerVnpayResultModal(); renderClusters();">
                <i class="fa-solid fa-futbol" style="margin-right: 6px;"></i> Đặt sân ngay
            </button>
        `;
    } else {
        if (status === 'failed') {
            title = 'Nạp tiền không thành công';
            message = 'Giao dịch thanh toán VNPay đã bị hủy hoặc không hoàn tất. Số dư ví của bạn không bị thay đổi.';
        } else if (status === 'invalid_signature') {
            title = 'Lỗi xác thực chữ ký';
            message = 'Chữ ký bảo mật từ cổng thanh toán VNPay không hợp lệ. Vui lòng thực hiện lại giao dịch!';
        } else {
            title = 'Có lỗi xảy ra';
            message = 'Không thể xử lý giao dịch nạp tiền vào lúc này. Vui lòng thử lại hoặc liên hệ Hotline hỗ trợ!';
        }

        iconHtml = '<div style="width: 72px; height: 72px; border-radius: 50%; background: #fecdd3; color: #e11d48; border: 3px solid #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 2.3rem; margin-bottom: 14px; box-shadow: 0 6px 16px rgba(225, 29, 72, 0.2);"><i class="fa-solid fa-xmark"></i></div>';
        modalBg = 'linear-gradient(180deg, #fff1f2 0%, #ffe4e6 100%)';
        modalBorder = '1.5px solid #fda4af';
        titleColor = '#9f1239';
        msgBg = 'rgba(255, 255, 255, 0.8)';
        msgBorder = '1px dashed #fda4af';
        msgColor = '#881337';
        actionButtonsHtml = `
            <button type="button" class="btn-outline" style="flex: 1; padding: 11px 16px; border-radius: 10px; font-weight: 600; background: #ffffff; border: 1px solid #fda4af; color: #be123c;" onclick="closeCustomerVnpayResultModal()">Đóng</button>
            <button type="button" class="btn-primary" style="flex: 1.2; padding: 11px 16px; border-radius: 10px; font-weight: 700; background: #2563eb; border-color: #2563eb;" onclick="closeCustomerVnpayResultModal(); openDepositModal();">
                <i class="fa-solid fa-rotate-right" style="margin-right: 6px;"></i> Thử nạp lại
            </button>
        `;
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 440px; width: 92%; text-align: center; padding: 28px 24px; border-radius: 18px; background: ${modalBg}; border: ${modalBorder}; box-shadow: 0 20px 40px rgba(15, 23, 42, 0.25);">
            ${iconHtml}
            <h3 style="margin: 0 0 12px 0; font-size: 1.35rem; font-weight: 800; color: ${titleColor};">${title}</h3>
            <div style="background: ${msgBg}; border: ${msgBorder}; color: ${msgColor}; padding: 14px 16px; border-radius: 12px; margin: 0 0 22px 0; line-height: 1.6; font-size: 0.92rem; font-weight: 500;">
                ${message}
            </div>
            <div style="display: flex; gap: 10px; justify-content: center;">
                ${actionButtonsHtml}
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.closeCustomerVnpayResultModal = function() {
    const modal = document.getElementById('customer-vnpay-result-modal');
    if (modal) modal.style.display = 'none';
};

// 4. API Gửi yêu cầu lấy URL VNPay
async function processDeposit() {
    document.getElementById('deposit-alert').style.display = 'none';
    const amount = document.getElementById('deposit-amount').value;
    
    if (!amount || amount < 10000) {
        showDepositAlert('Vui lòng nhập số tiền hợp lệ (tối thiểu 10.000đ)', false);
        return;
    }

    const btn = document.querySelector('#deposit-modal .btn-primary');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang kết nối VNPay...';

    try {
        const response = await fetch(`${API_BASE_URL}/vnpay/nap-tien`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ so_tien: amount })
        });
        
        const data = await response.json();
        if (data.success && data.url) {
            window.location.href = data.url; 
        } else {
            showDepositAlert('Lỗi: ' + (data.message || 'Hệ thống đang bận.'), false);
            btn.disabled = false;
            btn.innerHTML = originalText;
        }
    } catch (error) {
        showDepositAlert('Lỗi kết nối đến máy chủ. Vui lòng thử lại sau.', false);
        btn.disabled = false;
        btn.innerHTML = originalText;
    }
}

// ======================================================
// MODULE: RÚT TIỀN TRỰC TIẾP TỪ VÍ
// ======================================================
function showWithdrawAlert(message, isSuccess) {
    const alertBox = document.getElementById('withdraw-alert');
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';
    setTimeout(() => alertBox.style.display = 'none', 3000);
}

function openWithdrawModal() {
    const user = JSON.parse(sessionStorage.getItem('dn_football_user')) || {};
    document.getElementById('withdraw-alert').style.display = 'none';
    document.getElementById('withdraw-amount').value = '';
    document.getElementById('withdraw-bank').value = user.TenNganHang || '';
    document.getElementById('withdraw-stk').value = user.STKNganHang || '';
    document.getElementById('withdraw-owner').value = user.TenTaiKhoan || '';
    document.getElementById('withdraw-modal').style.display = 'flex';
}

function closeWithdrawModal() {
    document.getElementById('withdraw-modal').style.display = 'none';
}

async function submitWithdrawRequest() {
    const user = JSON.parse(sessionStorage.getItem('dn_football_user'));
    const amountInput = document.getElementById('withdraw-amount').value.trim();
    const amount = Number(amountInput);
    const bank = document.getElementById('withdraw-bank').value.trim();
    const stk = document.getElementById('withdraw-stk').value.trim();
    const owner = document.getElementById('withdraw-owner').value.trim();

    // Kiểm tra không được để trống bất kỳ trường nào
    if (!amountInput || !bank || !stk || !owner) {
        return showWithdrawAlert('Vui lòng điền đầy đủ Số tiền, Tên ngân hàng, Số tài khoản và Tên chủ tài khoản!', false);
    }
    if (isNaN(amount) || amount < 50000) {
        return showWithdrawAlert('Số tiền rút tối thiểu là 50,000đ!', false);
    }
    if (amount > Number(user.SoDuVi)) {
        return showWithdrawAlert('Số dư ví không đủ để thực hiện giao dịch!', false);
    }

    const btn = document.getElementById('btn-submit-withdraw');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';

    try {
        const response = await fetch(`${API_BASE_URL}/giao-dich/rut-tien`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                so_tien: amount,
                ngan_hang: bank,
                so_tai_khoan: stk,
                chu_tai_khoan: owner.toUpperCase()
            })
        });
        const data = await response.json();

        if (response.ok && data.success) {
            showWithdrawAlert(data.message || 'Rút tiền thành công!', true);

            // Đồng bộ lại số dư ví trên Header, Thẻ Ví và Lịch sử giao dịch ngay lập tức
            await syncUserWallet();
            loadNotifications();

            setTimeout(() => {
                closeWithdrawModal();
                btn.disabled = false;
                btn.innerHTML = 'Xác nhận rút tiền';
            }, 1500);
        } else {
            showWithdrawAlert(data.message || 'Lỗi hệ thống.', false);
            btn.disabled = false;
            btn.innerHTML = 'Xác nhận rút tiền';
        }
    } catch (e) {
        showWithdrawAlert('Lỗi kết nối máy chủ.', false);
        btn.disabled = false;
        btn.innerHTML = 'Xác nhận rút tiền';
    }
}

// ======================================================
// MODULE: THÔNG BÁO (NOTIFICATIONS)
// ======================================================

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
            const bgClass = isUnread ? 'background-color: #f0fdf4;' : 'background-color: #ffffff;'; // Nền xanh nhạt nếu chưa đọc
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
    
    // Đóng menu User (avatar) nếu đang mở để tránh chồng chéo
    document.getElementById('user-dropdown').classList.remove('show');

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
// MODULE: TẠO YÊU CẦU HỦY GẤP (CHỌN NHIỀU ĐẶT SÂN THEO TỪNG HÓA ĐƠN)
// ======================================================
function showUrgentCancelAlert(message, isSuccess) {
    const alertBox = document.getElementById('urgent-cancel-alert');
    if (!alertBox) return;
    alertBox.textContent = message;
    alertBox.className = 'modal-alert ' + (isSuccess ? 'success' : 'error');
    alertBox.style.display = 'block';
}

// Hàm tự động dựng khung danh sách chọn theo Hóa đơn ngay bên trong Modal (không cần sửa file customer.html)
function ensureUrgentCancelMultiPickerContainer() {
    const selectBox = document.getElementById('uc-booking-id');
    if (selectBox) {
        selectBox.style.display = 'none'; // Ẩn thẻ <select> cũ
    }

    const modalContent = document.querySelector('#urgent-cancel-modal .modal-content');
    if (modalContent) {
        modalContent.style.maxWidth = '600px';
        modalContent.style.width = '94%';
    }

    let container = document.getElementById('uc-multi-picker-container');
    if (!container && selectBox && selectBox.parentNode) {
        const labelEl = selectBox.parentNode.querySelector('label');
        if (labelEl) {
            labelEl.innerHTML = 'Chọn các lịch đặt muốn hủy gấp <span style="color: #ef4444;">*</span> <span style="font-size: 0.78rem; font-weight: 500; color: #64748b;">(Nhóm theo Hóa đơn &bull; Có thể chọn nhiều ca)</span>';
        }
        container = document.createElement('div');
        container.id = 'uc-multi-picker-container';
        selectBox.parentNode.insertBefore(container, selectBox.nextSibling);
    }
    return container;
}

async function openUrgentCancelModal() {
    const alertBox = document.getElementById('urgent-cancel-alert');
    if (alertBox) alertBox.style.display = 'none';
    const reasonEl = document.getElementById('uc-reason');
    if (reasonEl) reasonEl.value = '';

    const pickerContainer = ensureUrgentCancelMultiPickerContainer();
    if (pickerContainer) {
        pickerContainer.innerHTML = `
            <div style="text-align: center; padding: 28px 16px; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 12px; color: #64748b;">
                <i class="fa-solid fa-spinner fa-spin" style="color: var(--primary); font-size: 1.4rem; margin-bottom: 8px; display: block;"></i>
                Đang tải danh sách lịch đặt theo Hóa đơn...
            </div>
        `;
    }

    document.getElementById('urgent-cancel-modal').style.display = 'flex';

    try {
        const [dsRes, ygRes] = await Promise.all([
            fetch(`${API_BASE_URL}/dat-san/cua-toi`),
            fetch(`${API_BASE_URL}/yeu-cau-huy-gap/cua-toi`)
        ]);

        const dsData = await dsRes.json();
        const ygData = await ygRes.json();

        if (!dsData.success || !pickerContainer) return;

        const listDatSan = dsData.data || [];
        const listYeuCau = ygData.success ? (ygData.data || []) : [];

        // 1. Tìm các đặt sân / giải đấu đang có yêu cầu chờ duyệt để loại trừ
        const pendingDatSanIds = new Set();
        const pendingGiaiDauIds = new Set();

        listYeuCau.forEach(yc => {
            if (yc.TrangThai === 'ChoDuyet') {
                const dsId = yc.MaDatSan || yc.ID_DatSan;
                if (dsId) pendingDatSanIds.add(String(dsId));
                const gdId = yc.dat_san ? (yc.dat_san.MaGiaiDau || yc.dat_san.ID_GiaiDau) : null;
                if (gdId) pendingGiaiDauIds.add(String(gdId));
            }
        });

        const activeBookings = listDatSan.filter(item => {
            if (item.TrangThai !== 'DaCoc') return false;
            const itemId = String(item.MaDatSan || item.ID);
            const gdId = item.MaGiaiDau || item.ID_GiaiDau;
            if (pendingDatSanIds.has(itemId)) return false;
            if (gdId && pendingGiaiDauIds.has(String(gdId))) return false;
            return true;
        });

        if (activeBookings.length === 0) {
            pickerContainer.innerHTML = `
                <div style="padding: 24px 16px; text-align: center; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 12px; color: #64748b; font-size: 0.9rem;">
                    <i class="fa-regular fa-calendar-xmark" style="font-size: 1.8rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
                    Bạn hiện không có lịch đặt sân nào ở trạng thái <strong>Đã cọc</strong> để gửi yêu cầu hủy.
                </div>
            `;
            return;
        }

        // 2. Tính tổng tiền cọc của từng Giải đấu (vì giải đấu hủy theo toàn bộ giải)
        const tournamentStatsMap = {};
        activeBookings.forEach(item => {
            const gdId = item.MaGiaiDau || item.ID_GiaiDau;
            if (gdId) {
                const key = String(gdId);
                if (!tournamentStatsMap[key]) {
                    tournamentStatsMap[key] = { count: 0, totalCoc: 0 };
                }
                tournamentStatsMap[key].count++;
                tournamentStatsMap[key].totalCoc += Number(item.TienCoc || 0);
            }
        });

        // 3. Lọc các đặt sân thỏa điều kiện Hủy Gấp:
        //    - Đá phong trào: còn <= 10 tiếng trước giờ bóng lăn (hoursDiff <= 10 && hoursDiff > -2)
        //    - Giải đấu: trận khai mạc còn <= 7 ngày (168 tiếng)
        const now = new Date();
        const processedTournaments = new Set();
        const filteredBookings = [];

        activeBookings.sort((a, b) => {
            const tA = new Date(`${a.NgayDa}T${a.khung_gio ? a.khung_gio.GioBatDau : '00:00:00'}`).getTime();
            const tB = new Date(`${b.NgayDa}T${b.khung_gio ? b.khung_gio.GioBatDau : '00:00:00'}`).getTime();
            return tA - tB;
        });

        activeBookings.forEach(item => {
            const gioBatDau = item.khung_gio ? item.khung_gio.GioBatDau : '00:00:00';
            const matchTime = new Date(`${item.NgayDa}T${gioBatDau}`);
            const hoursDiff = (matchTime.getTime() - now.getTime()) / (1000 * 3600);
            const gdId = item.MaGiaiDau || item.ID_GiaiDau;

            if (gdId) {
                const gdKey = String(gdId);
                if (hoursDiff <= 168) {
                    if (!processedTournaments.has(gdKey)) {
                        processedTournaments.add(gdKey);
                        item._hoursDiff = hoursDiff;
                        item._tourMatchCount = tournamentStatsMap[gdKey]?.count || 1;
                        item._tourTotalCoc = tournamentStatsMap[gdKey]?.totalCoc || Number(item.TienCoc || 0);
                        filteredBookings.push(item);
                    }
                } else {
                    processedTournaments.add(gdKey);
                }
            } else {
                // Phong trào: sát giờ < 10 tiếng
                if (hoursDiff <= 10) {
                    item._hoursDiff = hoursDiff;
                    filteredBookings.push(item);
                }
            }
        });

        if (filteredBookings.length === 0) {
            pickerContainer.innerHTML = `
                <div style="padding: 22px 16px; text-align: center; background: #f0fdf4; border: 1px dashed #86efac; border-radius: 12px; color: #166534; font-size: 0.88rem; line-height: 1.5;">
                    <i class="fa-solid fa-circle-check" style="font-size: 1.6rem; color: #16a34a; margin-bottom: 8px; display: block;"></i>
                    Tất cả các lịch đặt sân hiện tại của bạn đều còn dư thời gian quy định (&gt; 10 tiếng với đá phong trào hoặc &gt; 7 ngày với giải đấu).<br>
                    <strong>Bạn có thể tự hủy miễn phí và nhận lại 100% cọc ngay tại mục Lịch sử đặt sân!</strong>
                </div>
            `;
            return;
        }

        // 4. Gom nhóm các lịch đủ điều kiện hủy gấp theo từng HÓA ĐƠN ĐẶT SÂN (MaHoaDonDatSan)
        const invoiceGroupsMap = new Map();
        filteredBookings.forEach(item => {
            const maHD = item.MaHoaDonDatSan || item.chi_tiet_hoa_don?.MaHoaDonDatSan || item.hoa_don_dat_san?.MaHoaDonDatSan || null;
            const groupKey = maHD ? String(maHD) : ('LE_' + (item.MaDatSan || item.ID));
            const cumSanName = item.san_bong?.cum_san?.TenCumSan || 'Cụm sân DN Football';

            if (!invoiceGroupsMap.has(groupKey)) {
                invoiceGroupsMap.set(groupKey, {
                    groupKey: groupKey,
                    maHoaDon: maHD,
                    cumSanName: cumSanName,
                    items: []
                });
            }
            invoiceGroupsMap.get(groupKey).items.push(item);
        });

        // 5. Render danh sách từng Hóa đơn + Checkbox từng đặt sân
        let groupsHtml = '';
        invoiceGroupsMap.forEach(group => {
            const safeGroupKey = String(group.groupKey).replace(/[^a-zA-Z0-9_-]/g, '_');
            const headerTitle = group.maHoaDon
                ? `Hóa đơn #${group.maHoaDon}`
                : `Đặt sân lẻ`;

            const selectAllInvoiceBtn = group.items.length > 1 ? `
                <button type="button" onclick="toggleUrgentCancelInvoiceGroup('${safeGroupKey}')" style="font-size: 0.75rem; font-weight: 700; color: #0b5d3b; background: #ffffff; border: 1px solid #86efac; padding: 3px 10px; border-radius: 6px; cursor: pointer; transition: 0.15s;">
                    <i class="fa-solid fa-check-double"></i> Chọn cả HĐ (${group.items.length})
                </button>
            ` : `<span style="font-size: 0.75rem; font-weight: 600; color: #047857;">1 mục</span>`;

            const itemsHtml = group.items.map(item => {
                const maDS = item.MaDatSan || item.ID;
                const gdId = item.MaGiaiDau || item.ID_GiaiDau;
                const isTour = Boolean(gdId);
                const sanName = item.san_bong ? item.san_bong.TenSan : 'Sân bóng';
                const parts = String(item.NgayDa || '').split('-');
                const dateStr = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : item.NgayDa;
                const timeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';

                // Tính thời gian còn lại đến giờ bóng lăn để hiển thị trực quan
                let timeRemainBadge = '';
                if (typeof item._hoursDiff === 'number') {
                    if (item._hoursDiff > 0) {
                        const h = Math.floor(item._hoursDiff);
                        const m = Math.round((item._hoursDiff - h) * 60);
                        const timeText = h > 0 ? `Còn ${h}h${m > 0 ? m + 'p' : ''}` : `Còn ${Math.max(1, m)} phút`;
                        timeRemainBadge = `<span style="font-size: 0.72rem; background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; padding: 1px 7px; border-radius: 99px; font-weight: 700;">⏳ ${timeText}</span>`;
                    } else {
                        timeRemainBadge = `<span style="font-size: 0.72rem; background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; padding: 1px 7px; border-radius: 99px; font-weight: 700;">Sát giờ đá</span>`;
                    }
                }

                const cocAmount = isTour ? Number(item._tourTotalCoc || item.TienCoc || 0) : Number(item.TienCoc || 0);
                const titleLine = isTour
                    ? `<span style="font-family:monospace; color:#4338ca; background:#eef2ff; border:1px solid #c7d2fe; padding:1px 6px; border-radius:4px; font-size:0.78rem;">#GD-${gdId}</span> <strong style="color:#0f172a;">Giải: ${item.giai_dau?.TenGiaiDau || 'Giải đấu'}</strong> <span style="font-size:0.76rem; color:#4338ca; font-weight:600;">(${item._tourMatchCount} trận)</span>`
                    : `<span style="font-family:monospace; color:#0b5d3b; background:#f0fdf4; border:1px solid #bbf7d0; padding:1px 6px; border-radius:4px; font-size:0.78rem;">#PT-${maDS}</span> <strong style="color:#0f172a;">${sanName}</strong>`;

                const subLine = isTour
                    ? `Khai mạc: <strong>${timeStr}</strong> ngày <strong>${dateStr}</strong>`
                    : `Khung giờ: <strong style="color:var(--primary);">${timeStr}</strong> &bull; Ngày: <strong>${dateStr}</strong>`;

                return `
                    <label style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 9px; margin-bottom: 7px; cursor: pointer; transition: all 0.15s;" onmouseover="this.style.borderColor='#16a34a'; this.style.background='#f8fafc'" onmouseout="this.style.borderColor='#e2e8f0'; this.style.background='#ffffff'">
                        <div style="display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1;">
                            <input type="checkbox" class="uc-booking-checkbox uc-group-cb-${safeGroupKey}" value="${maDS}" data-coc="${cocAmount}" onchange="updateUrgentCancelSelectionSummary()" style="width: 17px; height: 17px; accent-color: #16a34a; cursor: pointer; flex-shrink: 0;">
                            <div style="min-width: 0; flex: 1;">
                                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 0.88rem; margin-bottom: 3px;">
                                    ${titleLine}
                                    ${timeRemainBadge}
                                </div>
                                <div style="font-size: 0.8rem; color: #64748b;">
                                    <i class="fa-regular fa-clock" style="margin-right: 3px;"></i>${subLine}
                                </div>
                            </div>
                        </div>
                        <div style="text-align: right; flex-shrink: 0; padding-left: 8px; border-left: 1px dashed #e2e8f0;">
                            <div style="font-size: 0.72rem; color: #64748b;">Tiền đã cọc</div>
                            <div style="font-size: 0.88rem; font-weight: 800; color: #047857;">${cocAmount.toLocaleString('vi-VN')}đ</div>
                        </div>
                    </label>
                `;
            }).join('');

            groupsHtml += `
                <div style="background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 12px; overflow: hidden; margin-bottom: 12px;">
                    <div style="background: #f0fdf4; border-bottom: 1px solid #bbf7d0; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <span style="background: #0b5d3b; color: #ffffff; font-family: monospace; font-weight: 700; font-size: 0.8rem; padding: 2px 8px; border-radius: 5px;">
                                <i class="fa-solid fa-file-invoice-dollar"></i> ${headerTitle}
                            </span>
                            <span style="font-size: 0.82rem; font-weight: 700; color: #1e293b;">
                                <i class="fa-solid fa-location-dot" style="color: var(--primary);"></i> ${group.cumSanName}
                            </span>
                        </div>
                        ${selectAllInvoiceBtn}
                    </div>
                    <div style="padding: 10px 10px 3px 10px;">
                        ${itemsHtml}
                    </div>
                </div>
            `;
        });

        pickerContainer.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; padding: 0 2px;">
                <span style="font-size: 0.8rem; color: #475569;">
                    Tìm thấy <strong>${filteredBookings.length}</strong> lịch sát giờ thuộc <strong>${invoiceGroupsMap.size}</strong> hóa đơn:
                </span>
                <div style="display: flex; gap: 6px;">
                    <button type="button" onclick="toggleAllUrgentCancelCheckboxes(true)" style="font-size: 0.75rem; font-weight: 700; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; cursor: pointer;">Chọn tất cả</button>
                    <button type="button" onclick="toggleAllUrgentCancelCheckboxes(false)" style="font-size: 0.75rem; font-weight: 600; padding: 3px 9px; border-radius: 6px; border: 1px solid #cbd5e1; background: #ffffff; color: #64748b; cursor: pointer;">Bỏ chọn</button>
                </div>
            </div>

            <div style="max-height: 270px; overflow-y: auto; padding-right: 4px;">
                ${groupsHtml}
            </div>

            <div style="margin-top: 8px; padding: 10px 14px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 0.84rem; color: #065f46; font-weight: 600;">
                    Đã chọn: <strong id="uc-selected-count" style="font-size: 0.95rem; color: #047857;">0</strong> lịch đặt sân
                </div>
                <div style="font-size: 0.84rem; color: #065f46;">
                    Tổng tiền cọc đề nghị hoàn: <strong id="uc-selected-total-coc" style="font-size: 1rem; font-weight: 800; color: #047857;">0đ</strong>
                </div>
            </div>
        `;

        // Nếu toàn bộ chỉ có đúng 1 lịch sát giờ thì tự động tích chọn sẵn giúp khách
        if (filteredBookings.length === 1) {
            toggleAllUrgentCancelCheckboxes(true);
        }
    } catch (error) {
        if (pickerContainer) {
            pickerContainer.innerHTML = `<div style="color: #dc2626; padding: 16px; text-align: center;">Lỗi kết nối máy chủ khi tải danh sách lịch đặt!</div>`;
        }
    }
}

// Chọn / Bỏ chọn toàn bộ các đặt sân trong cùng 1 Hóa đơn
window.toggleUrgentCancelInvoiceGroup = function(safeGroupKey) {
    const boxes = Array.from(document.querySelectorAll(`.uc-group-cb-${safeGroupKey}`));
    if (boxes.length === 0) return;
    const allChecked = boxes.every(cb => cb.checked);
    boxes.forEach(cb => { cb.checked = !allChecked; });
    updateUrgentCancelSelectionSummary();
};

// Chọn / Bỏ chọn tất cả Hóa đơn
window.toggleAllUrgentCancelCheckboxes = function(checked) {
    document.querySelectorAll('.uc-booking-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateUrgentCancelSelectionSummary();
};

// Cập nhật số lượng lịch đã chọn và tổng số tiền cọc dự kiến hoàn lại
window.updateUrgentCancelSelectionSummary = function() {
    const checkedBoxes = Array.from(document.querySelectorAll('.uc-booking-checkbox:checked'));
    const countEl = document.getElementById('uc-selected-count');
    const totalCocEl = document.getElementById('uc-selected-total-coc');

    const totalCoc = checkedBoxes.reduce((sum, cb) => sum + Number(cb.getAttribute('data-coc') || 0), 0);

    if (countEl) countEl.textContent = checkedBoxes.length;
    if (totalCocEl) totalCocEl.textContent = totalCoc.toLocaleString('vi-VN') + 'đ';

    if (checkedBoxes.length > 0) {
        const alertBox = document.getElementById('urgent-cancel-alert');
        if (alertBox && alertBox.classList.contains('error') && alertBox.textContent.includes('chọn')) {
            alertBox.style.display = 'none';
        }
    }
};

function closeUrgentCancelModal() {
    document.getElementById('urgent-cancel-modal').style.display = 'none';
}

async function submitUrgentCancelRequest() {
    const btn = document.getElementById('btn-submit-urgent-cancel');
    const checkedBoxes = Array.from(document.querySelectorAll('.uc-booking-checkbox:checked'));
    const selectedIds = checkedBoxes.map(cb => cb.value);
    const reason = document.getElementById('uc-reason')?.value.trim() || '';

    if (selectedIds.length === 0) {
        return showUrgentCancelAlert('Vui lòng tích chọn ít nhất 1 lịch đặt sân muốn hủy gấp!', false);
    }
    if (!reason) {
        return showUrgentCancelAlert('Vui lòng nhập lý do xin hủy sân gấp!', false);
    }

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';

    try {
        const response = await fetch(`${API_BASE_URL}/yeu-cau-huy-gap`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ma_dat_sans: selectedIds,
                id_dat_san: selectedIds[0], // Tương thích ngược
                noi_dung: reason
            })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            showUrgentCancelAlert(data.message || 'Có lỗi xảy ra!', false);
            btn.disabled = false;
            btn.innerHTML = 'Gửi yêu cầu';
            return;
        }

        showUrgentCancelAlert(data.message || `Đã gửi thành công ${selectedIds.length} yêu cầu hủy gấp!`, true);

        setTimeout(() => {
            closeUrgentCancelModal();
            renderRequests('huy_san');
            btn.disabled = false;
            btn.innerHTML = 'Gửi yêu cầu';
        }, 1800);

    } catch (error) {
        showUrgentCancelAlert('Không thể kết nối đến máy chủ!', false);
        btn.disabled = false;
        btn.innerHTML = 'Gửi yêu cầu';
    }
}

// ======================================================
// MODULE: VÉ ĐIỆN TỬ (E-TICKET) & XUẤT ẢNH
// ======================================================

function closeTicketModal() {
    document.getElementById('ticket-modal').style.display = 'none';
}

function openTicketModal(type, id) {
    const container = document.getElementById('ticket-container');
    let ticketHtml = '';
    const currentUser = JSON.parse(sessionStorage.getItem('dn_football_user'));

    const formatDate = (dateString) => {
        const d = new Date(dateString);
        return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}`;
    };

    if (type === 'phong_trao') {
        const item = allMyBookingsData.find(b => b.ID === id);
        if(!item) return;

        const tenSan = item.san_bong ? item.san_bong.TenSan : 'N/A';
        const cumSan = item.san_bong && item.san_bong.cum_san ? item.san_bong.cum_san.TenCumSan : 'N/A';
        const gioDa = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : 'N/A';
        const tongTien = Number(item.TongTien);
        const tienCoc = Number(item.TienCoc);
        const conLai = tongTien - tienCoc;
        const maVe = `PT-${item.ID}`;
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=4&data=${encodeURIComponent(maVe)}`;

        ticketHtml = `
            <!-- Header vé nhỏ gọn -->
            <div style="background: linear-gradient(135deg, var(--primary) 0%, #047857 100%); color: white; padding: 14px 18px; text-align: center;">
                <div style="font-size: 0.72rem; letter-spacing: 2px; opacity: 0.85; margin-bottom: 2px;">DN FOOTBALL</div>
                <h2 style="margin: 0; font-size: 1.3rem; font-weight: 800;">VÉ ĐẶT SÂN</h2>
                <div style="margin-top: 6px; background: rgba(255,255,255,0.2); display: inline-block; padding: 3px 12px; border-radius: 20px; font-size: 0.78rem; font-weight: bold;">MÃ VÉ: #${maVe}</div>
            </div>
            
            <!-- Thân vé -->
            <div style="padding: 16px 18px; background: #fff; position: relative;">
                <!-- Khách hàng -->
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9;">
                    <span style="color: var(--text-muted); font-size: 0.8rem;">Khách hàng:</span>
                    <strong style="font-size: 0.92rem; color: var(--text-dark);">${currentUser.HoTen} - ${currentUser.SoDienThoai}</strong>
                </div>

                <!-- Bố cục 2 cột: Thông tin sân (Trái) + Mã QR (Phải) -->
                <div style="display: flex; gap: 12px; align-items: center; background: #f8fafc; border-radius: 12px; padding: 12px; border: 1px solid var(--border); margin-bottom: 14px;">
                    <div style="flex: 1; min-width: 0;">
                        <div style="color: var(--primary); font-weight: 800; font-size: 1.1rem; margin-bottom: 3px;">${tenSan}</div>
                        <div style="color: var(--text-muted); font-size: 0.82rem; margin-bottom: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"><i class="fa-solid fa-location-dot"></i> ${cumSan}</div>
                        <div style="margin-bottom: 6px;">
                            <div style="color: var(--text-muted); font-size: 0.74rem;">Ngày đá</div>
                            <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-dark);">${formatDate(item.NgayDa)}</div>
                        </div>
                        <div>
                            <div style="color: var(--text-muted); font-size: 0.74rem;">Khung giờ</div>
                            <div style="font-weight: 700; font-size: 0.88rem; color: var(--primary);">${gioDa}</div>
                        </div>
                    </div>

                    <div style="text-align: center; padding-left: 12px; border-left: 1px dashed #cbd5e1; flex-shrink: 0;">
                        <img src="${qrUrl}" crossorigin="anonymous" alt="QR ${maVe}" style="width: 100px; height: 100px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff; padding: 3px; display: block; margin: 0 auto;" />
                        <div style="font-size: 0.68rem; color: #475569; font-weight: 600; margin-top: 4px;">Quét mã Check-in</div>
                    </div>
                </div>

                <!-- Đường đứt nét chia vé -->
                <div style="border-top: 2px dashed #cbd5e1; margin: 0 -18px 12px -18px; position: relative;">
                    <div style="position: absolute; width: 18px; height: 18px; background: rgba(0,0,0,0.6); border-radius: 50%; top: -10px; left: -9px;"></div>
                    <div style="position: absolute; width: 18px; height: 18px; background: rgba(0,0,0,0.6); border-radius: 50%; top: -10px; right: -9px;"></div>
                </div>

                <!-- Tài chính -->
                <div style="display: flex; justify-content: space-between; margin-bottom: 5px; font-size: 0.85rem;">
                    <span style="color: var(--text-muted);">Tổng tiền:</span>
                    <strong style="color: var(--text-dark);">${tongTien.toLocaleString('vi-VN')}đ</strong>
                </div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 0.85rem;">
                    <span style="color: var(--text-muted);">Đã thanh toán (Cọc):</span>
                    <strong style="color: var(--text-dark);">${tienCoc.toLocaleString('vi-VN')}đ</strong>
                </div>
            </div>
        `;
    } 
    else if (type === 'giai_dau') {
        const matches = allMyBookingsData.filter(b => b.ID_GiaiDau === id && b.TrangThai === 'DaCoc');
        if(matches.length === 0) return;
        
        const firstMatch = matches[0];
        const tenGiai = firstMatch.giai_dau ? firstMatch.giai_dau.TenGiaiDau : 'N/A';
        const cumSan = firstMatch.san_bong && firstMatch.san_bong.cum_san ? firstMatch.san_bong.cum_san.TenCumSan : 'N/A';
        const tongTrận = matches.length;
        
        const tongTien = matches.reduce((sum, item) => sum + Number(item.TongTien), 0);
        const tienCoc = matches.reduce((sum, item) => sum + Number(item.TienCoc), 0);
        const conLai = tongTien - tienCoc;
        const maVe = `GD-${id}`;
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=4&data=${encodeURIComponent(maVe)}`;

        ticketHtml = `
            <div style="background: linear-gradient(135deg, #4338ca 0%, #312e81 100%); color: white; padding: 14px 18px; text-align: center;">
                <div style="font-size: 0.72rem; letter-spacing: 2px; opacity: 0.85; margin-bottom: 2px;">DN FOOTBALL</div>
                <h2 style="margin: 0; font-size: 1.25rem; font-weight: 800;">THẺ TỔNG GIẢI ĐẤU</h2>
                <div style="margin-top: 6px; background: rgba(255,255,255,0.2); display: inline-block; padding: 3px 12px; border-radius: 20px; font-size: 0.78rem; font-weight: bold;">MÃ GIẢI: #${maVe}</div>
            </div>
            
            <div style="padding: 16px 18px; background: #fff; position: relative;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9;">
                    <span style="color: var(--text-muted); font-size: 0.8rem;">Đại diện:</span>
                    <strong style="font-size: 0.92rem; color: var(--text-dark);">${currentUser.HoTen} - ${currentUser.SoDienThoai}</strong>
                </div>

                <!-- Bố cục 2 cột: Thông tin giải (Trái) + Mã QR (Phải) -->
                <div style="display: flex; gap: 12px; align-items: center; background: #eef2ff; border-radius: 12px; padding: 12px; border: 1px solid #c7d2fe; margin-bottom: 14px;">
                    <div style="flex: 1; min-width: 0;">
                        <div style="color: #4338ca; font-weight: 800; font-size: 1.02rem; margin-bottom: 3px;"><i class="fa-solid fa-trophy"></i> ${tenGiai}</div>
                        <div style="color: var(--text-muted); font-size: 0.82rem; margin-bottom: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;"><i class="fa-solid fa-location-dot"></i> ${cumSan}</div>
                        <div style="margin-bottom: 6px;">
                            <div style="color: var(--text-muted); font-size: 0.74rem;">Thời gian</div>
                            <div style="font-weight: 700; font-size: 0.82rem; color: var(--text-dark);">${formatDate(firstMatch.giai_dau.NgayBatDau)} - ${formatDate(firstMatch.giai_dau.NgayKetThuc)}</div>
                        </div>
                        <div>
                            <div style="color: var(--text-muted); font-size: 0.74rem;">Quy mô</div>
                            <div style="font-weight: 700; font-size: 0.86rem; color: #4338ca;">${tongTrận} trận đấu</div>
                        </div>
                    </div>

                    <div style="text-align: center; padding-left: 12px; border-left: 1px dashed #a5b4fc; flex-shrink: 0;">
                        <img src="${qrUrl}" crossorigin="anonymous" alt="QR ${maVe}" style="width: 100px; height: 100px; border-radius: 8px; border: 1px solid #c7d2fe; background: #fff; padding: 3px; display: block; margin: 0 auto;" />
                        <div style="font-size: 0.68rem; color: #4338ca; font-weight: 600; margin-top: 4px;">Quét tra cứu giải</div>
                    </div>
                </div>

                <div style="border-top: 2px dashed #cbd5e1; margin: 0 -18px 12px -18px; position: relative;">
                    <div style="position: absolute; width: 18px; height: 18px; background: rgba(0,0,0,0.6); border-radius: 50%; top: -10px; left: -9px;"></div>
                    <div style="position: absolute; width: 18px; height: 18px; background: rgba(0,0,0,0.6); border-radius: 50%; top: -10px; right: -9px;"></div>
                </div>

                <div style="display: flex; justify-content: space-between; margin-bottom: 5px; font-size: 0.85rem;">
                    <span style="color: var(--text-muted);">Tổng tiền hợp đồng:</span>
                    <strong style="color: var(--text-dark);">${tongTien.toLocaleString('vi-VN')}đ</strong>
                </div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 0.85rem;">
                    <span style="color: var(--text-muted);">Đã thanh toán (Cọc 50%):</span>
                    <strong style="color: var(--text-dark);">${tienCoc.toLocaleString('vi-VN')}đ</strong>
                </div>
            </div>
        `;
    }

    container.innerHTML = ticketHtml;
    document.getElementById('ticket-modal').style.display = 'flex';
}

function downloadTicket() {
    const ticketElement = document.getElementById('ticket-container');
    const btnDownload = document.getElementById('btn-download-ticket');
    
    btnDownload.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    btnDownload.disabled = true;

    html2canvas(ticketElement, { 
        scale: 2,
        useCORS: true, // Cho phép chụp cả ảnh mã QR từ server ngoài
        allowTaint: false,
        backgroundColor: null
    }).then(canvas => {
        const imageURI = canvas.toDataURL("image/png");

        const now = new Date();
        const pad = n => n < 10 ? '0' + n : n;
        const timeString = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        
        const a = document.createElement("a");
        a.href = imageURI;
        a.download = `Ve_DNFootball_${timeString}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        btnDownload.innerHTML = '<i class="fa-solid fa-download"></i> Tải ảnh vé';
        btnDownload.disabled = false;
    });
}

window.addEventListener('click', function(event) {
    const ticketModal = document.getElementById('ticket-modal');
    
    // Nếu màn hình vé đang mở VÀ vị trí click chuột nằm chính xác trên lớp nền mờ (overlay)
    if (ticketModal && ticketModal.style.display === 'flex') {
        if (event.target === ticketModal) {
            closeTicketModal();
        }
    }
});

// ======================================================
// HIỂN THỊ NÚT LIÊN HỆ ZALO / HOTLINE
// ======================================================
function setupFloatingContacts() {
    // Không chèn lại nếu đã có trên màn hình
    if (document.getElementById('floating-contacts')) return;

    // 1. Tạo thẻ Style chứa CSS hiệu ứng sóng tỏa ra (Pulse)
    const style = document.createElement('style');
    style.innerHTML = `
        .floating-contact-wrapper { position: fixed; bottom: 30px; left: 30px; display: flex; flex-direction: column; gap: 15px; z-index: 9998; }
        .btn-contact-float { width: 50px; height: 50px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-size: 1.25rem; text-decoration: none; box-shadow: 0 4px 10px rgba(0,0,0,0.25); position: relative; transition: all 0.3s ease; }
        .btn-contact-float:hover { transform: scale(1.1); color: white; }
        .btn-zalo { background-color: #0068FF; font-family: Arial, sans-serif; font-weight: bold; font-size: 1.05rem; letter-spacing: 0.5px; }
        
        /* Hiệu ứng sóng */
        .pulse-ring { position: absolute; width: 100%; height: 100%; border-radius: 50%; animation: pulse-animation 1.5s infinite; z-index: -1; }
        .btn-zalo .pulse-ring { background-color: rgba(0, 104, 255, 0.4); }
        
        @keyframes pulse-animation { 
            0% { transform: scale(1); opacity: 1; } 
            100% { transform: scale(1.6); opacity: 0; } 
        }
    `;
    document.head.appendChild(style);

    // 2. Tạo cụm nút HTML
    const contactDiv = document.createElement('div');
    contactDiv.id = 'floating-contacts';
    contactDiv.className = 'floating-contact-wrapper';
    
    // Lưu ý: Đổi số điện thoại trong href thành số thật của Admin
    contactDiv.innerHTML = `
        <a href="https://zalo.me/0899244124" target="_blank" class="btn-contact-float btn-zalo" style="margin-bottom: 50px;" title="Nhắn tin Zalo cho Admin">
            <div class="pulse-ring"></div>
            Zalo
        </a>
    `;
    document.body.appendChild(contactDiv);
}

// ======================================================
// MODULE: TRỢ LÝ ẢO AI CHATBOT (GEMINI)
// ======================================================
let isChatOpen = false;

// 1. Mở / Đóng cửa sổ Chat
function toggleChatWindow() {
    const container = document.getElementById('chatbot-container');
    isChatOpen = !isChatOpen;
    
    if (isChatOpen) {
        container.style.display = 'flex';
        loadChatSessions(); // Tải danh sách phiên chat bên cột trái
        
        // Nếu mới mở lên mà chưa có phiên nào đang active, thì tạo phiên mới màn hình sạch
        if (!document.getElementById('current-active-chat-id').value) {
            createNewChatSession();
        }
    } else {
        container.style.display = 'none';
    }
}

document.addEventListener('pointerdown', function (event) {

    const chatbotContainer = document.getElementById('chatbot-container');
    const openChatbotButton = document.getElementById('btn-open-chatbot');

    const renameModal = document.getElementById('rename-chat-modal');
    const deleteModal = document.getElementById('delete-chat-modal');

    // Chatbot chưa mở
    if (!isChatOpen || !chatbotContainer) return;

    // ==================================================
    // 1. ĐANG CLICK TRONG MODAL ĐỔI TÊN
    //    → KHÔNG ĐÓNG CHATBOT
    // ==================================================
    if (renameModal && renameModal.style.display !== 'none' && renameModal.contains(event.target)) {
        return;
    }

    // ==================================================
    // 2. ĐANG CLICK TRONG MODAL XÓA
    //    → KHÔNG ĐÓNG CHATBOT
    // ==================================================
    if (deleteModal && deleteModal.style.display !== 'none' && deleteModal.contains(event.target)) {
        return;
    }

    // ==================================================
    // 3. CLICK BÊN TRONG CHATBOT
    //    → KHÔNG ĐÓNG
    // ==================================================
    if (chatbotContainer.contains(event.target)) {
        return;
    }

    // ==================================================
    // 4. CLICK NÚT MỞ CHATBOT
    //    → ĐỂ toggleChatWindow() TỰ XỬ LÝ
    // ==================================================
    if (openChatbotButton && openChatbotButton.contains(event.target)) {
        return;
    }

    // ==================================================
    // 5. CÒN LẠI → CLICK RA NGOÀI
    //    → ĐÓNG CHATBOT
    // ==================================================
    chatbotContainer.style.display = 'none';
    isChatOpen = false;

}, true);

// 2. Tải danh sách các Phiên Chat (Sidebar)
async function loadChatSessions() {
    const sidebarList = document.getElementById('chat-sidebar-list');
    try {
        const response = await fetch(`${API_BASE_URL}/chatbot/phien-chat`);
        const res = await response.json();

        if (res.success && res.data.length > 0) {
            let html = '';
            res.data.forEach(phien => {
                const activeId = document.getElementById('current-active-chat-id').value;
                const isActive = (String(phien.ID) === String(activeId)) ? 'background: #e2e8f0; border-left: 4px solid var(--primary);' : 'background: transparent; border-left: 4px solid transparent;';
                
                // Tiêu đề: Lấy 30 ký tự đầu tiên
                let tieuDe = phien.TieuDe ? phien.TieuDe : 'Cuộc trò chuyện mới';
                if (tieuDe.length > 30) tieuDe = tieuDe.substring(0, 30) + '...';

                html += `
                    <div style="padding: 12px; margin-bottom: 8px; border-radius: 8px; cursor: pointer; transition: 0.2s; position: relative; ${isActive}" onclick="loadChatDetails('${phien.ID}')">
                        <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-dark); margin-bottom: 4px; padding-right: 20px;">${tieuDe}</div>
                        
                        <!-- Nút 3 chấm (Dropdown thao tác) -->
                        <div class="chat-action-menu" style="position: absolute; right: 10px; top: 12px;" onclick="event.stopPropagation()">
                            <i class="fa-solid fa-ellipsis-vertical" style="color: var(--text-muted); padding: 4px 8px; cursor: pointer;" onclick="toggleChatDropdown('${phien.ID}')"></i>
                            <div id="chat-dropdown-${phien.ID}" style="display: none; position: absolute; right: 0; top: 25px; background: white; border: 1px solid var(--border); box-shadow: 0 4px 12px rgba(0,0,0,0.1); border-radius: 8px; width: 120px; z-index: 10;">
                                <div style="padding: 8px 12px; font-size: 0.85rem; cursor: pointer; border-bottom: 1px solid #f1f5f9; color: var(--text-dark);" onclick="openRenameChatModal('${phien.ID}', '${tieuDe.replace(/'/g, "\\'")}')"><i class="fa-solid fa-pen" style="margin-right: 6px;"></i> Đổi tên</div>
                                <div style="padding: 8px 12px; font-size: 0.85rem; cursor: pointer; color: #ef4444;" onclick="openDeleteChatModal('${phien.ID}')"><i class="fa-solid fa-trash-can" style="margin-right: 6px;"></i> Xóa</div>
                            </div>
                        </div>
                    </div>
                `;
            });
            sidebarList.innerHTML = html;
        } else {
            sidebarList.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.9rem; margin-top: 20px;">Chưa có lịch sử chat</div>`;
        }
    } catch (e) {
        sidebarList.innerHTML = `<div style="text-align: center; color: red; font-size: 0.9rem; margin-top: 20px;">Lỗi kết nối</div>`;
    }
}

// Hàm tắt/bật menu 3 chấm
function toggleChatDropdown(id) {
    const allDropdowns = document.querySelectorAll('[id^="chat-dropdown-"]');
    allDropdowns.forEach(d => {
        if (d.id !== `chat-dropdown-${id}`) d.style.display = 'none';
    });
    const dropdown = document.getElementById(`chat-dropdown-${id}`);
    dropdown.style.display = dropdown.style.display === 'block' ? 'none' : 'block';
}

// Click ra ngoài tự đóng menu 3 chấm
window.addEventListener('click', () => {
    document.querySelectorAll('[id^="chat-dropdown-"]').forEach(d => d.style.display = 'none');
});

// 3. Tạo màn hình chat mới tinh
function createNewChatSession() {
    document.getElementById('current-active-chat-id').value = '';
    document.getElementById('chat-header-title').innerText = 'Cuộc trò chuyện mới';
    
    const msgArea = document.getElementById('chat-messages-area');
    msgArea.innerHTML = `
        <div class="chat-msg bot" style="align-self: flex-start; max-width: 80%;">
            <div style="background: white; padding: 12px 16px; border-radius: 0 12px 12px 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); color: var(--text-dark); line-height: 1.5;">
                Chào bạn! Mình là Trợ lý ảo của DN FOOTBALL. Mình có thể giúp gì cho bạn hôm nay?
            </div>
        </div>
    `;
    // Xóa màu active bên sidebar
    loadChatSessions(); 
}

// 4. Tải chi tiết nội dung 1 Phiên Chat
async function loadChatDetails(id) {
    document.getElementById('current-active-chat-id').value = id;
    const msgArea = document.getElementById('chat-messages-area');
    msgArea.innerHTML = `<div style="text-align:center; padding:20px; color: var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải tin nhắn...</div>`;
    
    // Cập nhật lại màu active sidebar
    loadChatSessions();

    try {
        const response = await fetch(`${API_BASE_URL}/chatbot/phien-chat/${id}`);
        const res = await response.json();

        if (res.success) {
            document.getElementById('chat-header-title').innerText = res.phien_chat.TieuDe || 'Cuộc trò chuyện';
            msgArea.innerHTML = ''; // Clear loading
            
            res.data.forEach(msg => {
                appendMessageToUI(msg.NguoiGui, msg.NoiDung);
            });
            scrollToBottomChat();
        }
    } catch (e) {
        msgArea.innerHTML = `<div style="text-align:center; color: red;">Lỗi kết nối máy chủ!</div>`;
    }
}

// 5. Gửi tin nhắn lên AI
async function sendChatMessage() {
    const inputEl = document.getElementById('chat-input-text');
    const text = inputEl.value.trim();
    if (!text) return;

    const activeChatId = document.getElementById('current-active-chat-id').value;
    const btnSend = document.getElementById('btn-send-chat');

    // 1. Cập nhật UI ngay lập tức
    inputEl.value = '';
    inputEl.disabled = true;
    btnSend.disabled = true;
    
    // Vẽ tin nhắn của User
    appendMessageToUI('User', text);
    scrollToBottomChat();

    // Vẽ hiệu ứng "Bot đang gõ..."
    const loadingId = 'typing-' + Date.now();
    const msgArea = document.getElementById('chat-messages-area');
    msgArea.innerHTML += `
        <div id="${loadingId}" class="chat-msg bot" style="align-self: flex-start; max-width: 80%;">
            <div style=" background: white; padding: 7px 10px; border-radius: 0 9px 9px 9px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); color: var(--text-muted); display: flex; align-items: center; gap: 3px;">
                <i class="fa-solid fa-circle fa-2xs fa-fade"></i>
                <i class="fa-solid fa-circle fa-2xs fa-fade" style="animation-delay: 0.2s;"></i>
                <i class="fa-solid fa-circle fa-2xs fa-fade" style="animation-delay: 0.4s;"></i>
            </div>
        </div>
    `;
    scrollToBottomChat();

    // 2. GỌI API BACKEND
    try {
        const payload = { 
            noi_dung: text,
            gio_hang: selectedSlots
        };
        if (activeChatId) payload.id_phien_chat = activeChatId;

        const response = await fetch(`${API_BASE_URL}/chatbot/chat`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();
        
        // Gỡ bỏ hiệu ứng đang gõ
        document.getElementById(loadingId).remove();

        if (response.ok && data.success) {
            // Nếu là chat mới thì gán ID phiên vừa tạo vào hidden input
            if (!activeChatId && data.id_phien_chat) {
                document.getElementById('current-active-chat-id').value = data.id_phien_chat;
            }
            
            // Vẽ tin nhắn của AI
            appendMessageToUI('Bot', data.reply);

            // XỬ LÝ LỆNH TỪ BACKEND ĐẨY VỀ
            // XỬ LÝ DANH SÁCH LỆNH TỪ BACKEND ĐẨY VỀ (HỖ TRỢ ĐA HÀNH ĐỘNG TRONG 1 TIN NHẮN)
            const actions = (Array.isArray(data.client_actions) && data.client_actions.length > 0)
                ? data.client_actions
                : (data.client_action ? [data.client_action] : []);

            for (const action of actions) {
                const actionType = action.type;
                const slotsData = action.payload;

                if (actionType === 'REMOVE_FROM_CART') {
                    if (action.clear_all) {
                        clearAllSlots();
                        showToast('Bot đã xóa toàn bộ lịch đặt sân khỏi Giỏ hàng!');
                    } else if (Array.isArray(slotsData) && slotsData.length > 0) {
                        const removedSlots = selectedSlots.filter(s => slotsData.includes(s.id));
                        selectedSlots = selectedSlots.filter(s => !slotsData.includes(s.id));

                        removedSlots.forEach(slot => {
                            updateSlotUI(slot, false);
                        });

                        if (typeof revalidateSelectedPromotionsByCluster === 'function') {
                            revalidateSelectedPromotionsByCluster();
                        }

                        saveToSession();

                        const cartModal = document.getElementById('cart-modal');
                        if (cartModal && cartModal.style.display === 'flex') {
                            renderCartModalContent();
                        }

                        if (removedSlots.length > 0) {
                            showToast(`Bot đã xóa ${removedSlots.length} khung giờ khỏi Giỏ hàng!`);
                        }
                    }
                }
                else if (actionType === 'ADD_TO_CART') {
                    slotsData.forEach(slotData => {
                        const existingIndex = selectedSlots.findIndex(s => s.id === slotData.id);
                        if (existingIndex === -1) {
                            selectedSlots.push(slotData);
                            updateSlotUI(slotData, true);
                        }
                    });
                    saveToSession();

                    const cartModal = document.getElementById('cart-modal');
                    if (cartModal && cartModal.style.display === 'flex') {
                        renderCartModalContent();
                    }

                    showToast(`Bot đã thêm ${slotsData.length} khung giờ vào Giỏ hàng giúp bạn!`);
                }
                else if (actionType === 'PROMPT_CART_CHOICE') {
                    const actionId = Date.now() + Math.floor(Math.random() * 1000);
                    const msgArea = document.getElementById('chat-messages-area');
                    msgArea.innerHTML += `
                        <div class="chat-msg bot" id="cart-confirm-${actionId}" style="align-self: flex-start; max-width: 80%;">
                            <div style="background: #fffbeb; color: #b45309; padding: 12px 16px; border-radius: 0 12px 12px 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); border: 1px solid #fde68a; line-height: 1.6;">
                                ⚠️ Giỏ hàng của bạn đang có sẵn các sân khác. Bạn muốn xóa giỏ cũ để thêm sân mới hay chèn thêm vào giỏ?
                                <div style="margin-top: 10px; display: flex; gap: 8px;">
                                    <button onclick="handleCartChoice('replace', ${actionId}, '${encodeURIComponent(JSON.stringify(slotsData))}')" style="padding: 6px 12px; background: #ef4444; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 0.85rem; display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-trash-can"></i> Thêm mới</button>
                                    <button onclick="handleCartChoice('append', ${actionId}, '${encodeURIComponent(JSON.stringify(slotsData))}')" style="padding: 6px 12px; background: #10b981; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 0.85rem; display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-plus"></i> Thêm vào</button>
                                </div>
                            </div>
                        </div>
                    `;
                    scrollToBottomChat();
                }
            }
            
            // Render lại sidebar để đẩy phiên này lên trên cùng
            loadChatSessions();
        } else {
            appendMessageToUI('Bot', '<span style="color:red"><i class="fa-solid fa-triangle-exclamation"></i> Lỗi: ' + (data.message || 'Hệ thống bận') + '</span>');
        }

    } catch (e) {
        document.getElementById(loadingId)?.remove();
        appendMessageToUI('Bot', '<span style="color:red"><i class="fa-solid fa-wifi"></i> Mất kết nối đến máy chủ!</span>');
    } finally {
        inputEl.disabled = false;
        btnSend.disabled = false;
        inputEl.focus();
        scrollToBottomChat();
    }
}

// ==========================================
// HÀM XỬ LÝ LỰA CHỌN GIỎ HÀNG TỪ CHATBOT
// ==========================================
window.handleCartChoice = function(choice, actionId, encodedSlots) {
    const slotsData = JSON.parse(decodeURIComponent(encodedSlots));
    
    if (choice === 'replace') {
        clearAllSlots(); // Xóa mảng cũ & nhả màu xanh
        slotsData.forEach(slotData => {
            selectedSlots.push(slotData);
            updateSlotUI(slotData, true);
        });
        saveToSession();
        showToast(`Đã xóa giỏ hàng cũ và thêm ${slotsData.length} sân mới vào giỏ!`);
    } else if (choice === 'append') {
        slotsData.forEach(slotData => {
            const existingIndex = selectedSlots.findIndex(s => s.id === slotData.id);
            if (existingIndex === -1) {
                selectedSlots.push(slotData);
                updateSlotUI(slotData, true);
            }
        });
        saveToSession();
        showToast(`Đã chèn thêm ${slotsData.length} sân vào giỏ hàng hiện tại!`);
    }

    // Đổi 2 nút thành thông báo xanh lá
    const confirmBox = document.getElementById(`cart-confirm-${actionId}`);
    if (confirmBox) {
        confirmBox.innerHTML = `
            <div style="background: #ecfdf5; color: #047857; padding: 12px 16px; border-radius: 0 12px 12px 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); border: 1px solid #a7f3d0; line-height: 1.6;">
                Đã xử lý thành công yêu cầu thêm sân vào giỏ hàng!
            </div>
        `;
    }
};

// Hàm hỗ trợ vẽ bong bóng chat (Xử lý cả xuống dòng và Markdown in đậm)
function appendMessageToUI(role, text) {
    const msgArea = document.getElementById('chat-messages-area');
    
    // Xử lý Markdown cơ bản của Gemini: **text** thành <strong>text</strong> và xuống dòng
    let formattedText = text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    formattedText = formattedText.replace(/\n/g, '<br>');

    if (role === 'User') {
        msgArea.innerHTML += `
            <div class="chat-msg user" style="align-self: flex-end; max-width: 80%;">
                <div style="background: var(--primary); color: white; padding: 12px 16px; border-radius: 12px 12px 0 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); line-height: 1.5;">
                    ${formattedText}
                </div>
            </div>
        `;
    } else {
        msgArea.innerHTML += `
            <div class="chat-msg bot" style="align-self: flex-start; max-width: 80%;">
                <div style="background: white; color: var(--text-dark); padding: 12px 16px; border-radius: 0 12px 12px 12px; box-shadow: 0 1px 2px rgba(0,0,0,0.05); border: 1px solid var(--border); line-height: 1.6;">
                    ${formattedText}
                </div>
            </div>
        `;
    }
}

function scrollToBottomChat() {
    const msgArea = document.getElementById('chat-messages-area');
    msgArea.scrollTop = msgArea.scrollHeight;
}

// ==========================================
// CÁC MODAL QUẢN LÝ PHIÊN CHAT (ĐỔI TÊN/XÓA)
// ==========================================
function openRenameChatModal(id, currentName) {
    document.getElementById('rename-chat-id').value = id;
    document.getElementById('rename-chat-original').value = currentName;
    document.getElementById('rename-chat-input').value = currentName;
    
    const btnRename = document.getElementById('btn-confirm-rename');
    btnRename.disabled = true;
    btnRename.style.opacity = '0.5';
    btnRename.style.cursor = 'not-allowed';

    document.getElementById('rename-chat-modal').style.display = 'flex';
}

function openDeleteChatModal(id) {
    document.getElementById('delete-chat-id').value = id;
    document.getElementById('delete-chat-modal').style.display = 'flex';
}

function closeChatModal(type) {
    if (type === 'rename') {
        document.getElementById('rename-chat-modal').style.display = 'none';
    } else if (type === 'delete') {
        document.getElementById('delete-chat-modal').style.display = 'none';
    }
}

function checkRenameChange() {
    const inputVal = document.getElementById('rename-chat-input').value.trim();
    const originalVal = document.getElementById('rename-chat-original').value;
    const btnRename = document.getElementById('btn-confirm-rename');

    if (inputVal !== '' && inputVal !== originalVal) {
        btnRename.disabled = false;
        btnRename.style.opacity = '1';
        btnRename.style.cursor = 'pointer';
    } else {
        btnRename.disabled = true;
        btnRename.style.opacity = '0.5';
        btnRename.style.cursor = 'not-allowed';
    }
}

async function executeRenameChat() {
    const id = document.getElementById('rename-chat-id').value;
    const newName = document.getElementById('rename-chat-input').value.trim();
    const btn = document.getElementById('btn-confirm-rename');

    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang lưu...';
    btn.disabled = true;

    try {
        const response = await fetch(`${API_BASE_URL}/chatbot/phien-chat/${id}/doi-ten`, {
            method: 'PUT',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ tieu_de: newName })
        });

        const data = await response.json();
        if (response.ok && data.success) {
            closeChatModal('rename');
            loadChatSessions(); // Update UI
            
            // Cập nhật tiêu đề bên phải nếu đang mở đúng phiên này
            if(document.getElementById('current-active-chat-id').value === id) {
                document.getElementById('chat-header-title').innerText = newName;
            }
        } else {
            showToast(data.message || 'Lỗi khi đổi tên!');
        }
    } catch (e) {
        showToast('Lỗi kết nối máy chủ!');
    } finally {
        btn.innerHTML = 'Đổi tên';
    }
}

async function executeDeleteChat() {
    const id = document.getElementById('delete-chat-id').value;
    const btn = document.getElementById('btn-confirm-delete');

    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xóa...';
    btn.disabled = true;

    try {
        const response = await fetch(`${API_BASE_URL}/chatbot/phien-chat/${id}`, {
            method: 'DELETE',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' }
        });

        const data = await response.json();
        if (response.ok && data.success) {
            closeChatModal('delete');
            loadChatSessions();
            
            // Nếu phiên vừa xóa là phiên đang mở -> clear màn hình
            if (document.getElementById('current-active-chat-id').value === id) {
                createNewChatSession();
            }
        } else {
            showToast(data.message || 'Lỗi khi xóa!');
        }
    } catch (e) {
        showToast('Lỗi kết nối máy chủ!');
    } finally {
        btn.innerHTML = 'Xóa';
        btn.disabled = false;
    }
}

// ======================================================
// MODULE: ĐÁNH GIÁ CỤM SÂN & XEM ĐÁNH GIÁ (KHÁCH HÀNG)
// ======================================================
let currentSelectedStar = 5;
let pendingReviewDatSanId = null;

window.openCustomerReviewModal = function(datSanId, tenCumSan, tenSan, ngayDa) {
    pendingReviewDatSanId = datSanId;
    currentSelectedStar = 5;

    let modal = document.getElementById('customer-review-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'customer-review-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10000; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCustomerReviewModal();
        };
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 450px; width: 92%; padding: 0; border-radius: 16px; overflow: hidden; background: #fff;">
            <div style="padding: 18px 22px; background: linear-gradient(135deg, #0b5d3b 0%, #15803d 100%); color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800;"><i class="fa-solid fa-star" style="color: #fde047; margin-right: 6px;"></i>Đánh giá trải nghiệm sân</h3>
                    <div style="font-size: 0.8rem; opacity: 0.9; margin-top: 2px;">${tenCumSan} &bull; ${tenSan} (${ngayDa})</div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.2rem;" onclick="closeCustomerReviewModal()"></i>
            </div>

            <div id="review-modal-alert" class="modal-alert" style="display: none; margin: 14px 22px 0;"></div>

            <div style="padding: 22px;">
                <div style="text-align: center; margin-bottom: 18px;">
                    <div style="font-size: 0.88rem; font-weight: 600; color: #475569; margin-bottom: 10px;">Mức độ hài lòng của bạn về cụm sân này:</div>
                    <div id="star-selector-box" style="display: inline-flex; gap: 10px; font-size: 2.1rem; cursor: pointer;">
                        ${[1, 2, 3, 4, 5].map(star => `
                            <i class="fa-solid fa-star review-star-item" data-star="${star}" style="color: #f59e0b; transition: transform 0.15s;" onclick="selectReviewStar(${star})"></i>
                        `).join('')}
                    </div>
                    <div id="star-rating-label" style="margin-top: 8px; font-weight: 700; font-size: 0.92rem; color: #d97706;">5 sao - Tuyệt vời!</div>
                </div>

                <div class="form-group" style="margin-bottom: 18px;">
                    <label style="font-weight: 600; font-size: 0.88rem; color: #1e293b; margin-bottom: 6px; display: block;">Nhận xét của bạn (Tùy chọn)</label>
                    <textarea id="review-content-input" class="form-control" rows="3" placeholder="Chia sẻ cảm nhận về mặt cỏ, ánh sáng, thái độ phục vụ tại cụm sân..." style="width: 100%; resize: none; border-radius: 10px;"></textarea>
                </div>

                <div style="display: flex; gap: 12px;">
                    <button type="button" class="btn-outline" style="flex: 1; padding: 11px; border-radius: 10px; font-weight: 600;" onclick="closeCustomerReviewModal()">Hủy bỏ</button>
                    <button type="button" id="btn-submit-review" class="btn-primary" style="flex: 1.5; padding: 11px; border-radius: 10px; font-weight: 700;" onclick="submitCustomerReview()">
                        <i class="fa-solid fa-paper-plane" style="margin-right: 6px;"></i> Gửi đánh giá
                    </button>
                </div>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.selectReviewStar = function(star) {
    currentSelectedStar = star;
    const labels = {
        1: '1 sao - Rất tệ',
        2: '2 sao - Không hài lòng',
        3: '3 sao - Bình thường',
        4: '4 sao - Hài lòng',
        5: '5 sao - Tuyệt vời!'
    };
    document.querySelectorAll('#star-selector-box .review-star-item').forEach(el => {
        const s = Number(el.getAttribute('data-star'));
        el.style.color = s <= star ? '#f59e0b' : '#cbd5e1';
        el.style.transform = s === star ? 'scale(1.18)' : 'scale(1)';
    });
    const lbl = document.getElementById('star-rating-label');
    if (lbl) lbl.innerText = labels[star] || '';
};

window.closeCustomerReviewModal = function() {
    const modal = document.getElementById('customer-review-modal');
    if (modal) modal.style.display = 'none';
    pendingReviewDatSanId = null;
};

window.submitCustomerReview = async function() {
    if (!pendingReviewDatSanId) return;

    const btn = document.getElementById('btn-submit-review');
    const alertBox = document.getElementById('review-modal-alert');
    const noiDung = document.getElementById('review-content-input')?.value.trim() || '';

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang gửi...';
    alertBox.style.display = 'none';

    try {
        const response = await fetch(`${API_BASE_URL}/danh-gia`, {
            method: 'POST',
            headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id_dat_san: pendingReviewDatSanId,
                so_sao: currentSelectedStar,
                noi_dung: noiDung
            })
        });
        const data = await response.json();

        if (response.ok && data.success) {
            closeCustomerReviewModal();
            showToast(data.message || 'Đã gửi đánh giá thành công!');
            loadMyBookingsData(); // Tải lại danh sách để nút chuyển ngay thành "Đã đánh giá"
        } else {
            alertBox.textContent = data.message || 'Không thể gửi đánh giá!';
            alertBox.className = 'modal-alert error';
            alertBox.style.display = 'block';
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-paper-plane" style="margin-right: 6px;"></i> Gửi đánh giá';
        }
    } catch (e) {
        alertBox.textContent = 'Lỗi kết nối máy chủ!';
        alertBox.className = 'modal-alert error';
        alertBox.style.display = 'block';
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-paper-plane" style="margin-right: 6px;"></i> Gửi đánh giá';
    }
};

// Biến toàn cục quản lý phân trang & lọc đánh giá bên Customer
let customerModalReviewsData = [];
let customerModalReviewSort = 'all';
let customerModalReviewPage = 1;
let currentViewedReviewClusterId = null;
const CUSTOMER_REVIEWS_PER_PAGE = 6;

window.renderCustomerAverageStars = function(avgScore, fontSize = '1rem') {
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

window.openClusterReviewsModal = async function(idCumSan, tenCumSan) {
    currentViewedReviewClusterId = idCumSan;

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

        customerModalReviewsData = data.data || [];
        customerModalReviewSort = 'all';
        customerModalReviewPage = 1;

        bodyEl.innerHTML = `
            <div style="display: flex; align-items: center; gap: 18px; background: #fffbeb; border: 1px solid #fde68a; padding: 16px; border-radius: 12px; margin-bottom: 14px;">
                <div style="text-align: center; padding-right: 18px; border-right: 1px dashed #fcd34d;">
                    <div style="font-size: 2.2rem; font-weight: 800; color: #d97706; line-height: 1;">${Number(data.trung_binh).toFixed(1)}<span style="font-size: 1rem; color: #92400e;">/5</span></div>
                    ${renderCustomerAverageStars(data.trung_binh, '1rem')}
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

            <!-- Thanh nút lọc: Tất cả, Mới nhất, Cao nhất, Thấp nhất -->
            <div id="customer-review-filter-btns" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9;"></div>

            <!-- Danh sách đánh giá -->
            <div id="customer-review-items-box"></div>

            <!-- Phân trang -->
            <div id="customer-review-pagination" style="display: flex; justify-content: center; align-items: center; gap: 6px; margin-top: 14px; padding-top: 10px;"></div>
        `;

        renderCustomerModalReviewsList();
    } catch (e) {
        document.getElementById('cluster-reviews-body').innerHTML = `<div style="color:red; text-align:center;">Lỗi tải đánh giá!</div>`;
    }
};

async function refreshOpenCustomerReviewsModal() {
    const modal = document.getElementById('cluster-reviews-view-modal');
    if (!modal || modal.style.display !== 'flex' || !currentViewedReviewClusterId) return;

    try {
        const res = await fetch(`${API_BASE_URL}/danh-gia?id_cum_san=${currentViewedReviewClusterId}`);
        const data = await res.json();
        if (!data.success) return;

        // Nếu trước đó cụm sân chưa có đánh giá nào (đang hiện thông báo trống), vẽ lại toàn bộ khung
        if (!document.getElementById('customer-review-items-box') && data.tong_so > 0) {
            const titleEl = modal.querySelector('h3');
            const tenCumSan = titleEl ? titleEl.innerText.replace('Đánh giá:', '').trim() : 'Cụm sân';
            openClusterReviewsModal(currentViewedReviewClusterId, tenCumSan);
            return;
        }

        customerModalReviewsData = data.data || [];

        // Cập nhật lại hộp tổng quan điểm trung bình & thanh phần trăm sao ở trên cùng
        const summaryBox = document.querySelector('#cluster-reviews-body > div:first-child');
        if (summaryBox && data.tong_so > 0) {
            summaryBox.innerHTML = `
                <div style="text-align: center; padding-right: 18px; border-right: 1px dashed #fcd34d;">
                    <div style="font-size: 2.2rem; font-weight: 800; color: #d97706; line-height: 1;">${Number(data.trung_binh).toFixed(1)}<span style="font-size: 1rem; color: #92400e;">/5</span></div>
                    ${renderCustomerAverageStars(data.trung_binh, '1rem')}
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

        renderCustomerModalReviewsList();
    } catch (e) {
        console.error('Lỗi cập nhật ngầm modal đánh giá:', e);
    }
}

window.setCustomerModalReviewSort = function(sortType) {
    customerModalReviewSort = sortType;
    customerModalReviewPage = 1;
    renderCustomerModalReviewsList();
};

window.changeCustomerModalReviewPage = function(page) {
    customerModalReviewPage = page;
    renderCustomerModalReviewsList();
};

function renderCustomerModalReviewsList() {
    const filterBox = document.getElementById('customer-review-filter-btns');
    const listBox = document.getElementById('customer-review-items-box');
    const pageBox = document.getElementById('customer-review-pagination');
    if (!listBox) return;

    const buttons = [
        { key: 'all', label: 'Tất cả' },
        { key: 'newest', label: 'Mới nhất' },
        { key: 'highest', label: 'Cao nhất' },
        { key: 'lowest', label: 'Thấp nhất' }
    ];

    if (filterBox) {
        filterBox.innerHTML = buttons.map(b => {
            const active = customerModalReviewSort === b.key;
            const style = active
                ? 'background: var(--primary); color: #fff; border: 1px solid var(--primary);'
                : 'background: #f8fafc; color: #475569; border: 1px solid #cbd5e1;';
            return `<button type="button" onclick="setCustomerModalReviewSort('${b.key}')" style="${style} padding: 6px 13px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; cursor: pointer; transition: 0.15s;">${b.label}</button>`;
        }).join('');
    }

    let sorted = [...customerModalReviewsData];
    if (customerModalReviewSort === 'newest' || customerModalReviewSort === 'all') {
        sorted.sort((a, b) => new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0));
    } else if (customerModalReviewSort === 'highest') {
        sorted.sort((a, b) => Number(b.SoSao) - Number(a.SoSao) || (new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0)));
    } else if (customerModalReviewSort === 'lowest') {
        sorted.sort((a, b) => Number(a.SoSao) - Number(b.SoSao) || (new Date(b.NgayTao || 0) - new Date(a.NgayTao || 0)));
    }

    const totalPages = Math.ceil(sorted.length / CUSTOMER_REVIEWS_PER_PAGE) || 1;
    if (customerModalReviewPage > totalPages) customerModalReviewPage = totalPages;
    const startIdx = (customerModalReviewPage - 1) * CUSTOMER_REVIEWS_PER_PAGE;
    const pageItems = sorted.slice(startIdx, startIdx + CUSTOMER_REVIEWS_PER_PAGE);

    listBox.innerHTML = pageItems.map(r => {
        const stars = '★'.repeat(Number(r.SoSao)) + '☆'.repeat(5 - Number(r.SoSao));
        const tenKhach = r.nguoi_dung?.HoTen || 'Khách hàng';
        const isGiaiDau = Boolean(r.dat_san?.ID_GiaiDau || r.dat_san?.giai_dau);
        const tagHtml = isGiaiDau
            ? `<span style="font-weight:600; font-size:0.76rem; color:#4338ca; background:#e0e7ff; padding:2px 8px; border-radius:6px; margin-left:6px;"><i class="fa-solid fa-trophy"></i> Giải đấu: ${r.dat_san?.giai_dau?.TenGiaiDau || ('#GD-' + r.dat_san.ID_GiaiDau)}</span>`
            : (r.dat_san?.san_bong?.TenSan ? `<span style="font-weight:500; font-size:0.78rem; color:#64748b; background:#f1f5f9; padding:2px 8px; border-radius:6px; margin-left:6px;">${r.dat_san.san_bong.TenSan}</span>` : '');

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
            let pHtml = `<button class="btn-outline-sm" ${customerModalReviewPage === 1 ? 'disabled style="opacity:0.4;cursor:not-allowed;"' : ''} onclick="changeCustomerModalReviewPage(${customerModalReviewPage - 1})" style="padding: 5px 10px;"><i class="fa-solid fa-chevron-left"></i></button>`;
            for (let i = 1; i <= totalPages; i++) {
                const active = i === customerModalReviewPage;
                pHtml += `<button class="${active ? 'btn-primary' : 'btn-outline-sm'}" style="padding: 5px 12px;" onclick="changeCustomerModalReviewPage(${i})">${i}</button>`;
            }
            pHtml += `<button class="btn-outline-sm" ${customerModalReviewPage === totalPages ? 'disabled style="opacity:0.4;cursor:not-allowed;"' : ''} onclick="changeCustomerModalReviewPage(${customerModalReviewPage + 1})" style="padding: 5px 10px;"><i class="fa-solid fa-chevron-right"></i></button>`;
            pageBox.innerHTML = pHtml;
        }
    }
}

// ======================================================
// MODULE: DỜI LỊCH ĐẶT SÂN DÀNH CHO KHÁCH HÀNG (REALTIME + CONFIRM MODAL)
// ======================================================
let customerRescheduleState = {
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
    minDate: '',
    maxDate: ''
};

function getLocalTodayYmdCustomer() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

window.openCustomerRescheduleModal = async function(bookingId) {
    const item = allMyBookingsData.find(b => String(b.ID) === String(bookingId) || String(b.MaDatSan) === String(bookingId));
    if (!item) return;

    // Kiểm tra điều kiện trước giờ bóng lăn tối thiểu 10 tiếng
    const gioBD = item.khung_gio ? item.khung_gio.GioBatDau : '00:00:00';
    const matchTime = new Date(`${item.NgayDa}T${gioBD}`);
    const hoursDiff = (matchTime.getTime() - new Date().getTime()) / (1000 * 3600);

    if (hoursDiff < 10) {
        showCustomerBookingModal(
            'Không thể tự dời lịch',
            'Theo quy định, bạn chỉ có thể tự dời lịch trước giờ bóng lăn tối thiểu <strong>10 tiếng</strong>. Vui lòng liên hệ Hotline hoặc Quản lý sân để được hỗ trợ dời lịch!',
            false
        );
        return;
    }

    const clusterId = item.san_bong ? (item.san_bong.MaCumSan || item.san_bong.ID_CumSan) : null;
    const clusterName = item.san_bong?.cum_san?.TenCumSan || 'Cụm sân';
    const todayYmd = getLocalTodayYmdCustomer();

    // Tính khoảng ngày hợp lệ:
    // - Nếu là trận thuộc Giải đấu: cho phép chọn mọi ngày từ max(Hôm nay, NgayBatDau) đến NgayKetThuc của giải (kể cả giải ở sau hơn 7 ngày)
    // - Nếu là Đá phong trào: cho phép chọn trong vòng 7 ngày kể từ hôm nay
    let minDate = todayYmd;
    let maxDate = '';
    const isTour = Boolean(item.MaGiaiDau || item.ID_GiaiDau);

    if (isTour && item.giai_dau) {
        const startTour = item.giai_dau.NgayBatDau;
        const endTour = item.giai_dau.NgayKetThuc;
        minDate = startTour > todayYmd ? startTour : todayYmd;
        maxDate = endTour;
    } else {
        const dMax = new Date();
        dMax.setDate(dMax.getDate() + 6);
        maxDate = `${dMax.getFullYear()}-${String(dMax.getMonth() + 1).padStart(2, '0')}-${String(dMax.getDate()).padStart(2, '0')}`;
    }

    let defaultDate = item.NgayDa;
    if (defaultDate < minDate) defaultDate = minDate;
    if (maxDate && defaultDate > maxDate) defaultDate = minDate;

    customerRescheduleState = {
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
        minDate: minDate,
        maxDate: maxDate
    };

    let modal = document.getElementById('customer-reschedule-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'customer-reschedule-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display: none; z-index: 10020; align-items: center; justify-content: center;';
        modal.onclick = function(e) {
            if (e.target === modal) closeCustomerRescheduleModal();
        };
        document.body.appendChild(modal);
    }

    modal.innerHTML = `
        <div class="modal-content" style="max-width: 680px; width: 95%; padding: 0; border-radius: 18px; overflow: hidden; background: #fff; max-height: 90vh; display: flex; flex-direction: column;">
            <div style="padding: 18px 24px; background: linear-gradient(135deg, #0b5d3b 0%, #15803d 100%); color: #fff; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0; font-size: 1.15rem; font-weight: 800;">
                        <i class="fa-solid fa-calendar-day" style="color: #fde047; margin-right: 8px;"></i>Dời lịch đặt sân (${isTour ? `#GD-${item.MaGiaiDau || item.ID_GiaiDau}` : `#PT-${item.ID}`})
                    </h3>
                    <div style="font-size: 0.82rem; opacity: 0.92; margin-top: 3px;">Cơ sở: <strong>${clusterName}</strong> (Chỉ dời sang sân trong cùng cụm sân)</div>
                </div>
                <i class="fa-solid fa-xmark" style="cursor: pointer; font-size: 1.25rem;" onclick="closeCustomerRescheduleModal()"></i>
            </div>

            <div id="customer-reschedule-body" style="padding: 20px 24px; overflow-y: auto; flex: 1;">
                <div style="text-align: center; padding: 40px;"><i class="fa-solid fa-spinner fa-spin" style="font-size: 2rem; color: var(--primary);"></i><p style="margin-top: 10px; color: var(--text-muted);">Đang tải dữ liệu lịch trống...</p></div>
            </div>

            <div style="padding: 14px 24px; background: #f8fafc; border-top: 1px solid #e2e8f0; display: flex; justify-content: flex-end; gap: 12px;">
                <button type="button" class="btn-outline" style="width: auto; padding: 10px 22px; border-radius: 10px;" onclick="closeCustomerRescheduleModal()">Hủy bỏ</button>
                <button type="button" id="btn-customer-open-reschedule-confirm" class="btn-primary btn-disabled" disabled style="width: auto; padding: 10px 24px; border-radius: 10px; font-weight: 700;" onclick="openCustomerRescheduleConfirmModal()">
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
            customerRescheduleState.gioMoCua = csData.data.GioMoCua.substring(0, 5);
            customerRescheduleState.gioDongCua = csData.data.GioDongCua.substring(0, 5);
        }

        customerRescheduleState.pitches = (sbData.data || []).filter(p => p.TrangThai === 'HoatDong');
        customerRescheduleState.giaTiens = gtData.data || [];
        customerRescheduleState.khungGios = kgData.data || [];

        await loadCustomerRescheduleBookedSlots(customerRescheduleState.selectedPitchId);
        renderCustomerRescheduleBody();
    } catch (e) {
        const bodyEl = document.getElementById('customer-reschedule-body');
        if (bodyEl) bodyEl.innerHTML = `<div style="color:red; text-align:center; padding:30px;">Lỗi kết nối máy chủ khi tải lịch sân!</div>`;
    }
};

async function loadCustomerRescheduleBookedSlots(pitchId) {
    const cacheBuster = new Date().getTime();
    const dsRes = await fetch(`${API_BASE_URL}/dat-san/da-dat?id_san_bong=${pitchId}&_t=${cacheBuster}`);
    const dsJson = await dsRes.json();
    customerRescheduleState.bookedSlots = dsJson.data || [];
}

function renderCustomerRescheduleBody() {
    const bodyEl = document.getElementById('customer-reschedule-body');
    if (!bodyEl || !customerRescheduleState.booking) return;

    const item = customerRescheduleState.booking;
    const isTour = Boolean(item.MaGiaiDau || item.ID_GiaiDau);
    const oldPitchName = item.san_bong ? item.san_bong.TenSan : 'Sân';
    const oldDateStr = item.NgayDa ? item.NgayDa.split('-').reverse().join('/') : '';
    const oldTimeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';
    const oldPrice = Number(item.TongTien || 0);
    const tienCoc = Number(item.TienCoc || 0);

    const pitchOptionsHtml = customerRescheduleState.pitches.map(p => {
        const pId = String(p.MaSanBong || p.ID);
        const loaiName = p.loaiSan?.TenLoaiSan || p.loai_san?.TenLoaiSan || '';
        const selected = pId === String(customerRescheduleState.selectedPitchId) ? 'selected' : '';
        return `<option value="${pId}" ${selected}>${p.TenSan} (${loaiName})</option>`;
    }).join('');

    const rangeHint = isTour && item.giai_dau
        ? `Phạm vi ngày giải đấu: <strong>${customerRescheduleState.minDate.split('-').reverse().join('/')} &rarr; ${customerRescheduleState.maxDate.split('-').reverse().join('/')}</strong>`
        : `Phạm vi đổi lịch phong trào: <strong>${customerRescheduleState.minDate.split('-').reverse().join('/')} &rarr; ${customerRescheduleState.maxDate.split('-').reverse().join('/')}</strong> (7 ngày)`;

    bodyEl.innerHTML = `
        <div id="customer-reschedule-alert" class="modal-alert" style="display: none; margin-bottom: 14px;"></div>

        <!-- Thông tin lịch hiện tại -->
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #3b82f6; border-radius: 12px; padding: 12px 16px; margin-bottom: 16px; font-size: 0.88rem;">
            <div style="font-weight: 700; color: #1e3a8a; margin-bottom: 4px;"><i class="fa-solid fa-clock-rotate-left"></i> Lịch hiện tại của bạn:</div>
            <div style="display: flex; flex-wrap: wrap; gap: 14px; color: #334155;">
                <span>Sân: <strong>${oldPitchName}</strong></span>
                <span>Ngày: <strong>${oldDateStr}</strong></span>
                <span>Giờ: <strong style="color: var(--primary);">${oldTimeStr}</strong></span>
                <span>Đơn giá cũ: <strong>${oldPrice.toLocaleString('vi-VN')}đ</strong></span>
                <span>Đã cọc (Giữ nguyên): <strong style="color: #047857;">${tienCoc.toLocaleString('vi-VN')}đ</strong></span>
            </div>
        </div>

        <!-- Bộ chọn Sân bóng mới & Ngày đá mới -->
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 16px;">
            <div>
                <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; display: block; margin-bottom: 6px;">1. Chọn Sân bóng (Cùng cụm sân)</label>
                <select id="cust-resched-pitch" class="form-control" style="font-weight: 600; height: 42px;" onchange="handleCustomerReschedulePitchChange(this.value)">
                    ${pitchOptionsHtml}
                </select>
            </div>
            <div>
                <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; display: block; margin-bottom: 6px;">2. Chọn Ngày đá mới</label>
                <input type="date" id="cust-resched-date" class="form-control" style="font-weight: 600; height: 42px;" value="${customerRescheduleState.selectedDate}" min="${customerRescheduleState.minDate}" max="${customerRescheduleState.maxDate}" onchange="handleCustomerRescheduleDateChange(this.value)">
                <div style="font-size: 0.75rem; color: #64748b; margin-top: 4px;">${rangeHint}</div>
            </div>
        </div>

        <!-- Lưới chọn Khung giờ -->
        <div style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 8px;">
                <label style="font-size: 0.85rem; font-weight: 700; color: #0f172a; margin: 0;">3. Chọn Khung giờ trống (Cập nhật Realtime)</label>
                <div style="display: flex; gap: 12px; font-size: 0.76rem; font-weight: 600; color: #475569;">
                    <span><span style="display:inline-block; width:10px; height:10px; background:#f0fdf4; border:1px solid #86efac; border-radius:3px;"></span> Còn trống</span>
                    <span><span style="display:inline-block; width:10px; height:10px; background:var(--primary); border-radius:3px;"></span> Đang chọn</span>
                    <span><span style="display:inline-block; width:10px; height:10px; background:#e2e8f0; border-radius:3px;"></span> Đã đặt / Quá giờ</span>
                </div>
            </div>
            <div id="cust-resched-slots-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 10px; max-height: 230px; overflow-y: auto; padding: 4px;"></div>
        </div>

        <!-- Khung tạm tính Hóa đơn sau khi đổi lịch -->
        <div id="cust-resched-price-summary"></div>
    `;

    renderCustomerRescheduleSlotsGrid();
    renderCustomerReschedulePriceSummary();
}

window.handleCustomerReschedulePitchChange = async function(newPitchId) {
    customerRescheduleState.selectedPitchId = String(newPitchId);
    customerRescheduleState.selectedKhungGioId = null;
    customerRescheduleState.selectedPrice = 0;

    const gridEl = document.getElementById('cust-resched-slots-grid');
    if (gridEl) gridEl.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding: 20px;"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải lịch sân...</div>`;

    await loadCustomerRescheduleBookedSlots(newPitchId);
    renderCustomerRescheduleSlotsGrid();
    renderCustomerReschedulePriceSummary();
};

window.handleCustomerRescheduleDateChange = function(newDate) {
    if (!newDate) return;
    if (customerRescheduleState.minDate && newDate < customerRescheduleState.minDate) {
        showToast(`Ngày chọn không được nhỏ hơn ${customerRescheduleState.minDate.split('-').reverse().join('/')}!`);
        newDate = customerRescheduleState.minDate;
        document.getElementById('cust-resched-date').value = newDate;
    }
    if (customerRescheduleState.maxDate && newDate > customerRescheduleState.maxDate) {
        showToast(`Ngày chọn không được vượt quá ${customerRescheduleState.maxDate.split('-').reverse().join('/')}!`);
        newDate = customerRescheduleState.maxDate;
        document.getElementById('cust-resched-date').value = newDate;
    }
    customerRescheduleState.selectedDate = newDate;
    customerRescheduleState.selectedKhungGioId = null;
    customerRescheduleState.selectedPrice = 0;

    renderCustomerRescheduleSlotsGrid();
    renderCustomerReschedulePriceSummary();
};

function renderCustomerRescheduleSlotsGrid() {
    const gridEl = document.getElementById('cust-resched-slots-grid');
    if (!gridEl || !customerRescheduleState.booking) return;

    const item = customerRescheduleState.booking;
    const pitchObj = customerRescheduleState.pitches.find(p => String(p.MaSanBong || p.ID) === String(customerRescheduleState.selectedPitchId));
    if (!pitchObj) {
        gridEl.innerHTML = `<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:20px;">Không tìm thấy thông tin sân.</div>`;
        return;
    }

    const loaiSanId = pitchObj.MaLoaiSan || pitchObj.ID_LoaiSan;
    const validPrices = customerRescheduleState.giaTiens.filter(gt => String(gt.MaLoaiSan || gt.ID_LoaiSan) === String(loaiSanId));
    const moCua = customerRescheduleState.gioMoCua;
    const dongCua = customerRescheduleState.gioDongCua;
    const now = new Date();
    const [y, m, d] = customerRescheduleState.selectedDate.split('-').map(Number);

    const oldPitchId = String(item.MaSanBong || item.ID_SanBong || item.san_bong?.ID);
    const oldKhungGioId = String(item.MaKhungGio || item.ID_KhungGio || item.khung_gio?.ID);
    const oldDate = item.NgayDa;

    let html = '';
    customerRescheduleState.khungGios.forEach(kg => {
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
            String(customerRescheduleState.selectedPitchId) === oldPitchId &&
            customerRescheduleState.selectedDate === oldDate &&
            maKG === oldKhungGioId
        );

        const isBookedByOther = !isCurrentBookingSlot && customerRescheduleState.bookedSlots.some(b =>
            String(b.NgayDa).substring(0, 10) === customerRescheduleState.selectedDate &&
            String(b.MaKhungGio || b.ID_KhungGio) === maKG
        );

        const isSelected = String(customerRescheduleState.selectedKhungGioId) === maKG;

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
                <div onclick="selectCustomerRescheduleSlot('${maKG}', ${priceVal})" style="padding: 10px 8px; border-radius: 10px; text-align: center; cursor: pointer; transition: 0.15s; ${boxStyle}">
                    <div style="font-weight: 800; font-size: 0.86rem;">${timeStr}</div>
                    <div style="font-size: 0.8rem; font-weight: 700; color: ${priceColor}; margin-top: 2px;">${priceVal.toLocaleString('vi-VN')}đ</div>
                </div>
            `;
        }
    });

    gridEl.innerHTML = html || `<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:20px;">Không có khung giờ hoạt động nào.</div>`;

    const btnConfirm = document.getElementById('btn-customer-open-reschedule-confirm');
    if (btnConfirm) {
        if (customerRescheduleState.selectedKhungGioId) {
            btnConfirm.disabled = false;
            btnConfirm.classList.remove('btn-disabled');
        } else {
            btnConfirm.disabled = true;
            btnConfirm.classList.add('btn-disabled');
        }
    }
}

window.selectCustomerRescheduleSlot = function(maKhungGio, priceVal) {
    customerRescheduleState.selectedKhungGioId = String(maKhungGio);
    customerRescheduleState.selectedPrice = Number(priceVal);
    renderCustomerRescheduleSlotsGrid();
    renderCustomerReschedulePriceSummary();
};

function calculateCustomerInvoiceAfterReschedule(newSlotPrice) {
    const item = customerRescheduleState.booking;
    const maHD = item.MaHoaDonDatSan;
    const hdObj = item.hoa_don_dat_san || item.hoaDonDatSan || null;
    const invoiceMatches = maHD
        ? allMyBookingsData.filter(m => m.MaHoaDonDatSan === maHD)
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

function renderCustomerReschedulePriceSummary() {
    const summaryEl = document.getElementById('cust-resched-price-summary');
    if (!summaryEl || !customerRescheduleState.booking) return;

    if (!customerRescheduleState.selectedKhungGioId) {
        summaryEl.innerHTML = `
            <div style="background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 12px; padding: 12px 16px; text-align: center; color: #64748b; font-size: 0.86rem;">
                Vui lòng chọn một khung giờ trống ở trên để xem chi tiết giá và hóa đơn cập nhật.
            </div>
        `;
        return;
    }

    const item = customerRescheduleState.booking;
    const oldPrice = Number(item.TongTien || 0);
    const newPrice = Number(customerRescheduleState.selectedPrice || 0);
    const diff = newPrice - oldPrice;
    const diffStr = diff === 0
        ? '<span style="color:#64748b;">Không đổi (0đ)</span>'
        : (diff > 0
            ? `<span style="color:#ea580c; font-weight:700;">+${diff.toLocaleString('vi-VN')}đ</span>`
            : `<span style="color:#16a34a; font-weight:700;">${diff.toLocaleString('vi-VN')}đ</span>`);

    const calc = calculateCustomerInvoiceAfterReschedule(newPrice);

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
                    <i class="fa-solid fa-rotate-left"></i> Đổi sang khung giờ rẻ hơn — Hệ thống sẽ tự động hoàn chênh lệch <strong>+${calc.tienHoanChenhLech.toLocaleString('vi-VN')}đ</strong> về Ví của bạn!
                </div>
            ` : ''}
        </div>
    `;
}

// Hàm cập nhật Realtime ngay bên trong Modal Dời lịch khi có người khác vừa đặt hoặc dời lịch
window.refreshCustomerRescheduleSlotsRealtime = async function() {
    const modal = document.getElementById('customer-reschedule-modal');
    if (!modal || modal.style.display !== 'flex' || !customerRescheduleState.selectedPitchId) return;

    await loadCustomerRescheduleBookedSlots(customerRescheduleState.selectedPitchId);

    // Nếu khung giờ khách đang chọn vừa bị người khác đặt mất -> Bỏ chọn & báo Toast
    if (customerRescheduleState.selectedKhungGioId) {
        const isTakenNow = customerRescheduleState.bookedSlots.some(b =>
            String(b.NgayDa).substring(0, 10) === customerRescheduleState.selectedDate &&
            String(b.MaKhungGio || b.ID_KhungGio) === String(customerRescheduleState.selectedKhungGioId)
        );
        if (isTakenNow) {
            customerRescheduleState.selectedKhungGioId = null;
            customerRescheduleState.selectedPrice = 0;
            showToast('Khung giờ bạn đang chọn vừa có khách khác đặt mất!');
        }
    }

    renderCustomerRescheduleSlotsGrid();
    renderCustomerReschedulePriceSummary();
};

window.closeCustomerRescheduleModal = function() {
    const modal = document.getElementById('customer-reschedule-modal');
    if (modal) modal.style.display = 'none';
};

// Mở Modal Xác nhận (Confirm Modal) trước khi gọi API dời lịch
window.openCustomerRescheduleConfirmModal = function() {
    if (!customerRescheduleState.booking || !customerRescheduleState.selectedKhungGioId) return;

    const calc = calculateCustomerInvoiceAfterReschedule(customerRescheduleState.selectedPrice);

    const item = customerRescheduleState.booking;
    const oldPitchName = item.san_bong ? item.san_bong.TenSan : 'Sân';
    const oldDateStr = item.NgayDa ? item.NgayDa.split('-').reverse().join('/') : '';
    const oldTimeStr = item.khung_gio ? `${item.khung_gio.GioBatDau.substring(0,5)} - ${item.khung_gio.GioKetThuc.substring(0,5)}` : '';

    const newPitchObj = customerRescheduleState.pitches.find(p => String(p.MaSanBong || p.ID) === String(customerRescheduleState.selectedPitchId));
    const newKgObj = customerRescheduleState.khungGios.find(k => String(k.MaKhungGio || k.ID) === String(customerRescheduleState.selectedKhungGioId));
    const newPitchName = newPitchObj ? newPitchObj.TenSan : 'Sân mới';
    const newDateStr = customerRescheduleState.selectedDate.split('-').reverse().join('/');
    const newTimeStr = newKgObj ? `${newKgObj.GioBatDau.substring(0,5)} - ${newKgObj.GioKetThuc.substring(0,5)}` : '';

    let confirmModal = document.getElementById('customer-reschedule-confirm-modal');
    if (!confirmModal) {
        confirmModal = document.createElement('div');
        confirmModal.id = 'customer-reschedule-confirm-modal';
        confirmModal.className = 'modal-overlay';
        confirmModal.style.cssText = 'display: none; z-index: 10050; align-items: center; justify-content: center;';
        document.body.appendChild(confirmModal);
    }

    confirmModal.innerHTML = `
        <div class="modal-content" style="max-width: 450px; width: 92%; text-align: center; padding: 28px 24px; border-radius: 16px;">
            <div style="font-size: 3.2rem; color: #2563eb; margin-bottom: 12px;"><i class="fa-solid fa-circle-question"></i></div>
            <h3 style="margin-bottom: 10px; font-size: 1.3rem; font-weight: 800; color: #0f172a;">Xác nhận Dời Lịch Đặt Sân?</h3>
            <p style="color: #475569; font-size: 0.9rem; margin-bottom: 14px;">Bạn có chắc chắn muốn dời lịch đặt sân với thông tin dưới đây không?</p>
            
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px 14px; text-align: left; font-size: 0.86rem; line-height: 1.65; margin-bottom: 20px;">
                <div><span style="color:#64748b;">Lịch cũ:</span> <strong>${oldPitchName}</strong> &bull; ${oldTimeStr} (${oldDateStr})</div>
                <div style="color:#059669;"><span style="color:#64748b;">Lịch mới:</span> <strong>${newPitchName} &bull; ${newTimeStr} (${newDateStr})</strong></div>
                <div><span style="color:#64748b;">Đơn giá khung giờ mới:</span> <strong>${customerRescheduleState.selectedPrice.toLocaleString('vi-VN')}đ</strong></div>
                ${calc.tienHoanChenhLech > 0
                    ? `<div style="border-top:1px dashed #cbd5e1; margin-top:6px; padding-top:6px;"><span style="color:#64748b;">Hoàn chênh lệch về Ví:</span> <strong style="color:#047857;">+${calc.tienHoanChenhLech.toLocaleString('vi-VN')}đ</strong></div>`
                    : `<div style="border-top:1px dashed #cbd5e1; margin-top:6px; padding-top:6px;"><span style="color:#64748b;">Còn thu tại sân (HĐ):</span> <strong style="color:#ea580c;">${calc.conThuTaiSanMoi.toLocaleString('vi-VN')}đ</strong></div>`
                }
            </div>

            <div style="display: flex; gap: 12px; justify-content: center;">
                <button type="button" class="btn-outline" style="flex: 1; padding: 10px;" onclick="document.getElementById('customer-reschedule-confirm-modal').style.display='none'">Quay lại</button>
                <button type="button" id="btn-exec-customer-reschedule" class="btn-primary" style="flex: 1.3; padding: 10px; background: #2563eb; border-color: #2563eb;" onclick="executeCustomerReschedule()">Đồng ý dời lịch</button>
            </div>
        </div>
    `;

    confirmModal.style.display = 'flex';
};

window.executeCustomerReschedule = async function() {
    const item = customerRescheduleState.booking;
    if (!item) return;

    const btn = document.getElementById('btn-exec-customer-reschedule');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang xử lý...';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/dat-san/${item.ID}/doi-lich`, {
            method: 'PUT',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Socket-ID': window.Echo ? window.Echo.socketId() : ''
            },
            body: JSON.stringify({
                ma_san_bong_moi: customerRescheduleState.selectedPitchId,
                ma_khung_gio_moi: customerRescheduleState.selectedKhungGioId,
                ngay_da_moi: customerRescheduleState.selectedDate
            })
        });

        const data = await res.json();
        document.getElementById('customer-reschedule-confirm-modal').style.display = 'none';

        if (res.ok && data.success) {
            closeCustomerRescheduleModal();
            showToast(data.message || 'Dời lịch đặt sân thành công!');
            syncUserWallet();
            loadMyBookingsData();
            loadNotifications();
        } else {
            const alertBox = document.getElementById('customer-reschedule-alert');
            if (alertBox) {
                alertBox.textContent = data.message || 'Không thể dời lịch!';
                alertBox.className = 'modal-alert error';
                alertBox.style.display = 'block';
            }
            await refreshCustomerRescheduleSlotsRealtime();
        }
    } catch (e) {
        document.getElementById('customer-reschedule-confirm-modal').style.display = 'none';
        showToast('Lỗi kết nối máy chủ!');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = 'Đồng ý dời lịch';
        }
    }
};