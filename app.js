// --- 1. Data Management (Firebase Realtime Database + Local) ---
const FIREBASE_DB_URL = 'https://md-app1-default-rtdb.firebaseio.com';
const CUSTOMERS_NODE_URL = `${FIREBASE_DB_URL}/customers.json`;
const ROOT_DB_URL = `${FIREBASE_DB_URL}/.json`;

const REGISTER_PIN = "2468";
const AUTO_SYNC_INTERVAL_MS = 20000;

let customers = JSON.parse(localStorage.getItem('mtd_customers')) || [];
let lastId = parseInt(localStorage.getItem('mtd_last_id')) || 0;
let isSyncing = false;

function normalizeIdKey(id) {
    const num = parseInt(String(id || '').replace(/\D/g, ''), 10);
    return isNaN(num) ? '' : String(num).padStart(5, '0');
}

function pickField(obj, keys, fallback = '') {
    if (!obj || typeof obj !== 'object') return fallback;
    for (const k of keys) {
        if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
            return obj[k];
        }
    }
    return fallback;
}

function parseFlexibleDate(value) {
    if (!value) return null;
    if (value instanceof Date) {
        return isNaN(value.getTime()) ? null : value;
    }
    const str = String(value).trim();
    if (!str) return null;

    let d = new Date(str);
    if (!isNaN(d.getTime())) return d;

    const slashMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (slashMatch) {
        const day = parseInt(slashMatch[1], 10);
        const month = parseInt(slashMatch[2], 10) - 1;
        const year = parseInt(slashMatch[3], 10);
        d = new Date(year, month, day);
        if (!isNaN(d.getTime())) return d;
    }

    return null;
}

function getRemainingDays(customer) {
    if (!customer || typeof customer !== 'object') return null;

    let endObj = parseFlexibleDate(
        pickField(customer, ['endDate', 'end_date', 'EndDate', 'expiryDate', 'تاريخ الانتهاء', 'تاريخ النهاية', 'النهاية'], '')
    );

    if (!endObj) {
        const startObj = parseFlexibleDate(
            pickField(customer, ['startDate', 'start_date', 'StartDate', 'تاريخ البداية', 'البداية'], '')
        );
        const durationDays = parseInt(pickField(customer, ['duration', 'Duration', 'المدة', 'الأيام'], 0), 10) || 0;
        if (startObj && durationDays > 0) {
            endObj = new Date(startObj);
            endObj.setDate(endObj.getDate() + durationDays);
        }
    }

    if (!endObj) return null;

    const now = new Date();
    const diffMs = endObj.getTime() - now.getTime();
    const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return days > 0 ? days : 0;
}

