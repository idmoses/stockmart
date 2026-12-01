import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let me = null; // signed-in profile: { id, email, full_name, role }
const CUR = 'GHS';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = (n) => `${CUR} ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n) => Number(n || 0).toLocaleString('en-US');
const ref = (prefix) => `${prefix}-${Date.now().toString(36).toUpperCase()}`;
const ok = (res) => { if (res.error) throw res.error; return res.data; };
const date = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const friendly = (e) => {
  if (typeof e === 'string') return e;
  if (e?.code === '23505') return 'That SKU or reference already exists.';
  if (e?.code === '23503') return 'This record is linked to other data and cannot be deleted.';
  if (e?.code === '42P01' || e?.code === 'PGRST205') return 'Database setup is incomplete: run sql/schema.sql and sql/accounts.sql in Supabase.';
  return e?.message || 'Something went wrong.';
};
function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = `fixed bottom-5 right-5 z-[60] px-4 py-3 rounded-xl shadow-lg text-sm text-white ${type === 'error' ? 'bg-red-600' : 'bg-[#15803D]'}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}
const fail = (e) => toast(friendly(e), 'error');

function status(p) {
  if (p.quantity <= 0) return ['Out of Stock', 'pill-red'];
  if (p.quantity <= p.min_stock_level) return ['Low Stock', 'pill-amber'];
  return ['In Stock', 'pill-green'];
}
const pill = (p) => { const [t, c] = status(p); return `<span class="pill ${c}">${t}</span>`; };
const empty = (text, cols) => `<tr><td colspan="${cols}" class="text-center py-10 text-slate-400">${text}</td></tr>`;

// ---------- Modal ----------
function openModal(title, html, onSubmit) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal').style.display = 'grid';
  const form = $('#modal-body form');
  if (form && onSubmit) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try { await onSubmit(new FormData(form)); closeModal(); }
      catch (err) { fail(err); }
      finally { btn.disabled = false; }
    });
  }
}
const closeModal = () => { $('#modal').style.display = 'none'; $('#modal-body').innerHTML = ''; };
$('#modal-close').onclick = closeModal;

const field = (label, name, val = '', type = 'text', attrs = '') =>
  `<label class="block"><span class="lbl">${label}</span><input name="${name}" type="${type}" value="${esc(val)}" ${attrs} class="inp"></label>`;
const select = (label, name, opts, val = '', attrs = '') =>
  `<label class="block"><span class="lbl">${label}</span><select name="${name}" ${attrs} class="inp">${opts.map(([v, t]) => `<option value="${esc(v)}" ${v == val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const submitBtn = (t) => `<button type="submit" class="btn w-full py-2.5 mt-2">${t}</button>`;

// ---------- Accounts: sign in, sign up, forgot password, account ----------
let recovering = false;
const SCREENS = { auth: 'grid', recovery: 'grid', app: 'flex' };
function show(name) {
  for (const [id, d] of Object.entries(SCREENS)) $('#' + id).style.display = id === name ? d : 'none';
}
function authTab(mode) {
  document.querySelectorAll('[data-auth]').forEach(f => { f.style.display = f.dataset.auth === mode ? 'block' : 'none'; });
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('tab-on', b.dataset.tab === mode));
}
function checkPasswords(pw, confirm) {
  if (pw.length < 8) throw 'Password must be at least 8 characters.';
  if (pw !== confirm) throw 'Passwords do not match.';
}
async function submit(form, work) {
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try { await work(new FormData(form)); }
  catch (e) { fail(e); }
  finally { btn.disabled = false; }
}

async function enterApp(session) {
  const { data, error } = await sb.from('profiles').select('id,email,full_name,role').eq('id', session.user.id).maybeSingle();
  if (error) throw error;
  me = data ?? { id: session.user.id, email: session.user.email, full_name: '', role: 'pending' };
  adminUnlocked = false;
  if (me.role === 'pending') {
    show('auth');
    throw 'Your account is waiting for admin approval.';
  }
  show('app');
  $('#user-email').textContent = me.full_name || me.email;
  $('#nav-users').style.display = me.role === 'admin' ? '' : 'none';
  route();
}

function openAccount() {
  openModal('My account', `
    <div class="space-y-5">
      <div class="text-sm space-y-2">
        <p><span class="text-slate-500">Name:</span> <span class="font-semibold">${esc(me.full_name || '—')}</span></p>
        <p><span class="text-slate-500">Email:</span> <span class="font-semibold">${esc(me.email)}</span></p>
        <p><span class="text-slate-500">Role:</span> <span class="pill ${me.role === 'admin' ? 'pill-green' : 'pill-amber'}">${me.role === 'admin' ? 'Admin' : 'Staff'}</span></p>
      </div>
      <form class="space-y-3 border-t border-slate-100 pt-4">
        <p class="font-semibold text-sm">Change password</p>
        ${field('New password', 'password', '', 'password', 'minlength="8" required')}
        ${field('Confirm new password', 'confirm', '', 'password', 'minlength="8" required')}
        ${submitBtn('Update password')}
      </form>
      <button id="modal-signout" class="btn bg-red-600 w-full py-2.5">Sign out</button>
    </div>`, async (fd) => {
      checkPasswords(fd.get('password'), fd.get('confirm'));
      const { error } = await sb.auth.updateUser({ password: fd.get('password') });
      if (error) throw error;
      toast('Password updated');
    });
  $('#modal-signout').onclick = () => { closeModal(); sb.auth.signOut(); };
}

