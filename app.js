// =========================================================================
// 0. 本機帳號登入驗證 (預設帳號 TOP / 密碼 TOP2026) 與 Firestore 同步
// =========================================================================
const LOCAL_AUTH_USER = 'TOP';
const LOCAL_AUTH_PASS = 'TOP2026';
const AUTH_SESSION_KEY = 'dingzhuan_local_auth_ok';

const firebaseConfig = {
    apiKey: "AIzaSyCJvsqA3i810AJcnn47EM1u4fut5DC5GVQ",
    authDomain: "network-16fc8.firebaseapp.com",
    projectId: "network-16fc8",
    storageBucket: "network-16fc8.firebasestorage.app",
    messagingSenderId: "228011929387",
    appId: "1:228011929387:web:f3b09d7077793742009f6e"
};

let fbAuth = null;
let fbDb = null;
let unsubscribeFirestore = null;
let isThreeInitialized = false;
let isApplyingRemoteUpdate = false;
let isLocalAuthenticated = false;

try {
    if (typeof firebase !== 'undefined' && firebaseConfig && firebaseConfig.apiKey) {
        if (!firebase.apps || firebase.apps.length === 0) {
            firebase.initializeApp(firebaseConfig);
        }
        fbDb = firebase.firestore();
    }
} catch (e) {
    console.warn('Firebase 初始化異常:', e);
}

function unlockSystemAfterAuth() {
    isLocalAuthenticated = true;
    try {
        sessionStorage.setItem(AUTH_SESSION_KEY, '1');
    } catch (e) {}

    const authOverlay = document.getElementById('auth-gate-overlay');
    if (authOverlay) authOverlay.classList.add('hidden');

    try {
        initThree();
        startFirestoreSync();
    } catch (err) {
        console.error('3D 場景初始化發生錯誤:', err);
        showToast('場景載入異常：' + err.message, 'warning');
    }
}

// 登入表單送出 (輸入帳密直接驗證進入)
function handleSystemLogin(event) {
    event.preventDefault();
    const rawUser = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error-msg');
    const btn = document.getElementById('btn-login-submit');

    if (!rawUser || !password) return;

    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 驗證中...';

    const userMatch = rawUser.toUpperCase() === LOCAL_AUTH_USER;
    const passMatch = password === LOCAL_AUTH_PASS;

    if (userMatch && passMatch) {
        document.getElementById('login-password').value = '';
        unlockSystemAfterAuth();
    } else {
        errEl.classList.remove('hidden');
        errEl.textContent = '帳號或密碼錯誤，請確認後再試（預設帳號 TOP / 密碼 TOP2026）';
    }

    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> 登入系統';
}

function handleSystemLogout() {
    isLocalAuthenticated = false;
    try {
        sessionStorage.removeItem(AUTH_SESSION_KEY);
    } catch (e) {}
    if (unsubscribeFirestore) {
        unsubscribeFirestore();
        unsubscribeFirestore = null;
    }
    const authOverlay = document.getElementById('auth-gate-overlay');
    if (authOverlay) authOverlay.classList.remove('hidden');
}

function startFirestoreSync() {
    if (!fbDb || !isLocalAuthenticated) return;
    const docRef = fbDb.collection('dingzhuan_network').doc('main_building');

    unsubscribeFirestore = docRef.onSnapshot((doc) => {
        if (doc.exists) {
            const data = doc.data();
            if (data && Array.isArray(data.items) && Array.isArray(data.links)) {
                isApplyingRemoteUpdate = true;
                data.items.forEach(item => ensureSwitchPorts(item));
                buildingState = {
                    floors: Array.isArray(data.floors) ? data.floors : JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
                    floorZones: Array.isArray(data.floorZones) ? data.floorZones : [],
                    items: data.items,
                    links: data.links,
                    bookings: Array.isArray(data.bookings) ? data.bookings : [],
                    supportTickets: Array.isArray(data.supportTickets) ? data.supportTickets : []
                };
                try { localStorage.setItem(STORAGE_KEY, JSON.stringify(buildingState)); } catch (e) {}
                if (isThreeInitialized) {
                    renderFloorNavigationUI();
                    renderFloorZonesList();
                    updateSupportBadgeAndModal();
                    rebuildFullScene();
                    if (activeSwitchModalId) {
                        const sw = buildingState.items.find(i => i.id === activeSwitchModalId);
                        if (sw) renderSwitchPortModalContent(sw);
                    }
                    if (!document.getElementById('meeting-booking-modal').classList.contains('hidden')) {
                        renderMeetingModalContent();
                    }
                }
                isApplyingRemoteUpdate = false;
            }
        } else {
            docRef.set(JSON.parse(JSON.stringify(buildingState))).catch(() => {});
        }
    }, (err) => {
        console.warn('Firestore 同步權限或連線提示:', err.message);
    });
}

// =========================================================================
// 1. 樓層高度定義與全域資料狀態 (B1 + 1F ~ 5F，支援自訂樓層命名與八方位擴充區域)
// =========================================================================
const BASE_SLAB_W = 30;
const BASE_SLAB_D = 22;
const ZONE_EXT_STEP_W = 14;
const ZONE_EXT_STEP_D = 12;

const DEFAULT_FLOOR_CONFIG = [
    { id: 'B1', shortName: 'B1 機房', name: 'B1 地下室 (核心機房與門禁監控)', yExploded: -11, color: 0xf59e0b },
    { id: '1F', shortName: '1F',      name: '1F 一樓 (接待大廳與大型會議室)', yExploded: 0,   color: 0x10b981 },
    { id: '2F', shortName: '2F',      name: '2F 二樓 (業務與測試營運部)',     yExploded: 11,  color: 0x0ea5e9 },
    { id: '3F', shortName: '3F',      name: '3F 三樓 (軟體研發與工程中心)',   yExploded: 22,  color: 0x38bdf8 },
    { id: '4F', shortName: '4F',      name: '4F 四樓 (財務會計與人資法務)',   yExploded: 33,  color: 0x818cf8 },
    { id: '5F', shortName: '5F',      name: '5F 五樓 (高階主管與戰情會議室)', yExploded: 44,  color: 0xc084fc }
];

const STORAGE_KEY = 'dingzhuan_3d_network_b1_5f_v4';

// VLAN 顏色與標籤對照表
const VLAN_PRESETS = {
    'VLAN 1':   { label: 'VLAN 1',   bgClass: 'bg-slate-300 text-slate-900',   desc: '主幹線 / SFP+' },
    'VLAN 60':  { label: 'VLAN 60',  bgClass: 'bg-emerald-400 text-slate-950', desc: '辦公區域' },
    'VLAN 172': { label: 'VLAN 172', bgClass: 'bg-sky-400 text-slate-950',     desc: '研發/工程' },
    'VLAN 200': { label: 'VLAN 200', bgClass: 'bg-orange-400 text-slate-950',  desc: '門禁/監控' },
    'VLAN 230': { label: 'VLAN 230', bgClass: 'bg-purple-400 text-slate-950',  desc: '產線專用網段' }
};

// 產生交換器各孔位預設配置陣列 (12 / 24 / 48 孔位)
function generateDefaultSwitchPorts(portCount = 24, floorId = '1F') {
    const ports = [];
    for (let p = 1; p <= portCount; p++) {
        let vlan = 'VLAN 60';
        let target = `${floorId} 員工座位區資訊座 #${p}`;
        let ip = `10.3.60.${10 + p}`;
        let isStar = false;

        if (p <= Math.min(8, Math.floor(portCount * 0.35))) {
            vlan = 'VLAN 200';
            target = '門禁 / 監視器系統';
            ip = `10.3.240.${p}`;
        } else if (p <= Math.floor(portCount * 0.75)) {
            vlan = 'VLAN 230';
            target = `${floorId} 產線 / 測試區網段`;
            ip = `10.3.220.${p}`;
        } else if (p >= portCount - 1) {
            vlan = 'VLAN 1';
            target = p === portCount ? 'Uplink 上行光纖主幹 (SFP+)' : '備援主幹連線 (SFP+)';
            ip = `10.3.1.${p}`;
            isStar = true;
        }

        ports.push({ port: p, vlan, target, ip, isStar });
    }
    return ports;
}

function ensureSwitchPorts(item) {
    if (!item || item.category !== 'switch') return;
    const count = Number(item.portCount) || 24;
    item.portCount = count;
    if (!Array.isArray(item.ports) || item.ports.length === 0) {
        item.ports = generateDefaultSwitchPorts(count, item.floor || '1F');
    } else if (item.ports.length !== count) {
        if (item.ports.length < count) {
            const extra = generateDefaultSwitchPorts(count, item.floor || '1F').slice(item.ports.length);
            item.ports = item.ports.concat(extra);
        } else {
            item.ports = item.ports.slice(0, count);
        }
    }
}

// 預設六層樓完整企業網路與空間配置資料 (鼎顓電子)
function createDefaultBuildingData() {
    const items = [
        // ================= B1 地下室：核心機房與門禁監控 =================
        { id: 'b1-wall-1', kind: 'structure', category: 'wall', floor: 'B1', name: '機房防爆玻璃隔間', assetId: 'STR-B1-01', zone: 'B1 核心機房', pos: { x: -4, z: -2 }, rotationY: 90, scale: 1.4, notes: '恒溫恒濕機房隔離牆' },
        { id: 'b1-room-1', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 環控與監控中心', assetId: 'RM-B1-01', zone: 'B1 監控室', pos: { x: 7, z: -5 }, rotationY: 0, scale: 0.95, inUse: false, notes: '24小時門禁與消防監控室' },
        { id: 'b1-fw-01', kind: 'device', category: 'firewall', floor: 'B1', name: 'SonicWall-NSa-3700', assetId: 'SEC-B1-001', zone: 'B1 核心機房', deviceType: 'SonicWall NSa 3700 防火牆', ip: '10.3.0.254', mac: '00:17:C5:AA:01:01', vlan: 'VLAN 1 (WAN/DMZ)', uplink: '中華電信 10G 企業專線', owner: '鼎顓電子資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: 'SonicWall 主備援雙電路 HA 自動切換' },
        { id: 'b1-rack-01', kind: 'device', category: 'rack', floor: 'B1', name: 'B1-Core-Rack-01', assetId: 'RCK-B1-001', zone: 'B1 核心機房', deviceType: '42U 核心光纖匯聚機櫃', ip: '10.3.10.1', mac: '00:1B:44:BB:10:01', vlan: 'VLAN 10 (Core Mgmt)', uplink: 'SonicWall-NSa-3700 (X1)', owner: '資訊部', status: 'online', pos: { x: -11, z: -3.5 }, rotationY: 0, scale: 1, notes: '核心匯聚機櫃，垂直光纖直通 1F~5F 管道間' },
        { id: 'b1-rack-02', kind: 'device', category: 'rack', floor: 'B1', name: 'B1-Server-Rack-02', assetId: 'RCK-B1-002', zone: 'B1 核心機房', deviceType: '42U 伺服器與 UPS 機櫃', ip: '10.3.10.2', mac: '00:1B:44:BB:10:02', vlan: 'VLAN 10 (Server Farm)', uplink: 'B1-Core-Rack-01', owner: '資訊部', status: 'online', pos: { x: -11, z: 0 }, rotationY: 0, scale: 1, notes: 'ERP 主機、儲存陣列與在線式 UPS' },
        { id: 'b1-sw-core', kind: 'device', category: 'switch', floor: 'B1', name: 'B1-Core-Hub-SW (48埠)', assetId: 'NET-B1-002', zone: 'B1 核心機房', deviceType: '48埠 Hub 核心交換器', portCount: 48, ip: '10.3.10.10', mac: '3C:5A:B4:11:00:00', vlan: 'VLAN 1 / 60 / 200', uplink: 'SonicWall-NSa-3700 (X2)', owner: '資訊部', status: 'online', pos: { x: -7.5, z: -5.5 }, rotationY: 0, scale: 1, notes: '點擊展開 48 孔位核心交換器配置面板' },
        { id: 'b1-sw-01', kind: 'device', category: 'switch', floor: 'B1', name: 'B1-Hub-SW01 (24埠)', assetId: 'NET-B1-003', zone: 'B1 監控室', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.11', mac: '3C:5A:B4:11:00:01', vlan: 'VLAN 200 / 230', uplink: 'B1-Core-Hub-SW (Port 47)', owner: '資訊部', status: 'online', pos: { x: 2, z: -6 }, rotationY: 0, scale: 1, notes: '點擊可展開 24 孔位門禁與監控配置表' },
        { id: 'b1-ap-01', kind: 'device', category: 'ap', floor: 'B1', name: 'AP-B1-Parking', assetId: 'WLS-B1-001', zone: 'B1 地下室梯廳', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.10', mac: '74:83:C2:10:01:01', vlan: 'VLAN 60', uplink: 'B1-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: 5, z: 4 }, rotationY: 0, scale: 1, notes: '地下室無線覆蓋' },
        { id: 'b1-pc-01', kind: 'device', category: 'pc', floor: 'B1', name: 'PC-B1-Security01', assetId: 'WKS-B1-001', zone: 'B1 監控室', deviceType: '門禁安防中控桌電', ip: '10.3.240.21', mac: 'D8:BB:C1:50:01:01', vlan: 'VLAN 200', uplink: 'B1-Hub-SW01 (Port 1)', owner: '中控保全室', status: 'online', pos: { x: 7, z: -4.5 }, rotationY: 0, scale: 1, notes: '即時監看全棟門禁與攝影機' },

        // ================= 1F 一樓：接待大廳與大型會議室 =================
        { id: '1f-room-1', kind: 'structure', category: 'meeting_room', floor: '1F', name: '101 國際視訊會議室', assetId: 'RM-1F-101', zone: '1F 西側會議區', pos: { x: -8, z: 4 }, rotationY: 0, scale: 1.15, inUse: false, notes: '配備視訊螢幕與桌面資訊座' },
        { id: '1f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '1F', name: '1F 櫃檯與客服組桌組', assetId: 'DSK-1F-01', zone: '1F 接待大廳', pos: { x: 5, z: -4 }, rotationY: 0, scale: 1, notes: '總機接待與訪客換證櫃檯' },
        { id: '1f-rack-01', kind: 'device', category: 'rack', floor: '1F', name: '1F-IDF-Rack-01', assetId: 'RCK-1F-001', zone: '1F 弱電管道間', deviceType: '24U 樓層配線機櫃', ip: '10.3.10.101', mac: '00:1B:44:1F:00:01', vlan: 'VLAN 1', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 0.9, notes: '1F 垂直光纖匯聚點' },
        { id: '1f-sw-01', kind: 'device', category: 'switch', floor: '1F', name: '1F-Hub-SW01 (48埠)', assetId: 'NET-1F-001', zone: '1F 弱電管道間', deviceType: '48埠 Hub 交換器', portCount: 48, ip: '10.3.10.102', mac: '3C:5A:B4:1F:00:02', vlan: 'VLAN 60 / 200', uplink: '1F-IDF-Rack-01', owner: '資訊部', status: 'online', pos: { x: -8, z: -7 }, rotationY: 0, scale: 1, notes: '點擊展開 48 孔位配置明細' },
        { id: '1f-ap-01', kind: 'device', category: 'ap', floor: '1F', name: 'AP-1F-Lobby', assetId: 'WLS-1F-001', zone: '1F 接待大廳', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.101', mac: '74:83:C2:1F:01:01', vlan: 'VLAN 60', uplink: '1F-Hub-SW01 (Port 45)', owner: '資訊部', status: 'online', pos: { x: 2, z: 2 }, rotationY: 0, scale: 1, notes: '大廳無線網路基地台' },
        { id: '1f-pc-01', kind: 'device', category: 'pc', floor: '1F', name: 'PC-1F-Reception', assetId: 'WKS-1F-001', zone: '1F 接待櫃檯', deviceType: '總機行政桌電', ip: '10.3.60.101', mac: 'D8:BB:C1:1F:01:01', vlan: 'VLAN 60', uplink: '1F-Hub-SW01 (Port 15)', owner: '行政總務部', status: 'online', pos: { x: 4, z: -5 }, rotationY: 0, scale: 1, notes: '訪客換證終端' },
        { id: '1f-nb-01', kind: 'device', category: 'laptop', floor: '1F', name: 'NB-1F-Conf101', assetId: 'LTP-1F-001', zone: '101 國際視訊會議室', deviceType: '會議室簡報筆電', ip: '10.3.60.155', mac: '9C:B6:D0:1F:02:01', vlan: 'VLAN 60', uplink: 'AP-1F-Lobby', owner: '資訊部', status: 'online', pos: { x: -8, z: 4 }, rotationY: 0, scale: 1, notes: '視訊會議簡報終端' },

        // ================= 2F 二樓：業務與測試營運部 =================
        { id: '2f-room-1', kind: 'structure', category: 'meeting_room', floor: '2F', name: '201 客戶簡報室', assetId: 'RM-2F-201', zone: '2F 東南角', pos: { x: 8, z: 5 }, rotationY: 0, scale: 0.9, inUse: false, notes: '業務部客戶洽談室' },
        { id: '2f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '2F', name: '業務一組四人桌組', assetId: 'DSK-2F-01', zone: '2F 北側辦公區', pos: { x: 2, z: -5 }, rotationY: 0, scale: 1, notes: '業務一部座位區' },
        { id: '2f-desk-2', kind: 'structure', category: 'desk_cluster', floor: '2F', name: '二樓測試區桌組', assetId: 'DSK-2F-02', zone: '2F 南側測試區', pos: { x: -3, z: 4 }, rotationY: 0, scale: 1, notes: '二樓測試區網段座位' },
        { id: '2f-sw-01', kind: 'device', category: 'switch', floor: '2F', name: '2F-Hub-SW01 (24埠)', assetId: 'NET-2F-001', zone: '2F 弱電管道間', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.201', mac: '3C:5A:B4:2F:00:01', vlan: 'VLAN 200 / 230', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '孔 1-12 門禁，孔 13-22 二樓測試區網段' },
        { id: '2f-ap-01', kind: 'device', category: 'ap', floor: '2F', name: 'AP-2F-Office', assetId: 'WLS-2F-001', zone: '2F 中央天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.201', mac: '74:83:C2:2F:01:01', vlan: 'VLAN 60', uplink: '2F-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: 2, z: 0 }, rotationY: 0, scale: 1, notes: '二樓辦公區無線網路' },
        { id: '2f-pc-01', kind: 'device', category: 'pc', floor: '2F', name: 'PC-2F-Test01', assetId: 'WKS-2F-001', zone: '2F 南側測試區', deviceType: '二樓測試區工作站', ip: '10.3.220.15', mac: 'D8:BB:C1:2F:01:01', vlan: 'VLAN 230', uplink: '2F-Hub-SW01 (Port 14)', owner: '測試部', status: 'online', pos: { x: -4, z: 3 }, rotationY: 0, scale: 1, notes: '二樓測試區專用主機' },
        { id: '2f-nb-01', kind: 'device', category: 'laptop', floor: '2F', name: 'NB-2F-SALES02', assetId: 'LTP-2F-002', zone: '2F 北側辦公區', deviceType: '業務筆電', ip: '10.3.60.212', mac: '9C:B6:D0:2F:02:02', vlan: 'VLAN 60', uplink: 'AP-2F-Office', owner: '業務部', status: 'online', pos: { x: 1, z: -6 }, rotationY: 0, scale: 1, notes: '業務行動辦公' },

        // ================= 3F 三樓：軟體研發與工程中心 =================
        { id: '3f-wall-1', kind: 'structure', category: 'wall', floor: '3F', name: '研發測試實驗室隔間', assetId: 'STR-3F-01', zone: '3F 西南區', pos: { x: -6, z: 4 }, rotationY: 0, scale: 1.2, notes: '硬體燒錄與自動化測試隔離區' },
        { id: '3f-room-1', kind: 'structure', category: 'meeting_room', floor: '3F', name: '301 研發會議室', assetId: 'RM-3F-301', zone: '3F 東北角', pos: { x: 8, z: -6 }, rotationY: 0, scale: 0.95, inUse: true, notes: '研發團隊架構討論室' },
        { id: '3f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '3F', name: '研發工程師四人桌組', assetId: 'DSK-3F-01', zone: '3F 中央研發區', pos: { x: 2, z: 1 }, rotationY: 0, scale: 1.1, notes: '工程師工作站區' },
        { id: '3f-rack-01', kind: 'device', category: 'rack', floor: '3F', name: '3F-RD-Lab-Rack', assetId: 'RCK-3F-001', zone: '3F 研發機櫃間', deviceType: '42U 研發測試機櫃', ip: '10.3.10.301', mac: '00:1B:44:3F:00:01', vlan: 'VLAN 172', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '研發部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '測試伺服器機櫃' },
        { id: '3f-sw-01', kind: 'device', category: 'switch', floor: '3F', name: '3F-Hub-SW01 (48埠)', assetId: 'NET-3F-001', zone: '3F 研發區', deviceType: '48埠 Hub 交換器', portCount: 48, ip: '10.3.10.302', mac: '3C:5A:B4:3F:00:02', vlan: 'VLAN 172', uplink: '3F-RD-Lab-Rack', owner: '研發部', status: 'online', pos: { x: -6, z: -6 }, rotationY: 0, scale: 1, notes: '研發中心 48 孔位交換器' },
        { id: '3f-ap-01', kind: 'device', category: 'ap', floor: '3F', name: 'AP-3F-RD-Center', assetId: 'WLS-3F-001', zone: '3F 中央天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.301', mac: '74:83:C2:3F:01:01', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 46)', owner: '資訊部', status: 'online', pos: { x: 4, z: 2 }, rotationY: 0, scale: 1, notes: '研發部無線網路' },
        { id: '3f-pc-01', kind: 'device', category: 'pc', floor: '3F', name: 'PC-3F-RD01', assetId: 'WKS-3F-001', zone: '3F 中央研發區', deviceType: '研發工作站桌電', ip: '10.3.172.101', mac: 'D8:BB:C1:3F:01:01', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 1)', owner: '研發部', status: 'online', pos: { x: 1, z: 0 }, rotationY: 0, scale: 1, notes: '主力開發工作站' },
        { id: '3f-pc-02', kind: 'device', category: 'pc', floor: '3F', name: 'PC-3F-QA02', assetId: 'WKS-3F-002', zone: '3F 測試實驗室', deviceType: '自動化測試桌電', ip: '10.3.172.102', mac: 'D8:BB:C1:3F:01:02', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 2)', owner: '品保部', status: 'maintenance', pos: { x: -10, z: 5 }, rotationY: 0, scale: 1, notes: '系統維護中' },

        // ================= 4F 四樓：財務會計與人資法務 =================
        { id: '4f-wall-1', kind: 'structure', category: 'wall', floor: '4F', name: '財務部門禁隔間', assetId: 'STR-4F-01', zone: '4F 財務室', pos: { x: 0, z: -2 }, rotationY: 90, scale: 1.5, notes: '獨立門禁管制區' },
        { id: '4f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '4F', name: '財務會計四人桌組', assetId: 'DSK-4F-01', zone: '4F 財務區', pos: { x: 6, z: -5 }, rotationY: 0, scale: 1, notes: 'ERP 財務座位區' },
        { id: '4f-desk-2', kind: 'structure', category: 'desk_cluster', floor: '4F', name: '人資管理四人桌組', assetId: 'DSK-4F-02', zone: '4F 人資區', pos: { x: -4, z: 4 }, rotationY: 0, scale: 1, notes: '人資行政座位區' },
        { id: '4f-sw-01', kind: 'device', category: 'switch', floor: '4F', name: '4F-Hub-SW01 (24埠)', assetId: 'NET-4F-001', zone: '4F 弱電管道間', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.401', mac: '3C:5A:B4:4F:00:01', vlan: 'VLAN 60', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '四樓辦公交換器' },
        { id: '4f-pc-01', kind: 'device', category: 'pc', floor: '4F', name: 'PC-4F-FIN01', assetId: 'WKS-4F-001', zone: '4F 財務區', deviceType: '財務會計專用桌電', ip: '10.3.60.410', mac: 'D8:BB:C1:4F:01:01', vlan: 'VLAN 60', uplink: '4F-Hub-SW01 (Port 1)', owner: '財務部', status: 'online', pos: { x: 5, z: -6 }, rotationY: 0, scale: 1, notes: 'ERP 財務系統專用' },
        { id: '4f-ap-01', kind: 'device', category: 'ap', floor: '4F', name: 'AP-4F-HR-Zone', assetId: 'WLS-4F-001', zone: '4F 人資區天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.401', mac: '74:83:C2:4F:01:01', vlan: 'VLAN 60', uplink: '4F-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: -4, z: 3 }, rotationY: 0, scale: 1, notes: '四樓無線網路覆蓋' },

        // ================= 5F 五樓：高階主管與戰情會議室 =================
        { id: '5f-room-1', kind: 'structure', category: 'meeting_room', floor: '5F', name: '501 董事會會議室', assetId: 'RM-5F-501', zone: '5F 會議區', pos: { x: 5, z: 3 }, rotationY: 0, scale: 1.25, inUse: false, notes: '大型視訊會議室' },
        { id: '5f-wall-1', kind: 'structure', category: 'wall', floor: '5F', name: '總經理辦公室隔間', assetId: 'STR-5F-01', zone: '5F 西北角', pos: { x: -5, z: -3 }, rotationY: 90, scale: 1.1, notes: '主管獨立辦公室' },
        { id: '5f-sw-01', kind: 'device', category: 'switch', floor: '5F', name: '5F-Hub-SW01 (12埠)', assetId: 'NET-5F-001', zone: '5F 弱電管道間', deviceType: '12埠 Hub 交換器', portCount: 12, ip: '10.3.10.501', mac: '3C:5A:B4:5F:00:01', vlan: 'VLAN 60', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '五樓 12 孔位交換器' },
        { id: '5f-ap-01', kind: 'device', category: 'ap', floor: '5F', name: 'AP-5F-Boardroom', assetId: 'WLS-5F-001', zone: '501 董事會會議室', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.501', mac: '74:83:C2:5F:01:01', vlan: 'VLAN 60', uplink: '5F-Hub-SW01 (Port 10)', owner: '資訊部', status: 'online', pos: { x: 5, z: 3 }, rotationY: 0, scale: 1, notes: '會議室無線基地台' },
        { id: '5f-nb-01', kind: 'device', category: 'laptop', floor: '5F', name: 'NB-5F-CEO', assetId: 'LTP-5F-001', zone: '5F 總經理室', deviceType: '主管專用筆電', ip: '10.3.60.510', mac: '9C:B6:D0:5F:01:01', vlan: 'VLAN 60', uplink: 'AP-5F-Boardroom', owner: '總經理室', status: 'online', pos: { x: -9, z: -2 }, rotationY: 0, scale: 1, notes: '高階主管行動辦公筆電' }
    ];

    items.forEach(item => ensureSwitchPorts(item));

    const links = [
        // B1 核心與垂直光纖骨幹 (貫穿 B1 -> 1F -> 2F -> 3F -> 4F -> 5F)
        { id: 'lnk-01', from: 'b1-fw-01', to: 'b1-rack-01', type: 'fiber' },
        { id: 'lnk-02', from: 'b1-rack-01', to: 'b1-rack-02', type: 'fiber' },
        { id: 'lnk-03', from: 'b1-rack-01', to: '1f-rack-01', type: 'fiber' },
        { id: 'lnk-04', from: '1f-rack-01', to: '2f-sw-01', type: 'fiber' },
        { id: 'lnk-05', from: '2f-sw-01', to: '3f-rack-01', type: 'fiber' },
        { id: 'lnk-06', from: '3f-rack-01', to: '4f-sw-01', type: 'fiber' },
        { id: 'lnk-07', from: '4f-sw-01', to: '5f-sw-01', type: 'fiber' },

        // B1 內部連線
        { id: 'lnk-b1-0', from: 'b1-rack-01', to: 'b1-sw-core', type: 'fiber' },
        { id: 'lnk-b1-1', from: 'b1-sw-core', to: 'b1-sw-01', type: 'fiber' },
        { id: 'lnk-b1-2', from: 'b1-sw-01', to: 'b1-ap-01', type: 'cat6' },
        { id: 'lnk-b1-3', from: 'b1-sw-01', to: 'b1-pc-01', type: 'cat6' },

        // 1F 內部連線
        { id: 'lnk-1f-1', from: '1f-rack-01', to: '1f-sw-01', type: 'fiber' },
        { id: 'lnk-1f-2', from: '1f-sw-01', to: '1f-ap-01', type: 'cat6' },
        { id: 'lnk-1f-3', from: '1f-sw-01', to: '1f-pc-01', type: 'cat6' },
        { id: 'lnk-1f-4', from: '1f-ap-01', to: '1f-nb-01', type: 'wifi' },

        // 2F 內部連線
        { id: 'lnk-2f-1', from: '2f-sw-01', to: '2f-ap-01', type: 'cat6' },
        { id: 'lnk-2f-2', from: '2f-sw-01', to: '2f-pc-01', type: 'cat6' },
        { id: 'lnk-2f-3', from: '2f-ap-01', to: '2f-nb-01', type: 'wifi' },

        // 3F 內部連線
        { id: 'lnk-3f-1', from: '3f-rack-01', to: '3f-sw-01', type: 'fiber' },
        { id: 'lnk-3f-2', from: '3f-sw-01', to: '3f-ap-01', type: 'cat6' },
        { id: 'lnk-3f-3', from: '3f-sw-01', to: '3f-pc-01', type: 'cat6' },
        { id: 'lnk-3f-4', from: '3f-sw-01', to: '3f-pc-02', type: 'cat6' },

        // 4F 內部連線
        { id: 'lnk-4f-1', from: '4f-sw-01', to: '4f-pc-01', type: 'cat6' },
        { id: 'lnk-4f-2', from: '4f-sw-01', to: '4f-ap-01', type: 'cat6' },

        // 5F 內部連線
        { id: 'lnk-5f-1', from: '5f-sw-01', to: '5f-ap-01', type: 'cat6' },
        { id: 'lnk-5f-2', from: '5f-ap-01', to: '5f-nb-01', type: 'wifi' }
    ];

    const bookings = [
        { id: 'bk-init-1', roomId: '3f-room-1', topic: '系統架構與產線測試週會', applicant: '張工程師 (研發部)', startTime: '15:30', endTime: '17:30', active: true }
    ];

    return {
        floors: JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
        floorZones: [],
        items,
        links,
        bookings,
        supportTickets: []
    };
}

let buildingState = loadInitialState();

function loadInitialState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && Array.isArray(parsed.items) && Array.isArray(parsed.links)) {
                parsed.items.forEach(item => ensureSwitchPorts(item));
                if (!Array.isArray(parsed.floors) || parsed.floors.length !== DEFAULT_FLOOR_CONFIG.length) {
                    parsed.floors = JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG));
                }
                if (!Array.isArray(parsed.floorZones)) {
                    parsed.floorZones = [];
                }
                if (!Array.isArray(parsed.bookings)) {
                    parsed.bookings = [];
                }
                if (!Array.isArray(parsed.supportTickets)) {
                    parsed.supportTickets = [];
                }
                return parsed;
            }
        }
    } catch (e) {
        console.warn('讀取 localStorage 失敗，使用預設資料', e);
    }
    return createDefaultBuildingData();
}

function persistState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(buildingState));
    } catch (e) {
        console.error('儲存狀態失敗', e);
    }
    if (fbDb && isLocalAuthenticated && !isApplyingRemoteUpdate) {
        fbDb.collection('dingzhuan_network').doc('main_building')
            .set(JSON.parse(JSON.stringify(buildingState)))
            .catch(err => console.warn('雲端同步寫入失敗:', err.message));
    }
}

function getFloorMeta(floorId) {
    return buildingState.floors.find(f => f.id === floorId) || DEFAULT_FLOOR_CONFIG.find(f => f.id === floorId) || { id: floorId, shortName: floorId, name: floorId, yExploded: 0, color: 0x38bdf8 };
}

// =========================================================================
// 1-B. 各樓層八方位（含斜對角）擴充區域管理、獨立命名與點擊鏡頭跳轉
// =========================================================================
const DIRECTION_LABELS = {
    left: '左側擴充區',
    right: '右側擴充區',
    front: '前方擴充區',
    back: '後方擴充區',
    'back-left': '左後斜角區',
    'back-right': '右後斜角區',
    'front-left': '左前斜角區',
    'front-right': '右前斜角區'
};

let zoneBannerMeshesForRaycast = [];

function getFloorZones(floorId) {
    if (!Array.isArray(buildingState.floorZones)) buildingState.floorZones = [];
    return buildingState.floorZones.filter(z => z.floor === floorId);
}

function getFloorWalkableBounds(floorId) {
    let minX = -BASE_SLAB_W / 2 + 1.0;
    let maxX = BASE_SLAB_W / 2 - 1.0;
    let minZ = -BASE_SLAB_D / 2 + 1.0;
    let maxZ = BASE_SLAB_D / 2 - 1.0;

    getFloorZones(floorId).forEach(z => {
        minX = Math.min(minX, z.cx - z.w / 2 + 0.8);
        maxX = Math.max(maxX, z.cx + z.w / 2 - 0.8);
        minZ = Math.min(minZ, z.cz - z.d / 2 + 0.8);
        maxZ = Math.max(maxZ, z.cz + z.d / 2 - 0.8);
    });

    return { minX, maxX, minZ, maxZ };
}

function addFloorZone(direction) {
    if (currentFloorMode === 'ALL') {
        showToast('請先在上方切換至單一樓層（例如 1F 或 3F），再新增區域！', 'warning');
        return;
    }

    const floorId = currentFloorMode;
    const fMeta = getFloorMeta(floorId);
    const existingSameDir = getFloorZones(floorId).filter(z => z.direction === direction);
    const tier = existingSameDir.length;

    let w = ZONE_EXT_STEP_W;
    let d = ZONE_EXT_STEP_D;
    let cx = 0;
    let cz = 0;

    if (direction === 'left') {
        w = ZONE_EXT_STEP_W;
        d = BASE_SLAB_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = 0;
    } else if (direction === 'right') {
        w = ZONE_EXT_STEP_W;
        d = BASE_SLAB_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = 0;
    } else if (direction === 'front') {
        w = BASE_SLAB_W;
        d = ZONE_EXT_STEP_D;
        cx = 0;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back') {
        w = BASE_SLAB_W;
        d = ZONE_EXT_STEP_D;
        cx = 0;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back-left') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back-right') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'front-left') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    } else if (direction === 'front-right') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    }

    const newZone = {
        id: `fzone-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        floor: floorId,
        direction,
        name: `${fMeta.shortName}-${DIRECTION_LABELS[direction] || direction}${tier + 1}`,
        cx,
        cz,
        w,
        d
    };

    buildingState.floorZones.push(newZone);
    persistState();
    renderFloorZonesList();
    rebuildFullScene();
    focusFloorZone(newZone.id);
    showToast(`已新增「${newZone.name}」，可獨立命名或拖曳/放置設備`);
}

function renameFloorZone(zoneId, newName) {
    const z = (buildingState.floorZones || []).find(item => item.id === zoneId);
    if (!z) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    z.name = trimmed;
    persistState();
    rebuildFullScene();
    showToast(`已更新區域名稱為「${trimmed}」`);
}

function removeFloorZone(zoneId) {
    buildingState.floorZones = (buildingState.floorZones || []).filter(z => z.id !== zoneId);
    persistState();
    renderFloorZonesList();
    rebuildFullScene();
    showToast('已移除該擴充區域');
}

// 點擊區域方格或立牌將鏡頭畫面帶到該區域
function focusFloorZone(zoneId) {
    if (zoneId === 'CENTER') {
        const targetFloor = currentFloorMode === 'ALL' ? '1F' : currentFloorMode;
        if (currentFloorMode === 'ALL') {
            setFloorMode(targetFloor);
        }
        const baseY = getFloorBaseY(targetFloor);
        targetLookAt = new THREE.Vector3(0, baseY + 0.5, 0);
        targetCamPos = new THREE.Vector3(18, baseY + 20, 22);
        showToast(`鏡頭已帶至 ${getFloorMeta(targetFloor).shortName} 主樓板`);
        return;
    }

    const z = (buildingState.floorZones || []).find(item => item.id === zoneId);
    if (!z) return;

    if (currentFloorMode !== 'ALL' && currentFloorMode !== z.floor) {
        setFloorMode(z.floor);
    }

    const baseY = getFloorBaseY(z.floor);
    const distScale = Math.max(z.w, z.d) * 0.95 + 10;
    targetLookAt = new THREE.Vector3(z.cx, baseY + 0.5, z.cz);
    targetCamPos = new THREE.Vector3(z.cx + distScale * 0.65, baseY + distScale * 0.75, z.cz + distScale * 0.75);
    showToast(`鏡頭已帶至「${z.name}」`);
}

function renderFloorZonesList() {
    const listEl = document.getElementById('floor-zones-list');
    const badgeEl = document.getElementById('floor-ext-count-badge');
    if (!listEl || !badgeEl) return;

    if (currentFloorMode === 'ALL') {
        const total = (buildingState.floorZones || []).length;
        badgeEl.textContent = `全棟共 ${total} 區`;
        listEl.innerHTML = total === 0
            ? '<div class="text-[10px] text-slate-500 text-center py-1">全棟目前無額外擴充區域</div>'
            : (buildingState.floorZones || []).map(z => `
                <div onclick="focusFloorZone('${z.id}')" class="flex items-center justify-between gap-1 bg-slate-950/80 hover:bg-sky-950/70 px-2 py-1 rounded border border-slate-800 text-[10px] cursor-pointer transition" title="點擊把鏡頭帶到此區域">
                    <span class="text-emerald-300 font-bold shrink-0">[${escapeHtml(getFloorMeta(z.floor).shortName)}]</span>
                    <span class="text-slate-200 truncate flex-1">${escapeHtml(z.name)}</span>
                    <i class="fa-solid fa-crosshairs text-sky-400 shrink-0"></i>
                </div>
            `).join('');
        return;
    }

    const zones = getFloorZones(currentFloorMode);
    badgeEl.textContent = `本層 ${zones.length} 區`;

    if (zones.length === 0) {
        listEl.innerHTML = '<div class="text-[10px] text-slate-500 text-center py-1">點擊上方方向鍵新增區域</div>';
        return;
    }

    listEl.innerHTML = zones.map(z => `
        <div class="flex items-center justify-between gap-1 bg-slate-950/85 hover:bg-slate-900 px-1.5 py-1 rounded border border-slate-700/80 text-[10px]">
            <button type="button" onclick="focusFloorZone('${z.id}')" class="px-1.5 py-0.5 rounded bg-sky-950/90 hover:bg-sky-700 text-sky-300 hover:text-white border border-sky-700/60 shrink-0 transition" title="點擊把鏡頭帶到「${escapeHtml(z.name)}」">
                <i class="fa-solid fa-location-crosshairs"></i>
            </button>
            <input type="text" value="${escapeHtml(z.name)}" onchange="renameFloorZone('${z.id}', this.value)" class="bg-transparent text-slate-200 focus:bg-slate-900 focus:px-1 rounded focus:text-white focus:outline-none truncate flex-1 font-medium" title="輸入可獨立修改此區域名稱">
            <button type="button" onclick="removeFloorZone('${z.id}')" class="text-rose-400 hover:text-rose-300 px-1 shrink-0" title="刪除此區域">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');
}

// =========================================================================
// 1-C. 桌上型電腦使用者舉手回報問題與 IT 端接收中心
// =========================================================================
if (!Array.isArray(buildingState.supportTickets)) {
    buildingState.supportTickets = [];
}

function getActiveTicketForDevice(deviceId) {
    return (buildingState.supportTickets || []).find(t => t.deviceId === deviceId && t.status === 'open') || null;
}

function updatePcRaiseHandUI(item) {
    const box = document.getElementById('pc-raise-hand-box');
    if (!box) return;

    if (!item || item.category !== 'pc') {
        box.classList.add('hidden');
        return;
    }

    box.classList.remove('hidden');
    const activeTicket = getActiveTicketForDevice(item.id);
    const badge = document.getElementById('pc-hand-status-badge');

    if (activeTicket) {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/25 text-rose-200 border border-rose-500/50 animate-pulse';
        badge.textContent = `✋ 舉手中 (${activeTicket.userName})`;
        document.getElementById('hand-user-name').value = activeTicket.userName || '';
        document.getElementById('hand-user-ext').value = activeTicket.userExt || '';
        document.getElementById('hand-issue-point').value = activeTicket.issuePoint || '';
        document.getElementById('hand-issue-detail').value = activeTicket.issueDetail || '';
    } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-600';
        badge.textContent = '未舉手';
        document.getElementById('hand-issue-point').value = '';
        document.getElementById('hand-issue-detail').value = '';
    }
}

function submitPcRaiseHand(event) {
    event.preventDefault();
    const deviceId = document.getElementById('edit-id').value;
    const pcItem = buildingState.items.find(i => i.id === deviceId && i.category === 'pc');
    if (!pcItem) {
        showToast('請先選取一台桌上型電腦再進行舉手回報', 'warning');
        return;
    }

    const userName = document.getElementById('hand-user-name').value.trim();
    const userExt = document.getElementById('hand-user-ext').value.trim();
    const issuePoint = document.getElementById('hand-issue-point').value.trim();
    const issueDetail = document.getElementById('hand-issue-detail').value.trim();

    if (!userName || !issuePoint) return;

    // 若該桌電已有未結案舉手，更新為最新問題點
    const existing = getActiveTicketForDevice(deviceId);
    if (existing) {
        existing.userName = userName;
        existing.userExt = userExt;
        existing.issuePoint = issuePoint;
        existing.issueDetail = issueDetail;
        existing.updatedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    } else {
        buildingState.supportTickets.unshift({
            id: `tkt-${Date.now()}`,
            deviceId: pcItem.id,
            deviceName: pcItem.name,
            floor: pcItem.floor,
            zone: pcItem.zone || '',
            ip: pcItem.ip || '',
            userName,
            userExt,
            issuePoint,
            issueDetail,
            status: 'open',
            createdAt: new Date().toLocaleTimeString('zh-TW', { hour12: false })
        });
    }

    persistState();
    updateSupportBadgeAndModal();
    updatePcRaiseHandUI(pcItem);
    rebuildFullScene();
    selectItem(pcItem.id);
    showToast(`已送出舉手通知！IT 端已收到「${userName}」於 ${pcItem.name} 的問題：${issuePoint}`);
}

function resolvePcHandByDevice(deviceId) {
    let changed = false;
    (buildingState.supportTickets || []).forEach(t => {
        if (t.deviceId === deviceId && t.status === 'open') {
            t.status = 'resolved';
            t.resolvedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
            changed = true;
        }
    });
    if (!changed) return;
    persistState();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    const item = buildingState.items.find(i => i.id === deviceId);
    if (item && selectedItemId === deviceId) {
        selectItem(deviceId);
    }
    showToast('已放下該桌電舉手狀態並通知 IT 端已處理');
}

function resolveTicketById(ticketId) {
    const t = (buildingState.supportTickets || []).find(item => item.id === ticketId);
    if (!t) return;
    t.status = 'resolved';
    t.resolvedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    persistState();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    if (selectedItemId === t.deviceId) {
        const dev = buildingState.items.find(i => i.id === t.deviceId);
        if (dev) updatePcRaiseHandUI(dev);
    }
    showToast(`已標記「${t.userName}」的問題為已處理`);
}

function jumpToTicketDevice(ticketId) {
    const t = (buildingState.supportTickets || []).find(item => item.id === ticketId);
    if (!t) return;
    closeSupportTicketsModal();
    focusDeviceById(t.deviceId);
}

function openSupportTicketsModal() {
    renderSupportTicketsModal();
    document.getElementById('support-tickets-modal').classList.remove('hidden');
}

function closeSupportTicketsModal() {
    document.getElementById('support-tickets-modal').classList.add('hidden');
}

function updateSupportBadgeAndModal() {
    const openCount = (buildingState.supportTickets || []).filter(t => t.status === 'open').length;
    const badge = document.getElementById('it-ticket-count-badge');
    if (badge) badge.textContent = String(openCount);

    const modal = document.getElementById('support-tickets-modal');
    if (modal && !modal.classList.contains('hidden')) {
        renderSupportTicketsModal();
    }
}

function renderSupportTicketsModal() {
    const listEl = document.getElementById('support-tickets-list');
    if (!listEl) return;

    const tickets = buildingState.supportTickets || [];
    if (tickets.length === 0) {
        listEl.innerHTML = '<div class="p-6 text-center text-slate-400">目前尚無桌電使用者舉手回報紀錄</div>';
        return;
    }

    listEl.innerHTML = tickets.map(t => {
        const isOpen = t.status === 'open';
        const fShort = getFloorMeta(t.floor).shortName;
        return `
            <div class="p-3.5 rounded-xl border ${isOpen ? 'bg-rose-950/35 border-rose-500/60' : 'bg-slate-900/75 border-slate-700/80'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isOpen ? 'bg-rose-500 text-white' : 'bg-emerald-700 text-emerald-100'}">
                            ${isOpen ? '✋ 舉手中' : '✔ 已處理'}
                        </span>
                        <span class="font-bold text-white text-sm">問題點：${escapeHtml(t.issuePoint)}</span>
                        <span class="text-[11px] text-slate-400 font-mono">(${escapeHtml(t.createdAt)})</span>
                    </div>
                    <div class="text-slate-200">
                        <strong class="text-sky-300">使用者資訊：</strong>${escapeHtml(t.userName)}${t.userExt ? ` ｜ ${escapeHtml(t.userExt)}` : ''}
                        <span class="text-slate-500 mx-1">|</span>
                        <strong class="text-amber-300">機台位置：</strong>[${escapeHtml(fShort)}] ${escapeHtml(t.deviceName)}${t.zone ? ` (${escapeHtml(t.zone)})` : ''}${t.ip ? ` · IP: ${escapeHtml(t.ip)}` : ''}
                    </div>
                    ${t.issueDetail ? `<div class="text-slate-400 text-[11px]">說明：${escapeHtml(t.issueDetail)}</div>` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="jumpToTicketDevice('${t.id}')" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold transition flex items-center gap-1">
                        <i class="fa-solid fa-crosshairs"></i> 定位
                    </button>
                    ${isOpen ? `
                        <button type="button" onclick="resolveTicketById('${t.id}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition">
                            已處理
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// =========================================================================
// 2. Three.js 引擎與互動狀態變數
// =========================================================================
let scene, camera, renderer, controls;
let raycaster, mouse;

let floorsGroup = new THREE.Group();
let itemsGroup = new THREE.Group();
let cablesGroup = new THREE.Group();
let floorPlanesForRaycast = [];

let objectEntryMap = {};
let interactiveMeshes = [];
let animatedPackets = [];

let currentFloorMode = 'ALL';
let editorMode = 'select';
let placingCategory = null;
let ghostPreviewMesh = null;
let selectedItemId = null;
let connectSourceId = null;

let isDraggingItem = false;
let dragTargetId = null;
let dragOffset = new THREE.Vector3();

let showCables = true;
let showLabels = true;
let showWalls = true;

let targetCamPos = null;
let targetLookAt = null;
let activeSwitchModalId = null;

// =========================================================================
// 3. 初始化 Three.js 場景
// =========================================================================
function initThree() {
    if (isThreeInitialized) return;
    if (typeof THREE === 'undefined') {
        throw new Error('Three.js 載入失敗，請檢查網路連線');
    }

    const container = document.getElementById('canvas-container');

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.0045);

    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 500);
    camera.position.set(36, 38, 44);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    if (typeof THREE.OrbitControls !== 'undefined') {
        controls = new THREE.OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 14, 0);
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.maxPolarAngle = Math.PI / 2 - 0.02;
        controls.minDistance = 4;
        controls.maxDistance = 200;
    } else {
        controls = {
            target: new THREE.Vector3(0, 14, 0),
            enabled: true,
            update: function () { camera.lookAt(this.target); }
        };
    }

    setupLights();

    scene.add(floorsGroup);
    scene.add(itemsGroup);
    scene.add(cablesGroup);

    raycaster = new THREE.Raycaster();
    mouse = new THREE.Vector2();

    renderFloorNavigationUI();
    renderFloorZonesList();
    updateSupportBadgeAndModal();
    rebuildFullScene();

    window.addEventListener('resize', onWindowResize);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    isThreeInitialized = true;
    animate();
}

function setupLights() {
    const ambient = new THREE.AmbientLight(0x94a3b8, 0.78);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xf8fafc, 0.9);
    dirLight.position.set(28, 65, 25);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 180;
    const d = 50;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    const cyanLight = new THREE.PointLight(0x38bdf8, 0.75, 130);
    cyanLight.position.set(-14, 25, -10);
    scene.add(cyanLight);

    const indigoLight = new THREE.PointLight(0x818cf8, 0.55, 130);
    indigoLight.position.set(14, 15, 10);
    scene.add(indigoLight);
}