function normalizeCustomersArray(rawData) {
    let list = [];
    if (Array.isArray(rawData)) {
        list = rawData.filter(item => item && typeof item === 'object');
    } else if (rawData && typeof rawData === 'object') {
        if (Array.isArray(rawData.customers)) {
            list = rawData.customers.filter(item => item && typeof item === 'object');
        } else {
            list = Object.values(rawData).filter(item => item && typeof item === 'object');
        }
    }

    const seenIds = new Set();
    const cleaned = [];

    list.forEach((c, index) => {
        const rawId = pickField(c, ['id', 'ID', 'Id', 'رقم العميل', 'الرقم', 'code', 'Code'], index + 1);
        const formattedId = normalizeIdKey(rawId) || String(index + 1).padStart(5, '0');

        const rawName = pickField(c, ['name', 'Name', 'NAME', 'الاسم', 'اسم العميل', 'fullName', 'clientName'], '');
        const rawPhone = pickField(c, ['phone', 'Phone', 'PHONE', 'mobile', 'Mobile', 'الجوال', 'رقم الجوال', 'whatsapp'], '');
        const rawType = pickField(c, ['type', 'Type', 'نوع الاشتراك', 'النوع', 'plan'], '');
        const rawBranch = pickField(c, ['branch', 'Branch', 'الفرع', 'موقع الاشتراك'], 'فرع الهيئة');
        const rawDelivery = pickField(c, ['delivery', 'Delivery', 'التوصيل'], 'لا');
        const rawStart = pickField(c, ['startDate', 'start_date', 'StartDate', 'تاريخ البداية', 'البداية'], new Date().toISOString());
        const rawEnd = pickField(c, ['endDate', 'end_date', 'EndDate', 'expiryDate', 'تاريخ الانتهاء', 'تاريخ النهاية', 'النهاية'], new Date().toISOString());
        const rawDuration = parseInt(pickField(c, ['duration', 'Duration', 'المدة', 'الأيام'], 0), 10) || 0;

        const mealsSource = (c.meals && typeof c.meals === 'object') ? c.meals : c;
        const weightsSource = (c.weights && typeof c.weights === 'object') ? c.weights : c;

        const normalizedItem = {
            ...c,
            id: formattedId,
            name: String(rawName).trim(),
            phone: String(rawPhone).trim(),
            type: String(rawType).trim(),
            branch: String(rawBranch).trim(),
            delivery: String(rawDelivery).trim() === 'نعم' ? 'نعم' : 'لا',
            duration: rawDuration,
            startDate: rawStart,
            endDate: rawEnd,
            status: c.status || 'active',
            meals: {
                breakfast: parseInt(pickField(mealsSource, ['breakfast', 'Breakfast', 'فطور', 'الفطور'], 0)) || 0,
                chicken: parseInt(pickField(mealsSource, ['chicken', 'Chicken', 'دجاج'], 0)) || 0,
                beef: parseInt(pickField(mealsSource, ['beef', 'Beef', 'لحم'], 0)) || 0,
                fish: parseInt(pickField(mealsSource, ['fish', 'Fish', 'سمك'], 0)) || 0,
                shrimp: parseInt(pickField(mealsSource, ['shrimp', 'Shrimp', 'روبيان', 'جمبري'], 0)) || 0,
                snacks: parseInt(pickField(mealsSource, ['snacks', 'Snacks', 'سناكس', 'سناك'], 0)) || 0
            },
            weights: {
                protein: parseInt(pickField(weightsSource, ['protein', 'Protein', 'بروتين'], 0)) || 0,
                carb: parseInt(pickField(weightsSource, ['carb', 'carbs', 'Carb', 'Carbs', 'كارب'], 0)) || 0
            }
        };

        if (seenIds.has(normalizedItem.id)) {
            const existingIdx = cleaned.findIndex(item => item.id === normalizedItem.id);
            if (existingIdx !== -1) {
                cleaned[existingIdx] = { ...cleaned[existingIdx], ...normalizedItem };
            }
            return;
        }

        seenIds.add(normalizedItem.id);
        cleaned.push(normalizedItem);
    });

    return cleaned;
}

function computeMaxId(list) {
    let maxNum = 0;
    list.forEach(c => {
        const num = parseInt(String(c.id || '').replace(/\D/g, ''), 10);
        if (!isNaN(num) && num > maxNum) {
            maxNum = num;
        }
    });
    return maxNum;
}

function saveLocalCache() {
    localStorage.setItem('mtd_customers', JSON.stringify(customers));
    localStorage.setItem('mtd_last_id', String(lastId));
}