function bindAccount() {
  document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => authTab(b.dataset.tab); });

  $('#signin-form').onsubmit = (e) => {
    e.preventDefault();
    submit(e.target, async (fd) => {
      const { error } = await sb.auth.signInWithPassword({ email: fd.get('email').trim(), password: fd.get('password') });
      if (error) throw error;
    });
  };

  $('#signup-form').onsubmit = (e) => {
    e.preventDefault();
    const form = e.target;
    submit(form, async (fd) => {
      checkPasswords(fd.get('password'), fd.get('confirm'));
      const { data, error } = await sb.auth.signUp({
        email: fd.get('email').trim(),
        password: fd.get('password'),
        options: { data: { full_name: fd.get('name').trim() } },
      });
      if (error) throw error;
      form.reset();
      authTab('signin');
      toast(data.session ? 'Account created. Waiting for admin approval.' : 'Check your email to confirm your account.');
    });
  };

  $('#forgot-form').onsubmit = (e) => {
    e.preventDefault();
    submit(e.target, async (fd) => {
      const { error } = await sb.auth.resetPasswordForEmail(fd.get('email').trim(), {
        redirectTo: location.origin + location.pathname,
      });
      if (error) throw error;
      authTab('signin');
      toast('If an account exists for that email, a reset link is on its way.');
    });
  };

  $('#recovery-form').onsubmit = (e) => {
    e.preventDefault();
    submit(e.target, async (fd) => {
      checkPasswords(fd.get('password'), fd.get('confirm'));
      const { error } = await sb.auth.updateUser({ password: fd.get('password') });
      if (error) throw error;
      history.replaceState(null, '', location.pathname);
      recovering = false;
      const { data: { session } } = await sb.auth.getSession();
      await enterApp(session);
      toast('Password updated');
    });
  };

  $('#logout').onclick = () => sb.auth.signOut();
  $('#user-email').onclick = openAccount;
}

function init() {
  bindAccount();
  authTab('signin');
  show('auth'); // always show a screen, even before the session check finishes
  if (SUPABASE_ANON_KEY.startsWith('YOUR-')) {
    return fail('This app is not configured yet. Add your Supabase details in config.js.');
  }
  sb.auth.onAuthStateChange(async (event, session) => {
    try {
      if (event === 'PASSWORD_RECOVERY') { recovering = true; return show('recovery'); }
      if (recovering) return;
      if (!session) { me = null; return show('auth'); }
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
      await enterApp(session);
    } catch (e) {
      me = null;
      show('auth');
      fail(e);
    }
  });
}

// ---------- Routing ----------
const cache = {};
let cart = [];   // sale items
let pcart = [];  // purchase items

async function route() {
  const name = location.hash.slice(1) || 'dashboard';
  const view = (name === 'users' && me?.role !== 'admin') ? views.dashboard : (views[name] || views.dashboard);
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === name));
  $('#view').innerHTML = `<div class="text-slate-400 py-20 text-center"><i class="fa-solid fa-spinner fa-spin"></i> Loading…</div>`;
  try { await view(); }
  catch (e) { $('#view').innerHTML = `<div class="card text-red-600">${esc(friendly(e))}</div>`; }
}
window.addEventListener('hashchange', route);

const lookups = async () => {
  const [cats, sups] = await Promise.all([
    sb.from('categories').select('id,name').order('name').then(ok),
    sb.from('suppliers').select('id,name').order('name').then(ok),
  ]);
  return { cats, sups };
};