function getFloorBaseY(floorId) {
    if (currentFloorMode !== 'ALL') return 0;
    const cfg = getFloorMeta(floorId);
    return cfg ? cfg.yExploded : 0;
}

function isFloorVisible(floorId) {
    return currentFloorMode === 'ALL' || currentFloorMode === floorId;
}

// 動態渲染頂部樓層按鈕列與右側樓層下拉選單（支持自訂樓層命名）
function renderFloorNavigationUI() {
    const navBox = document.getElementById('floor-nav-buttons');
    if (navBox) {
        const ordered = [...buildingState.floors].reverse(); // 5F -> B1
        navBox.innerHTML = ordered.map(f => {
            const isActive = currentFloorMode === f.id;
            const activeCls = isActive ? 'bg-sky-600 text-white shadow' : (f.id === 'B1' ? 'text-amber-300 hover:bg-slate-800' : 'text-slate-300 hover:bg-slate-800');
            return `<button onclick="setFloorMode('${f.id}')" ondblclick="openFloorRenameModal()" id="floor-btn-${f.id}" title="${escapeHtml(f.name)} (雙擊可更改樓層命名)" class="floor-btn px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${activeCls}">${escapeHtml(f.shortName)}</button>`;
        }).join('');
    }

    const editFloorSel = document.getElementById('edit-floor');
    if (editFloorSel) {
        const prevVal = editFloorSel.value;
        editFloorSel.innerHTML = buildingState.floors.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');
        if (prevVal) editFloorSel.value = prevVal;
    }
}

// =========================================================================
// 4. 重建全棟樓層地板（含八方位擴充區域與可點擊標牌）、3D 設備/空間物件與網路連線
// =========================================================================
function rebuildFullScene() {
    clearThreeGroup(floorsGroup);
    clearThreeGroup(itemsGroup);
    clearThreeGroup(cablesGroup);
    document.getElementById('labels-container').innerHTML = '';

    floorPlanesForRaycast = [];
    zoneBannerMeshesForRaycast = [];
    objectEntryMap = {};
    interactiveMeshes = [];
    animatedPackets = [];

    buildFloorSlabs();

    buildingState.items.forEach(item => {
        if (!isFloorVisible(item.floor)) return;
        createItem3DObject(item);
    });

    buildAllConnections();

    if (selectedItemId && objectEntryMap[selectedItemId]) {
        objectEntryMap[selectedItemId].labelEl.classList.add('selected');
    }

    updateStatistics();
}

function clearThreeGroup(group) {
    while (group.children.length > 0) {
        group.remove(group.children[0]);
    }
}

function buildFloorSlabs() {
    const slabW = BASE_SLAB_W, slabD = BASE_SLAB_D;

    buildingState.floors.forEach(f => {
        if (!isFloorVisible(f.id)) return;
        const baseY = getFloorBaseY(f.id);

        // 1. 主樓層地板
        const slabGeo = new THREE.BoxGeometry(slabW, 0.35, slabD);
        const slabMat = new THREE.MeshStandardMaterial({
            color: 0x0f172a,
            roughness: 0.75,
            metalness: 0.25,
            transparent: currentFloorMode === 'ALL',
            opacity: currentFloorMode === 'ALL' ? 0.88 : 1.0
        });
        const slabMesh = new THREE.Mesh(slabGeo, slabMat);
        slabMesh.position.set(0, baseY - 0.18, 0);
        slabMesh.receiveShadow = true;
        floorsGroup.add(slabMesh);

        const hitPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(slabW, slabD),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitPlane.rotation.x = -Math.PI / 2;
        hitPlane.position.set(0, baseY + 0.01, 0);
        hitPlane.userData.floorId = f.id;
        hitPlane.userData.baseY = baseY;
        hitPlane.userData.zoneName = '';
        floorsGroup.add(hitPlane);
        floorPlanesForRaycast.push(hitPlane);

        const grid = new THREE.GridHelper(slabW, slabW, 0x1e293b, 0x151e30);
        grid.position.set(0, baseY + 0.01, 0);
        grid.scale.set(1, 1, slabD / slabW);
        floorsGroup.add(grid);

        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(slabW, 0.36, slabD));
        const edgeMat = new THREE.LineBasicMaterial({ color: f.color, transparent: true, opacity: 0.55 });
        const border = new THREE.LineSegments(edges, edgeMat);
        border.position.set(0, baseY - 0.18, 0);
        floorsGroup.add(border);

        const floorSign = createFloorBannerMesh(f.name, f.color);
        floorSign.position.set(-slabW / 2 - 0.3, baseY + 0.9, slabD / 2 - 2.5);
        floorSign.rotation.y = -Math.PI / 2;
        floorsGroup.add(floorSign);

        const riserGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(3.2, 0.05, 3.2));
        const riserMat = new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.75 });
        const riserBox = new THREE.LineSegments(riserGeo, riserMat);
        riserBox.position.set(-11, baseY + 0.03, -7);
        floorsGroup.add(riserBox);

        // 2. 渲染該樓層八方位（含斜對角）新增的擴充區域樓板
        const floorZones = getFloorZones(f.id);
        floorZones.forEach(z => {
            const isDiag = String(z.direction || '').includes('-');
            const borderHex = isDiag ? 0x2dd4bf : 0x10b981;

            const zSlabGeo = new THREE.BoxGeometry(z.w, 0.35, z.d);
            const zSlabMat = new THREE.MeshStandardMaterial({
                color: isDiag ? 0x09242b : 0x0b1d2e,
                roughness: 0.72,
                metalness: 0.28,
                transparent: currentFloorMode === 'ALL',
                opacity: currentFloorMode === 'ALL' ? 0.88 : 1.0
            });
            const zMesh = new THREE.Mesh(zSlabGeo, zSlabMat);
            zMesh.position.set(z.cx, baseY - 0.18, z.cz);
            zMesh.receiveShadow = true;
            floorsGroup.add(zMesh);

            const zHitPlane = new THREE.Mesh(
                new THREE.PlaneGeometry(z.w, z.d),
                new THREE.MeshBasicMaterial({ visible: false })
            );
            zHitPlane.rotation.x = -Math.PI / 2;
            zHitPlane.position.set(z.cx, baseY + 0.01, z.cz);
            zHitPlane.userData.floorId = f.id;
            zHitPlane.userData.baseY = baseY;
            zHitPlane.userData.zoneName = z.name;
            floorsGroup.add(zHitPlane);
            floorPlanesForRaycast.push(zHitPlane);

            const zGridSize = Math.max(z.w, z.d);
            const zGrid = new THREE.GridHelper(zGridSize, Math.round(zGridSize), 0x134e4a, 0x0f293a);
            zGrid.position.set(z.cx, baseY + 0.012, z.cz);
            zGrid.scale.set(z.w / zGridSize, 1, z.d / zGridSize);
            floorsGroup.add(zGrid);

            const zEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(z.w, 0.36, z.d));
            const zBorder = new THREE.LineSegments(zEdges, new THREE.LineBasicMaterial({ color: borderHex, transparent: true, opacity: 0.8 }));
            zBorder.position.set(z.cx, baseY - 0.18, z.cz);
            floorsGroup.add(zBorder);

            // 可點擊跳轉鏡頭的 3D 區域名稱立牌
            const zSign = createFloorBannerMesh(z.name, borderHex);
            zSign.scale.set(0.68, 0.68, 0.68);
            zSign.position.set(z.cx, baseY + 0.65, z.cz + z.d / 2 - 0.4);
            zSign.userData.zoneId = z.id;
            floorsGroup.add(zSign);
            zoneBannerMeshesForRaycast.push(zSign);
        });
    });

    if (currentFloorMode === 'ALL') {
        const minY = buildingState.floors[0].yExploded;
        const maxY = buildingState.floors[buildingState.floors.length - 1].yExploded + 3;
        const shaftH = maxY - minY;
        const shaftGeo = new THREE.BoxGeometry(3.0, shaftH, 3.0);
        const shaftMat = new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            transparent: true,
            opacity: 0.06,
            depthWrite: false
        });
        const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
        shaftMesh.position.set(-11, minY + shaftH / 2, -7);
        floorsGroup.add(shaftMesh);
    }
}

function createFloorBannerMesh(text, hexColor) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');

    const colorStr = '#' + hexColor.toString(16).padStart(6, '0');
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(6, 6, 628, 84);

    ctx.strokeStyle = colorStr;
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 628, 84);

    ctx.font = 'bold 28px "Inter", "Noto Sans TC", sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 320, 48);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
    return new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.1), mat);
}

// =========================================================================
// 5. 建立單一 3D 設備或空間模組模型
// =========================================================================
function createItem3DObject(item) {
    const baseY = getFloorBaseY(item.floor);
    const group = new THREE.Group();

    const localY = item.category === 'ap' ? 3.1 : 0;
    group.position.set(item.pos.x, baseY + localY, item.pos.z);
    group.rotation.y = THREE.MathUtils.degToRad(item.rotationY || 0);
    const s = item.scale || 1;
    group.scale.set(s, s, s);

    let statusLight = null;
    let anchorY = 1.8;
    let attachLocal = new THREE.Vector3(0, 0.5, 0);
    const activeTicket = item.category === 'pc' ? getActiveTicketForDevice(item.id) : null;

    switch (item.category) {
        case 'rack': {
            const w = 1.4, h = 3.0, d = 1.4;
            const body = new THREE.Mesh(
                new THREE.BoxGeometry(w, h, d),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 })
            );
            body.position.y = h / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            group.add(body);

            const glass = new THREE.Mesh(
                new THREE.BoxGeometry(0.06, h - 0.2, d - 0.2),
                new THREE.MeshPhysicalMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.3 })
            );
            glass.position.set(w / 2 + 0.02, h / 2, 0);
            group.add(glass);

            for (let i = 0; i < 5; i++) {
                const led = new THREE.Mesh(
                    new THREE.BoxGeometry(0.08, 0.07, d - 0.35),
                    new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x38bdf8 : 0x10b981 })
                );
                led.position.set(w / 2 + 0.01, 0.5 + i * 0.48, 0);
                group.add(led);
            }

            statusLight = createStatusSphere(0.24);
            statusLight.position.y = h + 0.25;
            group.add(statusLight);

            anchorY = h + 0.6;
            attachLocal.set(0, h - 0.25, 0);
            break;
        }

        case 'firewall': {
            const stand = new THREE.Mesh(
                new THREE.BoxGeometry(1.2, 1.1, 0.9),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
            );
            stand.position.y = 0.55;
            stand.castShadow = true;
            group.add(stand);

            const fwBox = new THREE.Mesh(
                new THREE.BoxGeometry(1.35, 0.34, 0.85),
                new THREE.MeshStandardMaterial({ color: 0xbe123c, metalness: 0.6, roughness: 0.25 })
            );
            fwBox.position.y = 1.26;
            fwBox.castShadow = true;
            group.add(fwBox);

            const ledBar = new THREE.Mesh(
                new THREE.BoxGeometry(1.12, 0.07, 0.88),
                new THREE.MeshBasicMaterial({ color: 0xfda4af })
            );
            ledBar.position.y = 1.26;
            group.add(ledBar);

            statusLight = createStatusSphere(0.2);
            statusLight.position.y = 1.65;
            group.add(statusLight);

            anchorY = 2.0;
            attachLocal.set(0, 1.26, 0);
            break;
        }

        case 'switch': {
            const stand = new THREE.Mesh(
                new THREE.BoxGeometry(1.0, 1.15, 0.8),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
            );
            stand.position.y = 0.58;
            stand.castShadow = true;
            group.add(stand);

            const swBox = new THREE.Mesh(
                new THREE.BoxGeometry(1.25, 0.28, 0.8),
                new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.6, roughness: 0.2 })
            );
            swBox.position.y = 1.28;
            swBox.castShadow = true;
            group.add(swBox);

            const ports = new THREE.Mesh(
                new THREE.BoxGeometry(1.08, 0.08, 0.83),
                new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
            );
            ports.position.y = 1.28;
            group.add(ports);

            statusLight = createStatusSphere(0.2);
            statusLight.position.y = 1.65;
            group.add(statusLight);

            anchorY = 2.0;
            attachLocal.set(0, 1.28, 0);
            break;
        }

        case 'ap': {
            const disc = new THREE.Mesh(
                new THREE.CylinderGeometry(0.5, 0.6, 0.16, 24),
                new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
            );
            disc.castShadow = true;
            group.add(disc);

            const ring = new THREE.Mesh(
                new THREE.TorusGeometry(0.3, 0.03, 12, 32),
                new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
            );
            ring.rotation.x = Math.PI / 2;
            ring.position.y = -0.08;
            group.add(ring);

            const coverage = new THREE.Mesh(
                new THREE.RingGeometry(0.7, 2.0, 32),
                new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.12, side: THREE.DoubleSide })
            );
            coverage.rotation.x = Math.PI / 2;
            coverage.position.y = -0.12;
            group.add(coverage);

            statusLight = createStatusSphere(0.16);
            statusLight.position.y = 0.22;
            group.add(statusLight);

            anchorY = 0.5;
            attachLocal.set(0, 0, 0);
            break;
        }

        case 'pc': {
            const desk = new THREE.Mesh(
                new THREE.BoxGeometry(1.9, 0.08, 1.1),
                new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
            );
            desk.position.y = 0.8;
            desk.castShadow = true;
            group.add(desk);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-0.85, -0.45], [0.85, -0.45], [-0.85, 0.45], [0.85, 0.45]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), legMat);
                leg.position.set(lx, 0.4, lz);
                group.add(leg);
            });

            const monitor = new THREE.Mesh(
                new THREE.BoxGeometry(0.85, 0.48, 0.05),
                new THREE.MeshStandardMaterial({ color: 0x0f172a })
            );
            monitor.position.set(0, 1.18, -0.15);
            group.add(monitor);

            const screen = new THREE.Mesh(
                new THREE.PlaneGeometry(0.78, 0.42),
                new THREE.MeshBasicMaterial({ color: activeTicket ? 0xf43f5e : 0x0284c7 })
            );
            screen.position.set(0, 1.18, -0.12);
            group.add(screen);

            const tower = new THREE.Mesh(
                new THREE.BoxGeometry(0.24, 0.46, 0.48),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5 })
            );
            tower.position.set(0.62, 1.07, -0.1);
            group.add(tower);

            statusLight = createStatusSphere(activeTicket ? 0.22 : 0.14);
            statusLight.position.set(0, 1.6, -0.15);
            group.add(statusLight);

            anchorY = 1.95;
            attachLocal.set(0, 0.75, -0.3);
            break;
        }

        case 'laptop': {
            const desk = new THREE.Mesh(
                new THREE.BoxGeometry(1.6, 0.08, 1.0),
                new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
            );
            desk.position.y = 0.8;
            desk.castShadow = true;
            group.add(desk);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-0.7, -0.4], [0.7, -0.4], [-0.7, 0.4], [0.7, 0.4]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), legMat);
                leg.position.set(lx, 0.4, lz);
                group.add(leg);
            });

            const base = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.03, 0.38), legMat);
            base.position.set(0, 0.85, 0);
            group.add(base);

            const lid = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 0.03), legMat);
            lid.position.set(0, 1.02, -0.18);
            lid.rotation.x = -0.22;
            group.add(lid);

            const screen = new THREE.Mesh(
                new THREE.PlaneGeometry(0.5, 0.3),
                new THREE.MeshBasicMaterial({ color: 0x10b981 })
            );
            screen.position.set(0, 1.02, -0.16);
            screen.rotation.x = -0.22;
            group.add(screen);

            statusLight = createStatusSphere(0.14);
            statusLight.position.set(0, 1.4, -0.15);
            group.add(statusLight);

            anchorY = 1.75;
            attachLocal.set(0, 0.9, 0);
            break;
        }

        case 'desk_cluster': {
            const topMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
            const deskTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.1, 2.4), topMat);
            deskTop.position.y = 0.78;
            deskTop.castShadow = true;
            deskTop.receiveShadow = true;
            group.add(deskTop);

            const divider = new THREE.Mesh(
                new THREE.BoxGeometry(4.1, 0.42, 0.08),
                new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
            );
            divider.position.y = 1.04;
            group.add(divider);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-1.9, -1.0], [1.9, -1.0], [-1.9, 1.0], [1.9, 1.0]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.78, 0.1), legMat);
                leg.position.set(lx, 0.39, lz);
                group.add(leg);
            });

            const chairMat = new THREE.MeshStandardMaterial({ color: 0x334155 });
            [[-1.1, -1.45], [1.1, -1.45], [-1.1, 1.45], [1.1, 1.45]].forEach(([cx, cz]) => {
                const chair = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.55), chairMat);
                chair.position.set(cx, 0.48, cz);
                group.add(chair);
            });

            anchorY = 1.5;
            break;
        }

        case 'meeting_room': {
            const rw = 6.2, rd = 4.6, rh = 2.4;
            const isUsed = Boolean(item.inUse);
            // 使用中亮綠燈 (0x10b981)，空閒時亮黃燈 (0xfbbf24)
            const lampHex = isUsed ? 0x10b981 : 0xfbbf24;

            const glassMat = new THREE.MeshPhysicalMaterial({
                color: isUsed ? 0x10b981 : 0x818cf8,
                transparent: true,
                opacity: 0.16,
                side: THREE.DoubleSide,
                depthWrite: false
            });

            const backWall = new THREE.Mesh(new THREE.BoxGeometry(rw, rh, 0.1), glassMat);
            backWall.position.set(0, rh / 2, -rd / 2);
            group.add(backWall);

            const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, rh, rd), glassMat);
            leftWall.position.set(-rw / 2, rh / 2, 0);
            group.add(leftWall);

            const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, rh, rd), glassMat);
            rightWall.position.set(rw / 2, rh / 2, 0);
            group.add(rightWall);

            const topEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(rw, rh, rd));
            const topBorder = new THREE.LineSegments(topEdges, new THREE.LineBasicMaterial({ color: lampHex, transparent: true, opacity: 0.85 }));
            topBorder.position.y = rh / 2;
            group.add(topBorder);

            const table = new THREE.Mesh(
                new THREE.BoxGeometry(3.6, 0.1, 1.4),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 })
            );
            table.position.set(0, 0.78, 0.2);
            table.castShadow = true;
            group.add(table);

            const tv = new THREE.Mesh(
                new THREE.BoxGeometry(2.0, 1.1, 0.08),
                new THREE.MeshBasicMaterial({ color: isUsed ? 0x10b981 : 0x0ea5e9 })
            );
            tv.position.set(0, 1.45, -rd / 2 + 0.12);
            group.add(tv);

            // 會議室上方狀態指示燈球 (綠燈=使用中 / 黃燈=空閒)
            statusLight = new THREE.Mesh(
                new THREE.SphereGeometry(0.28, 16, 16),
                new THREE.MeshBasicMaterial({ color: lampHex })
            );
            statusLight.position.set(0, rh + 0.25, 0);
            group.add(statusLight);

            anchorY = rh + 0.65;
            break;
        }

        case 'wall': {
            const ww = 5.0, wh = 2.4, wd = 0.14;
            const glass = new THREE.Mesh(
                new THREE.BoxGeometry(ww, wh, wd),
                new THREE.MeshPhysicalMaterial({
                    color: 0x38bdf8,
                    transparent: true,
                    opacity: 0.2,
                    side: THREE.DoubleSide,
                    depthWrite: false
                })
            );
            glass.position.y = wh / 2;
            group.add(glass);

            const frameMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6 });
            const topBar = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.08, 0.08, wd + 0.06), frameMat);
            topBar.position.y = wh;
            group.add(topBar);

            const botBar = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.08, 0.1, wd + 0.06), frameMat);
            botBar.position.y = 0.05;
            group.add(botBar);

            anchorY = wh + 0.3;
            break;
        }
    }

    if (item.kind === 'structure') {
        group.visible = showWalls;
    }

    if (statusLight && item.category !== 'meeting_room') {
        if (activeTicket) {
            statusLight.material.color.setHex(0xf43f5e);
        } else {
            updateBeaconColor(statusLight, item.status || 'online');
        }
    }

    group.traverse(child => {
        if (child.isMesh) {
            child.userData.itemId = item.id;
        }
    });

    itemsGroup.add(group);
    interactiveMeshes.push(group);

    const labelEl = document.createElement('div');
    if (item.category === 'meeting_room') {
        const isUsed = Boolean(item.inUse);
        labelEl.className = `device-label ${isUsed ? '' : 'maintenance'}`;
        labelEl.innerHTML = `<span class="status-dot ${isUsed ? 'status-online' : 'status-maintenance'}"></span><span>${escapeHtml(item.name)} (${isUsed ? '使用中' : '空閒'})</span>`;
    } else if (item.category === 'pc' && activeTicket) {
        labelEl.className = 'device-label offline';
        labelEl.innerHTML = `<i class="fa-solid fa-hand text-[10px] text-rose-300"></i><span>${escapeHtml(item.name)} · ${escapeHtml(activeTicket.userName)}: ${escapeHtml(activeTicket.issuePoint)}</span>`;
    } else if (item.kind === 'device') {
        labelEl.className = `device-label ${item.status === 'offline' ? 'offline' : item.status === 'maintenance' ? 'maintenance' : ''}`;
        labelEl.innerHTML = `<span class="status-dot status-${item.status || 'online'}"></span><span>${escapeHtml(item.name)}</span>`;
    } else {
        labelEl.className = 'device-label';
        labelEl.innerHTML = `<i class="fa-solid fa-cube text-[9px] text-indigo-300"></i><span>${escapeHtml(item.name)}</span>`;
    }
    document.getElementById('labels-container').appendChild(labelEl);

    const worldAttach = new THREE.Vector3(
        item.pos.x + attachLocal.x * s,
        baseY + localY + attachLocal.y * s,
        item.pos.z + attachLocal.z * s
    );

    objectEntryMap[item.id] = {
        item,
        group,
        statusLight,
        labelEl,
        anchorY: anchorY * s,
        worldAttach
    };
}