async function syncAllToCloud() {
    saveLocalCache();
    isSyncing = true;
    try {
        const response = await fetch(CUSTOMERS_NODE_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(customers),
            cache: 'no-store',
            keepalive: true
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
    } catch (error) {
        console.log("فشلت المزامنة مع Firebase، سيتم المحاولة لاحقاً", error);
    } finally {
        isSyncing = false;
    }
}

async function syncCustomerAtIndex(index, partialData = null) {
    saveLocalCache();
    if (index < 0 || !customers[index]) return;

    const payload = partialData || customers[index];
    isSyncing = true;
    try {
        const response = await fetch(`${FIREBASE_DB_URL}/customers/${index}.json`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            cache: 'no-store',
            keepalive: true
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
    } catch (error) {
        console.log("فشلت مزامنة العميل مع Firebase، سيتم المحاولة لاحقاً", error);
    } finally {
        isSyncing = false;
    }
}

function isUserTypingInInputs() {
    const active = document.activeElement;
    if (!active) return false;
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (active.id === 'search-consume' || active.id === 'search-renew') return false;
        return true;
    }
    return false;
}

async function loadDataFromCloud(forceRender = false) {
    if (isSyncing) return;
    try {
        const response = await fetch(`${CUSTOMERS_NODE_URL}?t=${Date.now()}`, { cache: 'no-store' });
        const data = await response.json();

        if (Array.isArray(data) || (data && typeof data === 'object')) {
            customers = normalizeCustomersArray(data);
        } else if (data === null) {
            customers = [];
        }

        const maxExistingId = computeMaxId(customers);
        lastId = Math.max(parseInt(localStorage.getItem('mtd_last_id'), 10) || 0, maxExistingId);
        saveLocalCache();

        const regIdField = document.getElementById('reg-id');
        if (regIdField) regIdField.value = String(lastId + 1).padStart(5, '0');

        if (!isUserTypingInInputs() || forceRender) {
            const consumeInput = document.getElementById('search-consume');
            const consumePage = document.getElementById('page-consume');
            if (consumeInput && consumeInput.value.trim() !== '' && consumePage && consumePage.style.display !== 'none') {
                searchCustomer('consume');
            }

            const renewInput = document.getElementById('search-renew');
            const renewPage = document.getElementById('page-renew');
            if (renewInput && renewInput.value.trim() !== '' && renewPage && renewPage.style.display !== 'none') {
                searchCustomer('renew');
            }
        }
    } catch (error) {
        console.log("العمل في وضع الاوفلاين أو جاري المزامنة...", error);
    }
}

function generateUniqueId() {
    const usedIds = new Set(customers.map(c => normalizeIdKey(c.id)));
    let candidate = Math.max(lastId, computeMaxId(customers)) + 1;
    let formatted = String(candidate).padStart(5, '0');

    while (usedIds.has(formatted)) {
        candidate++;
        formatted = String(candidate).padStart(5, '0');
    }

    lastId = candidate;
    return formatted;
}

// --- 2. Navigation (التنقل بين الصفحات) ---
function nav(pageId, eventObj = null) {
    if (pageId === 'register') {
        const enteredPin = prompt("أدخل الرقم السري (2468) لقسم تسجيل الاشتراكات الجديدة:");
        if (enteredPin !== REGISTER_PIN) {
            alert("الرقم السري غير صحيح!");
            return;
        }
    }

    document.querySelectorAll('.page').forEach(p => p.style.display = 'none');

    if (pageId !== 'renew-form') {
        document.querySelectorAll('.nav-links button').forEach(b => {
            b.classList.remove('active');
            const onclickAttr = b.getAttribute('onclick') || '';
            if (onclickAttr.includes(`'${pageId}'`) || onclickAttr.includes(`"${pageId}"`)) {
                b.classList.add('active');
            }
        });
    }

    const targetPage = document.getElementById('page-' + pageId);
    if (targetPage) targetPage.style.display = 'block';

    const ev = eventObj || (typeof event !== 'undefined' ? event : null);
    if (ev && ev.target && ev.target.tagName === 'BUTTON' && pageId !== 'renew-form') {
        ev.target.classList.add('active');
    }

    if (pageId === 'register') {
        loadDataFromCloud().then(() => {
            const regIdField = document.getElementById('reg-id');
            if (regIdField) regIdField.value = String(Math.max(lastId, computeMaxId(customers)) + 1).padStart(5, '0');
        });
    }
    if (pageId === 'tracking') loadTracking('new');
}

document.addEventListener('DOMContentLoaded', () => {
    nav('consume');
    loadDataFromCloud(true);

    setInterval(() => {
        if (document.visibilityState === 'visible') {
            loadDataFromCloud(false);
        }
    }, AUTO_SYNC_INTERVAL_MS);
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        loadDataFromCloud(false);
    }
});

