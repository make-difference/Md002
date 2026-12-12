// --- 1. Data Management (Firebase Realtime Database + Local) ---
const FIREBASE_DB_URL = 'https://md-app1-default-rtdb.firebaseio.com';
const CUSTOMERS_NODE_URL = `${FIREBASE_DB_URL}/customers.json`;
const ROOT_DB_URL = `${FIREBASE_DB_URL}/.json`;

const REGISTER_PIN = "2468";
let isRegisterUnlocked = false;

let customers = JSON.parse(localStorage.getItem('mtd_customers')) || [];
let lastId = parseInt(localStorage.getItem('mtd_last_id')) || 0;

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

    return list.map((c, index) => {
        const rawId = pickField(c, ['id', 'ID', 'Id', 'رقم العميل', 'الرقم', 'code', 'Code'], index + 1);
        const rawName = pickField(c, ['name', 'Name', 'NAME', 'الاسم', 'اسم العميل', 'fullName', 'clientName'], '');
        const rawPhone = pickField(c, ['phone', 'Phone', 'PHONE', 'mobile', 'Mobile', 'الجوال', 'رقم الجوال', 'whatsapp'], '');
        const rawType = pickField(c, ['type', 'Type', 'نوع الاشتراك', 'النوع', 'plan'], '');
        const rawStart = pickField(c, ['startDate', 'start_date', 'StartDate', 'تاريخ البداية', 'البداية'], new Date().toISOString());
        const rawEnd = pickField(c, ['endDate', 'end_date', 'EndDate', 'expiryDate', 'تاريخ الانتهاء', 'تاريخ النهاية', 'النهاية'], new Date().toISOString());
        const rawDuration = parseInt(pickField(c, ['duration', 'Duration', 'المدة', 'الأيام'], 0), 10) || 0;

        const mealsSource = (c.meals && typeof c.meals === 'object') ? c.meals : c;
        const weightsSource = (c.weights && typeof c.weights === 'object') ? c.weights : c;

        return {
            ...c,
            id: String(rawId).padStart(5, '0'),
            name: String(rawName).trim(),
            phone: String(rawPhone).trim(),
            type: String(rawType).trim(),
            duration: rawDuration,
            startDate: rawStart,
            endDate: rawEnd,
            status: c.status || 'active',
            meals: {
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
    });
}

function computeMaxId(list) {
    let maxNum = 0;
    list.forEach(c => {
        const num = parseInt(c.id, 10);
        if (!isNaN(num) && num > maxNum) {
            maxNum = num;
        }
    });
    return maxNum;
}

function saveLocalCache() {
    localStorage.setItem('mtd_customers', JSON.stringify(customers));
    localStorage.setItem('mtd_last_id', lastId);
}

async function syncAllToCloud() {
    saveLocalCache();
    try {
        await fetch(CUSTOMERS_NODE_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(customers),
            keepalive: true
        });
    } catch (error) {
        console.log("فشلت المزامنة مع Firebase، سيتم المحاولة لاحقاً", error);
    }
}

async function syncCustomerAtIndex(index, partialData = null) {
    saveLocalCache();
    if (index < 0 || !customers[index]) return;

    const payload = partialData || customers[index];
    try {
        await fetch(`${FIREBASE_DB_URL}/customers/${index}.json`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            keepalive: true
        });
    } catch (error) {
        console.log("فشلت مزامنة العميل مع Firebase، سيتم المحاولة لاحقاً", error);
    }
}

async function loadDataFromCloud() {
    try {
        let response = await fetch(CUSTOMERS_NODE_URL, { cache: 'no-store' });
        let data = await response.json();

        if (!data) {
            const rootRes = await fetch(ROOT_DB_URL, { cache: 'no-store' });
            const rootData = await rootRes.json();
            if (rootData) {
                data = rootData;
            }
        }

        if (data) {
            customers = normalizeCustomersArray(data);
            const maxExistingId = computeMaxId(customers);
            lastId = Math.max(parseInt(localStorage.getItem('mtd_last_id')) || 0, maxExistingId);

            saveLocalCache();

            const regIdField = document.getElementById('reg-id');
            if (regIdField) regIdField.value = String(lastId + 1).padStart(5, '0');

            const consumeInput = document.getElementById('search-consume');
            const consumePage = document.getElementById('page-consume');
            if (consumeInput && consumeInput.value.trim() !== '' && consumePage && consumePage.style.display !== 'none') {
                searchCustomer('consume');
            }

            console.log("تمت المزامنة مع Firebase Realtime Database بنجاح");
        }
    } catch (error) {
        console.log("العمل في وضع الاوفلاين أو جاري المزامنة...", error);
    }
}