function createStatusSphere(r) {
    return new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
}

function updateBeaconColor(mesh, status) {
    if (!mesh) return;
    if (status === 'online') mesh.material.color.setHex(0x10b981);
    else if (status === 'maintenance') mesh.material.color.setHex(0xf59e0b);
    else mesh.material.color.setHex(0xef4444);
}

// =========================================================================
// 6. 建立 3D 網路連線 (含跨樓層垂直光纖骨幹)
// =========================================================================
function buildAllConnections() {
    cablesGroup.visible = showCables;

    buildingState.links.forEach(link => {
        const fromEntry = objectEntryMap[link.from];
        const toEntry = objectEntryMap[link.to];
        if (!fromEntry || !toEntry) return;

        const start = fromEntry.worldAttach.clone();
        const end = toEntry.worldAttach.clone();
        const isCrossFloor = fromEntry.item.floor !== toEntry.item.floor;

        let curvePoints = [];
        let colorHex = 0x38bdf8;
        let radius = 0.032;

        if (link.type === 'fiber') {
            colorHex = 0xfbbf24;
            radius = isCrossFloor ? 0.065 : 0.048;

            if (isCrossFloor) {
                const shaftX = -11, shaftZ = -7;
                curvePoints = [
                    start,
                    new THREE.Vector3(shaftX, start.y, shaftZ),
                    new THREE.Vector3(shaftX, end.y, shaftZ),
                    end
                ];
            } else {
                const bridgeY = Math.max(start.y, end.y) + 0.45;
                curvePoints = [
                    start,
                    new THREE.Vector3(start.x, bridgeY, start.z),
                    new THREE.Vector3(end.x, bridgeY, end.z),
                    end
                ];
            }
        } else if (link.type === 'cat6') {
            colorHex = 0x38bdf8;
            radius = 0.028;
            const baseFloorY = getFloorBaseY(fromEntry.item.floor) + 0.08;
            const midZ = (start.z + end.z) / 2;
            curvePoints = [
                start,
                new THREE.Vector3(start.x, baseFloorY, start.z),
                new THREE.Vector3(start.x, baseFloorY, midZ),
                new THREE.Vector3(end.x, baseFloorY, midZ),
                new THREE.Vector3(end.x, baseFloorY, end.z),
                end
            ];
        } else {
            colorHex = 0x10b981;
            radius = 0.022;
            const mid = start.clone().lerp(end, 0.5);
            mid.y += 0.7;
            curvePoints = [start, mid, end];
        }

        const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'catmullrom', 0.1);
        const tubeGeo = new THREE.TubeGeometry(curve, 36, radius, 8, false);
        const tubeMat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: link.type === 'wifi' ? 0.45 : 0.78
        });
        const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        cablesGroup.add(tubeMesh);

        const pktGeo = new THREE.SphereGeometry(radius * 2.1, 10, 10);
        const pktMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const pktMesh = new THREE.Mesh(pktGeo, pktMat);
        cablesGroup.add(pktMesh);

        animatedPackets.push({
            mesh: pktMesh,
            tubeMat,
            curve,
            progress: Math.random(),
            speed: link.type === 'fiber' ? 0.0065 : 0.0045,
            fromId: link.from,
            toId: link.to,
            defaultColor: colorHex
        });
    });
}

// =========================================================================
// 7. 樓層切換與視角控制
// =========================================================================
function setFloorMode(mode) {
    currentFloorMode = mode;
    cancelPlacingModule();

    const allBtn = document.getElementById('floor-btn-ALL');
    if (allBtn) {
        allBtn.classList.remove('bg-indigo-600', 'text-white', 'shadow');
        allBtn.classList.add('text-slate-300');
        if (mode === 'ALL') {
            allBtn.classList.remove('text-slate-300');
            allBtn.classList.add('bg-indigo-600', 'text-white', 'shadow');
        }
    }

    renderFloorNavigationUI();
    renderFloorZonesList();

    const badge = document.getElementById('active-floor-badge');
    const fMeta = getFloorMeta(mode);
    badge.textContent = mode === 'ALL' ? '全棟透視模式' : `編輯樓層：${fMeta.shortName}`;

    rebuildFullScene();

    if (mode === 'ALL') {
        targetCamPos = new THREE.Vector3(36, 38, 44);
        targetLookAt = new THREE.Vector3(0, 14, 0);
    } else {
        targetCamPos = new THREE.Vector3(18, 20, 22);
        targetLookAt = new THREE.Vector3(0, 0, 0);
    }
}

function setCameraView(type) {
    if (currentFloorMode === 'ALL') {
        if (type === 'top') {
            targetCamPos = new THREE.Vector3(0, 75, 0.1);
            targetLookAt = new THREE.Vector3(0, 14, 0);
        } else {
            targetCamPos = new THREE.Vector3(36, 38, 44);
            targetLookAt = new THREE.Vector3(0, 14, 0);
        }
    } else {
        if (type === 'top') {
            targetCamPos = new THREE.Vector3(0, 34, 0.1);
            targetLookAt = new THREE.Vector3(0, 0, 0);
        } else {
            targetCamPos = new THREE.Vector3(18, 20, 22);
            targetLookAt = new THREE.Vector3(0, 0, 0);
        }
    }
}

// =========================================================================
// 8. 模組工具箱：新增放置、拖曳移動、連線模式
// =========================================================================
function setEditorMode(mode) {
    editorMode = mode;
    cancelPlacingModule();
    cancelConnectSelection();

    const btnSel = document.getElementById('mode-btn-select');
    const btnCon = document.getElementById('mode-btn-connect');
    const conPanel = document.getElementById('connect-mode-panel');
    const toolboxSec = document.getElementById('toolbox-items-section');

    if (mode === 'select') {
        btnSel.className = 'py-1.5 px-2 rounded-md text-xs font-semibold bg-sky-600 text-white shadow transition flex items-center justify-center gap-1';
        btnCon.className = 'py-1.5 px-2 rounded-md text-xs font-medium text-slate-300 hover:text-white transition flex items-center justify-center gap-1';
        conPanel.classList.add('hidden');
        toolboxSec.classList.remove('hidden');
    } else {
        btnCon.className = 'py-1.5 px-2 rounded-md text-xs font-semibold bg-sky-600 text-white shadow transition flex items-center justify-center gap-1';
        btnSel.className = 'py-1.5 px-2 rounded-md text-xs font-medium text-slate-300 hover:text-white transition flex items-center justify-center gap-1';
        conPanel.classList.remove('hidden');
        toolboxSec.classList.add('hidden');
        showToast('已進入連線編輯模式：請依序點擊兩台設備建立連線');
    }
}

function startPlacingModule(category) {
    if (currentFloorMode === 'ALL') {
        showToast('請先在上方切換至單一樓層（例如 1F 或 3F），即可在地板上放置新模組！', 'warning');
        return;
    }

    placingCategory = category;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('ring-2', 'ring-sky-400', 'bg-sky-900/50'));
    const activeBtn = document.querySelector(`.tool-btn[data-tool="${category}"]`);
    if (activeBtn) activeBtn.classList.add('ring-2', 'ring-sky-400', 'bg-sky-900/50');

    document.getElementById('btn-cancel-place').classList.remove('hidden');

    if (ghostPreviewMesh) scene.remove(ghostPreviewMesh);
    const ghostGeo = new THREE.BoxGeometry(1.6, 1.2, 1.6);
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 });
    ghostPreviewMesh = new THREE.Mesh(ghostGeo, ghostMat);
    ghostPreviewMesh.position.set(0, 0.6, 0);
    scene.add(ghostPreviewMesh);

    showToast('請在 3D 地板上點擊想要放置的位置（按 ESC 取消）');
}

function cancelPlacingModule() {
    placingCategory = null;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('ring-2', 'ring-sky-400', 'bg-sky-900/50'));
    const cancelBtn = document.getElementById('btn-cancel-place');
    if (cancelBtn) cancelBtn.classList.add('hidden');
    if (ghostPreviewMesh) {
        scene.remove(ghostPreviewMesh);
        ghostPreviewMesh = null;
    }
}

function placeNewModuleAt(floorId, x, z, customZoneName = '') {
    const selectedPorts = Number(document.getElementById('default-switch-ports')?.value) || 24;
    const metaMap = {
        rack:         { kind: 'device', name: '新增機櫃 Rack',   deviceType: '42U 標準網路機櫃', ip: '10.3.10.99', vlan: 'VLAN 1' },
        firewall:     { kind: 'device', name: 'SonicWall 防火牆', deviceType: 'SonicWall 防火牆', ip: '10.3.0.253', vlan: 'VLAN 1' },
        switch:       { kind: 'device', name: `Hub 交換器 (${selectedPorts}埠)`, deviceType: `${selectedPorts}埠 Hub 交換器`, portCount: selectedPorts, ip: '10.3.10.88', vlan: 'VLAN 60' },
        ap:           { kind: 'device', name: '新增 AP 分享器',  deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.88', vlan: 'VLAN 60' },
        pc:           { kind: 'device', name: '新增桌上型電腦',  deviceType: '辦公工作站桌電',    ip: '10.3.60.88', vlan: 'VLAN 60' },
        laptop:       { kind: 'device', name: '新增筆記型電腦',  deviceType: '行動辦公筆電',     ip: '10.3.60.99', vlan: 'VLAN 60' },
        desk_cluster: { kind: 'structure', name: '四人辦公桌組', notes: '標準四人工作站模組' },
        meeting_room: { kind: 'structure', name: '新設會議室',   inUse: false, notes: '玻璃隔間會議室模組（支援線上預約與綠燈/黃燈狀態）' },
        wall:         { kind: 'structure', name: '玻璃隔間牆',   notes: '辦公室空間分隔牆' }
    };

    const info = metaMap[placingCategory];
    if (!info) return;

    const newId = `item-${Date.now()}`;
    const snappedX = Math.round(x * 2) / 2;
    const snappedZ = Math.round(z * 2) / 2;
    const fMeta = getFloorMeta(floorId);

    const newItem = {
        id: newId,
        kind: info.kind,
        category: placingCategory,
        floor: floorId,
        name: `${fMeta.shortName}-${info.name}`,
        assetId: `AST-${floorId}-${Math.floor(100 + Math.random() * 900)}`,
        zone: customZoneName || `${fMeta.shortName} 自訂配置區`,
        deviceType: info.deviceType || '',
        portCount: info.portCount || undefined,
        inUse: info.inUse !== undefined ? info.inUse : undefined,
        ip: info.ip || '',
        mac: info.kind === 'device' ? generateRandomMac() : '',
        vlan: info.vlan || '',
        uplink: '待指定上行連接埠',
        owner: '資訊部',
        status: 'online',
        pos: { x: snappedX, z: snappedZ },
        rotationY: 0,
        scale: 1,
        notes: info.notes || '透過平面編輯器新增'
    };

    ensureSwitchPorts(newItem);

    buildingState.items.push(newItem);
    persistState();
    cancelPlacingModule();
    rebuildFullScene();
    selectItem(newId);
    showToast(`已成功放置「${newItem.name}」，可拖曳微調或於右側編輯明細`);
}

function generateRandomMac() {
    const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0').toUpperCase();
    return `00:1B:${hex()}:${hex()}:${hex()}:${hex()}`;
}

function handleConnectModeClick(itemId) {
    const entry = objectEntryMap[itemId];
    if (!entry || entry.item.kind !== 'device') {
        showToast('連線模式僅能選擇「網路或終端設備」，空間家具無法連線', 'warning');
        return;
    }

    const hintEl = document.getElementById('connect-step-hint');

    if (!connectSourceId) {
        connectSourceId = itemId;
        entry.labelEl.classList.add('selected');
        hintEl.innerHTML = `起點已選：<strong class="text-sky-300">${escapeHtml(entry.item.name)}</strong><br>2. 請點擊<strong>第二台目標設備</strong>完成連線。`;
    } else if (connectSourceId === itemId) {
        cancelConnectSelection();
    } else {
        const linkType = document.getElementById('new-link-type').value;
        const exists = buildingState.links.some(l =>
            (l.from === connectSourceId && l.to === itemId) || (l.from === itemId && l.to === connectSourceId)
        );

        if (exists) {
            showToast('這兩台設備之間已經存在網路連線了', 'warning');
        } else {
            buildingState.links.push({
                id: `lnk-${Date.now()}`,
                from: connectSourceId,
                to: itemId,
                type: linkType
            });
            persistState();
            rebuildFullScene();
            showToast(`已建立網路連線：${objectEntryMap[connectSourceId].item.name} ↔ ${entry.item.name}`);
        }
        cancelConnectSelection();
    }
}

function cancelConnectSelection() {
    connectSourceId = null;
    Object.values(objectEntryMap).forEach(e => e.labelEl.classList.remove('selected'));
    const hintEl = document.getElementById('connect-step-hint');
    if (hintEl) {
        hintEl.innerHTML = '1. 請在 3D 畫面點擊<strong>第一台設備</strong>作為起點。';
    }
}

// =========================================================================
// 9. 滑鼠/觸控 3D 射線互動 (放置、拖曳移動、點擊選取物件或區域標牌跳轉)
// =========================================================================
let pointerDownScreen = { x: 0, y: 0 };

function updateMouseNDC(event) {
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
}

function onPointerDown(event) {
    if (event.button !== 0) return;
    pointerDownScreen = { x: event.clientX, y: event.clientY };
    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);

    if (placingCategory) {
        const floorHits = raycaster.intersectObjects(floorPlanesForRaycast);
        if (floorHits.length > 0) {
            const hit = floorHits[0];
            placeNewModuleAt(hit.object.userData.floorId, hit.point.x, hit.point.z, hit.object.userData.zoneName || '');
        }
        return;
    }

    if (editorMode === 'select') {
        const itemHits = raycaster.intersectObjects(interactiveMeshes, true);
        if (itemHits.length > 0) {
            const hitItemId = itemHits[0].object.userData.itemId;
            if (hitItemId && hitItemId === selectedItemId) {
                const entry = objectEntryMap[hitItemId];
                const floorPlanes = floorPlanesForRaycast.filter(p => p.userData.floorId === entry.item.floor);
                if (floorPlanes.length > 0) {
                    const planeHits = raycaster.intersectObjects(floorPlanes);
                    if (planeHits.length > 0) {
                        isDraggingItem = true;
                        dragTargetId = hitItemId;
                        dragOffset.set(
                            entry.item.pos.x - planeHits[0].point.x,
                            0,
                            entry.item.pos.z - planeHits[0].point.z
                        );
                        controls.enabled = false;
                        renderer.domElement.style.cursor = 'move';
                    }
                }
            }
        }
    }
}

function onPointerMove(event) {
    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);

    if (placingCategory && ghostPreviewMesh) {
        const floorHits = raycaster.intersectObjects(floorPlanesForRaycast);
        if (floorHits.length > 0) {
            const pt = floorHits[0].point;
            ghostPreviewMesh.position.set(Math.round(pt.x * 2) / 2, 0.6, Math.round(pt.z * 2) / 2);
        }
        return;
    }

    if (isDraggingItem && dragTargetId) {
        const entry = objectEntryMap[dragTargetId];
        const floorPlanes = floorPlanesForRaycast.filter(p => p.userData.floorId === entry.item.floor);
        if (floorPlanes.length > 0) {
            const hits = raycaster.intersectObjects(floorPlanes);
            if (hits.length > 0) {
                const bounds = getFloorWalkableBounds(entry.item.floor);
                const rawX = hits[0].point.x + dragOffset.x;
                const rawZ = hits[0].point.z + dragOffset.z;
                const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, Math.round(rawX * 2) / 2));
                const clampedZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, Math.round(rawZ * 2) / 2));

                entry.item.pos.x = clampedX;
                entry.item.pos.z = clampedZ;

                if (hits[0].object.userData.zoneName) {
                    entry.item.zone = hits[0].object.userData.zoneName;
                }

                const baseY = getFloorBaseY(entry.item.floor);
                const localY = entry.item.category === 'ap' ? 3.1 : 0;
                entry.group.position.set(clampedX, baseY + localY, clampedZ);
            }
        }
        return;
    }

    if (event.target === renderer.domElement) {
        const hits = raycaster.intersectObjects(interactiveMeshes, true);
        const bannerHits = raycaster.intersectObjects(zoneBannerMeshesForRaycast, false);
        renderer.domElement.style.cursor = (hits.length > 0 || bannerHits.length > 0) ? 'pointer' : 'grab';
    }
}

function onPointerUp(event) {
    if (isDraggingItem) {
        isDraggingItem = false;
        dragTargetId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        persistState();
        rebuildFullScene();
        if (selectedItemId) selectItem(selectedItemId);
        return;
    }

    const dist = Math.hypot(event.clientX - pointerDownScreen.x, event.clientY - pointerDownScreen.y);
    if (dist > 6) return;
    if (event.target !== renderer.domElement) return;

    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, true);

    if (hits.length > 0) {
        const clickedId = hits[0].object.userData.itemId;
        if (!clickedId) return;

        if (editorMode === 'connect') {
            handleConnectModeClick(clickedId);
        } else {
            selectItem(clickedId);
            const clickedItem = buildingState.items.find(i => i.id === clickedId);
            if (clickedItem && clickedItem.category === 'switch') {
                openSwitchPortModal(clickedId);
            }
        }
        return;
    }

    // 點擊 3D 擴充區域名稱立牌時，把鏡頭帶到該區域
    const bannerHits = raycaster.intersectObjects(zoneBannerMeshesForRaycast, false);
    if (bannerHits.length > 0) {
        const zId = bannerHits[0].object.userData.zoneId;
        if (zId) focusFloorZone(zId);
    }
}

function onKeyDown(event) {
    if (event.key === 'Escape') {
        cancelPlacingModule();
        cancelConnectSelection();
        closeSwitchPortModal();
        closeFloorRenameModal();
        closeMeetingModal();
        closeSupportTicketsModal();
    }
}

// =========================================================================
// 10. 右側詳細資料 CRUD 編輯器
// =========================================================================
function selectItem(id) {
    selectedItemId = id;
    const entry = objectEntryMap[id];
    if (!entry) return;

    const item = entry.item;

    Object.keys(objectEntryMap).forEach(k => {
        objectEntryMap[k].labelEl.classList.toggle('selected', k === id);
    });

    document.getElementById('edit-id').value = item.id;
    document.getElementById('edit-name').value = item.name || '';
    document.getElementById('edit-assetId').value = item.assetId || '';
    document.getElementById('edit-floor').value = item.floor || '1F';
    document.getElementById('edit-zone').value = item.zone || '';
    document.getElementById('edit-notes').value = item.notes || '';

    const netGroup = document.getElementById('network-fields-group');
    const switchTrigger = document.getElementById('switch-port-panel-trigger');
    const mrControlBox = document.getElementById('meeting-room-control-box');
    const headerIcon = document.getElementById('detail-header-icon');
    const headerTitle = document.getElementById('detail-header-title');

    // 桌電舉手回報區
    updatePcRaiseHandUI(item);

    // 會議室專屬燈號與預約控制區
    if (item.category === 'meeting_room') {
        mrControlBox.classList.remove('hidden');
        updateMeetingRoomDetailBadge(item);
    } else {
        mrControlBox.classList.add('hidden');
    }

    if (item.kind === 'device') {
        netGroup.classList.remove('hidden');
        headerIcon.className = 'fa-solid fa-server';
        headerTitle.textContent = '網路/終端設備資料';

        if (item.category === 'switch') {
            ensureSwitchPorts(item);
            switchTrigger.classList.remove('hidden');
            document.getElementById('edit-portCount').value = String(item.portCount || 24);
        } else {
            switchTrigger.classList.add('hidden');
        }

        document.getElementById('edit-status').value = item.status || 'online';
        document.getElementById('edit-deviceType').value = item.deviceType || '';
        document.getElementById('edit-ip').value = item.ip || '';
        document.getElementById('edit-vlan').value = item.vlan || '';
        document.getElementById('edit-mac').value = item.mac || '';
        document.getElementById('edit-uplink').value = item.uplink || '';
        document.getElementById('edit-owner').value = item.owner || '';

        renderDeviceConnectionsList(item.id);
    } else {
        netGroup.classList.add('hidden');
        switchTrigger.classList.add('hidden');
        headerIcon.className = item.category === 'meeting_room' ? 'fa-solid fa-users-rectangle' : 'fa-solid fa-vector-square';
        headerTitle.textContent = item.category === 'meeting_room' ? '會議室模組與狀態' : '空間隔間與家具模組';
    }

    const panel = document.getElementById('device-detail-panel');
    panel.classList.remove('translate-x-[120%]', 'opacity-0');
}

function updateMeetingRoomDetailBadge(item) {
    const badge = document.getElementById('mr-detail-status-badge');
    if (!badge) return;
    if (item.inUse) {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
        badge.textContent = '🟢 使用中 (綠燈)';
    } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40';
        badge.textContent = '🟡 空閒中 (黃燈)';
    }
}

// =========================================================================
// 10-B. 交換器 / Hub 機櫃外貼面板圖 (12 / 24 / 48 孔位視圖與編輯)
// =========================================================================
function openSwitchPortModal(itemId) {
    const item = buildingState.items.find(i => i.id === itemId);
    if (!item || item.category !== 'switch') return;

    ensureSwitchPorts(item);
    activeSwitchModalId = itemId;

    const fMeta = getFloorMeta(item.floor);
    document.getElementById('sw-modal-title').textContent = `${item.name} (${item.portCount}埠) - 機櫃外貼 VLAN 與設備配置表`;
    document.getElementById('sw-modal-subtitle').textContent = `所屬樓層：${fMeta.name} ｜ 位置：${item.zone || '弱電管道間'} ｜ 管理 IP：${item.ip || '未設定'}`;
    document.getElementById('sw-modal-port-select').value = String(item.portCount);

    renderSwitchPortModalContent(item);
    document.getElementById('switch-port-modal').classList.remove('hidden');
}

function closeSwitchPortModal() {
    document.getElementById('switch-port-modal').classList.add('hidden');
    activeSwitchModalId = null;
}

function changeSwitchPortCount(newCountStr) {
    const targetId = activeSwitchModalId || selectedItemId;
    const item = buildingState.items.find(i => i.id === targetId);
    if (!item || item.category !== 'switch') return;

    const newCount = Number(newCountStr) || 24;
    item.portCount = newCount;
    item.deviceType = `${newCount}埠 Hub 交換器`;
    ensureSwitchPorts(item);

    persistState();
    rebuildFullScene();

    if (selectedItemId === item.id) {
        document.getElementById('edit-portCount').value = String(newCount);
        document.getElementById('edit-deviceType').value = item.deviceType;
    }
    if (activeSwitchModalId === item.id) {
        document.getElementById('sw-modal-title').textContent = `${item.name} (${item.portCount}埠) - 機櫃外貼 VLAN 與設備配置表`;
        document.getElementById('sw-modal-port-select').value = String(newCount);
        renderSwitchPortModalContent(item);
    }
    showToast(`已切換為 ${newCount} 孔位配置`);
}

function renderSwitchPortModalContent(item) {
    const ports = item.ports || [];
    const cols = ports.length / 2;

    const topRowPorts = [];
    const bottomRowPorts = [];
    for (let c = 0; c < cols; c++) {
        topRowPorts.push(ports[c * 2]);
        bottomRowPorts.push(ports[c * 2 + 1]);
    }

    const renderPortCell = (pObj, isTop) => {
        const preset = VLAN_PRESETS[pObj.vlan] || VLAN_PRESETS['VLAN 1'];
        const isSfp = pObj.port >= ports.length - 1;
        const numPill = `<div class="bg-slate-900 text-white text-[10px] font-bold rounded-full py-0.5 text-center">${pObj.port}</div>`;
        const jackVisual = isSfp
            ? `<div class="px-1 py-0.5 bg-slate-800 text-white text-[8px] font-bold rounded border border-slate-600 mt-auto">SFP+</div>`
            : `<div class="w-4 h-3 bg-slate-900 rounded-t-sm border border-slate-700 mt-auto"></div>`;

        const jackBox = `
            <div onclick="scrollToPortRow(${pObj.port})" title="孔位 ${pObj.port}: ${pObj.target} (${pObj.ip})" class="rj45-port-box cursor-pointer rounded border border-slate-800 ${preset.bgClass} p-1 flex flex-col items-center justify-between h-14 relative">
                ${pObj.isStar ? '<span class="absolute -top-1.5 -right-1 text-amber-500 drop-shadow text-xs">★</span>' : ''}
                <div class="text-[9px] font-extrabold leading-none tracking-tighter text-center">${pObj.vlan.replace('VLAN ', 'VLAN<br>')}</div>
                ${jackVisual}
            </div>
        `;
        return `<div class="flex flex-col gap-1 min-w-[38px]">${isTop ? numPill + jackBox : jackBox + numPill}</div>`;
    };

    const visualHtml = `
        <div class="grid gap-1.5" style="grid-template-columns: repeat(${cols}, minmax(36px, 1fr));">
            ${topRowPorts.map(p => renderPortCell(p, true)).join('')}
            ${bottomRowPorts.map(p => renderPortCell(p, false)).join('')}
        </div>
    `;
    document.getElementById('sw-visual-panel-grid').innerHTML = visualHtml;

    const vlanOptions = Object.keys(VLAN_PRESETS);
    const tbodyHtml = ports.map(pObj => {
        const preset = VLAN_PRESETS[pObj.vlan] || VLAN_PRESETS['VLAN 1'];
        const selectOpts = vlanOptions.map(v => `<option value="${v}" ${pObj.vlan === v ? 'selected' : ''}>${v}</option>`).join('');
        return `
            <tr id="sw-port-row-${pObj.port}" class="hover:bg-slate-100/80 transition">
                <td class="py-1.5 px-2 text-center font-bold text-slate-700 border-r border-slate-300 bg-slate-50">${pObj.port}</td>
                <td class="p-1 border-r border-slate-300">
                    <select onchange="updateSwitchPortField(${pObj.port}, 'vlan', this.value)" class="w-full py-1 px-2 rounded font-bold text-xs border border-slate-400 cursor-pointer ${preset.bgClass}">
                        ${selectOpts}
                    </select>
                </td>
                <td class="p-1 border-r border-slate-300">
                    <input type="text" value="${escapeHtml(pObj.target)}" onchange="updateSwitchPortField(${pObj.port}, 'target', this.value)" placeholder="輸入連接設備或目的備註..." class="w-full py-1 px-2 bg-transparent focus:bg-white rounded border border-transparent focus:border-sky-500 text-slate-800 font-medium focus:outline-none">
                </td>
                <td class="p-1 border-r border-slate-300">
                    <input type="text" value="${escapeHtml(pObj.ip)}" onchange="updateSwitchPortField(${pObj.port}, 'ip', this.value)" placeholder="10.3.x.x" class="w-full py-1 px-2 bg-transparent focus:bg-white rounded border border-transparent focus:border-sky-500 font-mono text-slate-700 focus:outline-none">
                </td>
                <td class="p-1 text-center">
                    <button type="button" onclick="toggleSwitchPortStar(${pObj.port})" class="text-base leading-none ${pObj.isStar ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'} transition" title="標記重點埠位">
                        ★
                    </button>
                </td>
            </tr>
        `;
    }).join('');
    document.getElementById('sw-ports-table-body').innerHTML = tbodyHtml;
}

function updateSwitchPortField(portNum, field, value) {
    if (!activeSwitchModalId) return;
    const item = buildingState.items.find(i => i.id === activeSwitchModalId);
    if (!item || !item.ports) return;

    const targetPort = item.ports.find(p => p.port === portNum);
    if (!targetPort) return;

    targetPort[field] = value;
    persistState();

    if (field === 'vlan') {
        renderSwitchPortModalContent(item);
    }
}

function toggleSwitchPortStar(portNum) {
    if (!activeSwitchModalId) return;
    const item = buildingState.items.find(i => i.id === activeSwitchModalId);
    if (!item || !item.ports) return;

    const targetPort = item.ports.find(p => p.port === portNum);
    if (!targetPort) return;

    targetPort.isStar = !targetPort.isStar;
    persistState();
    renderSwitchPortModalContent(item);
}