// --- 3. Registration Logic (تسجيل عميل جديد + واتساب) ---
const formRegister = document.getElementById('form-register');
if (formRegister) {
    formRegister.addEventListener('submit', async function(e) {
        e.preventDefault();

        await loadDataFromCloud(false);

        const start = new Date();
        const duration = parseInt(document.getElementById('reg-duration').value, 10) || 0;
        const end = new Date(start);
        end.setDate(end.getDate() + duration);

        const breakfastEl = document.getElementById('reg-breakfast');
        const deliveryEl = document.getElementById('reg-delivery');
        const branchEl = document.getElementById('reg-branch');

        const breakfastCount = breakfastEl ? (parseInt(breakfastEl.value, 10) || 0) : 0;
        const deliveryChoice = deliveryEl && String(deliveryEl.value).trim() === 'نعم' ? 'نعم' : 'لا';
        const branchChoice = branchEl && String(branchEl.value).trim() ? String(branchEl.value).trim() : 'فرع الهيئة';

        const newId = generateUniqueId();

        const newCustomer = {
            id: newId,
            name: document.getElementById('reg-name').value.trim(),
            phone: document.getElementById('reg-phone').value.trim(),
            type: document.getElementById('reg-type').value.trim(),
            branch: branchChoice,
            delivery: deliveryChoice,
            meals: {
                breakfast: breakfastCount,
                chicken: parseInt(document.getElementById('reg-chicken').value, 10) || 0,
                beef: parseInt(document.getElementById('reg-beef').value, 10) || 0,
                fish: parseInt(document.getElementById('reg-fish').value, 10) || 0,
                shrimp: parseInt(document.getElementById('reg-shrimp').value, 10) || 0,
                snacks: parseInt(document.getElementById('reg-snacks').value, 10) || 0
            },
            weights: {
                protein: parseInt(document.getElementById('reg-protein').value, 10) || 0,
                carb: parseInt(document.getElementById('reg-carb').value, 10) || 0
            },
            duration: duration,
            startDate: start.toISOString(),
            endDate: end.toISOString(),
            status: 'active'
        };

        customers.push(newCustomer);
        await syncAllToCloud();

        let waPhone = String(newCustomer.phone || '').replace(/\s+/g, '');
        if (waPhone.startsWith('05')) {
            waPhone = '966' + waPhone.substring(1);
        }

        const deliveryLine = deliveryChoice === 'نعم'
            ? `\n🚚 *التوصيل:* يرجى التواصل في أسرع وقت مع مسؤول التوصيل عمر وإرسال موقع التوصيل واختيارات الوجبات المراد استلامها على الرقم: *0562116232*`
            : `\n🚚 *التوصيل:* لا (الاستلام من الفرع)`;

        const waMessage = `مرحباً ${newCustomer.name} 👋
أهلاً بك في عائلة "اصنع الفرق" (MAKE DIFFERENCE)! 💛🖤
تم تفعيل اشتراكك بنجاح، ويسعدنا أن نكون جزءاً من رحلتك الصحية 💪

📋 *تفاصيل اشتراكك الأساسية:*
- رقم العميل: *${newCustomer.id}*
- نوع الاشتراك: ${newCustomer.type}
- موقع عمل الاشتراك: ${newCustomer.branch}
- المدة: ${newCustomer.duration} أيام (ينتهي في: ${new Date(newCustomer.endDate).toLocaleDateString('ar-SA')})${deliveryLine}

🍱 *تفاصيل الوجبات والماكروز:*
- الأوزان: (بروتين: ${newCustomer.weights.protein}g | كارب: ${newCustomer.weights.carb}g)
- الحصص: (فطور: ${newCustomer.meals.breakfast} | دجاج: ${newCustomer.meals.chicken} | لحم: ${newCustomer.meals.beef} | سمك: ${newCustomer.meals.fish} | روبيان: ${newCustomer.meals.shrimp} | سناكس: ${newCustomer.meals.snacks})

🌟 *رأيك يصنع الفرق!*
سعادتك تهمنا، يرجى تقييم تجربتك معنا عبر الروابط التالية:
- فرع البلد: https://maps.app.goo.gl/V9Bxgts76BFxKLVEA?g_st=ic
- فرع الهيئة: https://maps.app.goo.gl/w1jMoHqzMcADttvu8

نتمنى لك يوماً مليئاً بالطاقة والصحة! ✨`;

        const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(waMessage)}`;
        window.open(waUrl, '_blank');

        alert('تم حفظ العميل! سيتم فتح الواتساب لإرسال التفاصيل.');
        this.reset();
        nav('consume');
    });
}

// --- 4. Search and Consume Logic (البحث والاستهلاك) ---
function updateCustomerField(id, field, value) {
    const targetId = normalizeIdKey(id);
    const index = customers.findIndex(x => normalizeIdKey(x.id) === targetId);
    if (index === -1) return;

    const cleanVal = String(value || '').trim();
    if (customers[index][field] === cleanVal) return;

    customers[index][field] = cleanVal;
    syncCustomerAtIndex(index, { [field]: cleanVal });
}

function searchCustomer(context) {
    const query = document.getElementById(`search-${context}`).value.trim().toLowerCase();
    const resultDiv = document.getElementById(`${context}-results`);
    resultDiv.innerHTML = '';

    const found = customers.filter(c => {
        const formattedId = normalizeIdKey(c.id).toLowerCase();
        const rawId = String(parseInt(formattedId, 10) || '').toLowerCase();
        const name = String(c.name || '').toLowerCase();
        const phone = String(c.phone || '').toLowerCase();
        return formattedId.includes(query) ||
               (rawId && rawId.includes(query)) ||
               name.includes(query) ||
               phone.includes(query);
    });

    if (found.length === 0) {
        resultDiv.innerHTML = '<p>لم يتم العثور على نتائج.</p>';
        return;
    }

    found.forEach(c => {
        const displayId = normalizeIdKey(c.id);
        const computedDays = getRemainingDays(c);
        const daysText = computedDays === null ? 'غير محدد' : `${computedDays} يوم`;
        const breakfastVal = c.meals && c.meals.breakfast ? c.meals.breakfast : 0;

        let html = `<div class="card">`;

        if (context === 'renew') {
            const safeName = String(c.name || '').replace(/"/g, '&quot;');
            const safePhone = String(c.phone || '').replace(/"/g, '&quot;');
            html += `
                <h3>#${displayId}</h3>
                <div style="margin-bottom:8px;">
                    <label>الاسم:</label>
                    <input type="text" value="${safeName}"
                        onchange="updateCustomerField('${displayId}', 'name', this.value)"
                        onkeydown="if(event.key==='Enter'){this.blur();}">
                </div>
                <div style="margin-bottom:8px;">
                    <label>الجوال:</label>
                    <input type="text" value="${safePhone}"
                        onchange="updateCustomerField('${displayId}', 'phone', this.value)"
                        onkeydown="if(event.key==='Enter'){this.blur();}">
                </div>
                <p>الفرع: ${c.branch || 'فرع الهيئة'} | التوصيل: ${c.delivery || 'لا'}</p>
                <p>النوع: ${c.type || '-'}</p>
                <p>الأيام المتبقية: ${daysText}</p>
                <hr>
                <button onclick="openRenewForm('${displayId}')" class="btn-primary" style="margin-bottom:5px;">🔄 تجديد الاشتراك والوجبات</button>
                <button onclick="deleteCustomer('${displayId}')" class="btn-danger">🗑️ حذف العميل</button>
            </div>`;
        } else if (context === 'consume') {
            html += `
                <h3>${c.name || 'بدون اسم'} (#${displayId})</h3>
                <p>الجوال: ${c.phone || '-'}</p>
                <p>الفرع: ${c.branch || 'فرع الهيئة'} | التوصيل: ${c.delivery || 'لا'}</p>
                <p>النوع: ${c.type || '-'}</p>
                <p>الأيام المتبقية: ${daysText}</p>
                <hr>
                <div class="grid-2">
                    <div>🥐 فطور: ${breakfastVal} <br><input type="number" id="con-br-${displayId}" min="0" value="0"></div>
                    <div>🍗 دجاج: ${c.meals.chicken} <br><input type="number" id="con-ch-${displayId}" min="0" value="0"></div>
                    <div>🥩 لحم: ${c.meals.beef} <br><input type="number" id="con-be-${displayId}" min="0" value="0"></div>
                    <div>🐟 سمك: ${c.meals.fish} <br><input type="number" id="con-fi-${displayId}" min="0" value="0"></div>
                    <div>🍤 روبيان: ${c.meals.shrimp} <br><input type="number" id="con-sh-${displayId}" min="0" value="0"></div>
                    <div>🍪 سناكس: ${c.meals.snacks} <br><input type="number" id="con-sn-${displayId}" min="0" value="0"></div>
                </div>
                <button onclick="recordConsumption('${displayId}')" class="btn-primary" style="margin-top:10px;">💾 تسجيل الاستهلاك</button>
            </div>`;
        } else {
            html += `
                <h3>${c.name || 'بدون اسم'} (#${displayId})</h3>
                <p>الجوال: ${c.phone || '-'}</p>
                <p>النوع: ${c.type || '-'}</p>
                <p>الأيام المتبقية: ${daysText}</p>
            </div>`;
        }
        resultDiv.innerHTML += html;
    });
}

function recordConsumption(id) {
    const targetId = normalizeIdKey(id);
    const index = customers.findIndex(x => normalizeIdKey(x.id) === targetId);
    if (index === -1) return;

    const c = customers[index];
    const brInput = document.getElementById(`con-br-${targetId}`);

    if (brInput) {
        c.meals.breakfast = Math.max(0, (c.meals.breakfast || 0) - (parseInt(brInput.value, 10) || 0));
    }
    c.meals.chicken = Math.max(0, (c.meals.chicken || 0) - (parseInt(document.getElementById(`con-ch-${targetId}`).value, 10) || 0));
    c.meals.beef = Math.max(0, (c.meals.beef || 0) - (parseInt(document.getElementById(`con-be-${targetId}`).value, 10) || 0));
    c.meals.fish = Math.max(0, (c.meals.fish || 0) - (parseInt(document.getElementById(`con-fi-${targetId}`).value, 10) || 0));
    c.meals.shrimp = Math.max(0, (c.meals.shrimp || 0) - (parseInt(document.getElementById(`con-sh-${targetId}`).value, 10) || 0));
    c.meals.snacks = Math.max(0, (c.meals.snacks || 0) - (parseInt(document.getElementById(`con-sn-${targetId}`).value, 10) || 0));

    alert('تم تسجيل الاستهلاك وخصم الوجبات بنجاح');
    searchCustomer('consume');
    syncCustomerAtIndex(index, { meals: c.meals });
}

// --- 5. Full Page Renew Logic (صفحة التجديد الكاملة + واتساب) ---
function openRenewForm(id) {
    const targetId = normalizeIdKey(id);
    const c = customers.find(x => normalizeIdKey(x.id) === targetId);
    if (!c) return;

    document.getElementById('rnw-id').value = targetId;
    document.getElementById('rnw-name').value = c.name;
    document.getElementById('rnw-type').value = c.type || '';

    const rnwBr = document.getElementById('rnw-breakfast');
    if (rnwBr) rnwBr.value = c.meals.breakfast || 0;

    document.getElementById('rnw-chicken').value = c.meals.chicken || 0;
    document.getElementById('rnw-beef').value = c.meals.beef || 0;
    document.getElementById('rnw-fish').value = c.meals.fish || 0;
    document.getElementById('rnw-shrimp').value = c.meals.shrimp || 0;
    document.getElementById('rnw-snacks').value = c.meals.snacks || 0;

    document.getElementById('rnw-protein').value = c.weights ? c.weights.protein : 0;
    document.getElementById('rnw-carb').value = c.weights ? c.weights.carb : 0;
    document.getElementById('rnw-duration').value = c.duration || 0;

    nav('renew-form');
}

const formRenew = document.getElementById('form-renew');
if (formRenew) {
    formRenew.addEventListener('submit', async function(e) {
        e.preventDefault();

        const targetId = normalizeIdKey(document.getElementById('rnw-id').value);
        const index = customers.findIndex(x => normalizeIdKey(x.id) === targetId);
        if (index === -1) return alert('خطأ: لم يتم العثور على العميل');

        const c = customers[index];
        const duration = parseInt(document.getElementById('rnw-duration').value, 10) || 0;

        c.type = document.getElementById('rnw-type').value;
        c.duration = duration;

        const rnwBr = document.getElementById('rnw-breakfast');
        c.meals.breakfast = rnwBr ? (parseInt(rnwBr.value, 10) || 0) : (c.meals.breakfast || 0);
        c.meals.chicken = parseInt(document.getElementById('rnw-chicken').value, 10) || 0;
        c.meals.beef = parseInt(document.getElementById('rnw-beef').value, 10) || 0;
        c.meals.fish = parseInt(document.getElementById('rnw-fish').value, 10) || 0;
        c.meals.shrimp = parseInt(document.getElementById('rnw-shrimp').value, 10) || 0;
        c.meals.snacks = parseInt(document.getElementById('rnw-snacks').value, 10) || 0;

        if (!c.weights) c.weights = {};
        c.weights.protein = parseInt(document.getElementById('rnw-protein').value, 10) || 0;
        c.weights.carb = parseInt(document.getElementById('rnw-carb').value, 10) || 0;

        c.startDate = new Date().toISOString();
        const end = new Date();
        end.setDate(end.getDate() + duration);
        c.endDate = end.toISOString();

        await syncCustomerAtIndex(index);

        let waPhone = String(c.phone || '').replace(/\s+/g, '');
        if (waPhone.startsWith('05')) {
            waPhone = '966' + waPhone.substring(1);
        }

        const deliveryLine = c.delivery === 'نعم'
            ? `\n🚚 *التوصيل:* يرجى التواصل في أسرع وقت مع مسؤول التوصيل عمر وإرسال موقع التوصيل واختيارات الوجبات المراد استلامها على الرقم: *0562116232*`
            : `\n🚚 *التوصيل:* لا (الاستلام من الفرع)`;

        const waMessage = `مرحباً ${c.name} 👋
شكراً لتجديد ثقتك في عائلة "اصنع الفرق" (MAKE DIFFERENCE)! 💛🖤
تم تجديد اشتراكك بنجاح، ومستمرين معاك في رحلتك الصحية 💪

📋 *تفاصيل اشتراكك الجديد:*
- رقم العميل: *${targetId}*
- نوع الاشتراك: ${c.type}
- موقع عمل الاشتراك: ${c.branch || 'فرع الهيئة'}
- المدة: ${c.duration} أيام (ينتهي في: ${new Date(c.endDate).toLocaleDateString('ar-SA')})${deliveryLine}

🍱 *تفاصيل الوجبات والماكروز:*
- الأوزان: (بروتين: ${c.weights.protein}g | كارب: ${c.weights.carb}g)
- الحصص: (فطور: ${c.meals.breakfast || 0} | دجاج: ${c.meals.chicken} | لحم: ${c.meals.beef} | سمك: ${c.meals.fish} | روبيان: ${c.meals.shrimp} | سناكس: ${c.meals.snacks})

🌟 *رأيك يصنع الفرق!*
سعادتك تهمنا، يرجى تقييم تجربتك معنا عبر الروابط التالية:
- فرع البلد: https://maps.app.goo.gl/V9Bxgts76BFxKLVEA?g_st=ic
- فرع الهيئة: https://maps.app.goo.gl/w1jMoHqzMcADttvu8

نتمنى لك دورة جديدة مليئة بالطاقة والصحة! ✨`;

        const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(waMessage)}`;
        window.open(waUrl, '_blank');

        alert(`تم تجديد اشتراك العميل ${c.name} بنجاح! سيتم فتح الواتساب لإرسال التفاصيل.`);

        nav('renew');
        document.getElementById('search-renew').value = targetId;
        searchCustomer('renew');
    });
}

async function deleteCustomer(id) {
    const targetId = normalizeIdKey(id);
    if (!confirm(`هل أنت متأكد من حذف العميل #${targetId}؟`)) return;

    await loadDataFromCloud(false);
    customers = customers.filter(x => normalizeIdKey(x.id) !== targetId);
    lastId = computeMaxId(customers);
    saveLocalCache();

    try {
        await fetch(CUSTOMERS_NODE_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(customers),
            cache: 'no-store',
            keepalive: true
        });
    } catch (error) {
        console.log("فشل حذف العميل من Firebase", error);
    }

    const renewInput = document.getElementById('search-renew');
    if (renewInput && renewInput.value.trim() !== '') {
        searchCustomer('renew');
    }
    alert('تم حذف العميل نهائياً.');
}