function generateId() {
    lastId++;
    return String(lastId).padStart(5, '0');
}

// --- 2. Navigation (التنقل بين الصفحات) ---
function nav(pageId) {
    if (pageId === 'register' && !isRegisterUnlocked) {
        const enteredPin = prompt("أدخل الرقم السري لقسم تسجيل الاشتراكات الجديدة:");
        if (enteredPin !== REGISTER_PIN) {
            alert("الرقم السري غير صحيح!");
            return;
        }
        isRegisterUnlocked = true;
    }

    document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
    
    if(pageId !== 'renew-form') {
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

    if (typeof event !== 'undefined' && event && event.target && event.target.tagName === 'BUTTON' && pageId !== 'renew-form') {
        event.target.classList.add('active');
    }
    
    if(pageId === 'register') {
        const regIdField = document.getElementById('reg-id');
        if (regIdField) regIdField.value = String(lastId + 1).padStart(5, '0');
    }
    if(pageId === 'tracking') loadTracking('new');
}

document.addEventListener('DOMContentLoaded', () => {
    const regIdField = document.getElementById('reg-id');
    if (regIdField) regIdField.value = String(lastId + 1).padStart(5, '0');
    nav('consume');
    loadDataFromCloud();
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        loadDataFromCloud();
    }
});