function scrollToPortRow(portNum) {
    const row = document.getElementById(`sw-port-row-${portNum}`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelectorAll('.port-row-highlight').forEach(el => el.classList.remove('port-row-highlight'));
    row.classList.add('port-row-highlight');
    setTimeout(() => row.classList.remove('port-row-highlight'), 2000);
}

// =========================================================================
// 10-C. 樓層命名自訂設定視窗邏輯
// =========================================================================
function openFloorRenameModal() {
    const container = document.getElementById('floor-rename-inputs-list');
    container.innerHTML = buildingState.floors.map((f, idx) => `
        <div class="bg-slate-900/90 border border-slate-700 rounded-xl p-3 grid grid-cols-12 gap-2 items-center text-xs">
            <div class="col-span-2 font-bold text-sky-400">樓層 ${idx + 1}</div>
            <div class="col-span-4">
                <label class="text-[10px] text-slate-400 block mb-0.5">按鈕簡稱</label>
                <input type="text" data-fl-idx="${idx}" data-fl-field="shortName" value="${escapeHtml(f.shortName)}" class="form-input font-semibold">
            </div>
            <div class="col-span-6">
                <label class="text-[10px] text-slate-400 block mb-0.5">完整名稱 / 部門配置說明</label>
                <input type="text" data-fl-idx="${idx}" data-fl-field="name" value="${escapeHtml(f.name)}" class="form-input">
            </div>
        </div>
    `).join('');
    document.getElementById('floor-rename-modal').classList.remove('hidden');
}

function closeFloorRenameModal() {
    document.getElementById('floor-rename-modal').classList.add('hidden');
}

function saveFloorNames() {
    document.querySelectorAll('#floor-rename-inputs-list input').forEach(inp => {
        const idx = Number(inp.dataset.flIdx);
        const field = inp.dataset.flField;
        const val = inp.value.trim();
        if (val && buildingState.floors[idx]) {
            buildingState.floors[idx][field] = val;
        }
    });
    persistState();
    renderFloorNavigationUI();
    renderFloorZonesList();
    const badge = document.getElementById('active-floor-badge');
    if (badge && currentFloorMode !== 'ALL') {
        badge.textContent = `編輯樓層：${getFloorMeta(currentFloorMode).shortName}`;
    }
    rebuildFullScene();
    closeFloorRenameModal();
    showToast('已更新樓層命名設定');
}

// =========================================================================
// 10-D. 會議室線上開放預約登記系統邏輯 (使用中綠燈 / 結束會議改回黃燈)
// =========================================================================
function toggleMeetingRoomUsage(roomId, isInUse) {
    const room = buildingState.items.find(i => i.id === roomId && i.category === 'meeting_room');
    if (!room) return;
    room.inUse = Boolean(isInUse);

    if (!room.inUse) {
        buildingState.bookings.forEach(b => {
            if (b.roomId === roomId) b.active = false;
        });
    }

    persistState();
    rebuildFullScene();

    if (selectedItemId === roomId) {
        updateMeetingRoomDetailBadge(room);
    }
    if (!document.getElementById('meeting-booking-modal').classList.contains('hidden')) {
        renderMeetingModalContent();
    }
    showToast(room.inUse ? `「${room.name}」已切換為使用中 (🟢 綠燈)` : `「${room.name}」已結束會議並改回空閒 (🟡 黃燈)`);
}

function openMeetingModal(preselectRoomId) {
    renderMeetingModalContent(preselectRoomId);
    document.getElementById('meeting-booking-modal').classList.remove('hidden');
}

function closeMeetingModal() {
    document.getElementById('meeting-booking-modal').classList.add('hidden');
}

function renderMeetingModalContent(preselectRoomId) {
    const rooms = buildingState.items.filter(i => i.category === 'meeting_room');
    const selectEl = document.getElementById('bk-room-select');
    const cardsEl = document.getElementById('meeting-rooms-status-grid');
    const tbodyEl = document.getElementById('bk-records-tbody');

    selectEl.innerHTML = rooms.map(r => {
        const fMeta = getFloorMeta(r.floor);
        return `<option value="${r.id}">${escapeHtml(fMeta.shortName)} - ${escapeHtml(r.name)}</option>`;
    }).join('');
    if (preselectRoomId) selectEl.value = preselectRoomId;

    cardsEl.innerHTML = rooms.map(r => {
        const fMeta = getFloorMeta(r.floor);
        const activeBk = buildingState.bookings.find(b => b.roomId === r.id && b.active);
        const isUsed = Boolean(r.inUse);
        return `
            <div class="bg-slate-900/90 border ${isUsed ? 'border-emerald-500/70' : 'border-amber-500/45'} rounded-xl p-3 flex flex-col justify-between gap-2 text-xs">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <span class="text-[10px] text-slate-400">${escapeHtml(fMeta.shortName)}</span>
                        <div class="font-bold text-white text-sm">${escapeHtml(r.name)}</div>
                        <div class="text-[11px] text-slate-300 mt-0.5">${activeBk ? `進行中：${escapeHtml(activeBk.topic)} (${escapeHtml(activeBk.startTime)}~${escapeHtml(activeBk.endTime)})` : '目前無進行中會議'}</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${isUsed ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}">
                        ${isUsed ? '🟢 使用中' : '🟡 空閒中'}
                    </span>
                </div>
                <div class="flex gap-1.5 pt-1">
                    <button type="button" onclick="toggleMeetingRoomUsage('${r.id}', true)" class="flex-1 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition">開始使用 (綠燈)</button>
                    <button type="button" onclick="toggleMeetingRoomUsage('${r.id}', false)" class="flex-1 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold transition">結束會議 (黃燈)</button>
                </div>
            </div>
        `;
    }).join('');

    if (buildingState.bookings.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">尚無線上預約登記紀錄</td></tr>`;
    } else {
        tbodyEl.innerHTML = buildingState.bookings.map(b => {
            const room = buildingState.items.find(i => i.id === b.roomId);
            const roomLabel = room ? `${getFloorMeta(room.floor).shortName} ${room.name}` : '已移除會議室';
            return `
                <tr class="hover:bg-slate-800/60">
                    <td class="py-2 px-3 font-semibold text-white">${escapeHtml(roomLabel)}</td>
                    <td class="py-2 px-3 font-mono text-sky-300">${escapeHtml(b.startTime)} - ${escapeHtml(b.endTime)}</td>
                    <td class="py-2 px-3 text-slate-200">${escapeHtml(b.topic)}</td>
                    <td class="py-2 px-3 text-slate-300">${escapeHtml(b.applicant)}</td>
                    <td class="py-2 px-3">
                        ${b.active
                            ? '<span class="text-emerald-400 font-bold">🟢 進行中</span>'
                            : '<span class="text-amber-300">🟡 已結束</span>'}
                    </td>
                    <td class="py-2 px-3 text-right space-x-1">
                        ${b.active
                            ? `<button type="button" onclick="endBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white">結束(改黃燈)</button>`
                            : `<button type="button" onclick="activateBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white">使用(亮綠燈)</button>`}
                        <button type="button" onclick="deleteBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-rose-900/80 hover:bg-rose-700 text-rose-200">刪除</button>
                    </td>
                </tr>
            `;
        }).join('');
    }
}

function submitMeetingBooking(event) {
    event.preventDefault();
    const roomId = document.getElementById('bk-room-select').value;
    const topic = document.getElementById('bk-topic').value.trim();
    const applicant = document.getElementById('bk-applicant').value.trim();
    const startTime = document.getElementById('bk-start-time').value;
    const endTime = document.getElementById('bk-end-time').value;
    const startNow = document.getElementById('bk-start-immediately').checked;

    if (!roomId || !topic || !applicant) return;

    if (startNow) {
        buildingState.bookings.forEach(b => {
            if (b.roomId === roomId) b.active = false;
        });
    }

    buildingState.bookings.unshift({
        id: `bk-${Date.now()}`,
        roomId,
        topic,
        applicant,
        startTime,
        endTime,
        active: startNow
    });

    if (startNow) {
        toggleMeetingRoomUsage(roomId, true);
    } else {
        persistState();
        renderMeetingModalContent(roomId);
        showToast('已新增會議室預約登記');
    }

    event.target.reset();
    document.getElementById('bk-room-select').value = roomId;
    document.getElementById('bk-start-immediately').checked = true;
}

function endBookingRecord(bookingId) {
    const bk = buildingState.bookings.find(b => b.id === bookingId);
    if (!bk) return;
    bk.active = false;
    toggleMeetingRoomUsage(bk.roomId, false);
}

function activateBookingRecord(bookingId) {
    const bk = buildingState.bookings.find(b => b.id === bookingId);
    if (!bk) return;
    buildingState.bookings.forEach(b => {
        if (b.roomId === bk.roomId) b.active = false;
    });
    bk.active = true;
    toggleMeetingRoomUsage(bk.roomId, true);
}

function deleteBookingRecord(bookingId) {
    buildingState.bookings = buildingState.bookings.filter(b => b.id !== bookingId);
    persistState();
    renderMeetingModalContent();
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function renderDeviceConnectionsList(itemId) {
    const container = document.getElementById('edit-connections-list');
    const relatedLinks = buildingState.links.filter(l => l.from === itemId || l.to === itemId);

    if (relatedLinks.length === 0) {
        container.innerHTML = '<span class="text-slate-500">尚無連接線（可切換左側「連線編輯」新增）</span>';
        return;
    }

    container.innerHTML = relatedLinks.map(l => {
        const peerId = l.from === itemId ? l.to : l.from;
        const peerItem = buildingState.items.find(i => i.id === peerId);
        const peerName = peerItem ? `[${getFloorMeta(peerItem.floor).shortName}] ${peerItem.name}` : peerId;
        const typeBadge = l.type === 'fiber' ? '光纖' : l.type === 'cat6' ? 'Cat6' : 'Wi-Fi';
        return `
            <div class="flex items-center justify-between py-1 px-1.5 rounded bg-slate-800/80">
                <span class="truncate text-slate-200"><strong class="text-sky-400">[${typeBadge}]</strong> ${escapeHtml(peerName)}</span>
                <button type="button" onclick="removeLinkById('${l.id}')" class="text-rose-400 hover:text-rose-300 ml-2 px-1" title="斷除此連線">
                    <i class="fa-solid fa-link-slash"></i>
                </button>
            </div>
        `;
    }).join('');
}

function removeLinkById(linkId) {
    buildingState.links = buildingState.links.filter(l => l.id !== linkId);
    persistState();
    rebuildFullScene();
    if (selectedItemId) renderDeviceConnectionsList(selectedItemId);
    showToast('已移除該條網路連線');
}

function saveAssetDetails(event) {
    event.preventDefault();
    const id = document.getElementById('edit-id').value;
    const item = buildingState.items.find(i => i.id === id);
    if (!item) return;

    item.name = document.getElementById('edit-name').value.trim();
    item.assetId = document.getElementById('edit-assetId').value.trim();
    item.floor = document.getElementById('edit-floor').value;
    item.zone = document.getElementById('edit-zone').value.trim();
    item.notes = document.getElementById('edit-notes').value.trim();

    if (item.kind === 'device') {
        item.status = document.getElementById('edit-status').value;
        item.deviceType = document.getElementById('edit-deviceType').value.trim();
        item.ip = document.getElementById('edit-ip').value.trim();
        item.vlan = document.getElementById('edit-vlan').value.trim();
        item.mac = document.getElementById('edit-mac').value.trim();
        item.uplink = document.getElementById('edit-uplink').value.trim();
        item.owner = document.getElementById('edit-owner').value.trim();
    }

    persistState();
    rebuildFullScene();
    showToast(`已儲存「${item.name}」的詳細資料`);
}

function rotateSelectedObject(deg) {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;
    item.rotationY = ((item.rotationY || 0) + deg) % 360;
    persistState();
    rebuildFullScene();
}

function scaleSelectedObject(factor) {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;
    const nextScale = Math.max(0.5, Math.min(2.5, (item.scale || 1) * factor));
    item.scale = Number(nextScale.toFixed(2));
    persistState();
    rebuildFullScene();
}

function deleteSelectedObject() {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;

    const name = item.name;
    buildingState.items = buildingState.items.filter(i => i.id !== selectedItemId);
    buildingState.links = buildingState.links.filter(l => l.from !== selectedItemId && l.to !== selectedItemId);

    closeDetailPanel();
    persistState();
    rebuildFullScene();
    showToast(`已刪除「${name}」及其關聯連線`);
}

function closeDetailPanel() {
    document.getElementById('device-detail-panel').classList.add('translate-x-[120%]', 'opacity-0');
    if (selectedItemId && objectEntryMap[selectedItemId]) {
        objectEntryMap[selectedItemId].labelEl.classList.remove('selected');
    }
    selectedItemId = null;
}

// =========================================================================
// 11. 全域搜尋與 3D 鏡頭飛躍定位聚焦
// =========================================================================
function handleSearchInput(query) {
    const q = query.trim().toLowerCase();
    const clearBtn = document.getElementById('btn-clear-search');
    const dropdown = document.getElementById('search-results-dropdown');

    clearBtn.classList.toggle('hidden', q.length === 0);

    if (!q) {
        dropdown.classList.add('hidden');
        return;
    }

    const matches = buildingState.items.filter(item => {
        const fMeta = getFloorMeta(item.floor);
        return (
            (item.name && item.name.toLowerCase().includes(q)) ||
            (item.ip && item.ip.toLowerCase().includes(q)) ||
            (item.floor && item.floor.toLowerCase().includes(q)) ||
            (fMeta.shortName && fMeta.shortName.toLowerCase().includes(q)) ||
            (item.zone && item.zone.toLowerCase().includes(q)) ||
            (item.owner && item.owner.toLowerCase().includes(q)) ||
            (item.assetId && item.assetId.toLowerCase().includes(q)) ||
            (item.deviceType && item.deviceType.toLowerCase().includes(q))
        );
    });

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">找不到符合「${escapeHtml(query)}」的設備或空間</div>`;
    } else {
        dropdown.innerHTML = matches.slice(0, 12).map(m => `
            <button onclick="jumpToSearchResult('${m.id}')" class="w-full text-left px-3 py-2 hover:bg-sky-900/40 transition flex items-center justify-between gap-2">
                <div class="min-w-0">
                    <div class="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                        <span class="px-1.5 py-0.2 rounded bg-indigo-500/30 text-indigo-200 text-[10px]">${escapeHtml(getFloorMeta(m.floor).shortName)}</span>
                        <span>${escapeHtml(m.name)}</span>
                    </div>
                    <div class="text-[11px] text-slate-400 truncate">${m.ip ? m.ip + ' · ' : ''}${escapeHtml(m.zone || m.deviceType)}</div>
                </div>
                <i class="fa-solid fa-location-crosshairs text-sky-400 text-xs shrink-0"></i>
            </button>
        `).join('');
    }

    dropdown.classList.remove('hidden');
}

function clearSearch() {
    document.getElementById('global-search-input').value = '';
    document.getElementById('btn-clear-search').classList.add('hidden');
    document.getElementById('search-results-dropdown').classList.add('hidden');
}

function jumpToSearchResult(itemId) {
    document.getElementById('search-results-dropdown').classList.add('hidden');
    focusDeviceById(itemId);
}

function focusDeviceById(itemId) {
    const item = buildingState.items.find(i => i.id === itemId);
    if (!item) return;

    if (currentFloorMode !== 'ALL' && currentFloorMode !== item.floor) {
        setFloorMode(item.floor);
    }

    selectItem(itemId);

    const baseY = getFloorBaseY(item.floor);
    const targetY = baseY + (item.category === 'ap' ? 3.1 : 1.0);
    targetLookAt = new THREE.Vector3(item.pos.x, targetY, item.pos.z);
    targetCamPos = new THREE.Vector3(item.pos.x + 6.5, targetY + 6.5, item.pos.z + 7.5);
}

// =========================================================================
// 12. 圖層切換、統計更新與 JSON 匯出/匯入
// =========================================================================
function toggleLayer(layer, visible) {
    if (layer === 'cables') {
        showCables = visible;
        cablesGroup.visible = visible;
    } else if (layer === 'labels') {
        showLabels = visible;
        document.getElementById('labels-container').style.display = visible ? 'block' : 'none';
    } else if (layer === 'walls') {
        showWalls = visible;
        Object.values(objectEntryMap).forEach(e => {
            if (e.item.kind === 'structure') e.group.visible = visible;
        });
    }
}

function updateStatistics() {
    const devices = buildingState.items.filter(i => i.kind === 'device');
    let online = 0, maint = 0, offline = 0;

    devices.forEach(d => {
        if (d.status === 'offline') offline++;
        else if (d.status === 'maintenance') maint++;
        else online++;
    });

    const statOnline = document.getElementById('stat-online');
    const statMaint = document.getElementById('stat-maint');
    const statOffline = document.getElementById('stat-offline');
    if (statOnline) statOnline.textContent = online;
    if (statMaint) statMaint.textContent = maint;
    if (statOffline) statOffline.textContent = offline;

    const rooms = buildingState.items.filter(i => i.category === 'meeting_room');
    const inUseRooms = rooms.filter(r => r.inUse).length;
    const statMeetings = document.getElementById('stat-meetings-bar');
    if (statMeetings) {
        statMeetings.textContent = `會議室: ${inUseRooms} 使用中(綠燈) / ${rooms.length - inUseRooms} 空閒(黃燈)`;
    }

    const floorBar = document.getElementById('floor-counts-bar');
    if (floorBar) {
        floorBar.innerHTML = buildingState.floors.map(f => {
            const count = devices.filter(d => d.floor === f.id).length;
            return `<span>${escapeHtml(f.shortName)}: <strong class="text-slate-200">${count}</strong>台</span>`;
        }).join('');
    }
}

function exportJSON() {
    const exportPayload = {
        company: '鼎顓電子',
        exportedAt: new Date().toISOString(),
        version: '4.3-B1-5F-RaiseHand',
        ...buildingState
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dingzhuan_network_B1_5F_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出鼎顓電子全棟網路配置 JSON 備份檔');
}

function importJSON(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const parsed = JSON.parse(e.target.result);
            if (!Array.isArray(parsed.items) || !Array.isArray(parsed.links)) {
                throw new Error('JSON 格式缺少 items 或 links 陣列');
            }
            parsed.items.forEach(item => ensureSwitchPorts(item));
            buildingState = {
                floors: Array.isArray(parsed.floors) ? parsed.floors : JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
                floorZones: Array.isArray(parsed.floorZones) ? parsed.floorZones : [],
                items: parsed.items,
                links: parsed.links,
                bookings: Array.isArray(parsed.bookings) ? parsed.bookings : [],
                supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : []
            };
            persistState();
            closeDetailPanel();
            renderFloorNavigationUI();
            renderFloorZonesList();
            updateSupportBadgeAndModal();
            rebuildFullScene();
            showToast(`成功匯入還原 ${parsed.items.length} 筆設備與空間資料！`);
        } catch (err) {
            showToast('匯入失敗：檔案格式不正確', 'warning');
        }
        event.target.value = '';
    };
    reader.readAsText(file);
}

function resetDefaultData() {
    localStorage.removeItem(STORAGE_KEY);
    buildingState = createDefaultBuildingData();
    persistState();
    closeDetailPanel();
    renderFloorNavigationUI();
    renderFloorZonesList();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    showToast('已重置為鼎顓電子 B1 至 5F 預設網路配置');
}

let toastTimer = null;
function showToast(msg, type = 'info') {
    const banner = document.getElementById('toast-banner');
    const msgEl = document.getElementById('toast-msg');
    const iconEl = document.getElementById('toast-icon');
    if (!banner || !msgEl || !iconEl) return;

    msgEl.textContent = msg;
    if (type === 'warning') {
        iconEl.className = 'fa-solid fa-triangle-exclamation text-amber-400';
        banner.style.borderColor = 'rgba(245, 158, 11, 0.6)';
    } else {
        iconEl.className = 'fa-solid fa-circle-check text-sky-400';
        banner.style.borderColor = 'rgba(56, 189, 248, 0.5)';
    }

    banner.classList.remove('opacity-0');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        banner.classList.add('opacity-0');
    }, 3400);
}

// =========================================================================
// 13. 動畫主迴圈與 3D 標籤座標投影
// =========================================================================
function updateLabelsProjection() {
    if (!showLabels) return;
    const tempV = new THREE.Vector3();

    Object.values(objectEntryMap).forEach(entry => {
        if (entry.item.kind === 'structure' && !showWalls) {
            entry.labelEl.style.opacity = '0';
            return;
        }

        tempV.set(
            entry.group.position.x,
            entry.group.position.y + entry.anchorY,
            entry.group.position.z
        );
        tempV.project(camera);

        if (tempV.z > 1) {
            entry.labelEl.style.opacity = '0';
            return;
        }

        const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
        const y = (tempV.y * -0.5 + 0.5) * window.innerHeight;

        entry.labelEl.style.left = `${x}px`;
        entry.labelEl.style.top = `${y}px`;
        entry.labelEl.style.opacity = '1';
    });
}