// --- 6. Tracking Logic (متابعة الاشتراكات) ---
let currentTrackingView = [];

function loadTracking(type) {
    const content = document.getElementById('tracking-content');
    content.innerHTML = '';
    const now = new Date();

    currentTrackingView = customers.filter(c => {
        const remaining = getRemainingDays(c);
        const daysLeft = remaining === null ? 9999 : remaining;
        const totalMeals = (c.meals.breakfast || 0) + (c.meals.chicken || 0) + (c.meals.beef || 0) + (c.meals.fish || 0) + (c.meals.shrimp || 0) + (c.meals.snacks || 0);
        const startObj = parseFlexibleDate(c.startDate);
        const hoursSinceStart = startObj ? Math.abs(now - startObj) / 36e5 : 9999;

        if (type === 'new') return hoursSinceStart <= 24;
        if (type === 'expiring') return (daysLeft <= 3 && daysLeft > 0) || (totalMeals <= 3 && totalMeals > 0);
        if (type === 'expired') return daysLeft <= 0 || totalMeals <= 0;
    });

    if (currentTrackingView.length === 0) {
        content.innerHTML = '<p>لا يوجد عملاء في هذه القائمة حالياً.</p>';
        return;
    }

    currentTrackingView.forEach(c => {
        const displayId = normalizeIdKey(c.id);
        const endObj = parseFlexibleDate(c.endDate);
        const endText = endObj ? endObj.toLocaleDateString('ar-SA') : 'غير محدد';
        content.innerHTML += `<div class="card">
            <strong>${c.name} (#${displayId})</strong> - ${c.phone} (${c.branch || 'فرع الهيئة'}) <br>
            ينتهي في: ${endText}
        </div>`;
    });
}