// --- 3. Registration Logic (تسجيل عميل جديد + واتساب) ---
const formRegister = document.getElementById('form-register');
if (formRegister) {
    formRegister.addEventListener('submit', function(e) {
        e.preventDefault();
        
        const start = new Date();
        const duration = parseInt(document.getElementById('reg-duration').value);
        const end = new Date(start);
        end.setDate(end.getDate() + duration);

        const newCustomer = {
            id: generateId(),
            name: document.getElementById('reg-name').value,
            phone: document.getElementById('reg-phone').value,
            type: document.getElementById('reg-type').value,
            meals: {
                chicken: parseInt(document.getElementById('reg-chicken').value) || 0,
                beef: parseInt(document.getElementById('reg-beef').value) || 0,
                fish: parseInt(document.getElementById('reg-fish').value) || 0,
                shrimp: parseInt(document.getElementById('reg-shrimp').value) || 0,
                snacks: parseInt(document.getElementById('reg-snacks').value) || 0
            },
            weights: {
                protein: parseInt(document.getElementById('reg-protein').value) || 0,
                carb: parseInt(document.getElementById('reg-carb').value) || 0
            },
            duration: duration,
            startDate: start.toISOString(),
            endDate: end.toISOString(),
            status: 'active'
        };

        const newIndex = customers.length;
        customers.push(newCustomer);
        saveLocalCache();
        syncCustomerAtIndex(newIndex);
        
        let waPhone = String(newCustomer.phone || '').trim();
        if (waPhone.startsWith('05')) {
            waPhone = '966' + waPhone.substring(1);
        }

        const waMessage = `مرحباً ${newCustomer.name} 👋
أهلاً بك في عائلة "اصنع الفرق" (MAKE DIFFERENCE)! 💛🖤
تم تفعيل اشتراكك بنجاح، ويسعدنا أن نكون جزءاً من رحلتك الصحية 💪

📋 *تفاصيل اشتراكك الأساسية:*
- رقم العميل: *${newCustomer.id}*
- نوع الاشتراك: ${newCustomer.type}
- المدة: ${newCustomer.duration} أيام (ينتهي في: ${new Date(newCustomer.endDate).toLocaleDateString('ar-SA')})

🍱 *تفاصيل الوجبات والماكروز:*
- الأوزان: (بروتين: ${newCustomer.weights.protein}g | كارب: ${newCustomer.weights.carb}g)
- الحصص: (دجاج: ${newCustomer.meals.chicken} | لحم: ${newCustomer.meals.beef} | سمك: ${newCustomer.meals.fish} | روبيان: ${newCustomer.meals.shrimp} | سناكس: ${newCustomer.meals.snacks})

🌟 *رأيك يصنع الفرق!*
سعادتك تهمنا، ونتمنى منك تقييم تجربتك معنا عبر الرابط التالي:
Https://maps.app.goo.gl/V9Bxgts76BFxKLVEA?g_st=ic

نتمنى لك يوماً مليئاً بالطاقة والصحة! ✨`;

        const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(waMessage)}`;
        window.open(waUrl, '_blank'); 

        alert('تم حفظ العميل! سيتم فتح الواتساب لإرسال التفاصيل.');
        this.reset();
        document.getElementById('reg-id').value = String(lastId + 1).padStart(5, '0');
    });
}

// --- 4. Search and Consume Logic (البحث والاستهلاك) ---
function updateCustomerField(id, field, value) {
    const index = customers.findIndex(x => String(x.id).padStart(5, '0') === String(id));
    if (index === -1) return;

    const cleanVal = String(value || '').trim();
    if (customers[index][field] === cleanVal) return;

    customers[index][field] = cleanVal;
    saveLocalCache();
    syncCustomerAtIndex(index, { [field]: cleanVal });
}

function searchCustomer(context) {
    const query = document.getElementById(`search-${context}`).value.trim().toLowerCase();
    const resultDiv = document.getElementById(`${context}-results`);
    resultDiv.innerHTML = '';

    const found = customers.filter(c => {
        const formattedId = String(c.id || '').padStart(5, '0').toLowerCase();
        const rawId = String(parseInt(c.id, 10) || '').toLowerCase();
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
        const displayId = String(c.id).padStart(5, '0');
        const computedDays = getRemainingDays(c);
        const daysText = computedDays === null ? 'غير محدد' : `${computedDays} يوم`;
        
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
                <p>النوع: ${c.type || '-'}</p>
                <p>الأيام المتبقية: ${daysText}</p>
                <hr>
                <div class="grid-2">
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
    const index = customers.findIndex(x => String(x.id).padStart(5, '0') === String(id));
    if (index === -1) return;

    const c = customers[index];
    
    c.meals.chicken = Math.max(0, (c.meals.chicken || 0) - (parseInt(document.getElementById(`con-ch-${id}`).value) || 0));
    c.meals.beef = Math.max(0, (c.meals.beef || 0) - (parseInt(document.getElementById(`con-be-${id}`).value) || 0));
    c.meals.fish = Math.max(0, (c.meals.fish || 0) - (parseInt(document.getElementById(`con-fi-${id}`).value) || 0));
    c.meals.shrimp = Math.max(0, (c.meals.shrimp || 0) - (parseInt(document.getElementById(`con-sh-${id}`).value) || 0));
    c.meals.snacks = Math.max(0, (c.meals.snacks || 0) - (parseInt(document.getElementById(`con-sn-${id}`).value) || 0));

    saveLocalCache();
    alert('تم تسجيل الاستهلاك وخصم الوجبات بنجاح');
    searchCustomer('consume');
    syncCustomerAtIndex(index, { meals: c.meals });
}

// --- 5. Full Page Renew Logic (صفحة التجديد الكاملة + واتساب) ---
function openRenewForm(id) {
    const c = customers.find(x => String(x.id).padStart(5, '0') === String(id));
    if (!c) return;
    
    document.getElementById('rnw-id').value = String(c.id).padStart(5, '0');
    document.getElementById('rnw-name').value = c.name;
    document.getElementById('rnw-type').value = c.type || '';
    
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
    formRenew.addEventListener('submit', function(e) {
        e.preventDefault();
        
        const id = document.getElementById('rnw-id').value;
        const index = customers.findIndex(x => String(x.id).padStart(5, '0') === String(id));
        if (index === -1) return alert('خطأ: لم يتم العثور على العميل');

        const c = customers[index];
        const duration = parseInt(document.getElementById('rnw-duration').value);

        c.type = document.getElementById('rnw-type').value;
        c.duration = duration;
        
        c.meals.chicken = parseInt(document.getElementById('rnw-chicken').value) || 0;
        c.meals.beef = parseInt(document.getElementById('rnw-beef').value) || 0;
        c.meals.fish = parseInt(document.getElementById('rnw-fish').value) || 0;
        c.meals.shrimp = parseInt(document.getElementById('rnw-shrimp').value) || 0;
        c.meals.snacks = parseInt(document.getElementById('rnw-snacks').value) || 0;

        if(!c.weights) c.weights = {};
        c.weights.protein = parseInt(document.getElementById('rnw-protein').value) || 0;
        c.weights.carb = parseInt(document.getElementById('rnw-carb').value) || 0;

        c.startDate = new Date().toISOString();
        const end = new Date();
        end.setDate(end.getDate() + duration);
        c.endDate = end.toISOString();

        saveLocalCache();
        syncCustomerAtIndex(index);

        let waPhone = String(c.phone || '').trim();
        if (waPhone.startsWith('05')) {
            waPhone = '966' + waPhone.substring(1);
        }

        const waMessage = `مرحباً ${c.name} 👋
شكراً لتجديد ثقتك في عائلة "اصنع الفرق" (MAKE DIFFERENCE)! 💛🖤
تم تجديد اشتراكك بنجاح، ومستمرين معاك في رحلتك الصحية 💪

📋 *تفاصيل اشتراكك الجديد:*
- رقم العميل: *${String(c.id).padStart(5, '0')}*
- نوع الاشتراك: ${c.type}
- المدة: ${c.duration} أيام (ينتهي في: ${new Date(c.endDate).toLocaleDateString('ar-SA')})

🍱 *تفاصيل الوجبات والماكروز:*
- الأوزان: (بروتين: ${c.weights.protein}g | كارب: ${c.weights.carb}g)
- الحصص: (دجاج: ${c.meals.chicken} | لحم: ${c.meals.beef} | سمك: ${c.meals.fish} | روبيان: ${c.meals.shrimp} | سناكس: ${c.meals.snacks})

🌟 *رأيك يصنع الفرق!*
سعادتك تهمنا، ونتمنى منك تقييم تجربتك معنا عبر الرابط التالي:
Https://maps.app.goo.gl/V9Bxgts76BFxKLVEA?g_st=ic

نتمنى لك دورة جديدة مليئة بالطاقة والصحة! ✨`;

        const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(waMessage)}`;
        window.open(waUrl, '_blank'); 

        alert(`تم تجديد اشتراك العميل ${c.name} بنجاح! سيتم فتح الواتساب لإرسال التفاصيل.`);
        
        nav('renew');
        document.getElementById('search-renew').value = String(c.id).padStart(5, '0');
        searchCustomer('renew');
    });
}