function animate() {
    requestAnimationFrame(animate);

    if (targetCamPos && targetLookAt) {
        camera.position.lerp(targetCamPos, 0.085);
        controls.target.lerp(targetLookAt, 0.085);
        if (camera.position.distanceTo(targetCamPos) < 0.1) {
            targetCamPos = null;
            targetLookAt = null;
        }
    }

    controls.update();

    animatedPackets.forEach(pkt => {
        const fromStatus = objectEntryMap[pkt.fromId]?.item.status;
        const toStatus = objectEntryMap[pkt.toId]?.item.status;
        const isBroken = fromStatus === 'offline' || toStatus === 'offline';

        if (isBroken) {
            pkt.mesh.visible = false;
            pkt.tubeMat.color.setHex(0xef4444);
            pkt.tubeMat.opacity = 0.35;
        } else {
            pkt.mesh.visible = true;
            pkt.tubeMat.color.setHex(pkt.defaultColor);
            pkt.tubeMat.opacity = 0.78;
            pkt.progress = (pkt.progress + pkt.speed) % 1;
            const pt = pkt.curve.getPointAt(pkt.progress);
            pkt.mesh.position.copy(pt);
        }
    });
// =========================================================================
// 0. 本機帳號登入驗證 (預設帳號 TOP / 密碼 TOP2026) 與 Firestore 同步
// =========================================================================
const LOCAL_AUTH_USER = 'TOP';
const LOCAL_AUTH_PASS = 'TOP2026';
const AUTH_SESSION_KEY = 'dingzhuan_local_auth_ok';

const firebaseConfig = {
    apiKey: "AIzaSyCJvsqA3i810AJcnn47EM1u4fut5DC5GVQ",
    authDomain: "network-16fc8.firebaseapp.com",
    projectId: "network-16fc8",
    storageBucket: "network-16fc8.firebasestorage.app",
    messagingSenderId: "228011929387",
    appId: "1:228011929387:web:f3b09d7077793742009f6e"
};

let fbAuth = null;
let fbDb = null;
let unsubscribeFirestore = null;
let isThreeInitialized = false;
let isApplyingRemoteUpdate = false;
let isLocalAuthenticated = false;

try {
    if (typeof firebase !== 'undefined' && firebaseConfig && firebaseConfig.apiKey) {
        if (!firebase.apps || firebase.apps.length === 0) {
            firebase.initializeApp(firebaseConfig);
        }
        fbDb = firebase.firestore();
    }
} catch (e) {
    console.warn('Firebase 初始化異常:', e);
}

function unlockSystemAfterAuth() {
    isLocalAuthenticated = true;
    try {
        sessionStorage.setItem(AUTH_SESSION_KEY, '1');
    } catch (e) {}

    const authOverlay = document.getElementById('auth-gate-overlay');
    if (authOverlay) authOverlay.classList.add('hidden');

    try {
        initThree();
        startFirestoreSync();
    } catch (err) {
        console.error('3D 場景初始化發生錯誤:', err);
        showToast('場景載入異常：' + err.message, 'warning');
    }
}

// 登入表單送出 (輸入帳密直接驗證進入)
function handleSystemLogin(event) {
    event.preventDefault();
    const rawUser = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error-msg');
    const btn = document.getElementById('btn-login-submit');

    if (!rawUser || !password) return;

    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 驗證中...';

    const userMatch = rawUser.toUpperCase() === LOCAL_AUTH_USER;
    const passMatch = password === LOCAL_AUTH_PASS;

    if (userMatch && passMatch) {
        document.getElementById('login-password').value = '';
        unlockSystemAfterAuth();
    } else {
        errEl.classList.remove('hidden');
        errEl.textContent = '帳號或密碼錯誤，請確認後再試（預設帳號 TOP / 密碼 TOP2026）';
    }

    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> 登入系統';
}

function handleSystemLogout() {
    isLocalAuthenticated = false;
    try {
        sessionStorage.removeItem(AUTH_SESSION_KEY);
    } catch (e) {}
    if (unsubscribeFirestore) {
        unsubscribeFirestore();
        unsubscribeFirestore = null;
    }
    const authOverlay = document.getElementById('auth-gate-overlay');
    if (authOverlay) authOverlay.classList.remove('hidden');
}

function startFirestoreSync() {
    if (!fbDb || !isLocalAuthenticated) return;
    const docRef = fbDb.collection('dingzhuan_network').doc('main_building');

    unsubscribeFirestore = docRef.onSnapshot((doc) => {
        if (doc.exists) {
            const data = doc.data();
            if (data && Array.isArray(data.items) && Array.isArray(data.links)) {
                isApplyingRemoteUpdate = true;
                data.items.forEach(item => ensureSwitchPorts(item));
                buildingState = {
                    floors: Array.isArray(data.floors) ? data.floors : JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
                    floorZones: Array.isArray(data.floorZones) ? data.floorZones : [],
                    items: data.items,
                    links: data.links,
                    bookings: Array.isArray(data.bookings) ? data.bookings : [],
                    supportTickets: Array.isArray(data.supportTickets) ? data.supportTickets : []
                };
                try { localStorage.setItem(STORAGE_KEY, JSON.stringify(buildingState)); } catch (e) {}
                if (isThreeInitialized) {
                    renderFloorNavigationUI();
                    renderFloorZonesList();
                    updateSupportBadgeAndModal();
                    rebuildFullScene();
                    if (activeSwitchModalId) {
                        const sw = buildingState.items.find(i => i.id === activeSwitchModalId);
                        if (sw) renderSwitchPortModalContent(sw);
                    }
                    if (!document.getElementById('meeting-booking-modal').classList.contains('hidden')) {
                        renderMeetingModalContent();
                    }
                }
                isApplyingRemoteUpdate = false;
            }
        } else {
            docRef.set(JSON.parse(JSON.stringify(buildingState))).catch(() => {});
        }
    }, (err) => {
        console.warn('Firestore 同步權限或連線提示:', err.message);
    });
}

// =========================================================================
// 1. 樓層高度定義與全域資料狀態 (B1 + 1F ~ 5F，支援自訂樓層命名與八方位擴充區域)
// =========================================================================
const BASE_SLAB_W = 30;
const BASE_SLAB_D = 22;
const ZONE_EXT_STEP_W = 14;
const ZONE_EXT_STEP_D = 12;

const DEFAULT_FLOOR_CONFIG = [
    { id: 'B1', shortName: 'B1 機房', name: 'B1 地下室 (核心機房與門禁監控)', yExploded: -11, color: 0xf59e0b },
    { id: '1F', shortName: '1F',      name: '1F 一樓 (接待大廳與大型會議室)', yExploded: 0,   color: 0x10b981 },
    { id: '2F', shortName: '2F',      name: '2F 二樓 (業務與測試營運部)',     yExploded: 11,  color: 0x0ea5e9 },
    { id: '3F', shortName: '3F',      name: '3F 三樓 (軟體研發與工程中心)',   yExploded: 22,  color: 0x38bdf8 },
    { id: '4F', shortName: '4F',      name: '4F 四樓 (財務會計與人資法務)',   yExploded: 33,  color: 0x818cf8 },
    { id: '5F', shortName: '5F',      name: '5F 五樓 (高階主管與戰情會議室)', yExploded: 44,  color: 0xc084fc }
];

const STORAGE_KEY = 'dingzhuan_3d_network_b1_5f_v4';

// VLAN 顏色與標籤對照表
const VLAN_PRESETS = {
    'VLAN 1':   { label: 'VLAN 1',   bgClass: 'bg-slate-300 text-slate-900',   desc: '主幹線 / SFP+' },
    'VLAN 60':  { label: 'VLAN 60',  bgClass: 'bg-emerald-400 text-slate-950', desc: '辦公區域' },
    'VLAN 172': { label: 'VLAN 172', bgClass: 'bg-sky-400 text-slate-950',     desc: '研發/工程' },
    'VLAN 200': { label: 'VLAN 200', bgClass: 'bg-orange-400 text-slate-950',  desc: '門禁/監控' },
    'VLAN 230': { label: 'VLAN 230', bgClass: 'bg-purple-400 text-slate-950',  desc: '產線專用網段' }
};

// 產生交換器各孔位預設配置陣列 (12 / 24 / 48 孔位)
function generateDefaultSwitchPorts(portCount = 24, floorId = '1F') {
    const ports = [];
    for (let p = 1; p <= portCount; p++) {
        let vlan = 'VLAN 60';
        let target = `${floorId} 員工座位區資訊座 #${p}`;
        let ip = `10.3.60.${10 + p}`;
        let isStar = false;

        if (p <= Math.min(8, Math.floor(portCount * 0.35))) {
            vlan = 'VLAN 200';
            target = '門禁 / 監視器系統';
            ip = `10.3.240.${p}`;
        } else if (p <= Math.floor(portCount * 0.75)) {
            vlan = 'VLAN 230';
            target = `${floorId} 產線 / 測試區網段`;
            ip = `10.3.220.${p}`;
        } else if (p >= portCount - 1) {
            vlan = 'VLAN 1';
            target = p === portCount ? 'Uplink 上行光纖主幹 (SFP+)' : '備援主幹連線 (SFP+)';
            ip = `10.3.1.${p}`;
            isStar = true;
        }

        ports.push({ port: p, vlan, target, ip, isStar });
    }
    return ports;
}

function ensureSwitchPorts(item) {
    if (!item || item.category !== 'switch') return;
    const count = Number(item.portCount) || 24;
    item.portCount = count;
    if (!Array.isArray(item.ports) || item.ports.length === 0) {
        item.ports = generateDefaultSwitchPorts(count, item.floor || '1F');
    } else if (item.ports.length !== count) {
        if (item.ports.length < count) {
            const extra = generateDefaultSwitchPorts(count, item.floor || '1F').slice(item.ports.length);
            item.ports = item.ports.concat(extra);
        } else {
            item.ports = item.ports.slice(0, count);
        }
    }
}

// 預設六層樓完整企業網路與空間配置資料 (鼎顓電子)
// 已依《鼎顓電子圖面及IP設備.xlsx》各樓層平面圖新增空間與房間，原有設備與連線維持不變
function createDefaultBuildingData() {
    const items = [
        // ================= B1 地下室：核心機房、門禁監控與平面圖空間 =================
        { id: 'b1-wall-1', kind: 'structure', category: 'wall', floor: 'B1', name: '機房防爆玻璃隔間', assetId: 'STR-B1-01', zone: 'B1 核心機房', pos: { x: -4, z: -2 }, rotationY: 90, scale: 1.4, notes: '恒溫恒濕機房隔離牆' },
        { id: 'b1-room-1', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 環控與監控中心', assetId: 'RM-B1-01', zone: 'B1 監控室', pos: { x: 7, z: -5 }, rotationY: 0, scale: 0.95, inUse: false, notes: '24小時門禁與消防監控室' },
        // [平面圖新增空間 - B1] 依 B1 平面圖標示與隔間新增
        { id: 'b1-rm-chiller-l', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 左側冰水機房', assetId: 'RM-B1-CH-L', zone: 'B1 左側設備區', pos: { x: -12, z: 1 }, rotationY: 0, scale: 0.85, inUse: false, notes: 'B1 平面圖左側冰水機房' },
        { id: 'b1-rm-terrace-l', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 左側露台', assetId: 'RM-B1-TR-L', zone: 'B1 左側露台區', pos: { x: -12, z: -6.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: 'B1 平面圖左側露台' },
        { id: 'b1-rm-wc', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 廁所 (W.C)', assetId: 'RM-B1-WC', zone: 'B1 北側洗手間', pos: { x: -7.5, z: -7.5 }, rotationY: 0, scale: 0.75, inUse: false, notes: 'B1 平面圖 W.C 區域' },
        { id: 'b1-wall-wc-sub', kind: 'structure', category: 'wall', floor: 'B1', name: 'B1 W.C 旁隔間', assetId: 'STR-B1-WC2', zone: 'B1 北側隔間', pos: { x: -7.5, z: -4.5 }, rotationY: 0, scale: 0.85, notes: 'B1 平面圖 W.C 下方相鄰隔間' },
        { id: 'b1-wall-mid-r', kind: 'structure', category: 'wall', floor: 'B1', name: 'B1 中段偏右隔間', assetId: 'STR-B1-MR', zone: 'B1 中段隔間', pos: { x: 4.5, z: -1 }, rotationY: 90, scale: 1.0, notes: 'B1 平面圖中段偏右隔間區塊' },
        { id: 'b1-rm-chiller-r', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 右側冰水機房', assetId: 'RM-B1-CH-R', zone: 'B1 右側設備區', pos: { x: 11.5, z: 0.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: 'B1 平面圖右側冰水機房' },
        { id: 'b1-rm-terrace-r', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 右側露台', assetId: 'RM-B1-TR-R', zone: 'B1 右側露台區', pos: { x: 11.5, z: -6.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: 'B1 平面圖右側露台' },
        { id: 'b1-rm-elevator', kind: 'structure', category: 'meeting_room', floor: 'B1', name: 'B1 電梯機房', assetId: 'RM-B1-ELV', zone: 'B1 東南機房', pos: { x: 11.5, z: 5.5 }, rotationY: 0, scale: 0.75, inUse: false, notes: 'B1 平面圖電梯機房' },
        { id: 'b1-wall-stair-l', kind: 'structure', category: 'wall', floor: 'B1', name: 'B1 左下樓梯與電梯區', assetId: 'STR-B1-STL', zone: 'B1 左下梯廳', pos: { x: -12, z: 7.5 }, rotationY: 0, scale: 0.8, notes: 'B1 平面圖左下樓梯間與電梯區' },
        { id: 'b1-wall-stair-r', kind: 'structure', category: 'wall', floor: 'B1', name: 'B1 右下樓梯與隔間', assetId: 'STR-B1-STR', zone: 'B1 右下梯廳', pos: { x: 11.5, z: 8.5 }, rotationY: 0, scale: 0.8, notes: 'B1 平面圖右下樓梯間與旁隔間' },

        // B1 原有設備
        { id: 'b1-fw-01', kind: 'device', category: 'firewall', floor: 'B1', name: 'SonicWall-NSa-3700', assetId: 'SEC-B1-001', zone: 'B1 核心機房', deviceType: 'SonicWall NSa 3700 防火牆', ip: '10.3.0.254', mac: '00:17:C5:AA:01:01', vlan: 'VLAN 1 (WAN/DMZ)', uplink: '中華電信 10G 企業專線', owner: '鼎顓電子資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: 'SonicWall 主備援雙電路 HA 自動切換' },
        { id: 'b1-rack-01', kind: 'device', category: 'rack', floor: 'B1', name: 'B1-Core-Rack-01', assetId: 'RCK-B1-001', zone: 'B1 核心機房', deviceType: '42U 核心光纖匯聚機櫃', ip: '10.3.10.1', mac: '00:1B:44:BB:10:01', vlan: 'VLAN 10 (Core Mgmt)', uplink: 'SonicWall-NSa-3700 (X1)', owner: '資訊部', status: 'online', pos: { x: -11, z: -3.5 }, rotationY: 0, scale: 1, notes: '核心匯聚機櫃，垂直光纖直通 1F~5F 管道間' },
        { id: 'b1-rack-02', kind: 'device', category: 'rack', floor: 'B1', name: 'B1-Server-Rack-02', assetId: 'RCK-B1-002', zone: 'B1 核心機房', deviceType: '42U 伺服器與 UPS 機櫃', ip: '10.3.10.2', mac: '00:1B:44:BB:10:02', vlan: 'VLAN 10 (Server Farm)', uplink: 'B1-Core-Rack-01', owner: '資訊部', status: 'online', pos: { x: -11, z: 0 }, rotationY: 0, scale: 1, notes: 'ERP 主機、儲存陣列與在線式 UPS' },
        { id: 'b1-sw-core', kind: 'device', category: 'switch', floor: 'B1', name: 'B1-Core-Hub-SW (48埠)', assetId: 'NET-B1-002', zone: 'B1 核心機房', deviceType: '48埠 Hub 核心交換器', portCount: 48, ip: '10.3.10.10', mac: '3C:5A:B4:11:00:00', vlan: 'VLAN 1 / 60 / 200', uplink: 'SonicWall-NSa-3700 (X2)', owner: '資訊部', status: 'online', pos: { x: -7.5, z: -5.5 }, rotationY: 0, scale: 1, notes: '點擊展開 48 孔位核心交換器配置面板' },
        { id: 'b1-sw-01', kind: 'device', category: 'switch', floor: 'B1', name: 'B1-Hub-SW01 (24埠)', assetId: 'NET-B1-003', zone: 'B1 監控室', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.11', mac: '3C:5A:B4:11:00:01', vlan: 'VLAN 200 / 230', uplink: 'B1-Core-Hub-SW (Port 47)', owner: '資訊部', status: 'online', pos: { x: 2, z: -6 }, rotationY: 0, scale: 1, notes: '點擊可展開 24 孔位門禁與監控配置表' },
        { id: 'b1-ap-01', kind: 'device', category: 'ap', floor: 'B1', name: 'AP-B1-Parking', assetId: 'WLS-B1-001', zone: 'B1 地下室梯廳', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.10', mac: '74:83:C2:10:01:01', vlan: 'VLAN 60', uplink: 'B1-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: 5, z: 4 }, rotationY: 0, scale: 1, notes: '地下室無線覆蓋' },
        { id: 'b1-pc-01', kind: 'device', category: 'pc', floor: 'B1', name: 'PC-B1-Security01', assetId: 'WKS-B1-001', zone: 'B1 監控室', deviceType: '門禁安防中控桌電', ip: '10.3.240.21', mac: 'D8:BB:C1:50:01:01', vlan: 'VLAN 200', uplink: 'B1-Hub-SW01 (Port 1)', owner: '中控保全室', status: 'online', pos: { x: 7, z: -4.5 }, rotationY: 0, scale: 1, notes: '即時監看全棟門禁與攝影機' },

        // ================= 1F 一樓：接待大廳、大型會議室與平面圖空間 =================
        { id: '1f-room-1', kind: 'structure', category: 'meeting_room', floor: '1F', name: '101 國際視訊會議室', assetId: 'RM-1F-101', zone: '1F 西側會議區', pos: { x: -8, z: 4 }, rotationY: 0, scale: 1.15, inUse: false, notes: '配備視訊螢幕與桌面資訊座' },
        { id: '1f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '1F', name: '1F 櫃檯與客服組桌組', assetId: 'DSK-1F-01', zone: '1F 接待大廳', pos: { x: 5, z: -4 }, rotationY: 0, scale: 1, notes: '總機接待與訪客換證櫃檯' },
        // [平面圖新增空間 - 1F] 依 1F 平面圖標示與隔間新增
        { id: '1f-rm-elec', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 電器室', assetId: 'RM-1F-ELC', zone: '1F 左上機電區', pos: { x: -12.5, z: -3.5 }, rotationY: 0, scale: 0.75, inUse: false, notes: '1F 平面圖電器室' },
        { id: '1f-wall-elec-top', kind: 'structure', category: 'wall', floor: '1F', name: '1F 電器室上方隔間', assetId: 'STR-1F-ET', zone: '1F 左上隔間', pos: { x: -12.5, z: -6.5 }, rotationY: 0, scale: 0.8, notes: '1F 平面圖電器室上方隔間' },
        { id: '1f-rm-wc-1', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 廁所 (W.C 上)', assetId: 'RM-1F-WC1', zone: '1F 左側洗手間', pos: { x: -12.5, z: -0.5 }, rotationY: 0, scale: 0.65, inUse: false, notes: '1F 平面圖左側上方 W.C' },
        { id: '1f-rm-wc-2', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 廁所 (W.C 下)', assetId: 'RM-1F-WC2', zone: '1F 左側洗手間', pos: { x: -12.5, z: 2.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '1F 平面圖左側下方 W.C' },
        { id: '1f-wall-stair-l', kind: 'structure', category: 'wall', floor: '1F', name: '1F 左下樓梯與電梯前室', assetId: 'STR-1F-STL', zone: '1F 左下梯廳', pos: { x: -12.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '1F 平面圖左下樓梯與電梯前室' },
        { id: '1f-rm-sub-bl', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 下方走道側隔間一', assetId: 'RM-1F-BL1', zone: '1F 下方隔間區', pos: { x: -4.5, z: 7.5 }, rotationY: 0, scale: 0.75, inUse: false, notes: '1F 平面圖中下走道側隔間' },
        { id: '1f-rm-sub-bm', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 中下獨立小間', assetId: 'RM-1F-BM2', zone: '1F 中下隔間區', pos: { x: 0.5, z: 7.5 }, rotationY: 0, scale: 0.7, inUse: false, notes: '1F 平面圖中下獨立隔間' },
        { id: '1f-rm-sub-br', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 右下獨立隔間', assetId: 'RM-1F-BR3', zone: '1F 右下隔間區', pos: { x: 5.5, z: 7.0 }, rotationY: 0, scale: 0.8, inUse: false, notes: '1F 平面圖右下獨立隔間' },
        { id: '1f-rm-dock', kind: 'structure', category: 'meeting_room', floor: '1F', name: '1F 碼頭', assetId: 'RM-1F-DCK', zone: '1F 右側碼頭區', pos: { x: 12.5, z: 1.5 }, rotationY: 0, scale: 0.95, inUse: false, notes: '1F 平面圖右下碼頭區域' },
        { id: '1f-wall-tr-1', kind: 'structure', category: 'wall', floor: '1F', name: '1F 右上相鄰隔間一', assetId: 'STR-1F-TR1', zone: '1F 右上隔間', pos: { x: 9.5, z: -6.5 }, rotationY: 0, scale: 0.85, notes: '1F 平面圖右上相鄰隔間' },
        { id: '1f-wall-tr-2', kind: 'structure', category: 'wall', floor: '1F', name: '1F 右上相鄰隔間二', assetId: 'STR-1F-TR2', zone: '1F 右上隔間', pos: { x: 12.5, z: -6.5 }, rotationY: 90, scale: 0.85, notes: '1F 平面圖右上相鄰隔間' },

        // 1F 原有設備
        { id: '1f-rack-01', kind: 'device', category: 'rack', floor: '1F', name: '1F-IDF-Rack-01', assetId: 'RCK-1F-001', zone: '1F 弱電管道間', deviceType: '24U 樓層配線機櫃', ip: '10.3.10.101', mac: '00:1B:44:1F:00:01', vlan: 'VLAN 1', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 0.9, notes: '1F 垂直光纖匯聚點' },
        { id: '1f-sw-01', kind: 'device', category: 'switch', floor: '1F', name: '1F-Hub-SW01 (48埠)', assetId: 'NET-1F-001', zone: '1F 弱電管道間', deviceType: '48埠 Hub 交換器', portCount: 48, ip: '10.3.10.102', mac: '3C:5A:B4:1F:00:02', vlan: 'VLAN 60 / 200', uplink: '1F-IDF-Rack-01', owner: '資訊部', status: 'online', pos: { x: -8, z: -7 }, rotationY: 0, scale: 1, notes: '點擊展開 48 孔位配置明細' },
        { id: '1f-ap-01', kind: 'device', category: 'ap', floor: '1F', name: 'AP-1F-Lobby', assetId: 'WLS-1F-001', zone: '1F 接待大廳', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.101', mac: '74:83:C2:1F:01:01', vlan: 'VLAN 60', uplink: '1F-Hub-SW01 (Port 45)', owner: '資訊部', status: 'online', pos: { x: 2, z: 2 }, rotationY: 0, scale: 1, notes: '大廳無線網路基地台' },
        { id: '1f-pc-01', kind: 'device', category: 'pc', floor: '1F', name: 'PC-1F-Reception', assetId: 'WKS-1F-001', zone: '1F 接待櫃檯', deviceType: '總機行政桌電', ip: '10.3.60.101', mac: 'D8:BB:C1:1F:01:01', vlan: 'VLAN 60', uplink: '1F-Hub-SW01 (Port 15)', owner: '行政總務部', status: 'online', pos: { x: 4, z: -5 }, rotationY: 0, scale: 1, notes: '訪客換證終端' },
        { id: '1f-nb-01', kind: 'device', category: 'laptop', floor: '1F', name: 'NB-1F-Conf101', assetId: 'LTP-1F-001', zone: '101 國際視訊會議室', deviceType: '會議室簡報筆電', ip: '10.3.60.155', mac: '9C:B6:D0:1F:02:01', vlan: 'VLAN 60', uplink: 'AP-1F-Lobby', owner: '資訊部', status: 'online', pos: { x: -8, z: 4 }, rotationY: 0, scale: 1, notes: '視訊會議簡報終端' },

        // ================= 2F 二樓：業務、測試營運部與平面圖空間 =================
        { id: '2f-room-1', kind: 'structure', category: 'meeting_room', floor: '2F', name: '201 客戶簡報室', assetId: 'RM-2F-201', zone: '2F 東南角', pos: { x: 8, z: 5 }, rotationY: 0, scale: 0.9, inUse: false, notes: '業務部客戶洽談室' },
        { id: '2f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '2F', name: '業務一組四人桌組', assetId: 'DSK-2F-01', zone: '2F 北側辦公區', pos: { x: 2, z: -5 }, rotationY: 0, scale: 1, notes: '業務一部座位區' },
        { id: '2f-desk-2', kind: 'structure', category: 'desk_cluster', floor: '2F', name: '二樓測試區桌組', assetId: 'DSK-2F-02', zone: '2F 南側測試區', pos: { x: -3, z: 4 }, rotationY: 0, scale: 1, notes: '二樓測試區網段座位' },
        // [平面圖新增空間 - 2F] 依 2F 平面圖標示與隔間新增
        { id: '2f-wall-tl-1', kind: 'structure', category: 'wall', floor: '2F', name: '2F 左上隔間一', assetId: 'STR-2F-TL1', zone: '2F 左上隔間', pos: { x: -12.5, z: -6.5 }, rotationY: 0, scale: 0.85, notes: '2F 平面圖左上隔間' },
        { id: '2f-wall-tl-2', kind: 'structure', category: 'wall', floor: '2F', name: '2F 左上隔間二', assetId: 'STR-2F-TL2', zone: '2F 左上隔間', pos: { x: -12.5, z: -3.5 }, rotationY: 0, scale: 0.85, notes: '2F 平面圖左上隔間' },
        { id: '2f-rm-wc-1', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 廁所 (W.C 上)', assetId: 'RM-2F-WC1', zone: '2F 左側洗手間', pos: { x: -12.5, z: -0.5 }, rotationY: 0, scale: 0.65, inUse: false, notes: '2F 平面圖左側上方 W.C' },
        { id: '2f-rm-wc-2', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 廁所 (W.C 下)', assetId: 'RM-2F-WC2', zone: '2F 左側洗手間', pos: { x: -12.5, z: 2.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '2F 平面圖左側下方 W.C' },
        { id: '2f-wall-stair-l', kind: 'structure', category: 'wall', floor: '2F', name: '2F 左下樓梯與電梯區', assetId: 'STR-2F-STL', zone: '2F 左下梯廳', pos: { x: -12.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '2F 平面圖左下樓梯與電梯區' },
        { id: '2f-rm-br-pair', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 下方偏右相通隔間', assetId: 'RM-2F-BRP', zone: '2F 下方偏右隔間', pos: { x: 2.5, z: 7.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '2F 平面圖下方偏右兩間相鄰隔間（中間有門相通）' },
        { id: '2f-rm-br-side', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 右側獨立小間', assetId: 'RM-2F-BRS', zone: '2F 右下隔間', pos: { x: 6.5, z: 7.5 }, rotationY: 0, scale: 0.65, inUse: false, notes: '2F 平面圖下方右側獨立小間' },
        { id: '2f-rm-pai-top', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 右側「排」區 (上)', assetId: 'RM-2F-PT', zone: '2F 右側排區', pos: { x: 12.5, z: -1.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '2F 平面圖右側上方標示「排」區域' },
        { id: '2f-rm-pai-bot', kind: 'structure', category: 'meeting_room', floor: '2F', name: '2F 右側「排」區 (下)', assetId: 'RM-2F-PB', zone: '2F 右側排區', pos: { x: 12.5, z: 3.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '2F 平面圖右側下方標示「排」區域' },
        { id: '2f-wall-tr-1', kind: 'structure', category: 'wall', floor: '2F', name: '2F 右上隔間一', assetId: 'STR-2F-TR1', zone: '2F 右上隔間', pos: { x: 10.0, z: -6.5 }, rotationY: 0, scale: 0.85, notes: '2F 平面圖右上隔間' },
        { id: '2f-wall-tr-2', kind: 'structure', category: 'wall', floor: '2F', name: '2F 右上隔間二', assetId: 'STR-2F-TR2', zone: '2F 右上隔間', pos: { x: 12.5, z: -6.5 }, rotationY: 90, scale: 0.85, notes: '2F 平面圖右上隔間' },

        // 2F 原有設備
        { id: '2f-sw-01', kind: 'device', category: 'switch', floor: '2F', name: '2F-Hub-SW01 (24埠)', assetId: 'NET-2F-001', zone: '2F 弱電管道間', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.201', mac: '3C:5A:B4:2F:00:01', vlan: 'VLAN 200 / 230', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '孔 1-12 門禁，孔 13-22 二樓測試區網段' },
        { id: '2f-ap-01', kind: 'device', category: 'ap', floor: '2F', name: 'AP-2F-Office', assetId: 'WLS-2F-001', zone: '2F 中央天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.201', mac: '74:83:C2:2F:01:01', vlan: 'VLAN 60', uplink: '2F-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: 2, z: 0 }, rotationY: 0, scale: 1, notes: '二樓辦公區無線網路' },
        { id: '2f-pc-01', kind: 'device', category: 'pc', floor: '2F', name: 'PC-2F-Test01', assetId: 'WKS-2F-001', zone: '2F 南側測試區', deviceType: '二樓測試區工作站', ip: '10.3.220.15', mac: 'D8:BB:C1:2F:01:01', vlan: 'VLAN 230', uplink: '2F-Hub-SW01 (Port 14)', owner: '測試部', status: 'online', pos: { x: -4, z: 3 }, rotationY: 0, scale: 1, notes: '二樓測試區專用主機' },
        { id: '2f-nb-01', kind: 'device', category: 'laptop', floor: '2F', name: 'NB-2F-SALES02', assetId: 'LTP-2F-002', zone: '2F 北側辦公區', deviceType: '業務筆電', ip: '10.3.60.212', mac: '9C:B6:D0:2F:02:02', vlan: 'VLAN 60', uplink: 'AP-2F-Office', owner: '業務部', status: 'online', pos: { x: 1, z: -6 }, rotationY: 0, scale: 1, notes: '業務行動辦公' },

        // ================= 3F 三樓：軟體研發、工程中心與平面圖空間 =================
        { id: '3f-wall-1', kind: 'structure', category: 'wall', floor: '3F', name: '研發測試實驗室隔間', assetId: 'STR-3F-01', zone: '3F 西南區', pos: { x: -6, z: 4 }, rotationY: 0, scale: 1.2, notes: '硬體燒錄與自動化測試隔離區' },
        { id: '3f-room-1', kind: 'structure', category: 'meeting_room', floor: '3F', name: '301 研發會議室', assetId: 'RM-3F-301', zone: '3F 東北角', pos: { x: 8, z: -6 }, rotationY: 0, scale: 0.95, inUse: true, notes: '研發團隊架構討論室' },
        { id: '3f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '3F', name: '研發工程師四人桌組', assetId: 'DSK-3F-01', zone: '3F 中央研發區', pos: { x: 2, z: 1 }, rotationY: 0, scale: 1.1, notes: '工程師工作站區' },
        // [平面圖新增空間 - 3F] 依 3F 平面圖標示與隔間新增
        { id: '3f-wall-tl-1', kind: 'structure', category: 'wall', floor: '3F', name: '3F 左上隔間一', assetId: 'STR-3F-TL1', zone: '3F 左上隔間', pos: { x: -12.5, z: -6.5 }, rotationY: 0, scale: 0.85, notes: '3F 平面圖左上隔間' },
        { id: '3f-wall-tl-2', kind: 'structure', category: 'wall', floor: '3F', name: '3F 左上隔間二', assetId: 'STR-3F-TL2', zone: '3F 左上隔間', pos: { x: -12.5, z: -3.5 }, rotationY: 0, scale: 0.85, notes: '3F 平面圖左上隔間' },
        { id: '3f-rm-wc-1', kind: 'structure', category: 'meeting_room', floor: '3F', name: '3F 廁所 (W.C 上)', assetId: 'RM-3F-WC1', zone: '3F 左側洗手間', pos: { x: -12.5, z: -0.5 }, rotationY: 0, scale: 0.65, inUse: false, notes: '3F 平面圖左側上方 W.C' },
        { id: '3f-rm-wc-2', kind: 'structure', category: 'meeting_room', floor: '3F', name: '3F 廁所 (W.C 下)', assetId: 'RM-3F-WC2', zone: '3F 左側洗手間', pos: { x: -12.5, z: 2.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '3F 平面圖左側下方 W.C' },
        { id: '3f-wall-stair-l', kind: 'structure', category: 'wall', floor: '3F', name: '3F 左下樓梯與電梯區', assetId: 'STR-3F-STL', zone: '3F 左下梯廳', pos: { x: -12.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '3F 平面圖左下樓梯與電梯區' },
        { id: '3f-wall-stair-r', kind: 'structure', category: 'wall', floor: '3F', name: '3F 右下樓梯與電梯區', assetId: 'STR-3F-STR', zone: '3F 右下梯廳', pos: { x: 10.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '3F 平面圖右下樓梯與電梯區' },
        { id: '3f-rm-pai-top', kind: 'structure', category: 'meeting_room', floor: '3F', name: '3F 右側「排」區 (上)', assetId: 'RM-3F-PT', zone: '3F 右側排區', pos: { x: 12.5, z: -1.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '3F 平面圖右側上方標示「排」區域' },
        { id: '3f-rm-pai-bot', kind: 'structure', category: 'meeting_room', floor: '3F', name: '3F 右側「排」區 (下)', assetId: 'RM-3F-PB', zone: '3F 右側排區', pos: { x: 12.5, z: 3.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '3F 平面圖右側下方標示「排」區域' },
        { id: '3f-wall-tr-1', kind: 'structure', category: 'wall', floor: '3F', name: '3F 右上隔間一', assetId: 'STR-3F-TR1', zone: '3F 右上隔間', pos: { x: 10.5, z: -7.5 }, rotationY: 0, scale: 0.85, notes: '3F 平面圖右上隔間' },
        { id: '3f-wall-tr-2', kind: 'structure', category: 'wall', floor: '3F', name: '3F 右上隔間二', assetId: 'STR-3F-TR2', zone: '3F 右上隔間', pos: { x: 12.5, z: -7.5 }, rotationY: 90, scale: 0.85, notes: '3F 平面圖右上隔間' },

        // 3F 原有設備
        { id: '3f-rack-01', kind: 'device', category: 'rack', floor: '3F', name: '3F-RD-Lab-Rack', assetId: 'RCK-3F-001', zone: '3F 研發機櫃間', deviceType: '42U 研發測試機櫃', ip: '10.3.10.301', mac: '00:1B:44:3F:00:01', vlan: 'VLAN 172', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '研發部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '測試伺服器機櫃' },
        { id: '3f-sw-01', kind: 'device', category: 'switch', floor: '3F', name: '3F-Hub-SW01 (48埠)', assetId: 'NET-3F-001', zone: '3F 研發區', deviceType: '48埠 Hub 交換器', portCount: 48, ip: '10.3.10.302', mac: '3C:5A:B4:3F:00:02', vlan: 'VLAN 172', uplink: '3F-RD-Lab-Rack', owner: '研發部', status: 'online', pos: { x: -6, z: -6 }, rotationY: 0, scale: 1, notes: '研發中心 48 孔位交換器' },
        { id: '3f-ap-01', kind: 'device', category: 'ap', floor: '3F', name: 'AP-3F-RD-Center', assetId: 'WLS-3F-001', zone: '3F 中央天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.301', mac: '74:83:C2:3F:01:01', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 46)', owner: '資訊部', status: 'online', pos: { x: 4, z: 2 }, rotationY: 0, scale: 1, notes: '研發部無線網路' },
        { id: '3f-pc-01', kind: 'device', category: 'pc', floor: '3F', name: 'PC-3F-RD01', assetId: 'WKS-3F-001', zone: '3F 中央研發區', deviceType: '研發工作站桌電', ip: '10.3.172.101', mac: 'D8:BB:C1:3F:01:01', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 1)', owner: '研發部', status: 'online', pos: { x: 1, z: 0 }, rotationY: 0, scale: 1, notes: '主力開發工作站' },
        { id: '3f-pc-02', kind: 'device', category: 'pc', floor: '3F', name: 'PC-3F-QA02', assetId: 'WKS-3F-002', zone: '3F 測試實驗室', deviceType: '自動化測試桌電', ip: '10.3.172.102', mac: 'D8:BB:C1:3F:01:02', vlan: 'VLAN 172', uplink: '3F-Hub-SW01 (Port 2)', owner: '品保部', status: 'maintenance', pos: { x: -10, z: 5 }, rotationY: 0, scale: 1, notes: '系統維護中' },

        // ================= 4F 四樓：財務會計、人資法務與平面圖空間 =================
        { id: '4f-wall-1', kind: 'structure', category: 'wall', floor: '4F', name: '財務部門禁隔間', assetId: 'STR-4F-01', zone: '4F 財務室', pos: { x: 0, z: -2 }, rotationY: 90, scale: 1.5, notes: '獨立門禁管制區' },
        { id: '4f-desk-1', kind: 'structure', category: 'desk_cluster', floor: '4F', name: '財務會計四人桌組', assetId: 'DSK-4F-01', zone: '4F 財務區', pos: { x: 6, z: -5 }, rotationY: 0, scale: 1, notes: 'ERP 財務座位區' },
        { id: '4f-desk-2', kind: 'structure', category: 'desk_cluster', floor: '4F', name: '人資管理四人桌組', assetId: 'DSK-4F-02', zone: '4F 人資區', pos: { x: -4, z: 4 }, rotationY: 0, scale: 1, notes: '人資行政座位區' },
        // [平面圖新增空間 - 4F] 依 4F 平面圖標示與隔間新增
        { id: '4f-wall-tl-1', kind: 'structure', category: 'wall', floor: '4F', name: '4F 左上隔間一', assetId: 'STR-4F-TL1', zone: '4F 左上隔間', pos: { x: -12.5, z: -6.5 }, rotationY: 0, scale: 0.85, notes: '4F 平面圖左上隔間' },
        { id: '4f-wall-tl-2', kind: 'structure', category: 'wall', floor: '4F', name: '4F 左上隔間二', assetId: 'STR-4F-TL2', zone: '4F 左上隔間', pos: { x: -12.5, z: -3.5 }, rotationY: 0, scale: 0.85, notes: '4F 平面圖左上隔間' },
        { id: '4f-rm-wc-1', kind: 'structure', category: 'meeting_room', floor: '4F', name: '4F 廁所 (W.C 上)', assetId: 'RM-4F-WC1', zone: '4F 左側洗手間', pos: { x: -12.5, z: -0.5 }, rotationY: 0, scale: 0.65, inUse: false, notes: '4F 平面圖左側上方 W.C' },
        { id: '4f-rm-wc-2', kind: 'structure', category: 'meeting_room', floor: '4F', name: '4F 廁所 (W.C 下)', assetId: 'RM-4F-WC2', zone: '4F 左側洗手間', pos: { x: -12.5, z: 2.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '4F 平面圖左側下方 W.C' },
        { id: '4f-wall-stair-l', kind: 'structure', category: 'wall', floor: '4F', name: '4F 左下樓梯與電梯區', assetId: 'STR-4F-STL', zone: '4F 左下梯廳', pos: { x: -12.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '4F 平面圖左下樓梯與電梯區' },
        { id: '4f-wall-stair-r', kind: 'structure', category: 'wall', floor: '4F', name: '4F 右下樓梯與電梯區', assetId: 'STR-4F-STR', zone: '4F 右下梯廳', pos: { x: 10.5, z: 7.5 }, rotationY: 0, scale: 0.85, notes: '4F 平面圖右下樓梯與電梯區' },
        { id: '4f-rm-pai-top', kind: 'structure', category: 'meeting_room', floor: '4F', name: '4F 右側「排」區 (上)', assetId: 'RM-4F-PT', zone: '4F 右側排區', pos: { x: 12.5, z: -1.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '4F 平面圖右側上方標示「排」區域' },
        { id: '4f-rm-pai-bot', kind: 'structure', category: 'meeting_room', floor: '4F', name: '4F 右側「排」區 (下)', assetId: 'RM-4F-PB', zone: '4F 右側排區', pos: { x: 12.5, z: 3.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '4F 平面圖右側下方標示「排」區域' },
        { id: '4f-wall-tr-1', kind: 'structure', category: 'wall', floor: '4F', name: '4F 右上隔間一', assetId: 'STR-4F-TR1', zone: '4F 右上隔間', pos: { x: 10.5, z: -7.5 }, rotationY: 0, scale: 0.85, notes: '4F 平面圖右上隔間' },
        { id: '4f-wall-tr-2', kind: 'structure', category: 'wall', floor: '4F', name: '4F 右上隔間二', assetId: 'STR-4F-TR2', zone: '4F 右上隔間', pos: { x: 12.5, z: -7.5 }, rotationY: 90, scale: 0.85, notes: '4F 平面圖右上隔間' },

        // 4F 原有設備
        { id: '4f-sw-01', kind: 'device', category: 'switch', floor: '4F', name: '4F-Hub-SW01 (24埠)', assetId: 'NET-4F-001', zone: '4F 弱電管道間', deviceType: '24埠 Hub 交換器', portCount: 24, ip: '10.3.10.401', mac: '3C:5A:B4:4F:00:01', vlan: 'VLAN 60', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '四樓辦公交換器' },
        { id: '4f-pc-01', kind: 'device', category: 'pc', floor: '4F', name: 'PC-4F-FIN01', assetId: 'WKS-4F-001', zone: '4F 財務區', deviceType: '財務會計專用桌電', ip: '10.3.60.410', mac: 'D8:BB:C1:4F:01:01', vlan: 'VLAN 60', uplink: '4F-Hub-SW01 (Port 1)', owner: '財務部', status: 'online', pos: { x: 5, z: -6 }, rotationY: 0, scale: 1, notes: 'ERP 財務系統專用' },
        { id: '4f-ap-01', kind: 'device', category: 'ap', floor: '4F', name: 'AP-4F-HR-Zone', assetId: 'WLS-4F-001', zone: '4F 人資區天花板', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.401', mac: '74:83:C2:4F:01:01', vlan: 'VLAN 60', uplink: '4F-Hub-SW01 (Port 22)', owner: '資訊部', status: 'online', pos: { x: -4, z: 3 }, rotationY: 0, scale: 1, notes: '四樓無線網路覆蓋' },

        // ================= 5F 五樓：高階主管、戰情會議室與平面圖空間 =================
        { id: '5f-room-1', kind: 'structure', category: 'meeting_room', floor: '5F', name: '501 董事會會議室', assetId: 'RM-5F-501', zone: '5F 會議區', pos: { x: 5, z: 3 }, rotationY: 0, scale: 1.25, inUse: false, notes: '大型視訊會議室' },
        { id: '5f-wall-1', kind: 'structure', category: 'wall', floor: '5F', name: '總經理辦公室隔間', assetId: 'STR-5F-01', zone: '5F 西北角', pos: { x: -5, z: -3 }, rotationY: 90, scale: 1.1, notes: '主管獨立辦公室' },
        // [平面圖新增空間 - 5F] 依 5F 平面圖標示與隔間新增
        { id: '5f-rm-fo-hd', kind: 'structure', category: 'meeting_room', floor: '5F', name: '5F 弱電/機櫃室 (FO/HD)', assetId: 'RM-5F-FOHD', zone: '5F 左上弱電區', pos: { x: -8.5, z: -8.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '5F 平面圖左上角標示 FO / HD 區塊' },
        { id: '5f-rm-g', kind: 'structure', category: 'meeting_room', floor: '5F', name: '5F 左上 G 標示空間', assetId: 'RM-5F-G', zone: '5F 左上隔間', pos: { x: -12.0, z: -8.0 }, rotationY: 0, scale: 0.65, inUse: false, notes: '5F 平面圖左上含 G 符號空間' },
        { id: '5f-wall-l-1', kind: 'structure', category: 'wall', floor: '5F', name: '5F 左側上方隔間', assetId: 'STR-5F-L1', zone: '5F 左側隔間', pos: { x: -12.0, z: -5.5 }, rotationY: 0, scale: 0.85, notes: '5F 平面圖左側 G 旁下方隔間' },
        { id: '5f-wall-l-2', kind: 'structure', category: 'wall', floor: '5F', name: '5F 左側中段隔間', assetId: 'STR-5F-L2', zone: '5F 左側隔間', pos: { x: -12.0, z: -2.5 }, rotationY: 0, scale: 0.85, notes: '5F 平面圖左側中段隔間' },
        { id: '5f-rm-l-big', kind: 'structure', category: 'meeting_room', floor: '5F', name: '5F 左側大型隔間', assetId: 'RM-5F-LBIG', zone: '5F 左側大型空間', pos: { x: -12.0, z: 1.5 }, rotationY: 0, scale: 0.95, inUse: false, notes: '5F 平面圖左側較大獨立隔間' },
        { id: '5f-wall-stair-l', kind: 'structure', category: 'wall', floor: '5F', name: '5F 左下小間與樓梯/電梯區', assetId: 'STR-5F-STL', zone: '5F 左下梯廳', pos: { x: -12.0, z: 7.0 }, rotationY: 0, scale: 0.85, notes: '5F 平面圖左下小間及樓梯/電梯區' },
        { id: '5f-rm-right', kind: 'structure', category: 'meeting_room', floor: '5F', name: '5F 右側突出獨立房間', assetId: 'RM-5F-R', zone: '5F 右側獨立室', pos: { x: 11.5, z: -1.5 }, rotationY: 0, scale: 0.85, inUse: false, notes: '5F 平面圖右側突出區塊獨立房間' },

        // 5F 原有設備
        { id: '5f-sw-01', kind: 'device', category: 'switch', floor: '5F', name: '5F-Hub-SW01 (12埠)', assetId: 'NET-5F-001', zone: '5F 弱電管道間', deviceType: '12埠 Hub 交換器', portCount: 12, ip: '10.3.10.501', mac: '3C:5A:B4:5F:00:01', vlan: 'VLAN 60', uplink: 'B1-Core-Rack-01 (Vertical Fiber)', owner: '資訊部', status: 'online', pos: { x: -11, z: -7 }, rotationY: 0, scale: 1, notes: '五樓 12 孔位交換器' },
        { id: '5f-ap-01', kind: 'device', category: 'ap', floor: '5F', name: 'AP-5F-Boardroom', assetId: 'WLS-5F-001', zone: '501 董事會會議室', deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.501', mac: '74:83:C2:5F:01:01', vlan: 'VLAN 60', uplink: '5F-Hub-SW01 (Port 10)', owner: '資訊部', status: 'online', pos: { x: 5, z: 3 }, rotationY: 0, scale: 1, notes: '會議室無線基地台' },
        { id: '5f-nb-01', kind: 'device', category: 'laptop', floor: '5F', name: 'NB-5F-CEO', assetId: 'LTP-5F-001', zone: '5F 總經理室', deviceType: '主管專用筆電', ip: '10.3.60.510', mac: '9C:B6:D0:5F:01:01', vlan: 'VLAN 60', uplink: 'AP-5F-Boardroom', owner: '總經理室', status: 'online', pos: { x: -9, z: -2 }, rotationY: 0, scale: 1, notes: '高階主管行動辦公筆電' }
    ];

    items.forEach(item => ensureSwitchPorts(item));

    const links = [
        // B1 核心與垂直光纖骨幹 (貫穿 B1 -> 1F -> 2F -> 3F -> 4F -> 5F)
        { id: 'lnk-01', from: 'b1-fw-01', to: 'b1-rack-01', type: 'fiber' },
        { id: 'lnk-02', from: 'b1-rack-01', to: 'b1-rack-02', type: 'fiber' },
        { id: 'lnk-03', from: 'b1-rack-01', to: '1f-rack-01', type: 'fiber' },
        { id: 'lnk-04', from: '1f-rack-01', to: '2f-sw-01', type: 'fiber' },
        { id: 'lnk-05', from: '2f-sw-01', to: '3f-rack-01', type: 'fiber' },
        { id: 'lnk-06', from: '3f-rack-01', to: '4f-sw-01', type: 'fiber' },
        { id: 'lnk-07', from: '4f-sw-01', to: '5f-sw-01', type: 'fiber' },

        // B1 內部連線
        { id: 'lnk-b1-0', from: 'b1-rack-01', to: 'b1-sw-core', type: 'fiber' },
        { id: 'lnk-b1-1', from: 'b1-sw-core', to: 'b1-sw-01', type: 'fiber' },
        { id: 'lnk-b1-2', from: 'b1-sw-01', to: 'b1-ap-01', type: 'cat6' },
        { id: 'lnk-b1-3', from: 'b1-sw-01', to: 'b1-pc-01', type: 'cat6' },

        // 1F 內部連線
        { id: 'lnk-1f-1', from: '1f-rack-01', to: '1f-sw-01', type: 'fiber' },
        { id: 'lnk-1f-2', from: '1f-sw-01', to: '1f-ap-01', type: 'cat6' },
        { id: 'lnk-1f-3', from: '1f-sw-01', to: '1f-pc-01', type: 'cat6' },
        { id: 'lnk-1f-4', from: '1f-ap-01', to: '1f-nb-01', type: 'wifi' },

        // 2F 內部連線
        { id: 'lnk-2f-1', from: '2f-sw-01', to: '2f-ap-01', type: 'cat6' },
        { id: 'lnk-2f-2', from: '2f-sw-01', to: '2f-pc-01', type: 'cat6' },
        { id: 'lnk-2f-3', from: '2f-ap-01', to: '2f-nb-01', type: 'wifi' },

        // 3F 內部連線
        { id: 'lnk-3f-1', from: '3f-rack-01', to: '3f-sw-01', type: 'fiber' },
        { id: 'lnk-3f-2', from: '3f-sw-01', to: '3f-ap-01', type: 'cat6' },
        { id: 'lnk-3f-3', from: '3f-sw-01', to: '3f-pc-01', type: 'cat6' },
        { id: 'lnk-3f-4', from: '3f-sw-01', to: '3f-pc-02', type: 'cat6' },

        // 4F 內部連線
        { id: 'lnk-4f-1', from: '4f-sw-01', to: '4f-pc-01', type: 'cat6' },
        { id: 'lnk-4f-2', from: '4f-sw-01', to: '4f-ap-01', type: 'cat6' },

        // 5F 內部連線
        { id: 'lnk-5f-1', from: '5f-sw-01', to: '5f-ap-01', type: 'cat6' },
        { id: 'lnk-5f-2', from: '5f-ap-01', to: '5f-nb-01', type: 'wifi' }
    ];

    const bookings = [
        { id: 'bk-init-1', roomId: '3f-room-1', topic: '系統架構與產線測試週會', applicant: '張工程師 (研發部)', startTime: '15:30', endTime: '17:30', active: true }
    ];

    return {
        floors: JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
        floorZones: [],
        items,
        links,
        bookings,
        supportTickets: []
    };
}

let buildingState = loadInitialState();

function loadInitialState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && Array.isArray(parsed.items) && Array.isArray(parsed.links)) {
                parsed.items.forEach(item => ensureSwitchPorts(item));
                if (!Array.isArray(parsed.floors) || parsed.floors.length !== DEFAULT_FLOOR_CONFIG.length) {
                    parsed.floors = JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG));
                }
                if (!Array.isArray(parsed.floorZones)) {
                    parsed.floorZones = [];
                }
                if (!Array.isArray(parsed.bookings)) {
                    parsed.bookings = [];
                }
                if (!Array.isArray(parsed.supportTickets)) {
                    parsed.supportTickets = [];
                }
                return parsed;
            }
        }
    } catch (e) {
        console.warn('讀取 localStorage 失敗，使用預設資料', e);
    }
    return createDefaultBuildingData();
}

function persistState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(buildingState));
    } catch (e) {
        console.error('儲存狀態失敗', e);
    }
    if (fbDb && isLocalAuthenticated && !isApplyingRemoteUpdate) {
        fbDb.collection('dingzhuan_network').doc('main_building')
            .set(JSON.parse(JSON.stringify(buildingState)))
            .catch(err => console.warn('雲端同步寫入失敗:', err.message));
    }
}

function getFloorMeta(floorId) {
    return buildingState.floors.find(f => f.id === floorId) || DEFAULT_FLOOR_CONFIG.find(f => f.id === floorId) || { id: floorId, shortName: floorId, name: floorId, yExploded: 0, color: 0x38bdf8 };
}

// =========================================================================
// 1-B. 各樓層八方位（含斜對角）擴充區域管理、獨立命名與點擊鏡頭跳轉
// =========================================================================
const DIRECTION_LABELS = {
    left: '左側擴充區',
    right: '右側擴充區',
    front: '前方擴充區',
    back: '後方擴充區',
    'back-left': '左後斜角區',
    'back-right': '右後斜角區',
    'front-left': '左前斜角區',
    'front-right': '右前斜角區'
};

let zoneBannerMeshesForRaycast = [];

function getFloorZones(floorId) {
    if (!Array.isArray(buildingState.floorZones)) buildingState.floorZones = [];
    return buildingState.floorZones.filter(z => z.floor === floorId);
}

function getFloorWalkableBounds(floorId) {
    let minX = -BASE_SLAB_W / 2 + 1.0;
    let maxX = BASE_SLAB_W / 2 - 1.0;
    let minZ = -BASE_SLAB_D / 2 + 1.0;
    let maxZ = BASE_SLAB_D / 2 - 1.0;

    getFloorZones(floorId).forEach(z => {
        minX = Math.min(minX, z.cx - z.w / 2 + 0.8);
        maxX = Math.max(maxX, z.cx + z.w / 2 - 0.8);
        minZ = Math.min(minZ, z.cz - z.d / 2 + 0.8);
        maxZ = Math.max(maxZ, z.cz + z.d / 2 - 0.8);
    });

    return { minX, maxX, minZ, maxZ };
}

function addFloorZone(direction) {
    if (currentFloorMode === 'ALL') {
        showToast('請先在上方切換至單一樓層（例如 1F 或 3F），再新增區域！', 'warning');
        return;
    }

    const floorId = currentFloorMode;
    const fMeta = getFloorMeta(floorId);
    const existingSameDir = getFloorZones(floorId).filter(z => z.direction === direction);
    const tier = existingSameDir.length;

    let w = ZONE_EXT_STEP_W;
    let d = ZONE_EXT_STEP_D;
    let cx = 0;
    let cz = 0;

    if (direction === 'left') {
        w = ZONE_EXT_STEP_W;
        d = BASE_SLAB_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = 0;
    } else if (direction === 'right') {
        w = ZONE_EXT_STEP_W;
        d = BASE_SLAB_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = 0;
    } else if (direction === 'front') {
        w = BASE_SLAB_W;
        d = ZONE_EXT_STEP_D;
        cx = 0;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back') {
        w = BASE_SLAB_W;
        d = ZONE_EXT_STEP_D;
        cx = 0;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back-left') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'back-right') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = -BASE_SLAB_D / 2 - ZONE_EXT_STEP_D / 2 - tier * ZONE_EXT_STEP_D;
    } else if (direction === 'front-left') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = -BASE_SLAB_W / 2 - ZONE_EXT_STEP_W / 2 - tier * ZONE_EXT_STEP_W;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    } else if (direction === 'front-right') {
        w = ZONE_EXT_STEP_W;
        d = ZONE_EXT_STEP_D;
        cx = BASE_SLAB_W / 2 + ZONE_EXT_STEP_W / 2 + tier * ZONE_EXT_STEP_W;
        cz = BASE_SLAB_D / 2 + ZONE_EXT_STEP_D / 2 + tier * ZONE_EXT_STEP_D;
    }

    const newZone = {
        id: `fzone-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        floor: floorId,
        direction,
        name: `${fMeta.shortName}-${DIRECTION_LABELS[direction] || direction}${tier + 1}`,
        cx,
        cz,
        w,
        d
    };

    buildingState.floorZones.push(newZone);
    persistState();
    renderFloorZonesList();
    rebuildFullScene();
    focusFloorZone(newZone.id);
    showToast(`已新增「${newZone.name}」，可獨立命名或拖曳/放置設備`);
}

function renameFloorZone(zoneId, newName) {
    const z = (buildingState.floorZones || []).find(item => item.id === zoneId);
    if (!z) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    z.name = trimmed;
    persistState();
    rebuildFullScene();
    showToast(`已更新區域名稱為「${trimmed}」`);
}

function removeFloorZone(zoneId) {
    buildingState.floorZones = (buildingState.floorZones || []).filter(z => z.id !== zoneId);
    persistState();
    renderFloorZonesList();
    rebuildFullScene();
    showToast('已移除該擴充區域');
}

// 點擊區域方格或立牌將鏡頭畫面帶到該區域
function focusFloorZone(zoneId) {
    if (zoneId === 'CENTER') {
        const targetFloor = currentFloorMode === 'ALL' ? '1F' : currentFloorMode;
        if (currentFloorMode === 'ALL') {
            setFloorMode(targetFloor);
        }
        const baseY = getFloorBaseY(targetFloor);
        targetLookAt = new THREE.Vector3(0, baseY + 0.5, 0);
        targetCamPos = new THREE.Vector3(18, baseY + 20, 22);
        showToast(`鏡頭已帶至 ${getFloorMeta(targetFloor).shortName} 主樓板`);
        return;
    }

    const z = (buildingState.floorZones || []).find(item => item.id === zoneId);
    if (!z) return;

    if (currentFloorMode !== 'ALL' && currentFloorMode !== z.floor) {
        setFloorMode(z.floor);
    }

    const baseY = getFloorBaseY(z.floor);
    const distScale = Math.max(z.w, z.d) * 0.95 + 10;
    targetLookAt = new THREE.Vector3(z.cx, baseY + 0.5, z.cz);
    targetCamPos = new THREE.Vector3(z.cx + distScale * 0.65, baseY + distScale * 0.75, z.cz + distScale * 0.75);
    showToast(`鏡頭已帶至「${z.name}」`);
}

function renderFloorZonesList() {
    const listEl = document.getElementById('floor-zones-list');
    const badgeEl = document.getElementById('floor-ext-count-badge');
    if (!listEl || !badgeEl) return;

    if (currentFloorMode === 'ALL') {
        const total = (buildingState.floorZones || []).length;
        badgeEl.textContent = `全棟共 ${total} 區`;
        listEl.innerHTML = total === 0
            ? '<div class="text-[10px] text-slate-500 text-center py-1">全棟目前無額外擴充區域</div>'
            : (buildingState.floorZones || []).map(z => `
                <div onclick="focusFloorZone('${z.id}')" class="flex items-center justify-between gap-1 bg-slate-950/80 hover:bg-sky-950/70 px-2 py-1 rounded border border-slate-800 text-[10px] cursor-pointer transition" title="點擊把鏡頭帶到此區域">
                    <span class="text-emerald-300 font-bold shrink-0">[${escapeHtml(getFloorMeta(z.floor).shortName)}]</span>
                    <span class="text-slate-200 truncate flex-1">${escapeHtml(z.name)}</span>
                    <i class="fa-solid fa-crosshairs text-sky-400 shrink-0"></i>
                </div>
            `).join('');
        return;
    }

    const zones = getFloorZones(currentFloorMode);
    badgeEl.textContent = `本層 ${zones.length} 區`;

    if (zones.length === 0) {
        listEl.innerHTML = '<div class="text-[10px] text-slate-500 text-center py-1">點擊上方方向鍵新增區域</div>';
        return;
    }

    listEl.innerHTML = zones.map(z => `
        <div class="flex items-center justify-between gap-1 bg-slate-950/85 hover:bg-slate-900 px-1.5 py-1 rounded border border-slate-700/80 text-[10px]">
            <button type="button" onclick="focusFloorZone('${z.id}')" class="px-1.5 py-0.5 rounded bg-sky-950/90 hover:bg-sky-700 text-sky-300 hover:text-white border border-sky-700/60 shrink-0 transition" title="點擊把鏡頭帶到「${escapeHtml(z.name)}」">
                <i class="fa-solid fa-location-crosshairs"></i>
            </button>
            <input type="text" value="${escapeHtml(z.name)}" onchange="renameFloorZone('${z.id}', this.value)" class="bg-transparent text-slate-200 focus:bg-slate-900 focus:px-1 rounded focus:text-white focus:outline-none truncate flex-1 font-medium" title="輸入可獨立修改此區域名稱">
            <button type="button" onclick="removeFloorZone('${z.id}')" class="text-rose-400 hover:text-rose-300 px-1 shrink-0" title="刪除此區域">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>
    `).join('');
}

// =========================================================================
// 1-C. 桌上型電腦使用者舉手回報問題與 IT 端接收中心
// =========================================================================
if (!Array.isArray(buildingState.supportTickets)) {
    buildingState.supportTickets = [];
}

function getActiveTicketForDevice(deviceId) {
    return (buildingState.supportTickets || []).find(t => t.deviceId === deviceId && t.status === 'open') || null;
}

function updatePcRaiseHandUI(item) {
    const box = document.getElementById('pc-raise-hand-box');
    if (!box) return;

    if (!item || item.category !== 'pc') {
        box.classList.add('hidden');
        return;
    }

    box.classList.remove('hidden');
    const activeTicket = getActiveTicketForDevice(item.id);
    const badge = document.getElementById('pc-hand-status-badge');

    if (activeTicket) {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/25 text-rose-200 border border-rose-500/50 animate-pulse';
        badge.textContent = `✋ 舉手中 (${activeTicket.userName})`;
        document.getElementById('hand-user-name').value = activeTicket.userName || '';
        document.getElementById('hand-user-ext').value = activeTicket.userExt || '';
        document.getElementById('hand-issue-point').value = activeTicket.issuePoint || '';
        document.getElementById('hand-issue-detail').value = activeTicket.issueDetail || '';
    } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-600';
        badge.textContent = '未舉手';
        document.getElementById('hand-issue-point').value = '';
        document.getElementById('hand-issue-detail').value = '';
    }
}

function submitPcRaiseHand(event) {
    event.preventDefault();
    const deviceId = document.getElementById('edit-id').value;
    const pcItem = buildingState.items.find(i => i.id === deviceId && i.category === 'pc');
    if (!pcItem) {
        showToast('請先選取一台桌上型電腦再進行舉手回報', 'warning');
        return;
    }

    const userName = document.getElementById('hand-user-name').value.trim();
    const userExt = document.getElementById('hand-user-ext').value.trim();
    const issuePoint = document.getElementById('hand-issue-point').value.trim();
    const issueDetail = document.getElementById('hand-issue-detail').value.trim();

    if (!userName || !issuePoint) return;

    const existing = getActiveTicketForDevice(deviceId);
    if (existing) {
        existing.userName = userName;
        existing.userExt = userExt;
        existing.issuePoint = issuePoint;
        existing.issueDetail = issueDetail;
        existing.updatedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    } else {
        buildingState.supportTickets.unshift({
            id: `tkt-${Date.now()}`,
            deviceId: pcItem.id,
            deviceName: pcItem.name,
            floor: pcItem.floor,
            zone: pcItem.zone || '',
            ip: pcItem.ip || '',
            userName,
            userExt,
            issuePoint,
            issueDetail,
            status: 'open',
            createdAt: new Date().toLocaleTimeString('zh-TW', { hour12: false })
        });
    }

    persistState();
    updateSupportBadgeAndModal();
    updatePcRaiseHandUI(pcItem);
    rebuildFullScene();
    selectItem(pcItem.id);
    showToast(`已送出舉手通知！IT 端已收到「${userName}」於 ${pcItem.name} 的問題：${issuePoint}`);
}

function resolvePcHandByDevice(deviceId) {
    let changed = false;
    (buildingState.supportTickets || []).forEach(t => {
        if (t.deviceId === deviceId && t.status === 'open') {
            t.status = 'resolved';
            t.resolvedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
            changed = true;
        }
    });
    if (!changed) return;
    persistState();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    const item = buildingState.items.find(i => i.id === deviceId);
    if (item && selectedItemId === deviceId) {
        selectItem(deviceId);
    }
    showToast('已放下該桌電舉手狀態並通知 IT 端已處理');
}

function resolveTicketById(ticketId) {
    const t = (buildingState.supportTickets || []).find(item => item.id === ticketId);
    if (!t) return;
    t.status = 'resolved';
    t.resolvedAt = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    persistState();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    if (selectedItemId === t.deviceId) {
        const dev = buildingState.items.find(i => i.id === t.deviceId);
        if (dev) updatePcRaiseHandUI(dev);
    }
    showToast(`已標記「${t.userName}」的問題為已處理`);
}

function jumpToTicketDevice(ticketId) {
    const t = (buildingState.supportTickets || []).find(item => item.id === ticketId);
    if (!t) return;
    closeSupportTicketsModal();
    focusDeviceById(t.deviceId);
}

function openSupportTicketsModal() {
    renderSupportTicketsModal();
    document.getElementById('support-tickets-modal').classList.remove('hidden');
}

function closeSupportTicketsModal() {
    document.getElementById('support-tickets-modal').classList.add('hidden');
}

function updateSupportBadgeAndModal() {
    const openCount = (buildingState.supportTickets || []).filter(t => t.status === 'open').length;
    const badge = document.getElementById('it-ticket-count-badge');
    if (badge) badge.textContent = String(openCount);

    const modal = document.getElementById('support-tickets-modal');
    if (modal && !modal.classList.contains('hidden')) {
        renderSupportTicketsModal();
    }
}

function renderSupportTicketsModal() {
    const listEl = document.getElementById('support-tickets-list');
    if (!listEl) return;

    const tickets = buildingState.supportTickets || [];
    if (tickets.length === 0) {
        listEl.innerHTML = '<div class="p-6 text-center text-slate-400">目前尚無桌電使用者舉手回報紀錄</div>';
        return;
    }

    listEl.innerHTML = tickets.map(t => {
        const isOpen = t.status === 'open';
        const fShort = getFloorMeta(t.floor).shortName;
        return `
            <div class="p-3.5 rounded-xl border ${isOpen ? 'bg-rose-950/35 border-rose-500/60' : 'bg-slate-900/75 border-slate-700/80'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isOpen ? 'bg-rose-500 text-white' : 'bg-emerald-700 text-emerald-100'}">
                            ${isOpen ? '✋ 舉手中' : '✔ 已處理'}
                        </span>
                        <span class="font-bold text-white text-sm">問題點：${escapeHtml(t.issuePoint)}</span>
                        <span class="text-[11px] text-slate-400 font-mono">(${escapeHtml(t.createdAt)})</span>
                    </div>
                    <div class="text-slate-200">
                        <strong class="text-sky-300">使用者資訊：</strong>${escapeHtml(t.userName)}${t.userExt ? ` ｜ ${escapeHtml(t.userExt)}` : ''}
                        <span class="text-slate-500 mx-1">|</span>
                        <strong class="text-amber-300">機台位置：</strong>[${escapeHtml(fShort)}] ${escapeHtml(t.deviceName)}${t.zone ? ` (${escapeHtml(t.zone)})` : ''}${t.ip ? ` · IP: ${escapeHtml(t.ip)}` : ''}
                    </div>
                    ${t.issueDetail ? `<div class="text-slate-400 text-[11px]">說明：${escapeHtml(t.issueDetail)}</div>` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="jumpToTicketDevice('${t.id}')" class="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold transition flex items-center gap-1">
                        <i class="fa-solid fa-crosshairs"></i> 定位
                    </button>
                    ${isOpen ? `
                        <button type="button" onclick="resolveTicketById('${t.id}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition">
                            已處理
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// =========================================================================
// 2. Three.js 引擎與互動狀態變數
// =========================================================================
let scene, camera, renderer, controls;
let raycaster, mouse;

let floorsGroup = new THREE.Group();
let itemsGroup = new THREE.Group();
let cablesGroup = new THREE.Group();
let floorPlanesForRaycast = [];

let objectEntryMap = {};
let interactiveMeshes = [];
let animatedPackets = [];

let currentFloorMode = 'ALL';
let editorMode = 'select';
let placingCategory = null;
let ghostPreviewMesh = null;
let selectedItemId = null;
let connectSourceId = null;

let isDraggingItem = false;
let dragTargetId = null;
let dragOffset = new THREE.Vector3();

let showCables = true;
let showLabels = true;
let showWalls = true;

let targetCamPos = null;
let targetLookAt = null;
let activeSwitchModalId = null;

// =========================================================================
// 3. 初始化 Three.js 場景
// =========================================================================
function initThree() {
    if (isThreeInitialized) return;
    if (typeof THREE === 'undefined') {
        throw new Error('Three.js 載入失敗，請檢查網路連線');
    }

    const container = document.getElementById('canvas-container');

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.0045);

    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 500);
    camera.position.set(36, 38, 44);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    if (typeof THREE.OrbitControls !== 'undefined') {
        controls = new THREE.OrbitControls(camera, renderer.domElement);
        controls.target.set(0, 14, 0);
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.maxPolarAngle = Math.PI / 2 - 0.02;
        controls.minDistance = 4;
        controls.maxDistance = 200;
    } else {
        controls = {
            target: new THREE.Vector3(0, 14, 0),
            enabled: true,
            update: function () { camera.lookAt(this.target); }
        };
    }

    setupLights();

    scene.add(floorsGroup);
    scene.add(itemsGroup);
    scene.add(cablesGroup);

    raycaster = new THREE.Raycaster();
    mouse = new THREE.Vector2();

    renderFloorNavigationUI();
    renderFloorZonesList();
    updateSupportBadgeAndModal();
    rebuildFullScene();

    window.addEventListener('resize', onWindowResize);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);

    isThreeInitialized = true;
    animate();
}

function setupLights() {
    const ambient = new THREE.AmbientLight(0x94a3b8, 0.78);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xf8fafc, 0.9);
    dirLight.position.set(28, 65, 25);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 180;
    const d = 50;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    const cyanLight = new THREE.PointLight(0x38bdf8, 0.75, 130);
    cyanLight.position.set(-14, 25, -10);
    scene.add(cyanLight);

    const indigoLight = new THREE.PointLight(0x818cf8, 0.55, 130);
    indigoLight.position.set(14, 15, 10);
    scene.add(indigoLight);
}

function getFloorBaseY(floorId) {
    if (currentFloorMode !== 'ALL') return 0;
    const cfg = getFloorMeta(floorId);
    return cfg ? cfg.yExploded : 0;
}

function isFloorVisible(floorId) {
    return currentFloorMode === 'ALL' || currentFloorMode === floorId;
}

// 動態渲染頂部樓層按鈕列與右側樓層下拉選單（支持自訂樓層命名）
function renderFloorNavigationUI() {
    const navBox = document.getElementById('floor-nav-buttons');
    if (navBox) {
        const ordered = [...buildingState.floors].reverse(); // 5F -> B1
        navBox.innerHTML = ordered.map(f => {
            const isActive = currentFloorMode === f.id;
            const activeCls = isActive ? 'bg-sky-600 text-white shadow' : (f.id === 'B1' ? 'text-amber-300 hover:bg-slate-800' : 'text-slate-300 hover:bg-slate-800');
            return `<button onclick="setFloorMode('${f.id}')" ondblclick="openFloorRenameModal()" id="floor-btn-${f.id}" title="${escapeHtml(f.name)} (雙擊可更改樓層命名)" class="floor-btn px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${activeCls}">${escapeHtml(f.shortName)}</button>`;
        }).join('');
    }

    const editFloorSel = document.getElementById('edit-floor');
    if (editFloorSel) {
        const prevVal = editFloorSel.value;
        editFloorSel.innerHTML = buildingState.floors.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');
        if (prevVal) editFloorSel.value = prevVal;
    }
}

// =========================================================================
// 4. 重建全棟樓層地板（含八方位擴充區域與可點擊標牌）、3D 設備/空間物件與網路連線
// =========================================================================
function rebuildFullScene() {
    clearThreeGroup(floorsGroup);
    clearThreeGroup(itemsGroup);
    clearThreeGroup(cablesGroup);
    document.getElementById('labels-container').innerHTML = '';

    floorPlanesForRaycast = [];
    zoneBannerMeshesForRaycast = [];
    objectEntryMap = {};
    interactiveMeshes = [];
    animatedPackets = [];

    buildFloorSlabs();

    buildingState.items.forEach(item => {
        if (!isFloorVisible(item.floor)) return;
        createItem3DObject(item);
    });

    buildAllConnections();

    if (selectedItemId && objectEntryMap[selectedItemId]) {
        objectEntryMap[selectedItemId].labelEl.classList.add('selected');
    }

    updateStatistics();
}

function clearThreeGroup(group) {
    while (group.children.length > 0) {
        group.remove(group.children[0]);
    }
}

function buildFloorSlabs() {
    const slabW = BASE_SLAB_W, slabD = BASE_SLAB_D;

    buildingState.floors.forEach(f => {
        if (!isFloorVisible(f.id)) return;
        const baseY = getFloorBaseY(f.id);

        const slabGeo = new THREE.BoxGeometry(slabW, 0.35, slabD);
        const slabMat = new THREE.MeshStandardMaterial({
            color: 0x0f172a,
            roughness: 0.75,
            metalness: 0.25,
            transparent: currentFloorMode === 'ALL',
            opacity: currentFloorMode === 'ALL' ? 0.88 : 1.0
        });
        const slabMesh = new THREE.Mesh(slabGeo, slabMat);
        slabMesh.position.set(0, baseY - 0.18, 0);
        slabMesh.receiveShadow = true;
        floorsGroup.add(slabMesh);

        const hitPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(slabW, slabD),
            new THREE.MeshBasicMaterial({ visible: false })
        );
        hitPlane.rotation.x = -Math.PI / 2;
        hitPlane.position.set(0, baseY + 0.01, 0);
        hitPlane.userData.floorId = f.id;
        hitPlane.userData.baseY = baseY;
        hitPlane.userData.zoneName = '';
        floorsGroup.add(hitPlane);
        floorPlanesForRaycast.push(hitPlane);

        const grid = new THREE.GridHelper(slabW, slabW, 0x1e293b, 0x151e30);
        grid.position.set(0, baseY + 0.01, 0);
        grid.scale.set(1, 1, slabD / slabW);
        floorsGroup.add(grid);

        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(slabW, 0.36, slabD));
        const edgeMat = new THREE.LineBasicMaterial({ color: f.color, transparent: true, opacity: 0.55 });
        const border = new THREE.LineSegments(edges, edgeMat);
        border.position.set(0, baseY - 0.18, 0);
        floorsGroup.add(border);

        const floorSign = createFloorBannerMesh(f.name, f.color);
        floorSign.position.set(-slabW / 2 - 0.3, baseY + 0.9, slabD / 2 - 2.5);
        floorSign.rotation.y = -Math.PI / 2;
        floorsGroup.add(floorSign);

        const riserGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(3.2, 0.05, 3.2));
        const riserMat = new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.75 });
        const riserBox = new THREE.LineSegments(riserGeo, riserMat);
        riserBox.position.set(-11, baseY + 0.03, -7);
        floorsGroup.add(riserBox);

        const floorZones = getFloorZones(f.id);
        floorZones.forEach(z => {
            const isDiag = String(z.direction || '').includes('-');
            const borderHex = isDiag ? 0x2dd4bf : 0x10b981;

            const zSlabGeo = new THREE.BoxGeometry(z.w, 0.35, z.d);
            const zSlabMat = new THREE.MeshStandardMaterial({
                color: isDiag ? 0x09242b : 0x0b1d2e,
                roughness: 0.72,
                metalness: 0.28,
                transparent: currentFloorMode === 'ALL',
                opacity: currentFloorMode === 'ALL' ? 0.88 : 1.0
            });
            const zMesh = new THREE.Mesh(zSlabGeo, zSlabMat);
            zMesh.position.set(z.cx, baseY - 0.18, z.cz);
            zMesh.receiveShadow = true;
            floorsGroup.add(zMesh);

            const zHitPlane = new THREE.Mesh(
                new THREE.PlaneGeometry(z.w, z.d),
                new THREE.MeshBasicMaterial({ visible: false })
            );
            zHitPlane.rotation.x = -Math.PI / 2;
            zHitPlane.position.set(z.cx, baseY + 0.01, z.cz);
            zHitPlane.userData.floorId = f.id;
            zHitPlane.userData.baseY = baseY;
            zHitPlane.userData.zoneName = z.name;
            floorsGroup.add(zHitPlane);
            floorPlanesForRaycast.push(zHitPlane);

            const zGridSize = Math.max(z.w, z.d);
            const zGrid = new THREE.GridHelper(zGridSize, Math.round(zGridSize), 0x134e4a, 0x0f293a);
            zGrid.position.set(z.cx, baseY + 0.012, z.cz);
            zGrid.scale.set(z.w / zGridSize, 1, z.d / zGridSize);
            floorsGroup.add(zGrid);

            const zEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(z.w, 0.36, z.d));
            const zBorder = new THREE.LineSegments(zEdges, new THREE.LineBasicMaterial({ color: borderHex, transparent: true, opacity: 0.8 }));
            zBorder.position.set(z.cx, baseY - 0.18, z.cz);
            floorsGroup.add(zBorder);

            const zSign = createFloorBannerMesh(z.name, borderHex);
            zSign.scale.set(0.68, 0.68, 0.68);
            zSign.position.set(z.cx, baseY + 0.65, z.cz + z.d / 2 - 0.4);
            zSign.userData.zoneId = z.id;
            floorsGroup.add(zSign);
            zoneBannerMeshesForRaycast.push(zSign);
        });
    });

    if (currentFloorMode === 'ALL') {
        const minY = buildingState.floors[0].yExploded;
        const maxY = buildingState.floors[buildingState.floors.length - 1].yExploded + 3;
        const shaftH = maxY - minY;
        const shaftGeo = new THREE.BoxGeometry(3.0, shaftH, 3.0);
        const shaftMat = new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            transparent: true,
            opacity: 0.06,
            depthWrite: false
        });
        const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
        shaftMesh.position.set(-11, minY + shaftH / 2, -7);
        floorsGroup.add(shaftMesh);
    }
}

function createFloorBannerMesh(text, hexColor) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');

    const colorStr = '#' + hexColor.toString(16).padStart(6, '0');
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(6, 6, 628, 84);

    ctx.strokeStyle = colorStr;
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 628, 84);

    ctx.font = 'bold 28px "Inter", "Noto Sans TC", sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 320, 48);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
    return new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.1), mat);
}

// =========================================================================
// 5. 建立單一 3D 設備或空間模組模型
// =========================================================================
function createItem3DObject(item) {
    const baseY = getFloorBaseY(item.floor);
    const group = new THREE.Group();

    const localY = item.category === 'ap' ? 3.1 : 0;
    group.position.set(item.pos.x, baseY + localY, item.pos.z);
    group.rotation.y = THREE.MathUtils.degToRad(item.rotationY || 0);
    const s = item.scale || 1;
    group.scale.set(s, s, s);

    let statusLight = null;
    let anchorY = 1.8;
    let attachLocal = new THREE.Vector3(0, 0.5, 0);
    const activeTicket = item.category === 'pc' ? getActiveTicketForDevice(item.id) : null;

    switch (item.category) {
        case 'rack': {
            const w = 1.4, h = 3.0, d = 1.4;
            const body = new THREE.Mesh(
                new THREE.BoxGeometry(w, h, d),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 })
            );
            body.position.y = h / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            group.add(body);

            const glass = new THREE.Mesh(
                new THREE.BoxGeometry(0.06, h - 0.2, d - 0.2),
                new THREE.MeshPhysicalMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.3 })
            );
            glass.position.set(w / 2 + 0.02, h / 2, 0);
            group.add(glass);

            for (let i = 0; i < 5; i++) {
                const led = new THREE.Mesh(
                    new THREE.BoxGeometry(0.08, 0.07, d - 0.35),
                    new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x38bdf8 : 0x10b981 })
                );
                led.position.set(w / 2 + 0.01, 0.5 + i * 0.48, 0);
                group.add(led);
            }

            statusLight = createStatusSphere(0.24);
            statusLight.position.y = h + 0.25;
            group.add(statusLight);

            anchorY = h + 0.6;
            attachLocal.set(0, h - 0.25, 0);
            break;
        }

        case 'firewall': {
            const stand = new THREE.Mesh(
                new THREE.BoxGeometry(1.2, 1.1, 0.9),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
            );
            stand.position.y = 0.55;
            stand.castShadow = true;
            group.add(stand);

            const fwBox = new THREE.Mesh(
                new THREE.BoxGeometry(1.35, 0.34, 0.85),
                new THREE.MeshStandardMaterial({ color: 0xbe123c, metalness: 0.6, roughness: 0.25 })
            );
            fwBox.position.y = 1.26;
            fwBox.castShadow = true;
            group.add(fwBox);

            const ledBar = new THREE.Mesh(
                new THREE.BoxGeometry(1.12, 0.07, 0.88),
                new THREE.MeshBasicMaterial({ color: 0xfda4af })
            );
            ledBar.position.y = 1.26;
            group.add(ledBar);

            statusLight = createStatusSphere(0.2);
            statusLight.position.y = 1.65;
            group.add(statusLight);

            anchorY = 2.0;
            attachLocal.set(0, 1.26, 0);
            break;
        }

        case 'switch': {
            const stand = new THREE.Mesh(
                new THREE.BoxGeometry(1.0, 1.15, 0.8),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
            );
            stand.position.y = 0.58;
            stand.castShadow = true;
            group.add(stand);

            const swBox = new THREE.Mesh(
                new THREE.BoxGeometry(1.25, 0.28, 0.8),
                new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.6, roughness: 0.2 })
            );
            swBox.position.y = 1.28;
            swBox.castShadow = true;
            group.add(swBox);

            const ports = new THREE.Mesh(
                new THREE.BoxGeometry(1.08, 0.08, 0.83),
                new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
            );
            ports.position.y = 1.28;
            group.add(ports);

            statusLight = createStatusSphere(0.2);
            statusLight.position.y = 1.65;
            group.add(statusLight);

            anchorY = 2.0;
            attachLocal.set(0, 1.28, 0);
            break;
        }

        case 'ap': {
            const disc = new THREE.Mesh(
                new THREE.CylinderGeometry(0.5, 0.6, 0.16, 24),
                new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
            );
            disc.castShadow = true;
            group.add(disc);

            const ring = new THREE.Mesh(
                new THREE.TorusGeometry(0.3, 0.03, 12, 32),
                new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
            );
            ring.rotation.x = Math.PI / 2;
            ring.position.y = -0.08;
            group.add(ring);

            const coverage = new THREE.Mesh(
                new THREE.RingGeometry(0.7, 2.0, 32),
                new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.12, side: THREE.DoubleSide })
            );
            coverage.rotation.x = Math.PI / 2;
            coverage.position.y = -0.12;
            group.add(coverage);

            statusLight = createStatusSphere(0.16);
            statusLight.position.y = 0.22;
            group.add(statusLight);

            anchorY = 0.5;
            attachLocal.set(0, 0, 0);
            break;
        }

        case 'pc': {
            const desk = new THREE.Mesh(
                new THREE.BoxGeometry(1.9, 0.08, 1.1),
                new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
            );
            desk.position.y = 0.8;
            desk.castShadow = true;
            group.add(desk);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-0.85, -0.45], [0.85, -0.45], [-0.85, 0.45], [0.85, 0.45]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), legMat);
                leg.position.set(lx, 0.4, lz);
                group.add(leg);
            });

            const monitor = new THREE.Mesh(
                new THREE.BoxGeometry(0.85, 0.48, 0.05),
                new THREE.MeshStandardMaterial({ color: 0x0f172a })
            );
            monitor.position.set(0, 1.18, -0.15);
            group.add(monitor);

            const screen = new THREE.Mesh(
                new THREE.PlaneGeometry(0.78, 0.42),
                new THREE.MeshBasicMaterial({ color: activeTicket ? 0xf43f5e : 0x0284c7 })
            );
            screen.position.set(0, 1.18, -0.12);
            group.add(screen);

            const tower = new THREE.Mesh(
                new THREE.BoxGeometry(0.24, 0.46, 0.48),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5 })
            );
            tower.position.set(0.62, 1.07, -0.1);
            group.add(tower);

            statusLight = createStatusSphere(activeTicket ? 0.22 : 0.14);
            statusLight.position.set(0, 1.6, -0.15);
            group.add(statusLight);

            anchorY = 1.95;
            attachLocal.set(0, 0.75, -0.3);
            break;
        }

        case 'laptop': {
            const desk = new THREE.Mesh(
                new THREE.BoxGeometry(1.6, 0.08, 1.0),
                new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
            );
            desk.position.y = 0.8;
            desk.castShadow = true;
            group.add(desk);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-0.7, -0.4], [0.7, -0.4], [-0.7, 0.4], [0.7, 0.4]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.8, 0.07), legMat);
                leg.position.set(lx, 0.4, lz);
                group.add(leg);
            });

            const base = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.03, 0.38), legMat);
            base.position.set(0, 0.85, 0);
            group.add(base);

            const lid = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 0.03), legMat);
            lid.position.set(0, 1.02, -0.18);
            lid.rotation.x = -0.22;
            group.add(lid);

            const screen = new THREE.Mesh(
                new THREE.PlaneGeometry(0.5, 0.3),
                new THREE.MeshBasicMaterial({ color: 0x10b981 })
            );
            screen.position.set(0, 1.02, -0.16);
            screen.rotation.x = -0.22;
            group.add(screen);

            statusLight = createStatusSphere(0.14);
            statusLight.position.set(0, 1.4, -0.15);
            group.add(statusLight);

            anchorY = 1.75;
            attachLocal.set(0, 0.9, 0);
            break;
        }

        case 'desk_cluster': {
            const topMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
            const deskTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.1, 2.4), topMat);
            deskTop.position.y = 0.78;
            deskTop.castShadow = true;
            deskTop.receiveShadow = true;
            group.add(deskTop);

            const divider = new THREE.Mesh(
                new THREE.BoxGeometry(4.1, 0.42, 0.08),
                new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
            );
            divider.position.y = 1.04;
            group.add(divider);

            const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b });
            [[-1.9, -1.0], [1.9, -1.0], [-1.9, 1.0], [1.9, 1.0]].forEach(([lx, lz]) => {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.78, 0.1), legMat);
                leg.position.set(lx, 0.39, lz);
                group.add(leg);
            });

            const chairMat = new THREE.MeshStandardMaterial({ color: 0x334155 });
            [[-1.1, -1.45], [1.1, -1.45], [-1.1, 1.45], [1.1, 1.45]].forEach(([cx, cz]) => {
                const chair = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.55), chairMat);
                chair.position.set(cx, 0.48, cz);
                group.add(chair);
            });

            anchorY = 1.5;
            break;
        }

        case 'meeting_room': {
            const rw = 6.2, rd = 4.6, rh = 2.4;
            const isUsed = Boolean(item.inUse);
            const lampHex = isUsed ? 0x10b981 : 0xfbbf24;

            const glassMat = new THREE.MeshPhysicalMaterial({
                color: isUsed ? 0x10b981 : 0x818cf8,
                transparent: true,
                opacity: 0.16,
                side: THREE.DoubleSide,
                depthWrite: false
            });

            const backWall = new THREE.Mesh(new THREE.BoxGeometry(rw, rh, 0.1), glassMat);
            backWall.position.set(0, rh / 2, -rd / 2);
            group.add(backWall);

            const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, rh, rd), glassMat);
            leftWall.position.set(-rw / 2, rh / 2, 0);
            group.add(leftWall);

            const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.1, rh, rd), glassMat);
            rightWall.position.set(rw / 2, rh / 2, 0);
            group.add(rightWall);

            const topEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(rw, rh, rd));
            const topBorder = new THREE.LineSegments(topEdges, new THREE.LineBasicMaterial({ color: lampHex, transparent: true, opacity: 0.85 }));
            topBorder.position.y = rh / 2;
            group.add(topBorder);

            const table = new THREE.Mesh(
                new THREE.BoxGeometry(3.6, 0.1, 1.4),
                new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 })
            );
            table.position.set(0, 0.78, 0.2);
            table.castShadow = true;
            group.add(table);

            const tv = new THREE.Mesh(
                new THREE.BoxGeometry(2.0, 1.1, 0.08),
                new THREE.MeshBasicMaterial({ color: isUsed ? 0x10b981 : 0x0ea5e9 })
            );
            tv.position.set(0, 1.45, -rd / 2 + 0.12);
            group.add(tv);

            statusLight = new THREE.Mesh(
                new THREE.SphereGeometry(0.28, 16, 16),
                new THREE.MeshBasicMaterial({ color: lampHex })
            );
            statusLight.position.set(0, rh + 0.25, 0);
            group.add(statusLight);

            anchorY = rh + 0.65;
            break;
        }

        case 'wall': {
            const ww = 5.0, wh = 2.4, wd = 0.14;
            const glass = new THREE.Mesh(
                new THREE.BoxGeometry(ww, wh, wd),
                new THREE.MeshPhysicalMaterial({
                    color: 0x38bdf8,
                    transparent: true,
                    opacity: 0.2,
                    side: THREE.DoubleSide,
                    depthWrite: false
                })
            );
            glass.position.y = wh / 2;
            group.add(glass);

            const frameMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6 });
            const topBar = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.08, 0.08, wd + 0.06), frameMat);
            topBar.position.y = wh;
            group.add(topBar);

            const botBar = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.08, 0.1, wd + 0.06), frameMat);
            botBar.position.y = 0.05;
            group.add(botBar);

            anchorY = wh + 0.3;
            break;
        }
    }

    if (item.kind === 'structure') {
        group.visible = showWalls;
    }

    if (statusLight && item.category !== 'meeting_room') {
        if (activeTicket) {
            statusLight.material.color.setHex(0xf43f5e);
        } else {
            updateBeaconColor(statusLight, item.status || 'online');
        }
    }

    group.traverse(child => {
        if (child.isMesh) {
            child.userData.itemId = item.id;
        }
    });

    itemsGroup.add(group);
    interactiveMeshes.push(group);

    const labelEl = document.createElement('div');
    if (item.category === 'meeting_room') {
        const isUsed = Boolean(item.inUse);
        labelEl.className = `device-label ${isUsed ? '' : 'maintenance'}`;
        labelEl.innerHTML = `<span class="status-dot ${isUsed ? 'status-online' : 'status-maintenance'}"></span><span>${escapeHtml(item.name)} (${isUsed ? '使用中' : '空閒'})</span>`;
    } else if (item.category === 'pc' && activeTicket) {
        labelEl.className = 'device-label offline';
        labelEl.innerHTML = `<i class="fa-solid fa-hand text-[10px] text-rose-300"></i><span>${escapeHtml(item.name)} · ${escapeHtml(activeTicket.userName)}: ${escapeHtml(activeTicket.issuePoint)}</span>`;
    } else if (item.kind === 'device') {
        labelEl.className = `device-label ${item.status === 'offline' ? 'offline' : item.status === 'maintenance' ? 'maintenance' : ''}`;
        labelEl.innerHTML = `<span class="status-dot status-${item.status || 'online'}"></span><span>${escapeHtml(item.name)}</span>`;
    } else {
        labelEl.className = 'device-label';
        labelEl.innerHTML = `<i class="fa-solid fa-cube text-[9px] text-indigo-300"></i><span>${escapeHtml(item.name)}</span>`;
    }
    document.getElementById('labels-container').appendChild(labelEl);

    const worldAttach = new THREE.Vector3(
        item.pos.x + attachLocal.x * s,
        baseY + localY + attachLocal.y * s,
        item.pos.z + attachLocal.z * s
    );

    objectEntryMap[item.id] = {
        item,
        group,
        statusLight,
        labelEl,
        anchorY: anchorY * s,
        worldAttach
    };
}

function createStatusSphere(r) {
    return new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
}

function updateBeaconColor(mesh, status) {
    if (!mesh) return;
    if (status === 'online') mesh.material.color.setHex(0x10b981);
    else if (status === 'maintenance') mesh.material.color.setHex(0xf59e0b);
    else mesh.material.color.setHex(0xef4444);
}

// =========================================================================
// 6. 建立 3D 網路連線 (含跨樓層垂直光纖骨幹)
// =========================================================================
function buildAllConnections() {
    cablesGroup.visible = showCables;

    buildingState.links.forEach(link => {
        const fromEntry = objectEntryMap[link.from];
        const toEntry = objectEntryMap[link.to];
        if (!fromEntry || !toEntry) return;

        const start = fromEntry.worldAttach.clone();
        const end = toEntry.worldAttach.clone();
        const isCrossFloor = fromEntry.item.floor !== toEntry.item.floor;

        let curvePoints = [];
        let colorHex = 0x38bdf8;
        let radius = 0.032;

        if (link.type === 'fiber') {
            colorHex = 0xfbbf24;
            radius = isCrossFloor ? 0.065 : 0.048;

            if (isCrossFloor) {
                const shaftX = -11, shaftZ = -7;
                curvePoints = [
                    start,
                    new THREE.Vector3(shaftX, start.y, shaftZ),
                    new THREE.Vector3(shaftX, end.y, shaftZ),
                    end
                ];
            } else {
                const bridgeY = Math.max(start.y, end.y) + 0.45;
                curvePoints = [
                    start,
                    new THREE.Vector3(start.x, bridgeY, start.z),
                    new THREE.Vector3(end.x, bridgeY, end.z),
                    end
                ];
            }
        } else if (link.type === 'cat6') {
            colorHex = 0x38bdf8;
            radius = 0.028;
            const baseFloorY = getFloorBaseY(fromEntry.item.floor) + 0.08;
            const midZ = (start.z + end.z) / 2;
            curvePoints = [
                start,
                new THREE.Vector3(start.x, baseFloorY, start.z),
                new THREE.Vector3(start.x, baseFloorY, midZ),
                new THREE.Vector3(end.x, baseFloorY, midZ),
                new THREE.Vector3(end.x, baseFloorY, end.z),
                end
            ];
        } else {
            colorHex = 0x10b981;
            radius = 0.022;
            const mid = start.clone().lerp(end, 0.5);
            mid.y += 0.7;
            curvePoints = [start, mid, end];
        }

        const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'catmullrom', 0.1);
        const tubeGeo = new THREE.TubeGeometry(curve, 36, radius, 8, false);
        const tubeMat = new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: link.type === 'wifi' ? 0.45 : 0.78
        });
        const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        cablesGroup.add(tubeMesh);

        const pktGeo = new THREE.SphereGeometry(radius * 2.1, 10, 10);
        const pktMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const pktMesh = new THREE.Mesh(pktGeo, pktMat);
        cablesGroup.add(pktMesh);

        animatedPackets.push({
            mesh: pktMesh,
            tubeMat,
            curve,
            progress: Math.random(),
            speed: link.type === 'fiber' ? 0.0065 : 0.0045,
            fromId: link.from,
            toId: link.to,
            defaultColor: colorHex
        });
    });
}

// =========================================================================
// 7. 樓層切換與視角控制
// =========================================================================
function setFloorMode(mode) {
    currentFloorMode = mode;
    cancelPlacingModule();

    const allBtn = document.getElementById('floor-btn-ALL');
    if (allBtn) {
        allBtn.classList.remove('bg-indigo-600', 'text-white', 'shadow');
        allBtn.classList.add('text-slate-300');
        if (mode === 'ALL') {
            allBtn.classList.remove('text-slate-300');
            allBtn.classList.add('bg-indigo-600', 'text-white', 'shadow');
        }
    }

    renderFloorNavigationUI();
    renderFloorZonesList();

    const badge = document.getElementById('active-floor-badge');
    const fMeta = getFloorMeta(mode);
    badge.textContent = mode === 'ALL' ? '全棟透視模式' : `編輯樓層：${fMeta.shortName}`;

    rebuildFullScene();

    if (mode === 'ALL') {
        targetCamPos = new THREE.Vector3(36, 38, 44);
        targetLookAt = new THREE.Vector3(0, 14, 0);
    } else {
        targetCamPos = new THREE.Vector3(18, 20, 22);
        targetLookAt = new THREE.Vector3(0, 0, 0);
    }
}

function setCameraView(type) {
    if (currentFloorMode === 'ALL') {
        if (type === 'top') {
            targetCamPos = new THREE.Vector3(0, 75, 0.1);
            targetLookAt = new THREE.Vector3(0, 14, 0);
        } else {
            targetCamPos = new THREE.Vector3(36, 38, 44);
            targetLookAt = new THREE.Vector3(0, 14, 0);
        }
    } else {
        if (type === 'top') {
            targetCamPos = new THREE.Vector3(0, 34, 0.1);
            targetLookAt = new THREE.Vector3(0, 0, 0);
        } else {
            targetCamPos = new THREE.Vector3(18, 20, 22);
            targetLookAt = new THREE.Vector3(0, 0, 0);
        }
    }
}

// =========================================================================
// 8. 模組工具箱：新增放置、拖曳移動、連線模式
// =========================================================================
function setEditorMode(mode) {
    editorMode = mode;
    cancelPlacingModule();
    cancelConnectSelection();

    const btnSel = document.getElementById('mode-btn-select');
    const btnCon = document.getElementById('mode-btn-connect');
    const conPanel = document.getElementById('connect-mode-panel');
    const toolboxSec = document.getElementById('toolbox-items-section');

    if (mode === 'select') {
        btnSel.className = 'py-1.5 px-2 rounded-md text-xs font-semibold bg-sky-600 text-white shadow transition flex items-center justify-center gap-1';
        btnCon.className = 'py-1.5 px-2 rounded-md text-xs font-medium text-slate-300 hover:text-white transition flex items-center justify-center gap-1';
        conPanel.classList.add('hidden');
        toolboxSec.classList.remove('hidden');
    } else {
        btnCon.className = 'py-1.5 px-2 rounded-md text-xs font-semibold bg-sky-600 text-white shadow transition flex items-center justify-center gap-1';
        btnSel.className = 'py-1.5 px-2 rounded-md text-xs font-medium text-slate-300 hover:text-white transition flex items-center justify-center gap-1';
        conPanel.classList.remove('hidden');
        toolboxSec.classList.add('hidden');
        showToast('已進入連線編輯模式：請依序點擊兩台設備建立連線');
    }
}

function startPlacingModule(category) {
    if (currentFloorMode === 'ALL') {
        showToast('請先在上方切換至單一樓層（例如 1F 或 3F），即可在地板上放置新模組！', 'warning');
        return;
    }

    placingCategory = category;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('ring-2', 'ring-sky-400', 'bg-sky-900/50'));
    const activeBtn = document.querySelector(`.tool-btn[data-tool="${category}"]`);
    if (activeBtn) activeBtn.classList.add('ring-2', 'ring-sky-400', 'bg-sky-900/50');

    document.getElementById('btn-cancel-place').classList.remove('hidden');

    if (ghostPreviewMesh) scene.remove(ghostPreviewMesh);
    const ghostGeo = new THREE.BoxGeometry(1.6, 1.2, 1.6);
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 });
    ghostPreviewMesh = new THREE.Mesh(ghostGeo, ghostMat);
    ghostPreviewMesh.position.set(0, 0.6, 0);
    scene.add(ghostPreviewMesh);

    showToast('請在 3D 地板上點擊想要放置的位置（按 ESC 取消）');
}

function cancelPlacingModule() {
    placingCategory = null;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('ring-2', 'ring-sky-400', 'bg-sky-900/50'));
    const cancelBtn = document.getElementById('btn-cancel-place');
    if (cancelBtn) cancelBtn.classList.add('hidden');
    if (ghostPreviewMesh) {
        scene.remove(ghostPreviewMesh);
        ghostPreviewMesh = null;
    }
}

function placeNewModuleAt(floorId, x, z, customZoneName = '') {
    const selectedPorts = Number(document.getElementById('default-switch-ports')?.value) || 24;
    const metaMap = {
        rack:         { kind: 'device', name: '新增機櫃 Rack',   deviceType: '42U 標準網路機櫃', ip: '10.3.10.99', vlan: 'VLAN 1' },
        firewall:     { kind: 'device', name: 'SonicWall 防火牆', deviceType: 'SonicWall 防火牆', ip: '10.3.0.253', vlan: 'VLAN 1' },
        switch:       { kind: 'device', name: `Hub 交換器 (${selectedPorts}埠)`, deviceType: `${selectedPorts}埠 Hub 交換器`, portCount: selectedPorts, ip: '10.3.10.88', vlan: 'VLAN 60' },
        ap:           { kind: 'device', name: '新增 AP 分享器',  deviceType: 'Wi-Fi 6 AP 分享器', ip: '10.3.30.88', vlan: 'VLAN 60' },
        pc:           { kind: 'device', name: '新增桌上型電腦',  deviceType: '辦公工作站桌電',    ip: '10.3.60.88', vlan: 'VLAN 60' },
        laptop:       { kind: 'device', name: '新增筆記型電腦',  deviceType: '行動辦公筆電',     ip: '10.3.60.99', vlan: 'VLAN 60' },
        desk_cluster: { kind: 'structure', name: '四人辦公桌組', notes: '標準四人工作站模組' },
        meeting_room: { kind: 'structure', name: '新設會議室',   inUse: false, notes: '玻璃隔間會議室模組（支援線上預約與綠燈/黃燈狀態）' },
        wall:         { kind: 'structure', name: '玻璃隔間牆',   notes: '辦公室空間分隔牆' }
    };

    const info = metaMap[placingCategory];
    if (!info) return;

    const newId = `item-${Date.now()}`;
    const snappedX = Math.round(x * 2) / 2;
    const snappedZ = Math.round(z * 2) / 2;
    const fMeta = getFloorMeta(floorId);

    const newItem = {
        id: newId,
        kind: info.kind,
        category: placingCategory,
        floor: floorId,
        name: `${fMeta.shortName}-${info.name}`,
        assetId: `AST-${floorId}-${Math.floor(100 + Math.random() * 900)}`,
        zone: customZoneName || `${fMeta.shortName} 自訂配置區`,
        deviceType: info.deviceType || '',
        portCount: info.portCount || undefined,
        inUse: info.inUse !== undefined ? info.inUse : undefined,
        ip: info.ip || '',
        mac: info.kind === 'device' ? generateRandomMac() : '',
        vlan: info.vlan || '',
        uplink: '待指定上行連接埠',
        owner: '資訊部',
        status: 'online',
        pos: { x: snappedX, z: snappedZ },
        rotationY: 0,
        scale: 1,
        notes: info.notes || '透過平面編輯器新增'
    };

    ensureSwitchPorts(newItem);

    buildingState.items.push(newItem);
    persistState();
    cancelPlacingModule();
    rebuildFullScene();
    selectItem(newId);
    showToast(`已成功放置「${newItem.name}」，可拖曳微調或於右側編輯明細`);
}

function generateRandomMac() {
    const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0').toUpperCase();
    return `00:1B:${hex()}:${hex()}:${hex()}:${hex()}`;
}

function handleConnectModeClick(itemId) {
    const entry = objectEntryMap[itemId];
    if (!entry || entry.item.kind !== 'device') {
        showToast('連線模式僅能選擇「網路或終端設備」，空間家具無法連線', 'warning');
        return;
    }

    const hintEl = document.getElementById('connect-step-hint');

    if (!connectSourceId) {
        connectSourceId = itemId;
        entry.labelEl.classList.add('selected');
        hintEl.innerHTML = `起點已選：<strong class="text-sky-300">${escapeHtml(entry.item.name)}</strong><br>2. 請點擊<strong>第二台目標設備</strong>完成連線。`;
    } else if (connectSourceId === itemId) {
        cancelConnectSelection();
    } else {
        const linkType = document.getElementById('new-link-type').value;
        const exists = buildingState.links.some(l =>
            (l.from === connectSourceId && l.to === itemId) || (l.from === itemId && l.to === connectSourceId)
        );

        if (exists) {
            showToast('這兩台設備之間已經存在網路連線了', 'warning');
        } else {
            buildingState.links.push({
                id: `lnk-${Date.now()}`,
                from: connectSourceId,
                to: itemId,
                type: linkType
            });
            persistState();
            rebuildFullScene();
            showToast(`已建立網路連線：${objectEntryMap[connectSourceId].item.name} ↔ ${entry.item.name}`);
        }
        cancelConnectSelection();
    }
}

function cancelConnectSelection() {
    connectSourceId = null;
    Object.values(objectEntryMap).forEach(e => e.labelEl.classList.remove('selected'));
    const hintEl = document.getElementById('connect-step-hint');
    if (hintEl) {
        hintEl.innerHTML = '1. 請在 3D 畫面點擊<strong>第一台設備</strong>作為起點。';
    }
}

// =========================================================================
// 9. 滑鼠/觸控 3D 射線互動 (放置、拖曳移動、點擊選取物件或區域標牌跳轉)
// =========================================================================
let pointerDownScreen = { x: 0, y: 0 };

function updateMouseNDC(event) {
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
}

function onPointerDown(event) {
    if (event.button !== 0) return;
    pointerDownScreen = { x: event.clientX, y: event.clientY };
    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);

    if (placingCategory) {
        const floorHits = raycaster.intersectObjects(floorPlanesForRaycast);
        if (floorHits.length > 0) {
            const hit = floorHits[0];
            placeNewModuleAt(hit.object.userData.floorId, hit.point.x, hit.point.z, hit.object.userData.zoneName || '');
        }
        return;
    }

    if (editorMode === 'select') {
        const itemHits = raycaster.intersectObjects(interactiveMeshes, true);
        if (itemHits.length > 0) {
            const hitItemId = itemHits[0].object.userData.itemId;
            if (hitItemId && hitItemId === selectedItemId) {
                const entry = objectEntryMap[hitItemId];
                const floorPlanes = floorPlanesForRaycast.filter(p => p.userData.floorId === entry.item.floor);
                if (floorPlanes.length > 0) {
                    const planeHits = raycaster.intersectObjects(floorPlanes);
                    if (planeHits.length > 0) {
                        isDraggingItem = true;
                        dragTargetId = hitItemId;
                        dragOffset.set(
                            entry.item.pos.x - planeHits[0].point.x,
                            0,
                            entry.item.pos.z - planeHits[0].point.z
                        );
                        controls.enabled = false;
                        renderer.domElement.style.cursor = 'move';
                    }
                }
            }
        }
    }
}

function onPointerMove(event) {
    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);

    if (placingCategory && ghostPreviewMesh) {
        const floorHits = raycaster.intersectObjects(floorPlanesForRaycast);
        if (floorHits.length > 0) {
            const pt = floorHits[0].point;
            ghostPreviewMesh.position.set(Math.round(pt.x * 2) / 2, 0.6, Math.round(pt.z * 2) / 2);
        }
        return;
    }

    if (isDraggingItem && dragTargetId) {
        const entry = objectEntryMap[dragTargetId];
        const floorPlanes = floorPlanesForRaycast.filter(p => p.userData.floorId === entry.item.floor);
        if (floorPlanes.length > 0) {
            const hits = raycaster.intersectObjects(floorPlanes);
            if (hits.length > 0) {
                const bounds = getFloorWalkableBounds(entry.item.floor);
                const rawX = hits[0].point.x + dragOffset.x;
                const rawZ = hits[0].point.z + dragOffset.z;
                const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, Math.round(rawX * 2) / 2));
                const clampedZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, Math.round(rawZ * 2) / 2));

                entry.item.pos.x = clampedX;
                entry.item.pos.z = clampedZ;

                if (hits[0].object.userData.zoneName) {
                    entry.item.zone = hits[0].object.userData.zoneName;
                }

                const baseY = getFloorBaseY(entry.item.floor);
                const localY = entry.item.category === 'ap' ? 3.1 : 0;
                entry.group.position.set(clampedX, baseY + localY, clampedZ);
            }
        }
        return;
    }

    if (event.target === renderer.domElement) {
        const hits = raycaster.intersectObjects(interactiveMeshes, true);
        const bannerHits = raycaster.intersectObjects(zoneBannerMeshesForRaycast, false);
        renderer.domElement.style.cursor = (hits.length > 0 || bannerHits.length > 0) ? 'pointer' : 'grab';
    }
}

function onPointerUp(event) {
    if (isDraggingItem) {
        isDraggingItem = false;
        dragTargetId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        persistState();
        rebuildFullScene();
        if (selectedItemId) selectItem(selectedItemId);
        return;
    }

    const dist = Math.hypot(event.clientX - pointerDownScreen.x, event.clientY - pointerDownScreen.y);
    if (dist > 6) return;
    if (event.target !== renderer.domElement) return;

    updateMouseNDC(event);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, true);

    if (hits.length > 0) {
        const clickedId = hits[0].object.userData.itemId;
        if (!clickedId) return;

        if (editorMode === 'connect') {
            handleConnectModeClick(clickedId);
        } else {
            selectItem(clickedId);
            const clickedItem = buildingState.items.find(i => i.id === clickedId);
            if (clickedItem && clickedItem.category === 'switch') {
                openSwitchPortModal(clickedId);
            }
        }
        return;
    }

    const bannerHits = raycaster.intersectObjects(zoneBannerMeshesForRaycast, false);
    if (bannerHits.length > 0) {
        const zId = bannerHits[0].object.userData.zoneId;
        if (zId) focusFloorZone(zId);
    }
}

function onKeyDown(event) {
    if (event.key === 'Escape') {
        cancelPlacingModule();
        cancelConnectSelection();
        closeSwitchPortModal();
        closeFloorRenameModal();
        closeMeetingModal();
        closeSupportTicketsModal();
    }
}

// =========================================================================
// 10. 右側詳細資料 CRUD 編輯器
// =========================================================================
function selectItem(id) {
    selectedItemId = id;
    const entry = objectEntryMap[id];
    if (!entry) return;

    const item = entry.item;

    Object.keys(objectEntryMap).forEach(k => {
        objectEntryMap[k].labelEl.classList.toggle('selected', k === id);
    });

    document.getElementById('edit-id').value = item.id;
    document.getElementById('edit-name').value = item.name || '';
    document.getElementById('edit-assetId').value = item.assetId || '';
    document.getElementById('edit-floor').value = item.floor || '1F';
    document.getElementById('edit-zone').value = item.zone || '';
    document.getElementById('edit-notes').value = item.notes || '';

    const netGroup = document.getElementById('network-fields-group');
    const switchTrigger = document.getElementById('switch-port-panel-trigger');
    const mrControlBox = document.getElementById('meeting-room-control-box');
    const headerIcon = document.getElementById('detail-header-icon');
    const headerTitle = document.getElementById('detail-header-title');

    updatePcRaiseHandUI(item);

    if (item.category === 'meeting_room') {
        mrControlBox.classList.remove('hidden');
        updateMeetingRoomDetailBadge(item);
    } else {
        mrControlBox.classList.add('hidden');
    }

    if (item.kind === 'device') {
        netGroup.classList.remove('hidden');
        headerIcon.className = 'fa-solid fa-server';
        headerTitle.textContent = '網路/終端設備資料';

        if (item.category === 'switch') {
            ensureSwitchPorts(item);
            switchTrigger.classList.remove('hidden');
            document.getElementById('edit-portCount').value = String(item.portCount || 24);
        } else {
            switchTrigger.classList.add('hidden');
        }

        document.getElementById('edit-status').value = item.status || 'online';
        document.getElementById('edit-deviceType').value = item.deviceType || '';
        document.getElementById('edit-ip').value = item.ip || '';
        document.getElementById('edit-vlan').value = item.vlan || '';
        document.getElementById('edit-mac').value = item.mac || '';
        document.getElementById('edit-uplink').value = item.uplink || '';
        document.getElementById('edit-owner').value = item.owner || '';

        renderDeviceConnectionsList(item.id);
    } else {
        netGroup.classList.add('hidden');
        switchTrigger.classList.add('hidden');
        headerIcon.className = item.category === 'meeting_room' ? 'fa-solid fa-users-rectangle' : 'fa-solid fa-vector-square';
        headerTitle.textContent = item.category === 'meeting_room' ? '會議室模組與狀態' : '空間隔間與家具模組';
    }

    const panel = document.getElementById('device-detail-panel');
    panel.classList.remove('translate-x-[120%]', 'opacity-0');
}

function updateMeetingRoomDetailBadge(item) {
    const badge = document.getElementById('mr-detail-status-badge');
    if (!badge) return;
    if (item.inUse) {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
        badge.textContent = '🟢 使用中 (綠燈)';
    } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40';
        badge.textContent = '🟡 空閒中 (黃燈)';
    }
}

// =========================================================================
// 10-B. 交換器 / Hub 機櫃外貼面板圖 (12 / 24 / 48 孔位視圖與編輯)
// =========================================================================
function openSwitchPortModal(itemId) {
    const item = buildingState.items.find(i => i.id === itemId);
    if (!item || item.category !== 'switch') return;

    ensureSwitchPorts(item);
    activeSwitchModalId = itemId;

    const fMeta = getFloorMeta(item.floor);
    document.getElementById('sw-modal-title').textContent = `${item.name} (${item.portCount}埠) - 機櫃外貼 VLAN 與設備配置表`;
    document.getElementById('sw-modal-subtitle').textContent = `所屬樓層：${fMeta.name} ｜ 位置：${item.zone || '弱電管道間'} ｜ 管理 IP：${item.ip || '未設定'}`;
    document.getElementById('sw-modal-port-select').value = String(item.portCount);

    renderSwitchPortModalContent(item);
    document.getElementById('switch-port-modal').classList.remove('hidden');
}

function closeSwitchPortModal() {
    document.getElementById('switch-port-modal').classList.add('hidden');
    activeSwitchModalId = null;
}

function changeSwitchPortCount(newCountStr) {
    const targetId = activeSwitchModalId || selectedItemId;
    const item = buildingState.items.find(i => i.id === targetId);
    if (!item || item.category !== 'switch') return;

    const newCount = Number(newCountStr) || 24;
    item.portCount = newCount;
    item.deviceType = `${newCount}埠 Hub 交換器`;
    ensureSwitchPorts(item);

    persistState();
    rebuildFullScene();

    if (selectedItemId === item.id) {
        document.getElementById('edit-portCount').value = String(newCount);
        document.getElementById('edit-deviceType').value = item.deviceType;
    }
    if (activeSwitchModalId === item.id) {
        document.getElementById('sw-modal-title').textContent = `${item.name} (${item.portCount}埠) - 機櫃外貼 VLAN 與設備配置表`;
        document.getElementById('sw-modal-port-select').value = String(newCount);
        renderSwitchPortModalContent(item);
    }
    showToast(`已切換為 ${newCount} 孔位配置`);
}

function renderSwitchPortModalContent(item) {
    const ports = item.ports || [];
    const cols = ports.length / 2;

    const topRowPorts = [];
    const bottomRowPorts = [];
    for (let c = 0; c < cols; c++) {
        topRowPorts.push(ports[c * 2]);
        bottomRowPorts.push(ports[c * 2 + 1]);
    }

    const renderPortCell = (pObj, isTop) => {
        const preset = VLAN_PRESETS[pObj.vlan] || VLAN_PRESETS['VLAN 1'];
        const isSfp = pObj.port >= ports.length - 1;
        const numPill = `<div class="bg-slate-900 text-white text-[10px] font-bold rounded-full py-0.5 text-center">${pObj.port}</div>`;
        const jackVisual = isSfp
            ? `<div class="px-1 py-0.5 bg-slate-800 text-white text-[8px] font-bold rounded border border-slate-600 mt-auto">SFP+</div>`
            : `<div class="w-4 h-3 bg-slate-900 rounded-t-sm border border-slate-700 mt-auto"></div>`;

        const jackBox = `
            <div onclick="scrollToPortRow(${pObj.port})" title="孔位 ${pObj.port}: ${pObj.target} (${pObj.ip})" class="rj45-port-box cursor-pointer rounded border border-slate-800 ${preset.bgClass} p-1 flex flex-col items-center justify-between h-14 relative">
                ${pObj.isStar ? '<span class="absolute -top-1.5 -right-1 text-amber-500 drop-shadow text-xs">★</span>' : ''}
                <div class="text-[9px] font-extrabold leading-none tracking-tighter text-center">${pObj.vlan.replace('VLAN ', 'VLAN<br>')}</div>
                ${jackVisual}
            </div>
        `;
        return `<div class="flex flex-col gap-1 min-w-[38px]">${isTop ? numPill + jackBox : jackBox + numPill}</div>`;
    };

    const visualHtml = `
        <div class="grid gap-1.5" style="grid-template-columns: repeat(${cols}, minmax(36px, 1fr));">
            ${topRowPorts.map(p => renderPortCell(p, true)).join('')}
            ${bottomRowPorts.map(p => renderPortCell(p, false)).join('')}
        </div>
    `;
    document.getElementById('sw-visual-panel-grid').innerHTML = visualHtml;

    const vlanOptions = Object.keys(VLAN_PRESETS);
    const tbodyHtml = ports.map(pObj => {
        const preset = VLAN_PRESETS[pObj.vlan] || VLAN_PRESETS['VLAN 1'];
        const selectOpts = vlanOptions.map(v => `<option value="${v}" ${pObj.vlan === v ? 'selected' : ''}>${v}</option>`).join('');
        return `
            <tr id="sw-port-row-${pObj.port}" class="hover:bg-slate-100/80 transition">
                <td class="py-1.5 px-2 text-center font-bold text-slate-700 border-r border-slate-300 bg-slate-50">${pObj.port}</td>
                <td class="p-1 border-r border-slate-300">
                    <select onchange="updateSwitchPortField(${pObj.port}, 'vlan', this.value)" class="w-full py-1 px-2 rounded font-bold text-xs border border-slate-400 cursor-pointer ${preset.bgClass}">
                        ${selectOpts}
                    </select>
                </td>
                <td class="p-1 border-r border-slate-300">
                    <input type="text" value="${escapeHtml(pObj.target)}" onchange="updateSwitchPortField(${pObj.port}, 'target', this.value)" placeholder="輸入連接設備或目的備註..." class="w-full py-1 px-2 bg-transparent focus:bg-white rounded border border-transparent focus:border-sky-500 text-slate-800 font-medium focus:outline-none">
                </td>
                <td class="p-1 border-r border-slate-300">
                    <input type="text" value="${escapeHtml(pObj.ip)}" onchange="updateSwitchPortField(${pObj.port}, 'ip', this.value)" placeholder="10.3.x.x" class="w-full py-1 px-2 bg-transparent focus:bg-white rounded border border-transparent focus:border-sky-500 font-mono text-slate-700 focus:outline-none">
                </td>
                <td class="p-1 text-center">
                    <button type="button" onclick="toggleSwitchPortStar(${pObj.port})" class="text-base leading-none ${pObj.isStar ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'} transition" title="標記重點埠位">
                        ★
                    </button>
                </td>
            </tr>
        `;
    }).join('');
    document.getElementById('sw-ports-table-body').innerHTML = tbodyHtml;
}

function updateSwitchPortField(portNum, field, value) {
    if (!activeSwitchModalId) return;
    const item = buildingState.items.find(i => i.id === activeSwitchModalId);
    if (!item || !item.ports) return;

    const targetPort = item.ports.find(p => p.port === portNum);
    if (!targetPort) return;

    targetPort[field] = value;
    persistState();

    if (field === 'vlan') {
        renderSwitchPortModalContent(item);
    }
}

function toggleSwitchPortStar(portNum) {
    if (!activeSwitchModalId) return;
    const item = buildingState.items.find(i => i.id === activeSwitchModalId);
    if (!item || !item.ports) return;

    const targetPort = item.ports.find(p => p.port === portNum);
    if (!targetPort) return;

    targetPort.isStar = !targetPort.isStar;
    persistState();
    renderSwitchPortModalContent(item);
}

function scrollToPortRow(portNum) {
    const row = document.getElementById(`sw-port-row-${portNum}`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelectorAll('.port-row-highlight').forEach(el => el.classList.remove('port-row-highlight'));
    row.classList.add('port-row-highlight');
    setTimeout(() => row.classList.remove('port-row-highlight'), 2000);
}

// =========================================================================
// 10-C. 樓層命名自訂設定視窗邏輯
// =========================================================================
function openFloorRenameModal() {
    const container = document.getElementById('floor-rename-inputs-list');
    container.innerHTML = buildingState.floors.map((f, idx) => `
        <div class="bg-slate-900/90 border border-slate-700 rounded-xl p-3 grid grid-cols-12 gap-2 items-center text-xs">
            <div class="col-span-2 font-bold text-sky-400">樓層 ${idx + 1}</div>
            <div class="col-span-4">
                <label class="text-[10px] text-slate-400 block mb-0.5">按鈕簡稱</label>
                <input type="text" data-fl-idx="${idx}" data-fl-field="shortName" value="${escapeHtml(f.shortName)}" class="form-input font-semibold">
            </div>
            <div class="col-span-6">
                <label class="text-[10px] text-slate-400 block mb-0.5">完整名稱 / 部門配置說明</label>
                <input type="text" data-fl-idx="${idx}" data-fl-field="name" value="${escapeHtml(f.name)}" class="form-input">
            </div>
        </div>
    `).join('');
    document.getElementById('floor-rename-modal').classList.remove('hidden');
}

function closeFloorRenameModal() {
    document.getElementById('floor-rename-modal').classList.add('hidden');
}

function saveFloorNames() {
    document.querySelectorAll('#floor-rename-inputs-list input').forEach(inp => {
        const idx = Number(inp.dataset.flIdx);
        const field = inp.dataset.flField;
        const val = inp.value.trim();
        if (val && buildingState.floors[idx]) {
            buildingState.floors[idx][field] = val;
        }
    });
    persistState();
    renderFloorNavigationUI();
    renderFloorZonesList();
    const badge = document.getElementById('active-floor-badge');
    if (badge && currentFloorMode !== 'ALL') {
        badge.textContent = `編輯樓層：${getFloorMeta(currentFloorMode).shortName}`;
    }
    rebuildFullScene();
    closeFloorRenameModal();
    showToast('已更新樓層命名設定');
}

// =========================================================================
// 10-D. 會議室線上開放預約登記系統邏輯 (使用中綠燈 / 結束會議改回黃燈)
// =========================================================================
function toggleMeetingRoomUsage(roomId, isInUse) {
    const room = buildingState.items.find(i => i.id === roomId && i.category === 'meeting_room');
    if (!room) return;
    room.inUse = Boolean(isInUse);

    if (!room.inUse) {
        buildingState.bookings.forEach(b => {
            if (b.roomId === roomId) b.active = false;
        });
    }

    persistState();
    rebuildFullScene();

    if (selectedItemId === roomId) {
        updateMeetingRoomDetailBadge(room);
    }
    if (!document.getElementById('meeting-booking-modal').classList.contains('hidden')) {
        renderMeetingModalContent();
    }
    showToast(room.inUse ? `「${room.name}」已切換為使用中 (🟢 綠燈)` : `「${room.name}」已結束會議並改回空閒 (🟡 黃燈)`);
}

function openMeetingModal(preselectRoomId) {
    renderMeetingModalContent(preselectRoomId);
    document.getElementById('meeting-booking-modal').classList.remove('hidden');
}

function closeMeetingModal() {
    document.getElementById('meeting-booking-modal').classList.add('hidden');
}

function renderMeetingModalContent(preselectRoomId) {
    const rooms = buildingState.items.filter(i => i.category === 'meeting_room');
    const selectEl = document.getElementById('bk-room-select');
    const cardsEl = document.getElementById('meeting-rooms-status-grid');
    const tbodyEl = document.getElementById('bk-records-tbody');

    selectEl.innerHTML = rooms.map(r => {
        const fMeta = getFloorMeta(r.floor);
        return `<option value="${r.id}">${escapeHtml(fMeta.shortName)} - ${escapeHtml(r.name)}</option>`;
    }).join('');
    if (preselectRoomId) selectEl.value = preselectRoomId;

    cardsEl.innerHTML = rooms.map(r => {
        const fMeta = getFloorMeta(r.floor);
        const activeBk = buildingState.bookings.find(b => b.roomId === r.id && b.active);
        const isUsed = Boolean(r.inUse);
        return `
            <div class="bg-slate-900/90 border ${isUsed ? 'border-emerald-500/70' : 'border-amber-500/45'} rounded-xl p-3 flex flex-col justify-between gap-2 text-xs">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <span class="text-[10px] text-slate-400">${escapeHtml(fMeta.shortName)}</span>
                        <div class="font-bold text-white text-sm">${escapeHtml(r.name)}</div>
                        <div class="text-[11px] text-slate-300 mt-0.5">${activeBk ? `進行中：${escapeHtml(activeBk.topic)} (${escapeHtml(activeBk.startTime)}~${escapeHtml(activeBk.endTime)})` : '目前無進行中會議'}</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${isUsed ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}">
                        ${isUsed ? '🟢 使用中' : '🟡 空閒中'}
                    </span>
                </div>
                <div class="flex gap-1.5 pt-1">
                    <button type="button" onclick="toggleMeetingRoomUsage('${r.id}', true)" class="flex-1 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition">開始使用 (綠燈)</button>
                    <button type="button" onclick="toggleMeetingRoomUsage('${r.id}', false)" class="flex-1 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold transition">結束會議 (黃燈)</button>
                </div>
            </div>
        `;
    }).join('');

    if (buildingState.bookings.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">尚無線上預約登記紀錄</td></tr>`;
    } else {
        tbodyEl.innerHTML = buildingState.bookings.map(b => {
            const room = buildingState.items.find(i => i.id === b.roomId);
            const roomLabel = room ? `${getFloorMeta(room.floor).shortName} ${room.name}` : '已移除會議室';
            return `
                <tr class="hover:bg-slate-800/60">
                    <td class="py-2 px-3 font-semibold text-white">${escapeHtml(roomLabel)}</td>
                    <td class="py-2 px-3 font-mono text-sky-300">${escapeHtml(b.startTime)} - ${escapeHtml(b.endTime)}</td>
                    <td class="py-2 px-3 text-slate-200">${escapeHtml(b.topic)}</td>
                    <td class="py-2 px-3 text-slate-300">${escapeHtml(b.applicant)}</td>
                    <td class="py-2 px-3">
                        ${b.active
                            ? '<span class="text-emerald-400 font-bold">🟢 進行中</span>'
                            : '<span class="text-amber-300">🟡 已結束</span>'}
                    </td>
                    <td class="py-2 px-3 text-right space-x-1">
                        ${b.active
                            ? `<button type="button" onclick="endBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white">結束(改黃燈)</button>`
                            : `<button type="button" onclick="activateBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white">使用(亮綠燈)</button>`}
                        <button type="button" onclick="deleteBookingRecord('${b.id}')" class="px-2 py-0.5 rounded bg-rose-900/80 hover:bg-rose-700 text-rose-200">刪除</button>
                    </td>
                </tr>
            `;
        }).join('');
    }
}

function submitMeetingBooking(event) {
    event.preventDefault();
    const roomId = document.getElementById('bk-room-select').value;
    const topic = document.getElementById('bk-topic').value.trim();
    const applicant = document.getElementById('bk-applicant').value.trim();
    const startTime = document.getElementById('bk-start-time').value;
    const endTime = document.getElementById('bk-end-time').value;
    const startNow = document.getElementById('bk-start-immediately').checked;

    if (!roomId || !topic || !applicant) return;

    if (startNow) {
        buildingState.bookings.forEach(b => {
            if (b.roomId === roomId) b.active = false;
        });
    }

    buildingState.bookings.unshift({
        id: `bk-${Date.now()}`,
        roomId,
        topic,
        applicant,
        startTime,
        endTime,
        active: startNow
    });

    if (startNow) {
        toggleMeetingRoomUsage(roomId, true);
    } else {
        persistState();
        renderMeetingModalContent(roomId);
        showToast('已新增會議室預約登記');
    }

    event.target.reset();
    document.getElementById('bk-room-select').value = roomId;
    document.getElementById('bk-start-immediately').checked = true;
}

function endBookingRecord(bookingId) {
    const bk = buildingState.bookings.find(b => b.id === bookingId);
    if (!bk) return;
    bk.active = false;
    toggleMeetingRoomUsage(bk.roomId, false);
}

function activateBookingRecord(bookingId) {
    const bk = buildingState.bookings.find(b => b.id === bookingId);
    if (!bk) return;
    buildingState.bookings.forEach(b => {
        if (b.roomId === bk.roomId) b.active = false;
    });
    bk.active = true;
    toggleMeetingRoomUsage(bk.roomId, true);
}

function deleteBookingRecord(bookingId) {
    buildingState.bookings = buildingState.bookings.filter(b => b.id !== bookingId);
    persistState();
    renderMeetingModalContent();
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function renderDeviceConnectionsList(itemId) {
    const container = document.getElementById('edit-connections-list');
    const relatedLinks = buildingState.links.filter(l => l.from === itemId || l.to === itemId);

    if (relatedLinks.length === 0) {
        container.innerHTML = '<span class="text-slate-500">尚無連接線（可切換左側「連線編輯」新增）</span>';
        return;
    }

    container.innerHTML = relatedLinks.map(l => {
        const peerId = l.from === itemId ? l.to : l.from;
        const peerItem = buildingState.items.find(i => i.id === peerId);
        const peerName = peerItem ? `[${getFloorMeta(peerItem.floor).shortName}] ${peerItem.name}` : peerId;
        const typeBadge = l.type === 'fiber' ? '光纖' : l.type === 'cat6' ? 'Cat6' : 'Wi-Fi';
        return `
            <div class="flex items-center justify-between py-1 px-1.5 rounded bg-slate-800/80">
                <span class="truncate text-slate-200"><strong class="text-sky-400">[${typeBadge}]</strong> ${escapeHtml(peerName)}</span>
                <button type="button" onclick="removeLinkById('${l.id}')" class="text-rose-400 hover:text-rose-300 ml-2 px-1" title="斷除此連線">
                    <i class="fa-solid fa-link-slash"></i>
                </button>
            </div>
        `;
    }).join('');
}

function removeLinkById(linkId) {
    buildingState.links = buildingState.links.filter(l => l.id !== linkId);
    persistState();
    rebuildFullScene();
    if (selectedItemId) renderDeviceConnectionsList(selectedItemId);
    showToast('已移除該條網路連線');
}

function saveAssetDetails(event) {
    event.preventDefault();
    const id = document.getElementById('edit-id').value;
    const item = buildingState.items.find(i => i.id === id);
    if (!item) return;

    item.name = document.getElementById('edit-name').value.trim();
    item.assetId = document.getElementById('edit-assetId').value.trim();
    item.floor = document.getElementById('edit-floor').value;
    item.zone = document.getElementById('edit-zone').value.trim();
    item.notes = document.getElementById('edit-notes').value.trim();

    if (item.kind === 'device') {
        item.status = document.getElementById('edit-status').value;
        item.deviceType = document.getElementById('edit-deviceType').value.trim();
        item.ip = document.getElementById('edit-ip').value.trim();
        item.vlan = document.getElementById('edit-vlan').value.trim();
        item.mac = document.getElementById('edit-mac').value.trim();
        item.uplink = document.getElementById('edit-uplink').value.trim();
        item.owner = document.getElementById('edit-owner').value.trim();
    }

    persistState();
    rebuildFullScene();
    showToast(`已儲存「${item.name}」的詳細資料`);
}

function rotateSelectedObject(deg) {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;
    item.rotationY = ((item.rotationY || 0) + deg) % 360;
    persistState();
    rebuildFullScene();
}

function scaleSelectedObject(factor) {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;
    const nextScale = Math.max(0.5, Math.min(2.5, (item.scale || 1) * factor));
    item.scale = Number(nextScale.toFixed(2));
    persistState();
    rebuildFullScene();
}

function deleteSelectedObject() {
    if (!selectedItemId) return;
    const item = buildingState.items.find(i => i.id === selectedItemId);
    if (!item) return;

    const name = item.name;
    buildingState.items = buildingState.items.filter(i => i.id !== selectedItemId);
    buildingState.links = buildingState.links.filter(l => l.from !== selectedItemId && l.to !== selectedItemId);

    closeDetailPanel();
    persistState();
    rebuildFullScene();
    showToast(`已刪除「${name}」及其關聯連線`);
}

function closeDetailPanel() {
    document.getElementById('device-detail-panel').classList.add('translate-x-[120%]', 'opacity-0');
    if (selectedItemId && objectEntryMap[selectedItemId]) {
        objectEntryMap[selectedItemId].labelEl.classList.remove('selected');
    }
    selectedItemId = null;
}

// =========================================================================
// 11. 全域搜尋與 3D 鏡頭飛躍定位聚焦
// =========================================================================
function handleSearchInput(query) {
    const q = query.trim().toLowerCase();
    const clearBtn = document.getElementById('btn-clear-search');
    const dropdown = document.getElementById('search-results-dropdown');

    clearBtn.classList.toggle('hidden', q.length === 0);

    if (!q) {
        dropdown.classList.add('hidden');
        return;
    }

    const matches = buildingState.items.filter(item => {
        const fMeta = getFloorMeta(item.floor);
        return (
            (item.name && item.name.toLowerCase().includes(q)) ||
            (item.ip && item.ip.toLowerCase().includes(q)) ||
            (item.floor && item.floor.toLowerCase().includes(q)) ||
            (fMeta.shortName && fMeta.shortName.toLowerCase().includes(q)) ||
            (item.zone && item.zone.toLowerCase().includes(q)) ||
            (item.owner && item.owner.toLowerCase().includes(q)) ||
            (item.assetId && item.assetId.toLowerCase().includes(q)) ||
            (item.deviceType && item.deviceType.toLowerCase().includes(q))
        );
    });

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">找不到符合「${escapeHtml(query)}」的設備或空間</div>`;
    } else {
        dropdown.innerHTML = matches.slice(0, 12).map(m => `
            <button onclick="jumpToSearchResult('${m.id}')" class="w-full text-left px-3 py-2 hover:bg-sky-900/40 transition flex items-center justify-between gap-2">
                <div class="min-w-0">
                    <div class="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                        <span class="px-1.5 py-0.2 rounded bg-indigo-500/30 text-indigo-200 text-[10px]">${escapeHtml(getFloorMeta(m.floor).shortName)}</span>
                        <span>${escapeHtml(m.name)}</span>
                    </div>
                    <div class="text-[11px] text-slate-400 truncate">${m.ip ? m.ip + ' · ' : ''}${escapeHtml(m.zone || m.deviceType)}</div>
                </div>
                <i class="fa-solid fa-location-crosshairs text-sky-400 text-xs shrink-0"></i>
            </button>
        `).join('');
    }

    dropdown.classList.remove('hidden');
}

function clearSearch() {
    document.getElementById('global-search-input').value = '';
    document.getElementById('btn-clear-search').classList.add('hidden');
    document.getElementById('search-results-dropdown').classList.add('hidden');
}

function jumpToSearchResult(itemId) {
    document.getElementById('search-results-dropdown').classList.add('hidden');
    focusDeviceById(itemId);
}

function focusDeviceById(itemId) {
    const item = buildingState.items.find(i => i.id === itemId);
    if (!item) return;

    if (currentFloorMode !== 'ALL' && currentFloorMode !== item.floor) {
        setFloorMode(item.floor);
    }

    selectItem(itemId);

    const baseY = getFloorBaseY(item.floor);
    const targetY = baseY + (item.category === 'ap' ? 3.1 : 1.0);
    targetLookAt = new THREE.Vector3(item.pos.x, targetY, item.pos.z);
    targetCamPos = new THREE.Vector3(item.pos.x + 6.5, targetY + 6.5, item.pos.z + 7.5);
}

// =========================================================================
// 12. 圖層切換、統計更新與 JSON 匯出/匯入
// =========================================================================
function toggleLayer(layer, visible) {
    if (layer === 'cables') {
        showCables = visible;
        cablesGroup.visible = visible;
    } else if (layer === 'labels') {
        showLabels = visible;
        document.getElementById('labels-container').style.display = visible ? 'block' : 'none';
    } else if (layer === 'walls') {
        showWalls = visible;
        Object.values(objectEntryMap).forEach(e => {
            if (e.item.kind === 'structure') e.group.visible = visible;
        });
    }
}

function updateStatistics() {
    const devices = buildingState.items.filter(i => i.kind === 'device');
    let online = 0, maint = 0, offline = 0;

    devices.forEach(d => {
        if (d.status === 'offline') offline++;
        else if (d.status === 'maintenance') maint++;
        else online++;
    });

    const statOnline = document.getElementById('stat-online');
    const statMaint = document.getElementById('stat-maint');
    const statOffline = document.getElementById('stat-offline');
    if (statOnline) statOnline.textContent = online;
    if (statMaint) statMaint.textContent = maint;
    if (statOffline) statOffline.textContent = offline;

    const rooms = buildingState.items.filter(i => i.category === 'meeting_room');
    const inUseRooms = rooms.filter(r => r.inUse).length;
    const statMeetings = document.getElementById('stat-meetings-bar');
    if (statMeetings) {
        statMeetings.textContent = `會議室: ${inUseRooms} 使用中(綠燈) / ${rooms.length - inUseRooms} 空閒(黃燈)`;
    }

    const floorBar = document.getElementById('floor-counts-bar');
    if (floorBar) {
        floorBar.innerHTML = buildingState.floors.map(f => {
            const count = devices.filter(d => d.floor === f.id).length;
            return `<span>${escapeHtml(f.shortName)}: <strong class="text-slate-200">${count}</strong>台</span>`;
        }).join('');
    }
}

function exportJSON() {
    const exportPayload = {
        company: '鼎顓電子',
        exportedAt: new Date().toISOString(),
        version: '4.3-B1-5F-RaiseHand',
        ...buildingState
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dingzhuan_network_B1_5F_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出鼎顓電子全棟網路配置 JSON 備份檔');
}

function importJSON(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const parsed = JSON.parse(e.target.result);
            if (!Array.isArray(parsed.items) || !Array.isArray(parsed.links)) {
                throw new Error('JSON 格式缺少 items 或 links 陣列');
            }
            parsed.items.forEach(item => ensureSwitchPorts(item));
            buildingState = {
                floors: Array.isArray(parsed.floors) ? parsed.floors : JSON.parse(JSON.stringify(DEFAULT_FLOOR_CONFIG)),
                floorZones: Array.isArray(parsed.floorZones) ? parsed.floorZones : [],
                items: parsed.items,
                links: parsed.links,
                bookings: Array.isArray(parsed.bookings) ? parsed.bookings : [],
                supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : []
            };
            persistState();
            closeDetailPanel();
            renderFloorNavigationUI();
            renderFloorZonesList();
            updateSupportBadgeAndModal();
            rebuildFullScene();
            showToast(`成功匯入還原 ${parsed.items.length} 筆設備與空間資料！`);
        } catch (err) {
            showToast('匯入失敗：檔案格式不正確', 'warning');
        }
        event.target.value = '';
    };
    reader.readAsText(file);
}

function resetDefaultData() {
    localStorage.removeItem(STORAGE_KEY);
    buildingState = createDefaultBuildingData();
    persistState();
    closeDetailPanel();
    renderFloorNavigationUI();
    renderFloorZonesList();
    updateSupportBadgeAndModal();
    rebuildFullScene();
    showToast('已重置為鼎顓電子 B1 至 5F 預設網路配置');
}

let toastTimer = null;
function showToast(msg, type = 'info') {
    const banner = document.getElementById('toast-banner');
    const msgEl = document.getElementById('toast-msg');
    const iconEl = document.getElementById('toast-icon');
    if (!banner || !msgEl || !iconEl) return;

    msgEl.textContent = msg;
    if (type === 'warning') {
        iconEl.className = 'fa-solid fa-triangle-exclamation text-amber-400';
        banner.style.borderColor = 'rgba(245, 158, 11, 0.6)';
    } else {
        iconEl.className = 'fa-solid fa-circle-check text-sky-400';
        banner.style.borderColor = 'rgba(56, 189, 248, 0.5)';
    }

    banner.classList.remove('opacity-0');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        banner.classList.add('opacity-0');
    }, 3400);
}

// =========================================================================
// 13. 動畫主迴圈與 3D 標籤座標投影
// =========================================================================
function updateLabelsProjection() {
    if (!showLabels) return;
    const tempV = new THREE.Vector3();

    Object.values(objectEntryMap).forEach(entry => {
        if (entry.item.kind === 'structure' && !showWalls) {
            entry.labelEl.style.opacity = '0';
            return;
        }

        tempV.set(
            entry.group.position.x,
            entry.group.position.y + entry.anchorY,
            entry.group.position.z
        );
        tempV.project(camera);

        if (tempV.z > 1) {
            entry.labelEl.style.opacity = '0';
            return;
        }

        const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
        const y = (tempV.y * -0.5 + 0.5) * window.innerHeight;

        entry.labelEl.style.left = `${x}px`;
        entry.labelEl.style.top = `${y}px`;
        entry.labelEl.style.opacity = '1';
    });
}

function animate() {
    requestAnimationFrame(animate);

    if (targetCamPos && targetLookAt) {
        camera.position.lerp(targetCamPos, 0.085);
        controls.target.lerp(targetLookAt, 0.085);
        if (camera.position.distanceTo(targetCamPos) < 0.1) {
            targetCamPos = null;
            targetLookAt = null;
        }
    }

    controls.update();

    animatedPackets.forEach(pkt => {
        const fromStatus = objectEntryMap[pkt.fromId]?.item.status;
        const toStatus = objectEntryMap[pkt.toId]?.item.status;
        const isBroken = fromStatus === 'offline' || toStatus === 'offline';

        if (isBroken) {
            pkt.mesh.visible = false;
            pkt.tubeMat.color.setHex(0xef4444);
            pkt.tubeMat.opacity = 0.35;
        } else {
            pkt.mesh.visible = true;
            pkt.tubeMat.color.setHex(pkt.defaultColor);
            pkt.tubeMat.opacity = 0.78;
            pkt.progress = (pkt.progress + pkt.speed) % 1;
            const pt = pkt.curve.getPointAt(pkt.progress);
            pkt.mesh.position.copy(pt);
        }
    });

    const pulse = 0.85 + Math.sin(Date.now() * 0.006) * 0.2;
    Object.values(objectEntryMap).forEach(e => {
        if (e.statusLight) e.statusLight.scale.setScalar(pulse);
    });

    updateLabelsProjection();
    renderer.render(scene, camera);
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

// =========================================================================
// 14. 登入狀態監聽啟動入口
// =========================================================================
document.addEventListener('DOMContentLoaded', function () {
    const authOverlay = document.getElementById('auth-gate-overlay');
    let alreadyAuthed = false;
    try {
        alreadyAuthed = sessionStorage.getItem(AUTH_SESSION_KEY) === '1';
    } catch (e) {}

    if (alreadyAuthed) {
        unlockSystemAfterAuth();
    } else if (authOverlay) {
        authOverlay.classList.remove('hidden');
    }
});
    const pulse = 0.85 + Math.sin(Date.now() * 0.006) * 0.2;
    Object.values(objectEntryMap).forEach(e => {
        if (e.statusLight) e.statusLight.scale.setScalar(pulse);
    });

    updateLabelsProjection();
    renderer.render(scene, camera);
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

// =========================================================================
// 14. 登入狀態監聽啟動入口
// =========================================================================
document.addEventListener('DOMContentLoaded', function () {
    const authOverlay = document.getElementById('auth-gate-overlay');
    let alreadyAuthed = false;
    try {
        alreadyAuthed = sessionStorage.getItem(AUTH_SESSION_KEY) === '1';
    } catch (e) {}

    if (alreadyAuthed) {
        unlockSystemAfterAuth();
    } else if (authOverlay) {
        authOverlay.classList.remove('hidden');
    }
});