// ---------- Dashboard ----------
async function dashboard() {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const [P, I, R, S] = await Promise.all([
    sb.from('products').select('id,name,sku,quantity,min_stock_level,cost_price').then(ok),
    sb.from('sale_items').select('quantity,subtotal,sales!inner(sale_date)').gte('sales.sale_date', since).then(ok),
    sb.from('sales').select('sale_reference,total_amount,payment_method,sale_date').order('sale_date', { ascending: false }).limit(5).then(ok),
    sb.from('suppliers').select('id', { count: 'exact', head: true }),
  ]);
  const stockValue = P.reduce((s, p) => s + p.quantity * p.cost_price, 0);
  const units = I.reduce((s, i) => s + i.quantity, 0);
  const revenue = I.reduce((s, i) => s + Number(i.subtotal), 0);
  const low = P.filter(p => p.quantity > 0 && p.quantity <= p.min_stock_level);
  const out = P.filter(p => p.quantity <= 0);

  const cards = [
    ['fa-boxes-stacked', 'Total Products', num(P.length), 'Items in catalog'],
    ['fa-sack-dollar', 'Stock Value', money(stockValue), 'Quantity × cost price'],
    ['fa-cart-shopping', 'Units Sold', num(units), 'Last 30 days'],
    ['fa-chart-line', 'Total Revenue', money(revenue), 'Last 30 days'],
  ];
  const stats = [['Suppliers', S.count ?? 0], ['Low stock', low.length], ['Out of stock', out.length]];

  $('#view').innerHTML = `
    <h1 class="text-2xl font-bold">Inventory Analytics</h1>
    <p class="text-sm text-slate-500">Overview of your store</p>
    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mt-6">
      ${cards.map(([ic, t, v, d]) => `
        <div class="card">
          <div class="flex items-center gap-3"><span class="icon"><i class="fa-solid ${ic}"></i></span><p class="text-sm text-slate-500">${t}</p></div>
          <p class="text-2xl font-bold mt-3">${v}</p>
          <p class="text-xs text-slate-400 mt-1">${d}</p>
        </div>`).join('')}
    </div>
    <div class="grid gap-4 grid-cols-3 mt-4">
      ${stats.map(([t, v]) => `<div class="card text-center"><p class="text-xs text-slate-500">${t}</p><p class="text-xl font-bold">${v}</p></div>`).join('')}
    </div>
    <div class="grid gap-6 xl:grid-cols-3 mt-6">
      <div class="table-wrap xl:col-span-2">
        <h2 class="font-semibold p-5 pb-2">Recent Sales</h2>
        <table class="w-full text-sm">
          <thead><tr><th>Reference</th><th>Payment</th><th>Date</th><th class="text-right">Total</th></tr></thead>
          <tbody>${R.length ? R.map(s => `<tr><td class="font-semibold">${esc(s.sale_reference)}</td><td>${esc(s.payment_method)}</td><td>${date(s.sale_date)}</td><td class="text-right">${money(s.total_amount)}</td></tr>`).join('') : empty('No sales yet.', 4)}</tbody>
        </table>
      </div>
      <div class="card">
        <h2 class="font-semibold mb-3">Stock Alerts</h2>
        ${[...out, ...low].length === 0 ? '<p class="text-sm text-slate-400">All products are sufficiently stocked.</p>' : `
        <ul class="space-y-3">
          ${out.map(p => `<li class="flex justify-between text-sm"><span>${esc(p.name)} <span class="text-slate-400">(${esc(p.sku)})</span></span>${pill(p)}</li>`).join('')}
          ${low.map(p => `<li class="flex justify-between text-sm"><span>${esc(p.name)} <span class="text-slate-400">(${esc(p.sku)})</span></span>${pill(p)}</li>`).join('')}
        </ul>`}
      </div>
    </div>`;
}