function deleteCustomer(id) {
    if(confirm('هل أنت متأكد من حذف هذا العميل؟')) {
        customers = customers.filter(x => String(x.id).padStart(5, '0') !== String(id));
        saveLocalCache();
        searchCustomer('renew');
        syncAllToCloud();
    }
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
        const totalMeals = (c.meals.chicken || 0) + (c.meals.beef || 0) + (c.meals.fish || 0) + (c.meals.shrimp || 0) + (c.meals.snacks || 0);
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
        const displayId = String(c.id).padStart(5, '0');
        const endObj = parseFlexibleDate(c.endDate);
        const endText = endObj ? endObj.toLocaleDateString('ar-SA') : 'غير محدد';
        content.innerHTML += `<div class="card">
            <strong>${c.name} (#${displayId})</strong> - ${c.phone} <br>
            ينتهي في: ${endText}
        </div>`;
    });
}

function exportTracking() {
    if(currentTrackingView.length === 0) return alert('لا توجد بيانات لتصديرها');
    
    let csv = 'ID,Name,Phone,Type,End Date\n';
    currentTrackingView.forEach(c => {
        const displayId = String(c.id).padStart(5, '0');
        const endObj = parseFlexibleDate(c.endDate);
        const endText = endObj ? endObj.toLocaleDateString() : '';
        csv += `${displayId},${c.name},${c.phone},${c.type},${endText}\n`;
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
    const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);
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
            if(data.customers) {
                customers = normalizeCustomersArray(data.customers);
                lastId = Math.max(parseInt(data.lastId) || 0, computeMaxId(customers));
                await syncAllToCloud();
                alert('تم استيراد البيانات بنجاح!');
                location.reload();
            }
        } catch(err) {
            alert('ملف غير صالح!');
        }
    }
    reader.readAsText(file);
}