function exportTracking() {
    if (currentTrackingView.length === 0) return alert('لا توجد بيانات لتصديرها');

    let csv = 'ID,Name,Phone,Type,Branch,Delivery,End Date\n';
    currentTrackingView.forEach(c => {
        const displayId = normalizeIdKey(c.id);
        const endObj = parseFlexibleDate(c.endDate);
        const endText = endObj ? endObj.toLocaleDateString() : '';
        csv += `${displayId},${c.name},${c.phone},${c.type},${c.branch || ''},${c.delivery || 'لا'},${endText}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "mtd_export.csv";
    link.click();
}

// --- 7. Backup Logic (استيراد وتصدير) ---
function exportAllData() {
    const dataStr = JSON.stringify({ customers, lastId });
    const dataUri = 'data:application/json;charset=utf-8,' + encodeURIComponent(dataStr);
    const linkElement = document.createElement('a');
    linkElement.setAttribute('href', dataUri);
    linkElement.setAttribute('download', 'mtd_full_backup.json');
    linkElement.click();
}

function importData() {
    const file = document.getElementById('import-file').files[0];
    if (!file) return alert('يرجى اختيار ملف أولاً');

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const data = JSON.parse(e.target.result);
            if (data.customers) {
                customers = normalizeCustomersArray(data.customers);
                lastId = Math.max(parseInt(data.lastId, 10) || 0, computeMaxId(customers));
                await syncAllToCloud();
                alert('تم استيراد البيانات بنجاح!');
                location.reload();
            }
        } catch (err) {
            alert('ملف غير صالح!');
        }
    };
    reader.readAsText(file);
}