// ---------- Products ----------
async function products() {
  const [list, lk] = await Promise.all([
    sb.from('products').select('*, categories(name), suppliers(name)').order('name').then(ok),
    lookups(),
  ]);
  cache.products = list;
  cache.lk = lk;

  $('#view').innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div><h1 class="text-2xl font-bold">Products</h1><p class="text-sm text-slate-500">Manage your inventory and catalog</p></div>
      <button class="btn" data-act="newProduct"><i class="fa-solid fa-plus"></i> Add Product</button>
    </div>
    <div class="card mt-6 flex flex-wrap gap-3">
      <input id="f-q" placeholder="Search name or SKU…" class="inp flex-1 min-w-[200px]">
      <select id="f-cat" class="inp max-w-[200px]"><option value="">All categories</option>${lk.cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
      <select id="f-status" class="inp max-w-[180px]"><option value="">All statuses</option><option>In Stock</option><option>Low Stock</option><option>Out of Stock</option></select>
    </div>
    <div class="table-wrap mt-6">
      <table class="w-full text-sm min-w-[860px]">
        <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Cost</th><th>Price</th><th>Qty</th><th>Status</th><th>Supplier</th><th class="text-right">Actions</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>`;

  const draw = () => {
    const q = $('#f-q').value.trim().toLowerCase();
    const c = $('#f-cat').value;
    const s = $('#f-status').value;
    const rows = list.filter(p =>
      (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) &&
      (!c || p.category_id === c) &&
      (!s || status(p)[0] === s));
    $('#rows').innerHTML = rows.length ? rows.map(p => `
      <tr class="hover:bg-slate-50">
        <td class="font-semibold">${esc(p.name)}</td>
        <td>${esc(p.sku)}</td>
        <td>${esc(p.categories?.name ?? '—')}</td>
        <td>${money(p.cost_price)}</td>
        <td>${money(p.selling_price)}</td>
        <td>${num(p.quantity)}</td>
        <td>${pill(p)}</td>
        <td>${esc(p.suppliers?.name ?? '—')}</td>
        <td class="text-right whitespace-nowrap">
          <button class="icon-btn" title="Edit" data-act="editProduct" data-id="${p.id}"><i class="fa-regular fa-pen-to-square"></i></button>
          <button class="icon-btn text-red-600" title="Delete" data-act="delProduct" data-id="${p.id}"><i class="fa-regular fa-trash-can"></i></button>
        </td>
      </tr>`).join('')
      : empty(list.length ? 'No products match your filters.' : 'No products yet. Click “Add Product” to start.', 9);
  };
  ['#f-q', '#f-cat', '#f-status'].forEach(id => $(id).addEventListener('input', draw));
  draw();
}

function productForm(p, lk) {
  const isEdit = !!p.id;
  return `<form class="space-y-3">
    ${field('Name', 'name', p.name, 'text', 'required')}
    <div class="grid grid-cols-2 gap-3">${field('SKU', 'sku', p.sku, 'text', 'required')}${field('Barcode', 'barcode', p.barcode)}</div>
    <div class="grid grid-cols-2 gap-3">
      ${select('Category', 'category_id', [['', 'None'], ...lk.cats.map(c => [c.id, c.name])], p.category_id)}
      ${select('Supplier', 'supplier_id', [['', 'None'], ...lk.sups.map(s => [s.id, s.name])], p.supplier_id)}
    </div>
    <div class="grid grid-cols-2 gap-3">
      ${field('Cost price', 'cost_price', p.cost_price ?? 0, 'number', 'step="0.01" min="0" required')}
      ${field('Selling price', 'selling_price', p.selling_price ?? 0, 'number', 'step="0.01" min="0" required')}
    </div>
    <div class="grid grid-cols-2 gap-3">
      ${field(isEdit ? 'Quantity (use Stock page)' : 'Opening quantity', 'quantity', p.quantity ?? 0, 'number', `min="0" ${isEdit ? 'disabled' : 'required'}`)}
      ${field('Min stock level', 'min_stock_level', p.min_stock_level ?? 5, 'number', 'min="0" required')}
    </div>
    ${submitBtn(isEdit ? 'Update product' : 'Add product')}
  </form>`;
}

async function productModal(p = {}) {
  const lk = cache.lk || await lookups();
  openModal(p.id ? 'Edit product' : 'New product', productForm(p, lk), async (fd) => {
    const body = {
      name: fd.get('name').trim(),
      sku: fd.get('sku').trim().toUpperCase(),
      barcode: fd.get('barcode')?.trim() || null,
      category_id: fd.get('category_id') || null,
      supplier_id: fd.get('supplier_id') || null,
      cost_price: +fd.get('cost_price'),
      selling_price: +fd.get('selling_price'),
      min_stock_level: Math.trunc(+fd.get('min_stock_level')),
      updated_at: new Date().toISOString(),
    };
    if (!body.name) throw 'Product name is required.';
    if (!body.sku) throw 'SKU is required.';
    if (body.cost_price < 0 || body.selling_price < 0) throw 'Prices cannot be negative.';
    if (body.min_stock_level < 0) throw 'Minimum stock cannot be negative.';

    if (p.id) {
      ok(await sb.from('products').update(body).eq('id', p.id));
      toast('Product updated');
    } else {
      const created = ok(await sb.from('products').insert({ ...body, quantity: 0 }).select().single());
      const qty = Math.trunc(+fd.get('quantity') || 0);
      if (qty > 0) ok(await sb.rpc('adjust_stock', { p_product: created.id, p_change: qty, p_type: 'Stock Adjustment', p_notes: 'Opening stock' }));
      toast('Product added');
    }
    products();
  });
}

async function deleteProduct(id) {
  if (!confirm('Delete this product? This cannot be undone.')) return;
  try {
    ok(await sb.from('products').delete().eq('id', id));
    toast('Product deleted');
    products();
  } catch (e) { fail(e); }
}

// ---------- Sales ----------
async function sales() {
  const [sellable, recent] = await Promise.all([
    sb.from('products').select('id,name,quantity,selling_price').gt('quantity', 0).order('name').then(ok),
    sb.from('sales').select('sale_reference,total_amount,payment_method,sale_date').order('sale_date', { ascending: false }).limit(20).then(ok),
  ]);
  cache.sellable = sellable;

  $('#view').innerHTML = `
    <h1 class="text-2xl font-bold">Sales</h1>
    <p class="text-sm text-slate-500">Record a sale. Stock is reduced automatically and atomically.</p>
    <div class="grid gap-6 xl:grid-cols-3 mt-6">
      <div class="card xl:col-span-2">
        <form id="sale-add" class="flex flex-wrap gap-3 items-end">
          <label class="flex-1 min-w-[200px]"><span class="lbl">Product</span>
            <select id="sale-prod" class="inp">${sellable.map(p => `<option value="${p.id}">${esc(p.name)} (${p.quantity} in stock)</option>`).join('')}</select></label>
          <label class="w-24"><span class="lbl">Qty</span><input id="sale-qty" type="number" min="1" value="1" class="inp"></label>
          <button class="btn" ${sellable.length ? '' : 'disabled'}>Add</button>
        </form>
        <div id="cart" class="table-wrap mt-4"></div>
      </div>
      <div class="card">
        <form id="sale-done" class="space-y-3">
          <label class="block"><span class="lbl">Payment method</span>
            <select name="payment" class="inp">${['Cash', 'Bank Transfer', 'POS', 'Other'].map(m => `<option>${m}</option>`).join('')}</select></label>
          <label class="block"><span class="lbl">Discount</span><input id="sale-disc" name="discount" type="number" min="0" step="0.01" value="0" class="inp"></label>
          <label class="block"><span class="lbl">Notes</span><textarea name="notes" rows="2" class="inp"></textarea></label>
          <div class="flex justify-between font-semibold pt-2"><span>Total</span><span id="sale-total">${money(0)}</span></div>
          <button class="btn w-full py-2.5">Complete sale</button>
        </form>
      </div>
    </div>
    <div class="table-wrap mt-6">
      <h2 class="font-semibold p-5 pb-2">Recent sales</h2>
      <table class="w-full text-sm">
        <thead><tr><th>Reference</th><th>Payment</th><th>Date</th><th class="text-right">Total</th></tr></thead>
        <tbody>${recent.length ? recent.map(s => `<tr><td class="font-semibold">${esc(s.sale_reference)}</td><td>${esc(s.payment_method)}</td><td>${date(s.sale_date)}</td><td class="text-right">${money(s.total_amount)}</td></tr>`).join('') : empty('No sales recorded yet.', 4)}</tbody>
      </table>
    </div>`;

  $('#sale-add').onsubmit = (e) => {
    e.preventDefault();
    const p = cache.sellable.find(x => x.id === $('#sale-prod').value);
    const qty = Math.trunc(+$('#sale-qty').value);
    if (!p) return fail('Select a product');
    if (!(qty > 0)) return fail('Quantity must be at least 1');
    const inCart = cart.filter(c => c.product_id === p.id).reduce((s, c) => s + c.quantity, 0);
    if (inCart + qty > p.quantity) return fail(`Only ${p.quantity} × ${p.name} available`);
    const existing = cart.find(c => c.product_id === p.id);
    if (existing) existing.quantity += qty;
    else cart.push({ product_id: p.id, name: p.name, quantity: qty, unit_price: p.selling_price });
    drawCart('sale');
  };
  $('#sale-disc').oninput = () => drawCart('sale');
  $('#sale-done').onsubmit = async (e) => {
    e.preventDefault();
    if (!cart.length) return fail('Add at least one product to the sale');
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      ok(await sb.rpc('record_sale', {
        p_reference: ref('SAL'),
        p_payment: fd.get('payment'),
        p_discount: +fd.get('discount') || 0,
        p_notes: fd.get('notes') || null,
        p_items: cart.map(({ product_id, quantity }) => ({ product_id, quantity })),
      }));
      cart = [];
      toast('Sale recorded and stock updated');
      sales();
    } catch (err) { fail(err); }
    finally { btn.disabled = false; }
  };
  drawCart('sale');
}

// ---------- Purchases ----------
async function purchases() {
  const [prods, sups, hist] = await Promise.all([
    sb.from('products').select('id,name,cost_price').order('name').then(ok),
    sb.from('suppliers').select('id,name').order('name').then(ok),
    sb.from('purchases').select('purchase_reference,total_amount,purchase_date,suppliers(name)').order('purchase_date', { ascending: false }).limit(20).then(ok),
  ]);
  cache.purchaseProducts = prods;

  $('#view').innerHTML = `
    <h1 class="text-2xl font-bold">Purchases</h1>
    <p class="text-sm text-slate-500">Record stock received from suppliers. Confirming adds stock and updates cost price.</p>
    <div class="grid gap-6 xl:grid-cols-3 mt-6">
      <div class="card xl:col-span-2">
        <form id="pur-add" class="flex flex-wrap gap-3 items-end">
          <label class="flex-1 min-w-[200px]"><span class="lbl">Product</span>
            <select id="pur-prod" class="inp">${prods.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
          <label class="w-24"><span class="lbl">Qty</span><input id="pur-qty" type="number" min="1" value="1" class="inp"></label>
          <label class="w-32"><span class="lbl">Unit cost</span><input id="pur-cost" type="number" min="0" step="0.01" placeholder="Default" class="inp"></label>
          <button class="btn" ${prods.length ? '' : 'disabled'}>Add</button>
        </form>
        <div id="pcart" class="table-wrap mt-4"></div>
      </div>
      <div class="card">
        <form id="pur-done" class="space-y-3">
          <label class="block"><span class="lbl">Supplier</span>
            <select name="supplier" required class="inp"><option value="">Select supplier</option>${sups.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
          <label class="block"><span class="lbl">Notes</span><textarea name="notes" rows="2" class="inp"></textarea></label>
          <div class="flex justify-between font-semibold pt-2"><span>Total</span><span id="pur-total">${money(0)}</span></div>
          <button class="btn w-full py-2.5">Confirm purchase</button>
        </form>
      </div>
    </div>
    <div class="table-wrap mt-6">
      <h2 class="font-semibold p-5 pb-2">Purchase history</h2>
      <table class="w-full text-sm">
        <thead><tr><th>Reference</th><th>Supplier</th><th>Date</th><th class="text-right">Total</th></tr></thead>
        <tbody>${hist.length ? hist.map(p => `<tr><td class="font-semibold">${esc(p.purchase_reference)}</td><td>${esc(p.suppliers?.name ?? '—')}</td><td>${date(p.purchase_date)}</td><td class="text-right">${money(p.total_amount)}</td></tr>`).join('') : empty('No purchases recorded yet.', 4)}</tbody>
      </table>
    </div>`;

  $('#pur-add').onsubmit = (e) => {
    e.preventDefault();
    const p = prods.find(x => x.id === $('#pur-prod').value);
    const qty = Math.trunc(+$('#pur-qty').value);
    const raw = $('#pur-cost').value;
    const cost = raw === '' ? p?.cost_price ?? 0 : +raw;
    if (!p) return fail('Select a product');
    if (!(qty > 0)) return fail('Quantity must be at least 1');
    if (cost < 0) return fail('Cost cannot be negative');
    pcart.push({ product_id: p.id, name: p.name, quantity: qty, unit_cost: cost });
    drawCart('purchase');
  };
  $('#pur-done').onsubmit = async (e) => {
    e.preventDefault();
    if (!pcart.length) return fail('Add at least one product');
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      ok(await sb.rpc('record_purchase', {
        p_reference: ref('PUR'),
        p_supplier: fd.get('supplier'),
        p_notes: fd.get('notes') || null,
        p_items: pcart.map(({ product_id, quantity, unit_cost }) => ({ product_id, quantity, unit_cost })),
      }));
      pcart = [];
      toast('Purchase recorded and stock updated');
      purchases();
    } catch (err) { fail(err); }
    finally { btn.disabled = false; }
  };
  drawCart('purchase');
}

// Shared cart renderer for sales and purchases
function drawCart(kind) {
  const isSale = kind === 'sale';
  const items = isSale ? cart : pcart;
  const price = (i) => (isSale ? i.unit_price : i.unit_cost);
  const el = $(isSale ? '#cart' : '#pcart');
  el.innerHTML = items.length ? `
    <table class="w-full text-sm">
      <thead><tr><th>Product</th><th>Qty</th><th>${isSale ? 'Price' : 'Unit cost'}</th><th>Subtotal</th><th></th></tr></thead>
      <tbody>${items.map((i, idx) => `
        <tr><td class="font-semibold">${esc(i.name)}</td><td>${i.quantity}</td><td>${money(price(i))}</td><td>${money(i.quantity * price(i))}</td>
        <td class="text-right"><button class="icon-btn text-red-600" data-act="rmCart" data-kind="${kind}" data-id="${idx}"><i class="fa-solid fa-xmark"></i></button></td></tr>`).join('')}
      </tbody></table>`
    : `<p class="p-6 text-center text-sm text-slate-400">No items added yet.</p>`;

  const subtotal = items.reduce((s, i) => s + i.quantity * price(i), 0);
  if (isSale) {
    const disc = Math.max(+$('#sale-disc')?.value || 0, 0);
    $('#sale-total').textContent = money(Math.max(subtotal - disc, 0));
  } else {
    $('#pur-total').textContent = money(subtotal);
  }
}

// ---------- Stock ----------
async function stock() {
  const [prods, moves] = await Promise.all([
    sb.from('products').select('id,name,sku,quantity,min_stock_level').order('name').then(ok),
    sb.from('stock_movements').select('movement_type,quantity,previous_stock,new_stock,notes,created_at,products(name)')
      .order('created_at', { ascending: false }).limit(50).then(ok),
  ]);

  $('#view').innerHTML = `
    <h1 class="text-2xl font-bold">Stock Management</h1>
    <p class="text-sm text-slate-500">Every change is recorded as a stock movement.</p>
    <div class="grid gap-6 xl:grid-cols-3 mt-6">
      <div class="card">
        <h2 class="font-semibold mb-3">Record stock movement</h2>
        <form id="adj" class="space-y-3">
          <label class="block"><span class="lbl">Product</span>
            <select name="product" class="inp">${prods.map(p => `<option value="${p.id}">${esc(p.name)} (${p.quantity})</option>`).join('')}</select></label>
          <label class="block"><span class="lbl">Type</span>
            <select name="type" class="inp"><option>Stock Adjustment</option><option>Return</option><option>Damaged Goods</option></select></label>
          <label class="block"><span class="lbl">Quantity</span><input name="qty" type="number" step="1" required class="inp" placeholder="Adjustment: use − to reduce"></label>
          <label class="block"><span class="lbl">Notes</span><input name="notes" class="inp"></label>
          <button class="btn w-full py-2.5" ${prods.length ? '' : 'disabled'}>Save movement</button>
        </form>
      </div>
      <div class="table-wrap xl:col-span-2">
        <table class="w-full text-sm">
          <thead><tr><th>Product</th><th>SKU</th><th>Qty</th><th>Min</th><th>Status</th></tr></thead>
          <tbody>${prods.length ? prods.map(p => `<tr><td class="font-semibold">${esc(p.name)}</td><td>${esc(p.sku)}</td><td>${num(p.quantity)}</td><td>${p.min_stock_level}</td><td>${pill(p)}</td></tr>`).join('') : empty('No products yet.', 5)}</tbody>
        </table>
      </div>
    </div>
    <div class="table-wrap mt-6">
      <h2 class="font-semibold p-5 pb-2">Stock movement history (latest 50)</h2>
      <table class="w-full text-sm">
        <thead><tr><th>Date</th><th>Product</th><th>Type</th><th>Change</th><th>Before</th><th>After</th><th>Notes</th></tr></thead>
        <tbody>${moves.length ? moves.map(m => `
          <tr><td>${new Date(m.created_at).toLocaleString('en-GB')}</td><td class="font-semibold">${esc(m.products?.name ?? '—')}</td><td>${esc(m.movement_type)}</td>
          <td class="${m.quantity < 0 ? 'text-red-600' : 'text-[#15803D]'} font-semibold">${m.quantity > 0 ? '+' : ''}${m.quantity}</td>
          <td>${m.previous_stock}</td><td>${m.new_stock}</td><td>${esc(m.notes ?? '')}</td></tr>`).join('')
          : empty('No stock movements yet.', 7)}</tbody>
      </table>
    </div>`;

  $('#adj').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const type = fd.get('type');
    let n = Math.trunc(+fd.get('qty'));
    if (!n) return fail('Quantity cannot be zero');
    if (type === 'Return') n = Math.abs(n);
    if (type === 'Damaged Goods') n = -Math.abs(n);
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      ok(await sb.rpc('adjust_stock', { p_product: fd.get('product'), p_change: n, p_type: type, p_notes: fd.get('notes') || null }));
      toast('Stock updated');
      stock();
    } catch (err) { fail(err); }
    finally { btn.disabled = false; }
  };
}

// ---------- Suppliers ----------
async function suppliers() {
  const list = await sb.from('suppliers').select('*').order('name').then(ok);
  cache.suppliers = list;
  $('#view').innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div><h1 class="text-2xl font-bold">Suppliers</h1><p class="text-sm text-slate-500">Who you buy stock from</p></div>
      <button class="btn" data-act="newSupplier"><i class="fa-solid fa-plus"></i> Add Supplier</button>
    </div>
    <div class="table-wrap mt-6">
      <table class="w-full text-sm min-w-[700px]">
        <thead><tr><th>Name</th><th>Company</th><th>Phone</th><th>Email</th><th>Contact person</th><th class="text-right">Actions</th></tr></thead>
        <tbody>${list.length ? list.map(s => `
          <tr><td class="font-semibold">${esc(s.name)}</td><td>${esc(s.company_name ?? '—')}</td><td>${esc(s.phone ?? '—')}</td><td>${esc(s.email ?? '—')}</td><td>${esc(s.contact_person ?? '—')}</td>
          <td class="text-right whitespace-nowrap">
            <button class="icon-btn" data-act="editSupplier" data-id="${s.id}"><i class="fa-regular fa-pen-to-square"></i></button>
            <button class="icon-btn text-red-600" data-act="delSupplier" data-id="${s.id}"><i class="fa-regular fa-trash-can"></i></button>
          </td></tr>`).join('') : empty('No suppliers yet.', 6)}</tbody>
      </table>
    </div>`;
}

function supplierModal(s = {}) {
  openModal(s.id ? 'Edit supplier' : 'New supplier', `
    <form class="space-y-3">
      ${field('Name', 'name', s.name, 'text', 'required')}
      <div class="grid grid-cols-2 gap-3">${field('Company', 'company_name', s.company_name)}${field('Contact person', 'contact_person', s.contact_person)}</div>
      <div class="grid grid-cols-2 gap-3">${field('Phone', 'phone', s.phone)}${field('Email', 'email', s.email, 'email')}</div>
      ${field('Address', 'address', s.address)}
      <label class="block"><span class="lbl">Notes</span><textarea name="notes" rows="2" class="inp">${esc(s.notes ?? '')}</textarea></label>
      ${submitBtn('Save supplier')}
    </form>`, async (fd) => {
      const body = {
        name: fd.get('name').trim(),
        company_name: fd.get('company_name') || null,
        contact_person: fd.get('contact_person') || null,
        phone: fd.get('phone') || null,
        email: fd.get('email') || null,
        address: fd.get('address') || null,
        notes: fd.get('notes') || null,
      };
      if (!body.name) throw 'Supplier name is required.';
      if (s.id) ok(await sb.from('suppliers').update(body).eq('id', s.id));
      else ok(await sb.from('suppliers').insert(body));
      toast('Supplier saved');
      suppliers();
    });
}

async function deleteSupplier(id) {
  if (!confirm('Delete this supplier? Linked products and purchases will keep their records without a supplier.')) return;
  try {
    ok(await sb.from('suppliers').delete().eq('id', id));
    toast('Supplier deleted');
    suppliers();
  } catch (e) { fail(e); }
}

// ---------- Users (admin only) ----------
const ROLE_PILL = { pending: ['Pending', 'pill-amber'], staff: ['Staff', 'pill-green'], admin: ['Admin', 'pill-green'] };
const NEXT_ROLE = { pending: ['staff', 'Approve'], staff: ['admin', 'Make admin'], admin: ['staff', 'Remove admin'] };

let adminUnlocked = false; // resets on sign-out or page reload

function adminGate() {
  $('#view').innerHTML = `
    <div class="max-w-sm mx-auto card mt-10 space-y-4">
      <div class="text-center">
        <div class="icon mx-auto" style="width:3rem;height:3rem;font-size:1.2rem"><i class="fa-solid fa-user-shield"></i></div>
        <h1 class="text-xl font-bold mt-3">Admin dashboard</h1>
        <p class="text-sm text-slate-500">Enter the admin password to continue.</p>
      </div>
      <form id="admin-gate" class="space-y-4">
        ${field('Admin password', 'admin_password', '', 'password', 'required autocomplete="off"')}
        ${submitBtn('Unlock')}
      </form>
    </div>`;
  $('#admin-gate').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const { data, error } = await sb.rpc('verify_admin_password', { p_admin_password: new FormData(e.target).get('admin_password') });
      if (error) throw error;
      if (!data) throw 'Incorrect admin password.';
      adminUnlocked = true;
      users();
    } catch (err) {
      fail(err);
      btn.disabled = false;
    }
  };
}

async function users() {
  if (!adminUnlocked) return adminGate();
  const list = await sb.from('profiles').select('id,email,full_name,role,created_at').order('created_at', { ascending: false }).then(ok);
  $('#view').innerHTML = `
    <h1 class="text-2xl font-bold">Users</h1>
    <p class="text-sm text-slate-500">Approve new accounts and manage admins. Role changes need the admin password.</p>
    <div class="table-wrap mt-6">
      <table class="w-full text-sm min-w-[700px]">
        <thead><tr><th>Name</th><th>Email</th><th>Joined</th><th>Role</th><th class="text-right">Actions</th></tr></thead>
        <tbody>${list.length ? list.map(u => `
          <tr>
            <td class="font-semibold">${esc(u.full_name || '—')}${u.id === me.id ? ' <span class="text-xs text-slate-400">(you)</span>' : ''}</td>
            <td>${esc(u.email)}</td>
            <td>${date(u.created_at)}</td>
            <td><span class="pill ${ROLE_PILL[u.role][1]}">${ROLE_PILL[u.role][0]}</span></td>
            <td class="text-right whitespace-nowrap">${u.id === me.id ? '' :
              `<button class="btn py-1.5 px-3 text-xs" data-act="changeRole" data-id="${u.id}" data-role="${NEXT_ROLE[u.role][0]}" data-label="${NEXT_ROLE[u.role][1]}">${NEXT_ROLE[u.role][1]}</button>`}</td>
          </tr>`).join('') : empty('No users yet.', 5)}</tbody>
      </table>
    </div>`;
}

function changeRole({ id, role, label }) {
  openModal(label, `
    <p class="text-sm text-slate-500 mb-4">Enter the admin password to confirm this change.</p>
    <form class="space-y-3">
      ${field('Admin password', 'admin_password', '', 'password', 'required')}
      ${submitBtn('Confirm')}
    </form>`, async (fd) => {
      ok(await sb.rpc('set_user_role', { p_user: id, p_role: role, p_admin_password: fd.get('admin_password') }));
      toast('Role updated');
      users();
    });
}

// ---------- Wiring ----------
const views = { dashboard, products, sales, purchases, stock, suppliers, users };

const actions = {
  newProduct: () => productModal(),
  editProduct: ({ id }) => productModal(cache.products.find(p => p.id === id)),
  delProduct: ({ id }) => deleteProduct(id),
  newSupplier: () => supplierModal(),
  editSupplier: ({ id }) => supplierModal(cache.suppliers.find(s => s.id === id)),
  delSupplier: ({ id }) => deleteSupplier(id),
  changeRole: (d) => changeRole(d),
  rmCart: ({ kind, id }) => {
    if (kind === 'sale') cart.splice(+id, 1);
    else pcart.splice(+id, 1);
    drawCart(kind);
  },
};

$('#view').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) actions[b.dataset.act]?.(b.dataset);
});

// ---------- Boot ----------
init();
